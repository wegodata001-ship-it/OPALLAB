import type { InventoryModuleType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors/app-error";
import { writeAuditLog } from "@/lib/audit-log";
import { canDeleteOrders } from "@/lib/user-roles";
import { isDoctorPortalUser } from "@/lib/permissions";
import type { User } from "@/lib/types";
import { listCountableItems } from "@/lib/inventory/inventory-count-items";
import type { InventoryOwner } from "@/lib/inventory/owner-stock";
import {
  GENERIC_TABLE_ID,
  findFillTable,
  tablesForModule,
  type FillTableTemplate,
} from "@/lib/inventory/fill-table-templates";

export type FillAxes = { rows: string[]; columns: string[]; kind: "grid" | "list" };

export type StructureAction = "add-row" | "add-column" | "rename-row" | "rename-column";

export type StructurePreview = {
  action: StructureAction;
  from: string | null;
  to: string;
  affected: number;
  needsConfirm: boolean;
  message: string;
};

function norm(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function cleanLabel(value: string, label: string) {
  const text = value.trim().replace(/\s+/g, " ");
  if (!text) throw new AppError("VALIDATION_ERROR", `יש להזין ${label}`, 400);
  if (text.length > 40) throw new AppError("VALIDATION_ERROR", `${label} ארוך מדי`, 400);
  return text;
}

function same(left: string, right: string) {
  return norm(left) === norm(right);
}

function uniquePush(list: string[], value: string) {
  if (!value.trim()) return;
  if (!list.some((item) => same(item, value))) list.push(value);
}

function replaceName(list: string[], from: string, to: string) {
  return list.map((item) => (same(item, from) ? to : item));
}

export function canManageFillStructure(user: User, owner: InventoryOwner | null) {
  if (!canDeleteOrders(user) || isDoctorPortalUser(user)) return false;
  if (owner && (!owner.canEdit || owner.scope !== "staff")) return false;
  return true;
}

function assertCanManage(user: User, owner: InventoryOwner | null) {
  if (!canManageFillStructure(user, owner)) throw new AppError("FORBIDDEN", "ניהול מבנה הטבלה זמין למנהל או לבעלים בלבד", 403);
}

function genericRowLabel(item: { modelName: string; kindName: string; colorName: string; sizeName: string; name: string }) {
  return [item.modelName, item.kindName, item.colorName, item.sizeName, item.name].filter(Boolean).join(" · ") || item.name;
}

function parseTarget(targetId: string | null) {
  if (!targetId) return null;
  const [modelId, variantId = ""] = targetId.split(":");
  if (!modelId) return null;
  return { modelId, variantId: variantId || null };
}

function gradeModelName(grade: string, names: string[]) {
  const aliases = [grade, `G${grade}`, `GRADE ${grade}`, `G ${grade}`];
  const hits = names.filter((name) => aliases.some((alias) => same(name, alias)));
  if (hits.length > 1) throw new AppError("CONFLICT", `דרגה ${grade} מתאימה ליותר מדגם טיטניום אחד`, 409);
  return hits[0] ?? null;
}

async function catalogAxes(table: FillTableTemplate, targetId: string | null): Promise<FillAxes> {
  const rows: string[] = [];
  const columns: string[] = table.kind === "list" ? ["כמות"] : [];

  if (table.id === "ZIR") {
    const target = parseTarget(targetId);
    if (!target) return { rows, columns: table.columns, kind: table.kind };
    const colors = await prisma.zirconiaColor.findMany({
      where: { archivedAt: null, modelId: target.modelId, variantId: target.variantId },
      orderBy: { sortOrder: "asc" },
      include: { heights: { where: { archivedAt: null }, select: { label: true } } },
    });
    for (const color of colors) {
      uniquePush(rows, color.name);
      for (const height of color.heights) uniquePush(columns, height.label);
    }
    return { rows, columns, kind: table.kind };
  }

  if (table.id === "SURCAM" || table.id === "MIS") {
    const brands = await prisma.implantBrand.findMany({
      where: { archivedAt: null },
      include: { models: { where: { archivedAt: null }, include: { types: { where: { archivedAt: null }, include: { heights: { where: { archivedAt: null } } } } } } },
    });
    const brand = brands.find((item) => same(item.name, table.id))
      ?? brands.find((item) => item.models.some((model) => same(model.name, table.id)));
    const model = brand?.models.find((item) => same(item.name, table.id));
    for (const type of model?.types ?? []) {
      uniquePush(rows, type.name);
      for (const height of type.heights) uniquePush(columns, height.label);
    }
    return { rows, columns, kind: table.kind };
  }

  if (table.id === "EMAX" || table.id === "PMMA") {
    const colors = await prisma.bmmaColor.findMany({
      where: { archivedAt: null, model: { archivedAt: null, name: table.id } },
      orderBy: { sortOrder: "asc" },
      include: { heights: { where: { archivedAt: null }, select: { label: true } } },
    });
    for (const color of colors) {
      uniquePush(rows, color.name);
      for (const height of color.heights) uniquePush(columns, height.label);
    }
    return { rows, columns, kind: table.kind };
  }

  if (table.id === "TI-BLANK") {
    const models = await prisma.titaniumModel.findMany({
      where: { archivedAt: null },
      include: { radii: { where: { archivedAt: null }, include: { sizes: { where: { archivedAt: null } } } } },
    });
    const model = models.find((item) => ["blank", "ti blank", "ti blnak"].includes(norm(item.name)));
    for (const radius of model?.radii ?? []) {
      for (const size of radius.sizes) uniquePush(rows, size.label || radius.name);
    }
    return { rows, columns: ["כמות"], kind: "list" };
  }

  if (table.id === "TIT") {
    const models = await prisma.titaniumModel.findMany({
      where: { archivedAt: null },
      include: { radii: { where: { archivedAt: null }, include: { sizes: { where: { archivedAt: null } } } } },
    });
    for (const grade of table.rows) {
      const modelName = gradeModelName(grade, models.map((item) => item.name));
      const model = models.find((item) => item.name === modelName);
      for (const radius of model?.radii ?? []) {
        for (const size of radius.sizes) uniquePush(columns, size.label);
      }
    }
    return { rows: [], columns, kind: table.kind };
  }

  if (table.id === "PARTS") {
    const parts = await prisma.doctorPart.findMany({ where: { archivedAt: null }, select: { code: true }, orderBy: { code: "asc" } });
    for (const part of parts) uniquePush(rows, part.code);
    return { rows, columns: ["כמות"], kind: "list" };
  }

  return { rows, columns: table.kind === "list" ? ["כמות"] : table.columns, kind: table.kind };
}

export async function resolveFillAxes(table: FillTableTemplate, targetId: string | null): Promise<FillAxes> {
  const saved = await prisma.inventoryFillLayout.findUnique({
    where: { module_tableId_targetKey: { module: table.module, tableId: table.id, targetKey: targetId ?? "" } },
  });
  const catalog = await catalogAxes(table, targetId);
  const rows = [...(saved?.rows?.length ? saved.rows : table.rows)];
  const columns = table.kind === "list" ? ["כמות"] : [...(saved?.columns?.length ? saved.columns : table.columns)];
  for (const row of catalog.rows) uniquePush(rows, row);
  if (table.kind !== "list") for (const column of catalog.columns) uniquePush(columns, column);
  return { rows, columns, kind: table.kind };
}

async function saveLayout(table: FillTableTemplate, targetId: string | null, rows: string[], columns: string[], userId: string) {
  const targetKey = targetId ?? "";
  await prisma.inventoryFillLayout.upsert({
    where: { module_tableId_targetKey: { module: table.module, tableId: table.id, targetKey } },
    create: { module: table.module, tableId: table.id, targetKey, rows, columns, updatedById: userId },
    update: { rows, columns, updatedById: userId },
  });
}

async function currentAxes(module: InventoryModuleType, tableId: string, targetId: string | null): Promise<{ table: FillTableTemplate | null; axes: FillAxes; generic: boolean }> {
  const templates = tablesForModule(module);
  if (tableId === GENERIC_TABLE_ID || templates.length === 0) {
    const items = await listCountableItems(module);
    return {
      table: null,
      generic: true,
      axes: { rows: items.map(genericRowLabel), columns: ["כמות"], kind: "list" },
    };
  }
  const table = findFillTable(module, tableId);
  if (!table) throw new AppError("VALIDATION_ERROR", "סוג טבלה לא תקין", 400);
  if (table.pick === "zirconia-model" && !targetId) throw new AppError("VALIDATION_ERROR", "יש לבחור דגם", 400);
  return { table, generic: false, axes: await resolveFillAxes(table, targetId) };
}

async function countAffected(table: FillTableTemplate | null, module: InventoryModuleType, targetId: string | null, action: StructureAction, from: string) {
  if (!table) {
    const items = await listCountableItems(module);
    return items.filter((item) => same(genericRowLabel(item), from)).length;
  }
  if (action === "rename-row") {
    if (table.id === "ZIR") {
      const target = parseTarget(targetId);
      if (!target) return 0;
      return prisma.zirconiaHeight.count({ where: { archivedAt: null, modelId: target.modelId, color: { archivedAt: null, name: { equals: from, mode: "insensitive" }, variantId: target.variantId } } });
    }
    if (table.id === "SURCAM" || table.id === "MIS") {
      return prisma.implantHeight.count({ where: { archivedAt: null, type: { archivedAt: null, name: from, model: { archivedAt: null, name: { equals: table.id, mode: "insensitive" } } } } });
    }
    if (table.id === "EMAX" || table.id === "PMMA") {
      return prisma.bmmaHeight.count({ where: { archivedAt: null, color: { archivedAt: null, name: from, model: { archivedAt: null, name: table.id } } } });
    }
    if (table.id === "TIT") {
      const models = await prisma.titaniumModel.findMany({ where: { archivedAt: null }, select: { name: true, radii: { select: { sizes: { where: { archivedAt: null }, select: { id: true } } } } } });
      const modelName = gradeModelName(from, models.map((item) => item.name));
      const model = models.find((item) => item.name === modelName);
      return model?.radii.reduce((sum, radius) => sum + radius.sizes.length, 0) ?? 0;
    }
    if (table.id === "TI-BLANK") return 1;
    if (table.id === "PARTS") return prisma.doctorPart.count({ where: { archivedAt: null, code: { equals: from, mode: "insensitive" } } });
  }
  if (action === "rename-column") {
    if (table.id === "ZIR") {
      const target = parseTarget(targetId);
      if (!target) return 0;
      return prisma.zirconiaHeight.count({ where: { archivedAt: null, label: from, modelId: target.modelId, color: { archivedAt: null, variantId: target.variantId } } });
    }
    if (table.id === "SURCAM" || table.id === "MIS") {
      return prisma.implantHeight.count({ where: { archivedAt: null, label: from, type: { archivedAt: null, model: { name: { equals: table.id, mode: "insensitive" } } } } });
    }
    if (table.id === "EMAX" || table.id === "PMMA") {
      return prisma.bmmaHeight.count({ where: { archivedAt: null, label: from, color: { model: { name: table.id } } } });
    }
    if (table.id === "TIT") {
      const models = await prisma.titaniumModel.findMany({ where: { archivedAt: null }, select: { id: true, name: true } });
      const ids = table.rows.map((grade) => gradeModelName(grade, models.map((item) => item.name))).filter(Boolean);
      return prisma.titaniumSize.count({ where: { archivedAt: null, label: from, radius: { model: { name: { in: models.filter((item) => ids.includes(item.name)).map((item) => item.name) } } } } });
    }
  }
  return 0;
}

async function assertNoDuplicate(axes: FillAxes, action: StructureAction, name: string, except?: string) {
  const list = action.endsWith("column") ? axes.columns : axes.rows;
  if (list.some((item) => same(item, name) && (!except || !same(item, except)))) {
    throw new AppError("CONFLICT", "השם כבר קיים בטבלה הזו", 409);
  }
}

async function addCatalogRow(table: FillTableTemplate, targetId: string | null, name: string) {
  if (table.id === "ZIR") {
    const target = parseTarget(targetId);
    if (!target) throw new AppError("VALIDATION_ERROR", "יש לבחור דגם", 400);
    const existing = await prisma.zirconiaColor.findFirst({ where: { modelId: target.modelId, variantId: target.variantId, archivedAt: null, name: { equals: name, mode: "insensitive" } } });
    if (existing) return;
    const last = await prisma.zirconiaColor.aggregate({ where: { modelId: target.modelId, variantId: target.variantId }, _max: { sortOrder: true } });
    await prisma.zirconiaColor.create({ data: { modelId: target.modelId, variantId: target.variantId, name, sortOrder: (last._max.sortOrder ?? -1) + 1 } });
    return;
  }
  if (table.id === "SURCAM" || table.id === "MIS") {
    const model = await prisma.implantModel.findFirst({ where: { archivedAt: null, name: { equals: table.id, mode: "insensitive" } } });
    if (!model) return;
    const existing = await prisma.implantType.findFirst({ where: { modelId: model.id, archivedAt: null, name } });
    if (existing) return;
    const last = await prisma.implantType.aggregate({ where: { modelId: model.id }, _max: { sortOrder: true } });
    await prisma.implantType.create({ data: { modelId: model.id, name, sortOrder: (last._max.sortOrder ?? -1) + 1 } });
    return;
  }
  if (table.id === "EMAX" || table.id === "PMMA") {
    const model = await prisma.bmmaModel.findFirst({ where: { archivedAt: null, name: table.id } });
    if (!model) return;
    const existing = await prisma.bmmaColor.findFirst({ where: { modelId: model.id, archivedAt: null, name } });
    if (existing) return;
    await prisma.bmmaColor.create({ data: { categoryId: model.categoryId, modelId: model.id, name } });
    return;
  }
  if (table.id === "PARTS") {
    const existing = await prisma.doctorPart.findFirst({ where: { archivedAt: null, code: { equals: name, mode: "insensitive" } } });
    if (existing) throw new AppError("CONFLICT", "הקוד כבר קיים בקטלוג", 409);
    await prisma.doctorPart.create({ data: { name, code: name, quantity: 0 } });
    return;
  }
  if (table.id === "TI-BLANK") {
    const category = await prisma.titaniumCategory.findFirst({ where: { archivedAt: null }, orderBy: { createdAt: "asc" } });
    if (!category) throw new AppError("NOT_FOUND", "קטגוריית הטיטניום לא נמצאה", 404);
    let model = await prisma.titaniumModel.findFirst({ where: { categoryId: category.id, archivedAt: null, OR: [{ name: { equals: "BLANK", mode: "insensitive" } }, { name: { equals: "TI BLANK", mode: "insensitive" } }] } });
    if (!model) model = await prisma.titaniumModel.create({ data: { categoryId: category.id, name: "BLANK" } });
    let radius = await prisma.titaniumRadius.findFirst({ where: { modelId: model.id, archivedAt: null, name } });
    if (!radius) radius = await prisma.titaniumRadius.create({ data: { modelId: model.id, name } });
    const size = await prisma.titaniumSize.findFirst({ where: { radiusId: radius.id, archivedAt: null, label: name } });
    if (!size) await prisma.titaniumSize.create({ data: { radiusId: radius.id, label: name } });
    return;
  }
  if (table.id === "TIT") {
    const category = await prisma.titaniumCategory.findFirst({ where: { archivedAt: null }, orderBy: { createdAt: "asc" } });
    if (!category) throw new AppError("NOT_FOUND", "קטגוריית הטיטניום לא נמצאה", 404);
    const models = await prisma.titaniumModel.findMany({ where: { categoryId: category.id, archivedAt: null } });
    if (gradeModelName(name, models.map((item) => item.name))) throw new AppError("CONFLICT", "הדרגה כבר קיימת בקטלוג", 409);
    await prisma.titaniumModel.create({ data: { categoryId: category.id, name: `G${name}` } });
  }
}

async function addCatalogColumn(table: FillTableTemplate, targetId: string | null, name: string) {
  if (table.kind === "list") throw new AppError("VALIDATION_ERROR", "בטבלת רשימה אפשר להוסיף שורות בלבד", 400);
  if (table.id === "ZIR") {
    const target = parseTarget(targetId);
    if (!target) throw new AppError("VALIDATION_ERROR", "יש לבחור דגם", 400);
    const colors = await prisma.zirconiaColor.findMany({ where: { archivedAt: null, modelId: target.modelId, variantId: target.variantId } });
    for (const color of colors) {
      const existing = await prisma.zirconiaHeight.findFirst({ where: { colorId: color.id, archivedAt: null, label: name } });
      if (!existing) await prisma.zirconiaHeight.create({ data: { modelId: target.modelId, colorId: color.id, label: name, quantity: null } });
    }
    return;
  }
  if (table.id === "SURCAM" || table.id === "MIS") {
    const types = await prisma.implantType.findMany({ where: { archivedAt: null, model: { archivedAt: null, name: { equals: table.id, mode: "insensitive" } } } });
    for (const type of types) {
      const existing = await prisma.implantHeight.findFirst({ where: { typeId: type.id, archivedAt: null, label: name } });
      if (!existing) await prisma.implantHeight.create({ data: { typeId: type.id, label: name, quantity: 0 } });
    }
    return;
  }
  if (table.id === "EMAX" || table.id === "PMMA") {
    const colors = await prisma.bmmaColor.findMany({ where: { archivedAt: null, model: { archivedAt: null, name: table.id } } });
    for (const color of colors) {
      const existing = await prisma.bmmaHeight.findFirst({ where: { colorId: color.id, archivedAt: null, label: name } });
      if (!existing) await prisma.bmmaHeight.create({ data: { colorId: color.id, label: name, quantity: 0 } });
    }
    return;
  }
  if (table.id === "TIT") {
    const models = await prisma.titaniumModel.findMany({ where: { archivedAt: null }, include: { radii: { where: { archivedAt: null } } } });
    for (const grade of table.rows) {
      const modelName = gradeModelName(grade, models.map((item) => item.name));
      const model = models.find((item) => item.name === modelName);
      if (!model) continue;
      let radius = model.radii[0];
      if (!radius) radius = await prisma.titaniumRadius.create({ data: { modelId: model.id, name: "מידה" } });
      const existing = await prisma.titaniumSize.findFirst({ where: { radiusId: radius.id, archivedAt: null, label: name } });
      if (!existing) await prisma.titaniumSize.create({ data: { radiusId: radius.id, label: name } });
    }
  }
}

async function renameCatalog(table: FillTableTemplate | null, module: InventoryModuleType, targetId: string | null, action: StructureAction, from: string, to: string) {
  if (!table) {
    const items = await listCountableItems(module);
    const hits = items.filter((item) => same(genericRowLabel(item), from));
    if (hits.length !== 1) throw new AppError("CONFLICT", "לא ניתן לזהות שורה אחת לשינוי השם", 409);
    const item = hits[0]!;
    if (module === "CLINIC_MATERIALS" || module === "OTHER_MATERIALS") {
      const clash = await prisma.simpleStockItem.findFirst({ where: { kind: module, archivedAt: null, name: { equals: to, mode: "insensitive" }, NOT: { id: item.id } } });
      if (clash) throw new AppError("CONFLICT", "השם כבר קיים בקטלוג", 409);
      await prisma.simpleStockItem.update({ where: { id: item.id }, data: { name: to } });
      return;
    }
    if (module === "DRILLS") {
      const parts = to.split("·").map((part) => part.trim()).filter(Boolean);
      const label = parts.length >= 3 ? parts[parts.length - 1]! : to;
      const bit = await prisma.drillBit.findFirst({ where: { id: item.id, archivedAt: null } });
      if (!bit) throw new AppError("NOT_FOUND", "המקדח לא נמצא", 404);
      const clash = await prisma.drillBit.findFirst({ where: { typeId: bit.typeId, archivedAt: null, label, NOT: { id: bit.id } } });
      if (clash) throw new AppError("CONFLICT", "מספר המקדח כבר קיים", 409);
      await prisma.drillBit.update({ where: { id: bit.id }, data: { label } });
      return;
    }
    throw new AppError("VALIDATION_ERROR", "אי אפשר לשנות שם בטבלה זו", 400);
  }

  if (action === "rename-row" && table.id === "ZIR") {
    const target = parseTarget(targetId);
    if (!target) throw new AppError("VALIDATION_ERROR", "יש לבחור דגם", 400);
    const color = await prisma.zirconiaColor.findFirst({ where: { modelId: target.modelId, variantId: target.variantId, archivedAt: null, name: { equals: from, mode: "insensitive" } } });
    const clash = await prisma.zirconiaColor.findFirst({ where: { modelId: target.modelId, variantId: target.variantId, archivedAt: null, name: { equals: to, mode: "insensitive" } } });
    if (clash && clash.id !== color?.id) throw new AppError("CONFLICT", "הצבע כבר קיים בדגם הזה", 409);
    if (color) await prisma.zirconiaColor.update({ where: { id: color.id }, data: { name: to } });
    return;
  }
  if (action === "rename-column" && table.id === "ZIR") {
    const target = parseTarget(targetId);
    if (!target) throw new AppError("VALIDATION_ERROR", "יש לבחור דגם", 400);
    const heights = await prisma.zirconiaHeight.findMany({ where: { archivedAt: null, label: from, modelId: target.modelId, color: { archivedAt: null, variantId: target.variantId } } });
    for (const height of heights) {
      const clash = await prisma.zirconiaHeight.findFirst({ where: { colorId: height.colorId, archivedAt: null, label: to, NOT: { id: height.id } } });
      if (clash) throw new AppError("CONFLICT", "הגובה כבר קיים באחד הצבעים", 409);
    }
    if (heights.length > 0) await prisma.zirconiaHeight.updateMany({ where: { id: { in: heights.map((item) => item.id) } }, data: { label: to } });
    return;
  }
  if (action === "rename-row" && (table.id === "SURCAM" || table.id === "MIS")) {
    const type = await prisma.implantType.findFirst({ where: { archivedAt: null, name: from, model: { archivedAt: null, name: { equals: table.id, mode: "insensitive" } } } });
    if (!type) return;
    const clash = await prisma.implantType.findFirst({ where: { modelId: type.modelId, archivedAt: null, name: to, NOT: { id: type.id } } });
    if (clash) throw new AppError("CONFLICT", "הסוג כבר קיים", 409);
    await prisma.implantType.update({ where: { id: type.id }, data: { name: to } });
    return;
  }
  if (action === "rename-column" && (table.id === "SURCAM" || table.id === "MIS")) {
    const heights = await prisma.implantHeight.findMany({ where: { archivedAt: null, label: from, type: { model: { name: { equals: table.id, mode: "insensitive" } } } } });
    for (const height of heights) {
      const clash = await prisma.implantHeight.findFirst({ where: { typeId: height.typeId, archivedAt: null, label: to, NOT: { id: height.id } } });
      if (clash) throw new AppError("CONFLICT", "המידה כבר קיימת באחד הסוגים", 409);
    }
    if (heights.length > 0) await prisma.implantHeight.updateMany({ where: { id: { in: heights.map((item) => item.id) } }, data: { label: to } });
    return;
  }
  if (action === "rename-row" && (table.id === "EMAX" || table.id === "PMMA")) {
    const color = await prisma.bmmaColor.findFirst({ where: { archivedAt: null, name: from, model: { name: table.id } } });
    if (!color) return;
    const clash = await prisma.bmmaColor.findFirst({ where: { modelId: color.modelId, archivedAt: null, name: to, NOT: { id: color.id } } });
    if (clash) throw new AppError("CONFLICT", "הצבע כבר קיים", 409);
    await prisma.bmmaColor.update({ where: { id: color.id }, data: { name: to } });
    return;
  }
  if (action === "rename-column" && (table.id === "EMAX" || table.id === "PMMA")) {
    const heights = await prisma.bmmaHeight.findMany({ where: { archivedAt: null, label: from, color: { model: { name: table.id } } } });
    for (const height of heights) {
      const clash = await prisma.bmmaHeight.findFirst({ where: { colorId: height.colorId, archivedAt: null, label: to, NOT: { id: height.id } } });
      if (clash) throw new AppError("CONFLICT", "הגובה כבר קיים באחד הצבעים", 409);
    }
    if (heights.length > 0) await prisma.bmmaHeight.updateMany({ where: { id: { in: heights.map((item) => item.id) } }, data: { label: to } });
    return;
  }
  if (action === "rename-row" && table.id === "PARTS") {
    const part = await prisma.doctorPart.findFirst({ where: { archivedAt: null, code: { equals: from, mode: "insensitive" } } });
    const clash = await prisma.doctorPart.findFirst({ where: { archivedAt: null, code: { equals: to, mode: "insensitive" } } });
    if (clash && clash.id !== part?.id) throw new AppError("CONFLICT", "הקוד כבר קיים", 409);
    if (part) await prisma.doctorPart.update({ where: { id: part.id }, data: { code: to, name: same(part.name, from) ? to : part.name } });
    return;
  }
  if (action === "rename-row" && table.id === "TI-BLANK") {
    const size = await prisma.titaniumSize.findFirst({ where: { archivedAt: null, label: from, radius: { model: { name: { in: ["BLANK", "TI BLANK", "TI BLNAK"] } } } } });
    if (size) await prisma.titaniumSize.update({ where: { id: size.id }, data: { label: to } });
    const radius = await prisma.titaniumRadius.findFirst({ where: { archivedAt: null, name: from, model: { name: { in: ["BLANK", "TI BLANK", "TI BLNAK"] } } } });
    if (radius) await prisma.titaniumRadius.update({ where: { id: radius.id }, data: { name: to } });
    return;
  }
  if (action === "rename-row" && table.id === "TIT") {
    const models = await prisma.titaniumModel.findMany({ where: { archivedAt: null } });
    const modelName = gradeModelName(from, models.map((item) => item.name));
    const model = models.find((item) => item.name === modelName);
    if (!model) return;
    if (gradeModelName(to, models.filter((item) => item.id !== model.id).map((item) => item.name))) throw new AppError("CONFLICT", "הדרגה כבר קיימת", 409);
    const nextName = same(model.name, from) ? to : same(model.name, `G${from}`) ? `G${to}` : to;
    await prisma.titaniumModel.update({ where: { id: model.id }, data: { name: nextName } });
    return;
  }
  if (action === "rename-column" && table.id === "TIT") {
    const models = await prisma.titaniumModel.findMany({ where: { archivedAt: null }, select: { name: true } });
    const names = table.rows.map((grade) => gradeModelName(grade, models.map((item) => item.name))).filter((name): name is string => Boolean(name));
    const sizes = await prisma.titaniumSize.findMany({ where: { archivedAt: null, label: from, radius: { model: { name: { in: names } } } } });
    for (const size of sizes) {
      const clash = await prisma.titaniumSize.findFirst({ where: { radiusId: size.radiusId, archivedAt: null, label: to, NOT: { id: size.id } } });
      if (clash) throw new AppError("CONFLICT", "המידה כבר קיימת", 409);
    }
    if (sizes.length > 0) await prisma.titaniumSize.updateMany({ where: { id: { in: sizes.map((item) => item.id) } }, data: { label: to } });
  }
}

async function addGenericRow(module: InventoryModuleType, name: string, userId: string) {
  if (module === "CLINIC_MATERIALS" || module === "OTHER_MATERIALS") {
    const existing = await prisma.simpleStockItem.findFirst({ where: { kind: module, archivedAt: null, name: { equals: name, mode: "insensitive" } } });
    if (existing) throw new AppError("CONFLICT", "המוצר כבר קיים", 409);
    await prisma.simpleStockItem.create({ data: { kind: module, name, quantity: 0 } });
    return;
  }
  if (module === "DRILLS") {
    const parts = name.split("·").map((part) => part.trim()).filter(Boolean);
    if (parts.length < 3) throw new AppError("VALIDATION_ERROR", "יש להזין דגם · חומר · מספר מקדח", 400);
    const [machineName, material, bit] = parts;
    let machine = await prisma.drillMachine.findFirst({ where: { archivedAt: null, name: { equals: machineName, mode: "insensitive" } } });
    if (!machine) machine = await prisma.drillMachine.create({ data: { name: machineName! } });
    let type = await prisma.drillType.findFirst({ where: { machineId: machine.id, archivedAt: null, name: { equals: material, mode: "insensitive" } } });
    if (!type) type = await prisma.drillType.create({ data: { machineId: machine.id, name: material! } });
    const existing = await prisma.drillBit.findFirst({ where: { typeId: type.id, archivedAt: null, label: bit } });
    if (existing) throw new AppError("CONFLICT", "המקדח כבר קיים", 409);
    await prisma.drillBit.create({ data: { typeId: type.id, label: bit!, quantity: null, updatedById: userId } });
    return;
  }
  throw new AppError("VALIDATION_ERROR", "אי אפשר להוסיף שורה בטבלה זו", 400);
}

export async function previewFillStructure(input: {
  user: User;
  owner: InventoryOwner | null;
  module: InventoryModuleType;
  tableId: string;
  targetId: string | null;
  action: StructureAction;
  name: string;
  from?: string | null;
}): Promise<StructurePreview> {
  assertCanManage(input.user, input.owner);
  const current = await currentAxes(input.module, input.tableId, input.targetId);
  const to = cleanLabel(input.name, input.action.endsWith("column") ? "שם עמודה" : "שם שורה");
  if (input.action === "add-column" && current.axes.kind === "list") throw new AppError("VALIDATION_ERROR", "בטבלת רשימה אפשר להוסיף שורות בלבד", 400);
  if (input.action.startsWith("rename")) {
    const from = cleanLabel(input.from ?? "", input.action === "rename-column" ? "עמודה" : "שורה");
    const list = input.action === "rename-column" ? current.axes.columns : current.axes.rows;
    if (!list.some((item) => same(item, from))) throw new AppError("NOT_FOUND", "השם לא נמצא בטבלה", 404);
    if (same(from, to)) throw new AppError("VALIDATION_ERROR", "השם החדש זהה לשם הנוכחי", 400);
    await assertNoDuplicate(current.axes, input.action, to, from);
    const affected = await countAffected(current.table, input.module, input.targetId, input.action, from);
    return {
      action: input.action,
      from,
      to,
      affected,
      needsConfirm: affected > 0,
      message: affected > 0
        ? `שינוי השם יעדכן ${affected} מוצרים קיימים. הכמויות והיסטוריית התנועות יישארו מקושרים לאותם מוצרים.`
        : "שינוי השם יישמר בטבלה.",
    };
  }
  await assertNoDuplicate(current.axes, input.action, to);
  return {
    action: input.action,
    from: null,
    to,
    affected: 0,
    needsConfirm: false,
    message: input.action === "add-column" ? "העמודה תתווסף לקטלוג ולטבלה." : "השורה תתווסף לקטלוג ולטבלה.",
  };
}

export async function applyFillStructure(input: {
  user: User;
  owner: InventoryOwner | null;
  module: InventoryModuleType;
  tableId: string;
  targetId: string | null;
  action: StructureAction;
  name: string;
  from?: string | null;
  confirm?: boolean;
}) {
  const preview = await previewFillStructure(input);
  if (preview.needsConfirm && !input.confirm) throw new AppError("VALIDATION_ERROR", preview.message, 400);
  const current = await currentAxes(input.module, input.tableId, input.targetId);

  if (input.action === "add-row") {
    if (current.table) await addCatalogRow(current.table, input.targetId, preview.to);
    else await addGenericRow(input.module, preview.to, input.user.id);
  } else if (input.action === "add-column") {
    if (!current.table) throw new AppError("VALIDATION_ERROR", "בטבלת רשימה אפשר להוסיף שורות בלבד", 400);
    await addCatalogColumn(current.table, input.targetId, preview.to);
  } else {
    await renameCatalog(current.table, input.module, input.targetId, input.action, preview.from!, preview.to);
  }

  if (current.table) {
    const rows = input.action === "add-row" ? [...current.axes.rows, preview.to]
      : input.action === "rename-row" ? replaceName(current.axes.rows, preview.from!, preview.to)
      : current.axes.rows;
    const columns = input.action === "add-column" ? [...current.axes.columns, preview.to]
      : input.action === "rename-column" ? replaceName(current.axes.columns, preview.from!, preview.to)
      : current.axes.columns;
    await saveLayout(current.table, input.targetId, rows, current.table.kind === "list" ? ["כמות"] : columns, input.user.id);
  }

  await writeAuditLog({
    userId: input.user.id,
    action: "INVENTORY_TABLE_STRUCTURE",
    entityType: "InventoryFillLayout",
    entityId: `${input.module}:${input.tableId}:${input.targetId ?? ""}`,
    details: { action: input.action, from: preview.from, to: preview.to, affected: preview.affected },
  });

  return preview;
}
