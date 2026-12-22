/**
 * Table fill: final balances, empty cells unchanged, atomic save, concurrent-update rejection,
 * and lab / doctor A / doctor B stay separate. Local Postgres only (port 55432).
 */
import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors/app-error";
import { mapUser } from "@/lib/mappers/prisma-to-app";
import { resolveInventoryOwner } from "@/lib/inventory/owner-stock";
import { loadFillGrid, previewFillTable, saveFillTable } from "@/lib/inventory/fill-table";
import { cellKey } from "@/lib/inventory/fill-table-templates";

const url = process.env.DATABASE_URL ?? "";
if (!/@(127\.0\.0\.1|localhost):55432\//.test(url)) {
  console.error("Refusing to run: DATABASE_URL must point at the local test container (port 55432).");
  process.exit(1);
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`  ok - ${msg}`);
}

async function rejects(fn: () => Promise<unknown>, status: number, msg: string) {
  try {
    await fn();
  } catch (error) {
    assert(error instanceof AppError && error.status === status, msg);
    return;
  }
  throw new Error(`FAIL: ${msg} (did not throw)`);
}

async function main() {
  const tag = Date.now().toString(36);
  const mk = (name: string, role: "ADMIN" | "DOCTOR") =>
    prisma.user.create({ data: { username: `${name}-fill-${tag}`, password: "x", email: `${name}-fill-${tag}@test.local`, name, role, roles: [role] } });
  const adminRow = await mk("admin", "ADMIN");
  const userA = await mk("ahmad", "DOCTOR");
  const userB = await mk("mohammad", "DOCTOR");
  const doctorA = await prisma.doctor.create({ data: { name: "Ahmad", userId: userA.id } });
  const doctorB = await prisma.doctor.create({ data: { name: "Mohammad", userId: userB.id } });
  await prisma.zirconiaModel.create({ data: { name: `Z ${tag}` } });
  if (!(await prisma.titaniumCategory.findFirst())) await prisma.titaniumCategory.create({ data: { name: "מלאי טיטניום" } });
  if (!(await prisma.bmmaCategory.findFirst())) await prisma.bmmaCategory.create({ data: { name: "BMMA" } });
  const blankCat = await prisma.titaniumCategory.findFirstOrThrow();
  const blank = await prisma.titaniumModel.create({ data: { categoryId: blankCat.id, name: "BLANK" } });
  for (const code of ["4988", "4989"]) {
    const radius = await prisma.titaniumRadius.create({ data: { modelId: blank.id, name: code } });
    await prisma.titaniumSize.create({ data: { radiusId: radius.id, label: code, quantity: code === "4988" ? 41 : 10 } });
  }
  const clinic = await prisma.simpleStockItem.create({ data: { kind: "CLINIC_MATERIALS", name: `Gloves ${tag}`, quantity: 30 } });

  const admin = mapUser(adminRow);
  const doctorUser = mapUser(userA);
  const req = (query = "") => new Request(`http://local.test/api/inventory/fill-table${query}`);
  const ownerA = (await resolveInventoryOwner(admin, req(`?doctorId=${doctorA.id}`)))!;
  const ownerB = (await resolveInventoryOwner(admin, req(`?doctorId=${doctorB.id}`)))!;

  console.log("1. Templates open empty and do not import sample balances");
  const surcam = await loadFillGrid({ module: "IMPLANTS", tableId: "SURCAM", targetId: null, owner: null });
  assert(surcam.rows.join("|") === "3.75|8.0|4.2 S-TYPE|4.2 U-TYPE" && surcam.columns.join(",") === "8,10,11.5,13,16,18", "SURCAM keeps the file axes");
  assert(surcam.cells.every((cell) => cell.current === null && cell.itemId === null), "SURCAM sample numbers are not loaded as balances");
  const blankGrid = await loadFillGrid({ module: "TITANIUM", tableId: "TI-BLANK", targetId: null, owner: null });
  assert(blankGrid.cells.find((cell) => cell.row === "4988")?.current === 41, "TI BLANK matches the existing catalog balance");
  assert((await prisma.titaniumModel.count({ where: { name: "BLANK" } })) === 1, "matching TI BLANK does not duplicate the model");

  console.log("2. Preview rules");
  const key = cellKey("3.75", "8");
  await rejects(() => previewFillTable({ user: admin, module: "IMPLANTS", tableId: "SURCAM", targetId: null, owner: null, entries: [{ key, raw: "-2" }] }), 400, "negative quantity is rejected");
  const preview = await previewFillTable({
    user: admin, module: "IMPLANTS", tableId: "SURCAM", targetId: null, owner: null,
    entries: [{ key, raw: "4" }, { key: cellKey("3.75", "10"), raw: "" }],
  });
  assert(preview.changes.length === 1 && preview.changes[0]?.after === 4 && preview.changes[0]?.before === null, "empty cell is omitted; typed number is the final balance");

  console.log("3. Lab save creates the missing product and leaves other stock alone");
  const labClinicBefore = clinic.quantity;
  await saveFillTable({
    user: admin, module: "IMPLANTS", tableId: "SURCAM", targetId: null, owner: null,
    entries: surcam.cells.map((cell) => ({ key: cell.key, raw: cell.key === key ? "4" : "", itemId: cell.itemId, expected: cell.current })),
  });
  const saved = await loadFillGrid({ module: "IMPLANTS", tableId: "SURCAM", targetId: null, owner: null });
  assert(saved.cells.find((cell) => cell.key === key)?.current === 4, "lab SURCAM 3.75 / 8 is 4");
  assert(saved.cells.filter((cell) => cell.key !== key).every((cell) => cell.current === null), "unsaved SURCAM cells stay empty");
  assert((await prisma.simpleStockItem.findUniqueOrThrow({ where: { id: clinic.id } })).quantity === labClinicBefore, "clinic material balance is unchanged");
  assert((await prisma.implantStockMovement.count({ where: { reason: "מילוי מלאי בטבלה", performedBy: admin.id } })) === 1, "lab history records user and table fill");

  console.log("4. Doctor balances are independent");
  const doctorGrid = await loadFillGrid({ module: "IMPLANTS", tableId: "SURCAM", targetId: null, owner: ownerA });
  assert(doctorGrid.cells.find((cell) => cell.key === key)?.current === 0, "doctor starts at 0, not the lab quantity");
  await saveFillTable({
    user: admin, module: "IMPLANTS", tableId: "SURCAM", targetId: null, owner: ownerA,
    entries: doctorGrid.cells.map((cell) => ({ key: cell.key, raw: cell.key === key ? "2" : "", itemId: cell.itemId, expected: cell.current })),
  });
  const afterA = await loadFillGrid({ module: "IMPLANTS", tableId: "SURCAM", targetId: null, owner: ownerA });
  const afterB = await loadFillGrid({ module: "IMPLANTS", tableId: "SURCAM", targetId: null, owner: ownerB });
  const afterLab = await loadFillGrid({ module: "IMPLANTS", tableId: "SURCAM", targetId: null, owner: null });
  assert(afterA.cells.find((cell) => cell.key === key)?.current === 2, "doctor A is 2");
  assert(afterB.cells.find((cell) => cell.key === key)?.current === 0, "doctor B stays 0");
  assert(afterLab.cells.find((cell) => cell.key === key)?.current === 4, "lab stays 4");
  await rejects(() => saveFillTable({
    user: doctorUser, module: "IMPLANTS", tableId: "SURCAM", targetId: null, owner: ownerA,
    entries: [{ key, raw: "9", itemId: afterA.cells.find((cell) => cell.key === key)!.itemId, expected: 2 }],
  }), 403, "doctor cannot save a table");

  console.log("5. Explicit zero, and a concurrent change cancels the whole save");
  const zeroGrid = await loadFillGrid({ module: "IMPLANTS", tableId: "SURCAM", targetId: null, owner: null });
  const zeroCell = zeroGrid.cells.find((cell) => cell.key === key)!;
  await saveFillTable({
    user: admin, module: "IMPLANTS", tableId: "SURCAM", targetId: null, owner: null,
    entries: [{ key, raw: "0", itemId: zeroCell.itemId, expected: zeroCell.current }],
  });
  assert((await loadFillGrid({ module: "IMPLANTS", tableId: "SURCAM", targetId: null, owner: null })).cells.find((cell) => cell.key === key)?.current === 0, "typed 0 sets the lab balance to zero");

  const open = await loadFillGrid({ module: "TITANIUM", tableId: "TI-BLANK", targetId: null, owner: null });
  const cell4988 = open.cells.find((cell) => cell.row === "4988")!;
  const cell4989 = open.cells.find((cell) => cell.row === "4989")!;
  await prisma.titaniumSize.update({ where: { id: cell4989.itemId! }, data: { quantity: 7 } });
  await rejects(() => saveFillTable({
    user: admin, module: "TITANIUM", tableId: "TI-BLANK", targetId: null, owner: null,
    entries: [
      { key: cell4988.key, raw: "5", itemId: cell4988.itemId, expected: cell4988.current },
      { key: cell4989.key, raw: "6", itemId: cell4989.itemId, expected: cell4989.current },
    ],
  }), 409, "a change made while the table was open is refused");
  assert((await prisma.titaniumSize.findUniqueOrThrow({ where: { id: cell4988.itemId! } })).quantity === 41, "the refused save did not change the other cell");
  assert((await prisma.titaniumSize.findUniqueOrThrow({ where: { id: cell4989.itemId! } })).quantity === 7, "the concurrent balance stays as the other user left it");

  console.log("6. Other tables map to their categories");
  const zTarget = (await loadFillGrid({ module: "ZIRCONIA", tableId: "ZIR", targetId: null, owner: null }));
  assert(zTarget.targets.length >= 1, "ZIR asks for a zirconia model");
  const target = zTarget.targets[0]!.id;
  const zir = await loadFillGrid({ module: "ZIRCONIA", tableId: "ZIR", targetId: target, owner: null });
  const zirKey = cellKey("A1", "12");
  await saveFillTable({
    user: admin, module: "ZIRCONIA", tableId: "ZIR", targetId: target, owner: null,
    entries: [{ key: zirKey, raw: "3", itemId: null, expected: null }],
  });
  assert((await loadFillGrid({ module: "ZIRCONIA", tableId: "ZIR", targetId: target, owner: null })).cells.find((cell) => cell.key === zirKey)?.current === 3, "ZIR saves color A1 height 12");

  const parts = await loadFillGrid({ module: "DOCTOR_PARTS", tableId: "PARTS", targetId: null, owner: null });
  const partKey = cellKey("MN-TB001", "כמות");
  await saveFillTable({
    user: admin, module: "DOCTOR_PARTS", tableId: "PARTS", targetId: null, owner: null,
    entries: [{ key: partKey, raw: "8", itemId: null, expected: null }],
  });
  assert((await prisma.doctorPart.findFirst({ where: { code: "MN-TB001" } }))?.quantity === 8, "parts table saves the file code");
  assert(parts.rows.includes("ANALOG WIDE"), "parts table keeps the file codes");

  for (const [module, tableId, row, column] of [["BMMA", "EMAX", "A1", "L12"], ["BMMA", "PMMA", "CLEAR", "14"], ["TITANIUM", "TIT", "4", "10"]] as const) {
    const grid = await loadFillGrid({ module, tableId, targetId: null, owner: null });
    const cell = grid.cells.find((item) => item.row === row && item.column === column)!;
    await saveFillTable({
      user: admin, module, tableId, targetId: null, owner: null,
      entries: [{ key: cell.key, raw: "1", itemId: cell.itemId, expected: cell.current }],
    });
    const again = await loadFillGrid({ module, tableId, targetId: null, owner: null });
    assert(again.cells.find((item) => item.key === cell.key)?.current === 1, `${tableId} saves ${row} / ${column}`);
  }

  const generic = await loadFillGrid({ module: "CLINIC_MATERIALS", tableId: "GENERIC", targetId: null, owner: null });
  const glove = generic.cells.find((cell) => cell.itemId === clinic.id)!;
  await saveFillTable({
    user: admin, module: "CLINIC_MATERIALS", tableId: "GENERIC", targetId: null, owner: null,
    entries: [{ key: glove.key, raw: "31", itemId: glove.itemId, expected: glove.current }],
  });
  assert((await prisma.simpleStockItem.findUniqueOrThrow({ where: { id: clinic.id } })).quantity === 31, "generic table sets an existing product balance");

  console.log("inventory fill table: ALL PASSED");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
}).finally(() => prisma.$disconnect());
