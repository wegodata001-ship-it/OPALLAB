/**
 * UX flows: zirconia table opens on the only real model, add-product reuses the catalog,
 * and a quantity lands only on the selected stock. Local Postgres on port 55432 only.
 */
import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors/app-error";
import { mapUser } from "@/lib/mappers/prisma-to-app";
import { resolveInventoryOwner } from "@/lib/inventory/owner-stock";
import { loadFillGrid, saveFillTable } from "@/lib/inventory/fill-table";
import { addCatalogProduct } from "@/lib/inventory/catalog-add";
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
  const adminRow = await prisma.user.create({ data: { username: `ux-admin-${tag}`, password: "x", email: `ux-admin-${tag}@test.local`, name: "admin", role: "ADMIN", roles: ["ADMIN"] } });
  const userA = await prisma.user.create({ data: { username: `ux-a-${tag}`, password: "x", email: `ux-a-${tag}@test.local`, name: "A", role: "DOCTOR", roles: ["DOCTOR"] } });
  const userB = await prisma.user.create({ data: { username: `ux-b-${tag}`, password: "x", email: `ux-b-${tag}@test.local`, name: "B", role: "DOCTOR", roles: ["DOCTOR"] } });
  const doctorA = await prisma.doctor.create({ data: { name: "Ahmad", userId: userA.id } });
  const doctorB = await prisma.doctor.create({ data: { name: "Mohammad", userId: userB.id } });
  const model = await prisma.zirconiaModel.create({ data: { name: `UXAIDITE-${tag}` } });
  const variant = await prisma.zirconiaVariant.create({ data: { modelId: model.id, name: "3DPRO" } });
  const color = await prisma.zirconiaColor.create({ data: { modelId: model.id, variantId: variant.id, name: "A1" } });
  await prisma.zirconiaHeight.create({ data: { modelId: model.id, colorId: color.id, label: "18", quantity: 0 } });
  const targetLabel = `${model.name} · 3DPRO`;

  const admin = mapUser(adminRow);
  const ownerA = (await resolveInventoryOwner(admin, new Request(`http://local.test/api?doctorId=${doctorA.id}`)))!;
  const ownerB = (await resolveInventoryOwner(admin, new Request(`http://local.test/api?doctorId=${doctorB.id}`)))!;

  console.log("1. Zirconia table");
  const listed = await loadFillGrid({ module: "ZIRCONIA", tableId: "ZIR", targetId: null, owner: null });
  const realTarget = listed.targets.find((item) => item.label === targetLabel);
  assert(realTarget, "the real sub-model is offered");
  assert(!listed.targets.some((item) => item.label === `${model.name} · ללא תת-דגם`), "a model without direct colors does not offer an empty sub-model");
  if (listed.targets.length === 1) assert(listed.targetId === listed.targets[0]?.id, "the only model is selected automatically");
  const grid = await loadFillGrid({ module: "ZIRCONIA", tableId: "ZIR", targetId: realTarget.id, owner: null });
  assert(grid.targetId === realTarget.id, "selecting the model opens its table");
  assert(grid.rows.length === 20 && grid.columns.length === 7, "ZIR grid is colors by heights");
  assert(grid.cells.length === 140, "every color and height cell is present");
  assert(grid.cells.find((cell) => cell.row === "A1" && cell.column === "18")?.current === 0, "existing balance is shown");
  assert(grid.cells.find((cell) => cell.row === "A2" && cell.column === "12")?.itemId === null, "missing combinations are still fillable");
  const key = cellKey("A2", "12");
  await saveFillTable({
    user: admin, module: "ZIRCONIA", tableId: "ZIR", targetId: grid.targetId, owner: null,
    entries: [{ key, raw: "4", itemId: null, expected: null }],
  });
  const saved = await loadFillGrid({ module: "ZIRCONIA", tableId: "ZIR", targetId: grid.targetId, owner: null });
  assert(saved.cells.find((cell) => cell.key === key)?.current === 4, "lab table save writes the typed balance");
  assert(saved.cells.find((cell) => cell.row === "A1" && cell.column === "18")?.current === 0, "empty cells leave the existing balance");

  console.log("2. Add product updates only the selected stock");
  const added = await addCatalogProduct(admin, ownerA, { module: "IMPLANTS", company: `SURCAM-${tag}`, model: "SURCAM", type: "S-TYPE", diameter: "4.2", length: "10", quantity: 3 });
  assert(added.created, "new implant is added to the shared catalog");
  const labHeight = await prisma.implantHeight.findUniqueOrThrow({ where: { id: added.itemId } });
  assert(labHeight.quantity === 0, "lab quantity stays 0 when the product was added from a doctor's stock");
  const stockA = await prisma.doctorStockItem.findUnique({ where: { doctorId_module_itemId: { doctorId: doctorA.id, module: "IMPLANTS", itemId: added.itemId } } });
  const stockB = await prisma.doctorStockItem.findUnique({ where: { doctorId_module_itemId: { doctorId: doctorB.id, module: "IMPLANTS", itemId: added.itemId } } });
  assert(stockA?.quantity === 3, "doctor A received the entered quantity");
  assert(!stockB, "doctor B did not receive a stock row");
  try {
    await addCatalogProduct(admin, null, { module: "IMPLANTS", company: `SURCAM-${tag}`, model: "SURCAM", type: "S-TYPE", diameter: "4.2", length: "10" });
    throw new Error("FAIL: duplicate product was accepted");
  } catch (error) {
    assert(error instanceof AppError && error.status === 409, "duplicate catalog product is rejected");
  }
  const doctorGrid = await loadFillGrid({ module: "ZIRCONIA", tableId: "ZIR", targetId: realTarget.id, owner: ownerB });
  assert(doctorGrid.targetId === realTarget.id && doctorGrid.cells.length === 140, "doctor stock opens the same zirconia table");
  assert(doctorGrid.cells.find((cell) => cell.key === key)?.current === null || doctorGrid.cells.find((cell) => cell.key === key)?.current === 0, "doctor B does not see the lab balance");

  console.log("inventory ux: ALL PASSED");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
}).finally(() => prisma.$disconnect());
