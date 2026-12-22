/**
 * Integration test for per-owner stock isolation. Runs the real services against a throwaway
 * Postgres (never Production):
 *   DATABASE_URL=postgresql://postgres:test@127.0.0.1:55432/opal npx tsx scripts/security/doctor-stock-isolation.test.ts
 */
import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors/app-error";
import { mapUser } from "@/lib/mappers/prisma-to-app";
import {
  assignDoctorStockItem,
  listDoctorStock,
  listDoctorStockMovements,
  moveDoctorStock,
  resolveDoctorStockContext,
  summarizeDoctorStock,
} from "@/lib/inventory/doctor-stock";
import { updateSimpleStockItem } from "@/lib/inventory/simple-stock";

const url = process.env.DATABASE_URL ?? "";
if (!/@(127\.0\.0\.1|localhost):55432\//.test(url)) {
  console.error("Refusing to run: DATABASE_URL must point at the local test container (port 55432).");
  process.exit(1);
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`  ok - ${msg}`);
}

async function rejects(fn: () => Promise<unknown>, match: (e: unknown) => boolean, msg: string) {
  try {
    await fn();
  } catch (error) {
    assert(match(error), msg);
    return;
  }
  throw new Error(`FAIL: ${msg} (did not throw)`);
}

const isStatus = (status: number) => (e: unknown) => e instanceof AppError && e.status === status;
const isDbViolation = (e: unknown) => /violat|constraint|23503|23514|P2003|P2004/i.test(String((e as Error)?.message ?? e) + String((e as { code?: string })?.code ?? ""));

async function labQty(id: string) {
  return (await prisma.simpleStockItem.findUniqueOrThrow({ where: { id } })).quantity;
}
async function ownerQty(stockId: string) {
  return (await prisma.doctorStockItem.findUniqueOrThrow({ where: { id: stockId } })).quantity;
}

