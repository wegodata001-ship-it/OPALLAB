import { Prisma, type DoctorStockAction, type InventoryModuleType } from "@prisma/client";
import type { User } from "@/lib/types";
import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors/app-error";
import { writeAuditLog } from "@/lib/audit-log";
import { canAccessModule, isDoctorPortalUser } from "@/lib/permissions";
import { isSystemAdminUser } from "@/lib/user-roles";
import { logForbiddenAttempt } from "@/lib/rbac";
import { listCountableItems } from "@/lib/inventory/inventory-count-items";
import { decideDoctorStockAccess, nextDoctorStockQuantity, type DoctorStockMoveAction } from "@/lib/inventory/doctor-stock-access";

export const DOCTOR_STOCK_MODULES: InventoryModuleType[] = [
  "ZIRCONIA",
  "TITANIUM",
  "BMMA",
  "DRILLS",
  "IMPLANTS",
  "CLINIC_MATERIALS",
  "OTHER_MATERIALS",
  "DOCTOR_PARTS",
];

export type DoctorStockContext = { doctorId: string; doctorName: string; canEdit: boolean; scope: "doctor" | "staff" };

/** Resolves whose stock the session may see. Doctors are pinned to their own row server-side. */
export async function resolveDoctorStockContext(user: User, requestedDoctorId: string | null | undefined): Promise<DoctorStockContext> {
  const isDoctorPortal = isDoctorPortalUser(user);
  const own = isDoctorPortal ? await prisma.doctor.findUnique({ where: { userId: user.id }, select: { id: true } }) : null;
  const access = decideDoctorStockAccess(
    {
      isDoctorPortal,
      hasInventoryModule: canAccessModule(user, "inventory"),
      isSystemAdmin: isSystemAdminUser(user),
      ownDoctorId: own?.id ?? null,
    },
    requestedDoctorId,
  );
  if (!access.ok) {
    if (access.status === 403) {
      await logForbiddenAttempt({ user, action: "DOCTOR_STOCK_ACCESS", entityType: "Doctor", entityId: requestedDoctorId ?? undefined, details: { reason: access.message } });
      throw new AppError("FORBIDDEN", access.message, 403);
    }
    throw new AppError("VALIDATION_ERROR", access.message, 400);
  }
  const doctor = await prisma.doctor.findUnique({ where: { id: access.doctorId }, select: { id: true, name: true } });
  if (!doctor) throw new AppError("NOT_FOUND", "רופא לא נמצא", 404);
  return { doctorId: doctor.id, doctorName: doctor.name, canEdit: access.canEdit, scope: access.scope };
}

export function parseDoctorStockModule(value: string | null | undefined): InventoryModuleType {
  if (value && DOCTOR_STOCK_MODULES.includes(value as InventoryModuleType)) return value as InventoryModuleType;
  throw new AppError("VALIDATION_ERROR", "סוג מלאי לא תקין", 400);
}

export type DoctorStockRow = {
  id: string;
  stockId: string;
  name: string;
  modelName: string;
  kindName: string;
  colorName: string;
  sizeName: string;
  barcode: string;
  quantity: number;
  minQuantity: number | null;
  inCatalog: boolean;
  updatedAt: string;
};

export async function listDoctorStock(doctorId: string, module: InventoryModuleType): Promise<DoctorStockRow[]> {
  const [rows, catalog] = await Promise.all([
    prisma.doctorStockItem.findMany({ where: { doctorId, module }, orderBy: { createdAt: "asc" } }),
    listCountableItems(module),
  ]);
  const byId = new Map(catalog.map((item) => [item.id, item]));
  return rows
    .map((row) => {
      const item = byId.get(row.itemId);
      return {
        id: row.itemId,
        stockId: row.id,
        name: item?.name ?? "פריט שאינו פעיל בקטלוג",
        modelName: item?.modelName ?? "",
        kindName: item?.kindName ?? "",
        colorName: item?.colorName ?? "",
        sizeName: item?.sizeName ?? "",
        barcode: item?.barcode ?? "",
        quantity: row.quantity,
        minQuantity: row.minQuantity,
        inCatalog: Boolean(item),
        updatedAt: row.updatedAt.toISOString(),
      };
    })
    .sort((a, b) =>
      [a.modelName, a.kindName, a.colorName, a.sizeName, a.name].join("\u0000").localeCompare([b.modelName, b.kindName, b.colorName, b.sizeName, b.name].join("\u0000"), "he"),
    );
}

