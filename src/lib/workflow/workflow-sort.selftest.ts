import { sortWorkflowOrders } from "./workflow-sort";
import type { OrderStatus } from "@/lib/types";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const o = (serialNumber: string, status: OrderStatus, completionDate: string | null, entryDate = "2026-12-01") => ({
  serialNumber,
  status,
  completionDate: completionDate ? new Date(completionDate) : null,
  entryDate: new Date(entryDate),
  totalPrice: null as number | null,
});

const input = [
  o("PACK-EARLY", "PACKAGING", "2026-12-01"),
  o("MILL-LATE", "MILLING", "2026-12-30"),
  o("NEW-NODATE", "RECEIVED", null),
  o("DESIGN-SOON", "DESIGN", "2026-12-23"),
  o("FINISH-SOON-OLD", "FINISH", "2026-12-23", "2026-11-01"),
  o("PACK-LATE", "PACKAGING", "2026-12-28"),
];
const before = JSON.stringify(input);
const sorted = sortWorkflowOrders(input).map((x) => x.serialNumber);

assert(
  JSON.stringify(sorted) ===
    JSON.stringify(["FINISH-SOON-OLD", "DESIGN-SOON", "MILL-LATE", "NEW-NODATE", "PACK-EARLY", "PACK-LATE"]),
  `unexpected order: ${sorted.join(", ")}`,
);
assert(JSON.stringify(input) === before, "input not mutated");

const pending = sortWorkflowOrders([o("PACK-PENDING-PRICE", "PACKAGING", "2026-12-01"), o("IN-WORK", "PROCESSING", "2027-01-10")]);
assert(pending[0].serialNumber === "IN-WORK", "pending price does not lift a finished order above in-production work");

console.log("workflow-sort.selftest: ALL PASSED");
