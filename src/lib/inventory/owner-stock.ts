import { Prisma, type DoctorStockAction, type InventoryModuleType } from "@prisma/client";
import type { User } from "@/lib/types";
import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors/app-error";
import { writeAuditLog } from "@/lib/audit-log";
import { isDoctorPortalUser } from "@/lib/permissions";
import { listCountableItems } from "@/lib/inventory/inventory-count-items";
import { resolveDoctorStockContext, type DoctorStockContext } from "@/lib/inventory/doctor-stock";
import { nextDoctorStockQuantity } from "@/lib/inventory/doctor-stock-access";
import type { OwnerQuantities } from "@/lib/inventory/owner-quantities";

export type InventoryOwner = DoctorStockContext;

export const OWNER_CATALOG_LOCKED =
  "במלאי רופא מעדכנים כמויות בלבד. הקטלוג משותף לכל המלאים, ולכן הוספה ועריכה של מוצרים נעשות במלאי המעבדה.";

/**
 * Whose stock a request addresses. A doctor-portal session is always pinned to its own stock,
 * whatever it asks for; staff opt into a doctor's stock with `?doctorId=`. `null` means the lab.
 * `explicitOnly` serves routes doctors also use outside their stock (the order form's part list):
 * there a doctor reaches their stock only by asking with `?owner=1` or `?doctorId=`.
 */
export async function resolveInventoryOwner(
  user: User,
  request: Request,
  options: { explicitOnly?: boolean } = {},
): Promise<InventoryOwner | null> {
  const params = new URL(request.url).searchParams;
  const doctorId = params.get("doctorId")?.trim() || null;
  const requested = Boolean(doctorId) || params.get("owner") === "1";
  if (!requested && (options.explicitOnly || !isDoctorPortalUser(user))) return null;
  return resolveDoctorStockContext(user, doctorId);
}

export function ownerPayload(owner: InventoryOwner) {
  return {
    canEdit: false,
    canCount: false,
    canAdjust: owner.canEdit && owner.scope === "staff",
    owner: { doctorId: owner.doctorId, doctorName: owner.doctorName },
  };
}

export function assertOwnerCanAdjust(owner: InventoryOwner) {
  if (!owner.canEdit || owner.scope !== "staff") {
    throw new AppError("FORBIDDEN", "צפייה בלבד. עדכון מלאי הרופא זמין למנהל המעבדה.", 403);
  }
}

export function rejectOwnerCatalogEdit(): never {
  throw new AppError("FORBIDDEN", OWNER_CATALOG_LOCKED, 403);
}

export async function loadOwnerQuantities(doctorId: string, module: InventoryModuleType): Promise<OwnerQuantities> {
  const rows = await prisma.doctorStockItem.findMany({
    where: { doctorId, module },
    select: { itemId: true, quantity: true, minQuantity: true, updatedAt: true },
  });
  return new Map(rows.map((row) => [row.itemId, { quantity: row.quantity, minQuantity: row.minQuantity, updatedAt: row.updatedAt.toISOString() }]));
}

export async function loadAllOwnerQuantities(doctorId: string): Promise<Map<string, OwnerQuantities>> {
  const rows = await prisma.doctorStockItem.findMany({
    where: { doctorId },
    select: { module: true, itemId: true, quantity: true, minQuantity: true, updatedAt: true },
  });
  const byModule = new Map<string, OwnerQuantities>();
  for (const row of rows) {
    const map = byModule.get(row.module) ?? new Map();
    map.set(row.itemId, { quantity: row.quantity, minQuantity: row.minQuantity, updatedAt: row.updatedAt.toISOString() });
    byModule.set(row.module, map);
  }
  return byModule;
}

function cleanReason(value: string | undefined, fallback: string) {
  const text = value?.trim() ?? "";
  if (text.length > 300) throw new AppError("VALIDATION_ERROR", "הסיבה ארוכה מדי", 400);
  return text || fallback;
}

/**
 * Changes one doctor's balance for one catalog leaf. The lab tables are never touched; a leaf the doctor
 * never held gets its row on first change, starting from 0.
 */
