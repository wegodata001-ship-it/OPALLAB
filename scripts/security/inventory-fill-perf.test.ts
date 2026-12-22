/**
 * Fill-table performance and save refresh. Local Postgres on port 55432 only.
 * Writes only to rows created by this test, and only on the throwaway database.
 */
import { prisma } from "@/lib/prisma";
import { mapUser } from "@/lib/mappers/prisma-to-app";
import { resolveInventoryOwner } from "@/lib/inventory/owner-stock";
import { loadFillGrid, previewFillTable, saveFillTable } from "@/lib/inventory/fill-table";
import { cellKey } from "@/lib/inventory/fill-table-templates";
import { parseFillPaste, nextFillCell } from "@/lib/inventory/fill-table-input";

const url = process.env.DATABASE_URL ?? "";
if (!/@(127\.0\.0\.1|localhost):55432\//.test(url)) {
  console.error("Refusing to run outside the local test container.");
  process.exit(1);
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`  ok - ${msg}`);
}

async function main() {
  const pasted = parseFillPaste("1\t2\t3\n4\t5\t6\n");
  assert(pasted.length === 2 && pasted[0]?.join(",") === "1,2,3" && pasted[1]?.[2] === "6", "Excel paste keeps rows and columns");
  assert(nextFillCell(0, 0, 20, 7, "ArrowDown")?.row === 1, "arrow down moves to the next color");
  assert(nextFillCell(0, 0, 20, 7, "ArrowLeft")?.column === 1, "arrow left moves to the next height in the right-to-left table");

  const tag = Date.now().toString(36);
  const adminRow = await prisma.user.create({ data: { username: `perf-admin-${tag}`, password: "x", email: `perf-admin-${tag}@test.local`, name: "admin", role: "ADMIN", roles: ["ADMIN"] } });
  const doctorUser = await prisma.user.create({ data: { username: `perf-doc-${tag}`, password: "x", email: `perf-doc-${tag}@test.local`, name: "doc", role: "DOCTOR", roles: ["DOCTOR"] } });
  const doctor = await prisma.doctor.create({ data: { name: `Perf ${tag}`, userId: doctorUser.id } });
  const model = await prisma.zirconiaModel.create({ data: { name: `PERFAIDITE-${tag}` } });
  const variant = await prisma.zirconiaVariant.create({ data: { modelId: model.id, name: "3DPRO" } });
  const color = await prisma.zirconiaColor.create({ data: { modelId: model.id, variantId: variant.id, name: "A1" } });
  const height = await prisma.zirconiaHeight.create({ data: { modelId: model.id, colorId: color.id, label: "18", quantity: 0 } });
  const admin = mapUser(adminRow);
  const owner = (await resolveInventoryOwner(admin, new Request(`http://local.test/api?doctorId=${doctor.id}`)))!;
  const targetId = `${model.id}:${variant.id}`;

  const started = performance.now();
  const grid = await loadFillGrid({ module: "ZIRCONIA", tableId: "ZIR", targetId, owner: null });
  const loadMs = performance.now() - started;
  assert(grid.cells.length === 140, "AIDITE table still has every color and height");
  assert(grid.cells.find((cell) => cell.row === "A1" && cell.column === "18")?.current === 0, "existing lab balance is shown");
  assert(loadMs < 1500, `zirconia table loads in ${loadMs.toFixed(0)}ms`);

  const block = parseFillPaste("4\t5\n6\t7");
  const entries = grid.cells.map((cell) => ({ key: cell.key, raw: "", itemId: cell.itemId, expected: cell.current }));
  const originRow = grid.rows.indexOf("A2");
  const originCol = grid.columns.indexOf("12");
  block.forEach((line, rowOffset) => {
    line.forEach((value, columnOffset) => {
      const row = grid.rows[originRow + rowOffset];
      const column = grid.columns[originCol + columnOffset];
      const entry = entries.find((item) => item.key === cellKey(row!, column!));
      if (entry) entry.raw = value;
    });
  });
  const preview = await previewFillTable({ user: admin, module: "ZIRCONIA", tableId: "ZIR", targetId, owner: null, entries });
  assert(preview.changes.length === 4, "a pasted block previews only the filled cells");
  const saveStarted = performance.now();
  const saved = await saveFillTable({ user: admin, module: "ZIRCONIA", tableId: "ZIR", targetId, owner: null, entries });
  const saveMs = performance.now() - saveStarted;
  assert(saved.changed === 4, "pasted quantities are saved together");
  assert(saved.grid.cells.find((cell) => cell.row === "A2" && cell.column === "12")?.current === 4, "save returns the new balance immediately");
  assert(saved.grid.cells.find((cell) => cell.row === "A1" && cell.column === "18")?.current === 0, "an untouched cell keeps its balance");
  assert(saveMs < 4000, `pasted save finishes in ${saveMs.toFixed(0)}ms`);

  const doctorGrid = await loadFillGrid({ module: "ZIRCONIA", tableId: "ZIR", targetId, owner });
  const doctorPasted = doctorGrid.cells.find((cell) => cell.row === "A2" && cell.column === "12")?.current;
  assert(doctorPasted == null || doctorPasted === 0, "doctor stock does not receive the lab paste");
  const doctorEntries = doctorGrid.cells.map((cell) => ({ key: cell.key, raw: cell.row === "B1" && cell.column === "14" ? "9" : "", itemId: cell.itemId, expected: cell.current }));
  await saveFillTable({ user: admin, module: "ZIRCONIA", tableId: "ZIR", targetId, owner, entries: doctorEntries });
  const labAfter = await loadFillGrid({ module: "ZIRCONIA", tableId: "ZIR", targetId, owner: null });
  const doctorAfter = await loadFillGrid({ module: "ZIRCONIA", tableId: "ZIR", targetId, owner });
  assert(doctorAfter.cells.find((cell) => cell.row === "B1" && cell.column === "14")?.current === 9, "doctor save writes only that doctor's stock");
  assert(labAfter.cells.find((cell) => cell.row === "B1" && cell.column === "14")?.current == null, "lab stock stays empty for the doctor-only cell");
  assert((await prisma.zirconiaHeight.findUniqueOrThrow({ where: { id: height.id } })).quantity === 0, "the original lab height was not rewritten");

  for (const [module, tableId] of [["IMPLANTS", "SURCAM"], ["TITANIUM", "TIT"], ["BMMA", "EMAX"], ["DOCTOR_PARTS", "PARTS"]] as const) {
    const other = await loadFillGrid({ module, tableId, targetId: null, owner: null });
    assert(other.cells.length === other.rows.length * other.columns.length, `${tableId} opens with its full table`);
  }

  console.log(`inventory fill perf: ALL PASSED load=${loadMs.toFixed(0)}ms save=${saveMs.toFixed(0)}ms`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
}).finally(() => prisma.$disconnect());
