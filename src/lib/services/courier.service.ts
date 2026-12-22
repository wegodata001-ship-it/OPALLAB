import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors/app-error";
import { writeAuditLog } from "@/lib/audit-log";
import { assertPasswordPolicy } from "@/lib/auth/password-policy";
import { hashPassword, mapCourier } from "@/lib/mappers/prisma-to-app";
import { deleteFile, getSignedUrl, uploadFile } from "@/lib/supabase/storage";
import { STORAGE_BUCKETS } from "@/lib/supabase/admin";
import { matchCourierId } from "@/lib/shipping/courier-match";
import { shipmentDeliveryState, type ShipmentDeliveryState } from "@/lib/shipping/delivery-state";
import type { Courier, User } from "@/lib/types";

/** Stable courier link for a new shipment: explicit id, else unique name+phone match, else null. */
export async function resolveCourierId(courier?: { id?: string; name: string; phone: string } | null): Promise<string | null> {
  if (!courier) return null;
  if (courier.id) {
    const row = await prisma.courier.findUnique({ where: { id: courier.id }, select: { id: true } });
    if (row) return row.id;
  }
  const couriers = await prisma.courier.findMany({ select: { id: true, name: true, phone: true } });
  return matchCourierId(couriers, courier.name, courier.phone);
}

export async function getCourierForUser(user: Pick<User, "id">) {
  return prisma.courier.findUnique({ where: { userId: user.id } });
}

/** What a courier may see for one shipment — delivery data only (no patient, price, files). */
export type CourierShipmentView = {
  id: string;
  deliveryNote: string;
  orderSerial: string;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  status: ShipmentDeliveryState;
  destination: {
    doctorName: string | null;
    clinic: string | null;
    address: string | null;
    phone: string | null;
  };
  notes: string | null;
  arrivedAt: Date | null;
  arrivalPhotoUrl: string | null;
  deliveryPhotoUrl: string | null;
  deliveryRecipientName: string | null;
};

export async function listCourierShipments(user: Pick<User, "id">): Promise<{ courier: Courier | null; shipments: CourierShipmentView[] }> {
  const courier = await getCourierForUser(user);
  if (!courier || !courier.isActive) return { courier: courier ? mapCourier(courier) : null, shipments: [] };

  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const rows = await prisma.shipment.findMany({
    where: {
      courierId: courier.id,
      order: { status: { notIn: ["DRAFT", "DELETED", "CANCELLED"] } },
      OR: [{ arrivedAt: null }, { arrivedAt: { gte: since } }, { deliveredAt: { gte: since } }],
    },
    orderBy: [{ shippedAt: "desc" }, { createdAt: "desc" }],
    take: 200,
    select: {
      id: true,
      deliveryNote: true,
      shippedAt: true,
      deliveredAt: true,
      notes: true,
      arrivedAt: true,
      arrivalPhotoPath: true,
      deliveryPhotoPath: true,
      deliveryRecipientName: true,
      order: {
        select: {
          serialNumber: true,
          status: true,
          doctor: { select: { name: true, clinic: true, address: true, phone: true } },
        },
      },
    },
  });

  const shipments = await Promise.all(
    rows.map(async (row): Promise<CourierShipmentView> => ({
      id: row.id,
      deliveryNote: row.deliveryNote,
      orderSerial: row.order.serialNumber,
      shippedAt: row.shippedAt,
      deliveredAt: row.deliveredAt,
      status: shipmentDeliveryState({
        arrivedAt: row.arrivedAt,
        deliveredAt: row.deliveredAt,
        orderStatus: row.order.status,
      }),
      destination: {
        doctorName: row.order.doctor?.name ?? null,
        clinic: row.order.doctor?.clinic ?? null,
        address: row.order.doctor?.address ?? null,
        phone: row.order.doctor?.phone ?? null,
      },
      notes: row.notes,
      arrivedAt: row.arrivedAt,
      arrivalPhotoUrl: row.arrivalPhotoPath
        ? await getSignedUrl(STORAGE_BUCKETS.ORDER_FILES, row.arrivalPhotoPath).catch(() => null)
        : null,
      deliveryPhotoUrl: row.deliveryPhotoPath
        ? await getSignedUrl(STORAGE_BUCKETS.ORDER_FILES, row.deliveryPhotoPath).catch(() => null)
        : null,
      deliveryRecipientName: row.deliveryRecipientName,
    })),
  );
  return { courier: mapCourier(courier), shipments };
}

