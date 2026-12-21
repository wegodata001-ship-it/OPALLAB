import { appDataService } from "@/lib/services/app-data.service";
import { jsonError, jsonOk } from "@/lib/api/response";
import { assertCanManageOrderCatalog, requireSessionUser } from "@/lib/rbac";
import { AppError } from "@/lib/errors/app-error";
import type { OrderCatalogCategory } from "@/lib/types";

/** Create a production pick-list option with its image in one step (multipart: category, label, file). */
export async function POST(request: Request) {
  try {
    const user = await requireSessionUser();
    await assertCanManageOrderCatalog(user);
    const form = await request.formData();
    const category = String(form.get("category") ?? "") as OrderCatalogCategory;
    const label = String(form.get("label") ?? "");
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) throw new AppError("VALIDATION_ERROR", "יש לבחור תמונה", 400);
    const option = await appDataService.createOrderCatalogOptionWithImage({
      category,
      label,
      file: { buffer: Buffer.from(await file.arrayBuffer()), mimeType: file.type, fileName: file.name },
    });
    return jsonOk({ option });
  } catch (error) {
    return jsonError(error);
  }
}
