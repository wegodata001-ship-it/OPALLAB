import type { OrderStatus, OrderStatusHistory, User } from "@/lib/types";
import { canDeleteOrders } from "@/lib/user-roles";

export const PENDING_APPROVAL_STATUS = "PENDING_APPROVAL" as const;
export const RETURNED_STATUS = "RETURNED" as const;

export const LAB_APPROVED_NOTE = "אושרה על ידי המעבדה";
export const PENDING_APPROVAL_NOTE = "הזמנה חדשה ממתינה לאישור מנהל";
export const RESUBMIT_NOTE = "ההזמנה נשלחה מחדש לאישור";

/** Orders that must stay out of active production. */
export function isHeldForLabReview(status: OrderStatus | string | null | undefined): boolean {
  return status === PENDING_APPROVAL_STATUS || status === RETURNED_STATUS;
}

/** ADMIN / OWNER only. Secretary can view orders but cannot approve or return. */
export function canReviewDoctorOrders(user: Pick<User, "role" | "roles">): boolean {
  return canDeleteOrders(user);
}

export function latestReturnNote(
  history: Pick<OrderStatusHistory, "status" | "notes" | "createdAt">[] | null | undefined,
): string | null {
  const returned = (history ?? [])
    .filter((row) => row.status === RETURNED_STATUS && row.notes?.trim())
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return returned[0]?.notes?.trim() || null;
}

export function wasApprovedByLab(
  history: Pick<OrderStatusHistory, "notes">[] | null | undefined,
): boolean {
  return (history ?? []).some((row) => row.notes?.includes(LAB_APPROVED_NOTE));
}

export function portalApprovalLabel(order: {
  status: OrderStatus;
  statusHistory?: Pick<OrderStatusHistory, "notes">[] | null;
}): string | null {
  if (order.status === PENDING_APPROVAL_STATUS) return "ממתינה לאישור המעבדה";
  if (order.status === RETURNED_STATUS) return "הוחזרה לתיקון";
  if (
    wasApprovedByLab(order.statusHistory) &&
    (order.status === "RECEIVED" || order.status === "FILES_ATTACHED" || order.status === "DESIGN")
  ) {
    return LAB_APPROVED_NOTE;
  }
  return null;
}
