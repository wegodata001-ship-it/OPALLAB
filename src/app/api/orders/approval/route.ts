import { appDataService } from "@/lib/services/app-data.service";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/api/response";
import { requireSessionUser } from "@/lib/rbac";
import { AppError } from "@/lib/errors/app-error";
import { canReviewDoctorOrders } from "@/lib/orders/order-approval";
import { prisma } from "@/lib/prisma";
import type { CreateOrderInput } from "@/lib/types";

export async function GET() {
  try {
    const user = await requireSessionUser();
    if (!canReviewDoctorOrders(user)) {
      throw new AppError("FORBIDDEN", "אין הרשאה לצפות בהזמנות הממתינות לאישור", 403);
    }
    const pending = await prisma.order.count({ where: { status: "PENDING_APPROVAL" } });
    return jsonOk({ pending });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireSessionUser();
    const body = await parseJsonBody<{
      action?: "approve" | "return" | "resubmit";
      orderId?: string;
      reason?: string;
      input?: CreateOrderInput;
    }>(request);
    const orderId = body.orderId?.trim();
    if (!orderId) throw new AppError("VALIDATION_ERROR", "חסר מזהה הזמנה", 400);

    if (body.action === "approve") {
      const order = await appDataService.approveDoctorOrder(orderId, user.id);
      return jsonOk({ order });
    }
    if (body.action === "return") {
      const order = await appDataService.returnDoctorOrder(orderId, user.id, body.reason ?? "");
      return jsonOk({ order });
    }
    if (body.action === "resubmit") {
      const order = await appDataService.resubmitReturnedOrder({ ...(body.input ?? {}), orderId }, user.id);
      return jsonOk({ order });
    }
    throw new AppError("VALIDATION_ERROR", "פעולה לא חוקית", 400);
  } catch (error) {
    return jsonError(error);
  }
}
