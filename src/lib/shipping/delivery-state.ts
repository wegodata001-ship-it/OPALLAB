export type ShipmentDeliveryState = "IN_TRANSIT" | "ARRIVED" | "PENDING_APPROVAL" | "DELIVERED";

export const SHIPMENT_DELIVERY_STATE_LABELS: Record<ShipmentDeliveryState, string> = {
  IN_TRANSIT: "בדרך",
  ARRIVED: "הגיע ליעד",
  PENDING_APPROVAL: "ממתין לאישור מנהל",
  DELIVERED: "נמסר",
};

/**
 * Arrival ("הגעתי ליעד") ≠ delivery. The courier's "אישור מסירה" (deliveredAt) waits for a manager;
 * DELIVERED only after manager approval (deliveryApprovedAt) or an order already marked DELIVERED.
 * Nothing upgrades itself.
 */
export function shipmentDeliveryState(input: {
  arrivedAt?: Date | string | null;
  deliveredAt?: Date | string | null;
  deliveryApprovedAt?: Date | string | null;
  orderStatus?: string | null;
}): ShipmentDeliveryState {
  if (input.deliveryApprovedAt || input.orderStatus === "DELIVERED") return "DELIVERED";
  if (input.deliveredAt) return "PENDING_APPROVAL";
  if (input.arrivedAt) return "ARRIVED";
  return "IN_TRANSIT";
}
