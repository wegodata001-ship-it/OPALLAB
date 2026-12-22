import type { InventoryModuleType } from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/api/response";
import { assertModuleAccess, requireSessionUser } from "@/lib/rbac";
import { isSystemAdminUser } from "@/lib/user-roles";
import { isDoctorPortalUser } from "@/lib/permissions";
import { resolveInventoryOwner } from "@/lib/inventory/owner-stock";
import { addCatalogProduct, listScopeHistory, type CatalogAddInput } from "@/lib/inventory/catalog-add";

const MODULES = new Set<InventoryModuleType>(["ZIRCONIA", "TITANIUM", "BMMA", "DRILLS", "IMPLANTS", "CLINIC_MATERIALS", "OTHER_MATERIALS", "DOCTOR_PARTS"]);

function parseModule(value: string | null | undefined): InventoryModuleType {
  if (value && MODULES.has(value as InventoryModuleType)) return value as InventoryModuleType;
  throw new AppError("VALIDATION_ERROR", "קטגוריית מלאי לא תקינה", 400);
}

export async function GET(request: Request) {
  try {
    const user = await requireSessionUser();
    const url = new URL(request.url);
    const module = parseModule(url.searchParams.get("module"));
    const owner = await resolveInventoryOwner(user, request);
    if (!owner) await assertModuleAccess(user, "inventory");
    const canManage = isSystemAdminUser(user) && !isDoctorPortalUser(user) && (!owner || (owner.canEdit && owner.scope === "staff"));
    if (url.searchParams.get("history") === "1") return jsonOk({ canManage, movements: await listScopeHistory(module, owner) });
    return jsonOk({ canManage });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireSessionUser();
    await assertModuleAccess(user, "inventory");
    const owner = await resolveInventoryOwner(user, request);
    const body = await parseJsonBody<CatalogAddInput>(request);
    const result = await addCatalogProduct(user, owner, { ...body, module: parseModule(body.module) });
    return jsonOk(result);
  } catch (error) {
    return jsonError(error);
  }
}
