import { jsonError, jsonOk } from "@/lib/api/response";
import { assertModuleAccess, requireSessionUser } from "@/lib/rbac";
import { listCourierShipments } from "@/lib/services/courier.service";

/** Courier personal area — only shipments linked to the signed-in courier. */
export async function GET() {
  try {
    const user = await requireSessionUser();
    await assertModuleAccess(user, "courier", "COURIER_SHIPMENTS");
    return jsonOk(await listCourierShipments(user));
  } catch (error) {
    return jsonError(error);
  }
}