export type DoctorStockSummary = Record<InventoryModuleType, { items: number; total: number; low: number }>;

export async function summarizeDoctorStock(doctorId: string): Promise<DoctorStockSummary> {
  const rows = await prisma.doctorStockItem.findMany({ where: { doctorId }, select: { module: true, quantity: true, minQuantity: true } });
  const summary = Object.fromEntries(DOCTOR_STOCK_MODULES.map((module) => [module, { items: 0, total: 0, low: 0 }])) as DoctorStockSummary;
  for (const row of rows) {
    const entry = summary[row.module];
    entry.items += 1;
    entry.total += row.quantity;
    if (row.minQuantity !== null && row.quantity <= row.minQuantity) entry.low += 1;
  }
  return summary;
}

/** Catalog leaves the doctor does not hold yet. Lab quantities are deliberately not exposed. */
export async function listAssignableItems(doctorId: string, module: InventoryModuleType) {
  const [catalog, held] = await Promise.all([
    listCountableItems(module),
    prisma.doctorStockItem.findMany({ where: { doctorId, module }, select: { itemId: true } }),
  ]);
  const taken = new Set(held.map((row) => row.itemId));
  return catalog
    .filter((item) => !taken.has(item.id))
    .map((item) => ({ id: item.id, name: item.name, modelName: item.modelName, kindName: item.kindName, colorName: item.colorName, sizeName: item.sizeName, barcode: item.barcode }));
}

function cleanReason(value: string | undefined) {
  const text = value?.trim() ?? "";
  if (text.length > 300) throw new AppError("VALIDATION_ERROR", "הסיבה ארוכה מדי", 400);
  return text;
}

function cleanMin(value: number | null | undefined) {
  if (value === undefined || value === null) return null;
  if (!Number.isInteger(value) || value < 0) throw new AppError("VALIDATION_ERROR", "מינימום לא תקין", 400);
  return value;
}

export async function assignDoctorStockItem(input: {
  doctorId: string;
  module: InventoryModuleType;
  itemId: string;
  quantity: number;
  minQuantity?: number | null;
  reason?: string;
  userId: string;
}) {
  if (!Number.isInteger(input.quantity) || input.quantity < 0) throw new AppError("VALIDATION_ERROR", "הכמות אינה תקינה", 400);
  const minQuantity = cleanMin(input.minQuantity);
  const reason = cleanReason(input.reason) || "הוספת פריט למלאי הרופא";
  const catalog = await listCountableItems(input.module);
  if (!catalog.some((item) => item.id === input.itemId)) throw new AppError("NOT_FOUND", "הפריט לא נמצא בקטלוג", 404);
  try {
    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.doctorStockItem.create({
        data: { doctorId: input.doctorId, module: input.module, itemId: input.itemId, quantity: input.quantity, minQuantity, createdById: input.userId },
      });
      await tx.doctorStockMovement.create({
        data: { stockItemId: row.id, doctorId: input.doctorId, action: "ASSIGN", quantityBefore: 0, quantityChange: input.quantity, quantityAfter: input.quantity, reason, performedBy: input.userId },
      });
      return row;
    });
    await writeAuditLog({
      userId: input.userId,
      action: "DOCTOR_STOCK_ASSIGN",
      entityType: "DoctorStockItem",
      entityId: created.id,
      details: { doctorId: input.doctorId, module: input.module, itemId: input.itemId, quantity: input.quantity },
    });
    return created;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new AppError("CONFLICT", "הפריט כבר קיים במלאי הרופא", 409);
    }
    throw error;
  }
}