const MAX_ARRIVAL_PHOTO_BYTES = 10 * 1024 * 1024;

/**
 * "הגעתי ליעד": photo proof + server time + courier identity.
 * Deliberately does NOT change order status or set deliveredAt.
 */
export async function markShipmentArrived(
  user: Pick<User, "id">,
  input: {
    shipmentId: string;
    photo: { buffer: Buffer; mimeType: string; fileName: string };
    latitude?: number | null;
    longitude?: number | null;
    notes?: string | null;
  },
): Promise<{ arrivedAt: Date }> {
  const courier = await getCourierForUser(user);
  if (!courier || !courier.isActive) throw new AppError("FORBIDDEN", "חשבון השליח אינו פעיל", 403);

  const shipment = await prisma.shipment.findUnique({
    where: { id: input.shipmentId },
    select: { id: true, courierId: true, arrivedAt: true, deliveryNote: true, orderId: true },
  });
  // Same response for "not yours" and "missing" — do not reveal other couriers' shipments.
  if (!shipment || shipment.courierId !== courier.id) {
    throw new AppError("NOT_FOUND", "המשלוח לא נמצא", 404);
  }
  if (shipment.arrivedAt) {
    throw new AppError("VALIDATION_ERROR", "הגעה ליעד כבר תועדה למשלוח זה", 409);
  }
  if (!input.photo.mimeType.startsWith("image/")) {
    throw new AppError("VALIDATION_ERROR", "יש לצרף תמונה", 400);
  }
  if (input.photo.buffer.byteLength === 0 || input.photo.buffer.byteLength > MAX_ARRIVAL_PHOTO_BYTES) {
    throw new AppError("VALIDATION_ERROR", "גודל התמונה חייב להיות עד 10MB", 400);
  }

  const lat = Number.isFinite(input.latitude) ? Number(input.latitude) : null;
  const lng = Number.isFinite(input.longitude) ? Number(input.longitude) : null;
  const ext = (input.photo.mimeType.split("/")[1] || "jpg").replace(/[^a-z0-9]/gi, "").slice(0, 5) || "jpg";
  const arrivedAt = new Date();
  const path = `Couriers/${shipment.id}/arrival-${arrivedAt.getTime()}.${ext}`;
  await uploadFile(STORAGE_BUCKETS.ORDER_FILES, path, input.photo.buffer, input.photo.mimeType);

  const updated = await prisma.shipment.updateMany({
    where: { id: shipment.id, courierId: courier.id, arrivedAt: null },
    data: {
      arrivedAt,
      arrivedByUserId: user.id,
      arrivalPhotoPath: path,
      arrivalLatitude: lat,
      arrivalLongitude: lng,
      arrivalNotes: input.notes?.trim().slice(0, 500) || null,
    },
  });
  if (updated.count === 0) {
    throw new AppError("VALIDATION_ERROR", "הגעה ליעד כבר תועדה למשלוח זה", 409);
  }

  await writeAuditLog({
    userId: user.id,
    action: "SHIPMENT_COURIER_ARRIVED",
    entityType: "Shipment",
    entityId: shipment.id,
    details: { courierId: courier.id, deliveryNote: shipment.deliveryNote, hasLocation: lat != null && lng != null },
  }).catch(() => undefined);

  return { arrivedAt };
}

/**
 * "אישור מסירה": explicit courier confirmation that the order was handed over.
 * Allowed only after "הגעתי ליעד". Sets deliveredAt and moves SHIPPED → DELIVERED (no billing effect).
 */
