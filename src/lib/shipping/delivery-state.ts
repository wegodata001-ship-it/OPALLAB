export type ShipmentDeliveryState = "IN_TRANSIT" | "ARRIVED" | "DELIVERED";

export const SHIPMENT_DELIVERY_STATE_LABELS: Record<ShipmentDeliveryState, string> = {
  IN_TRANSIT: "בדרך",
  ARRIVED: "הגיע ליעד",
  DELIVERED: "נמסר",
};

/**
 * Arrival ("הגעתי ליעד") ≠ delivery. DELIVERED only after an explicit delivery confirmation
 * (shipment.deliveredAt) or an order already marked DELIVERED. Arrival never upgrades itself.
 */
export function shipmentDeliveryState(input: {
  arrivedAt?: Date | string | null;
  deliveredAt?: Date | string | null;
  orderStatus?: string | null;
}): ShipmentDeliveryState {
  if (input.deliveredAt || input.orderStatus === "DELIVERED") return "DELIVERED";
  if (input.arrivedAt) return "ARRIVED";
  return "IN_TRANSIT";
}