export async function adjustOwnerStock(input: {
  owner: InventoryOwner;
  module: InventoryModuleType;
  itemId: string;
  delta?: number;
  quantity?: number;
  reason?: string;
  userId: string;
}) {
  assertOwnerCanAdjust(input.owner);
  const itemId = input.itemId.trim();
  if (!itemId) throw new AppError("VALIDATION_ERROR", "חסר פריט", 400);
  let action: "IN" | "OUT" | "SET";
  let amount: number;
  if (input.delta !== undefined && input.delta !== null) {
    if (!Number.isInteger(input.delta) || input.delta === 0) throw new AppError("VALIDATION_ERROR", "הכמות אינה תקינה", 400);
    action = input.delta > 0 ? "IN" : "OUT";
    amount = Math.abs(input.delta);
  } else if (input.quantity !== undefined && input.quantity !== null) {
    action = "SET";
    amount = input.quantity;
  } else {
    throw new AppError("VALIDATION_ERROR", "חסרה כמות", 400);
  }
  const catalog = await listCountableItems(input.module);
  if (!catalog.some((item) => item.id === itemId)) throw new AppError("NOT_FOUND", "הפריט לא נמצא בקטלוג", 404);
  const reason = cleanReason(input.reason, action === "IN" ? "הוספת מלאי" : action === "OUT" ? "הפחתת מלאי" : "קביעת כמות");
  const { doctorId } = input.owner;

  const result = await prisma.$transaction(async (tx) => {
    const row = await tx.doctorStockItem.upsert({
      where: { doctorId_module_itemId: { doctorId, module: input.module, itemId } },
      create: { doctorId, module: input.module, itemId, quantity: 0, createdById: input.userId },
      update: {},
      select: { id: true },
    });
    const locked = await tx.$queryRaw<Array<{ quantity: number }>>(
      Prisma.sql`SELECT quantity FROM "DoctorStockItem" WHERE id = ${row.id} AND "doctorId" = ${doctorId} FOR UPDATE`,
    );
    if (locked.length === 0) throw new AppError("NOT_FOUND", "הפריט לא נמצא במלאי הרופא", 404);
    const before = Number(locked[0]!.quantity);
    const next = nextDoctorStockQuantity(before, action, amount);
    if (!next.ok) throw new AppError("VALIDATION_ERROR", next.message, 400);
    if (next.next === before) return { stockId: row.id, before, after: before, changed: false };
    await tx.doctorStockItem.update({ where: { id: row.id }, data: { quantity: next.next } });
    await tx.doctorStockMovement.create({
      data: {
        stockItemId: row.id,
        doctorId,
        action: action as DoctorStockAction,
        quantityBefore: before,
        quantityChange: next.next - before,
        quantityAfter: next.next,
        reason,
        performedBy: input.userId,
      },
    });
    return { stockId: row.id, before, after: next.next, changed: true };
  });
  if (result.changed) {
    await writeAuditLog({
      userId: input.userId,
      action: "DOCTOR_STOCK_MOVE",
      entityType: "DoctorStockItem",
      entityId: result.stockId,
      details: { doctorId, module: input.module, itemId, action, before: result.before, after: result.after },
    });
  }
  return result;
}

const PART_TYPE: Record<DoctorStockAction, string> = { ASSIGN: "STOCK_IN", IN: "STOCK_IN", OUT: "STOCK_OUT", SET: "MANUAL_CORRECTION" };

/** One doctor's history for one leaf, carrying every field name the category screens read. */
export async function listOwnerMovements(doctorId: string, module: InventoryModuleType, itemId: string) {
  const rows = await prisma.doctorStockMovement.findMany({
    where: { doctorId, stockItem: { doctorId, module, itemId } },
    orderBy: { createdAt: "desc" },
    take: 200,
    include: { performer: { select: { id: true, name: true } } },
  });
  return rows.map((row) => ({
    id: row.id,
    action: row.action,
    type: PART_TYPE[row.action],
    quantityBefore: row.quantityBefore,
    quantityChange: row.quantityChange,
    quantityAfter: row.quantityAfter,
    delta: row.quantityChange,
    balanceAfter: row.quantityAfter,
    quantity: row.action === "SET" ? row.quantityAfter : Math.abs(row.quantityChange),
    reason: row.reason,
    userId: row.performer.id,
    userName: row.performer.name,
    performedByName: row.performer.name,
    partId: itemId,
    partName: "",
    orderId: null,
    orderSerial: "",
    operationId: row.id,
    source: "MANUAL",
    countSerial: null,
    createdAt: row.createdAt.toISOString(),
  }));
}
