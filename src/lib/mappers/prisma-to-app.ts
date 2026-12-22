import bcrypt from "bcryptjs";
import type {
  AttendanceRecord as PrismaAttendance,
  Courier as PrismaCourier,
  Doctor as PrismaDoctor,
  InventoryCategory as PrismaInventoryCategory,
  InventoryItem as PrismaInventoryItem,
  InventoryMovement as PrismaInventoryMovement,
  Order as PrismaOrder,
  OrderFile as PrismaOrderFile,
  OrderProductionSelection as PrismaOrderProductionSelection,
  OrderStatusHistory as PrismaOrderStatusHistory,
  Payment as PrismaPayment,
  Patient as PrismaPatient,
  Shipment as PrismaShipment,
  User as PrismaUser,
} from "@prisma/client";
import { normalizeSplintTypeIds, primarySplintTypeId } from "@/lib/orders/splint-types";
import { parseOtherWorkKind, parsePriceLines, parsePricingMode } from "@/lib/orders/doctor-pricing";
import type {
  AttendanceRecord,
  Courier,
  Doctor,
  InventoryCategory,
  InventoryItem,
  InventoryMovement,
  LabSettings,
  Order,
  OrderFile,
  OrderProductionSelection,
  OrderStatus,
  OrderStatusHistory,
  OrderWithRelations,
  Payment,
  ProductionPickCategory,
  Patient,
  Shipment,
  StageCompletion,
  User,
} from "@/lib/types";
import { getSignedUrl, STORAGE_BUCKETS } from "@/lib/supabase/storage";
import { parseBridgeGroups } from "@/lib/orders/bridge-groups";

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function mapUser(user: PrismaUser): User {
  const roles = user.roles?.length ? user.roles : [user.role];
  return {
    id: user.id,
    username: user.username,
    password: "",
    email: user.email,
    name: user.name,
    phone: user.phone,
    role: user.role,
    roles,
    authUserId: user.authUserId,
    nfcTagId: user.nfcTagId,
    address: user.address,
    salary: user.salary,
    salaryType: user.salaryType,
    hourlyRate: user.hourlyRate,
    color: user.color,
    financeAccess: user.financeAccess,
    isActive: user.isActive,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export function mapDoctor(doctor: PrismaDoctor): Doctor {
  return { ...doctor };
}

export function mapPatient(patient: PrismaPatient): Patient {
  return { ...patient };
}

export function mapCourier(courier: PrismaCourier): Courier {
  return { ...courier };
}

export function mapPayment(payment: PrismaPayment): Payment {
  return { ...payment };
}

export async function mapShipment(shipment: PrismaShipment): Promise<Shipment> {
  const recipientSignatureUrl = shipment.recipientSignaturePath
    ? await getSignedUrl(STORAGE_BUCKETS.ORDER_FILES, shipment.recipientSignaturePath)
    : null;
  const arrivalPhotoUrl = shipment.arrivalPhotoPath
    ? await getSignedUrl(STORAGE_BUCKETS.ORDER_FILES, shipment.arrivalPhotoPath)
    : null;
  const deliveryPhotoUrl = shipment.deliveryPhotoPath
    ? await getSignedUrl(STORAGE_BUCKETS.ORDER_FILES, shipment.deliveryPhotoPath)
    : null;

  return {
    ...shipment,
    recipientSignatureUrl,
    arrivalPhotoUrl,
    deliveryPhotoUrl,
  };
}

export function mapStatusHistory(history: PrismaOrderStatusHistory): OrderStatusHistory {
  return { ...history };
}

export function mapAttendance(record: PrismaAttendance): AttendanceRecord {
  return { ...record };
}

export function mapInventoryCategory(category: PrismaInventoryCategory): InventoryCategory {
  return { ...category };
}

export function mapInventoryMovement(movement: PrismaInventoryMovement): InventoryMovement {
  return { ...movement };
}

export function parseCompletedStages(value: unknown): Order["completedStages"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Order["completedStages"] = {};
  for (const [key, stage] of Object.entries(value as Record<string, unknown>)) {
    if (!stage || typeof stage !== "object") continue;
    const s = stage as Record<string, unknown>;
    if (typeof s.completedBy !== "string") continue;
    const completedAt =
      s.completedAt instanceof Date
        ? s.completedAt
        : typeof s.completedAt === "string"
          ? new Date(s.completedAt)
          : null;
    if (!completedAt || Number.isNaN(completedAt.getTime())) continue;
    result[key as OrderStatus] = {
      completedBy: s.completedBy,
      completedAt,
      ...(s.adminOverride === true ? { adminOverride: true } : {}),
    };
  }
  return result;
}

export function serializeCompletedStages(
  stages: Order["completedStages"],
): Record<string, { completedBy: string; completedAt: string; adminOverride?: boolean }> {
  const result: Record<
    string,
    { completedBy: string; completedAt: string; adminOverride?: boolean }
  > = {};
  for (const [key, value] of Object.entries(stages)) {
    if (value) {
      result[key] = {
        completedBy: value.completedBy,
        completedAt: value.completedAt.toISOString(),
        ...(value.adminOverride ? { adminOverride: true } : {}),
      };
    }
  }
  return result;
}

export function mapOrder(order: PrismaOrder): Order {
  const selectedTeeth = order.selectedTeeth ?? [];
  const stored = parseBridgeGroups(order.bridgeGroups);
  const splintTypeIds = normalizeSplintTypeIds(order.splintTypeIds, order.splintTypeId);
  return {
    ...order,
    selectedTeeth,
    bridgeGroups: stored,
    splintTypeIds,
    splintTypeId: primarySplintTypeId(splintTypeIds),
    priceLines: parsePriceLines(
      "priceLines" in order ? (order as { priceLines?: unknown }).priceLines : [],
    ),
    ledgerChargeId:
      "ledgerChargeId" in order
        ? ((order as { ledgerChargeId?: string | null }).ledgerChargeId ?? null)
        : null,
    priceUnit:
      "priceUnit" in order ? ((order as { priceUnit?: number | null }).priceUnit ?? null) : null,
    priceQuantity:
      "priceQuantity" in order
        ? ((order as { priceQuantity?: number | null }).priceQuantity ?? null)
        : null,
    calculatedPrice:
      "calculatedPrice" in order
        ? ((order as { calculatedPrice?: number | null }).calculatedPrice ?? null)
        : null,
    priceManuallyEdited:
      "priceManuallyEdited" in order
        ? Boolean((order as { priceManuallyEdited?: boolean }).priceManuallyEdited)
        : false,
    pricingMode: parsePricingMode(
      "pricingMode" in order ? (order as { pricingMode?: unknown }).pricingMode : "REGULAR",
    ),
    allInXType:
      "allInXType" in order
        ? ((order as { allInXType?: string | null }).allInXType ?? null)
        : null,
    pricePerJaw:
      "pricePerJaw" in order
        ? ((order as { pricePerJaw?: number | null }).pricePerJaw ?? null)
        : null,
    jawCount:
      "jawCount" in order ? ((order as { jawCount?: number | null }).jawCount ?? null) : null,
    otherWorkKind: parseOtherWorkKind(
      "otherWorkKind" in order ? (order as { otherWorkKind?: unknown }).otherWorkKind : null,
    ),
    otherWorkNotes:
      "otherWorkNotes" in order
        ? ((order as { otherWorkNotes?: string | null }).otherWorkNotes ?? null)
        : null,
    doctorParts: mapOrderDoctorParts(order),
    completedStages: parseCompletedStages(order.completedStages),
  };
}

function mapOrderDoctorParts(order: PrismaOrder): import("@/lib/types").OrderDoctorPart[] {
  const rows = (order as PrismaOrder & {
    orderParts?: Array<{
      partId: string;
      quantity: number;
      appliedQty: number;
      part?: { name: string; code: string; unit: string; quantity: number };
    }>;
  }).orderParts;
  if (!rows) return [];
  return rows.map((row) => ({
    partId: row.partId,
    name: row.part?.name ?? "",
    code: row.part?.code ?? "",
    unit: row.part?.unit ?? "",
    quantity: row.quantity,
    appliedQty: row.appliedQty,
    stockQuantity: row.part?.quantity ?? 0,
  }));
}

export async function mapOrderFile(
  file: PrismaOrderFile,
  uploaderName?: string | null,
): Promise<OrderFile> {
  const dataUrl = file.storagePath
    ? await getSignedUrl(STORAGE_BUCKETS.ORDER_FILES, file.storagePath)
    : null;

  const thumbnailUrl = file.thumbnailPath
    ? await getSignedUrl(STORAGE_BUCKETS.ORDER_FILES, file.thumbnailPath)
    : null;

  const modelMeta =
    file.modelMeta && typeof file.modelMeta === "object" && !Array.isArray(file.modelMeta)
      ? (file.modelMeta as unknown as NonNullable<OrderFile["modelMeta"]>)
      : null;

  return {
    id: file.id,
    orderId: file.orderId,
    fileName: file.fileName,
    fileType: file.fileType,
    fileSize: file.fileSize,
    uploadedBy: file.uploadedBy,
    uploadedAt: file.uploadedAt,
    notes: file.notes,
    mimeType: file.mimeType,
    storagePath: file.storagePath,
    dataUrl,
    category: file.category,
    slotKey: file.slotKey,
    versionKey: file.versionKey,
    version: file.version,
    isCurrent: file.isCurrent,
    replacesId: file.replacesId,
    uploadedByName: uploaderName ?? null,
    modelMeta,
    thumbnailPath: file.thumbnailPath,
    thumbnailUrl,
    parsedAt: file.parsedAt,
  };
}

export async function mapInventoryItem(item: PrismaInventoryItem): Promise<InventoryItem> {
  const path = item.storagePath ?? item.imageUrl;
  const imageUrl =
    path && !path.startsWith("http")
      ? (await getSignedUrl(STORAGE_BUCKETS.INVENTORY_IMAGES, path)) ?? path
      : item.imageUrl;

  return {
    ...item,
    imageUrl,
  };
}

type OrderWithIncludes = PrismaOrder & {
  doctor: PrismaDoctor | null;
  patient: PrismaPatient;
  assignedDesigner: PrismaUser | null;
  processingEmployee: PrismaUser | null;
  finishEmployee: PrismaUser | null;
  files: PrismaOrderFile[];
  statusHistory: PrismaOrderStatusHistory[];
  shipment: PrismaShipment | null;
  productionSelections?: PrismaOrderProductionSelection[];
  splintType: {
    id: string;
    code: string;
    name: string;
    isActive: boolean;
    sortOrder: number;
    isSystem: boolean;
    createdAt: Date;
    updatedAt: Date;
  } | null;
  orderParts?: Array<{
    partId: string;
    quantity: number;
    appliedQty: number;
    part?: { name: string; code: string; unit: string; quantity: number };
  }>;
};

export function mapSplintType(row: {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  sortOrder: number;
  isSystem: boolean;
  createdAt: Date;
  updatedAt: Date;
}): import("@/lib/types").SplintType {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    isActive: row.isActive,
    sortOrder: row.sortOrder,
    isSystem: row.isSystem,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapOrderCatalogOption(row: {
  id: string;
  category: import("@/lib/types").OrderCatalogCategory;
  code: string;
  label: string;
  color: string | null;
  group: string | null;
  sortOrder: number;
  isActive: boolean;
  isSystem: boolean;
  imagePath?: string | null;
  description?: string | null;
  createdAt: Date;
  updatedAt: Date;
}): import("@/lib/types").OrderCatalogOption {
  return {
    id: row.id,
    category: row.category,
    code: row.code,
    label: row.label,
    color: row.color,
    group: row.group,
    sortOrder: row.sortOrder,
    isActive: row.isActive,
    isSystem: row.isSystem,
    imagePath: row.imagePath ?? null,
    imageUrl: null,
    description: row.description ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function mapOrderWithRelations(order: OrderWithIncludes): Promise<OrderWithRelations> {
  const files = await Promise.all(order.files.map((file) => mapOrderFile(file)));
  return {
    ...mapOrder(order),
    doctor: order.doctor ? mapDoctor(order.doctor) : null,
    patient: mapPatient(order.patient),
    assignedDesigner: order.assignedDesigner ? mapUser(order.assignedDesigner) : null,
    processingEmployee: order.processingEmployee ? mapUser(order.processingEmployee) : null,
    finishEmployee: order.finishEmployee ? mapUser(order.finishEmployee) : null,
    files,
    statusHistory: order.statusHistory.map(mapStatusHistory),
    shipment: order.shipment ? await mapShipment(order.shipment) : null,
    splintType: order.splintType ? mapSplintType(order.splintType) : null,
    productionSelections: (order.productionSelections ?? []).map(mapProductionSelection),
  };
}

export function mapProductionSelection(row: {
  id: string;
  orderId: string;
  stage: string;
  kind: string;
  optionId: string | null;
  label: string;
  imagePath: string | null;
  recordedById: string;
  recordedAt: Date;
  updatedAt: Date;
}): OrderProductionSelection {
  return {
    id: row.id,
    orderId: row.orderId,
    stage: row.stage,
    kind: row.kind as ProductionPickCategory,
    optionId: row.optionId,
    label: row.label,
    imagePath: row.imagePath,
    imageUrl: null,
    recordedById: row.recordedById,
    recordedAt: row.recordedAt,
    updatedAt: row.updatedAt,
  };
}

/** Sign each distinct catalog image once (options + order selections share paths). */
export async function signCatalogImages<T extends { imagePath?: string | null; imageUrl?: string | null }>(
  items: T[],
): Promise<void> {
  const paths = [...new Set(items.map((i) => i.imagePath).filter((p): p is string => Boolean(p)))];
  if (paths.length === 0) return;
  const urls = new Map<string, string | null>();
  await Promise.all(
    paths.map(async (p) => {
      urls.set(p, await getSignedUrl(STORAGE_BUCKETS.INVENTORY_IMAGES, p).catch(() => null));
    }),
  );
  for (const item of items) {
    if (item.imagePath) item.imageUrl = urls.get(item.imagePath) ?? null;
  }
}

export function mapLabSettings(entries: { key: string; value: string }[]): LabSettings {
  const map = Object.fromEntries(entries.map((e) => [e.key, e.value]));
  const num = (v?: string) => {
    if (v == null || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return {
    labLatitude: num(map.labLatitude),
    labLongitude: num(map.labLongitude),
    geofenceRadiusMeters: num(map.geofenceRadiusMeters),
    gateToken: map.gateToken?.trim() || null,
  };
}

export function labSettingsToEntries(settings: LabSettings): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = [];
  if (settings.labLatitude != null) out.push({ key: "labLatitude", value: String(settings.labLatitude) });
  if (settings.labLongitude != null) out.push({ key: "labLongitude", value: String(settings.labLongitude) });
  if (settings.geofenceRadiusMeters != null) {
    out.push({ key: "geofenceRadiusMeters", value: String(settings.geofenceRadiusMeters) });
  }
  if (settings.gateToken != null) out.push({ key: "gateToken", value: settings.gateToken });
  return out;
}

export const ORDER_INCLUDE = {
  doctor: true,
  patient: true,
  assignedDesigner: true,
  processingEmployee: true,
  finishEmployee: true,
  files: { orderBy: { uploadedAt: "desc" as const } },
  statusHistory: { orderBy: { createdAt: "desc" as const } },
  shipment: true,
  splintType: true,
  productionSelections: { orderBy: { recordedAt: "asc" as const } },
  orderParts: {
    include: { part: { select: { name: true, code: true, unit: true, quantity: true } } },
  },
} as const;
