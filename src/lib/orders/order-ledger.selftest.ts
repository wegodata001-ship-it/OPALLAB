import {
  shouldBillOrderOnStatusTransition,
  workChargeDescription,
  priceAdjustmentDescription,
  shouldCreateWorkCharge,
  chargeOrderAfterLatePricing,
  ensureOrderWorkCharge,
} from "./order-ledger";
import type { Prisma } from "@prisma/client";
import { isOrderPricePending } from "./price-pending";
import { canEditOrderFinalPrice } from "@/lib/permissions";
import type { UserRole } from "@/lib/types";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

function run() {
  assert(shouldBillOrderOnStatusTransition("FINISH", "PACKAGING"), "FINISH→PACKAGING bills");
  assert(shouldBillOrderOnStatusTransition("DESIGN", "PACKAGING"), "DESIGN→PACKAGING bills");
  assert(shouldBillOrderOnStatusTransition("FINISH", "SHIPPED"), "FINISH→SHIPPED bills");
  assert(!shouldBillOrderOnStatusTransition("PACKAGING", "SHIPPED"), "PACKAGING→SHIPPED no rebill");
  assert(!shouldBillOrderOnStatusTransition("SHIPPED", "DELIVERED"), "SHIPPED→DELIVERED no rebill");
  assert(!shouldBillOrderOnStatusTransition("DESIGN", "PRINTING_3D"), "mid pipeline no bill");
  assert(workChargeDescription("OP26-1") === "חיוב עבודה OP26-1", "desc");

  const adj = priceAdjustmentDescription({
    serialNumber: "OP26-1",
    previousAmount: 810,
    newAmount: 750,
    reason: "הנחה",
  });
  assert(adj.includes("810"), "adj old");
  assert(adj.includes("750"), "adj new");
  assert(adj.includes("-60"), "adj delta");
  assert(adj.includes("הנחה"), "adj reason");

  const up = priceAdjustmentDescription({
    serialNumber: "OP26-1",
    previousAmount: 810,
    newAmount: 900,
    reason: "תוספת",
  });
  assert(up.includes("+90"), "up delta");

  assert(!shouldCreateWorkCharge(null), "null price → no CHARGE (pending pricing)");
  assert(!shouldCreateWorkCharge(undefined), "undefined price → no CHARGE");
  assert(!shouldCreateWorkCharge(0), "zero price → no 0₪ CHARGE");
  assert(!shouldCreateWorkCharge(-5), "negative price → no CHARGE");
  assert(!shouldCreateWorkCharge(Number.NaN), "NaN price → no CHARGE");
  assert(shouldCreateWorkCharge(500), "positive price → CHARGE");

  assert(isOrderPricePending({ totalPrice: null }), "null price is pending");
  assert(isOrderPricePending({ totalPrice: undefined }), "missing price is pending");
  assert(!isOrderPricePending({ totalPrice: 0 }), "explicit zero is priced");
  assert(!isOrderPricePending({ totalPrice: 450 }), "priced order is not pending");
  assert(!isOrderPricePending({ totalPrice: null, otherWorkKind: "REWORK_FREE" }), "free rework never pending");

  const as = (...roles: UserRole[]) => ({ role: roles[0], roles });
  assert(canEditOrderFinalPrice(as("ADMIN")), "admin may set manual price");
  assert(canEditOrderFinalPrice(as("OWNER")), "owner may set manual price");
  for (const role of ["SECRETARY", "DESIGNER", "FINISH", "PACKAGING", "DOCTOR", "COURIER"] as const) {
    assert(!canEditOrderFinalPrice(as(role)), `${role} may not set manual price`);
  }

}

type FakeCharge = { id: string; orderId: string; amount: number; type: string; doctorId: string };

function fakeTx(existing: FakeCharge[] = []) {
  const charges = [...existing];
  const balance = { delta: 0 };
  const tx = {
    $queryRaw: async () => [],
    payment: {
      findUnique: async ({ where }: { where: { id: string } }) => charges.find((c) => c.id === where.id) ?? null,
      findFirst: async ({ where }: { where: { orderId: string } }) =>
        charges.find((c) => c.orderId === where.orderId && c.type === "CHARGE") ?? null,
      create: async ({ data }: { data: Omit<FakeCharge, "id"> }) => {
        const row = { ...data, id: `c${charges.length + 1}` };
        charges.push(row);
        return row;
      },
    },
    doctor: {
      update: async ({ data }: { data: { balance: { decrement: number } } }) => {
        balance.delta -= data.balance.decrement;
      },
    },
    order: { update: async () => ({}) },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, charges, balance };
}

async function runLatePricing() {
  const base = {
    orderId: "o1",
    serialNumber: "OP26-1",
    doctorId: "d1",
    patientName: null,
    ledgerChargeId: null,
    actorId: "admin",
  };

  // Finished while pending → price entered later → exactly one CHARGE.
  let f = fakeTx();
  let r = await chargeOrderAfterLatePricing(f.tx, {
    ...base,
    status: "PACKAGING",
    previousTotalPrice: null,
    newTotalPrice: 650,
  });
  assert(r?.created && f.charges.length === 1 && f.charges[0].amount === 650, "late price creates one CHARGE");
  assert(f.balance.delta === -650, "balance moves by the charge once");

  // Saving the same price again never double-charges.
  r = await chargeOrderAfterLatePricing(f.tx, {
    ...base,
    status: "PACKAGING",
    previousTotalPrice: null,
    newTotalPrice: 650,
  });
  assert(!r?.created && f.charges.length === 1, "no second CHARGE");

  // Still in production → no CHARGE yet (billed on completion).
  f = fakeTx();
  r = await chargeOrderAfterLatePricing(f.tx, {
    ...base,
    status: "MILLING",
    previousTotalPrice: null,
    newTotalPrice: 650,
  });
  assert(r === null && f.charges.length === 0, "in-production order not charged on price entry");

  // Zero / still-missing price → no 0₪ CHARGE.
  for (const newTotalPrice of [0, null]) {
    f = fakeTx();
    r = await chargeOrderAfterLatePricing(f.tx, {
      ...base,
      status: "SHIPPED",
      previousTotalPrice: null,
      newTotalPrice,
    });
    assert(r === null && f.charges.length === 0, `no CHARGE for price ${newTotalPrice}`);
  }

  // Order that already had a price (legacy, unbilled) is never charged retroactively.
  f = fakeTx();
  r = await chargeOrderAfterLatePricing(f.tx, {
    ...base,
    status: "DELIVERED",
    previousTotalPrice: 400,
    newTotalPrice: 450,
  });
  assert(r === null && f.charges.length === 0, "priced legacy order untouched");

  // Free rework is never billed.
  f = fakeTx();
  r = await chargeOrderAfterLatePricing(f.tx, {
    ...base,
    status: "PACKAGING",
    previousTotalPrice: null,
    previousOtherWorkKind: "REWORK_FREE",
    newTotalPrice: 300,
  });
  assert(r === null && f.charges.length === 0, "free rework not charged");

  // Completing production with no price → ensureOrderWorkCharge creates nothing.
  f = fakeTx();
  const done = await ensureOrderWorkCharge(f.tx, { ...base, totalPrice: null });
  assert(!done.created && f.charges.length === 0, "completion without price creates no CHARGE");
}

run();
runLatePricing()
  .then(() => console.log("order-ledger.selftest: ALL PASSED"))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
