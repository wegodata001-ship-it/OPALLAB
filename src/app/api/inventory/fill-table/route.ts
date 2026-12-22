import type { InventoryModuleType } from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/api/response";
import { assertModuleAccess, requireSessionUser } from "@/lib/rbac";
import { isSystemAdminUser } from "@/lib/user-roles";
import { isDoctorPortalUser } from "@/lib/permissions";
import { resolveInventoryOwner } from "@/lib/inventory/owner-stock";
import { loadFillGrid, previewFillTable, saveFillTable } from "@/lib/inventory/fill-table";
import { applyFillStructure, canManageFillStructure, previewFillStructure, type StructureAction } from "@/lib/inventory/fill-table-structure";
import { tablesForModule, GENERIC_TABLE_ID } from "@/lib/inventory/fill-table-templates";

const MODULES = new Set<InventoryModuleType>(["ZIRCONIA", "TITANIUM", "BMMA", "DRILLS", "IMPLANTS", "CLINIC_MATERIALS", "OTHER_MATERIALS", "DOCTOR_PARTS"]);

function parseModule(value: string | null): InventoryModuleType {
  if (value && MODULES.has(value as InventoryModuleType)) return value as InventoryModuleType;
  throw new AppError("VALIDATION_ERROR", "קטגוריית מלאי לא תקינה", 400);
}

function canSave(user: Awaited<ReturnType<typeof requireSessionUser>>, owner: Awaited<ReturnType<typeof resolveInventoryOwner>>) {
  if (!isSystemAdminUser(user) || isDoctorPortalUser(user)) return false;
  if (owner && (!owner.canEdit || owner.scope !== "staff")) return false;
  return true;
}

export async function GET(request: Request) {
  try {
    const user = await requireSessionUser();
    await assertModuleAccess(user, "inventory");
    const url = new URL(request.url);
    const module = parseModule(url.searchParams.get("module"));
    const owner = await resolveInventoryOwner(user, request);
    const tables = tablesForModule(module);
    const tableId = url.searchParams.get("table") || tables[0]?.id || GENERIC_TABLE_ID;
    const grid = await loadFillGrid({ module, tableId, targetId: url.searchParams.get("target"), owner });
    return jsonOk({
      canSave: canSave(user, owner),
      canManageStructure: canManageFillStructure(user, owner),
      tables: tables.length > 0 ? tables.map((table) => ({ id: table.id, title: table.title })) : [{ id: GENERIC_TABLE_ID, title: "טבלת הזנה כללית" }],
      grid,
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireSessionUser();
    await assertModuleAccess(user, "inventory");
    const owner = await resolveInventoryOwner(user, request);
    const body = await parseJsonBody<{
      module?: string;
      tableId?: string;
      targetId?: string | null;
      action?: string;
      entries?: Array<{ key: string; raw: string; itemId?: string | null; expected?: number | null }>;
      structureAction?: StructureAction;
      name?: string;
      from?: string | null;
      confirm?: boolean;
    }>(request);
    const module = parseModule(body.module ?? null);
    const tableId = body.tableId?.trim() || GENERIC_TABLE_ID;
    const entries = Array.isArray(body.entries) ? body.entries : [];
    if (body.action === "preview") {
      const preview = await previewFillTable({ user, module, tableId, targetId: body.targetId ?? null, owner, entries });
      return jsonOk({ changes: preview.changes });
    }
    if (body.action === "structure-preview" || body.action === "structure-apply") {
      const structureAction = body.structureAction;
      if (!structureAction || !["add-row", "add-column", "rename-row", "rename-column"].includes(structureAction)) {
        throw new AppError("VALIDATION_ERROR", "פעולת מבנה לא תקינה", 400);
      }
      const payload = {
        user,
        owner,
        module,
        tableId,
        targetId: body.targetId ?? null,
        action: structureAction,
        name: body.name ?? "",
        from: body.from ?? null,
        confirm: Boolean(body.confirm),
      };
      if (body.action === "structure-preview") return jsonOk(await previewFillStructure(payload));
      const applied = await applyFillStructure(payload);
      const grid = await loadFillGrid({ module, tableId, targetId: body.targetId ?? null, owner });
      return jsonOk({ ...applied, grid });
    }
    if (body.action === "save") {
      const saved = await saveFillTable({
        user,
        module,
        tableId,
        targetId: body.targetId ?? null,
        owner,
        entries: entries.map((entry) => ({ key: entry.key, raw: entry.raw, itemId: entry.itemId ?? null, expected: entry.expected ?? null })),
      });
      return jsonOk(saved);
    }
    throw new AppError("VALIDATION_ERROR", "פעולה לא תקינה", 400);
  } catch (error) {
    return jsonError(error);
  }
}