export async function confirmShipmentDelivered(
  user: Pick<User, "id">,
  input: {
    shipmentId: string;
    photo: { buffer: Buffer; mimeType: string; fileName: string };
    recipientName?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    notes?: string | null;
  },
): Promise<{ deliveredAt: Date }> {
  const courier = await getCourierForUser(user);
  if (!courier || !courier.isActive) throw new AppError("FORBIDDEN", "חשבון השליח אינו פעיל", 403);

  const shipment = await prisma.shipment.findUnique({
    where: { id: input.shipmentId },
    select: { id: true, courierId: true, arrivedAt: true, deliveredAt: true, deliveryNote: true, orderId: true },
  });
  if (!shipment || shipment.courierId !== courier.id) {
    throw new AppError("NOT_FOUND", "המשלוח לא נמצא", 404);
  }
  if (!shipment.arrivedAt) {
    throw new AppError("VALIDATION_ERROR", "יש לאשר קודם הגעה ליעד", 409);
  }
  if (shipment.deliveredAt) {
    throw new AppError("VALIDATION_ERROR", "המסירה כבר אושרה למשלוח זה", 409);
  }
  if (!input.photo.mimeType.startsWith("image/")) {
    throw new AppError("VALIDATION_ERROR", "יש לצרף תמונה", 400);
  }
  if (input.photo.buffer.byteLength === 0 || input.photo.buffer.byteLength > MAX_ARRIVAL_PHOTO_BYTES) {
    throw new AppError("VALIDATION_ERROR", "גודל התמונה חייב להיות עד 10MB", 400);
  }

  const lat = Number.isFinite(input.latitude) ? Number(input.latitude) : null;
  const lng = Number.isFinite(input.longitude) ? Number(input.longitude) : null;
  const ext = (input.photo.mimeType.split("/")[1] || "jpg").replace(/[^a-z0-9]/gi, "").slice(0, 5) || "jpg";
  const deliveredAt = new Date();
  const path = `Couriers/${shipment.id}/delivery-${deliveredAt.getTime()}.${ext}`;
  await uploadFile(STORAGE_BUCKETS.ORDER_FILES, path, input.photo.buffer, input.photo.mimeType);

  try {
    await prisma.$transaction(async (tx) => {
      const updated = await tx.shipment.updateMany({
        where: { id: shipment.id, courierId: courier.id, arrivedAt: { not: null }, deliveredAt: null },
        data: {
          deliveredAt,
          deliveredByUserId: user.id,
          deliveryPhotoPath: path,
          deliveryRecipientName: input.recipientName?.trim().slice(0, 120) || null,
          deliveryNotes: input.notes?.trim().slice(0, 500) || null,
          deliveryLatitude: lat,
          deliveryLongitude: lng,
        },
      });
      if (updated.count === 0) {
        throw new AppError("VALIDATION_ERROR", "המסירה כבר אושרה למשלוח זה", 409);
      }
      const moved = await tx.order.updateMany({
        where: { id: shipment.orderId, status: "SHIPPED" },
        data: { status: "DELIVERED", updatedAt: deliveredAt },
      });
      if (moved.count > 0) {
        await tx.orderStatusHistory.create({
          data: {
            orderId: shipment.orderId,
            status: "DELIVERED",
            changedBy: user.id,
            notes: `נמסר ע״י שליח · ${shipment.deliveryNote}`,
          },
        });
      }
    });
  } catch (error) {
    await deleteFile(STORAGE_BUCKETS.ORDER_FILES, path).catch(() => undefined);
    throw error;
  }

  await writeAuditLog({
    userId: user.id,
    action: "SHIPMENT_COURIER_DELIVERED",
    entityType: "Shipment",
    entityId: shipment.id,
    details: {
      courierId: courier.id,
      deliveryNote: shipment.deliveryNote,
      hasLocation: lat != null && lng != null,
      hasRecipientName: Boolean(input.recipientName?.trim()),
    },
  }).catch(() => undefined);

  return { deliveredAt };
}

