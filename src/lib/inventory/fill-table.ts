import { Prisma, type InventoryModuleType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors/app-error";
import { writeAuditLog } from "@/lib/audit-log";
import { isSystemAdminUser } from "@/lib/user-roles";
import type { User } from "@/lib/types";
import { listCountableItems } from "@/lib/inventory/inventory-count-items";
import { loadOwnerQuantities, type InventoryOwner } from "@/lib/inventory/owner-stock";
import {
  GENERIC_TABLE_ID,
  cellKey,
  findFillTable,
  parseFillQuantity,
  tablesForModule,
  type FillTableTemplate,
} from "@/lib/inventory/fill-table-templates";
import { resolveFillAxes } from "@/lib/inventory/fill-table-structure";

const NULLABLE = new Set<InventoryModuleType>(["ZIRCONIA", "TITANIUM", "DRILLS"]);
const REASON = "מילוי מלאי בטבלה";

export type FillCell = {
  key: string;
  row: string;
  column: string;
  itemId: string | null;
  current: number | null;
};

export type FillGrid = {
  tableId: string;
  title: string;
  kind: "grid" | "list";
  corner: string;
  columns: string[];
  rows: string[];
  targetId: string | null;
  targets: Array<{ id: string; label: string }>;
  cells: FillCell[];
};

function norm(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function emptyOf(module: InventoryModuleType) {
  return NULLABLE.has(module) ? null : 0;
}

function sameName(left: string, right: string) {
  return norm(left) === norm(right);
}

async function zirconiaTargets() {
  const models = await prisma.zirconiaModel.findMany({
    orderBy: { sortOrder: "asc" },
    include: {
      variants: { where: { archivedAt: null }, orderBy: { sortOrder: "asc" } },
      colors: { where: { archivedAt: null, variantId: null }, select: { id: true }, take: 1 },
    },
  });
  const targets: Array<{ id: string; label: string }> = [];
  for (const model of models) {
    // "Without sub-model" is offered only when colors actually sit directly on the model.
    if (model.variants.length === 0 || model.colors.length > 0) {
      targets.push({ id: `${model.id}:`, label: model.variants.length === 0 ? model.name : `${model.name} · ללא תת-דגם` });
    }
    for (const variant of model.variants) targets.push({ id: `${model.id}:${variant.id}`, label: `${model.name} · ${variant.name}` });
  }
  return targets;
}

function parseTarget(targetId: string | null) {
  if (!targetId) return null;
  const [modelId, variantId = ""] = targetId.split(":");
  if (!modelId) return null;
  return { modelId, variantId: variantId || null };
}

type CatalogLeaf = { itemId: string; lab: number | null };

function leafKey(row: string, column: string) {
  return `${norm(row)}\u0000${norm(column)}`;
}

function remember(index: Map<string, CatalogLeaf>, row: string, column: string, leaf: CatalogLeaf) {
  const key = leafKey(row, column);
  if (!index.has(key)) index.set(key, leaf);
}

function gradeModelName(grade: string, names: string[]) {
  const aliases = [grade, `G${grade}`, `GRADE ${grade}`, `G ${grade}`];
  const hits = names.filter((name) => aliases.some((alias) => sameName(name, alias)));
  if (hits.length > 1) throw new AppError("CONFLICT", `דרגה ${grade} מתאימה ליותר מדגם טיטניום אחד`, 409);
  return hits[0] ?? null;
}

/** One catalog read per table, instead of a database lookup for every cell. */
async function loadTemplateIndex(table: FillTableTemplate, targetId: string | null): Promise<Map<string, CatalogLeaf>> {
  const index = new Map<string, CatalogLeaf>();

  if (table.id === "SURCAM" || table.id === "MIS") {
    const brands = await prisma.implantBrand.findMany({
      where: { archivedAt: null },
      include: { models: { where: { archivedAt: null }, include: { types: { where: { archivedAt: null }, include: { heights: { where: { archivedAt: null } } } } } } },
    });
    const brand = brands.find((item) => sameName(item.name, table.id))
      ?? brands.find((item) => item.models.some((model) => sameName(model.name, table.id)));
    const model = brand?.models.find((item) => sameName(item.name, table.id));
    for (const type of model?.types ?? []) {
      for (const height of type.heights) remember(index, type.name, height.label, { itemId: height.id, lab: height.quantity });
    }
    return index;
  }

  if (table.id === "ZIR") {
    const target = parseTarget(targetId);
    if (!target) return index;
    const heights = await prisma.zirconiaHeight.findMany({
      where: {
        archivedAt: null,
        modelId: target.modelId,
        color: { archivedAt: null, modelId: target.modelId, variantId: target.variantId },
      },
      select: { id: true, label: true, quantity: true, color: { select: { name: true } } },
    });
    for (const height of heights) {
      if (!height.color) continue;
      remember(index, height.color.name, height.label, { itemId: height.id, lab: height.quantity });
    }
    return index;
  }

  if (table.id === "EMAX" || table.id === "PMMA") {
    const heights = await prisma.bmmaHeight.findMany({
      where: { archivedAt: null, color: { archivedAt: null, model: { archivedAt: null, name: table.id } } },
      select: { id: true, label: true, quantity: true, color: { select: { name: true } } },
    });
    for (const height of heights) remember(index, height.color.name, height.label, { itemId: height.id, lab: height.quantity });
    return index;
  }

  if (table.id === "TI-BLANK" || table.id === "TIT") {
    const models = await prisma.titaniumModel.findMany({
      where: { archivedAt: null },
      include: { radii: { where: { archivedAt: null }, include: { sizes: { where: { archivedAt: null } } } } },
    });
    if (table.id === "TI-BLANK") {
      const model = models.find((item) => ["blank", "ti blank", "ti blnak"].includes(norm(item.name)));
      for (const code of table.rows) {
        const byLabel = model?.radii.flatMap((radius) => radius.sizes.filter((size) => sameName(size.label, code))) ?? [];
        const matches = byLabel.length > 0 ? byLabel : (model?.radii.flatMap((radius) => (sameName(radius.name, code) ? radius.sizes : [])) ?? []);
        if (matches.length > 1) throw new AppError("CONFLICT", `הקוד ${code} מופיע יותר מפעם אחת בטיטניום`, 409);
        if (matches[0]) remember(index, code, "כמות", { itemId: matches[0].id, lab: matches[0].quantity });
      }
      return index;
    }
    for (const grade of table.rows) {
      const modelName = gradeModelName(grade, models.map((item) => item.name));
      const model = models.find((item) => item.name === modelName);
      if (!model) continue;
      for (const sizeLabel of table.columns) {
        const matches = model.radii.flatMap((radius) => radius.sizes.filter((size) => sameName(size.label, sizeLabel)));
        if (matches.length > 1) throw new AppError("CONFLICT", `המידה ${sizeLabel} מופיעה יותר מפעם אחת בדגם ${model.name}`, 409);
        if (matches[0]) remember(index, grade, sizeLabel, { itemId: matches[0].id, lab: matches[0].quantity });
      }
    }
    return index;
  }

  if (table.id === "PARTS") {
    const parts = await prisma.doctorPart.findMany({ where: { archivedAt: null }, select: { id: true, code: true, quantity: true } });
    for (const part of parts) remember(index, part.code, "כמות", { itemId: part.id, lab: part.quantity });
  }

  return index;
}

async function genericGrid(module: InventoryModuleType, owner: InventoryOwner | null): Promise<FillGrid> {
  const stock = owner ? await loadOwnerQuantities(owner.doctorId, module) : undefined;
  const items = await listCountableItems(module, stock);
  const rows = items.map((item) => [item.modelName, item.kindName, item.colorName, item.sizeName, item.name].filter(Boolean).join(" · ") || item.name);
  return {
    tableId: GENERIC_TABLE_ID,
    title: "טבלת הזנה כללית",
    kind: "list",
    corner: "מוצר",
    columns: ["כמות"],
    rows,
    targetId: null,
    targets: [],
    cells: items.map((item, index) => ({
      key: item.id,
      row: rows[index]!,
      column: "כמות",
      itemId: item.id,
      current: item.quantity,
    })),
  };
}

export async function loadFillGrid(input: {
  module: InventoryModuleType;
  tableId: string;
  targetId: string | null;
  owner: InventoryOwner | null;
}): Promise<FillGrid> {
  const templates = tablesForModule(input.module);
  if (input.tableId === GENERIC_TABLE_ID || templates.length === 0) {
    if (input.tableId !== GENERIC_TABLE_ID && templates.length > 0) {
      throw new AppError("VALIDATION_ERROR", "סוג טבלה לא תקין", 400);
    }
    return genericGrid(input.module, input.owner);
  }
  const table = findFillTable(input.module, input.tableId);
  if (!table) throw new AppError("VALIDATION_ERROR", "סוג טבלה לא תקין", 400);

  const targets = table.pick === "zirconia-model" ? await zirconiaTargets() : [];
  let targetId = input.targetId;
  if (table.pick === "zirconia-model") {
    if (!targetId && targets.length === 1) targetId = targets[0]!.id;
    if (targetId && !targets.some((item) => item.id === targetId)) throw new AppError("NOT_FOUND", "דגם הזירקוניה לא נמצא", 404);
  } else {
    targetId = null;
  }

  const cells: FillCell[] = [];
  const ready = !(table.pick && !targetId);
  const axes = ready ? await resolveFillAxes(table, targetId) : { rows: table.rows, columns: table.kind === "list" ? ["כמות"] : table.columns, kind: table.kind };
  const columns = axes.columns;
  const [index, stock] = ready
    ? await Promise.all([
      loadTemplateIndex(table, targetId),
      input.owner ? loadOwnerQuantities(input.owner.doctorId, input.module) : Promise.resolve(null),
    ])
    : [new Map<string, CatalogLeaf>(), null];
  for (const row of axes.rows) {
    for (const column of columns) {
      const leaf = ready ? index.get(leafKey(row, table.kind === "list" ? row : column)) : undefined;
      const current = !leaf ? null : stock ? (stock.get(leaf.itemId)?.quantity ?? emptyOf(input.module)) : leaf.lab;
      cells.push({ key: cellKey(row, column), row, column, itemId: leaf?.itemId ?? null, current });
    }
  }
  return {
    tableId: table.id,
    title: table.title,
    kind: table.kind,
    corner: table.corner,
    columns,
    rows: axes.rows,
    targetId,
    targets,
    cells,
  };
}

export type FillChange = {
  key: string;
  row: string;
  column: string;
  itemId: string | null;
  before: number | null;
  after: number;
  createsProduct: boolean;
};

function changesFrom(grid: FillGrid, entries: Array<{ key: string; raw: string }>): FillChange[] {
  const byKey = new Map(grid.cells.map((cell) => [cell.key, cell]));
  const seen = new Set<string>();
  const changes: FillChange[] = [];
  for (const entry of entries) {
    if (seen.has(entry.key)) throw new AppError("VALIDATION_ERROR", "תא כפול בטבלה", 400);
    seen.add(entry.key);
    const cell = byKey.get(entry.key);
    if (!cell) throw new AppError("VALIDATION_ERROR", "תא שאינו שייך לטבלה", 400);
    const parsed = parseFillQuantity(entry.raw ?? "");
    if (!parsed.ok) throw new AppError("VALIDATION_ERROR", `${cell.row} · ${cell.column}: ${parsed.message}`, 400);
    if (parsed.quantity === null) continue;
    const before = cell.itemId ? cell.current : null;
    if (cell.itemId && before === parsed.quantity) continue;
    changes.push({
      key: cell.key,
      row: cell.row,
      column: cell.column,
      itemId: cell.itemId,
      before,
      after: parsed.quantity,
      createsProduct: !cell.itemId,
    });
  }
  return changes;
}

export async function previewFillTable(input: {
  user: User;
  module: InventoryModuleType;
  tableId: string;
  targetId: string | null;
  owner: InventoryOwner | null;
  entries: Array<{ key: string; raw: string }>;
}) {
  assertCanSave(input.user, input.owner);
  const grid = await loadFillGrid(input);
  if (grid.targets.length > 0 && !grid.targetId) throw new AppError("VALIDATION_ERROR", "יש לבחור דגם", 400);
  return { grid, changes: changesFrom(grid, input.entries) };
}

function assertCanSave(user: User, owner: InventoryOwner | null) {
  if (!isSystemAdminUser(user)) throw new AppError("FORBIDDEN", "אין הרשאה למלא מלאי", 403);
  if (owner && (!owner.canEdit || owner.scope !== "staff")) {
    throw new AppError("FORBIDDEN", "צפייה בלבד. עדכון מלאי הרופא זמין למנהל המעבדה.", 403);
  }
}

type Tx = Prisma.TransactionClient;

async function ensureLeaf(tx: Tx, table: FillTableTemplate, change: FillChange, targetId: string | null, userId: string): Promise<string> {
  if (change.itemId) return change.itemId;
  if (table.id === "SURCAM" || table.id === "MIS") return ensureImplant(tx, table.id, change.row, change.column);
  if (table.id === "ZIR") return ensureZirconia(tx, change.row, change.column, targetId);
  if (table.id === "EMAX" || table.id === "PMMA") return ensureBmma(tx, table.id, change.row, change.column);
  if (table.id === "TI-BLANK") return ensureTitaniumBlank(tx, change.row);
  if (table.id === "TIT") return ensureTitaniumGrade(tx, change.row, change.column);
  if (table.id === "PARTS") return ensurePart(tx, change.row, userId);
  throw new AppError("VALIDATION_ERROR", "אי אפשר ליצור מוצר בטבלה זו", 400);
}

async function ensureImplant(tx: Tx, tableId: "SURCAM" | "MIS", row: string, column: string) {
  let brand = await tx.implantBrand.findFirst({ where: { archivedAt: null, name: { equals: tableId, mode: "insensitive" } } });
  if (!brand) {
    const modelHit = await tx.implantModel.findFirst({
      where: { archivedAt: null, name: { equals: tableId, mode: "insensitive" }, brand: { archivedAt: null } },
      include: { brand: true },
    });
    brand = modelHit?.brand ?? null;
  }
  if (!brand) {
    const last = await tx.implantBrand.aggregate({ _max: { sortOrder: true } });
    brand = await tx.implantBrand.create({ data: { name: tableId, sortOrder: (last._max.sortOrder ?? -1) + 1 } });
  }
  let model = await tx.implantModel.findFirst({ where: { brandId: brand.id, archivedAt: null, name: { equals: tableId, mode: "insensitive" } } });
  if (!model) {
    const last = await tx.implantModel.aggregate({ where: { brandId: brand.id }, _max: { sortOrder: true } });
    model = await tx.implantModel.create({ data: { brandId: brand.id, name: tableId, sortOrder: (last._max.sortOrder ?? -1) + 1 } });
  }
  let type = await tx.implantType.findFirst({ where: { modelId: model.id, archivedAt: null, name: row } });
  if (!type) {
    const last = await tx.implantType.aggregate({ where: { modelId: model.id }, _max: { sortOrder: true } });
    type = await tx.implantType.create({ data: { modelId: model.id, name: row, sortOrder: (last._max.sortOrder ?? -1) + 1 } });
  }
  const existing = await tx.implantHeight.findFirst({ where: { typeId: type.id, archivedAt: null, label: column } });
  if (existing) return existing.id;
  const last = await tx.implantHeight.aggregate({ where: { typeId: type.id }, _max: { sortOrder: true } });
  const height = await tx.implantHeight.create({ data: { typeId: type.id, label: column, quantity: 0, sortOrder: (last._max.sortOrder ?? -1) + 1 } });
  return height.id;
}

async function ensureZirconia(tx: Tx, colorName: string, heightLabel: string, targetId: string | null) {
  const target = parseTarget(targetId);
  if (!target) throw new AppError("VALIDATION_ERROR", "יש לבחור דגם זירקוניה", 400);
  const model = await tx.zirconiaModel.findUnique({ where: { id: target.modelId } });
  if (!model) throw new AppError("NOT_FOUND", "דגם הזירקוניה לא נמצא", 404);
  if (target.variantId) {
    const variant = await tx.zirconiaVariant.findFirst({ where: { id: target.variantId, modelId: model.id, archivedAt: null } });
    if (!variant) throw new AppError("NOT_FOUND", "תת-הדגם לא נמצא", 404);
  }
  let color = await tx.zirconiaColor.findFirst({ where: { modelId: model.id, variantId: target.variantId, archivedAt: null, name: { equals: colorName, mode: "insensitive" } } });
  if (!color) {
    const last = await tx.zirconiaColor.aggregate({ where: { modelId: model.id, variantId: target.variantId }, _max: { sortOrder: true } });
    color = await tx.zirconiaColor.create({ data: { modelId: model.id, variantId: target.variantId, name: colorName, sortOrder: (last._max.sortOrder ?? -1) + 1 } });
  }
  const existing = await tx.zirconiaHeight.findFirst({ where: { colorId: color.id, archivedAt: null, label: heightLabel } });
  if (existing) return existing.id;
  const last = await tx.zirconiaHeight.aggregate({ where: { colorId: color.id }, _max: { sortOrder: true } });
  const height = await tx.zirconiaHeight.create({ data: { modelId: model.id, colorId: color.id, label: heightLabel, quantity: null, sortOrder: (last._max.sortOrder ?? -1) + 1 } });
  return height.id;
}

async function ensureBmma(tx: Tx, modelName: string, colorName: string, heightLabel: string) {
  const category = await tx.bmmaCategory.findFirst({ orderBy: { createdAt: "asc" } });
  if (!category) throw new AppError("NOT_FOUND", "קטגוריית BMMA לא נמצאה", 404);
  let model = await tx.bmmaModel.findFirst({ where: { categoryId: category.id, archivedAt: null, name: { equals: modelName, mode: "insensitive" } } });
  if (!model) {
    const last = await tx.bmmaModel.aggregate({ where: { categoryId: category.id }, _max: { sortOrder: true } });
    model = await tx.bmmaModel.create({ data: { categoryId: category.id, name: modelName, sortOrder: (last._max.sortOrder ?? -1) + 1 } });
  }
  let color = await tx.bmmaColor.findFirst({ where: { categoryId: category.id, modelId: model.id, archivedAt: null, name: colorName } });
  if (!color) {
    const last = await tx.bmmaColor.aggregate({ where: { modelId: model.id }, _max: { sortOrder: true } });
    color = await tx.bmmaColor.create({ data: { categoryId: category.id, modelId: model.id, name: colorName, sortOrder: (last._max.sortOrder ?? -1) + 1 } });
  }
  const existing = await tx.bmmaHeight.findFirst({ where: { colorId: color.id, archivedAt: null, label: heightLabel } });
  if (existing) return existing.id;
  const last = await tx.bmmaHeight.aggregate({ where: { colorId: color.id }, _max: { sortOrder: true } });
  const height = await tx.bmmaHeight.create({ data: { colorId: color.id, label: heightLabel, quantity: 0, sortOrder: (last._max.sortOrder ?? -1) + 1 } });
  return height.id;
}

async function titaniumCategory(tx: Tx) {
  const category = await tx.titaniumCategory.findFirst({ where: { archivedAt: null }, orderBy: { createdAt: "asc" } });
  if (!category) throw new AppError("NOT_FOUND", "קטגוריית הטיטניום לא נמצאה", 404);
  return category;
}

async function ensureTitaniumBlank(tx: Tx, code: string) {
  const category = await titaniumCategory(tx);
  let model = await tx.titaniumModel.findFirst({
    where: { categoryId: category.id, archivedAt: null, OR: [{ name: { equals: "BLANK", mode: "insensitive" } }, { name: { equals: "TI BLANK", mode: "insensitive" } }] },
  });
  if (!model) {
    const last = await tx.titaniumModel.aggregate({ where: { categoryId: category.id }, _max: { sortOrder: true } });
    model = await tx.titaniumModel.create({ data: { categoryId: category.id, name: "BLANK", sortOrder: (last._max.sortOrder ?? -1) + 1 } });
  }
  let radius = await tx.titaniumRadius.findFirst({ where: { modelId: model.id, archivedAt: null, name: code } });
  if (!radius) {
    const last = await tx.titaniumRadius.aggregate({ where: { modelId: model.id }, _max: { sortOrder: true } });
    radius = await tx.titaniumRadius.create({ data: { modelId: model.id, name: code, sortOrder: (last._max.sortOrder ?? -1) + 1 } });
  }
  const existing = await tx.titaniumSize.findFirst({ where: { radiusId: radius.id, archivedAt: null, label: code } });
  if (existing) return existing.id;
  const size = await tx.titaniumSize.create({ data: { radiusId: radius.id, label: code, sortOrder: 0 } });
  return size.id;
}

async function ensureTitaniumGrade(tx: Tx, grade: string, sizeLabel: string) {
  const category = await titaniumCategory(tx);
  const models = await tx.titaniumModel.findMany({ where: { categoryId: category.id, archivedAt: null } });
  const matched = gradeModelName(grade, models.map((item) => item.name));
  let model = models.find((item) => item.name === matched) ?? null;
  if (!model) {
    const last = await tx.titaniumModel.aggregate({ where: { categoryId: category.id }, _max: { sortOrder: true } });
    model = await tx.titaniumModel.create({ data: { categoryId: category.id, name: `G${grade}`, sortOrder: (last._max.sortOrder ?? -1) + 1 } });
  }
  const radii = await tx.titaniumRadius.findMany({ where: { modelId: model.id, archivedAt: null }, include: { sizes: { where: { archivedAt: null } } } });
  const named = radii.find((radius) => sameName(radius.name, sizeLabel));
  let radius = named ?? (radii.length === 1 ? radii[0]! : null);
  if (!radius) {
    const last = await tx.titaniumRadius.aggregate({ where: { modelId: model.id }, _max: { sortOrder: true } });
    radius = { ...(await tx.titaniumRadius.create({ data: { modelId: model.id, name: "מידה", sortOrder: (last._max.sortOrder ?? -1) + 1 } })), sizes: [] };
  }
  const existing = await tx.titaniumSize.findFirst({ where: { radiusId: radius.id, archivedAt: null, label: sizeLabel } });
  if (existing) return existing.id;
  const last = await tx.titaniumSize.aggregate({ where: { radiusId: radius.id }, _max: { sortOrder: true } });
  const size = await tx.titaniumSize.create({ data: { radiusId: radius.id, label: sizeLabel, sortOrder: (last._max.sortOrder ?? -1) + 1 } });
  return size.id;
}

async function ensurePart(tx: Tx, code: string, userId: string) {
  const existing = await tx.doctorPart.findFirst({ where: { archivedAt: null, code: { equals: code, mode: "insensitive" } } });
  if (existing) return existing.id;
  const archived = await tx.doctorPart.findFirst({ where: { archivedAt: { not: null }, code: { equals: code, mode: "insensitive" } } });
  if (archived) throw new AppError("CONFLICT", `הקוד ${code} נמצא בארכיון. יש לשחזר אותו במלאי המעבדה.`, 409);
  const part = await tx.doctorPart.create({ data: { name: code, code, quantity: 0 } });
  void userId;
  return part.id;
}

async function setLabQuantity(tx: Tx, module: InventoryModuleType, itemId: string, next: number, userId: string) {
  if (next < 0) throw new AppError("VALIDATION_ERROR", "הכמות אינה יכולה להיות שלילית", 400);
  if (module === "ZIRCONIA") {
    const rows = await tx.$queryRaw<Array<{ quantity: number | null }>>`SELECT quantity FROM "ZirconiaHeight" WHERE id = ${itemId} AND "archivedAt" IS NULL FOR UPDATE`;
    if (!rows[0]) throw new AppError("NOT_FOUND", "הפריט לא נמצא", 404);
    const before = rows[0].quantity;
    if (before === next) return;
    const updated = await tx.$executeRaw`UPDATE "ZirconiaHeight" SET quantity = ${next}, "updatedAt" = CURRENT_TIMESTAMP WHERE id = ${itemId} AND quantity IS NOT DISTINCT FROM ${before}`;
    if (Number(updated) !== 1) throw new AppError("CONFLICT", "הכמות עודכנה במקביל. רעננו את הטבלה.", 409);
    await tx.zirconiaStockMovement.create({ data: { heightId: itemId, action: "SET", quantityChange: next - (before ?? 0), quantityBefore: before ?? 0, quantityAfter: next, reason: REASON, performedBy: userId } });
    return;
  }
  if (module === "TITANIUM") {
    const rows = await tx.$queryRaw<Array<{ quantity: number | null }>>`SELECT quantity FROM "TitaniumSize" WHERE id = ${itemId} AND "archivedAt" IS NULL FOR UPDATE`;
    if (!rows[0]) throw new AppError("NOT_FOUND", "הפריט לא נמצא", 404);
    const before = rows[0].quantity;
    if (before === next) return;
    const updated = await tx.$executeRaw`UPDATE "TitaniumSize" SET quantity = ${next}, "updatedAt" = CURRENT_TIMESTAMP WHERE id = ${itemId} AND quantity IS NOT DISTINCT FROM ${before}`;
    if (Number(updated) !== 1) throw new AppError("CONFLICT", "הכמות עודכנה במקביל. רעננו את הטבלה.", 409);
    await tx.titaniumStockMovement.create({ data: { sizeId: itemId, action: "SET", quantityBefore: before ?? 0, quantityChange: next - (before ?? 0), quantityAfter: next, reason: REASON, performedBy: userId } });
    return;
  }
  if (module === "BMMA") {
    const rows = await tx.$queryRaw<Array<{ quantity: number }>>`SELECT quantity FROM "BmmaHeight" WHERE id = ${itemId} AND "archivedAt" IS NULL FOR UPDATE`;
    if (!rows[0]) throw new AppError("NOT_FOUND", "הפריט לא נמצא", 404);
    const before = Number(rows[0].quantity);
    if (before === next) return;
    await tx.bmmaHeight.update({ where: { id: itemId }, data: { quantity: next } });
    await tx.bmmaMovement.create({ data: { heightId: itemId, action: "SET", quantity: next, delta: next - before, balanceAfter: next, reason: REASON, performedBy: userId } });
    return;
  }
  if (module === "IMPLANTS") {
    const rows = await tx.$queryRaw<Array<{ quantity: number }>>`SELECT quantity FROM "ImplantHeight" WHERE id = ${itemId} AND "archivedAt" IS NULL FOR UPDATE`;
    if (!rows[0]) throw new AppError("NOT_FOUND", "הפריט לא נמצא", 404);
    const before = Number(rows[0].quantity);
    if (before === next) return;
    await tx.implantHeight.update({ where: { id: itemId }, data: { quantity: next } });
    await tx.implantStockMovement.create({ data: { heightId: itemId, action: "SET", quantityBefore: before, quantity: next, delta: next - before, balanceAfter: next, reason: REASON, performedBy: userId } });
    return;
  }
  if (module === "DRILLS") {
    const rows = await tx.$queryRaw<Array<{ quantity: number | null }>>`SELECT quantity FROM "DrillBit" WHERE id = ${itemId} AND "archivedAt" IS NULL FOR UPDATE`;
    if (!rows[0]) throw new AppError("NOT_FOUND", "הפריט לא נמצא", 404);
    const before = rows[0].quantity;
    if (before === next) return;
    const updated = await tx.$executeRaw`UPDATE "DrillBit" SET quantity = ${next}, "updatedAt" = CURRENT_TIMESTAMP, "updatedById" = ${userId} WHERE id = ${itemId} AND quantity IS NOT DISTINCT FROM ${before}`;
    if (Number(updated) !== 1) throw new AppError("CONFLICT", "הכמות עודכנה במקביל. רעננו את הטבלה.", 409);
    await tx.drillStockMovement.create({ data: { bitId: itemId, action: "SET", quantityBefore: before ?? 0, quantityChange: next - (before ?? 0), quantityAfter: next, reason: REASON, performedBy: userId } });
    return;
  }
  if (module === "CLINIC_MATERIALS" || module === "OTHER_MATERIALS") {
    const rows = await tx.$queryRaw<Array<{ quantity: number }>>`SELECT quantity FROM "SimpleStockItem" WHERE id = ${itemId} AND "archivedAt" IS NULL FOR UPDATE`;
    if (!rows[0]) throw new AppError("NOT_FOUND", "הפריט לא נמצא", 404);
    const before = Number(rows[0].quantity);
    if (before === next) return;
    await tx.simpleStockItem.update({ where: { id: itemId }, data: { quantity: next } });
    await tx.simpleStockMovement.create({ data: { itemId, action: "SET", quantity: next, delta: next - before, balanceAfter: next, performedBy: userId } });
    return;
  }
  const rows = await tx.$queryRaw<Array<{ quantity: number }>>`SELECT quantity FROM "DoctorPart" WHERE id = ${itemId} AND "archivedAt" IS NULL FOR UPDATE`;
  if (!rows[0]) throw new AppError("NOT_FOUND", "הפריט לא נמצא", 404);
  const before = Number(rows[0].quantity);
  if (before === next) return;
  await tx.doctorPart.update({ where: { id: itemId }, data: { quantity: next } });
  await tx.doctorPartMovement.create({
    data: {
      partId: itemId,
      operationId: `fill:${itemId}:${before}->${next}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
      type: "MANUAL_CORRECTION",
      quantityChange: next - before,
      quantityBefore: before,
      quantityAfter: next,
      userId,
      reason: REASON,
      source: "MANUAL",
    },
  });
}

async function setOwnerQuantity(tx: Tx, owner: InventoryOwner, module: InventoryModuleType, itemId: string, next: number, userId: string) {
  const row = await tx.doctorStockItem.upsert({
    where: { doctorId_module_itemId: { doctorId: owner.doctorId, module, itemId } },
    create: { doctorId: owner.doctorId, module, itemId, quantity: 0, createdById: userId },
    update: {},
    select: { id: true },
  });
  const locked = await tx.$queryRaw<Array<{ quantity: number }>>`SELECT quantity FROM "DoctorStockItem" WHERE id = ${row.id} AND "doctorId" = ${owner.doctorId} FOR UPDATE`;
  if (!locked[0]) throw new AppError("NOT_FOUND", "הפריט לא נמצא במלאי הרופא", 404);
  const before = Number(locked[0].quantity);
  if (before === next) return;
  await tx.doctorStockItem.update({ where: { id: row.id }, data: { quantity: next } });
  await tx.doctorStockMovement.create({
    data: { stockItemId: row.id, doctorId: owner.doctorId, action: "SET", quantityBefore: before, quantityChange: next - before, quantityAfter: next, reason: REASON, performedBy: userId },
  });
}

async function readCurrent(tx: Tx, module: InventoryModuleType, itemId: string, owner: InventoryOwner | null): Promise<number | null> {
  if (owner) {
    const row = await tx.doctorStockItem.findUnique({ where: { doctorId_module_itemId: { doctorId: owner.doctorId, module, itemId } }, select: { quantity: true } });
    return row?.quantity ?? emptyOf(module);
  }
  if (module === "ZIRCONIA") return (await tx.zirconiaHeight.findUnique({ where: { id: itemId }, select: { quantity: true } }))?.quantity ?? null;
  if (module === "TITANIUM") return (await tx.titaniumSize.findUnique({ where: { id: itemId }, select: { quantity: true } }))?.quantity ?? null;
  if (module === "DRILLS") return (await tx.drillBit.findUnique({ where: { id: itemId }, select: { quantity: true } }))?.quantity ?? null;
  if (module === "BMMA") return (await tx.bmmaHeight.findUnique({ where: { id: itemId }, select: { quantity: true } }))?.quantity ?? null;
  if (module === "IMPLANTS") return (await tx.implantHeight.findUnique({ where: { id: itemId }, select: { quantity: true } }))?.quantity ?? null;
  if (module === "DOCTOR_PARTS") return (await tx.doctorPart.findUnique({ where: { id: itemId }, select: { quantity: true } }))?.quantity ?? null;
  return (await tx.simpleStockItem.findUnique({ where: { id: itemId }, select: { quantity: true } }))?.quantity ?? null;
}

export async function saveFillTable(input: {
  user: User;
  module: InventoryModuleType;
  tableId: string;
  targetId: string | null;
  owner: InventoryOwner | null;
  entries: Array<{ key: string; raw: string; itemId: string | null; expected: number | null }>;
}) {
  assertCanSave(input.user, input.owner);
  const grid = await loadFillGrid(input);
  if (grid.targets.length > 0 && !grid.targetId) throw new AppError("VALIDATION_ERROR", "יש לבחור דגם", 400);
  const changes = changesFrom(grid, input.entries);
  if (changes.length === 0) throw new AppError("VALIDATION_ERROR", "אין שינויים לשמירה", 400);

  const snapshot = new Map(input.entries.map((entry) => [entry.key, entry]));
  for (const change of changes) {
    const sent = snapshot.get(change.key);
    if (!sent) throw new AppError("VALIDATION_ERROR", "חסר צילום מצב של הטבלה", 400);
    if ((sent.itemId ?? null) !== (change.itemId ?? null) || (sent.expected ?? null) !== (change.before ?? null)) {
      throw new AppError("CONFLICT", "המלאי השתנה בזמן שהטבלה הייתה פתוחה. רעננו ובדקו שוב.", 409);
    }
  }

  const table = findFillTable(input.module, grid.tableId);
  const saved = await prisma.$transaction(async (tx) => {
    const applied: Array<{ itemId: string; before: number | null; after: number }> = [];
    for (const change of changes) {
      const itemId = table ? await ensureLeaf(tx, table, change, grid.targetId, input.user.id) : change.itemId;
      if (!itemId) throw new AppError("NOT_FOUND", "הפריט לא נמצא", 404);
      const current = await readCurrent(tx, input.module, itemId, input.owner);
      if (change.itemId && (current ?? null) !== (change.before ?? null)) {
        throw new AppError("CONFLICT", "המלאי השתנה בזמן שהטבלה הייתה פתוחה. רעננו ובדקו שוב.", 409);
      }
      // A product that was missing when the table opened must still be empty. If someone created and stocked it meanwhile, refuse the whole save.
      if (!change.itemId) {
        const freshEmpty = input.owner ? emptyOf(input.module) : (NULLABLE.has(input.module) ? null : 0);
        if ((current ?? null) !== (freshEmpty ?? null)) {
          throw new AppError("CONFLICT", "המלאי השתנה בזמן שהטבלה הייתה פתוחה. רעננו ובדקו שוב.", 409);
        }
      }
      if (input.owner) await setOwnerQuantity(tx, input.owner, input.module, itemId, change.after, input.user.id);
      else await setLabQuantity(tx, input.module, itemId, change.after, input.user.id);
      applied.push({ itemId, before: change.before, after: change.after });
    }
    return applied;
  });

  await writeAuditLog({
    userId: input.user.id,
    action: "INVENTORY_TABLE_FILL",
    entityType: input.owner ? "DoctorStockItem" : "Inventory",
    entityId: input.owner?.doctorId ?? input.module,
    details: { module: input.module, tableId: grid.tableId, doctorId: input.owner?.doctorId ?? null, changed: saved.length },
  });
  const gridAfter = await loadFillGrid(input);
  return { changed: saved.length, changes, grid: gridAfter };
}
