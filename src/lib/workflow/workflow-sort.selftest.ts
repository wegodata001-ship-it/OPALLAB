import { isProductionComplete, matchesWorkflowProgress, sortWorkflowOrders } from "./workflow-sort";
import type { OrderStatus, StageCompletion } from "@/lib/types";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const ALL_STAGES: OrderStatus[] = ["DESIGN", "PRINTING_3D", "MILLING", "PROCESSING", "FINISH", "PACKAGING"];
const signed = (stages: OrderStatus[]) =>
  Object.fromEntries(stages.map((s) => [s, { completedBy: "u", completedAt: "2026-12-01T10:00:00.000Z" }])) as Partial<
    Record<OrderStatus, StageCompletion>
  >;

const o = (
  serialNumber: string,
  status: OrderStatus,
  completionDate: string | null,
  opts: { stages?: OrderStatus[]; entryDate?: string; totalPrice?: number | null } = {},
) => ({
  serialNumber,
  status,
  completionDate: completionDate ? new Date(completionDate) : null,
  entryDate: new Date(opts.entryDate ?? "2026-12-01"),
  totalPrice: opts.totalPrice ?? null,
  completedStages: signed(opts.stages ?? []),
});

// --- completion rule (screenshot cases: OP26-7695 / OP26-5529 = all stages signed, status still RECEIVED, no price)
assert(isProductionComplete(o("OP26-7695", "RECEIVED", "2026-12-11", { stages: ALL_STAGES })), "all stages signed = complete despite RECEIVED");
assert(!isProductionComplete(o("OP26-5770", "RECEIVED", "2026-12-23")), "new order without stages = in progress");
assert(!isProductionComplete(o("PACK-OPEN", "PACKAGING", null, { stages: ALL_STAGES.slice(0, 5) })), "packaging not signed = still work");
assert(isProductionComplete(o("PACK-DONE", "PACKAGING", null, { stages: ALL_STAGES })), "packaging signed = complete");
assert(!isProductionComplete(o("PART", "RECEIVED", null, { stages: ["DESIGN", "MILLING"] })), "partially signed = in progress");
assert(isProductionComplete(o("SHIP", "SHIPPED", null)), "past production = complete");
assert(
  isProductionComplete(o("PRICE-PENDING", "RECEIVED", "2026-12-01", { stages: ALL_STAGES, totalPrice: null })) ===
    isProductionComplete(o("PRICED", "RECEIVED", "2026-12-01", { stages: ALL_STAGES, totalPrice: 500 })),
  "pricing never affects production state",
);

// --- sort: replica of the screenshot list + cross-year due dates
const input = [
  o("OP26-7695", "RECEIVED", "2026-12-11", { stages: ALL_STAGES }),
  o("OP26-4464", "RECEIVED", "2026-12-13"),
  o("OP26-5529", "RECEIVED", "2026-12-14", { stages: ALL_STAGES }),
  o("OP26-5770", "RECEIVED", "2026-12-23"),
  o("OP26-9112", "RECEIVED", "2026-12-25"),
  o("OP26-8622", "RECEIVED", null),
  o("FEB-2027", "MILLING", "2027-02-25"),
  o("JAN-2027", "DESIGN", "2027-01-05"),
  o("SAME-DAY-NEWER", "DESIGN", "2026-12-23", { entryDate: "2026-12-20" }),
  o("SAME-DAY-OLDER", "DESIGN", "2026-12-23", { entryDate: "2026-11-20" }),
  o("DONE-NODATE", "PACKAGING", null, { stages: ALL_STAGES }),
];
const before = JSON.stringify(input);
const sorted = sortWorkflowOrders(input).map((x) => x.serialNumber);
const expected = [
  "OP26-4464", // overdue, in progress
  "SAME-DAY-OLDER",
  "OP26-5770",
  "SAME-DAY-NEWER",
  "OP26-9112",
  "JAN-2027",
  "FEB-2027",
  "OP26-8622", // no due date — last of in-progress
  "OP26-7695", // completed group
  "OP26-5529",
  "DONE-NODATE",
];
assert(JSON.stringify(sorted) === JSON.stringify(expected), `unexpected order: ${sorted.join(", ")}`);
assert(JSON.stringify(input) === before, "input not mutated");
assert(
  JSON.stringify(sortWorkflowOrders([...input].reverse()).map((x) => x.serialNumber)) === JSON.stringify(expected),
  "stable regardless of input order",
);

// string dates from the API sort by real date value, not text
const fromApi = sortWorkflowOrders([
  { ...o("B", "DESIGN", null), completionDate: "2027-01-05T00:00:00.000Z" as unknown as Date },
  { ...o("A", "DESIGN", null), completionDate: "2026-12-25T00:00:00.000Z" as unknown as Date },
]);
assert(fromApi[0].serialNumber === "A", "ISO strings compared as dates");

// due date change re-sorts
const moved = input.map((x) => (x.serialNumber === "FEB-2027" ? { ...x, completionDate: new Date("2026-12-12") } : x));
assert(sortWorkflowOrders(moved)[0].serialNumber === "FEB-2027", "changed due date updates position");

// --- filter
const inProgress = input.filter((x) => matchesWorkflowProgress(x, "IN_PROGRESS")).map((x) => x.serialNumber);
const completed = input.filter((x) => matchesWorkflowProgress(x, "COMPLETED")).map((x) => x.serialNumber);
assert(inProgress.length === 8 && !inProgress.includes("OP26-7695") && !inProgress.includes("OP26-5529"), "in-progress filter");
assert(JSON.stringify(completed) === JSON.stringify(["OP26-7695", "OP26-5529", "DONE-NODATE"]), "completed filter");
assert(input.filter((x) => matchesWorkflowProgress(x, "ALL")).length === input.length, "all filter");

console.log("workflow-sort.selftest: ALL PASSED");
