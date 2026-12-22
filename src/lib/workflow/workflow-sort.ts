import type { OrderStatus } from "@/lib/types";

/** Statuses where production work is still required (new + in process). */
const IN_PRODUCTION: ReadonlySet<OrderStatus> = new Set([
  "RECEIVED",
  "FILES_ATTACHED",
  "DESIGN",
  "PRINTING_3D",
  "MILLING",
  "PROCESSING",
  "FINISH",
]);

export function isOrderStillInProduction(status: OrderStatus): boolean {
  return IN_PRODUCTION.has(status);
}

type SortableOrder = {
  status: OrderStatus;
  completionDate?: Date | string | null;
  entryDate?: Date | string | null;
  serialNumber: string;
};

function time(value: Date | string | null | undefined): number | null {
  if (value == null) return null;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? t : null;
}

function compareAsc(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

/**
 * Production tracking display order (view only — never changes data):
 * 1. Orders that still need work first, finished production (packaging) last.
 * 2. Within each group: earliest due date first (no due date last), then oldest entry, then serial.
 * Pricing state is deliberately ignored.
 */
export function compareWorkflowOrders(a: SortableOrder, b: SortableOrder): number {
  const groupA = isOrderStillInProduction(a.status) ? 0 : 1;
  const groupB = isOrderStillInProduction(b.status) ? 0 : 1;
  if (groupA !== groupB) return groupA - groupB;
  return (
    compareAsc(time(a.completionDate), time(b.completionDate)) ||
    compareAsc(time(a.entryDate), time(b.entryDate)) ||
    a.serialNumber.localeCompare(b.serialNumber)
  );
}

export function sortWorkflowOrders<T extends SortableOrder>(orders: readonly T[]): T[] {
  return [...orders].sort(compareWorkflowOrders);
}
