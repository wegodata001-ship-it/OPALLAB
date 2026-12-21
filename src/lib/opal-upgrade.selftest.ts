/**
 * Upgrade helpers self-tests (no DB): patient ID, search, courier match, production picks,
 * doctor monthly ledger, doctor progress, courier routing.
 * Run: npx tsx src/lib/opal-upgrade.selftest.ts
 */
import { normalizePatientIdNumber, formatPatientDisplay } from "./orders/patient-id";
import { matchesOrderSearch } from "./orders/order-search";
import { matchCourierId, normalizeCourierPhone } from "./shipping/courier-match";
import {
  STAGE_PICK_FIELDS,
  isProductionPickCategory,
  isProductionPickStage,
  pickCategoryRequiresImage,
  stageForPickCategory,
} from "./workflow/production-picks";
import { buildMonthlyLedger, signedLedgerAmount } from "./accounts/doctor-monthly-ledger";
import { doctorStageStates } from "@/components/portal/doctor-order-progress";
import { getDefaultRoute, canAccessModule } from "./permissions";
import { hasStageCompletionRole } from "./workflow-permissions";
import type { OrderWithRelations, Payment, User, UserRole } from "./types";

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

// Patient ID
assert(normalizePatientIdNumber(" 123-456 789 ") === "123456789", "strips spaces / dashes");
assert(normalizePatientIdNumber("") === null && normalizePatientIdNumber(null) === null, "empty → null");
assert(normalizePatientIdNumber(undefined) === undefined, "undefined keeps existing");
{
  let threw = false;
  try {
    normalizePatientIdNumber("12$4");
  } catch {
    threw = true;
  }
  assert(threw, "rejects illegal characters");
}
assert(formatPatientDisplay({ name: "דנה", idNumber: "123" }) === "דנה / 123", "name / id");
assert(formatPatientDisplay({ name: "דנה", idNumber: null }) === "דנה", "name only when no id");

// Search
const o = {
  serialNumber: "OP26-0042",
  patient: { name: "דנה כהן", idNumber: "039999999" },
  doctor: { name: "ד\"ר לוי" },
} as unknown as OrderWithRelations;
assert(matchesOrderSearch(o, ""), "empty query matches");
assert(matchesOrderSearch(o, "דנה"), "patient name");
assert(matchesOrderSearch(o, "0399"), "patient id");
assert(matchesOrderSearch(o, "לוי"), "doctor name");
assert(matchesOrderSearch(o, "0042"), "serial");
assert(!matchesOrderSearch(o, "משה"), "no false match");
{
  const redacted = { ...o, patient: { name: "דנה כהן", idNumber: null } } as unknown as OrderWithRelations;
  assert(!matchesOrderSearch(redacted, "0399"), "redacted id is not searchable");
}

// Courier match
const couriers = [
  { id: "c1", name: "יוסי", phone: "050-1234567", isActive: true },
  { id: "c2", name: "יוסי", phone: "052-0000000", isActive: true },
  { id: "c3", name: "רון", phone: "+972 54 1111111", isActive: true },
];
assert(normalizeCourierPhone("+972 54 1111111") === "0541111111", "972 → 0");
assert(matchCourierId(couriers, "יוסי", "0501234567") === "c1", "name + phone exact");
assert(matchCourierId(couriers, "רון", "054-1111111") === "c3", "intl phone");
assert(matchCourierId(couriers, "יוסי", "") === null, "ambiguous name → null");
assert(matchCourierId(couriers, "אחר", "0501234567") === null, "name mismatch → null");

// Production picks
assert(isProductionPickStage("DESIGN") && isProductionPickStage("MILLING") && !isProductionPickStage("FINISH"), "pick stages");
assert(STAGE_PICK_FIELDS.PRINTING_3D!.map((f) => f.kind).join() === "PRINTER,PRINT_MATERIAL", "printing fields");
assert(stageForPickCategory("MILLING_MACHINE") === "MILLING", "machine → milling");
assert(isProductionPickCategory("DESIGNER") && !isProductionPickCategory("CROWN"), "pick categories");
assert(STAGE_PICK_FIELDS.MILLING!.map((f) => f.kind).join() === "MILLING_MACHINE,MILLING_MATERIAL", "machine above material");
assert(
  !pickCategoryRequiresImage("DESIGNER") &&
    (["PRINTER", "PRINT_MATERIAL", "MILLING_MACHINE", "MILLING_MATERIAL"] as const).every(pickCategoryRequiresImage),
  "designers are name-only, galleries need an image",
);
assert(Object.values(STAGE_PICK_FIELDS).flat().every((f) => f.addLabel), "every pick list has a + add action");

function u(roles: UserRole[]): User {
  return { id: roles.join(), role: roles[0], roles } as unknown as User;
}
assert(hasStageCompletionRole(u(["DESIGNER"]), "DESIGN"), "designer may pick designer");
assert(!hasStageCompletionRole(u(["DESIGNER"]), "MILLING"), "designer may not pick milling machine");
assert(hasStageCompletionRole(u(["ADMIN"]), "PRINTING_3D"), "admin may pick anything");

// Monthly ledger (PAYMENT +, CHARGE/ADJUSTMENT −), anchored to Doctor.balance
{
  const p = (id: string, type: Payment["type"], amount: number, iso: string) =>
    ({ id, type, amount, createdAt: new Date(iso), doctorId: "d" }) as unknown as Payment;
  const ledger = [
    p("1", "CHARGE", 1000, "2026-10-05T10:00:00"),
    p("2", "PAYMENT", 400, "2026-10-20T10:00:00"),
    p("3", "CHARGE", 500, "2026-11-03T10:00:00"),
    p("4", "ADJUSTMENT", -100, "2026-11-04T10:00:00"),
    p("5", "SALARY", 9999, "2026-11-05T10:00:00"),
  ];
  assert(signedLedgerAmount(ledger[3]!) === 100, "negative adjustment is a credit");
  const rows = buildMonthlyLedger(ledger, -1000);
  assert(rows.length === 2 && rows[0]!.month === "2026-11", "newest month first");
  assert(rows[0]!.charges === 400 && rows[0]!.payments === 0, "nov charges include signed adjustment, salary ignored");
  assert(rows[0]!.closingBalance === -1000, "latest closing = official balance");
  assert(rows[1]!.charges === 1000 && rows[1]!.payments === 400 && rows[1]!.closingBalance === -600, "oct derived backwards");
}

// Doctor progress from real completion data
{
  const at = new Date("2026-12-01T09:00:00");
  const mid = doctorStageStates({ status: "MILLING", completedStages: { DESIGN: { completedAt: at } } } as never);
  assert(mid.find((s) => s.status === "DESIGN")!.state === "COMPLETED", "design done");
  assert(mid.find((s) => s.status === "MILLING")!.state === "CURRENT", "milling in progress");
  assert(mid.find((s) => s.status === "FINISH")!.state === "WAITING", "finish waiting");
  const shipped = doctorStageStates({ status: "SHIPPED", completedStages: {} } as never);
  assert(shipped.every((s) => s.state === "COMPLETED"), "shipped → all done");
}

// Courier routing / module isolation
{
  const courier = u(["COURIER"]);
  assert(getDefaultRoute(courier) === "/courier", "courier lands on /courier");
  assert(canAccessModule(courier, "courier") && !canAccessModule(courier, "orders"), "courier module only");
  assert(!canAccessModule(courier, "shipping") && !canAccessModule(courier, "dashboard"), "no shipping / dashboard");
  assert(!canAccessModule(u(["DESIGNER"]), "courier"), "staff have no courier portal");
}

console.log("opal-upgrade selftest: OK");
