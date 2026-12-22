import { jsonError, jsonOk, parseJsonBody } from "@/lib/api/response";
import { assertCanManageInventory, assertModuleAccess, requireSessionUser } from "@/lib/rbac";
import { isSystemAdminUser } from "@/lib/user-roles";
import {
  adjustDrillQuantity,
  createDrillBit,
  createDrillMachine,
  createDrillType,
  deleteDrillBit,
  deleteDrillNode,
  listDrills,
  renameDrillBit,
  renameDrillNode,
  setDrillActive,
} from "@/lib/inventory/drills";
import {
  adjustOwnerStock,
  assertOwnerCanAdjust,
  loadOwnerQuantities,
  ownerPayload,
  rejectOwnerCatalogEdit,
  resolveInventoryOwner,
  type InventoryOwner,
} from "@/lib/inventory/owner-stock";
import { AppError } from "@/lib/errors/app-error";

async function ownerDrills(owner: InventoryOwner) {
  return { ...ownerPayload(owner), machines: await listDrills(await loadOwnerQuantities(owner.doctorId, "DRILLS")) };
}

export async function GET(request: Request) {
  try {
    const user = await requireSessionUser();
    const owner = await resolveInventoryOwner(user, request);
    if (owner) return jsonOk(await ownerDrills(owner));
    await assertModuleAccess(user, "inventory", "DRILLS_VIEW");
    return jsonOk({ canEdit: isSystemAdminUser(user), machines: await listDrills() });
  } catch (error) {
    return jsonError(error);
  }
}

async function editor() {
  const user = await requireSessionUser();
  await assertModuleAccess(user, "inventory", "DRILLS_EDIT");
  await assertCanManageInventory(user);
  return user;
}

export async function POST(request: Request) {
  try {
    const sessionUser = await requireSessionUser();
    const owner = await resolveInventoryOwner(sessionUser, request);
    if (owner) {
      assertOwnerCanAdjust(owner);
      const body = await parseJsonBody<{ kind?: string; bitId?: string; delta?: number; quantity?: number; reason?: string }>(request);
      if (body.kind !== "adjust" || !body.bitId) rejectOwnerCatalogEdit();
      await adjustOwnerStock({
        owner,
        module: "DRILLS",
        itemId: body.bitId,
        ...(body.delta !== undefined ? { delta: body.delta } : { quantity: body.quantity }),
        reason: body.reason,
        userId: sessionUser.id,
      });
      return jsonOk(await ownerDrills(owner));
    }
    const user = await editor();
    const body = await parseJsonBody<{
      kind?: string;
      name?: string;
      description?: string;
      note?: string;
      machineId?: string;
      typeId?: string;
      bitId?: string;
      quantity?: number;
      delta?: number;
      barcode?: string;
      reason?: string;
      active?: boolean;
    }>(request);
    if (body.kind === "machine") await createDrillMachine({ name: body.name ?? "", description: body.description, active: body.active });
    else if (body.kind === "type") {
      if (!body.machineId) throw new AppError("VALIDATION_ERROR", "חסר דגם", 400);
      await createDrillType({ machineId: body.machineId, name: body.name ?? "", note: body.note });
    } else if (body.kind === "bit") {
      if (!body.typeId) throw new AppError("VALIDATION_ERROR", "חסר סוג חומר", 400);
      await createDrillBit({ typeId: body.typeId, label: body.name ?? "", quantity: body.quantity, barcode: body.barcode, userId: user.id });
    } else if (body.kind === "adjust") {
      if (!body.bitId) throw new AppError("VALIDATION_ERROR", "חסר פריט", 400);
      await adjustDrillQuantity({ bitId: body.bitId, delta: body.delta, quantity: body.quantity, reason: body.reason, userId: user.id });
    } else throw new AppError("VALIDATION_ERROR", "סוג לא תקין", 400);
    return jsonOk({ canEdit: true, machines: await listDrills() });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    if (await resolveInventoryOwner(await requireSessionUser(), request)) rejectOwnerCatalogEdit();
    await editor();
    const body = await parseJsonBody<{ kind?: string; id?: string; name?: string; description?: string; active?: boolean }>(request);
    if (!body.id || (body.kind !== "machine" && body.kind !== "type" && body.kind !== "bit")) throw new AppError("VALIDATION_ERROR", "סוג לא תקין", 400);
    if (body.kind === "bit") await renameDrillBit(body.id, body.name ?? "");
    else if (body.active !== undefined) await setDrillActive(body.kind, body.id, body.active);
    else await renameDrillNode(body.kind, body.id, body.name ?? "", body.description);
    return jsonOk({ canEdit: true, machines: await listDrills() });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    if (await resolveInventoryOwner(await requireSessionUser(), request)) rejectOwnerCatalogEdit();
    await editor();
    const url = new URL(request.url);
    const kind = url.searchParams.get("kind");
    const id = url.searchParams.get("id")?.trim();
    if ((kind !== "machine" && kind !== "type" && kind !== "bit") || !id) throw new AppError("VALIDATION_ERROR", "סוג לא תקין", 400);
    const result = kind === "bit" ? await deleteDrillBit(id) : await deleteDrillNode(kind, id);
    return jsonOk({ canEdit: true, archived: result.archived, machines: await listDrills() });
  } catch (error) {
    return jsonError(error);
  }
}
