import { jsonError, jsonOk, parseJsonBody } from "@/lib/api/response";
import { requireSessionUser } from "@/lib/rbac";
import { assertFinanceAccess, createCategory, listCategories } from "@/lib/services/finance.service";

export async function GET() {
  try {
    const user = await requireSessionUser();
    await assertFinanceAccess(user, "FINANCE_CATEGORY_LIST");
    return jsonOk({ categories: await listCategories() });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireSessionUser();
    const body = await parseJsonBody<{ name?: string; sortOrder?: number }>(request);
    const category = await createCategory(user, { name: body.name, sortOrder: body.sortOrder });
    return jsonOk({ category }, 201);
  } catch (error) {
    return jsonError(error);
  }
}
