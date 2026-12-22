import type { OrderStatus, StageCompletion } from "@/lib/types";
import { ORDER_PIPELINE, PRODUCTION_STAGES, getProductionStageState } from "@/lib/workflow-permissions";

type ProductionOrder = {
  status: OrderStatus;
  completedStages?: Partial<Record<OrderStatus, StageCompletion>> | null;
};

const LAST_STAGE_INDEX = ORDER_PIPELINE.indexOf(PRODUCTION_STAGES[PRODUCTION_STAGES.length - 1].status);

/**
 * Production is finished when every stage shown on the production board is completed — the same
 * rule that paints the stage checkmarks. The overall order status is not enough: many orders have
 * all stages signed while their status was never advanced. Pricing state is deliberately ignored.
 */
export function isProductionComplete(order: ProductionOrder): boolean {
  if (order.status === "CANCELLED") return false;
  const statusIndex = ORDER_PIPELINE.indexOf(order.status);
  if (statusIndex > LAST_STAGE_INDEX) return true;
  const completed = (order.completedStages ?? {}) as Record<string, StageCompletion>;
  return PRODUCTION_STAGES.every(
    (stage) => getProductionStageState(stage.status, order.status, completed) === "COMPLETED",
  );
}

export type WorkflowProgressFilter = "ALL" | "IN_PROGRESS" | "COMPLETED";

export function matchesWorkflowProgress(order: ProductionOrder, filter: WorkflowProgressFilter): boolean {
  if (filter === "ALL") return true;
  return isProductionComplete(order) === (filter === "COMPLETED");
}

type SortableOrder = ProductionOrder & {
  completionDate?: Date | string | null;
  entryDate?: Date | string | null;
  serialNumber: string;
};

function time(value: Date | string | null | undefined): number | null {
  if (value == null || value === "") return null;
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
 * 1. Orders that still need production work first, finished production last.
 * 2. Within each group: due date ascending by real date value (overdue first), no due date last,
 *    then oldest entry, then serial number for a stable order.
 */
export function compareWorkflowOrders(a: SortableOrder, b: SortableOrder): number {
  const groupA = isProductionComplete(a) ? 1 : 0;
  const groupB = isProductionComplete(b) ? 1 : 0;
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