/** Admin: link an existing shipment to a courier record (stable id). Names on the shipment are kept. */
export async function assignShipmentCourier(shipmentId: string, courierId: string | null, actorId: string): Promise<void> {
  const shipment = await prisma.shipment.findUnique({ where: { id: shipmentId }, select: { id: true, courierId: true } });
  if (!shipment) throw new AppError("NOT_FOUND", "המשלוח לא נמצא", 404);
  let data: { courierId: string | null; courierName?: string; courierPhone?: string } = { courierId: null };
  if (courierId) {
    const courier = await prisma.courier.findUnique({ where: { id: courierId } });
    if (!courier) throw new AppError("NOT_FOUND", "שליח לא נמצא", 404);
    data = { courierId: courier.id, courierName: courier.name, courierPhone: courier.phone };
  }
  await prisma.shipment.update({ where: { id: shipmentId }, data });
  await writeAuditLog({
    userId: actorId,
    action: "SHIPMENT_COURIER_ASSIGN",
    entityType: "Shipment",
    entityId: shipmentId,
    details: { from: shipment.courierId, to: data.courierId },
  });
}

/**
 * Admin: create or update the personal-area login of a courier (role COURIER).
 * No Supabase Auth user is created — login uses the local password hash like every other user.
 */
export async function setCourierLogin(
  courierId: string,
  input: { username?: string; password?: string; isActive?: boolean },
  actorId: string,
): Promise<{ userId: string; username: string; isActive: boolean }> {
  const courier = await prisma.courier.findUnique({ where: { id: courierId } });
  if (!courier) throw new AppError("NOT_FOUND", "שליח לא נמצא", 404);
  const username = input.username?.trim();

  if (!courier.userId) {
    if (!username) throw new AppError("VALIDATION_ERROR", "יש להזין שם משתמש", 400);
    assertPasswordPolicy(input.password ?? "");
    const taken = await prisma.user.findFirst({ where: { username }, select: { id: true } });
    if (taken) throw new AppError("VALIDATION_ERROR", "שם המשתמש כבר קיים", 409);
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          username,
          password: await hashPassword(input.password!),
          email: `courier.${courier.id}@couriers.opal.local`,
          name: courier.name,
          phone: courier.phone,
          role: "COURIER",
          roles: ["COURIER"],
          isActive: input.isActive ?? true,
        },
      });
      await tx.courier.update({ where: { id: courier.id }, data: { userId: created.id } });
      return created;
    });
    await writeAuditLog({
      userId: actorId,
      action: "COURIER_LOGIN_CREATE",
      entityType: "Courier",
      entityId: courier.id,
      details: { username, userId: user.id },
    });
    return { userId: user.id, username: user.username, isActive: user.isActive };
  }

  const existing = await prisma.user.findUnique({ where: { id: courier.userId } });
  if (!existing) throw new AppError("NOT_FOUND", "משתמש השליח לא נמצא", 404);
  const data: { username?: string; password?: string; isActive?: boolean } = {};
  if (username && username !== existing.username) {
    const taken = await prisma.user.findFirst({ where: { username, NOT: { id: existing.id } }, select: { id: true } });
    if (taken) throw new AppError("VALIDATION_ERROR", "שם המשתמש כבר קיים", 409);
    data.username = username;
  }
  if (input.password) {
    assertPasswordPolicy(input.password);
    data.password = await hashPassword(input.password);
  }
  if (input.isActive !== undefined) data.isActive = input.isActive;
  const updated = await prisma.user.update({ where: { id: existing.id }, data });
  await writeAuditLog({
    userId: actorId,
    action: "COURIER_LOGIN_UPDATE",
    entityType: "Courier",
    entityId: courier.id,
    details: { username: data.username, passwordChanged: Boolean(data.password), isActive: data.isActive },
  });
  return { userId: updated.id, username: updated.username, isActive: updated.isActive };
}

export async function getCourierLogins(): Promise<Record<string, { username: string; isActive: boolean }>> {
  const rows = await prisma.courier.findMany({
    where: { userId: { not: null } },
    select: { id: true, user: { select: { username: true, isActive: true } } },
  });
  const out: Record<string, { username: string; isActive: boolean }> = {};
  for (const row of rows) if (row.user) out[row.id] = row.user;
  return out;
}
