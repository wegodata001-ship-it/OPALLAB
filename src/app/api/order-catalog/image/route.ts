import { appDataService } from "@/lib/services/app-data.service";
import { jsonError, jsonOk } from "@/lib/api/response";
import { assertCanManageOrderCatalog, requireSessionUser } from "@/lib/rbac";
import { AppError } from "@/lib/errors/app-error";

/** Upload (multipart `file`) or clear (no file) the image of a catalog option. ADMIN / OWNER. */
export async function POST(request: Request) {
  try {
    const user = await requireSessionUser();
    await assertCanManageOrderCatalog(user);
    const form = await request.formData();
    const id = String(form.get("id") ?? "");
    if (!id) throw new AppError("VALIDATION_ERROR", "חסר מזהה", 400);
    const file = form.get("file");
    const option =
      file instanceof File && file.size > 0
        ? await appDataService.setOrderCatalogOptionImage(id, {
            buffer: Buffer.from(await file.arrayBuffer()),
            mimeType: file.type || "application/octet-stream",
            fileName: file.name,
          })
        : await appDataService.setOrderCatalogOptionImage(id, null);
    return jsonOk({ option });
  } catch (error) {
    return jsonError(error);
  }
}
