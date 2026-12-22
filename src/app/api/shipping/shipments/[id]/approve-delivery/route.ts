import { jsonError, jsonOk } from "@/lib/api/response";
import { requireSessionUser } from "@/lib/rbac";
import { approveShipmentDelivery } from "@/lib/services/billing.service";

/** "אישור מנהל" — after the courier's delivery confirmation. Moves the order to DELIVERED and to billing. */
export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    return jsonOk(await approveShipmentDelivery(user, id));
  } catch (error) {
    return jsonError(error);
  }
}
