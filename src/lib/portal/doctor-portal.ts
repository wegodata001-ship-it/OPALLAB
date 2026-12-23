import type { OrderStatus, StageCompletion, TransactionType } from "@/lib/types";
import { PRODUCTION_STAGES, getProductionStageState } from "@/lib/workflow-permissions";
import { isProductionComplete } from "@/lib/workflow/workflow-sort";
import { shipmentDeliveryState, type ShipmentDeliveryState } from "@/lib/shipping/delivery-state";
import { ledgerMonthKey } from "@/lib/accounts/doctor-monthly-ledger";

/** Disjoint buckets for the doctor home cards and the orders filter. */
export type PortalBucket = "AWAITING_APPROVAL" | "RETURNED" | "IN_PROGRESS" | "COMPLETED" | "AWAITING_DELIVERY" | "DELIVERED" | "CANCELLED";

export const PORTAL_BUCKET_LABELS: Record<PortalBucket, string> = {
  AWAITING_APPROVAL: "ממתינה לאישור המעבדה",
  RETURNED: "הוחזרה לתיקון",
  IN_PROGRESS: "בתהליך ייצור",
  COMPLETED: "הושלמו — ממתינות למשלוח",
  AWAITING_DELIVERY: "בדרך / ממתינות למסירה",
  DELIVERED: "נמסרו",
  CANCELLED: "בוטלו",
};

export type PortalOrder = {
  serialNumber: string;
  status: OrderStatus;
  completedStages?: Partial<Record<OrderStatus, StageCompletion>> | null;
  completionDate?: Date | string | null;
  entryDate?: Date | string | null;
  shipment?: {
    shippedAt?: Date | string | null;
    arrivedAt?: Date | string | null;
    deliveredAt?: Date | string | null;
    deliveryApprovedAt?: Date | string | null;
  } | null;
};

/** Orders a doctor should see in lists: drafts and recycle-bin rows are never shown. */
export function isPortalVisible(order: Pick<PortalOrder, "status">): boolean {
  return order.status !== "DRAFT" && order.status !== "DELETED";
}

export function portalDeliveryState(order: PortalOrder): ShipmentDeliveryState | null {
  const shipped = order.status === "SHIPPED" || order.status === "DELIVERED" || Boolean(order.shipment?.shippedAt);
  if (!shipped) return null;
  return shipmentDeliveryState({
    arrivedAt: order.shipment?.arrivedAt,
    deliveredAt: order.shipment?.deliveredAt,
    deliveryApprovedAt: order.shipment?.deliveryApprovedAt,
    orderStatus: order.status,
  });
}

/**
 * Delivered only after manager approval (same rule as shipping). A courier-confirmed delivery that
 * awaits approval stays in "awaiting delivery"; production done but not shipped is "completed".
 */
export function portalOrderBucket(order: PortalOrder): PortalBucket {
  if (order.status === "CANCELLED") return "CANCELLED";
  if (order.status === "PENDING_APPROVAL") return "AWAITING_APPROVAL";
  if (order.status === "RETURNED") return "RETURNED";
  const delivery = portalDeliveryState(order);
  if (delivery === "DELIVERED") return "DELIVERED";
  if (delivery) return "AWAITING_DELIVERY";
  if (isProductionComplete(order)) return "COMPLETED";
  return "IN_PROGRESS";
}

/** Real stage progress from completedStages — the same states the production board paints. */
export function portalStageProgress(order: PortalOrder): { done: number; total: number; percent: number; currentLabel: string | null } {
  if (order.status === "PENDING_APPROVAL" || order.status === "RETURNED") {
    return { done: 0, total: PRODUCTION_STAGES.length, percent: 0, currentLabel: order.status === "RETURNED" ? "הוחזרה לתיקון" : "ממתינה לאישור המעבדה" };
  }
  const finished = order.status === "SHIPPED" || order.status === "DELIVERED";
  const completed = (order.completedStages ?? {}) as Record<string, StageCompletion>;
  let done = 0;
  let currentLabel: string | null = null;
  for (const stage of PRODUCTION_STAGES) {
    const state = finished ? "COMPLETED" : getProductionStageState(stage.status, order.status, completed);
    if (state === "COMPLETED") done += 1;
    else if (state === "CURRENT" && !currentLabel) currentLabel = stage.label;
  }
  const total = PRODUCTION_STAGES.length;
  return { done, total, percent: total === 0 ? 0 : Math.round((done / total) * 100), currentLabel };
}

