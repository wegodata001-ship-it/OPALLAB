/**
 * Fill-table structure changes. Local Postgres on port 55432 only.
 * Creates its own catalog rows and does not touch unrelated quantities.
 */
import { prisma } from "@/lib/prisma";
import { mapUser } from "@/lib/mappers/prisma-to-app";
import { resolveInventoryOwner } from "@/lib/inventory/owner-stock";
import { loadFillGrid, saveFillTable } from "@/lib/inventory/fill-table";
import { applyFillStructure, previewFillStructure } from "@/lib/inventory/fill-table-structure";
import { cellKey } from "@/lib/inventory/fill-table-templates";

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
  const tag = Date.now().toString(36);
  const adminRow = await prisma.user.create({ data: { username: `struct-admin-${tag}`, password: "x", email: `struct-admin-${tag}@test.local`, name: "admin", role: "ADMIN", roles: ["ADMIN"] } });
  const doctorUser = await prisma.user.create({ data: { username: `struct-doc-${tag}`, password: "x", email: `struct-doc-${tag}@test.local`, name: "doc", role: "DOCTOR", roles: ["DOCTOR"] } });
  const doctor = await prisma.doctor.create({ data: { name: `Struct ${tag}`, userId: doctorUser.id } });
  const model = await prisma.zirconiaModel.create({ data: { name: `STRUCT-${tag}` } });
  const variant = await prisma.zirconiaVariant.create({ data: { modelId: model.id, name: "3DPRO" } });
  const color = await prisma.zirconiaColor.create({ data: { modelId: model.id, variantId: variant.id, name: "A1" } });
  const height = await prisma.zirconiaHeight.create({ data: { modelId: model.id, colorId: color.id, label: "18", quantity: 7 } });
  const admin = mapUser(adminRow);
  const doctorAccount = mapUser(doctorUser);
  const owner = (await resolveInventoryOwner(admin, new Request(`http://local.test/api?doctorId=${doctor.id}`)))!;
  const targetId = `${model.id}:${variant.id}`;
  const base = { user: admin, owner: null, module: "ZIRCONIA" as const, tableId: "ZIR", targetId };

  await applyFillStructure({ ...base, action: "add-row", name: "A5" });
  let grid = await loadFillGrid({ module: "ZIRCONIA", tableId: "ZIR", targetId, owner: null });
  assert(grid.rows.includes("A5"), "added row appears after reload");
  assert((await prisma.zirconiaColor.findFirst({ where: { modelId: model.id, name: "A5" } })) != null, "added row is saved in the catalog");

  await applyFillStructure({ ...base, action: "add-column", name: "28" });
  grid = await loadFillGrid({ module: "ZIRCONIA", tableId: "ZIR", targetId, owner: null });
  assert(grid.columns.includes("28"), "added column appears after reload");
  assert(grid.cells.find((cell) => cell.row === "A1" && cell.column === "18")?.current === 7, "existing quantity stays after adding a column");

  let duplicate = false;
  try {
    await applyFillStructure({ ...base, action: "add-row", name: "a5" });
  } catch {
    duplicate = true;
  }
  assert(duplicate, "duplicate row name is rejected");

  const renamePreview = await previewFillStructure({ ...base, action: "rename-row", from: "A1", name: "A6" });
  assert(renamePreview.needsConfirm && renamePreview.affected > 0, "renaming an existing row asks for confirmation");
  let blocked = false;
  try {
    await applyFillStructure({ ...base, action: "rename-row", from: "A1", name: "A6" });
  } catch {
    blocked = true;
  }
  assert(blocked, "rename without confirmation does not change the catalog");
  assert((await prisma.zirconiaColor.findUniqueOrThrow({ where: { id: color.id } })).name === "A1", "unconfirmed rename leaves the original name");

  await applyFillStructure({ ...base, action: "rename-row", from: "A1", name: "A6", confirm: true });
  await applyFillStructure({ ...base, action: "rename-column", from: "18", name: "19", confirm: true });
  const renamed = await prisma.zirconiaHeight.findUniqueOrThrow({ where: { id: height.id } });
  assert(renamed.quantity === 7, "rename keeps the saved quantity");
  assert(renamed.label === "19", "column rename updates the existing height");
  assert((await prisma.zirconiaColor.findUniqueOrThrow({ where: { id: color.id } })).name === "A6", "row rename keeps the same color record");

  grid = await loadFillGrid({ module: "ZIRCONIA", tableId: "ZIR", targetId, owner: null });
  assert(grid.rows.includes("A6") && !grid.rows.includes("A1"), "reloaded table shows the renamed row");
  assert(grid.columns.includes("19") && !grid.columns.includes("18"), "reloaded table shows the renamed column");
  assert(grid.cells.find((cell) => cell.row === "A6" && cell.column === "19")?.current === 7, "reloaded balance stays on the renamed cell");

  const doctorGrid = await loadFillGrid({ module: "ZIRCONIA", tableId: "ZIR", targetId, owner });
  const doctorCell = doctorGrid.cells.find((cell) => cell.row === "A6" && cell.column === "19")?.current;
  assert(doctorCell == null || doctorCell === 0, "doctor stock does not receive the lab balance");
  const doctorEntries = doctorGrid.cells.map((cell) => ({ key: cell.key, raw: cell.key === cellKey("A6", "19") ? "3" : "", itemId: cell.itemId, expected: cell.current }));
  await saveFillTable({ user: admin, module: "ZIRCONIA", tableId: "ZIR", targetId, owner, entries: doctorEntries });
  const labAfter = await loadFillGrid({ module: "ZIRCONIA", tableId: "ZIR", targetId, owner: null });
  assert(labAfter.cells.find((cell) => cell.row === "A6" && cell.column === "19")?.current === 7, "doctor quantity stays separate after a structure change");

  let doctorBlocked = false;
  try {
    await applyFillStructure({ ...base, user: doctorAccount, action: "add-row", name: "B9" });
  } catch {
    doctorBlocked = true;
  }
  assert(doctorBlocked, "a doctor cannot change the table structure");

  console.log("inventory structure: ALL PASSED");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
}).finally(() => prisma.$disconnect());
