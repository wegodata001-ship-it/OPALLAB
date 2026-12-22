/**
 * Integration test: doctor stock reuses the lab inventory system (same catalogs, same builders) with
 * separate balances. Runs against a throwaway Postgres only (never Production):
 *   DATABASE_URL=postgresql://postgres:test@127.0.0.1:55432/opal npx tsx scripts/security/inventory-owner-scope.test.ts
 * With LOCAL_TEST_PASSWORD set, it also leaves login users behind for a manual browser check.
 */
import type { InventoryModuleType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors/app-error";
import { hashPassword, mapUser } from "@/lib/mappers/prisma-to-app";
import { getImplantCatalog } from "@/lib/inventory/implant-catalog";
import { listZirconiaStock } from "@/lib/inventory/zirconia-stock";
import { getTitaniumCatalog } from "@/lib/inventory/titanium-catalog";
import { getBmmaCatalog } from "@/lib/inventory/bmma-catalog";
import { listDrills } from "@/lib/inventory/drills";
import { listSimpleStock } from "@/lib/inventory/simple-stock";
import { listDoctorParts } from "@/lib/inventory/doctor-parts";
import { listCountableItems } from "@/lib/inventory/inventory-count-items";
import { loadInventoryDashboard } from "@/lib/inventory/inventory-dashboard";
import {
  adjustOwnerStock,
  listOwnerMovements,
  loadOwnerQuantities,
  resolveInventoryOwner,
  type InventoryOwner,
} from "@/lib/inventory/owner-stock";
import type { OwnerQuantities } from "@/lib/inventory/owner-quantities";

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

/** Catalog shape without balances: ids, names and nesting only. */
function shape(value: unknown) {
  return JSON.stringify(value, (key, inner) => {
    if (typeof inner === "number" || inner === null) return undefined;
    if (key === "updatedAt" || key === "updatedByName" || key === "notice") return undefined;
    return inner;
  });
}

const BUILDERS: Record<InventoryModuleType, (stock?: OwnerQuantities) => Promise<unknown>> = {
  IMPLANTS: (stock) => getImplantCatalog(stock),
  ZIRCONIA: (stock) => listZirconiaStock(stock),
  TITANIUM: (stock) => getTitaniumCatalog(stock),
  BMMA: (stock) => getBmmaCatalog(stock),
  DRILLS: (stock) => listDrills(stock),
  CLINIC_MATERIALS: (stock) => listSimpleStock("CLINIC_MATERIALS", stock),
  OTHER_MATERIALS: (stock) => listSimpleStock("OTHER_MATERIALS", stock),
  DOCTOR_PARTS: (stock) => listDoctorParts(stock),
} as Record<InventoryModuleType, (stock?: OwnerQuantities) => Promise<unknown>>;

const MODULES = Object.keys(BUILDERS) as InventoryModuleType[];

async function seedCatalog(tag: string) {
  const zModel = await prisma.zirconiaModel.create({ data: { name: `Zr ${tag}` } });
  const zVariant = await prisma.zirconiaVariant.create({ data: { modelId: zModel.id, name: "ML" } });
  for (const color of ["A1", "A2", "B1"]) {
    const row = await prisma.zirconiaColor.create({ data: { modelId: zModel.id, variantId: zVariant.id, name: color } });
    for (const label of ["14", "18", "22"]) await prisma.zirconiaHeight.create({ data: { modelId: zModel.id, colorId: row.id, label, quantity: 7, minQuantity: 2 } });
  }
  const tCat = (await prisma.titaniumCategory.findFirst()) ?? (await prisma.titaniumCategory.create({ data: { name: "מלאי טיטניום" } }));
  const tModel = await prisma.titaniumModel.create({ data: { categoryId: tCat.id, name: `Ti ${tag}` } });
  for (const radius of ["3.5", "4.5"]) {
    const row = await prisma.titaniumRadius.create({ data: { modelId: tModel.id, name: radius } });
    for (const label of ["S", "M", "L"]) await prisma.titaniumSize.create({ data: { radiusId: row.id, label, quantity: 9 } });
  }
  const bCat = (await prisma.bmmaCategory.findFirst()) ?? (await prisma.bmmaCategory.create({ data: { name: "BMMA" } }));
  const bModel = await prisma.bmmaModel.create({ data: { categoryId: bCat.id, name: `BMMA ${tag}` } });
  for (const color of ["Light", "Dark"]) {
    const row = await prisma.bmmaColor.create({ data: { categoryId: bCat.id, modelId: bModel.id, name: color } });
    for (const label of ["20", "25"]) await prisma.bmmaHeight.create({ data: { colorId: row.id, label, quantity: 11, minQuantity: 3 } });
  }
  const machine = await prisma.drillMachine.create({ data: { name: `Mill ${tag}` } });
  for (const material of ["Zirconia", "PMMA"]) {
    const row = await prisma.drillType.create({ data: { machineId: machine.id, name: material } });
    for (const label of ["T1", "T2", "T3"]) await prisma.drillBit.create({ data: { typeId: row.id, label, quantity: 4 } });
  }
  const brand = await prisma.implantBrand.create({ data: { name: `Implant ${tag}` } });
  const iModel = await prisma.implantModel.create({ data: { brandId: brand.id, name: "Active" } });
  for (const type of ["Regular", "Narrow"]) {
    const row = await prisma.implantType.create({ data: { modelId: iModel.id, name: type } });
    for (const label of ["8", "10", "11.5", "13"]) await prisma.implantHeight.create({ data: { typeId: row.id, label, quantity: 6, minQuantity: 1 } });
  }
  for (const name of ["Gloves", "Cement", "Bur kit"]) await prisma.simpleStockItem.create({ data: { kind: "CLINIC_MATERIALS", name: `${name} ${tag}`, quantity: 30 } });
  for (const name of ["Box", "Label"]) await prisma.simpleStockItem.create({ data: { kind: "OTHER_MATERIALS", name: `${name} ${tag}`, quantity: 50 } });
  for (const name of ["Scan body", "Ti base"]) await prisma.doctorPart.create({ data: { name: `${name} ${tag}`, code: `P-${name.slice(0, 2)}-${tag}`, quantity: 12 } });
}

/** Every lab balance, so the run can prove the lab stock never moved. */
async function labFingerprint() {
  const totals = await Promise.all(MODULES.map(async (module) => {
    const items = await listCountableItems(module);
    return `${module}:${items.length}:${items.reduce((sum, item) => sum + (item.quantity ?? 0), 0)}`;
  }));
  return totals.join("|");
}

async function main() {
  const tag = Date.now().toString(36);
  const password = process.env.LOCAL_TEST_PASSWORD ?? "";
  const hashed = password ? await hashPassword(password) : "x";
  const mk = (name: string, role: "ADMIN" | "DOCTOR") =>
    prisma.user.create({ data: { username: `${name}-${tag}`, password: hashed, email: `${name}-${tag}@test.local`, name, role, roles: [role] } });
  const [adminRow, userA, userB] = [await mk("admin", "ADMIN"), await mk("ahmad", "DOCTOR"), await mk("mohammad", "DOCTOR")];
  const doctorA = await prisma.doctor.create({ data: { name: "Ahmad", userId: userA.id } });
  const doctorB = await prisma.doctor.create({ data: { name: "Mohammad", userId: userB.id } });
  await seedCatalog(tag);
  const admin = mapUser(adminRow);
  const asA = mapUser(userA);
  const req = (query = "") => new Request(`http://local.test/api/inventory/implants${query}`);
  const labBefore = await labFingerprint();

  console.log("1. Scope resolution");
  assert((await resolveInventoryOwner(admin, req())) === null, "admin without doctorId addresses the lab");
  const staffA = (await resolveInventoryOwner(admin, req(`?doctorId=${doctorA.id}`)))!;
  assert(staffA.doctorId === doctorA.id && staffA.canEdit && staffA.scope === "staff", "admin with doctorId addresses that doctor, may adjust");
  const staffB = (await resolveInventoryOwner(admin, req(`?doctorId=${doctorB.id}`)))!;
  const ownA = (await resolveInventoryOwner(asA, req()))!;
  assert(ownA.doctorId === doctorA.id && !ownA.canEdit && ownA.scope === "doctor", "doctor is pinned to own stock, read-only");
  await rejects(() => resolveInventoryOwner(asA, req(`?doctorId=${doctorB.id}`)), 403, "doctor asking for another doctor's stock gets 403");
  assert((await resolveInventoryOwner(asA, req(), { explicitOnly: true })) === null, "order-form route keeps its lab list for doctors unless asked");
  assert((await resolveInventoryOwner(asA, req("?owner=1"), { explicitOnly: true }))!.doctorId === doctorA.id, "portal page asks explicitly and gets own stock");

  console.log("2. Every category: same catalog structure, empty doctor balances");
  for (const module of MODULES) {
    const lab = await BUILDERS[module]();
    const stockA = await loadOwnerQuantities(doctorA.id, module);
    const owned = await BUILDERS[module](stockA);
    assert(shape(lab) === shape(owned) && shape(lab).length > 20, `${module}: doctor view has the lab's products and structure`);
    const labItems = await listCountableItems(module);
    const ownItems = await listCountableItems(module, stockA);
    assert(labItems.length > 0 && labItems.length === ownItems.length, `${module}: ${labItems.length} catalog leaves in both views`);
    assert(ownItems.every((item) => item.quantity === 0 || item.quantity === null), `${module}: doctor without stock shows 0 / no balance, never the lab quantity`);
  }

  console.log("3. Quantities are independent per owner, in every category");
  for (const module of MODULES) {
    const [first] = await listCountableItems(module);
    await adjustOwnerStock({ owner: staffA, module, itemId: first!.id, delta: 5, userId: admin.id });
    await adjustOwnerStock({ owner: staffB, module, itemId: first!.id, quantity: 2, userId: admin.id });
    const a = (await listCountableItems(module, await loadOwnerQuantities(doctorA.id, module))).find((item) => item.id === first!.id)!;
    const b = (await listCountableItems(module, await loadOwnerQuantities(doctorB.id, module))).find((item) => item.id === first!.id)!;
    const lab = (await listCountableItems(module)).find((item) => item.id === first!.id)!;
    assert(a.quantity === 5 && b.quantity === 2 && lab.quantity === first!.quantity, `${module}: Ahmad 5, Mohammad 2, lab still ${first!.quantity}`);
    const history = await listOwnerMovements(doctorA.id, module, first!.id);
    assert(history.length === 1 && history[0]!.quantityAfter === 5 && history[0]!.userName === "admin", `${module}: Ahmad's history has only his movement, with the user`);
  }

  console.log("4. Guards");
  const [implant] = await listCountableItems("IMPLANTS");
  await rejects(() => adjustOwnerStock({ owner: ownA, module: "IMPLANTS", itemId: implant!.id, delta: 1, userId: asA.id }), 403, "doctor cannot change their own balances");
  await rejects(() => adjustOwnerStock({ owner: staffA, module: "IMPLANTS", itemId: implant!.id, delta: -99, userId: admin.id }), 400, "cannot take more than the doctor holds");
  await rejects(() => adjustOwnerStock({ owner: staffA, module: "IMPLANTS", itemId: "not-in-catalog", delta: 1, userId: admin.id }), 404, "only catalog leaves can hold doctor stock");
  const [zirconia] = await listCountableItems("ZIRCONIA");
  await rejects(() => adjustOwnerStock({ owner: staffA, module: "IMPLANTS", itemId: zirconia!.id, delta: 1, userId: admin.id }), 404, "a leaf from another category is refused");
  assert((await listOwnerMovements(doctorB.id, "IMPLANTS", implant!.id)).every((row) => row.quantityAfter === 2), "Mohammad's history never shows Ahmad's movements");

  console.log("5. Reports");
  const filters = { modules: [], model: "", stock: "", userId: "", query: "", page: 1, pageSize: 50, sort: "name" as const, direction: "asc" as const };
  const labReport = await loadInventoryDashboard(admin, filters);
  const ownerReport = await loadInventoryDashboard(admin, filters, { doctorId: doctorA.id });
  assert(labReport.itemTotal === ownerReport.itemTotal, `report covers the same ${labReport.itemTotal} catalog items`);
  const unitsA = ownerReport.categories.reduce((sum, row) => sum + (row.unitTotal ?? 0), 0);
  assert(ownerReport.kpis.find((kpi) => kpi.id === "movements")!.value === MODULES.length, "doctor report counts only the doctor's movements");
  assert(unitsA <= 5 * MODULES.length, "doctor report sums doctor balances, not lab balances");

  console.log("6. Lab stock untouched");
  assert((await labFingerprint()) === labBefore, "every lab balance in every category is unchanged");

  const owner: InventoryOwner = staffA;
  console.log(`\nAhmad doctorId=${owner.doctorId} Mohammad doctorId=${doctorB.id}`);
  if (password) console.log(`Login users: admin-${tag} / ahmad-${tag} / mohammad-${tag}`);
  console.log("inventory owner scope: ALL PASSED");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
