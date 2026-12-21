/**
 * Snapshot isolation self-tests (no DB): doctor / lab staff / admin views.
 * Run: npx tsx src/lib/access-control.selftest.ts
 */
import { filterSnapshotForUser } from "./access-control";
import type { AppDataSnapshot } from "@/lib/services/app-data.service";
import type { User, UserRole } from "@/lib/types";

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

const now = new Date();

function user(id: string, roles: UserRole[], extra: Partial<User> = {}): User {
  return {
    id,
    username: id,
    password: "",
    email: `${id}@lab.test`,
    name: id,
    phone: "0500000000",
    role: roles[0],
    roles,
    authUserId: `auth-${id}`,
    nfcTagId: `nfc-${id}`,
    address: "addr",
    salary: 12000,
    salaryType: "MONTHLY",
    hourlyRate: 60,
    color: "#000",
    isActive: true,
    createdAt: now,
    updatedAt: now,
    ...extra,
  };
}

const admin = user("admin", ["ADMIN"]);
const designer = user("designer", ["DESIGNER"]);
const drA = user("dr-a", ["DOCTOR"]);
const drB = user("dr-b", ["DOCTOR"]);

function order(id: string, doctorId: string) {
  return {
    id,
    serialNumber: `OP26-${id}`,
    doctorId,
    assignedDesigner: designer,
    processingEmployee: designer,
    finishEmployee: null,
    doctorParts: [],
  } as unknown as AppDataSnapshot["orders"][number];
}

const snapshot = {
  users: [admin, designer, drA, drB],
  doctors: [
    { id: "doc-a", userId: drA.id, name: "A" },
    { id: "doc-b", userId: drB.id, name: "B" },
  ],
  couriers: [{ id: "c1", name: "courier", phone: "1", isActive: true }],
  payments: [
    { id: "p-a", doctorId: "doc-a" },
    { id: "p-b", doctorId: "doc-b" },
  ],
  orders: [order("o-a", "doc-a"), order("o-b", "doc-b")],
  inventory: [{ id: "i1" }],
  inventoryCategories: [],
  movements: [],
  shipments: [
    { id: "s-a", orderId: "o-a" },
    { id: "s-b", orderId: "o-b" },
  ],
  attendance: [{ id: "att" }],
  labSettings: { labLatitude: 32.1, labLongitude: 35.2, geofenceRadiusMeters: 100, gateToken: "secret" },
  warehouses: [],
  auditLogs: [],
  splintTypes: [],
  orderCatalog: [],
  doctorPrices: [
    { id: "dp-a", doctorId: "doc-a" },
    { id: "dp-b", doctorId: "doc-b" },
  ],
} as unknown as AppDataSnapshot;

// Doctor A sees only own rows, no staff identities, no lab settings
{
  const view = filterSnapshotForUser(snapshot, drA);
  assert(view.orders.length === 1 && view.orders[0].id === "o-a", "doctor sees only own orders");
  assert(view.orders[0].assignedDesigner === null, "doctor gets no designer object");
  assert(view.orders[0].processingEmployee === null, "doctor gets no processing employee");
  assert(view.payments.length === 1 && view.payments[0].doctorId === "doc-a", "doctor sees own payments only");
  assert(view.doctorPrices.length === 1 && view.doctorPrices[0].doctorId === "doc-a", "own price book only");
  assert(view.shipments.length === 1 && view.shipments[0].id === "s-a", "own shipments only");
  assert(view.doctors.length === 1 && view.doctors[0].id === "doc-a", "own doctor profile only");
  assert(view.users.length === 0 && view.couriers.length === 0, "no users / couriers");
  assert(view.inventory.length === 0 && view.attendance.length === 0, "no inventory / attendance");
  assert(view.labSettings.gateToken === null && view.labSettings.labLatitude === null, "lab settings hidden");
}

// Doctor without a linked profile sees nothing
{
  const orphan = user("dr-x", ["DOCTOR"]);
  const view = filterSnapshotForUser(snapshot, orphan);
  assert(view.orders.length === 0 && view.payments.length === 0, "unlinked doctor sees nothing");
}

// Lab staff: all orders, but embedded staff is redacted
{
  const view = filterSnapshotForUser(snapshot, designer);
  assert(view.orders.length === 2, "staff sees all orders");
  const d = view.orders[0].assignedDesigner!;
  assert(d.name === "designer", "staff keeps designer name");
  assert(d.salary === null && d.hourlyRate === null && d.salaryType === null, "salary redacted");
  assert(d.phone === null && d.address === null && d.email === "", "contact redacted");
  assert(d.nfcTagId === null && d.authUserId === null, "nfc / auth id redacted");
  assert(view.labSettings.gateToken === null, "gate token hidden from staff");
  assert(view.payments.length === 0 && view.users.length === 0, "no payments / users for staff");
  assert(snapshot.orders[0].assignedDesigner!.salary === 12000, "source snapshot not mutated");
}

// Admin keeps full data
{
  const view = filterSnapshotForUser(snapshot, admin);
  assert(view.orders[0].assignedDesigner!.salary === 12000, "admin keeps salary");
  assert(view.labSettings.gateToken === "secret", "admin keeps lab settings");
  assert(view.users.length === 4 && view.payments.length === 2, "admin keeps users / payments");
}

console.log("access-control selftest: OK");
