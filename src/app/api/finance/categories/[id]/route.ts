import { jsonError, jsonOk, parseJsonBody } from "@/lib/api/response";
import { requireSessionUser } from "@/lib/rbac";
import { updateCategory } from "@/lib/services/finance.service";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    const body = await parseJsonBody<{ name?: string; isActive?: boolean; sortOrder?: number }>(request);
    const category = await updateCategory(user, id, body);
    return jsonOk({ category });
  } catch (error) {
    return jsonError(error);
  }
}