async function main() {
  const tag = Date.now().toString(36);
  const mk = (name: string, role: "ADMIN" | "DOCTOR") =>
    prisma.user.create({ data: { username: `${name}-${tag}`, password: "x", email: `${name}-${tag}@test.local`, name, role, roles: [role] } });
  const [adminRow, userA, userB] = [await mk("admin", "ADMIN"), await mk("ahmad", "DOCTOR"), await mk("mohammad", "DOCTOR")];
  const doctorA = await prisma.doctor.create({ data: { name: "Ahmad", userId: userA.id } });
  const doctorB = await prisma.doctor.create({ data: { name: "Mohammad", userId: userB.id } });
  const product = await prisma.simpleStockItem.create({ data: { kind: "CLINIC_MATERIALS", name: `Product ${tag}`, quantity: 40 } });
  const admin = mapUser(adminRow);
  const asA = mapUser(userA);

  console.log("1. Same catalog product, independent balances (lab 40 / Ahmad 20 / Mohammad 15)");
  await assignDoctorStockItem({ doctorId: doctorA.id, module: "CLINIC_MATERIALS", itemId: product.id, quantity: 20, userId: admin.id });
  await assignDoctorStockItem({ doctorId: doctorB.id, module: "CLINIC_MATERIALS", itemId: product.id, quantity: 15, userId: admin.id });
  const stockA = await prisma.doctorStockItem.findFirstOrThrow({ where: { doctorId: doctorA.id, itemId: product.id } });
  const stockB = await prisma.doctorStockItem.findFirstOrThrow({ where: { doctorId: doctorB.id, itemId: product.id } });
  assert((await labQty(product.id)) === 40, "assigning to doctors does not touch lab stock");

  console.log("2. -5 from Ahmad changes only Ahmad");
  await moveDoctorStock({ doctorId: doctorA.id, stockId: stockA.id, action: "OUT", amount: 5, reason: "used", userId: admin.id });
  assert((await ownerQty(stockA.id)) === 15, "Ahmad 20 -> 15");
  assert((await ownerQty(stockB.id)) === 15, "Mohammad unchanged at 15");
  assert((await labQty(product.id)) === 40, "lab unchanged at 40");

  console.log("3. Lab movement changes only the lab");
  await updateSimpleStockItem({ id: product.id, delta: -3, performedBy: admin.id });
  assert((await labQty(product.id)) === 37, "lab 40 -> 37");
  assert((await ownerQty(stockA.id)) === 15 && (await ownerQty(stockB.id)) === 15, "doctors unchanged by lab movement");

  console.log("4. A doctor sees only their own stock, read-only");
  const ctxA = await resolveDoctorStockContext(asA, null);
  assert(ctxA.doctorId === doctorA.id && !ctxA.canEdit && ctxA.scope === "doctor", "doctor pinned to own stock, no edit");
  await rejects(() => resolveDoctorStockContext(asA, doctorB.id), isStatus(403), "doctor asking for another doctor's stock gets 403");
  const forbiddenLog = await prisma.auditLog.findFirst({ where: { userId: userA.id, action: "FORBIDDEN_ATTEMPT" } });
  assert(forbiddenLog, "forbidden attempt is audit-logged");
  const listA = await listDoctorStock(ctxA.doctorId, "CLINIC_MATERIALS");
  assert(listA.length === 1 && listA[0]!.quantity === 15 && listA[0]!.stockId === stockA.id, "doctor list holds only own row with own quantity");
  const summaryA = await summarizeDoctorStock(doctorA.id);
  assert(summaryA.CLINIC_MATERIALS.total === 15 && summaryA.ZIRCONIA.items === 0, "summary is per doctor");

  console.log("5. Cross-owner ids are refused by the services");
  await rejects(
    () => moveDoctorStock({ doctorId: doctorA.id, stockId: stockB.id, action: "OUT", amount: 1, userId: admin.id }),
    isStatus(404),
    "moving Mohammad's row under Ahmad's context is refused",
  );
  assert((await ownerQty(stockB.id)) === 15, "Mohammad still 15 after refused cross-owner move");
  assert((await listDoctorStockMovements(doctorA.id, stockB.id)).length === 0, "Ahmad's context cannot read Mohammad's history");
  const historyA = await listDoctorStockMovements(doctorA.id, stockA.id);
  assert(historyA.length === 2 && historyA[0]!.action === "OUT" && historyA[0]!.userName === "admin" && historyA[0]!.reason === "used", "history logs user, action and reason");
  await rejects(
    () => moveDoctorStock({ doctorId: doctorA.id, stockId: stockA.id, action: "OUT", amount: 99, userId: admin.id }),
    isStatus(400),
    "cannot take more than the doctor holds",
  );
  await rejects(
    () => assignDoctorStockItem({ doctorId: doctorA.id, module: "CLINIC_MATERIALS", itemId: product.id, quantity: 1, userId: admin.id }),
    isStatus(409),
    "same product cannot be opened twice for one doctor",
  );
  await rejects(
    () => assignDoctorStockItem({ doctorId: doctorA.id, module: "CLINIC_MATERIALS", itemId: "not-a-catalog-item", quantity: 1, userId: admin.id }),
    isStatus(404),
    "only real catalog items can be assigned",
  );

  console.log("6. The database itself enforces the separation");
  await rejects(
    () => prisma.$executeRawUnsafe(
      `INSERT INTO "DoctorStockMovement" (id, "stockItemId", "doctorId", action, "quantityBefore", "quantityChange", "quantityAfter", "performedBy") VALUES ('x1-${tag}', $1, $2, 'IN', 15, 1, 16, $3)`,
      stockB.id, doctorA.id, admin.id,
    ),
    isDbViolation,
    "movement cannot reference another doctor's stock row (composite FK)",
  );
  await rejects(() => prisma.$executeRawUnsafe(`UPDATE "DoctorStockItem" SET quantity = -1 WHERE id = $1`, stockA.id), isDbViolation, "negative balance rejected by CHECK");
  await rejects(
    () => prisma.$executeRawUnsafe(
      `INSERT INTO "DoctorStockMovement" (id, "stockItemId", "doctorId", action, "quantityBefore", "quantityChange", "quantityAfter", "performedBy") VALUES ('x2-${tag}', $1, $2, 'IN', 15, 1, 99, $3)`,
      stockA.id, doctorA.id, admin.id,
    ),
    isDbViolation,
    "movement math must balance (CHECK)",
  );
  await rejects(() => prisma.doctor.delete({ where: { id: doctorA.id } }), isDbViolation, "a doctor holding stock cannot be hard-deleted");

  console.log("\nFinal balances — lab:", await labQty(product.id), "Ahmad:", await ownerQty(stockA.id), "Mohammad:", await ownerQty(stockB.id));
  console.log("doctor-stock isolation: ALL PASSED");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
