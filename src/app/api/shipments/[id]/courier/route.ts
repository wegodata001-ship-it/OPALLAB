import { jsonError, jsonOk, parseJsonBody } from "@/lib/api/response";
import { assertCanManageShipments, assertModuleAccess, requireSessionUser } from "@/lib/rbac";
import { assignShipmentCourier } from "@/lib/services/courier.service";

/** Link an existing shipment to a courier (so it appears in that courier's personal area). */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireSessionUser();
    await assertModuleAccess(user, "shipping", "SHIPPING_MODULE");
    await assertCanManageShipments(user);
    const { id } = await context.params;
    const body = await parseJsonBody<{ courierId?: string | null }>(request);
    await assignShipmentCourier(id, body.courierId ?? null, user.id);
    return jsonOk({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
