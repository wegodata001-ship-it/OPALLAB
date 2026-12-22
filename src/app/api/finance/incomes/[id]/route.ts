import { jsonError, jsonOk, parseJsonBody } from "@/lib/api/response";
import { requireSessionUser } from "@/lib/rbac";
import { cancelIncome, updateIncome, type IncomeInput } from "@/lib/services/finance.service";

/** Body: `{ action: "cancel", reason }` or the full income fields for an edit. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    const body = await parseJsonBody<IncomeInput & { action?: string; reason?: string }>(request);
    if (body.action === "cancel") {
      await cancelIncome(user, id, body.reason);
      return jsonOk({ ok: true });
    }
    const income = await updateIncome(user, id, body);
    return jsonOk({ income });
  } catch (error) {
    return jsonError(error);
  }
}
