import { AppError } from "@/lib/errors/app-error";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/api/response";
import { prisma } from "@/lib/prisma";
import { assertCanManageInventory, assertModuleAccess, requireSessionUser } from "@/lib/rbac";
import { isDoctorPortalUser } from "@/lib/permissions";
import {
  assignDoctorStockItem,
  listAssignableItems,
  listDoctorStock,
  listDoctorStockMovements,
  listDoctorsForStock,
  moveDoctorStock,
  parseDoctorStockModule,
  resolveDoctorStockContext,
  summarizeDoctorStock,
  updateDoctorStockMinimum,
} from "@/lib/inventory/doctor-stock";

export const dynamic = "force-dynamic";

async function hubNames() {
  const [titanium, bmma] = await Promise.all([
    prisma.titaniumCategory.findFirst({ orderBy: { createdAt: "asc" }, select: { name: true, hubSortOrder: true, archivedAt: true } }),
    prisma.bmmaCategory.findFirst({ orderBy: { createdAt: "asc" }, select: { name: true } }),
  ]);
  return {
    titaniumName: titanium?.name ?? "מלאי טיטניום",
    titaniumHubSortOrder: titanium?.hubSortOrder ?? null,
    titaniumArchived: Boolean(titanium?.archivedAt),
    bmmaName: bmma?.name ?? "BMMA",
  };
}

export async function GET(request: Request) {
  try {
    const user = await requireSessionUser();
    const url = new URL(request.url);
    if (url.searchParams.get("doctors") === "1") {
      if (isDoctorPortalUser(user)) throw new AppError("FORBIDDEN", "אין הרשאה לרשימת הרופאים", 403);
      await assertModuleAccess(user, "inventory", "DOCTOR_STOCK_LIST");
      return jsonOk({ doctors: await listDoctorsForStock() });
    }
    const ctx = await resolveDoctorStockContext(user, url.searchParams.get("doctorId"));
    const doctor = { id: ctx.doctorId, name: ctx.doctorName };
    if (url.searchParams.get("doctor") === "1") return jsonOk({ doctor, canEdit: ctx.canEdit && ctx.scope === "staff" });
    if (url.searchParams.get("summary") === "1") {
      return jsonOk({ doctor, canEdit: ctx.canEdit, summary: await summarizeDoctorStock(ctx.doctorId), names: await hubNames() });
    }
    const stockModule = parseDoctorStockModule(url.searchParams.get("type"));
    if (url.searchParams.get("history") === "1") {
      const stockId = url.searchParams.get("stockId")?.trim();
      if (!stockId) throw new AppError("VALIDATION_ERROR", "חסר פריט", 400);
      return jsonOk({ doctor, canEdit: ctx.canEdit, movements: await listDoctorStockMovements(ctx.doctorId, stockId) });
    }
    if (url.searchParams.get("assignable") === "1") {
      if (!ctx.canEdit) throw new AppError("FORBIDDEN", "הוספת פריטים זמינה למנהל בלבד", 403);
      return jsonOk({ doctor, canEdit: true, items: await listAssignableItems(ctx.doctorId, stockModule) });
    }
    return jsonOk({ doctor, canEdit: ctx.canEdit, items: await listDoctorStock(ctx.doctorId, stockModule) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireSessionUser();
    const body = await parseJsonBody<{
      action?: string;
      doctorId?: string;
      type?: string;
      itemId?: string;
      stockId?: string;
      quantity?: number;
      amount?: number;
      minQuantity?: number | null;
      moveAction?: string;
      reason?: string;
    }>(request);
    const ctx = await resolveDoctorStockContext(user, body.doctorId);
    if (!ctx.canEdit || ctx.scope !== "staff") throw new AppError("FORBIDDEN", "עדכון מלאי רופא זמין למנהל בלבד", 403);
    await assertCanManageInventory(user);
    const stockModule = parseDoctorStockModule(body.type);

    if (body.action === "assign") {
      if (!body.itemId) throw new AppError("VALIDATION_ERROR", "יש לבחור פריט", 400);
      await assignDoctorStockItem({
        doctorId: ctx.doctorId,
        module: stockModule,
        itemId: body.itemId,
        quantity: Number(body.quantity ?? 0),
        minQuantity: body.minQuantity,
        reason: body.reason,
        userId: user.id,
      });
    } else if (body.action === "move") {
      if (!body.stockId) throw new AppError("VALIDATION_ERROR", "חסר פריט", 400);
      const moveAction = body.moveAction;
      if (moveAction !== "IN" && moveAction !== "OUT" && moveAction !== "SET") throw new AppError("VALIDATION_ERROR", "סוג תנועה לא תקין", 400);
      await moveDoctorStock({ doctorId: ctx.doctorId, stockId: body.stockId, action: moveAction, amount: Number(body.amount), reason: body.reason, userId: user.id });
    } else if (body.action === "min") {
      if (!body.stockId) throw new AppError("VALIDATION_ERROR", "חסר פריט", 400);
      await updateDoctorStockMinimum({ doctorId: ctx.doctorId, stockId: body.stockId, minQuantity: body.minQuantity ?? null, userId: user.id });
    } else {
      throw new AppError("VALIDATION_ERROR", "פעולה לא תקינה", 400);
    }
    return jsonOk({ doctor: { id: ctx.doctorId, name: ctx.doctorName }, canEdit: true, items: await listDoctorStock(ctx.doctorId, stockModule) });
  } catch (error) {
    return jsonError(error);
  }
}
