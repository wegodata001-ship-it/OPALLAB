import { jsonError, jsonOk } from "@/lib/api/response";
import { assertModuleAccess, requireSessionUser } from "@/lib/rbac";
import { AppError } from "@/lib/errors/app-error";
import { markShipmentArrived } from "@/lib/services/courier.service";

function optionalNumber(value: FormDataEntryValue | null): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** "הגעתי ליעד" — multipart: photo (required), latitude, longitude, notes. Does not mark DELIVERED. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireSessionUser();
    await assertModuleAccess(user, "courier", "COURIER_ARRIVE");
    const { id } = await context.params;
    const form = await request.formData();
    const photo = form.get("photo");
    if (!(photo instanceof File) || photo.size === 0) {
      throw new AppError("VALIDATION_ERROR", "יש לצלם תמונה כהוכחת הגעה", 400);
    }
    const result = await markShipmentArrived(user, {
      shipmentId: id,
      photo: {
        buffer: Buffer.from(await photo.arrayBuffer()),
        mimeType: photo.type || "image/jpeg",
        fileName: photo.name,
      },
      latitude: optionalNumber(form.get("latitude")),
      longitude: optionalNumber(form.get("longitude")),
      notes: typeof form.get("notes") === "string" ? String(form.get("notes")) : null,
    });
    return jsonOk(result);
  } catch (error) {
    return jsonError(error);
  }
}
