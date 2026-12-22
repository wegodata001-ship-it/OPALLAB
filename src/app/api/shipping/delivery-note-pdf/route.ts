import { jsonError, parseJsonBody } from "@/lib/api/response";
import { AppError } from "@/lib/errors/app-error";
import { assertCanAccessOrder } from "@/lib/orders/assert-order-file-access";
import { canAccessModule } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { requireSessionUser } from "@/lib/rbac";
import {
  createDeliveryNotePdf,
  deliveryNoteFilename,
  isDeliveryNoteNumber,
  isSafeSignatureDataUrl,
  type DeliveryNotePdfInput,
} from "@/lib/shipping/delivery-note-download";
import { STORAGE_BUCKETS, downloadStorageFile } from "@/lib/supabase/storage";

export const runtime = "nodejs";

type Body = {
  shipmentId?: string;
  orderId?: string;
  note?: string;
  courierId?: string | null;
  signatureDataUrl?: string | null;
  signerName?: string | null;
};

const orderSelect = {
  id: true,
  serialNumber: true,
  selectedTeeth: true,
  workTypes: true,
  description: true,
  notes: true,
  doctor: { select: { name: true, clinic: true, address: true } },
  patient: { select: { name: true } },
} as const;

async function storedSignature(path: string | null): Promise<string | null> {
  if (!path) return null;
  try {
    const { buffer, contentType } = await downloadStorageFile(STORAGE_BUCKETS.ORDER_FILES, path);
    const mime = contentType === "image/jpeg" ? "image/jpeg" : "image/png";
    return `data:${mime};base64,${buffer.toString("base64")}`;
  } catch {
    return null;
  }
}

function courierLabel(name: string | null | undefined, phone: string | null | undefined): string | null {
  if (!name) return null;
  return `${name}${phone ? ` (${phone})` : ""}`;
}

/**
 * Delivery-note PDF as a file download (Content-Disposition: attachment).
 * Body: `{ shipmentId }` for an existing shipment, or `{ orderId, note, courierId?, signatureDataUrl?, signerName? }`
 * for the note being prepared. Order data always comes from the database.
 */
export async function POST(request: Request) {
  try {
    const user = await requireSessionUser();
    if (!canAccessModule(user, "shipping")) {
      throw new AppError("FORBIDDEN", "אין הרשאה להפקת תעודת משלוח", 403);
    }
    const body = await parseJsonBody<Body>(request);

    let pdfInput: DeliveryNotePdfInput;
    if (body.shipmentId) {
      const shipment = await prisma.shipment.findUnique({
        where: { id: String(body.shipmentId) },
        include: { order: { select: orderSelect } },
      });
      if (!shipment?.order) throw new AppError("NOT_FOUND", "המשלוח לא נמצא", 404);
      await assertCanAccessOrder(user, shipment.order.id);
      const sig = await storedSignature(shipment.recipientSignaturePath);
      pdfInput = {
        note: shipment.deliveryNote,
        order: toOrderInput(shipment.order),
        courierLabel: courierLabel(shipment.courierName, shipment.courierPhone),
        signature: sig
          ? { imageDataUrl: sig, signedAt: shipment.recipientSignedAt ?? shipment.createdAt, signerName: shipment.recipientSignerName }
          : null,
        issuedAt: shipment.shippedAt ?? shipment.createdAt,
      };
    } else {
      if (!body.orderId || !isDeliveryNoteNumber(body.note)) {
        throw new AppError("VALIDATION_ERROR", "חסרים פרטי תעודת משלוח", 400);
      }
      await assertCanAccessOrder(user, String(body.orderId));
      const order = await prisma.order.findUnique({ where: { id: String(body.orderId) }, select: orderSelect });
      if (!order) throw new AppError("NOT_FOUND", "ההזמנה לא נמצאה", 404);
      const courier = body.courierId
        ? await prisma.courier.findUnique({ where: { id: String(body.courierId) }, select: { name: true, phone: true } })
        : null;
      const sig = isSafeSignatureDataUrl(body.signatureDataUrl) ? body.signatureDataUrl : null;
      pdfInput = {
        note: body.note,
        order: toOrderInput(order),
        courierLabel: courierLabel(courier?.name, courier?.phone),
        signature: sig
          ? { imageDataUrl: sig, signedAt: new Date(), signerName: (body.signerName ?? user.name ?? "").slice(0, 120) || null }
          : null,
      };
    }

    const pdf = await createDeliveryNotePdf(pdfInput);
    const filename = deliveryNoteFilename(pdfInput.note);
    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Content-Length": String(pdf.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}

function toOrderInput(order: {
  serialNumber: string;
  selectedTeeth: (string | number)[];
  workTypes: string[];
  description: string | null;
  notes: string | null;
  doctor: { name: string; clinic: string | null; address: string | null } | null;
  patient: { name: string } | null;
}): DeliveryNotePdfInput["order"] {
  return {
    serialNumber: order.serialNumber,
    doctorName: order.doctor?.name ?? null,
    clinic: order.doctor?.clinic ?? order.doctor?.address ?? null,
    patientName: order.patient?.name ?? "—",
    selectedTeeth: order.selectedTeeth ?? [],
    workTypes: order.workTypes ?? [],
    remarks: order.description ?? order.notes ?? null,
  };
}
