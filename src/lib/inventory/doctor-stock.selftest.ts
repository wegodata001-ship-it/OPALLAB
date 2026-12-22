import { decideDoctorStockAccess, nextDoctorStockQuantity } from "./doctor-stock-access";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const doctorA = { isDoctorPortal: true, hasInventoryModule: false, isSystemAdmin: false, ownDoctorId: "doc-a" };
const unlinkedDoctor = { ...doctorA, ownDoctorId: null };
const admin = { isDoctorPortal: false, hasInventoryModule: true, isSystemAdmin: true, ownDoctorId: null };
const inventoryStaff = { isDoctorPortal: false, hasInventoryModule: true, isSystemAdmin: false, ownDoctorId: null };
const courier = { isDoctorPortal: false, hasInventoryModule: false, isSystemAdmin: false, ownDoctorId: null };

// Doctor: pinned to own stock, read-only, any other doctorId refused.
const own = decideDoctorStockAccess(doctorA, null);
assert(own.ok && own.doctorId === "doc-a" && !own.canEdit && own.scope === "doctor", "doctor reads own stock read-only");
const ownExplicit = decideDoctorStockAccess(doctorA, "doc-a");
assert(ownExplicit.ok && ownExplicit.doctorId === "doc-a", "doctor may name own id");
const other = decideDoctorStockAccess(doctorA, "doc-b");
assert(!other.ok && other.status === 403, "doctor cannot read another doctor's stock");
assert(!decideDoctorStockAccess(unlinkedDoctor, null).ok, "unlinked doctor account has no stock");

// Staff: must pick a doctor; only system admins edit.
const adminView = decideDoctorStockAccess(admin, "doc-b");
assert(adminView.ok && adminView.doctorId === "doc-b" && adminView.canEdit && adminView.scope === "staff", "admin manages chosen doctor");
const noDoctor = decideDoctorStockAccess(admin, "");
assert(!noDoctor.ok && noDoctor.status === 400, "staff must choose a doctor");
const staffView = decideDoctorStockAccess(inventoryStaff, "doc-a");
assert(staffView.ok && !staffView.canEdit, "inventory staff view only");
const courierView = decideDoctorStockAccess(courier, "doc-a");
assert(!courierView.ok && courierView.status === 403, "users without inventory are refused");

// Quantity math stays on the single owner row.
const inA = nextDoctorStockQuantity(20, "IN", 5);
assert(inA.ok && inA.next === 25, "in adds");
const outA = nextDoctorStockQuantity(20, "OUT", 5);
assert(outA.ok && outA.next === 15, "out subtracts");
assert(!nextDoctorStockQuantity(3, "OUT", 5).ok, "cannot go below zero");
const setA = nextDoctorStockQuantity(20, "SET", 0);
assert(setA.ok && setA.next === 0, "set to zero allowed");
assert(!nextDoctorStockQuantity(20, "IN", 0).ok, "zero movement refused");
assert(!nextDoctorStockQuantity(20, "IN", 1.5).ok, "fractions refused");
assert(!nextDoctorStockQuantity(20, "SET", -1).ok, "negative set refused");

console.log("doctor-stock selftest: OK");
