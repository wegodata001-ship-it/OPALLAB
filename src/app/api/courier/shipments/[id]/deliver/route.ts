import { jsonError, jsonOk } from "@/lib/api/response";
import { assertModuleAccess, requireSessionUser } from "@/lib/rbac";
import { AppError } from "@/lib/errors/app-error";
import { confirmShipmentDelivered } from "@/lib/services/courier.service";

function optionalNumber(value: FormDataEntryValue | null): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function optionalText(value: FormDataEntryValue | null): string | null {
  return typeof value === "string" ? value : null;
}

/** "אישור מסירה" — multipart: photo (required), recipientName, latitude, longitude, notes. Only after arrival. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireSessionUser();
    await assertModuleAccess(user, "courier", "COURIER_DELIVER");
    const { id } = await context.params;
    const form = await request.formData();
    const photo = form.get("photo");
    if (!(photo instanceof File) || photo.size === 0) {
      throw new AppError("VALIDATION_ERROR", "יש לצלם תמונה כאישור מסירה", 400);
    }
    const result = await confirmShipmentDelivered(user, {
      shipmentId: id,
      photo: {
        buffer: Buffer.from(await photo.arrayBuffer()),
        mimeType: photo.type || "image/jpeg",
        fileName: photo.name,
      },
      recipientName: optionalText(form.get("recipientName")),
      latitude: optionalNumber(form.get("latitude")),
      longitude: optionalNumber(form.get("longitude")),
      notes: optionalText(form.get("notes")),
    });
    return jsonOk(result);
  } catch (error) {
    return jsonError(error);
  }
}
