import { appDataService } from "@/lib/services/app-data.service";
import { jsonError, jsonOk } from "@/lib/api/response";
import { assertCanManageOrderCatalog, requireSessionUser } from "@/lib/rbac";
import type { OrderCatalogCategory } from "@/lib/types";

/** Add a production pick-list option (multipart: category, label, optional file — required for image galleries). */
export async function POST(request: Request) {
  try {
    const user = await requireSessionUser();
    await assertCanManageOrderCatalog(user);
    const form = await request.formData();
    const category = String(form.get("category") ?? "") as OrderCatalogCategory;
    const label = String(form.get("label") ?? "");
    const file = form.get("file");
    const option = await appDataService.createProductionPickOption({
      category,
      label,
      file:
        file instanceof File && file.size > 0
          ? { buffer: Buffer.from(await file.arrayBuffer()), mimeType: file.type, fileName: file.name }
          : null,
    });
    return jsonOk({ option });
  } catch (error) {
    return jsonError(error);
  }
}
