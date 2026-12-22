export const PRICE_PENDING_LABEL = "ממתין לתמחור";

/**
 * NULL ≠ ZERO. A missing price never blocks production; the order is "pending pricing"
 * and gets no ledger CHARGE until a price editor sets a final price.
 * Free rework is never pending (always 0, no CHARGE).
 */
export function isOrderPricePending(order: {
  totalPrice?: number | null;
  otherWorkKind?: string | null;
}): boolean {
  if (order.otherWorkKind === "REWORK_FREE") return false;
  return order.totalPrice == null || !Number.isFinite(order.totalPrice);
}
