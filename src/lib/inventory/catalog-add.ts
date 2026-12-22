import type { InventoryModuleType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors/app-error";
import { isSystemAdminUser } from "@/lib/user-roles";
import type { User } from "@/lib/types";
import { adjustZirconiaHeight } from "@/lib/inventory/zirconia-stock";
import { adjustTitaniumQuantity } from "@/lib/inventory/titanium-catalog";
import { adjustBmmaStock } from "@/lib/inventory/bmma-catalog";
import { adjustImplantStock } from "@/lib/inventory/implant-catalog";
import { adjustDrillQuantity } from "@/lib/inventory/drills";
import { updateSimpleStockItem } from "@/lib/inventory/simple-stock";
import { updateDoctorPart } from "@/lib/inventory/doctor-parts";
import { adjustOwnerStock, type InventoryOwner } from "@/lib/inventory/owner-stock";

export type CatalogAddInput = {
  module: InventoryModuleType;
  company?: string;
  model?: string;
  variant?: string;
  type?: string;
  diameter?: string;
  length?: string;
  color?: string;
  height?: string;
  kind?: string;
  grade?: string;
  size?: string;
  name?: string;
  code?: string;
  unit?: string;
  machine?: string;
  material?: string;
  bit?: string;
  quantity?: number | null;
  minQuantity?: number | null;
};

function text(value: string | undefined, label: string) {
  const clean = value?.trim() ?? "";
  if (!clean) throw new AppError("VALIDATION_ERROR", `חסר ${label}`, 400);
  if (clean.length > 80) throw new AppError("VALIDATION_ERROR", `${label} ארוך מדי`, 400);
  return clean;
}

function optionalQty(value: number | null | undefined) {
  if (value === undefined || value === null) return null;
  if (!Number.isInteger(value) || value < 0) throw new AppError("VALIDATION_ERROR", "הכמות אינה תקינה", 400);
  return value;
}

async function findNamed<T extends { id: string; name: string }>(rows: T[], name: string) {
  const key = name.trim().toLowerCase();
  return rows.find((row) => row.name.trim().toLowerCase() === key) ?? null;
}

async function setSelectedMinimum(input: {
  module: InventoryModuleType;
  itemId: string;
  minQuantity: number;
  owner: InventoryOwner | null;
}) {
  if (input.owner) {
    await prisma.doctorStockItem.updateMany({
      where: { doctorId: input.owner.doctorId, module: input.module, itemId: input.itemId },
      data: { minQuantity: input.minQuantity },
    });
    return;
  }
  if (input.module === "ZIRCONIA") await prisma.zirconiaHeight.update({ where: { id: input.itemId }, data: { minQuantity: input.minQuantity } });
  else if (input.module === "BMMA") await prisma.bmmaHeight.update({ where: { id: input.itemId }, data: { minQuantity: input.minQuantity } });
  else if (input.module === "IMPLANTS") await prisma.implantHeight.update({ where: { id: input.itemId }, data: { minQuantity: input.minQuantity } });
  else {
    await prisma.inventoryStockThreshold.upsert({
      where: { inventoryType_itemId: { inventoryType: input.module, itemId: input.itemId } },
      create: { inventoryType: input.module, itemId: input.itemId, minQuantity: input.minQuantity },
      update: { minQuantity: input.minQuantity },
    });
  }
}

async function setSelectedQuantity(input: {
  module: InventoryModuleType;
  itemId: string;
  quantity: number;
  owner: InventoryOwner | null;
  userId: string;
}) {
  if (input.owner) {
    await adjustOwnerStock({ owner: input.owner, module: input.module, itemId: input.itemId, quantity: input.quantity, reason: "כמות בפתיחת מוצר", userId: input.userId });
    return;
  }
  if (input.module === "ZIRCONIA") await adjustZirconiaHeight({ id: input.itemId, quantity: input.quantity, userId: input.userId, reason: "כמות בפתיחת מוצר" });
  else if (input.module === "TITANIUM") await adjustTitaniumQuantity({ id: input.itemId, quantity: input.quantity, userId: input.userId, reason: "כמות בפתיחת מוצר" });
  else if (input.module === "BMMA") await adjustBmmaStock({ heightId: input.itemId, action: "SET", quantity: input.quantity, reason: "כמות בפתיחת מוצר", performedBy: input.userId });
  else if (input.module === "IMPLANTS") await adjustImplantStock({ heightId: input.itemId, action: "SET", quantity: input.quantity, reason: "כמות בפתיחת מוצר", performedBy: input.userId });
  else if (input.module === "DRILLS") await adjustDrillQuantity({ bitId: input.itemId, quantity: input.quantity, reason: "כמות בפתיחת מוצר", userId: input.userId });
  else if (input.module === "DOCTOR_PARTS") await updateDoctorPart({ id: input.itemId, quantity: input.quantity, userId: input.userId, reason: "כמות בפתיחת מוצר" });
  else await updateSimpleStockItem({ id: input.itemId, quantity: input.quantity, performedBy: input.userId });
}

/** Creates the catalog leaf if needed. Quantity, when given, is written only to the selected stock. */
export async function addCatalogProduct(user: User, owner: InventoryOwner | null, input: CatalogAddInput) {
  if (!isSystemAdminUser(user)) throw new AppError("FORBIDDEN", "הוספת מוצר זמינה למנהל בלבד", 403);
  if (owner && (!owner.canEdit || owner.scope !== "staff")) throw new AppError("FORBIDDEN", "צפייה בלבד", 403);
  const quantity = optionalQty(input.quantity ?? null);
  const minQuantity = optionalQty(input.minQuantity ?? null);
  const leaf = await ensureLeaf(input, user.id, minQuantity);
  if (leaf.existed && quantity === null) throw new AppError("CONFLICT", "המוצר כבר קיים בקטלוג. אפשר לעדכן כמות בלי ליצור אותו מחדש.", 409);
  if (quantity !== null) await setSelectedQuantity({ module: input.module, itemId: leaf.id, quantity, owner, userId: user.id });
  if (minQuantity !== null) await setSelectedMinimum({ module: input.module, itemId: leaf.id, minQuantity, owner });
  return { itemId: leaf.id, created: !leaf.existed, quantityApplied: quantity !== null };
}

async function ensureLeaf(input: CatalogAddInput, userId: string, minQuantity: number | null): Promise<{ id: string; existed: boolean }> {
  if (input.module === "IMPLANTS") return ensureImplant(input);
  if (input.module === "ZIRCONIA") return ensureZirconia(input, minQuantity);
  if (input.module === "TITANIUM") return ensureTitanium(input);
  if (input.module === "BMMA") return ensureBmma(input, minQuantity);
  if (input.module === "DOCTOR_PARTS") return ensurePart(input, userId);
  if (input.module === "DRILLS") return ensureDrill(input, userId);
  if (input.module === "CLINIC_MATERIALS" || input.module === "OTHER_MATERIALS") return ensureSimple(input, userId, minQuantity);
  throw new AppError("VALIDATION_ERROR", "קטגוריה לא תקינה", 400);
}

async function ensureImplant(input: CatalogAddInput) {
  const company = text(input.company, "חברה");
  const modelName = text(input.model, "דגם");
  const typeName = text(input.type, "סוג");
  const diameter = text(input.diameter, "קוטר");
  const length = text(input.length, "אורך");
  const label = `${diameter} / ${length}`;
  let brand = await findNamed(await prisma.implantBrand.findMany({ where: { archivedAt: null } }), company);
  if (!brand) brand = await prisma.implantBrand.create({ data: { name: company } });
  let model = await findNamed(await prisma.implantModel.findMany({ where: { brandId: brand.id, archivedAt: null } }), modelName);
  if (!model) model = await prisma.implantModel.create({ data: { brandId: brand.id, name: modelName } });
  let type = await findNamed(await prisma.implantType.findMany({ where: { modelId: model.id, archivedAt: null } }), typeName);
  if (!type) type = await prisma.implantType.create({ data: { modelId: model.id, name: typeName } });
  const existing = await prisma.implantHeight.findFirst({ where: { typeId: type.id, archivedAt: null, label } });
  if (existing) return { id: existing.id, existed: true };
  const created = await prisma.implantHeight.create({ data: { typeId: type.id, label, quantity: 0 } });
  return { id: created.id, existed: false };
}

async function ensureZirconia(input: CatalogAddInput, minQuantity: number | null) {
  const modelName = text(input.model, "דגם");
  const colorName = text(input.color, "צבע");
  const height = text(input.height, "גובה");
  const variantName = input.variant?.trim() ?? "";
  let model = await findNamed(await prisma.zirconiaModel.findMany(), modelName);
  if (!model) model = await prisma.zirconiaModel.create({ data: { name: modelName } });
  let variantId: string | null = null;
  if (variantName) {
    let variant = await findNamed(await prisma.zirconiaVariant.findMany({ where: { modelId: model.id, archivedAt: null } }), variantName);
    if (!variant) variant = await prisma.zirconiaVariant.create({ data: { modelId: model.id, name: variantName } });
    variantId = variant.id;
  }
  let color = await prisma.zirconiaColor.findFirst({ where: { modelId: model.id, variantId, archivedAt: null, name: { equals: colorName, mode: "insensitive" } } });
  if (!color) color = await prisma.zirconiaColor.create({ data: { modelId: model.id, variantId, name: colorName } });
  const existing = await prisma.zirconiaHeight.findFirst({ where: { colorId: color.id, archivedAt: null, label: height } });
  if (existing) return { id: existing.id, existed: true };
  const created = await prisma.zirconiaHeight.create({ data: { modelId: model.id, colorId: color.id, label: height, quantity: null, minQuantity } });
  return { id: created.id, existed: false };
}

async function ensureTitanium(input: CatalogAddInput) {
  const kind = text(input.kind, "סוג");
  const grade = text(input.grade, "דרגה");
  const size = text(input.size, "מידה");
  const category = await prisma.titaniumCategory.findFirst({ where: { archivedAt: null }, orderBy: { createdAt: "asc" } });
  if (!category) throw new AppError("NOT_FOUND", "קטגוריית הטיטניום לא נמצאה", 404);
  let model = await findNamed(await prisma.titaniumModel.findMany({ where: { categoryId: category.id, archivedAt: null } }), kind);
  if (!model) model = await prisma.titaniumModel.create({ data: { categoryId: category.id, name: kind } });
  let radius = await findNamed(await prisma.titaniumRadius.findMany({ where: { modelId: model.id, archivedAt: null } }), grade);
  if (!radius) radius = await prisma.titaniumRadius.create({ data: { modelId: model.id, name: grade } });
  const existing = await prisma.titaniumSize.findFirst({ where: { radiusId: radius.id, archivedAt: null, label: size } });
  if (existing) return { id: existing.id, existed: true };
  const created = await prisma.titaniumSize.create({ data: { radiusId: radius.id, label: size } });
  return { id: created.id, existed: false };
}

async function ensureBmma(input: CatalogAddInput, minQuantity: number | null) {
  const modelName = text(input.model, "דגם");
  const colorName = text(input.color, "צבע");
  const height = text(input.height, "גובה");
  const category = await prisma.bmmaCategory.findFirst({ orderBy: { createdAt: "asc" } });
  if (!category) throw new AppError("NOT_FOUND", "קטגוריית BMMA לא נמצאה", 404);
  let model = await findNamed(await prisma.bmmaModel.findMany({ where: { categoryId: category.id, archivedAt: null } }), modelName);
  if (!model) model = await prisma.bmmaModel.create({ data: { categoryId: category.id, name: modelName } });
  let color = await prisma.bmmaColor.findFirst({ where: { modelId: model.id, archivedAt: null, name: { equals: colorName, mode: "insensitive" } } });
  if (!color) color = await prisma.bmmaColor.create({ data: { categoryId: category.id, modelId: model.id, name: colorName } });
  const existing = await prisma.bmmaHeight.findFirst({ where: { colorId: color.id, archivedAt: null, label: height } });
  if (existing) return { id: existing.id, existed: true };
  const created = await prisma.bmmaHeight.create({ data: { colorId: color.id, label: height, quantity: 0, minQuantity: minQuantity ?? 0 } });
  return { id: created.id, existed: false };
}

async function ensurePart(input: CatalogAddInput, userId: string) {
  const name = text(input.name, "שם");
  const code = text(input.code, "קוד");
  const existing = await prisma.doctorPart.findFirst({ where: { archivedAt: null, code: { equals: code, mode: "insensitive" } } });
  if (existing) return { id: existing.id, existed: true };
  const created = await prisma.doctorPart.create({ data: { name, code, quantity: 0 } });
  void userId;
  return { id: created.id, existed: false };
}

async function ensureSimple(input: CatalogAddInput, userId: string, minQuantity: number | null) {
  const name = text(input.name, "שם מוצר");
  const kind = input.module as "CLINIC_MATERIALS" | "OTHER_MATERIALS";
  const existing = await prisma.simpleStockItem.findFirst({ where: { kind, archivedAt: null, name: { equals: name, mode: "insensitive" } } });
  if (existing) return { id: existing.id, existed: true };
  const created = await prisma.simpleStockItem.create({ data: { kind, name, unit: input.unit?.trim() ?? "", quantity: 0 } });
  void userId;
  void minQuantity;
  return { id: created.id, existed: false };
}

async function ensureDrill(input: CatalogAddInput, userId: string) {
  const machineName = text(input.machine, "דגם");
  const material = text(input.material, "חומר");
  const bit = text(input.bit, "מספר מקדח");
  let machine = await findNamed(await prisma.drillMachine.findMany({ where: { archivedAt: null } }), machineName);
  if (!machine) machine = await prisma.drillMachine.create({ data: { name: machineName } });
  let type = await findNamed(await prisma.drillType.findMany({ where: { machineId: machine.id, archivedAt: null } }), material);
  if (!type) type = await prisma.drillType.create({ data: { machineId: machine.id, name: material } });
  const existing = await prisma.drillBit.findFirst({ where: { typeId: type.id, archivedAt: null, label: bit } });
  if (existing) return { id: existing.id, existed: true };
  const created = await prisma.drillBit.create({ data: { typeId: type.id, label: bit, quantity: null, updatedById: userId } });
  return { id: created.id, existed: false };
}

export async function listScopeHistory(module: InventoryModuleType, owner: InventoryOwner | null) {
  if (owner) {
    const rows = await prisma.doctorStockMovement.findMany({
      where: { doctorId: owner.doctorId, stockItem: { module } },
      orderBy: { createdAt: "desc" },
      take: 80,
      include: { performer: { select: { name: true } }, stockItem: { select: { itemId: true } } },
    });
    return rows.map((row) => ({
      id: row.id,
      itemId: row.stockItem.itemId,
      action: row.action,
      before: row.quantityBefore,
      after: row.quantityAfter,
      userName: row.performer.name,
      reason: row.reason,
      createdAt: row.createdAt.toISOString(),
    }));
  }
  return listLabHistory(module);
}

async function listLabHistory(module: InventoryModuleType) {
  const take = 80;
  if (module === "ZIRCONIA") {
    const rows = await prisma.zirconiaStockMovement.findMany({ orderBy: { createdAt: "desc" }, take, include: { performer: { select: { name: true } } } });
    return rows.map((row) => ({ id: row.id, itemId: row.heightId ?? row.productId ?? "", action: row.action, before: row.quantityBefore, after: row.quantityAfter, userName: row.performer.name, reason: row.reason, createdAt: row.createdAt.toISOString() }));
  }
  if (module === "TITANIUM") {
    const rows = await prisma.titaniumStockMovement.findMany({ orderBy: { createdAt: "desc" }, take, include: { performer: { select: { name: true } } } });
    return rows.map((row) => ({ id: row.id, itemId: row.sizeId, action: row.action, before: row.quantityBefore, after: row.quantityAfter, userName: row.performer.name, reason: row.reason, createdAt: row.createdAt.toISOString() }));
  }
  if (module === "BMMA") {
    const rows = await prisma.bmmaMovement.findMany({ orderBy: { createdAt: "desc" }, take, include: { performer: { select: { name: true } } } });
    return rows.map((row) => ({ id: row.id, itemId: row.heightId, action: row.action, before: row.balanceAfter - row.delta, after: row.balanceAfter, userName: row.performer.name, reason: row.reason, createdAt: row.createdAt.toISOString() }));
  }
  if (module === "IMPLANTS") {
    const rows = await prisma.implantStockMovement.findMany({ orderBy: { createdAt: "desc" }, take, include: { performer: { select: { name: true } } } });
    return rows.map((row) => ({ id: row.id, itemId: row.heightId, action: row.action, before: row.quantityBefore, after: row.balanceAfter, userName: row.performer.name, reason: row.reason, createdAt: row.createdAt.toISOString() }));
  }
  if (module === "DRILLS") {
    const rows = await prisma.drillStockMovement.findMany({ orderBy: { createdAt: "desc" }, take, include: { performer: { select: { name: true } } } });
    return rows.map((row) => ({ id: row.id, itemId: row.bitId, action: row.action, before: row.quantityBefore, after: row.quantityAfter, userName: row.performer.name, reason: row.reason, createdAt: row.createdAt.toISOString() }));
  }
  if (module === "DOCTOR_PARTS") {
    const rows = await prisma.doctorPartMovement.findMany({ orderBy: { createdAt: "desc" }, take, include: { user: { select: { name: true } } } });
    return rows.map((row) => ({ id: row.id, itemId: row.partId, action: row.type, before: row.quantityBefore, after: row.quantityAfter, userName: row.user.name, reason: row.reason, createdAt: row.createdAt.toISOString() }));
  }
  const rows = await prisma.simpleStockMovement.findMany({
    where: { item: { kind: module } },
    orderBy: { createdAt: "desc" },
    take,
    include: { performer: { select: { name: true } } },
  });
  return rows.map((row) => ({ id: row.id, itemId: row.itemId, action: row.action, before: row.balanceAfter - row.delta, after: row.balanceAfter, userName: row.performer.name, reason: "", createdAt: row.createdAt.toISOString() }));
}