export async function moveDoctorStock(input: {
  doctorId: string;
  stockId: string;
  action: DoctorStockMoveAction;
  amount: number;
  reason?: string;
  userId: string;
}) {
  const reason = cleanReason(input.reason);
  const result = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ quantity: number }>>(
      Prisma.sql`SELECT quantity FROM "DoctorStockItem" WHERE id = ${input.stockId} AND "doctorId" = ${input.doctorId} FOR UPDATE`,
    );
    if (locked.length === 0) throw new AppError("NOT_FOUND", "הפריט לא נמצא במלאי הרופא", 404);
    const before = Number(locked[0]!.quantity);
    const next = nextDoctorStockQuantity(before, input.action, input.amount);
    if (!next.ok) throw new AppError("VALIDATION_ERROR", next.message, 400);
    if (next.next === before) throw new AppError("VALIDATION_ERROR", "הכמות לא השתנתה", 400);
    const updated = await tx.doctorStockItem.updateMany({
      where: { id: input.stockId, doctorId: input.doctorId, quantity: before },
      data: { quantity: next.next },
    });
    if (updated.count !== 1) throw new AppError("CONFLICT", "הכמות עודכנה במקביל. נסו שוב.", 409);
    await tx.doctorStockMovement.create({
      data: {
        stockItemId: input.stockId,
        doctorId: input.doctorId,
        action: input.action as DoctorStockAction,
        quantityBefore: before,
        quantityChange: next.next - before,
        quantityAfter: next.next,
        reason,
        performedBy: input.userId,
      },
    });
    return { before, after: next.next };
  });
  await writeAuditLog({
    userId: input.userId,
    action: "DOCTOR_STOCK_MOVE",
    entityType: "DoctorStockItem",
    entityId: input.stockId,
    details: { doctorId: input.doctorId, action: input.action, before: result.before, after: result.after },
  });
  return result;
}

export async function updateDoctorStockMinimum(input: { doctorId: string; stockId: string; minQuantity: number | null; userId: string }) {
  const minQuantity = cleanMin(input.minQuantity);
  const updated = await prisma.doctorStockItem.updateMany({ where: { id: input.stockId, doctorId: input.doctorId }, data: { minQuantity } });
  if (updated.count !== 1) throw new AppError("NOT_FOUND", "הפריט לא נמצא במלאי הרופא", 404);
  await writeAuditLog({
    userId: input.userId,
    action: "DOCTOR_STOCK_MIN",
    entityType: "DoctorStockItem",
    entityId: input.stockId,
    details: { doctorId: input.doctorId, minQuantity },
  });
}

export async function listDoctorStockMovements(doctorId: string, stockId: string) {
  const rows = await prisma.doctorStockMovement.findMany({
    where: { doctorId, stockItemId: stockId },
    orderBy: { createdAt: "desc" },
    take: 200,
    include: { performer: { select: { name: true } } },
  });
  return rows.map((row) => ({
    id: row.id,
    action: row.action,
    quantityBefore: row.quantityBefore,
    quantityChange: row.quantityChange,
    quantityAfter: row.quantityAfter,
    reason: row.reason,
    userName: row.performer.name,
    orderSerial: "",
    countSerial: null,
    createdAt: row.createdAt.toISOString(),
  }));
}

/** Staff list for the "מלאי רופאים" chooser. */
export async function listDoctorsForStock() {
  const [doctors, grouped] = await Promise.all([
    prisma.doctor.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true, clinic: true } }),
    prisma.doctorStockItem.groupBy({ by: ["doctorId"], _count: { _all: true }, _sum: { quantity: true } }),
  ]);
  const byDoctor = new Map(grouped.map((row) => [row.doctorId, { items: row._count._all, total: row._sum.quantity ?? 0 }]));
  return doctors.map((doctor) => ({ ...doctor, items: byDoctor.get(doctor.id)?.items ?? 0, total: byDoctor.get(doctor.id)?.total ?? 0 }));
}
