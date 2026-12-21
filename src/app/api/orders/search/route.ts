import { appDataService } from "@/lib/services/app-data.service";
import { jsonError, jsonOk } from "@/lib/api/response";
import { logForbiddenAttempt, requireSessionUser } from "@/lib/rbac";
import { canAccessModule } from "@/lib/permissions";
import { AppError } from "@/lib/errors/app-error";

export async function GET(request: Request) {
  try {
    const user = await requireSessionUser();
    if (!canAccessModule(user, "orders") && !canAccessModule(user, "workflow") && !canAccessModule(user, "portal")) {
      await logForbiddenAttempt({ user, action: "ORDER_SEARCH" });
      throw new AppError("FORBIDDEN", "אין הרשאה לחיפוש הזמנות", 403);
    }
    const url = new URL(request.url);
    const q = url.searchParams.get("q") ?? "";
    const limit = Number(url.searchParams.get("limit")) || 50;
    const results = await appDataService.searchOrders(user, q, limit);
    return jsonOk({ results });
  } catch (error) {
    return jsonError(error);
  }
}