function time(value: Date | string | null | undefined): number | null {
  if (value == null || value === "") return null;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? t : null;
}

const BUCKET_RANK: Record<PortalBucket, number> = { RETURNED: 0, AWAITING_APPROVAL: 1, IN_PROGRESS: 2, COMPLETED: 3, AWAITING_DELIVERY: 4, DELIVERED: 5, CANCELLED: 6 };

/** Open work first, then nearest due date (no date last), then newest entry, then serial. */
export function comparePortalOrders(a: PortalOrder, b: PortalOrder): number {
  const rank = BUCKET_RANK[portalOrderBucket(a)] - BUCKET_RANK[portalOrderBucket(b)];
  if (rank !== 0) return rank;
  const dueA = time(a.completionDate);
  const dueB = time(b.completionDate);
  if (dueA !== dueB) {
    if (dueA === null) return 1;
    if (dueB === null) return -1;
    return dueA - dueB;
  }
  const entry = (time(b.entryDate) ?? 0) - (time(a.entryDate) ?? 0);
  return entry || a.serialNumber.localeCompare(b.serialNumber);
}

export type PortalOrderFilter = {
  bucket: PortalBucket | "ALL" | "OPEN";
  dateField: "entry" | "due";
  /** YYYY-MM-DD, inclusive, lab time. */
  from?: string;
  to?: string;
};

function dayKey(value: Date | string | null | undefined): string | null {
  const t = time(value);
  if (t === null) return null;
  return new Date(t).toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
}

export function matchesPortalFilter(order: PortalOrder, filter: PortalOrderFilter): boolean {
  const bucket = portalOrderBucket(order);
  if (filter.bucket === "OPEN" && (bucket === "DELIVERED" || bucket === "CANCELLED")) return false;
  if (filter.bucket !== "ALL" && filter.bucket !== "OPEN" && bucket !== filter.bucket) return false;
  if (filter.from || filter.to) {
    const day = dayKey(filter.dateField === "due" ? order.completionDate : order.entryDate);
    if (!day) return false;
    if (filter.from && day < filter.from) return false;
    if (filter.to && day > filter.to) return false;
  }
  return true;
}

export type PortalLedgerEntry = { type: TransactionType; amount: number; createdAt: Date | string };

export function portalHomeStats(input: { orders: PortalOrder[]; payments: PortalLedgerEntry[]; balance: number; now?: Date }) {
  const counts: Record<PortalBucket, number> = { AWAITING_APPROVAL: 0, RETURNED: 0, IN_PROGRESS: 0, COMPLETED: 0, AWAITING_DELIVERY: 0, DELIVERED: 0, CANCELLED: 0 };
  for (const order of input.orders) {
    if (!isPortalVisible(order)) continue;
    counts[portalOrderBucket(order)] += 1;
  }
  const month = ledgerMonthKey(input.now ?? new Date());
  let paidThisMonth = 0;
  for (const p of input.payments) {
    if (p.type === "PAYMENT" && ledgerMonthKey(p.createdAt) === month) paidThisMonth += p.amount;
  }
  return {
    counts,
    paidThisMonth: Math.round(paidThisMonth * 100) / 100,
    /** Doctor.balance is negative while the doctor owes the lab. */
    balanceDue: input.balance < 0 ? Math.round(-input.balance * 100) / 100 : 0,
    credit: input.balance > 0 ? Math.round(input.balance * 100) / 100 : 0,
  };
}
