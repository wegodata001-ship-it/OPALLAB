import { inventoryScopeFromPath, scopedInventoryHref, scopedInventoryUrl } from "./inventory-scope";
import { ownerMinimum, ownerQuantity } from "./owner-quantities";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const lab = inventoryScopeFromPath("/inventory/implants");
const doctor = inventoryScopeFromPath("/inventory/doctors/doc-1/implants");
const portal = inventoryScopeFromPath("/portal/inventory/zirconia");

assert(lab.kind === "lab", "lab category page is lab scope");
assert(inventoryScopeFromPath("/inventory/doctors").kind === "lab", "doctor list itself is not a doctor scope");
assert(doctor.kind === "doctor" && doctor.doctorId === "doc-1" && doctor.hubHref === "/inventory/doctors/doc-1", "doctor scope from staff URL");
assert(portal.kind === "portal" && portal.hubHref === "/portal/inventory", "portal scope");
assert(inventoryScopeFromPath("/portal").kind === "lab", "portal home is not an inventory scope");

// Lab requests never change.
assert(scopedInventoryUrl("/api/inventory/implants?heightId=h1", lab) === "/api/inventory/implants?heightId=h1", "lab URL untouched");
// Doctor scope adds the doctor, keeping the query.
assert(scopedInventoryUrl("/api/inventory/implants?heightId=h1", doctor) === "/api/inventory/implants?heightId=h1&doctorId=doc-1", "doctor URL carries doctorId");
assert(scopedInventoryUrl("/api/inventory/zirconia", doctor) === "/api/inventory/zirconia?doctorId=doc-1", "doctor URL without query");
// A forged doctorId in the query is replaced by the page's doctor.
assert(scopedInventoryUrl("/api/inventory/counts?doctorId=x&type=BMMA", doctor).includes("doctorId=doc-1"), "page doctor wins");
// Portal asks for its own stock explicitly; the server pins the doctor.
assert(scopedInventoryUrl("/api/inventory/doctor-parts", portal) === "/api/inventory/doctor-parts?owner=1", "portal URL asks for own stock");
// Shared catalog data and sub-routes are never scoped.
assert(scopedInventoryUrl("/api/inventory/media?module=IMPLANTS", doctor) === "/api/inventory/media?module=IMPLANTS", "media is shared");
assert(scopedInventoryUrl("/api/inventory/drills/export?x=1", doctor) === "/api/inventory/drills/export?x=1", "sub-routes are not scoped");

assert(scopedInventoryHref("/inventory/lab", doctor) === "/inventory/doctors/doc-1", "back link goes to doctor hub");
assert(scopedInventoryHref("/inventory/bmma", portal) === "/portal/inventory/bmma", "category link stays in portal");
assert(scopedInventoryHref("/inventory/reminders?type=BMMA", doctor) === "/inventory/reminders?type=BMMA", "non-category links untouched");
assert(scopedInventoryHref("/inventory/lab", lab) === "/inventory/lab", "lab links untouched");

// Overlay: lab keeps its own numbers; a doctor without a row has nothing, never the lab's quantity.
const stock = new Map([["a", { quantity: 4, minQuantity: 2, updatedAt: "" }]]);
assert(ownerQuantity(undefined, "a", 9, 0) === 9, "lab quantity when no owner");
assert(ownerQuantity(stock, "a", 9, 0) === 4, "doctor quantity overlays");
assert(ownerQuantity(stock, "b", 9, 0) === 0, "unheld item is 0, not the lab quantity");
assert(ownerQuantity(stock, "b", 9, null) === null, "nullable modules show no balance");
assert(ownerMinimum(stock, "b", 5, null) === null, "lab minimum does not leak into doctor stock");

console.log("inventory-scope selftest OK");
