import { Prisma, $Enums } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors/app-error";
import { orderNeedsDoctorParts } from "@/lib/inventory/doctor-parts-rules";
import { reapplyOrderDoctorParts, releaseOrderDoctorParts, syncOrderDoctorParts } from "@/lib/inventory/doctor-parts";
import {
  hashPassword,
  labSettingsToEntries,
  mapAttendance,
  mapCourier,
  mapDoctor,
  mapInventoryCategory,
  mapInventoryItem,
  mapInventoryMovement,
  mapLabSettings,
  mapOrder,
  mapOrderFile,
  mapOrderWithRelations,
  mapPayment,
  mapShipment,
  mapSplintType,
  mapOrderCatalogOption,
  mapUser,
  ORDER_INCLUDE,
  serializeCompletedStages,
  signCatalogImages,
  mapProductionSelection,
  verifyPassword,
} from "@/lib/mappers/prisma-to-app";
import type {
  AttendanceMethod,
  CompleteStageInput,
  CreateDoctorInput,
  CreateOrderInput,
  InventoryCategory,
  InventoryItem,
  InventoryMovement,
  LabSettings,
  Order,
  OrderCatalogCategory,
  OrderCatalogOption,
  OrderFile,
  OrderStatus,
  OrderWithRelations,
  Payment,
  PaymentStatus,
  DoctorPrice,
  OrderPriceLine,
  Shipment,
  SplintType,
  UndoStageInput,
  UpdateDoctorInput,
  UpdateOrderInput,
  UpdateOrderStatusInput,
  User,
  UserRole,
} from "@/lib/types";
import { generateDeliveryNote, generateSerialNumber } from "@/lib/utils";
import { DEFAULT_CATALOG_SEED, slugifyCatalogCode } from "@/lib/orders/order-catalog";
import {
  DEFAULT_BILLABLE_SEED,
  DEFAULT_ALL_IN_X_SEED,
  computeOrderPricing,
  mergeOrderPricingSnapshot,
  parseOtherWorkKind,
  parsePricingMode,
  resolveFinalPrice,
  type OtherWorkKind,
  type PricingMode,
} from "@/lib/orders/doctor-pricing";
import {
  canCompleteStage,
  canUndoStage,
  isStageCompletionAdmin,
  canAdminForceCompleteProduction,
  canForceCompleteOrderProduction,
  PRODUCTION_STAGES,
  STAGE_COMPLETION_FORBIDDEN_MESSAGE,
} from "@/lib/workflow-permissions";
import {
  buildInventoryImagePath,
  buildStructuredOrderFilePath,
  deleteFile,
  STORAGE_BUCKETS,
  uploadFile,
} from "@/lib/supabase/storage";
import {
  routingFromUploadSlot,
  type OrderFileCategory,
  type OrderFileSlotKey,
} from "@/lib/orders/order-file-taxonomy";
import { parseSlotFromNotes } from "@/lib/orders/upload-slots";
import { defaultLabSettings } from "@/lib/constants/lab-settings";
import { filterSnapshotForUser, buildOrderWhereForUser, canViewPatientIdNumber } from "@/lib/access-control";
import { canEditOrderFinalPrice, canManageFinanceSettings, isDoctorPortalUser } from "@/lib/permissions";
import { resolveCourierId } from "@/lib/services/courier.service";
import { logForbiddenAttempt } from "@/lib/rbac";
import { hasStageCompletionRole } from "@/lib/workflow-permissions";
import {
  isProductionPickCategory,
  pickCategoryRequiresImage,
  PRODUCTION_PICK_LABEL_MAX,
  stageForPickCategory,
} from "@/lib/workflow/production-picks";
import type { OrderProductionSelection, ProductionPickCategory } from "@/lib/types";
import { randomUUID } from "node:crypto";

const CATALOG_IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
/** Stays below Vercel's ~4.5MB request body limit. */
const CATALOG_IMAGE_MAX_BYTES = 4 * 1024 * 1024;

/** Case-, space- and punctuation-insensitive form used to detect duplicate option names. */
function normalizeCatalogLabel(label: string): string {
  return label.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

export interface OrderSearchResult {
  id: string;
  serialNumber: string;
  status: OrderStatus;
  entryDate: Date;
  patientName: string;
  patientIdNumber: string | null;
  doctorName: string | null;
}
import {
  auditOrderWorkChargeCreated,
  chargeOrderAfterLatePricing,
  auditOrderWorkChargePriceAdjust,
  ensureOrderWorkCharge,
  findOrderWorkCharge,
  reconcileOrderWorkChargePrice,
  shouldBillOrderOnStatusTransition,
} from "@/lib/orders/order-ledger";
import { writeAuditLog } from "@/lib/audit-log";
import { createAuthUser, deleteAuthUser, updateAuthUser } from "@/lib/supabase/auth-admin";
import { normalizeUserRoles, primaryRole, isSystemAdminUser, isDoctorUser, canDeleteOrders } from "@/lib/user-roles";
import { assertUserCanBeDeleted } from "@/lib/people/protected-users";
import { assertPasswordPolicy } from "@/lib/auth/password-policy";
import { normalizePatientIdNumber } from "@/lib/orders/patient-id";
import { uploadAudit } from "@/lib/orders/upload-audit";
import {
  LAB_APPROVED_NOTE,
  PENDING_APPROVAL_NOTE,
  RESUBMIT_NOTE,
  canReviewDoctorOrders,
  isHeldForLabReview,
} from "@/lib/orders/order-approval";
import { normalizeSplintTypeIds, primarySplintTypeId, syncWorkTypesWithSplint } from "@/lib/orders/splint-types";
import type { AuditLogEntry, Warehouse } from "@/lib/types";

function isDoctorOnlyActor(actor: User | null | undefined): actor is User {
  return Boolean(actor && isDoctorUser(actor) && !isSystemAdminUser(actor));
}

function canActorSetOrderPrice(actor: User | null | undefined): boolean {
  return Boolean(actor && canEditOrderFinalPrice(actor));
}

/** Only price editors may send prices — for everyone else the server recomputes from the doctor's price book. */
function withoutClientPricing<T extends CreateOrderInput | UpdateOrderInput>(input: T): T {
  return {
    ...input,
    totalPrice: undefined,
    calculatedPrice: undefined,
    priceLines: undefined,
    priceUnit: undefined,
    priceQuantity: undefined,
    priceManuallyEdited: undefined,
    pricePerJaw: undefined,
    jawCount: undefined,
  } as T;
}

function sameMembers(a: readonly (string | number)[], b: readonly (string | number)[]): boolean {
  if (a.length !== b.length) return false;
  const sa = a.map(String).sort();
  const sb = b.map(String).sort();
  return sa.every((v, i) => v === sb[i]);
}

/**
 * Order edit by a user without price permission: client prices are ignored. The saved price is kept,
 * or recomputed from the doctor's price book when the billable composition changed.
 */
async function serverPricedOrderUpdate(
  tx: Prisma.TransactionClient,
  input: UpdateOrderInput,
  order: {
    doctorId: string | null;
    pricingMode: string | null;
    otherWorkKind: string | null;
    allInXType: string | null;
    materials: string[];
    workTypes: string[];
    splintTypeIds: string[];
    splintTypeId: string | null;
    selectedTeeth: number[];
    totalPrice: number | null;
  },
  next: { doctorId: string | null; splintTypeIds: string[] | undefined },
): Promise<UpdateOrderInput> {
  const stripped = withoutClientPricing(input);
  const savedSplintIds = normalizeSplintTypeIds(order.splintTypeIds, order.splintTypeId);
  const pricingMode = parsePricingMode(input.pricingMode ?? order.pricingMode);
  const otherWorkKind =
    input.otherWorkKind !== undefined
      ? parseOtherWorkKind(input.otherWorkKind)
      : parseOtherWorkKind(order.otherWorkKind);
  const allInXType = input.allInXType !== undefined ? input.allInXType : order.allInXType;
  const materials = input.materials ?? order.materials;
  const splintTypeIds = next.splintTypeIds ?? savedSplintIds;
  const workTypes = syncWorkTypesWithSplint(input.workTypes ?? order.workTypes, splintTypeIds);
  const selectedTeeth = input.selectedTeeth ?? order.selectedTeeth;

  const compositionChanged =
    next.doctorId !== order.doctorId ||
    pricingMode !== parsePricingMode(order.pricingMode) ||
    otherWorkKind !== parseOtherWorkKind(order.otherWorkKind) ||
    (allInXType ?? null) !== (order.allInXType ?? null) ||
    !sameMembers(materials, order.materials) ||
    !sameMembers(workTypes, order.workTypes) ||
    !sameMembers(splintTypeIds, savedSplintIds) ||
    !sameMembers(selectedTeeth, order.selectedTeeth);
  if (!compositionChanged || !next.doctorId) return stripped;

  const snapshot = await resolveOrderPriceSnapshot(tx, {
    doctorId: next.doctorId,
    materials,
    workTypes,
    splintTypeIds: pricingMode === "REGULAR" ? splintTypeIds : [],
    selectedTeeth,
    pricingMode,
    allInXType,
    otherWorkKind,
    repairPrice: otherWorkKind === "REPAIR_OTHER" ? order.totalPrice : null,
    priceManuallyEdited: false,
  });
  return {
    ...stripped,
    totalPrice: snapshot.totalPrice,
    priceLines: snapshot.lines,
    priceUnit: snapshot.priceUnit,
    priceQuantity: snapshot.priceQuantity,
    calculatedPrice: snapshot.calculatedPrice,
    priceManuallyEdited: snapshot.priceManuallyEdited,
    pricePerJaw: snapshot.pricePerJaw,
    jawCount: snapshot.jawCount,
  };
}

function resolveOrderBridgeGroups(
  _selectedTeeth: number[] | undefined,
  bridgeGroups: number[][] | undefined,
): number[][] | undefined {
  // Explicit groups from the chart (including []). Do not auto-derive.
  if (bridgeGroups !== undefined) return bridgeGroups;
  return undefined;
}

const DEFAULT_SPLINT_TYPES: Array<{
  id: string;
  code: string;
  name: string;
  sortOrder: number;
}> = [
  { id: "splint_night_guard", code: "NIGHT_GUARD", name: "סד לילה", sortOrder: 10 },
  { id: "splint_whitening", code: "WHITENING", name: "סד הלבנה", sortOrder: 20 },
  { id: "splint_surgical", code: "SURGICAL", name: "סד חרוט", sortOrder: 30 },
  { id: "splint_omnivac", code: "OMNIVAC", name: "OMNIVAC", sortOrder: 40 },
];

/** Strip leading emoji / symbol prefixes from splint display names. */
function cleanSplintDisplayName(name: string): string {
  return name
    .replace(/^[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u200D🔹]+\s*/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

async function ensureDefaultOrderCatalog(): Promise<void> {
  const count = await prisma.orderCatalogOption.count();
  if (count === 0) {
    await prisma.orderCatalogOption.createMany({
      data: DEFAULT_CATALOG_SEED.map((t) => ({
        ...t,
        isActive: true,
        isSystem: true,
      })),
      skipDuplicates: true,
    });
  }
  // Always ensure billable SKUs exist (additive — never wipes custom rows).
  await prisma.orderCatalogOption.createMany({
    data: [...DEFAULT_BILLABLE_SEED, ...DEFAULT_ALL_IN_X_SEED].map((t) => ({
      category: "BILLABLE" as const,
      code: t.code,
      label: t.label,
      sortOrder: t.sortOrder,
      isActive: true,
      isSystem: true,
    })),
    skipDuplicates: true,
  });
  // Ensure OTHER work type exists for repair / rework flows.
  await prisma.orderCatalogOption.createMany({
    data: [
      {
        category: "WORK_TYPE" as const,
        code: "OTHER",
        label: "אחר",
        sortOrder: 50,
        isActive: true,
        isSystem: true,
      },
    ],
    skipDuplicates: true,
  });
}

async function ensureDefaultSplintTypes(): Promise<void> {
  const count = await prisma.splintType.count();
  if (count === 0) {
    await prisma.splintType.createMany({
      data: DEFAULT_SPLINT_TYPES.map((t) => ({
        ...t,
        isActive: true,
        isSystem: true,
      })),
      skipDuplicates: true,
    });
    return;
  }

  // Strip emoji prefixes from any splint name (keeps custom text after the emoji).
  const rows = await prisma.splintType.findMany({ select: { id: true, name: true } });
  for (const row of rows) {
    const cleaned = cleanSplintDisplayName(row.name);
    if (cleaned && cleaned !== row.name) {
      await prisma.splintType.update({
        where: { id: row.id },
        data: { name: cleaned },
      });
    }
  }
}

/** Server-side price snapshot (REGULAR teeth / ALL_IN_X jaws / OTHER). */
async function resolveOrderPriceSnapshot(
  tx: Prisma.TransactionClient,
  input: {
    doctorId: string;
    materials: string[];
    workTypes: string[];
    splintTypeIds: string[];
    selectedTeeth: number[];
    pricingMode?: PricingMode | string | null;
    allInXType?: string | null;
    otherWorkKind?: OtherWorkKind | null;
    repairPrice?: number | null;
    priceManuallyEdited?: boolean;
    manualFinalPrice?: number | null;
  },
): Promise<{
  lines: OrderPriceLine[];
  totalPrice: number | null;
  calculatedPrice: number | null;
  priceUnit: number | null;
  priceQuantity: number;
  priceManuallyEdited: boolean;
  pricingMode: PricingMode;
  otherWorkKind: OtherWorkKind | null;
  allInXType: string | null;
  pricePerJaw: number | null;
  jawCount: number;
}> {
  const [billableRows, priceRows, splintRows] = await Promise.all([
    tx.orderCatalogOption.findMany({
      where: { category: "BILLABLE", isActive: true },
      orderBy: { sortOrder: "asc" },
    }),
    tx.doctorPrice.findMany({
      where: { doctorId: input.doctorId, isActive: true },
    }),
    tx.splintType.findMany({ select: { id: true, code: true, isActive: true } }),
  ]);

  const pricesByOptionId = new Map(priceRows.map((p) => [p.catalogOptionId, p.price]));
  let pricingMode = parsePricingMode(input.pricingMode);
  const otherWorkKind = parseOtherWorkKind(input.otherWorkKind);
  if (otherWorkKind || input.workTypes.includes("OTHER")) {
    pricingMode = "OTHER";
  }

  const computed = computeOrderPricing({
    pricingMode,
    materials: pricingMode === "REGULAR" ? input.materials : [],
    workTypes: pricingMode === "REGULAR" ? input.workTypes : [],
    splintTypeIds: pricingMode === "REGULAR" ? input.splintTypeIds : [],
    splintTypes: splintRows,
    selectedTeeth: input.selectedTeeth,
    billableOptions: billableRows.map(mapOrderCatalogOption),
    pricesByOptionId,
    otherWorkKind: pricingMode === "OTHER" ? otherWorkKind : null,
    repairPrice: input.repairPrice,
    allInXType: pricingMode === "ALL_IN_X" ? input.allInXType : null,
  });

  const priceManuallyEdited =
    computed.mode === "REPAIR_OTHER"
      ? true
      : computed.mode === "REWORK_FREE"
        ? false
        : Boolean(input.priceManuallyEdited);

  const totalPrice = resolveFinalPrice({
    calculatedPrice: computed.calculatedPrice,
    priceManuallyEdited,
    manualFinalPrice: input.manualFinalPrice,
    mode: computed.mode,
  });

  return {
    lines: computed.lines,
    totalPrice,
    calculatedPrice: computed.calculatedPrice,
    priceUnit: computed.unitPrice,
    priceQuantity: computed.quantity,
    priceManuallyEdited,
    pricingMode: computed.pricingMode,
    otherWorkKind: pricingMode === "OTHER" ? otherWorkKind : null,
    allInXType: computed.allInXType,
    pricePerJaw: computed.pricePerJaw,
    jawCount: computed.jawCount,
  };
}

function toPrismaAttendanceMethod(method: AttendanceMethod): $Enums.AttendanceMethod {
  const map = $Enums.AttendanceMethod;
  if (method in map) {
    return map[method as keyof typeof map];
  }
  return map.NFC;
}

const STAGE_NEXT: Partial<Record<OrderStatus, OrderStatus>> = {
  DESIGN: "PRINTING_3D",
  PRINTING_3D: "MILLING",
  MILLING: "PROCESSING",
  PROCESSING: "FINISH",
  FINISH: "PACKAGING",
  // PACKAGING → SHIPPED only via createShipment (shipping desk), never workflow "סיימתי"
};

export interface AppDataSnapshot {
  users: User[];
  doctors: ReturnType<typeof mapDoctor>[];
  couriers: ReturnType<typeof mapCourier>[];
  payments: Payment[];
  orders: Awaited<ReturnType<typeof mapOrderWithRelations>>[];
  inventory: InventoryItem[];
  inventoryCategories: InventoryCategory[];
  movements: InventoryMovement[];
  shipments: Awaited<ReturnType<typeof mapShipment>>[];
  attendance: ReturnType<typeof mapAttendance>[];
  labSettings: LabSettings;
  warehouses: Warehouse[];
  auditLogs: AuditLogEntry[];
  splintTypes: SplintType[];
  orderCatalog: OrderCatalogOption[];
  doctorPrices: DoctorPrice[];
}

export class AppDataService {
  async login(username: string, password: string): Promise<User> {
    const user = await prisma.user.findFirst({
      where: { username, isActive: true },
    });
    if (!user || !(await verifyPassword(password, user.password))) {
      throw new AppError("UNAUTHORIZED", "שם משתמש או סיסמה שגויים", 401);
    }
    return mapUser(user);
  }

  async getUserById(id: string): Promise<User | null> {
    const user = await prisma.user.findUnique({ where: { id } });
    return user ? mapUser(user) : null;
  }

  async getSnapshot(orderWhere?: Prisma.OrderWhereInput): Promise<AppDataSnapshot> {
    await ensureDefaultSplintTypes();
    await ensureDefaultOrderCatalog();

    const excludeHidden: Prisma.OrderWhereInput = {
      status: { notIn: ["DRAFT", "DELETED"] },
    };
    const where: Prisma.OrderWhereInput = orderWhere
      ? { AND: [excludeHidden, orderWhere] }
      : excludeHidden;
    const ordersQuery = prisma.order.findMany({
      where,
      include: ORDER_INCLUDE,
      orderBy: { createdAt: "desc" },
    });

    const [
      users,
      doctors,
      couriers,
      payments,
      orders,
      inventory,
      inventoryCategories,
      movements,
      shipments,
      attendance,
      labSettingsRows,
      warehouses,
      splintTypes,
      orderCatalog,
      doctorPrices,
    ] = await Promise.all([
      prisma.user.findMany({ orderBy: { name: "asc" } }),
      prisma.doctor.findMany({ orderBy: { name: "asc" } }),
      prisma.courier.findMany({ orderBy: { name: "asc" } }),
      prisma.payment.findMany({ orderBy: { createdAt: "desc" } }),
      ordersQuery,
      prisma.inventoryItem.findMany({ orderBy: { name: "asc" } }),
      prisma.inventoryCategory.findMany({ orderBy: { name: "asc" } }),
      prisma.inventoryMovement.findMany({ orderBy: { createdAt: "desc" } }),
      prisma.shipment.findMany({
        where: { order: { status: { notIn: ["DRAFT", "DELETED"] } } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.attendanceRecord.findMany({ orderBy: { checkIn: "desc" } }),
      prisma.labSettings.findMany(),
      prisma.warehouse.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
      prisma.splintType.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
      prisma.orderCatalogOption.findMany({
        orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { label: "asc" }],
      }),
      prisma.doctorPrice.findMany({
        where: { isActive: true },
        include: { catalogOption: { select: { code: true, label: true } } },
        orderBy: { updatedAt: "desc" },
      }),
    ]);

    const mappedOrders = await Promise.all(orders.map(mapOrderWithRelations));
    const mappedCatalog = orderCatalog.map(mapOrderCatalogOption);
    await signCatalogImages([
      ...mappedCatalog,
      ...mappedOrders.flatMap((o) => o.productionSelections ?? []),
    ]);

    return {
      users: users.map(mapUser),
      doctors: doctors.map(mapDoctor),
      couriers: couriers.map(mapCourier),
      payments: payments.map(mapPayment),
      orders: mappedOrders,
      inventory: await Promise.all(inventory.map(mapInventoryItem)),
      inventoryCategories: inventoryCategories.map(mapInventoryCategory),
      movements: movements.map(mapInventoryMovement),
      shipments: await Promise.all(shipments.map(mapShipment)),
      attendance: attendance.map(mapAttendance),
      labSettings: mapLabSettings(labSettingsRows),
      warehouses,
      auditLogs: [],
      splintTypes: splintTypes.map(mapSplintType),
      orderCatalog: mappedCatalog,
      doctorPrices: doctorPrices.map((row) => ({
        id: row.id,
        doctorId: row.doctorId,
        catalogOptionId: row.catalogOptionId,
        price: row.price,
        isActive: row.isActive,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        code: row.catalogOption.code,
        label: row.catalogOption.label,
      })),
    };
  }

  async getSnapshotForUser(userId: string): Promise<AppDataSnapshot> {
    const user = await this.getUserById(userId);
    if (!user) throw new AppError("UNAUTHORIZED", "משתמש לא נמצא", 401);

    const doctors = await prisma.doctor.findMany({ orderBy: { name: "asc" } });
    const orderWhere = buildOrderWhereForUser(user, doctors.map(mapDoctor));
    const snapshot = await this.getSnapshot(orderWhere ?? undefined);
    return filterSnapshotForUser(snapshot, user);
  }

  async createOrder(rawInput: CreateOrderInput, userId: string): Promise<Order> {
    const now = new Date();
    const actor = await this.getUserById(userId);
    const input = canActorSetOrderPrice(actor) ? rawInput : withoutClientPricing(rawInput);
    const patientName = input.patientName?.trim() || "לא צוין";
    const doctorName = input.doctorName?.trim() || "לא צוין";

    return prisma.$transaction(async (tx) => {
      let doctorId = input.doctorId;

      // Doctors may only create orders for their own clinic profile
      if (actor && isDoctorUser(actor) && !isSystemAdminUser(actor)) {
        const linked = await tx.doctor.findFirst({ where: { userId } });
        if (!linked) throw new AppError("FORBIDDEN", "לא נמצא פרופיל רופא מקושר", 403);
        doctorId = linked.id;
      }

      if (doctorId) {
        const exists = await tx.doctor.findUnique({ where: { id: doctorId } });
        if (!exists) doctorId = undefined;
      }
      if (!doctorId) {
        if (input.doctorName?.trim()) {
          const existing = await tx.doctor.findFirst({ where: { name: doctorName } });
          if (existing) {
            doctorId = existing.id;
          } else {
            throw new AppError(
              "VALIDATION_ERROR",
              "יש לבחור רופא מהרשימה או ליצור רופא חדש עם פרטי התחברות",
              400,
            );
          }
        } else {
          throw new AppError("VALIDATION_ERROR", "יש לבחור רופא", 400);
        }
      }

      const patient = await tx.patient.create({
        data: {
          name: patientName,
          idNumber: normalizePatientIdNumber(input.patientIdNumber) ?? null,
          age: input.patientAge ?? null,
          gender: input.patientGender ?? null,
        },
      });

      const selectedTeeth = input.selectedTeeth ?? [];
      const splintTypeIds = normalizeSplintTypeIds(input.splintTypeIds, input.splintTypeId);
      const splintTypeId = primarySplintTypeId(splintTypeIds);
      let workTypes = syncWorkTypesWithSplint(input.workTypes ?? [], splintTypeIds);
      let materials = input.materials ?? [];
      let pricingMode = parsePricingMode(input.pricingMode);
      const otherWorkKind = parseOtherWorkKind(input.otherWorkKind);
      if (otherWorkKind) pricingMode = "OTHER";
      if (pricingMode === "ALL_IN_X") {
        materials = [];
        workTypes = [];
      }
      if (pricingMode === "OTHER") {
        if (!workTypes.includes("OTHER")) workTypes = [...workTypes, "OTHER"];
      }
      const snapshot = await resolveOrderPriceSnapshot(tx, {
        doctorId: doctorId!,
        materials,
        workTypes,
        splintTypeIds: pricingMode === "REGULAR" ? splintTypeIds : [],
        selectedTeeth,
        pricingMode,
        allInXType: input.allInXType ?? null,
        otherWorkKind,
        repairPrice: otherWorkKind === "REPAIR_OTHER" ? (input.totalPrice ?? null) : null,
        priceManuallyEdited: input.priceManuallyEdited,
        manualFinalPrice: input.totalPrice ?? null,
      });
      const persisted = mergeOrderPricingSnapshot({
        client: {
          totalPrice: input.totalPrice,
          calculatedPrice: input.calculatedPrice,
          priceLines: input.priceLines,
          priceUnit: input.priceUnit,
          priceQuantity: input.priceQuantity,
          priceManuallyEdited: input.priceManuallyEdited,
          pricingMode,
          allInXType: input.allInXType ?? null,
          pricePerJaw: input.pricePerJaw,
          jawCount: input.jawCount,
          otherWorkKind,
        },
        server: {
          totalPrice: snapshot.totalPrice,
          calculatedPrice: snapshot.calculatedPrice,
          priceLines: snapshot.lines,
          priceUnit: snapshot.priceUnit,
          priceQuantity: snapshot.priceQuantity,
          priceManuallyEdited: snapshot.priceManuallyEdited,
          pricingMode: snapshot.pricingMode,
          otherWorkKind: snapshot.otherWorkKind,
          allInXType: snapshot.allInXType,
          pricePerJaw: snapshot.pricePerJaw,
          jawCount: snapshot.jawCount,
        },
      });

      const order = await tx.order.create({
        data: {
          serialNumber: generateSerialNumber(),
          doctorId: doctorId!,
          patientId: patient.id,
          completionDate: input.completionDate ?? null,
          shade: input.shade ?? null,
          materials,
          workTypes,
          selectedTeeth,
          bridgeGroups: resolveOrderBridgeGroups(selectedTeeth, input.bridgeGroups) ?? [],
          splintTypeIds: pricingMode === "REGULAR" ? splintTypeIds : [],
          splintTypeId: pricingMode === "REGULAR" ? splintTypeId : null,
          description: input.description ?? null,
          totalPrice: persisted.totalPrice,
          priceLines: persisted.priceLines,
          priceUnit: persisted.priceUnit,
          priceQuantity: persisted.priceQuantity,
          calculatedPrice: persisted.calculatedPrice,
          priceManuallyEdited: persisted.priceManuallyEdited,
          pricingMode: persisted.pricingMode,
          allInXType: persisted.allInXType,
          pricePerJaw: persisted.pricePerJaw,
          jawCount: persisted.jawCount,
          otherWorkKind: persisted.otherWorkKind,
          otherWorkNotes: input.otherWorkNotes?.trim() || null,
          status: isDoctorOnlyActor(actor) ? "PENDING_APPROVAL" : "RECEIVED",
        },
      });

      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          status: isDoctorOnlyActor(actor) ? "PENDING_APPROVAL" : "RECEIVED",
          changedBy: userId,
          notes: isDoctorOnlyActor(actor) ? PENDING_APPROVAL_NOTE : "הזמנה חדשה",
        },
      });

      if (input.doctorParts !== undefined) {
        await syncOrderDoctorParts(tx, {
          orderId: order.id,
          userId,
          lines: orderNeedsDoctorParts({ materials, workTypes, allInXType: persisted.allInXType, pricingMode: persisted.pricingMode })
            ? input.doctorParts
            : [],
        });
      }

      // Work CHARGE is created only when production completes (PACKAGING+), not on create.
      return mapOrder(order);
    }).then(async (order) => {
      if (!isHeldForLabReview(order.status)) {
        await this.syncOrderCompletionToCalendar(order, userId, {
          doctorName: input.doctorName,
          patientName: input.patientName,
          deliveryAt: input.completionDate ?? null,
        });
      }
      return order;
    });
  }

  /**
   * Invisible temporary order used so files can upload before the user clicks save.
   * Excluded from order lists until finalizeDraftOrder.
   */
  async createDraftOrder(userId: string, input?: { doctorId?: string }): Promise<Order> {
    const actor = await this.getUserById(userId);
    let doctorId = input?.doctorId;

    if (actor && isDoctorUser(actor) && !isSystemAdminUser(actor)) {
      const linked = await prisma.doctor.findFirst({ where: { userId } });
      if (!linked) throw new AppError("FORBIDDEN", "לא נמצא פרופיל רופא מקושר", 403);
      doctorId = linked.id;
    } else if (doctorId) {
      const exists = await prisma.doctor.findUnique({ where: { id: doctorId } });
      if (!exists) doctorId = undefined;
    }

    const patient = await prisma.patient.create({
      data: { name: "טיוטה" },
    });

    const order = await prisma.order.create({
      data: {
        serialNumber: generateSerialNumber(),
        doctorId: doctorId ?? null,
        patientId: patient.id,
        status: "DRAFT",
        materials: [],
        workTypes: [],
        selectedTeeth: [],
        bridgeGroups: [],
      },
    });

    uploadAudit({
      step: "CREATE_DRAFT",
      orderId: order.id,
      draft: true,
      success: true,
      extra: { serialNumber: order.serialNumber, doctorId: order.doctorId },
    });
    uploadAudit({
      step: "GENERATE_ORDER_ID",
      orderId: order.id,
      draft: true,
      success: true,
      extra: { serialNumber: order.serialNumber },
    });

    return mapOrder(order);
  }

  async getDraftOrder(orderId: string, userId: string): Promise<OrderWithRelations | null> {
    const actor = await this.getUserById(userId);
    if (!actor) throw new AppError("UNAUTHORIZED", "משתמש לא נמצא", 401);

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: ORDER_INCLUDE,
    });
    if (!order || order.status !== "DRAFT") return null;

    if (isDoctorUser(actor) && !isSystemAdminUser(actor)) {
      const linked = await prisma.doctor.findFirst({ where: { userId } });
      if (!linked || order.doctorId !== linked.id) {
        throw new AppError("FORBIDDEN", "אין גישה לטיוטה זו", 403);
      }
    }

    return mapOrderWithRelations(order);
  }

  /** Persist form fields on a draft without finalizing. */
  async updateDraftOrder(rawInput: UpdateOrderInput, userId: string): Promise<Order> {
    const order = await prisma.order.findUnique({ where: { id: rawInput.orderId } });
    if (!order) throw new AppError("NOT_FOUND", "הזמנה לא נמצאה", 404);
    if (order.status !== "DRAFT") {
      throw new AppError("VALIDATION_ERROR", "ניתן לעדכן טיוטה בלבד", 400);
    }
    const actor = await this.getUserById(userId);
    let input = canActorSetOrderPrice(actor) ? rawInput : withoutClientPricing(rawInput);
    if (isDoctorOnlyActor(actor)) {
      const linked = await prisma.doctor.findFirst({ where: { userId } });
      if (!linked || order.doctorId !== linked.id) {
        throw new AppError("FORBIDDEN", "אין גישה לטיוטה זו", 403);
      }
      input = { ...withoutClientPricing(rawInput), doctorId: linked.id, doctorName: undefined };
    }
    await this.updateOrder(input, userId);
    const updated = await prisma.order.findUniqueOrThrow({ where: { id: input.orderId } });
    return mapOrder(updated);
  }

  /**
   * Convert a draft into a real order. Existing uploaded files stay attached.
   */
  async finalizeDraftOrder(rawInput: CreateOrderInput & { orderId: string }, userId: string): Promise<Order> {
    const now = new Date();
    const actor = await this.getUserById(userId);
    const input = canActorSetOrderPrice(actor) ? rawInput : withoutClientPricing(rawInput);

    const fileCountBefore = await prisma.orderFile.count({
      where: { orderId: input.orderId, isCurrent: true },
    });
    uploadAudit({
      step: "FINALIZE_DRAFT",
      orderId: input.orderId,
      draft: true,
      count: fileCountBefore,
      extra: { phase: "before" },
    });

    return prisma.$transaction(async (tx) => {
      const existing = await tx.order.findUnique({
        where: { id: input.orderId },
        include: { files: { select: { id: true } } },
      });
      if (!existing) throw new AppError("NOT_FOUND", "הזמנה לא נמצאה", 404);
      if (existing.status !== "DRAFT") {
        throw new AppError("VALIDATION_ERROR", "ההזמנה כבר נשמרה", 400);
      }

      let doctorId = input.doctorId ?? existing.doctorId ?? undefined;

      if (actor && isDoctorUser(actor) && !isSystemAdminUser(actor)) {
        const linked = await tx.doctor.findFirst({ where: { userId } });
        if (!linked) throw new AppError("FORBIDDEN", "לא נמצא פרופיל רופא מקושר", 403);
        if (existing.doctorId && existing.doctorId !== linked.id) {
          throw new AppError("FORBIDDEN", "אין גישה לטיוטה זו", 403);
        }
        doctorId = linked.id;
      }

      if (doctorId) {
        const exists = await tx.doctor.findUnique({ where: { id: doctorId } });
        if (!exists) doctorId = undefined;
      }
      if (!doctorId) {
        if (input.doctorName?.trim()) {
          const doctorName = input.doctorName.trim();
          const found = await tx.doctor.findFirst({ where: { name: doctorName } });
          if (found) doctorId = found.id;
          else {
            throw new AppError(
              "VALIDATION_ERROR",
              "יש לבחור רופא מהרשימה או ליצור רופא חדש עם פרטי התחברות",
              400,
            );
          }
        } else {
          throw new AppError("VALIDATION_ERROR", "יש לבחור רופא", 400);
        }
      }

      const patientName = input.patientName?.trim() || "לא צוין";
      const patientIdNumber = normalizePatientIdNumber(input.patientIdNumber);
      await tx.patient.update({
        where: { id: existing.patientId },
        data: {
          name: patientName,
          ...(patientIdNumber !== undefined ? { idNumber: patientIdNumber } : {}),
          age: input.patientAge ?? null,
          gender: input.patientGender ?? null,
          updatedAt: now,
        },
      });

      const hasFiles = existing.files.length > 0;
      const doctorSubmission = isDoctorOnlyActor(actor);
      const finalStatus = doctorSubmission ? "PENDING_APPROVAL" : hasFiles ? "DESIGN" : "RECEIVED";

      const selectedTeeth = input.selectedTeeth ?? [];
      const splintTypeIds = normalizeSplintTypeIds(input.splintTypeIds, input.splintTypeId);
      const splintTypeId = primarySplintTypeId(splintTypeIds);
      let workTypes = syncWorkTypesWithSplint(input.workTypes ?? [], splintTypeIds);
      let materials = input.materials ?? [];
      let pricingMode = parsePricingMode(input.pricingMode);
      const otherWorkKind = parseOtherWorkKind(input.otherWorkKind);
      if (otherWorkKind) pricingMode = "OTHER";
      if (pricingMode === "ALL_IN_X") {
        materials = [];
        workTypes = [];
      }
      if (pricingMode === "OTHER") {
        if (!workTypes.includes("OTHER")) workTypes = [...workTypes, "OTHER"];
      }
      const snapshot = await resolveOrderPriceSnapshot(tx, {
        doctorId: doctorId!,
        materials,
        workTypes,
        splintTypeIds: pricingMode === "REGULAR" ? splintTypeIds : [],
        selectedTeeth,
        pricingMode,
        allInXType: input.allInXType ?? null,
        otherWorkKind,
        repairPrice: otherWorkKind === "REPAIR_OTHER" ? (input.totalPrice ?? null) : null,
        priceManuallyEdited: input.priceManuallyEdited,
        manualFinalPrice: input.totalPrice ?? null,
      });
      const persisted = mergeOrderPricingSnapshot({
        client: {
          totalPrice: input.totalPrice,
          calculatedPrice: input.calculatedPrice,
          priceLines: input.priceLines,
          priceUnit: input.priceUnit,
          priceQuantity: input.priceQuantity,
          priceManuallyEdited: input.priceManuallyEdited,
          pricingMode,
          allInXType: input.allInXType ?? null,
          pricePerJaw: input.pricePerJaw,
          jawCount: input.jawCount,
          otherWorkKind,
        },
        server: {
          totalPrice: snapshot.totalPrice,
          calculatedPrice: snapshot.calculatedPrice,
          priceLines: snapshot.lines,
          priceUnit: snapshot.priceUnit,
          priceQuantity: snapshot.priceQuantity,
          priceManuallyEdited: snapshot.priceManuallyEdited,
          pricingMode: snapshot.pricingMode,
          otherWorkKind: snapshot.otherWorkKind,
          allInXType: snapshot.allInXType,
          pricePerJaw: snapshot.pricePerJaw,
          jawCount: snapshot.jawCount,
        },
        existing: {
          totalPrice: existing.totalPrice,
          calculatedPrice:
            "calculatedPrice" in existing
              ? ((existing as { calculatedPrice?: number | null }).calculatedPrice ?? null)
              : null,
          priceLines:
            "priceLines" in existing
              ? (existing as { priceLines?: unknown }).priceLines
              : [],
          priceUnit:
            "priceUnit" in existing
              ? ((existing as { priceUnit?: number | null }).priceUnit ?? null)
              : null,
          priceQuantity:
            "priceQuantity" in existing
              ? ((existing as { priceQuantity?: number | null }).priceQuantity ?? null)
              : null,
          priceManuallyEdited:
            "priceManuallyEdited" in existing
              ? Boolean((existing as { priceManuallyEdited?: boolean }).priceManuallyEdited)
              : false,
          pricingMode:
            "pricingMode" in existing
              ? ((existing as { pricingMode?: string | null }).pricingMode ?? null)
              : null,
          allInXType:
            "allInXType" in existing
              ? ((existing as { allInXType?: string | null }).allInXType ?? null)
              : null,
          pricePerJaw:
            "pricePerJaw" in existing
              ? ((existing as { pricePerJaw?: number | null }).pricePerJaw ?? null)
              : null,
          jawCount:
            "jawCount" in existing
              ? ((existing as { jawCount?: number | null }).jawCount ?? null)
              : null,
          otherWorkKind:
            "otherWorkKind" in existing
              ? ((existing as { otherWorkKind?: string | null }).otherWorkKind ?? null)
              : null,
        },
      });

      const order = await tx.order.update({
        where: { id: existing.id },
        data: {
          doctorId: doctorId!,
          completionDate: input.completionDate ?? null,
          shade: input.shade ?? null,
          materials,
          workTypes,
          selectedTeeth,
          bridgeGroups: resolveOrderBridgeGroups(selectedTeeth, input.bridgeGroups) ?? [],
          splintTypeIds: pricingMode === "REGULAR" ? splintTypeIds : [],
          splintTypeId: pricingMode === "REGULAR" ? splintTypeId : null,
          description: input.description ?? null,
          totalPrice: persisted.totalPrice,
          priceLines: persisted.priceLines,
          priceUnit: persisted.priceUnit,
          priceQuantity: persisted.priceQuantity,
          calculatedPrice: persisted.calculatedPrice,
          priceManuallyEdited: persisted.priceManuallyEdited,
          pricingMode: persisted.pricingMode,
          allInXType: persisted.allInXType,
          pricePerJaw: persisted.pricePerJaw,
          jawCount: persisted.jawCount,
          otherWorkKind: persisted.otherWorkKind,
          otherWorkNotes: input.otherWorkNotes?.trim() || null,
          status: finalStatus,
          entryDate: now,
          updatedAt: now,
        },
      });

      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          status: doctorSubmission ? "PENDING_APPROVAL" : "RECEIVED",
          changedBy: userId,
          notes: doctorSubmission ? PENDING_APPROVAL_NOTE : "הזמנה חדשה",
        },
      });

      if (hasFiles && !doctorSubmission) {
        await tx.orderStatusHistory.create({
          data: {
            orderId: order.id,
            status: "FILES_ATTACHED",
            changedBy: userId,
            notes: "קבצים צורפו בזמן יצירת ההזמנה",
          },
        });
        await tx.orderStatusHistory.create({
          data: {
            orderId: order.id,
            status: "DESIGN",
            changedBy: userId,
            notes: "התחלת ייצור — עיצוב",
          },
        });
      }

      if (input.doctorParts !== undefined) {
        await syncOrderDoctorParts(tx, {
          orderId: order.id,
          userId,
          lines: orderNeedsDoctorParts({ materials, workTypes, allInXType: persisted.allInXType, pricingMode: persisted.pricingMode })
            ? input.doctorParts
            : [],
        });
      }

      // Work CHARGE is created only when production completes (PACKAGING+), not on finalize.
      return mapOrder(order);
    }).then(async (order) => {
      uploadAudit({
        step: "FINALIZE_DRAFT",
        orderId: order.id,
        draft: false,
        success: true,
        count: fileCountBefore,
        extra: {
          phase: "after",
          serialNumber: order.serialNumber,
          status: order.status,
          filesPreserved: fileCountBefore,
        },
      });
      if (fileCountBefore === 0) {
        console.warn("[upload-audit] FINALIZE with ZERO files on order", order.id);
      }
      if (!isHeldForLabReview(order.status)) {
        await this.syncOrderCompletionToCalendar(order, userId, {
          doctorName: input.doctorName,
          patientName: input.patientName,
          deliveryAt: input.completionDate ?? null,
        });
      }
      return order;
    });
  }

  async approveDoctorOrder(orderId: string, userId: string): Promise<Order> {
    const actor = await this.getUserById(userId);
    if (!actor || !canReviewDoctorOrders(actor)) {
      throw new AppError("FORBIDDEN", "רק מנהל או בעלים יכולים לאשר הזמנה", 403);
    }

    const approved = await prisma.$transaction(async (tx) => {
      const existing = await tx.order.findUnique({
        where: { id: orderId },
        include: { files: { select: { id: true } }, patient: { select: { name: true } }, doctor: { select: { name: true } } },
      });
      if (!existing) throw new AppError("NOT_FOUND", "הזמנה לא נמצאה", 404);
      if (existing.status !== "PENDING_APPROVAL") {
        throw new AppError("VALIDATION_ERROR", "ההזמנה אינה ממתינה לאישור", 409);
      }

      const claimed = await tx.order.updateMany({
        where: { id: orderId, status: "PENDING_APPROVAL" },
        data: { updatedAt: new Date() },
      });
      if (claimed.count !== 1) {
        throw new AppError("VALIDATION_ERROR", "ההזמנה כבר טופלה", 409);
      }

      const hasFiles = existing.files.length > 0;
      const nextStatus = hasFiles ? "DESIGN" : "RECEIVED";
      const order = await tx.order.update({
        where: { id: orderId },
        data: { status: nextStatus, updatedAt: new Date() },
      });

      await tx.orderStatusHistory.create({
        data: {
          orderId,
          status: "RECEIVED",
          changedBy: userId,
          notes: LAB_APPROVED_NOTE,
        },
      });
      if (hasFiles) {
        await tx.orderStatusHistory.create({
          data: {
            orderId,
            status: "FILES_ATTACHED",
            changedBy: userId,
            notes: "קבצים צורפו בזמן יצירת ההזמנה",
          },
        });
        await tx.orderStatusHistory.create({
          data: {
            orderId,
            status: "DESIGN",
            changedBy: userId,
            notes: `${LAB_APPROVED_NOTE} — התחלת ייצור`,
          },
        });
      }
      return { order: mapOrder(order), doctorName: existing.doctor?.name, patientName: existing.patient.name, completionDate: existing.completionDate };
    });

    await this.syncOrderCompletionToCalendar(approved.order, userId, {
      doctorName: approved.doctorName,
      patientName: approved.patientName,
      deliveryAt: approved.completionDate,
    });
    return approved.order;
  }

  async returnDoctorOrder(orderId: string, userId: string, reason: string): Promise<Order> {
    const actor = await this.getUserById(userId);
    if (!actor || !canReviewDoctorOrders(actor)) {
      throw new AppError("FORBIDDEN", "רק מנהל או בעלים יכולים להחזיר הזמנה לתיקון", 403);
    }
    const note = reason.trim();
    if (!note) throw new AppError("VALIDATION_ERROR", "יש לכתוב סיבה להחזרה לתיקון", 400);

    return prisma.$transaction(async (tx) => {
      const existing = await tx.order.findUnique({ where: { id: orderId } });
      if (!existing) throw new AppError("NOT_FOUND", "הזמנה לא נמצאה", 404);
      if (existing.status !== "PENDING_APPROVAL") {
        throw new AppError("VALIDATION_ERROR", "ניתן להחזיר לתיקון רק הזמנה שממתינה לאישור", 409);
      }
      const claimed = await tx.order.updateMany({
        where: { id: orderId, status: "PENDING_APPROVAL" },
        data: { status: "RETURNED", updatedAt: new Date() },
      });
      if (claimed.count !== 1) {
        throw new AppError("VALIDATION_ERROR", "ההזמנה כבר טופלה", 409);
      }
      await tx.orderStatusHistory.create({
        data: { orderId, status: "RETURNED", changedBy: userId, notes: note },
      });
      const order = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
      return mapOrder(order);
    });
  }

  async resubmitReturnedOrder(rawInput: CreateOrderInput & { orderId: string }, userId: string): Promise<Order> {
    const actor = await this.getUserById(userId);
    if (!actor || !isDoctorOnlyActor(actor)) {
      throw new AppError("FORBIDDEN", "רק הרופא יכול לשלוח מחדש הזמנה שהוחזרה", 403);
    }
    const input = withoutClientPricing(rawInput);
    const linked = await prisma.doctor.findFirst({ where: { userId } });
    if (!linked) throw new AppError("FORBIDDEN", "לא נמצא פרופיל רופא מקושר", 403);

    return prisma.$transaction(async (tx) => {
      const existing = await tx.order.findUnique({ where: { id: input.orderId } });
      if (!existing) throw new AppError("NOT_FOUND", "הזמנה לא נמצאה", 404);
      if (existing.doctorId !== linked.id) throw new AppError("FORBIDDEN", "אין גישה להזמנה זו", 403);
      if (existing.status !== "RETURNED") {
        throw new AppError("VALIDATION_ERROR", "ניתן לתקן רק הזמנה שהוחזרה לתיקון", 409);
      }

      const now = new Date();
      const patientName = input.patientName?.trim() || "לא צוין";
      const patientIdNumber = normalizePatientIdNumber(input.patientIdNumber);
      await tx.patient.update({
        where: { id: existing.patientId },
        data: {
          name: patientName,
          ...(patientIdNumber !== undefined ? { idNumber: patientIdNumber } : {}),
          age: input.patientAge ?? null,
          gender: input.patientGender ?? null,
          updatedAt: now,
        },
      });

      const selectedTeeth = input.selectedTeeth ?? [];
      const splintTypeIds = normalizeSplintTypeIds(input.splintTypeIds, input.splintTypeId);
      const splintTypeId = primarySplintTypeId(splintTypeIds);
      let workTypes = syncWorkTypesWithSplint(input.workTypes ?? [], splintTypeIds);
      let materials = input.materials ?? [];
      let pricingMode = parsePricingMode(input.pricingMode);
      const otherWorkKind = parseOtherWorkKind(input.otherWorkKind);
      if (otherWorkKind) pricingMode = "OTHER";
      if (pricingMode === "ALL_IN_X") {
        materials = [];
        workTypes = [];
      }
      if (pricingMode === "OTHER" && !workTypes.includes("OTHER")) workTypes = [...workTypes, "OTHER"];

      const snapshot = await resolveOrderPriceSnapshot(tx, {
        doctorId: linked.id,
        materials,
        workTypes,
        splintTypeIds: pricingMode === "REGULAR" ? splintTypeIds : [],
        selectedTeeth,
        pricingMode,
        allInXType: input.allInXType ?? null,
        otherWorkKind,
        repairPrice: null,
        priceManuallyEdited: false,
        manualFinalPrice: null,
      });

      const claimed = await tx.order.updateMany({
        where: { id: existing.id, doctorId: linked.id, status: "RETURNED" },
        data: {
          completionDate: input.completionDate ?? null,
          shade: input.shade ?? null,
          materials,
          workTypes,
          selectedTeeth,
          bridgeGroups: resolveOrderBridgeGroups(selectedTeeth, input.bridgeGroups) ?? [],
          splintTypeIds: pricingMode === "REGULAR" ? splintTypeIds : [],
          splintTypeId: pricingMode === "REGULAR" ? splintTypeId : null,
          description: input.description ?? null,
          totalPrice: snapshot.totalPrice,
          priceLines: snapshot.lines,
          priceUnit: snapshot.priceUnit,
          priceQuantity: snapshot.priceQuantity,
          calculatedPrice: snapshot.calculatedPrice,
          priceManuallyEdited: false,
          pricingMode: snapshot.pricingMode,
          allInXType: snapshot.allInXType,
          pricePerJaw: snapshot.pricePerJaw,
          jawCount: snapshot.jawCount,
          otherWorkKind: snapshot.otherWorkKind,
          otherWorkNotes: input.otherWorkNotes?.trim() || null,
          status: "PENDING_APPROVAL",
          updatedAt: now,
        },
      });
      if (claimed.count !== 1) {
        throw new AppError("VALIDATION_ERROR", "ההזמנה כבר נשלחה מחדש", 409);
      }

      if (input.doctorParts !== undefined) {
        await syncOrderDoctorParts(tx, {
          orderId: existing.id,
          userId,
          lines: orderNeedsDoctorParts({ materials, workTypes, allInXType: snapshot.allInXType, pricingMode: snapshot.pricingMode })
            ? input.doctorParts
            : [],
        });
      }

      await tx.orderStatusHistory.create({
        data: { orderId: existing.id, status: "PENDING_APPROVAL", changedBy: userId, notes: RESUBMIT_NOTE },
      });
      const order = await tx.order.findUniqueOrThrow({ where: { id: existing.id } });
      return mapOrder(order);
    });
  }

  /** Delete a draft and all of its uploaded files (DB + storage). */
  async discardDraftOrder(orderId: string, userId: string): Promise<void> {
    const actor = await this.getUserById(userId);
    if (!actor) throw new AppError("UNAUTHORIZED", "משתמש לא נמצא", 401);

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { files: true },
    });
    if (!order) return;
    if (order.status !== "DRAFT") {
      throw new AppError("VALIDATION_ERROR", "ניתן למחוק טיוטה בלבד", 400);
    }

    if (isDoctorUser(actor) && !isSystemAdminUser(actor)) {
      const linked = await prisma.doctor.findFirst({ where: { userId } });
      if (!linked || order.doctorId !== linked.id) {
        throw new AppError("FORBIDDEN", "אין גישה לטיוטה זו", 403);
      }
    }

    for (const file of order.files) {
      if (file.storagePath) {
        try {
          await deleteFile(STORAGE_BUCKETS.ORDER_FILES, file.storagePath);
        } catch (err) {
          console.warn("[draft] storage delete failed", file.id, err);
        }
      }
      if (file.thumbnailPath) {
        try {
          await deleteFile(STORAGE_BUCKETS.ORDER_FILES, file.thumbnailPath);
        } catch {
          /* ignore */
        }
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.orderFile.deleteMany({ where: { orderId } });
      await tx.orderStatusHistory.deleteMany({ where: { orderId } });
      await tx.payment.deleteMany({ where: { orderId } });
      await tx.order.delete({ where: { id: orderId } });
      const otherOrders = await tx.order.count({ where: { patientId: order.patientId } });
      if (otherOrders === 0) {
        await tx.patient.delete({ where: { id: order.patientId } }).catch(() => undefined);
      }
    });
  }

  /**
   * Soft-delete an order (ADMIN/OWNER). Keeps files/storage for restore.
   * Hidden from all operational lists via status = DELETED.
   */
  async softDeleteOrder(input: {
    orderId: string;
    userId: string;
    reason?: string | null;
    ip?: string | null;
  }): Promise<Order> {
    const order = await prisma.order.findUnique({
      where: { id: input.orderId },
      include: { doctor: true, patient: true },
    });
    if (!order) throw new AppError("NOT_FOUND", "הזמנה לא נמצאה", 404);
    if (order.status === "DRAFT") {
      throw new AppError("VALIDATION_ERROR", "למחיקת טיוטה השתמש במחיקת טיוטה", 400);
    }
    if (order.status === "DELETED") {
      throw new AppError("VALIDATION_ERROR", "ההזמנה כבר נמחקה", 400);
    }

    const now = new Date();
    const reason = input.reason?.trim() || null;

    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.order.update({
        where: { id: order.id },
        data: {
          status: "DELETED",
          statusBeforeDelete: order.status,
          deletedAt: now,
          deletedBy: input.userId,
          deleteReason: reason,
          updatedAt: now,
        },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          status: "DELETED",
          changedBy: input.userId,
          notes: reason ? `מחיקה: ${reason}` : "מחיקת הזמנה",
        },
      });
      await releaseOrderDoctorParts(tx, {
        orderId: order.id,
        userId: input.userId,
        reason: "מחיקת הזמנה",
      });
      return row;
    });

    await writeAuditLog({
      userId: input.userId,
      action: "ORDER_SOFT_DELETE",
      entityType: "order",
      entityId: order.id,
      details: {
        serialNumber: order.serialNumber,
        patientName: order.patient.name,
        doctorName: order.doctor?.name ?? null,
        previousStatus: order.status,
        reason,
        ip: input.ip ?? null,
        at: now.toISOString(),
      },
    });

    return mapOrder(updated);
  }

  async restoreDeletedOrder(input: {
    orderId: string;
    userId: string;
    ip?: string | null;
  }): Promise<Order> {
    const order = await prisma.order.findUnique({
      where: { id: input.orderId },
      include: { doctor: true, patient: true },
    });
    if (!order) throw new AppError("NOT_FOUND", "הזמנה לא נמצאה", 404);
    if (order.status !== "DELETED") {
      throw new AppError("VALIDATION_ERROR", "ההזמנה אינה במצב מחוקה", 400);
    }

    const restoreStatus = order.statusBeforeDelete && order.statusBeforeDelete !== "DELETED"
      ? order.statusBeforeDelete
      : "RECEIVED";
    const now = new Date();

    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.order.update({
        where: { id: order.id },
        data: {
          status: restoreStatus,
          deletedAt: null,
          deletedBy: null,
          deleteReason: null,
          statusBeforeDelete: null,
          updatedAt: now,
        },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          status: restoreStatus,
          changedBy: input.userId,
          notes: "שחזור הזמנה ממחיקה",
        },
      });
      if (restoreStatus !== "CANCELLED") {
        await reapplyOrderDoctorParts(tx, {
          orderId: order.id,
          userId: input.userId,
          reason: "שחזור הזמנה",
        });
      }
      return row;
    });

    await writeAuditLog({
      userId: input.userId,
      action: "ORDER_RESTORE",
      entityType: "order",
      entityId: order.id,
      details: {
        serialNumber: order.serialNumber,
        restoredStatus: restoreStatus,
        ip: input.ip ?? null,
        at: now.toISOString(),
      },
    });

    return mapOrder(updated);
  }

  /**
   * Hard-delete a soft-deleted order: storage + related DB rows.
   */
  async permanentlyDeleteOrder(input: {
    orderId: string;
    userId: string;
    confirm: string;
    ip?: string | null;
  }): Promise<void> {
    if (input.confirm !== "DELETE") {
      throw new AppError("VALIDATION_ERROR", 'יש להקליד DELETE לאישור מחיקה סופית', 400);
    }

    const order = await prisma.order.findUnique({
      where: { id: input.orderId },
      include: {
        files: true,
        shipment: true,
        doctor: true,
        patient: true,
      },
    });
    if (!order) throw new AppError("NOT_FOUND", "הזמנה לא נמצאה", 404);
    if (order.status !== "DELETED") {
      throw new AppError(
        "VALIDATION_ERROR",
        "מחיקה סופית אפשרית רק להזמנות שנמחקו (soft delete)",
        400,
      );
    }

    const orderId = order.id;
    const serialNumber = order.serialNumber;
    const patientId = order.patientId;

    for (const file of order.files) {
      if (file.storagePath) {
        try {
          await deleteFile(STORAGE_BUCKETS.ORDER_FILES, file.storagePath);
        } catch (err) {
          console.warn("[order:permanent-delete] storage failed", file.id, err);
        }
      }
      if (file.thumbnailPath) {
        try {
          await deleteFile(STORAGE_BUCKETS.ORDER_FILES, file.thumbnailPath);
        } catch {
          /* ignore */
        }
      }
    }

    if (order.shipment?.recipientSignaturePath) {
      try {
        const { removeShipmentSignaturePng } = await import("@/lib/shipping/signature-storage");
        await removeShipmentSignaturePng(order.shipment.recipientSignaturePath);
      } catch {
        /* ignore */
      }
    }

    await prisma.$transaction(async (tx) => {
      await releaseOrderDoctorParts(tx, {
        orderId,
        userId: input.userId,
        reason: "מחיקה סופית",
      });
      await tx.inventoryUsage.deleteMany({ where: { orderId } });
      await tx.payment.deleteMany({ where: { orderId } });
      if (order.shipment) {
        await tx.shipment.delete({ where: { orderId } });
      }
      await tx.orderStatusHistory.deleteMany({ where: { orderId } });
      await tx.orderFile.deleteMany({ where: { orderId } });
      await tx.order.delete({ where: { id: orderId } });
      const otherOrders = await tx.order.count({ where: { patientId } });
      if (otherOrders === 0) {
        await tx.patient.delete({ where: { id: patientId } }).catch(() => undefined);
      }
    });

    await writeAuditLog({
      userId: input.userId,
      action: "ORDER_PERMANENT_DELETE",
      entityType: "order",
      entityId: orderId,
      details: {
        serialNumber,
        patientName: order.patient.name,
        doctorName: order.doctor?.name ?? null,
        fileCount: order.files.length,
        hadShipment: !!order.shipment,
        deleteReason: order.deleteReason,
        ip: input.ip ?? null,
        at: new Date().toISOString(),
      },
    });
  }

  /**
   * Unified order search (patient name / patient ID / doctor name / serial), scoped by
   * `buildOrderWhereForUser` — doctors only ever match their own orders. Patient ID is only
   * searchable and returned for users allowed to see it.
   */
  async searchOrders(user: User, rawQuery: string, limit = 50): Promise<OrderSearchResult[]> {
    const q = rawQuery.trim().slice(0, 80);
    if (q.length < 2) return [];
    const doctors = await prisma.doctor.findMany({ select: { id: true, userId: true } });
    const scope = buildOrderWhereForUser(user, doctors);
    const isOrderDoctor = isDoctorPortalUser(user);
    const showIdNumber = canViewPatientIdNumber(user) || isOrderDoctor;
    const idQuery = q.replace(/[\s-]+/g, "");

    const or: Prisma.OrderWhereInput[] = [
      { serialNumber: { contains: q, mode: "insensitive" } },
      { patient: { name: { contains: q, mode: "insensitive" } } },
      { doctor: { name: { contains: q, mode: "insensitive" } } },
    ];
    if (showIdNumber && idQuery) {
      or.push({ patient: { idNumber: { contains: idQuery } } });
    }

    const rows = await prisma.order.findMany({
      where: {
        AND: [{ status: { notIn: ["DRAFT", "DELETED"] } }, ...(scope ? [scope] : []), { OR: or }],
      },
      select: {
        id: true,
        serialNumber: true,
        status: true,
        entryDate: true,
        patient: { select: { name: true, idNumber: true } },
        doctor: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: Math.min(Math.max(limit, 1), 100),
    });

    return rows.map((r) => ({
      id: r.id,
      serialNumber: r.serialNumber,
      status: r.status as OrderStatus,
      entryDate: r.entryDate,
      patientName: r.patient.name,
      patientIdNumber: showIdNumber ? r.patient.idNumber : null,
      doctorName: r.doctor?.name ?? null,
    }));
  }

  /**
   * Save the designer / printer / material / machine for a production stage.
   * Either an active catalog option (`optionId`) or free text (`label`, manual entry).
   * Does not touch stage completion or order status.
   */
  async setProductionSelection(
    user: User,
    input: { orderId: string; kind: ProductionPickCategory; optionId?: string | null; label?: string | null },
  ): Promise<OrderProductionSelection> {
    if (!isProductionPickCategory(input.kind)) {
      throw new AppError("VALIDATION_ERROR", "סוג בחירה לא תקין", 400);
    }
    const stage = stageForPickCategory(input.kind);
    if (!hasStageCompletionRole(user, stage)) {
      await logForbiddenAttempt({ user, action: `PRODUCTION_PICK_${input.kind}`, entityType: "order", entityId: input.orderId });
      throw new AppError("FORBIDDEN", "אין הרשאה לעדכן שלב ייצור זה", 403);
    }
    const order = await prisma.order.findUnique({
      where: { id: input.orderId },
      select: { id: true, status: true, serialNumber: true },
    });
    if (!order || order.status === "DRAFT" || order.status === "DELETED") {
      throw new AppError("NOT_FOUND", "הזמנה לא נמצאה", 404);
    }
    if (isHeldForLabReview(order.status)) {
      throw new AppError("VALIDATION_ERROR", "לא ניתן להתחיל ייצור לפני אישור המעבדה", 409);
    }

    let optionId: string | null = null;
    let label = (input.label ?? "").replace(/\s+/g, " ").trim().slice(0, PRODUCTION_PICK_LABEL_MAX);
    let imagePath: string | null = null;
    if (input.optionId) {
      const option = await prisma.orderCatalogOption.findUnique({ where: { id: input.optionId } });
      if (!option || option.category !== input.kind || !option.isActive) {
        throw new AppError("VALIDATION_ERROR", "האפשרות שנבחרה אינה זמינה", 400);
      }
      optionId = option.id;
      label = option.label;
      imagePath = option.imagePath;
    }
    if (!label) throw new AppError("VALIDATION_ERROR", "יש לבחור מהרשימה או להזין ערך ידני", 400);

    const row = await prisma.orderProductionSelection.upsert({
      where: { orderId_kind: { orderId: order.id, kind: input.kind } },
      create: { orderId: order.id, stage, kind: input.kind, optionId, label, imagePath, recordedById: user.id },
      update: { optionId, label, imagePath, recordedById: user.id, recordedAt: new Date() },
    });
    await writeAuditLog({
      userId: user.id,
      action: "PRODUCTION_PICK_SET",
      entityType: "order",
      entityId: order.id,
      details: { serial: order.serialNumber, stage, kind: input.kind, optionId, label, manual: !optionId },
    }).catch(() => undefined);
    const mapped = mapProductionSelection(row);
    await signCatalogImages([mapped]);
    return mapped;
  }

  async clearProductionSelection(user: User, input: { orderId: string; kind: ProductionPickCategory }): Promise<void> {
    if (!isProductionPickCategory(input.kind)) {
      throw new AppError("VALIDATION_ERROR", "סוג בחירה לא תקין", 400);
    }
    const stage = stageForPickCategory(input.kind);
    if (!hasStageCompletionRole(user, stage)) {
      await logForbiddenAttempt({ user, action: `PRODUCTION_PICK_CLEAR_${input.kind}`, entityType: "order", entityId: input.orderId });
      throw new AppError("FORBIDDEN", "אין הרשאה לעדכן שלב ייצור זה", 403);
    }
    const existing = await prisma.orderProductionSelection.findUnique({
      where: { orderId_kind: { orderId: input.orderId, kind: input.kind } },
    });
    if (!existing) return;
    await prisma.orderProductionSelection.delete({ where: { id: existing.id } });
    await writeAuditLog({
      userId: user.id,
      action: "PRODUCTION_PICK_CLEAR",
      entityType: "order",
      entityId: input.orderId,
      details: { stage, kind: input.kind, previousLabel: existing.label },
    }).catch(() => undefined);
  }

  async listDeletedOrders(input: {
    q?: string;
    from?: Date | null;
    to?: Date | null;
    deletedBy?: string | null;
  }): Promise<
    Array<
      OrderWithRelations & {
        deletedByUser?: { id: string; name: string; username: string } | null;
      }
    >
  > {
    const q = input.q?.trim();
    const where: Prisma.OrderWhereInput = {
      status: "DELETED",
      ...(input.deletedBy ? { deletedBy: input.deletedBy } : {}),
      ...(input.from || input.to
        ? {
            deletedAt: {
              ...(input.from ? { gte: input.from } : {}),
              ...(input.to ? { lte: input.to } : {}),
            },
          }
        : {}),
      ...(q
        ? {
            OR: [
              { serialNumber: { contains: q, mode: "insensitive" } },
              { deleteReason: { contains: q, mode: "insensitive" } },
              { patient: { name: { contains: q, mode: "insensitive" } } },
              { doctor: { name: { contains: q, mode: "insensitive" } } },
            ],
          }
        : {}),
    };

    const rows = await prisma.order.findMany({
      where,
      include: {
        ...ORDER_INCLUDE,
        deletedByUser: { select: { id: true, name: true, username: true } },
      },
      orderBy: { deletedAt: "desc" },
      take: 500,
    });

    return Promise.all(
      rows.map(async (row) => {
        const { deletedByUser, ...rest } = row;
        const mapped = await mapOrderWithRelations(rest);
        return { ...mapped, deletedByUser: deletedByUser ?? null };
      }),
    );
  }

  async updateOrder(rawInput: UpdateOrderInput, userId: string): Promise<void> {
    const now = new Date();
    const canSetPrice = canActorSetOrderPrice(await this.getUserById(userId));
    let input = rawInput;
    type LateCharge = {
      chargeId: string | null;
      created: boolean;
      amount: number | null;
      serialNumber: string;
      doctorId: string | null;
    };
    let lateCharge = null as LateCharge | null;
    let priceAdjust: {
      adjusted: boolean;
      previousAmount: number | null;
      newAmount: number | null;
      chargeId: string | null;
      adjustmentId: string | null;
      serialNumber: string;
      reason: string;
    } | null = null as {
      adjusted: boolean;
      previousAmount: number | null;
      newAmount: number | null;
      chargeId: string | null;
      adjustmentId: string | null;
      serialNumber: string;
      reason: string;
    } | null;

    await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: input.orderId } });
      if (!order) throw new AppError("NOT_FOUND", "הזמנה לא נמצאה", 404);
      if (order.status === "DELETED") {
        throw new AppError("VALIDATION_ERROR", "לא ניתן לערוך הזמנה שנמחקה", 400);
      }

      let doctorId: string | null | undefined = input.doctorId ?? order.doctorId;
      if (input.doctorName !== undefined || input.doctorId !== undefined) {
        if (input.doctorId) {
          doctorId = input.doctorId;
        } else {
          const doctorName =
            input.doctorName?.trim() ??
            (doctorId
              ? (await tx.doctor.findUnique({ where: { id: doctorId } }))?.name
              : null) ??
            "לא צוין";
          const existing = await tx.doctor.findFirst({ where: { name: doctorName } });
          if (existing) doctorId = existing.id;
          else {
            const created = await tx.doctor.create({ data: { name: doctorName } });
            doctorId = created.id;
          }
        }
      }

      const patient = await tx.patient.findUnique({ where: { id: order.patientId } });
      const patientName = input.patientName?.trim() ?? patient?.name;
      const patientIdNumber = normalizePatientIdNumber(input.patientIdNumber);

      if (
        patient &&
        (input.patientName !== undefined ||
          patientIdNumber !== undefined ||
          input.patientAge !== undefined ||
          input.patientGender !== undefined)
      ) {
        await tx.patient.update({
          where: { id: order.patientId },
          data: {
            name: patientName ?? patient.name,
            ...(patientIdNumber !== undefined ? { idNumber: patientIdNumber } : {}),
            age: input.patientAge !== undefined ? input.patientAge : patient.age,
            gender: input.patientGender !== undefined ? input.patientGender : patient.gender,
            updatedAt: now,
          },
        });
      }

      const resolvedSplintIds =
        input.splintTypeIds !== undefined
          ? normalizeSplintTypeIds(input.splintTypeIds, null)
          : input.splintTypeId !== undefined
            ? normalizeSplintTypeIds(null, input.splintTypeId)
            : undefined;

      if (!canSetPrice) {
        input = await serverPricedOrderUpdate(tx, rawInput, order, {
          doctorId: doctorId ?? null,
          splintTypeIds: resolvedSplintIds,
        });
      }

      await tx.order.update({
        where: { id: input.orderId },
        data: {
          doctorId,
          shade: input.shade !== undefined ? input.shade : undefined,
          materials: input.materials,
          workTypes:
            input.workTypes !== undefined || resolvedSplintIds !== undefined
              ? syncWorkTypesWithSplint(
                  input.workTypes ?? order.workTypes,
                  resolvedSplintIds ??
                    normalizeSplintTypeIds(order.splintTypeIds, order.splintTypeId),
                )
              : undefined,
          selectedTeeth: input.selectedTeeth,
          bridgeGroups: resolveOrderBridgeGroups(input.selectedTeeth, input.bridgeGroups),
          ...(resolvedSplintIds !== undefined
            ? {
                splintTypeIds: resolvedSplintIds,
                splintTypeId: primarySplintTypeId(resolvedSplintIds),
              }
            : {}),
          description: input.description !== undefined ? input.description : undefined,
          completionDate: input.completionDate !== undefined ? input.completionDate : undefined,
          totalPrice: input.totalPrice !== undefined ? input.totalPrice : undefined,
          priceLines: input.priceLines !== undefined ? input.priceLines : undefined,
          priceUnit: input.priceUnit !== undefined ? input.priceUnit : undefined,
          priceQuantity: input.priceQuantity !== undefined ? input.priceQuantity : undefined,
          calculatedPrice: input.calculatedPrice !== undefined ? input.calculatedPrice : undefined,
          priceManuallyEdited:
            input.priceManuallyEdited !== undefined ? input.priceManuallyEdited : undefined,
          pricingMode: input.pricingMode !== undefined ? input.pricingMode : undefined,
          allInXType: input.allInXType !== undefined ? input.allInXType : undefined,
          pricePerJaw: input.pricePerJaw !== undefined ? input.pricePerJaw : undefined,
          jawCount: input.jawCount !== undefined ? input.jawCount : undefined,
          otherWorkKind: input.otherWorkKind !== undefined ? input.otherWorkKind : undefined,
          otherWorkNotes: input.otherWorkNotes !== undefined ? input.otherWorkNotes : undefined,
          notes: input.notes !== undefined ? input.notes : undefined,
          updatedAt: now,
        },
      });

      if (patientName) {
        await tx.payment.updateMany({
          where: { orderId: input.orderId },
          data: { patientName },
        });
      }

      if (input.doctorParts !== undefined) {
        const nextMaterials = input.materials ?? order.materials;
        const nextWorkTypes =
          input.workTypes !== undefined || resolvedSplintIds !== undefined
            ? syncWorkTypesWithSplint(
                input.workTypes ?? order.workTypes,
                resolvedSplintIds ?? normalizeSplintTypeIds(order.splintTypeIds, order.splintTypeId),
              )
            : order.workTypes;
        const nextMode = input.pricingMode !== undefined ? input.pricingMode : order.pricingMode;
        const nextAllInX = input.allInXType !== undefined ? input.allInXType : order.allInXType;
        await syncOrderDoctorParts(tx, {
          orderId: order.id,
          userId,
          lines: orderNeedsDoctorParts({
            materials: nextMaterials,
            workTypes: nextWorkTypes,
            allInXType: nextAllInX,
            pricingMode: nextMode,
          })
            ? input.doctorParts
            : [],
        });
      }

      if (input.totalPrice !== undefined) {
        const reconciled = await reconcileOrderWorkChargePrice(tx, {
          orderId: order.id,
          serialNumber: order.serialNumber,
          doctorId: doctorId ?? order.doctorId,
          newTotalPrice: input.totalPrice,
          ledgerChargeId:
            "ledgerChargeId" in order
              ? ((order as { ledgerChargeId?: string | null }).ledgerChargeId ?? null)
              : null,
          reason: "עדכון מחיר מההזמנה",
          patientName: patientName ?? null,
        });
        if (reconciled.adjusted && reconciled.chargeId != null && reconciled.previousAmount != null && reconciled.newAmount != null) {
          priceAdjust = {
            adjusted: true,
            previousAmount: reconciled.previousAmount,
            newAmount: reconciled.newAmount,
            chargeId: reconciled.chargeId,
            adjustmentId: reconciled.adjustmentId,
            serialNumber: order.serialNumber,
            reason: "עדכון מחיר מההזמנה",
          };
        }
        const charged = await chargeOrderAfterLatePricing(tx, {
          orderId: order.id,
          serialNumber: order.serialNumber,
          status: order.status,
          doctorId: doctorId ?? order.doctorId,
          previousTotalPrice: order.totalPrice,
          previousOtherWorkKind: order.otherWorkKind,
          newTotalPrice: input.totalPrice,
          patientName: patientName ?? null,
          ledgerChargeId: order.ledgerChargeId,
          actorId: userId,
        });
        if (charged) {
          lateCharge = { ...charged, serialNumber: order.serialNumber, doctorId: doctorId ?? order.doctorId };
        }
      }
    });

    if (lateCharge?.created && lateCharge.chargeId && lateCharge.amount != null) {
      await auditOrderWorkChargeCreated({
        actorId: userId,
        orderId: input.orderId,
        serialNumber: lateCharge.serialNumber,
        doctorId: lateCharge.doctorId,
        finalPrice: lateCharge.amount,
        chargeId: lateCharge.chargeId,
        completedAt: now,
      });
    }

    if (
      priceAdjust?.adjusted &&
      priceAdjust.chargeId &&
      priceAdjust.previousAmount != null &&
      priceAdjust.newAmount != null
    ) {
      await auditOrderWorkChargePriceAdjust({
        actorId: userId,
        orderId: input.orderId,
        serialNumber: priceAdjust.serialNumber,
        chargeId: priceAdjust.chargeId,
        previousAmount: priceAdjust.previousAmount,
        newAmount: priceAdjust.newAmount,
        reason: priceAdjust.reason,
        adjustmentId: priceAdjust.adjustmentId,
      });
    }

    if (input.completionDate !== undefined) {
      const order = await prisma.order.findUnique({
        where: { id: input.orderId },
        include: { doctor: true, patient: true },
      });
      if (order) {
        await this.syncOrderCompletionToCalendar(mapOrder(order), userId, {
          doctorName: order.doctor?.name ?? input.doctorName,
          patientName: order.patient?.name ?? input.patientName,
          deliveryAt: input.completionDate,
        });
      }
    }
  }

  async updateOrderStatus(input: UpdateOrderStatusInput): Promise<void> {
    const existing = await prisma.order.findUnique({
      where: { id: input.orderId },
      include: { patient: { select: { name: true } } },
    });
    if (!existing) throw new AppError("NOT_FOUND", "הזמנה לא נמצאה", 404);
    if (existing.status === "DELETED") {
      throw new AppError("VALIDATION_ERROR", "לא ניתן לשנות סטטוס להזמנה שנמחקה", 400);
    }
    if (input.status === "DELETED" || input.status === "DRAFT" || input.status === "PENDING_APPROVAL" || input.status === "RETURNED") {
      throw new AppError("VALIDATION_ERROR", "שינוי סטטוס זה אינו מותר דרך עדכון רגיל", 400);
    }
    if (isHeldForLabReview(existing.status) && input.status !== "CANCELLED") {
      throw new AppError("VALIDATION_ERROR", "ההזמנה ממתינה לאישור המעבדה ואינה בייצור", 409);
    }

    const now = new Date();
    let billedResult: { chargeId: string | null; created: boolean; amount: number | null } | null = null as { chargeId: string | null; created: boolean; amount: number | null } | null;

    await prisma.$transaction(async (tx) => {
      await tx.order.update({
        where: { id: input.orderId },
        data: { status: input.status, updatedAt: now },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId: input.orderId,
          status: input.status,
          changedBy: input.changedBy,
          notes: input.notes ?? null,
        },
      });

      if (input.status === "CANCELLED" && existing.status !== "CANCELLED") {
        await releaseOrderDoctorParts(tx, {
          orderId: input.orderId,
          userId: input.changedBy,
          reason: "ביטול הזמנה",
        });
      }
      if (existing.status === "CANCELLED" && input.status !== "CANCELLED") {
        await reapplyOrderDoctorParts(tx, {
          orderId: input.orderId,
          userId: input.changedBy,
          reason: "חידוש הזמנה",
        });
      }

      if (shouldBillOrderOnStatusTransition(existing.status, input.status)) {
        billedResult = await ensureOrderWorkCharge(tx, {
          orderId: existing.id,
          serialNumber: existing.serialNumber,
          doctorId: existing.doctorId,
          totalPrice: existing.totalPrice,
          patientName: existing.patient?.name,
          ledgerChargeId:
            "ledgerChargeId" in existing
              ? ((existing as { ledgerChargeId?: string | null }).ledgerChargeId ?? null)
              : null,
          actorId: input.changedBy,
          completedAt: now,
        });
      }
    });

    if (billedResult?.created && billedResult.chargeId && billedResult.amount != null) {
      await auditOrderWorkChargeCreated({
        actorId: input.changedBy,
        orderId: existing.id,
        serialNumber: existing.serialNumber,
        doctorId: existing.doctorId,
        finalPrice: billedResult.amount,
        chargeId: billedResult.chargeId,
        completedAt: now,
      });
    }
  }

  async completeStage(input: CompleteStageInput, currentUser: User): Promise<void> {
    const order = await prisma.order.findUnique({ where: { id: input.orderId } });
    if (!order) throw new AppError("NOT_FOUND", "הזמנה לא נמצאה", 404);
    if (isHeldForLabReview(order.status)) {
      throw new AppError("VALIDATION_ERROR", "לא ניתן להתחיל ייצור לפני אישור המעבדה", 409);
    }

    const completedStages = mapOrder(order).completedStages;
    if (!canCompleteStage(currentUser, input.stage, order.status, completedStages)) {
      throw new AppError("FORBIDDEN", STAGE_COMPLETION_FORBIDDEN_MESSAGE, 403);
    }

    const now = new Date();
    const nextStatus = STAGE_NEXT[input.stage];
    const updatedStages = { ...serializeCompletedStages(completedStages) };
    const isAdmin = isStageCompletionAdmin(currentUser);

    if (isAdmin) {
      // Override: mark all stages up to and including the selected one
      const targetIdx = PRODUCTION_STAGES.findIndex((s) => s.status === input.stage);
      for (let i = 0; i <= targetIdx; i++) {
        const s = PRODUCTION_STAGES[i].status;
        if (!updatedStages[s]) {
          updatedStages[s] = { completedBy: currentUser.id, completedAt: now.toISOString() };
        }
      }
    } else {
      updatedStages[input.stage] = { completedBy: currentUser.id, completedAt: now.toISOString() };
    }

    let billedResult: { chargeId: string | null; created: boolean; amount: number | null } | null = null as { chargeId: string | null; created: boolean; amount: number | null } | null;

    await prisma.$transaction(async (tx) => {
      await tx.order.update({
        where: { id: input.orderId },
        data: {
          completedStages: updatedStages,
          status: nextStatus ?? order.status,
          updatedAt: now,
        },
      });
      if (nextStatus) {
        await tx.orderStatusHistory.create({
          data: {
            orderId: input.orderId,
            status: nextStatus,
            changedBy: currentUser.id,
            notes: isAdmin ? `Override: שלב ${input.stage} הושלם ע״י ניהול` : "שלב הושלם ✓",
          },
        });
      }

      if (nextStatus && shouldBillOrderOnStatusTransition(order.status, nextStatus)) {
        const patient = await tx.patient.findUnique({
          where: { id: order.patientId },
          select: { name: true },
        });
        billedResult = await ensureOrderWorkCharge(tx, {
          orderId: order.id,
          serialNumber: order.serialNumber,
          doctorId: order.doctorId,
          totalPrice: order.totalPrice,
          patientName: patient?.name,
          ledgerChargeId:
            "ledgerChargeId" in order
              ? ((order as { ledgerChargeId?: string | null }).ledgerChargeId ?? null)
              : null,
          actorId: currentUser.id,
          completedAt: now,
        });
      }
    });

    if (billedResult?.created && billedResult.chargeId && billedResult.amount != null) {
      await auditOrderWorkChargeCreated({
        actorId: currentUser.id,
        orderId: order.id,
        serialNumber: order.serialNumber,
        doctorId: order.doctorId,
        finalPrice: billedResult.amount,
        chargeId: billedResult.chargeId,
        completedAt: now,
      });
    }
  }

  /**
   * Admin/Owner only: one-click finish of the production pipeline.
   * Same transition as completing FINISH normally → PACKAGING.
   * Preserves existing worker stage completions; fills missing stages as adminOverride.
   */
  async adminCompleteProduction(
    orderId: string,
    currentUser: User,
  ): Promise<{ previousStatus: OrderStatus; newStatus: OrderStatus; serialNumber: string }> {
    if (!canAdminForceCompleteProduction(currentUser)) {
      throw new AppError("FORBIDDEN", "רק מנהל מערכת יכול לסמן סיום עבודה", 403);
    }

    const order = await prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new AppError("NOT_FOUND", "הזמנה לא נמצאה", 404);
    if (isHeldForLabReview(order.status)) {
      throw new AppError("VALIDATION_ERROR", "לא ניתן להתחיל ייצור לפני אישור המעבדה", 409);
    }

    if (!canForceCompleteOrderProduction(order.status)) {
      throw new AppError(
        "VALIDATION_ERROR",
        "העבודה כבר הסתיימה או אינה פעילה בייצור",
        409,
      );
    }

    const previousStatus = order.status as OrderStatus;
    const newStatus: OrderStatus = STAGE_NEXT.FINISH ?? "PACKAGING";
    const now = new Date();
    const completedStages = mapOrder(order).completedStages;
    const updatedStages = { ...serializeCompletedStages(completedStages) };
    const finishIdx = PRODUCTION_STAGES.findIndex((s) => s.status === "FINISH");

    for (let i = 0; i <= finishIdx; i++) {
      const s = PRODUCTION_STAGES[i].status;
      if (!updatedStages[s]) {
        updatedStages[s] = {
          completedBy: currentUser.id,
          completedAt: now.toISOString(),
          adminOverride: true,
        };
      }
    }

    let billedResult: { chargeId: string | null; created: boolean; amount: number | null } | null = null as { chargeId: string | null; created: boolean; amount: number | null } | null;

    await prisma.$transaction(async (tx) => {
      // Re-read + lock so concurrent "סיום עבודה" cannot double-bill.
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      const fresh = await tx.order.findUnique({ where: { id: orderId } });
      if (!fresh) throw new AppError("NOT_FOUND", "הזמנה לא נמצאה", 404);
      if (!canForceCompleteOrderProduction(fresh.status)) {
        throw new AppError(
          "VALIDATION_ERROR",
          "העבודה כבר הסתיימה או אינה פעילה בייצור",
          409,
        );
      }
      const freshPrevious = fresh.status as OrderStatus;

      await tx.order.update({
        where: { id: orderId },
        data: {
          completedStages: updatedStages,
          status: newStatus,
          updatedAt: now,
        },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId,
          status: newStatus,
          changedBy: currentUser.id,
          notes: "העבודה סומנה כהושלמה על ידי מנהל",
        },
      });

      if (shouldBillOrderOnStatusTransition(freshPrevious, newStatus)) {
        const patient = await tx.patient.findUnique({
          where: { id: fresh.patientId },
          select: { name: true },
        });
        billedResult = await ensureOrderWorkCharge(tx, {
          orderId: fresh.id,
          serialNumber: fresh.serialNumber,
          doctorId: fresh.doctorId,
          totalPrice: fresh.totalPrice,
          patientName: patient?.name,
          ledgerChargeId:
            "ledgerChargeId" in fresh
              ? ((fresh as { ledgerChargeId?: string | null }).ledgerChargeId ?? null)
              : null,
          actorId: currentUser.id,
          completedAt: now,
        });
      }
    });

    await writeAuditLog({
      userId: currentUser.id,
      action: "ORDER_ADMIN_COMPLETE_PRODUCTION",
      entityType: "Order",
      entityId: orderId,
      details: {
        orderId,
        serialNumber: order.serialNumber,
        performedBy: currentUser.id,
        performedAt: now.toISOString(),
        previousStatus,
        previousProductionStatus: previousStatus,
        newStatus,
        newProductionStatus: newStatus,
        adminOverride: true,
        ledgerChargeId: billedResult?.chargeId ?? null,
        ledgerChargeCreated: billedResult?.created ?? false,
      },
    });

    if (billedResult?.created && billedResult.chargeId && billedResult.amount != null) {
      await auditOrderWorkChargeCreated({
        actorId: currentUser.id,
        orderId: order.id,
        serialNumber: order.serialNumber,
        doctorId: order.doctorId,
        finalPrice: billedResult.amount,
        chargeId: billedResult.chargeId,
        completedAt: now,
      });
    }

    return { previousStatus, newStatus, serialNumber: order.serialNumber };
  }

  async undoStage(input: UndoStageInput, currentUser: User): Promise<void> {
    const order = await prisma.order.findUnique({ where: { id: input.orderId } });
    if (!order) throw new AppError("NOT_FOUND", "הזמנה לא נמצאה", 404);
    if (isHeldForLabReview(order.status)) {
      throw new AppError("VALIDATION_ERROR", "לא ניתן לשנות שלבי ייצור לפני אישור המעבדה", 409);
    }

    const completedStages = mapOrder(order).completedStages;
    if (!canUndoStage(currentUser, input.stage, completedStages, order.status)) {
      throw new AppError("FORBIDDEN", "אין הרשאה לבטל שלב זה", 403);
    }

    const now = new Date();
    const rest = { ...serializeCompletedStages(completedStages) };
    const isAdmin = isStageCompletionAdmin(currentUser);
    const targetIdx = PRODUCTION_STAGES.findIndex((s) => s.status === input.stage);

    if (isAdmin && targetIdx >= 0) {
      // Reopen: clear this stage and all subsequent completions
      for (let i = targetIdx; i < PRODUCTION_STAGES.length; i++) {
        delete rest[PRODUCTION_STAGES[i].status];
      }
    } else {
      delete rest[input.stage];
    }

    await prisma.$transaction([
      prisma.order.update({
        where: { id: input.orderId },
        data: {
          completedStages: rest,
          status: input.stage,
          updatedAt: now,
        },
      }),
      prisma.orderStatusHistory.create({
        data: {
          orderId: input.orderId,
          status: input.stage,
          changedBy: currentUser.id,
          notes: isAdmin ? `Override: פתיחה מחדש של שלב ${input.stage}` : "ביטול סימון שלב",
        },
      }),
    ]);
  }

  async addOrderFile(
    orderId: string,
    userId: string,
    file: {
      fileName: string;
      fileType: OrderFile["fileType"];
      fileSize?: number;
      notes?: string;
      mimeType: string;
      buffer: Buffer;
    },
    options?: {
      folderId?: string;
      uploadSlotId?: string | null;
      category?: OrderFileCategory;
      slotKey?: OrderFileSlotKey | string;
      versionKey?: string;
      /** When a current file exists for versionKey — required to proceed. */
      versionMode?: "new_version" | "replace";
    },
  ): Promise<OrderFile> {
    const now = new Date();
    const order = await prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new AppError("NOT_FOUND", "הזמנה לא נמצאה", 404);

    const slotFromNotes = parseSlotFromNotes(file.notes);
    const routing = routingFromUploadSlot(
      options?.uploadSlotId ?? slotFromNotes,
      file.fileName,
    );
    const category = (options?.category ?? routing.category) as OrderFileCategory;
    const slotKey = String(options?.slotKey ?? (options?.category ? "General" : routing.slotKey));
    const versionKey =
      options?.versionKey ??
      (options?.category && !options?.uploadSlotId
        ? `${category}:${slotKey}:${file.fileName}`
        : routing.versionKey);

    const current = versionKey
      ? await prisma.orderFile.findFirst({
          where: { orderId, versionKey, isCurrent: true },
          orderBy: { version: "desc" },
        })
      : null;

    // Same logical file (versionKey) already current → ask replace vs new version
    if (current && !options?.versionMode) {
      throw new AppError("CONFLICT", "כבר קיים קובץ עם אותו שם", 409, {
        code: "FILE_VERSION_CONFLICT",
        existing: {
          id: current.id,
          fileName: current.fileName,
          version: current.version,
          category: current.category,
          slotKey: current.slotKey,
          uploadedAt: current.uploadedAt,
        },
      });
    }

    const nextVersion = current ? current.version + 1 : 1;
    const recordId = crypto.randomUUID();
    const storagePath = buildStructuredOrderFilePath({
      serialNumber: order.serialNumber,
      category,
      slotKey: slotKey as OrderFileSlotKey,
      version: nextVersion,
      fileName: file.fileName,
    });

    if (!file.buffer?.length) {
      throw new AppError("UPLOAD_ERROR", "תוכן הקובץ ריק — ההעלאה ל־Storage נכשלה", 400);
    }

    console.info("[addOrderFile] uploading to storage", {
      orderId,
      storagePath,
      category,
      slotKey,
      versionKey,
      bytes: file.buffer.length,
    });

    await uploadFile(STORAGE_BUCKETS.ORDER_FILES, storagePath, file.buffer, file.mimeType);

    return prisma.$transaction(async (tx) => {
      if (current) {
        await tx.orderFile.update({
          where: { id: current.id },
          data: { isCurrent: false },
        });
      }

      const created = await tx.orderFile.create({
        data: {
          id: recordId,
          orderId,
          fileName: file.fileName,
          fileType: file.fileType,
          fileSize: file.fileSize ?? file.buffer.length,
          storagePath,
          bucket: STORAGE_BUCKETS.ORDER_FILES,
          mimeType: file.mimeType,
          uploadedBy: userId,
          notes: file.notes ?? null,
          category,
          slotKey,
          versionKey,
          version: nextVersion,
          isCurrent: true,
          replacesId: current?.id ?? null,
        },
      });

      // Keep DRAFT orders in draft until finalize; only advance real orders.
      if (order.status === "RECEIVED" || order.status === "FILES_ATTACHED") {
        if (order.status === "RECEIVED") {
          await tx.orderStatusHistory.create({
            data: {
              orderId,
              status: "FILES_ATTACHED",
              changedBy: userId,
              notes: `צורף: ${file.fileName} → ${category}/${slotKey}`,
            },
          });
        }

        await tx.order.update({
          where: { id: orderId },
          data: { status: "DESIGN", updatedAt: now },
        });
        await tx.orderStatusHistory.create({
          data: {
            orderId,
            status: "DESIGN",
            changedBy: userId,
            notes: "התחלת ייצור — עיצוב",
          },
        });
      }

      const uploader = await tx.user.findUnique({
        where: { id: userId },
        select: { name: true },
      });
      return mapOrderFile(created, uploader?.name);
    });
  }

  previewDeliveryNote(): string {
    return generateDeliveryNote();
  }

  async createShipment(
    orderId: string,
    deliveryNote: string,
    userId: string,
    courier?: { id?: string; name: string; phone: string },
    signature?: {
      dataUrl: string;
      signerName?: string | null;
      deviceId?: string | null;
      ip?: string | null;
    },
  ): Promise<Shipment> {
    const note = deliveryNote.trim();
    if (!orderId) throw new AppError("VALIDATION_ERROR", "חסר מזהה הזמנה", 400);
    if (!note) throw new AppError("VALIDATION_ERROR", "חסר מספר תעודת משלוח", 400);
    if (!courier?.name?.trim()) {
      throw new AppError("VALIDATION_ERROR", "יש לבחור שליח לפני אישור המשלוח", 400);
    }

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        status: true,
        serialNumber: true,
        doctorId: true,
        totalPrice: true,
        otherWorkKind: true,
        ledgerChargeId: true,
        patient: { select: { name: true } },
        shipment: { select: { id: true } },
      },
    });
    if (!order) throw new AppError("NOT_FOUND", "ההזמנה לא נמצאה", 404);
    if (order.shipment) {
      throw new AppError("VALIDATION_ERROR", "להזמנה זו כבר קיים משלוח", 409);
    }
    if (order.status === "CANCELLED") {
      throw new AppError("VALIDATION_ERROR", "לא ניתן לשלוח הזמנה מבוטלת", 400);
    }

    console.info("[shipment] create:start", {
      orderId,
      deliveryNote: note,
      userId,
      courier: courier.name,
      hasSignature: Boolean(signature?.dataUrl),
    });

    const courierId = await resolveCourierId(courier);

    const now = new Date();
    let created;
    let billedResult: { chargeId: string | null; created: boolean; amount: number | null } | null = null as { chargeId: string | null; created: boolean; amount: number | null } | null;
    try {
      created = await prisma.$transaction(async (tx) => {
        const shipment = await tx.shipment.create({
          data: {
            orderId,
            deliveryNote: note,
            packagedBy: userId,
            packagedAt: now,
            shippedAt: now,
            courierName: courier.name.trim(),
            courierPhone: courier.phone?.trim() || null,
            courierId,
          },
        });

        await tx.order.update({
          where: { id: orderId },
          data: { status: "SHIPPED", updatedAt: now },
        });
        await tx.payment.updateMany({
          where: { orderId },
          data: { deliveryNote: note },
        });
        await tx.orderStatusHistory.create({
          data: {
            orderId,
            status: "SHIPPED",
            changedBy: userId,
            notes: `משלוח: ${note}`,
          },
        });

        if (shouldBillOrderOnStatusTransition(order.status, "SHIPPED")) {
          billedResult = await ensureOrderWorkCharge(tx, {
            orderId: order.id,
            serialNumber: order.serialNumber,
            doctorId: order.doctorId,
            totalPrice: order.totalPrice,
            patientName: order.patient?.name,
            ledgerChargeId: order.ledgerChargeId,
            actorId: userId,
            completedAt: now,
          });
        }

        return shipment;
      });
    } catch (error) {
      console.error("[shipment] create:db-failed", { orderId, deliveryNote: note, error });
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const target = Array.isArray(error.meta?.target)
          ? error.meta.target.join(",")
          : String(error.meta?.target ?? "");
        if (target.includes("orderId")) {
          throw new AppError("VALIDATION_ERROR", "להזמנה זו כבר קיים משלוח", 409, error.meta);
        }
        if (target.includes("deliveryNote")) {
          throw new AppError(
            "VALIDATION_ERROR",
            "מספר תעודת המשלוח כבר בשימוש — הפקו תעודה מחדש",
            409,
            error.meta,
          );
        }
        throw new AppError("VALIDATION_ERROR", "הרשומה כבר קיימת במערכת", 409, error.meta);
      }
      throw error;
    }

    console.info("[shipment] create:db-ok", { shipmentId: created.id, orderId, status: "SHIPPED" });

    if (billedResult?.created && billedResult.chargeId && billedResult.amount != null) {
      await auditOrderWorkChargeCreated({
        actorId: userId,
        orderId: order.id,
        serialNumber: order.serialNumber,
        doctorId: order.doctorId,
        finalPrice: billedResult.amount,
        chargeId: billedResult.chargeId,
        completedAt: now,
      });
    }

    await writeAuditLog({
      userId,
      action: "SHIPMENT_CREATE",
      entityType: "Shipment",
      entityId: created.id,
      details: {
        orderId,
        serialNumber: order.serialNumber,
        deliveryNote: note,
        courierName: courier.name,
        hasSignature: Boolean(signature?.dataUrl),
      },
    });
    console.info("[shipment] create:audit-ok", { shipmentId: created.id });

    try {
      const full = await prisma.order.findUnique({
        where: { id: orderId },
        include: { doctor: true, patient: true },
      });
      if (full) {
        await this.syncOrderCompletionToCalendar(mapOrder(full), userId, {
          doctorName: full.doctor?.name,
          patientName: full.patient?.name,
          deliveryAt: created.shippedAt ?? now,
        });
      }
    } catch (calErr) {
      console.error("[shipment] calendar-sync-failed", calErr);
    }

    if (signature?.dataUrl) {
      try {
        console.info("[shipment] create:signature-start", { shipmentId: created.id });
        const withSig = await this.setShipmentSignature(created.id, userId, signature, "add");
        console.info("[shipment] create:signature-ok", { shipmentId: created.id });
        return withSig;
      } catch (sigError) {
        // Signature is optional — never block a successful shipment confirmation.
        console.error("[shipment] create:signature-failed", {
          shipmentId: created.id,
          error: sigError instanceof Error ? sigError.message : sigError,
        });
        return await mapShipment(created);
      }
    }

    const mapped = await mapShipment(created);
    console.info("[shipment] create:done", { shipmentId: mapped.id });
    return mapped;
  }

  async setShipmentSignature(
    shipmentId: string,
    userId: string,
    signature: {
      dataUrl: string;
      signerName?: string | null;
      deviceId?: string | null;
      ip?: string | null;
    },
    mode: "add" | "replace" = "add",
  ): Promise<Shipment> {
    const existing = await prisma.shipment.findUnique({ where: { id: shipmentId } });
    if (!existing) throw new AppError("NOT_FOUND", "משלוח לא נמצא", 404);
    if (existing.lockedAt) {
      throw new AppError("FORBIDDEN", "המשלוח נעול — לא ניתן לשנות חתימה", 403);
    }

    const { storeShipmentSignaturePng, removeShipmentSignaturePng } = await import(
      "@/lib/shipping/signature-storage"
    );
    const { writeAuditLog } = await import("@/lib/audit-log");

    if (existing.recipientSignaturePath) {
      await removeShipmentSignaturePng(existing.recipientSignaturePath);
    }

    const path = await storeShipmentSignaturePng(shipmentId, signature.dataUrl);
    const signer = await prisma.user.findUnique({
      where: { id: userId },
      select: { name: true },
    });
    const now = new Date();
    const updated = await prisma.shipment.update({
      where: { id: shipmentId },
      data: {
        recipientSignaturePath: path,
        recipientSignedAt: now,
        recipientSignerName: signature.signerName?.trim() || signer?.name || null,
        recipientSignerUserId: userId,
        recipientSignatureIp: signature.ip ?? null,
        recipientSignatureDeviceId: signature.deviceId ?? null,
      },
    });

    await writeAuditLog({
      userId,
      action: mode === "replace" || existing.recipientSignaturePath
        ? "SHIPMENT_SIGNATURE_REPLACE"
        : "SHIPMENT_SIGNATURE_ADD",
      entityType: "Shipment",
      entityId: shipmentId,
      details: {
        deliveryNote: updated.deliveryNote,
        signerName: updated.recipientSignerName,
        ip: signature.ip,
        deviceId: signature.deviceId,
      },
    });

    return await mapShipment(updated);
  }

  /**
   * Admin/Owner bulk-add: apply one signature PNG to many unsigned shipments.
   * Never overwrites an existing signature. Partial failures returned per id.
   */
  async bulkAddShipmentSignatures(
    shipmentIds: string[],
    userId: string,
    signature: {
      dataUrl: string;
      signerName?: string | null;
      deviceId?: string | null;
      ip?: string | null;
    },
  ): Promise<{
    succeeded: Array<{ id: string; deliveryNote: string }>;
    failed: Array<{ id: string; deliveryNote: string | null; reason: string }>;
  }> {
    const uniqueIds = [...new Set(shipmentIds.map((id) => id.trim()).filter(Boolean))];
    if (uniqueIds.length === 0) {
      throw new AppError("VALIDATION_ERROR", "לא נבחרו משלוחים", 400);
    }
    if (!signature.dataUrl?.trim()) {
      throw new AppError("VALIDATION_ERROR", "חסרה תמונת חתימה", 400);
    }

    const { storeShipmentSignaturePng } = await import("@/lib/shipping/signature-storage");
    const { writeAuditLog } = await import("@/lib/audit-log");

    const signer = await prisma.user.findUnique({
      where: { id: userId },
      select: { name: true },
    });
    const signedAt = new Date();
    const signerName = signature.signerName?.trim() || signer?.name || null;

    const succeeded: Array<{ id: string; deliveryNote: string }> = [];
    const failed: Array<{ id: string; deliveryNote: string | null; reason: string }> = [];

    for (const shipmentId of uniqueIds) {
      try {
        const existing = await prisma.shipment.findUnique({ where: { id: shipmentId } });
        if (!existing) {
          failed.push({ id: shipmentId, deliveryNote: null, reason: "משלוח לא נמצא" });
          continue;
        }
        if (existing.lockedAt) {
          failed.push({
            id: shipmentId,
            deliveryNote: existing.deliveryNote,
            reason: "המשלוח נעול",
          });
          continue;
        }
        if (existing.recipientSignaturePath || existing.recipientSignedAt) {
          failed.push({
            id: shipmentId,
            deliveryNote: existing.deliveryNote,
            reason: "כבר קיימת חתימה",
          });
          continue;
        }

        const path = await storeShipmentSignaturePng(shipmentId, signature.dataUrl);
        const updated = await prisma.shipment.update({
          where: { id: shipmentId },
          data: {
            recipientSignaturePath: path,
            recipientSignedAt: signedAt,
            recipientSignerName: signerName,
            recipientSignerUserId: userId,
            recipientSignatureIp: signature.ip ?? null,
            recipientSignatureDeviceId: signature.deviceId ?? null,
          },
        });

        await writeAuditLog({
          userId,
          action: "SHIPMENT_SIGNATURE_ADD",
          entityType: "Shipment",
          entityId: shipmentId,
          details: {
            deliveryNote: updated.deliveryNote,
            signerName: updated.recipientSignerName,
            bulk: true,
            ip: signature.ip,
            deviceId: signature.deviceId,
          },
        });

        succeeded.push({ id: shipmentId, deliveryNote: updated.deliveryNote });
      } catch (err) {
        failed.push({
          id: shipmentId,
          deliveryNote: null,
          reason: err instanceof Error ? err.message : "שגיאה בשמירה",
        });
      }
    }

    await writeAuditLog({
      userId,
      action: "SHIPMENT_SIGNATURE_BULK",
      entityType: "Shipment",
      entityId: "bulk",
      details: {
        performedBy: userId,
        performedAt: signedAt.toISOString(),
        shipmentCount: uniqueIds.length,
        succeededCount: succeeded.length,
        failedCount: failed.length,
        shipmentIds: uniqueIds,
        succeededIds: succeeded.map((s) => s.id),
        failed: failed.map((f) => ({ id: f.id, deliveryNote: f.deliveryNote, reason: f.reason })),
        signerName,
        ip: signature.ip,
        deviceId: signature.deviceId,
      },
    });

    return { succeeded, failed };
  }

  async deleteShipmentSignature(shipmentId: string, userId: string): Promise<Shipment> {
    const existing = await prisma.shipment.findUnique({ where: { id: shipmentId } });
    if (!existing) throw new AppError("NOT_FOUND", "משלוח לא נמצא", 404);
    if (existing.lockedAt) {
      throw new AppError("FORBIDDEN", "המשלוח נעול — לא ניתן למחוק חתימה", 403);
    }

    const { removeShipmentSignaturePng } = await import("@/lib/shipping/signature-storage");
    const { writeAuditLog } = await import("@/lib/audit-log");

    await removeShipmentSignaturePng(existing.recipientSignaturePath);
    const updated = await prisma.shipment.update({
      where: { id: shipmentId },
      data: {
        recipientSignaturePath: null,
        recipientSignedAt: null,
        recipientSignerName: null,
        recipientSignerUserId: null,
        recipientSignatureIp: null,
        recipientSignatureDeviceId: null,
      },
    });

    await writeAuditLog({
      userId,
      action: "SHIPMENT_SIGNATURE_DELETE",
      entityType: "Shipment",
      entityId: shipmentId,
      details: { deliveryNote: updated.deliveryNote },
    });

    return await mapShipment(updated);
  }

  async lockShipment(shipmentId: string, userId: string): Promise<Shipment> {
    const existing = await prisma.shipment.findUnique({ where: { id: shipmentId } });
    if (!existing) throw new AppError("NOT_FOUND", "משלוח לא נמצא", 404);
    if (existing.lockedAt) return await mapShipment(existing);

    const { writeAuditLog } = await import("@/lib/audit-log");
    const updated = await prisma.shipment.update({
      where: { id: shipmentId },
      data: { lockedAt: new Date() },
    });
    await writeAuditLog({
      userId,
      action: "SHIPMENT_LOCK",
      entityType: "Shipment",
      entityId: shipmentId,
      details: { deliveryNote: updated.deliveryNote },
    });
    return await mapShipment(updated);
  }

  async logShipmentSignatureView(shipmentId: string, userId: string): Promise<void> {
    const { writeAuditLog } = await import("@/lib/audit-log");
    await writeAuditLog({
      userId,
      action: "SHIPMENT_SIGNATURE_VIEW",
      entityType: "Shipment",
      entityId: shipmentId,
    });
  }

  async addInventoryMovement(mov: Omit<InventoryMovement, "id" | "createdAt">): Promise<void> {
    const now = new Date();
    const affectsQuantity = mov.type === "IN" || mov.type === "OUT" || mov.type === "ADJUSTMENT";
    await prisma.$transaction(async (tx) => {
      await tx.inventoryMovement.create({ data: { ...mov, createdAt: now } });
      if (!affectsQuantity) return;
      const item = await tx.inventoryItem.findUnique({ where: { id: mov.itemId } });
      if (!item) throw new AppError("NOT_FOUND", "פריט מלאי לא נמצא", 404);
      const newQty = Math.max(0, item.quantity + mov.quantity);
      const newCost = mov.type === "IN" && mov.quantity > 0 ? mov.unitCost : item.purchaseCost;
      await tx.inventoryItem.update({
        where: { id: mov.itemId },
        data: { quantity: newQty, purchaseCost: newCost, updatedAt: now },
      });
    });
  }

  async addInventoryItem(
    item: Omit<InventoryItem, "id" | "createdAt" | "updatedAt">,
    performedBy: string,
    initialCost?: number,
    imageFile?: { buffer: Buffer; fileName: string; mimeType: string },
  ): Promise<InventoryItem> {
    const now = new Date();
    return prisma.$transaction(async (tx) => {
      let storagePath: string | null = null;
      let imageUrl: string | null = item.imageUrl ?? null;

      const created = await tx.inventoryItem.create({
        data: {
          inventoryType: item.inventoryType,
          name: item.name,
          barcode: item.barcode,
          description: item.description,
          imageUrl,
          purchaseCost: item.purchaseCost,
          quantity: item.quantity,
          minQuantity: item.minQuantity,
          unit: item.unit,
          location: item.location,
          isActive: item.isActive,
        },
      });

      if (imageFile) {
        storagePath = buildInventoryImagePath(created.id, imageFile.fileName);
        await uploadFile(STORAGE_BUCKETS.INVENTORY_IMAGES, storagePath, imageFile.buffer, imageFile.mimeType);
        await tx.inventoryItem.update({
          where: { id: created.id },
          data: { storagePath, imageUrl: storagePath },
        });
      }

      if (item.quantity > 0) {
        await tx.inventoryMovement.create({
          data: {
            itemId: created.id,
            quantity: item.quantity,
            type: "IN",
            unitCost: initialCost ?? item.purchaseCost,
            notes: "מלאי ראשוני",
            performedBy,
          },
        });
      }

      return mapInventoryItem(
        await tx.inventoryItem.findUniqueOrThrow({ where: { id: created.id } }),
      );
    });
  }

  async updateInventoryItem(id: string, updates: Partial<InventoryItem>, performedBy?: string): Promise<void> {
    await prisma.inventoryItem.update({
      where: { id },
      data: { ...updates, updatedAt: new Date() },
    });
    if (performedBy) {
      await prisma.inventoryMovement.create({
        data: {
          itemId: id,
          quantity: 0,
          type: "EDIT",
          unitCost: 0,
          notes: "עריכת פרטי פריט",
          performedBy,
        },
      });
      await writeAuditLog({
        userId: performedBy,
        action: "INVENTORY_EDIT",
        entityType: "InventoryItem",
        entityId: id,
        details: updates as Record<string, unknown>,
      });
    }
  }

  async addInventoryCategory(name: string, color: string): Promise<InventoryCategory> {
    const id = `${name.toUpperCase().replace(/\s+/g, "_").slice(0, 20)}_${Date.now().toString(36)}`;
    return mapInventoryCategory(
      await prisma.inventoryCategory.create({
        data: { id, name, color, isSystem: false },
      }),
    );
  }

  async listSplintTypes(): Promise<SplintType[]> {
    await ensureDefaultSplintTypes();
    const rows = await prisma.splintType.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    });
    return rows.map(mapSplintType);
  }

  async createSplintType(input: {
    name: string;
    code?: string;
    sortOrder?: number;
  }): Promise<SplintType> {
    const name = cleanSplintDisplayName(input.name);
    if (!name) throw new AppError("VALIDATION_ERROR", "שם סוג סד נדרש", 400);
    const code =
      input.code?.trim().toUpperCase().replace(/\s+/g, "_") ||
      `CUSTOM_${Date.now().toString(36).toUpperCase()}`;
    const maxSort = await prisma.splintType.aggregate({ _max: { sortOrder: true } });
    const row = await prisma.splintType.create({
      data: {
        name,
        code,
        sortOrder: input.sortOrder ?? (maxSort._max.sortOrder ?? 0) + 10,
        isActive: true,
        isSystem: false,
      },
    });
    return mapSplintType(row);
  }

  async updateSplintType(input: {
    id: string;
    name?: string;
    isActive?: boolean;
    sortOrder?: number;
  }): Promise<SplintType> {
    const existing = await prisma.splintType.findUnique({ where: { id: input.id } });
    if (!existing) throw new AppError("NOT_FOUND", "סוג סד לא נמצא", 404);
    const nextName =
      input.name !== undefined ? cleanSplintDisplayName(input.name) : undefined;
    if (input.name !== undefined && !nextName) {
      throw new AppError("VALIDATION_ERROR", "שם סוג סד נדרש", 400);
    }
    const row = await prisma.splintType.update({
      where: { id: input.id },
      data: {
        name: nextName,
        isActive: input.isActive,
        sortOrder: input.sortOrder,
      },
    });
    return mapSplintType(row);
  }

  async reorderSplintTypes(orderedIds: string[]): Promise<SplintType[]> {
    await prisma.$transaction(
      orderedIds.map((id, index) =>
        prisma.splintType.update({
          where: { id },
          data: { sortOrder: (index + 1) * 10 },
        }),
      ),
    );
    return this.listSplintTypes();
  }

  async deleteSplintType(id: string): Promise<{ archived: boolean }> {
    const existing = await prisma.splintType.findUnique({ where: { id } });
    if (!existing) throw new AppError("NOT_FOUND", "סוג סד לא נמצא", 404);
    const inUse = await prisma.order.count({
      where: {
        OR: [{ splintTypeId: id }, { splintTypeIds: { has: id } }],
      },
    });
    if (inUse > 0 || existing.isSystem) {
      await prisma.splintType.update({
        where: { id },
        data: { isActive: false },
      });
      return { archived: true };
    }
    await prisma.splintType.delete({ where: { id } });
    return { archived: false };
  }

  async listOrderCatalog(category?: OrderCatalogCategory): Promise<OrderCatalogOption[]> {
    await ensureDefaultOrderCatalog();
    const rows = await prisma.orderCatalogOption.findMany({
      where: category ? { category } : undefined,
      orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { label: "asc" }],
    });
    const mapped = rows.map(mapOrderCatalogOption);
    await signCatalogImages(mapped);
    return mapped;
  }

  async createOrderCatalogOption(input: {
    category: OrderCatalogCategory;
    label: string;
    code?: string;
    color?: string | null;
    group?: string | null;
    sortOrder?: number;
    description?: string | null;
  }): Promise<OrderCatalogOption> {
    const label = input.label.trim();
    if (!label) throw new AppError("VALIDATION_ERROR", "שם האפשרות נדרש", 400);
    let code = (input.code?.trim() || slugifyCatalogCode(label)).toUpperCase();
    const existing = await prisma.orderCatalogOption.findUnique({
      where: { category_code: { category: input.category, code } },
    });
    if (existing) code = `${code}_${Date.now().toString(36).toUpperCase()}`;
    const maxSort = await prisma.orderCatalogOption.aggregate({
      where: { category: input.category },
      _max: { sortOrder: true },
    });
    const row = await prisma.orderCatalogOption.create({
      data: {
        category: input.category,
        code,
        label,
        color: input.color ?? null,
        group: input.group ?? null,
        description: input.description?.trim() || null,
        sortOrder: input.sortOrder ?? (maxSort._max.sortOrder ?? 0) + 10,
        isActive: true,
        isSystem: false,
      },
    });
    return mapOrderCatalogOption(row);
  }

  /**
   * Add an option to a production pick-list. Gallery lists require an image; designers are name-only.
   * The image is uploaded first and the row is created only after a successful upload; if the insert
   * fails the uploaded object is removed, so a failure never leaves a half-created option.
   */
  async createProductionPickOption(input: {
    category: OrderCatalogCategory;
    label: string;
    file: { buffer: Buffer; mimeType: string; fileName: string } | null;
  }): Promise<OrderCatalogOption> {
    if (!isProductionPickCategory(input.category)) {
      throw new AppError("VALIDATION_ERROR", "קטגוריה לא נתמכת", 400);
    }
    const label = input.label.trim().replace(/\s+/g, " ");
    if (!label) throw new AppError("VALIDATION_ERROR", "יש להזין שם", 400);
    if (label.length > PRODUCTION_PICK_LABEL_MAX) throw new AppError("VALIDATION_ERROR", "השם ארוך מדי", 400);
    const needsImage = pickCategoryRequiresImage(input.category);
    if (needsImage && !input.file) throw new AppError("VALIDATION_ERROR", "יש לבחור תמונה", 400);
    if (!needsImage && input.file) throw new AppError("VALIDATION_ERROR", "ברשימה זו נשמר שם בלבד", 400);
    let ext: string | null = null;
    if (input.file) {
      ext = CATALOG_IMAGE_TYPES[input.file.mimeType] ?? null;
      if (!ext) throw new AppError("VALIDATION_ERROR", "יש להעלות תמונה מסוג JPG, PNG או WEBP", 400);
      if (input.file.buffer.byteLength === 0) throw new AppError("VALIDATION_ERROR", "קובץ התמונה ריק", 400);
      if (input.file.buffer.byteLength > CATALOG_IMAGE_MAX_BYTES) {
        throw new AppError("VALIDATION_ERROR", "גודל התמונה מוגבל ל-4MB", 400);
      }
    }

    const normalized = normalizeCatalogLabel(label);
    const siblings = await prisma.orderCatalogOption.findMany({
      where: { category: input.category },
      select: { label: true, isActive: true },
    });
    const clash = siblings.find((o) => normalizeCatalogLabel(o.label) === normalized);
    if (clash) {
      throw new AppError(
        "CONFLICT",
        clash.isActive ? `«${clash.label}» כבר קיים ברשימה` : `«${clash.label}» כבר קיים ברשימה (מוסתר) — ניתן להציג אותו דרך «ניהול»`,
        409,
      );
    }

    let code = slugifyCatalogCode(label).toUpperCase();
    if (await prisma.orderCatalogOption.findUnique({ where: { category_code: { category: input.category, code } } })) {
      code = `${code}_${Date.now().toString(36).toUpperCase()}`;
    }
    const maxSort = await prisma.orderCatalogOption.aggregate({
      where: { category: input.category },
      _max: { sortOrder: true },
    });

    const id = `c${randomUUID().replace(/-/g, "")}`;
    const imagePath = input.file ? buildInventoryImagePath(`catalog/${id}`, `${Date.now()}.${ext}`) : null;
    if (input.file && imagePath) {
      await uploadFile(STORAGE_BUCKETS.INVENTORY_IMAGES, imagePath, input.file.buffer, input.file.mimeType);
    }
    try {
      const row = await prisma.orderCatalogOption.create({
        data: {
          id,
          category: input.category,
          code,
          label,
          imagePath,
          sortOrder: (maxSort._max.sortOrder ?? 0) + 10,
          isActive: true,
          isSystem: false,
        },
      });
      const mapped = mapOrderCatalogOption(row);
      await signCatalogImages([mapped]);
      return mapped;
    } catch (error) {
      if (imagePath) await deleteFile(STORAGE_BUCKETS.INVENTORY_IMAGES, imagePath).catch(() => undefined);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new AppError("CONFLICT", `«${label}» כבר קיים ברשימה`, 409);
      }
      throw error;
    }
  }

  /** Attach (or clear) an image on a catalog option. Old object is left in Storage for history. */
  async setOrderCatalogOptionImage(
    id: string,
    file: { buffer: Buffer; mimeType: string; fileName: string } | null,
  ): Promise<OrderCatalogOption> {
    const existing = await prisma.orderCatalogOption.findUnique({ where: { id } });
    if (!existing) throw new AppError("NOT_FOUND", "אפשרות לא נמצאה", 404);
    let imagePath: string | null = null;
    if (file) {
      if (!file.mimeType.startsWith("image/")) {
        throw new AppError("VALIDATION_ERROR", "יש להעלות קובץ תמונה", 400);
      }
      if (file.buffer.byteLength > 5 * 1024 * 1024) {
        throw new AppError("VALIDATION_ERROR", "גודל התמונה מוגבל ל-5MB", 400);
      }
      const ext = (file.fileName.split(".").pop() || "jpg").replace(/[^a-z0-9]/gi, "").slice(0, 5) || "jpg";
      imagePath = buildInventoryImagePath(`catalog/${id}`, `${Date.now()}.${ext}`);
      await uploadFile(STORAGE_BUCKETS.INVENTORY_IMAGES, imagePath, file.buffer, file.mimeType);
    }
    const row = await prisma.orderCatalogOption.update({ where: { id }, data: { imagePath } });
    return mapOrderCatalogOption(row);
  }

  async updateOrderCatalogOption(input: {
    id: string;
    label?: string;
    color?: string | null;
    group?: string | null;
    isActive?: boolean;
    sortOrder?: number;
    description?: string | null;
  }): Promise<OrderCatalogOption> {
    const existing = await prisma.orderCatalogOption.findUnique({ where: { id: input.id } });
    if (!existing) throw new AppError("NOT_FOUND", "אפשרות לא נמצאה", 404);
    const row = await prisma.orderCatalogOption.update({
      where: { id: input.id },
      data: {
        label: input.label?.trim() || undefined,
        color: input.color !== undefined ? input.color : undefined,
        group: input.group !== undefined ? input.group : undefined,
        description: input.description !== undefined ? input.description?.trim() || null : undefined,
        isActive: input.isActive,
        sortOrder: input.sortOrder,
      },
    });
    return mapOrderCatalogOption(row);
  }

  async reorderOrderCatalog(category: OrderCatalogCategory, orderedIds: string[]): Promise<OrderCatalogOption[]> {
    await prisma.$transaction(
      orderedIds.map((id, index) =>
        prisma.orderCatalogOption.update({
          where: { id },
          data: { sortOrder: (index + 1) * 10 },
        }),
      ),
    );
    return this.listOrderCatalog(category);
  }

  async deleteOrderCatalogOption(id: string): Promise<{ archived: boolean }> {
    const existing = await prisma.orderCatalogOption.findUnique({ where: { id } });
    if (!existing) throw new AppError("NOT_FOUND", "אפשרות לא נמצאה", 404);

    let inUse = 0;
    if (existing.category === "MATERIAL") {
      inUse = await prisma.order.count({
        where: { materials: { has: existing.code } },
      });
    } else if (existing.category === "WORK_TYPE") {
      inUse = await prisma.order.count({
        where: { workTypes: { has: existing.code } },
      });
    } else if (existing.category === "SHADE") {
      inUse = await prisma.order.count({ where: { shade: existing.code } });
    } else if (existing.category === "BILLABLE") {
      inUse = await prisma.doctorPrice.count({ where: { catalogOptionId: id } });
    } else {
      inUse = await prisma.orderProductionSelection.count({ where: { optionId: id } });
    }

    if (inUse > 0 || existing.isSystem) {
      await prisma.orderCatalogOption.update({
        where: { id },
        data: { isActive: false },
      });
      return { archived: true };
    }

    await prisma.orderCatalogOption.delete({ where: { id } });
    return { archived: false };
  }

  async listDoctorPrices(doctorId?: string): Promise<DoctorPrice[]> {
    await ensureDefaultOrderCatalog();
    const rows = await prisma.doctorPrice.findMany({
      where: {
        ...(doctorId ? { doctorId } : {}),
        isActive: true,
      },
      include: { catalogOption: { select: { code: true, label: true } } },
      orderBy: { updatedAt: "desc" },
    });
    return rows.map((row) => ({
      id: row.id,
      doctorId: row.doctorId,
      catalogOptionId: row.catalogOptionId,
      price: row.price,
      isActive: row.isActive,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      code: row.catalogOption.code,
      label: row.catalogOption.label,
    }));
  }

  /** Batch upsert doctor price book. Empty/null price removes that row. */
  async saveDoctorPrices(
    doctorId: string,
    items: Array<{ catalogOptionId: string; price: number | null }>,
  ): Promise<DoctorPrice[]> {
    const doctor = await prisma.doctor.findUnique({ where: { id: doctorId } });
    if (!doctor) throw new AppError("NOT_FOUND", "רופא לא נמצא", 404);

    await prisma.$transaction(async (tx) => {
      for (const item of items) {
        const opt = await tx.orderCatalogOption.findUnique({
          where: { id: item.catalogOptionId },
        });
        if (!opt || opt.category !== "BILLABLE") {
          throw new AppError("VALIDATION_ERROR", "פריט מחירון לא תקין", 400);
        }
        if (item.price == null || !Number.isFinite(item.price) || item.price < 0) {
          await tx.doctorPrice.deleteMany({
            where: { doctorId, catalogOptionId: item.catalogOptionId },
          });
          continue;
        }
        await tx.doctorPrice.upsert({
          where: {
            doctorId_catalogOptionId: {
              doctorId,
              catalogOptionId: item.catalogOptionId,
            },
          },
          create: {
            doctorId,
            catalogOptionId: item.catalogOptionId,
            price: item.price,
            isActive: true,
          },
          update: {
            price: item.price,
            isActive: true,
          },
        });
      }
    });

    return this.listDoctorPrices(doctorId);
  }

  async addPayment(payment: Omit<Payment, "id" | "createdAt">): Promise<void> {
    if (payment.type === "ADJUSTMENT") {
      throw new AppError(
        "FORBIDDEN",
        "התאמת מחיר אפשרית רק דרך עריכת חיוב עבודה מאושרת",
        403,
      );
    }
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.payment.create({ data: { ...payment, createdAt: now } });
      if (payment.doctorId) {
        const delta =
          payment.type === "PAYMENT"
            ? payment.amount
            : payment.type === "CHARGE"
              ? -payment.amount
              : 0;
        if (delta !== 0) {
          await tx.doctor.update({
            where: { id: payment.doctorId },
            data: {
              balance: { increment: delta },
              paymentStatus: payment.status,
              updatedAt: now,
            },
          });
        }
      }
    });
  }

  /**
   * ADMIN/OWNER: edit work price from the doctor ledger.
   * - No CHARGE yet → update Order snapshot only (balance unchanged), except a pending-pricing
   *   order that already finished production → its work CHARGE is created now.
   * - CHARGE exists → Order + signed ADJUSTMENT + balance delta + audit (reason required).
   */
  async adminAdjustWorkChargePrice(
    input: {
      orderId: string;
      newPrice: number;
      reason: string;
    },
    actor: User,
  ): Promise<{
    orderId: string;
    serialNumber: string;
    previousPrice: number | null;
    newPrice: number;
    charged: boolean;
    adjustmentId: string | null;
    chargeId: string | null;
  }> {
    if (!canDeleteOrders(actor)) {
      throw new AppError("FORBIDDEN", "רק מנהל מערכת יכול לערוך חיוב בכרטסת", 403);
    }

    const reason = input.reason.trim();
    if (!reason) {
      throw new AppError("VALIDATION_ERROR", "חובה לציין סיבת שינוי", 400);
    }
    if (!Number.isFinite(input.newPrice) || input.newPrice < 0) {
      throw new AppError("VALIDATION_ERROR", "מחיר לא תקין", 400);
    }

    const order = await prisma.order.findUnique({
      where: { id: input.orderId },
      include: { patient: { select: { name: true } } },
    });
    if (!order) throw new AppError("NOT_FOUND", "הזמנה לא נמצאה", 404);
    if (order.status === "DELETED" || order.status === "DRAFT") {
      throw new AppError("VALIDATION_ERROR", "לא ניתן לערוך מחיר להזמנה זו", 400);
    }

    const previousPrice = order.totalPrice;
    let result: {
      charged: boolean;
      adjustmentId: string | null;
      chargeId: string | null;
      previousNet: number | null;
    } = { charged: false, adjustmentId: null, chargeId: null, previousNet: previousPrice };

    await prisma.$transaction(async (tx) => {
      const charge = await findOrderWorkCharge(
        tx,
        order.id,
        "ledgerChargeId" in order
          ? ((order as { ledgerChargeId?: string | null }).ledgerChargeId ?? null)
          : null,
      );

      await tx.order.update({
        where: { id: order.id },
        data: {
          totalPrice: input.newPrice,
          priceManuallyEdited: true,
          ...(input.newPrice === 0 && order.otherWorkKind == null
            ? {}
            : {}),
          updatedAt: new Date(),
        },
      });

      if (!charge) {
        const late = await chargeOrderAfterLatePricing(tx, {
          orderId: order.id,
          serialNumber: order.serialNumber,
          status: order.status,
          doctorId: order.doctorId,
          previousTotalPrice: previousPrice,
          previousOtherWorkKind: order.otherWorkKind,
          newTotalPrice: input.newPrice,
          patientName: order.patient?.name ?? null,
          ledgerChargeId: order.ledgerChargeId,
          actorId: actor.id,
        });
        result = {
          charged: false,
          adjustmentId: null,
          chargeId: late?.created ? late.chargeId : null,
          previousNet: previousPrice,
        };
        return;
      }

      const reconciled = await reconcileOrderWorkChargePrice(tx, {
        orderId: order.id,
        serialNumber: order.serialNumber,
        doctorId: order.doctorId,
        newTotalPrice: input.newPrice,
        ledgerChargeId: charge.id,
        reason,
        patientName: order.patient?.name ?? null,
      });

      result = {
        charged: true,
        adjustmentId: reconciled.adjustmentId,
        chargeId: reconciled.chargeId,
        previousNet: reconciled.previousAmount,
      };
    });

    if (result.charged && result.chargeId && result.previousNet != null && result.adjustmentId) {
      await auditOrderWorkChargePriceAdjust({
        actorId: actor.id,
        orderId: order.id,
        serialNumber: order.serialNumber,
        chargeId: result.chargeId,
        previousAmount: result.previousNet,
        newAmount: input.newPrice,
        reason,
        adjustmentId: result.adjustmentId,
      });
    } else if (!result.charged && result.chargeId) {
      await auditOrderWorkChargeCreated({
        actorId: actor.id,
        orderId: order.id,
        serialNumber: order.serialNumber,
        doctorId: order.doctorId,
        finalPrice: input.newPrice,
        chargeId: result.chargeId,
        completedAt: new Date(),
      });
    } else if (!result.charged) {
      await writeAuditLog({
        userId: actor.id,
        action: "ORDER_PRICE_EDIT_UNBILLED",
        entityType: "Order",
        entityId: order.id,
        details: {
          orderId: order.id,
          orderNumber: order.serialNumber,
          oldPrice: previousPrice,
          newPrice: input.newPrice,
          difference:
            previousPrice != null ? input.newPrice - previousPrice : null,
          reason,
          changedBy: actor.id,
          changedAt: new Date().toISOString(),
          charged: false,
        },
      });
    }

    return {
      orderId: order.id,
      serialNumber: order.serialNumber,
      previousPrice: result.previousNet,
      newPrice: input.newPrice,
      charged: result.charged,
      adjustmentId: result.adjustmentId,
      chargeId: result.chargeId,
    };
  }

  async updateDoctorBalance(doctorId: string, amount: number, status?: PaymentStatus): Promise<void> {
    await prisma.doctor.update({
      where: { id: doctorId },
      data: {
        balance: amount,
        paymentStatus: status,
        updatedAt: new Date(),
      },
    });
  }

  async addUser(user: Omit<User, "id" | "createdAt" | "updatedAt">, actorId?: string): Promise<User> {
    const roles = normalizeUserRoles(user.roles?.length ? user.roles : [user.role]);
    const role = primaryRole(roles);
    assertPasswordPolicy(user.password ?? "");
    const hashed = await hashPassword(user.password);
    let authUserId: string | null = null;
    try {
      authUserId = await createAuthUser(user.email, user.password);
    } catch (error) {
      if (!(error instanceof AppError && error.status === 409)) throw error;
    }

    const created = await prisma.user.create({
      data: {
        username: user.username,
        password: hashed,
        email: user.email,
        name: user.name,
        phone: user.phone,
        role,
        roles,
        authUserId,
        nfcTagId: user.nfcTagId,
        address: user.address,
        salary: user.salary,
        salaryType: user.salaryType,
        hourlyRate: user.hourlyRate,
        color: user.color,
        isActive: user.isActive,
      },
    });

    if (actorId) {
      await writeAuditLog({
        userId: actorId,
        action: "USER_CREATE",
        entityType: "User",
        entityId: created.id,
        details: { username: created.username, roles },
      });
    }

    return mapUser(created);
  }

  async updateUser(id: string, updates: Partial<User> & { password?: string }, actorId?: string): Promise<void> {
    const existing = await prisma.user.findUnique({ where: { id } });
    if (!existing) throw new AppError("NOT_FOUND", "משתמש לא נמצא", 404);

    const data: Record<string, unknown> = { updatedAt: new Date() };
    const auditDetails: Record<string, unknown> = {};

    if (updates.name !== undefined) data.name = updates.name;
    if (updates.username !== undefined) data.username = updates.username;
    if (updates.phone !== undefined) data.phone = updates.phone;
    if (updates.address !== undefined) data.address = updates.address;
    if (updates.color !== undefined) data.color = updates.color;
    if (updates.salary !== undefined) data.salary = updates.salary;
    if (updates.salaryType !== undefined) data.salaryType = updates.salaryType;
    if (updates.hourlyRate !== undefined) data.hourlyRate = updates.hourlyRate;
    if (updates.isActive !== undefined) data.isActive = updates.isActive;
    if (updates.nfcTagId !== undefined) data.nfcTagId = updates.nfcTagId;

    if (updates.financeAccess !== undefined && Boolean(updates.financeAccess) !== existing.financeAccess) {
      const actor = actorId ? await prisma.user.findUnique({ where: { id: actorId } }) : null;
      if (!actor || !canManageFinanceSettings(mapUser(actor))) {
        throw new AppError("FORBIDDEN", "רק מנהל מערכת יכול להעניק הרשאת כספים", 403);
      }
      data.financeAccess = Boolean(updates.financeAccess);
      auditDetails.financeAccess = { from: existing.financeAccess, to: Boolean(updates.financeAccess) };
    }

    if (updates.roles?.length) {
      const roles = normalizeUserRoles(updates.roles);
      data.roles = roles;
      data.role = primaryRole(roles);
      auditDetails.roles = roles;
    }

    if (updates.email && updates.email !== existing.email) {
      data.email = updates.email;
      auditDetails.email = { from: existing.email, to: updates.email };
      if (existing.authUserId) {
        await updateAuthUser(existing.authUserId, { email: updates.email });
      }
      if (actorId) {
        await writeAuditLog({
          userId: actorId,
          action: "EMAIL_CHANGE",
          entityType: "User",
          entityId: id,
          details: auditDetails.email as Record<string, unknown>,
        });
      }
    }

    if (updates.password?.trim()) {
      assertPasswordPolicy(updates.password);
      data.password = await hashPassword(updates.password);
      if (existing.authUserId) {
        await updateAuthUser(existing.authUserId, { password: updates.password });
      } else {
        const authUserId = await createAuthUser(updates.email ?? existing.email, updates.password);
        data.authUserId = authUserId;
      }
      if (actorId) {
        await writeAuditLog({
          userId: actorId,
          action: "PASSWORD_CHANGE",
          entityType: "User",
          entityId: id,
        });
      }
    }

    await prisma.user.update({ where: { id }, data });

    if (actorId) {
      await writeAuditLog({
        userId: actorId,
        action: "USER_UPDATE",
        entityType: "User",
        entityId: id,
        details: auditDetails,
      });
    }
  }

  async addDoctor(input: CreateDoctorInput, actorId?: string): Promise<ReturnType<typeof mapDoctor>> {
    const name = input.name.trim();
    const username = input.username.trim();
    const email = input.email.trim().toLowerCase();
    const password = input.password;

    if (!name) throw new AppError("VALIDATION_ERROR", "שם חובה", 400);
    if (!username) throw new AppError("VALIDATION_ERROR", "שם משתמש חובה", 400);
    if (!email) throw new AppError("VALIDATION_ERROR", "אימייל חובה", 400);
    if (!password?.trim()) throw new AppError("VALIDATION_ERROR", "סיסמה חובה", 400);
    assertPasswordPolicy(password);
    if (input.confirmPassword !== undefined && password !== input.confirmPassword) {
      throw new AppError("VALIDATION_ERROR", "אימות הסיסמה אינו תואם", 400);
    }

    const [byUsername, byEmail] = await Promise.all([
      prisma.user.findFirst({
        where: { username: { equals: username, mode: "insensitive" } },
        select: { username: true },
      }),
      prisma.user.findFirst({
        where: { email: { equals: email, mode: "insensitive" } },
        select: { email: true },
      }),
    ]);
    if (byUsername && byEmail) {
      throw new AppError(
        "VALIDATION_ERROR",
        `שם המשתמש "${username}" והאימייל כבר קיימים במערכת — יש לבחור ערכים אחרים`,
        409,
      );
    }
    if (byUsername) {
      throw new AppError(
        "VALIDATION_ERROR",
        `שם המשתמש "${username}" כבר תפוס — יש לבחור שם משתמש אחר`,
        409,
      );
    }
    if (byEmail) {
      throw new AppError(
        "VALIDATION_ERROR",
        `האימייל "${email}" כבר קיים במערכת — יש לבחור אימייל אחר`,
        409,
      );
    }

    let authUserId: string | null = null;
    try {
      authUserId = await createAuthUser(email, password);
    } catch (error) {
      if (error instanceof AppError && error.status === 409) {
        // Auth user already exists — continue and link if possible below isn't implemented;
        // surface a clear email conflict instead of a generic 500.
        throw new AppError(
          "VALIDATION_ERROR",
          `האימייל "${email}" כבר רשום במערכת ההתחברות — יש לבחור אימייל אחר`,
          409,
        );
      }
      const message = error instanceof Error ? error.message : "";
      if (/already|registered|exists|duplicate/i.test(message)) {
        throw new AppError(
          "VALIDATION_ERROR",
          `האימייל "${email}" כבר רשום במערכת ההתחברות — יש לבחור אימייל אחר`,
          409,
        );
      }
      throw error;
    }

    const hashed = await hashPassword(password);

    const doctor = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          username,
          password: hashed,
          email,
          name,
          phone: input.phone ?? null,
          role: "DOCTOR",
          roles: ["DOCTOR"],
          authUserId,
          address: input.address ?? null,
          isActive: true,
        },
      });

      return tx.doctor.create({
        data: {
          userId: user.id,
          name,
          clinic: input.clinic ?? null,
          phone: input.phone ?? null,
          email,
          address: input.address ?? null,
          balance: 0,
          paymentStatus: "PENDING",
          isActive: true,
        },
      });
    });

    if (actorId) {
      await writeAuditLog({
        userId: actorId,
        action: "DOCTOR_CREATE",
        entityType: "Doctor",
        entityId: doctor.id,
        details: { name, username, email, notes: input.notes ?? null },
      });
    }

    return mapDoctor(doctor);
  }

  async updateDoctor(id: string, input: UpdateDoctorInput, actorId?: string): Promise<ReturnType<typeof mapDoctor>> {
    const existing = await prisma.doctor.findUnique({ where: { id } });
    if (!existing) throw new AppError("NOT_FOUND", "רופא לא נמצא", 404);

    const doctorData: Record<string, unknown> = { updatedAt: new Date() };
    if (input.name !== undefined) doctorData.name = input.name;
    if (input.clinic !== undefined) doctorData.clinic = input.clinic;
    if (input.phone !== undefined) doctorData.phone = input.phone;
    if (input.email !== undefined) doctorData.email = input.email;
    if (input.address !== undefined) doctorData.address = input.address;
    if (input.isActive !== undefined) doctorData.isActive = input.isActive;

    let userId = existing.userId;

    if (!userId && input.username?.trim() && input.email?.trim() && input.password?.trim()) {
      const username = input.username.trim();
      const email = input.email.trim();
      const password = input.password;
      assertPasswordPolicy(password);

      const duplicate = await prisma.user.findFirst({
        where: { OR: [{ username }, { email }] },
      });
      if (duplicate) {
        throw new AppError("VALIDATION_ERROR", "שם משתמש או אימייל כבר קיים במערכת", 409);
      }

      let authUserId: string | null = null;
      try {
        authUserId = await createAuthUser(email, password);
      } catch (error) {
        if (!(error instanceof AppError && error.status === 409)) throw error;
      }

      const hashed = await hashPassword(password);
      const updated = await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            username,
            password: hashed,
            email,
            name: (input.name ?? existing.name).trim(),
            phone: input.phone ?? existing.phone,
            role: "DOCTOR",
            roles: ["DOCTOR"],
            authUserId,
            address: input.address ?? existing.address,
            isActive: input.userIsActive ?? input.isActive ?? true,
          },
        });
        return tx.doctor.update({
          where: { id },
          data: { ...doctorData, userId: user.id },
        });
      });

      if (actorId) {
        await writeAuditLog({
          userId: actorId,
          action: "DOCTOR_UPDATE",
          entityType: "Doctor",
          entityId: id,
          details: { ...input, linkedUser: true },
        });
      }

      return mapDoctor(updated);
    }

    if (userId) {
      const userUpdates: Partial<User> & { password?: string } = {};
      if (input.username !== undefined) userUpdates.username = input.username;
      if (input.email !== undefined && input.email !== null) userUpdates.email = input.email;
      if (input.password?.trim()) userUpdates.password = input.password;
      if (input.userIsActive !== undefined) userUpdates.isActive = input.userIsActive;
      if (input.name !== undefined) userUpdates.name = input.name;
      if (input.phone !== undefined) userUpdates.phone = input.phone;
      if (input.address !== undefined) userUpdates.address = input.address;
      if (input.isActive !== undefined) userUpdates.isActive = input.isActive;

      if (Object.keys(userUpdates).length > 0) {
        await this.updateUser(userId, userUpdates, actorId);
      }
    }

    const updated = await prisma.doctor.update({ where: { id }, data: doctorData });

    if (actorId) {
      await writeAuditLog({
        userId: actorId,
        action: "DOCTOR_UPDATE",
        entityType: "Doctor",
        entityId: id,
        details: input as Record<string, unknown>,
      });
    }

    return mapDoctor(updated);
  }

  async addCourier(courier: Omit<import("@/lib/types").Courier, "id">): Promise<ReturnType<typeof mapCourier>> {
    const { userId: _userId, ...safe } = courier;
    void _userId;
    return mapCourier(await prisma.courier.create({ data: safe }));
  }

  async updateCourier(id: string, updates: Partial<import("@/lib/types").Courier>, actorId?: string): Promise<void> {
    // Login link is managed only through setCourierLogin.
    const { id: _id, userId: _userId, ...safe } = updates;
    void _id;
    void _userId;
    updates = safe;
    await prisma.courier.update({ where: { id }, data: safe });
    if (actorId) {
      await writeAuditLog({
        userId: actorId,
        action: "COURIER_UPDATE",
        entityType: "Courier",
        entityId: id,
        details: updates as Record<string, unknown>,
      });
    }
  }

  async deleteUser(id: string, actorId: string): Promise<void> {
    const actor = await prisma.user.findUnique({ where: { id: actorId } });
    if (!actor || !isSystemAdminUser(mapUser(actor))) {
      throw new AppError("FORBIDDEN", "אין הרשאה למחוק משתמשים", 403);
    }

    const existing = await prisma.user.findUnique({ where: { id } });
    if (!existing) throw new AppError("NOT_FOUND", "משתמש לא נמצא", 404);

    try {
      assertUserCanBeDeleted(mapUser(existing), actorId);
    } catch (error) {
      throw new AppError("FORBIDDEN", error instanceof Error ? error.message : "מחיקה אסורה", 403);
    }

    await prisma.$transaction(async (tx) => {
      await tx.attendanceRecord.deleteMany({ where: { userId: id } });
      await tx.auditLog.deleteMany({ where: { userId: id } });
      await tx.payment.deleteMany({ where: { employeeId: id } });
      await tx.orderStatusHistory.updateMany({ where: { changedBy: id }, data: { changedBy: actorId } });
      await tx.inventoryMovement.updateMany({ where: { performedBy: id }, data: { performedBy: actorId } });
      await tx.order.updateMany({
        where: {
          OR: [
            { assignedDesignerId: id },
            { processingEmployeeId: id },
            { finishEmployeeId: id },
          ],
        },
        data: {
          assignedDesignerId: null,
          processingEmployeeId: null,
          finishEmployeeId: null,
        },
      });
      await tx.doctor.updateMany({ where: { userId: id }, data: { userId: null } });
      await tx.user.delete({ where: { id } });
    });

    if (existing.authUserId) {
      try {
        await deleteAuthUser(existing.authUserId);
      } catch (error) {
        console.warn("[deleteUser] auth delete failed:", error);
      }
    }

    await writeAuditLog({
      userId: actorId,
      action: "USER_DELETE",
      entityType: "User",
      entityId: id,
      details: { username: existing.username, name: existing.name },
    });
  }

  async deleteDoctor(id: string, actorId: string): Promise<void> {
    const actor = await prisma.user.findUnique({ where: { id: actorId } });
    if (!actor || !isSystemAdminUser(mapUser(actor))) {
      throw new AppError("FORBIDDEN", "אין הרשאה למחוק רופאים", 403);
    }

    const doctor = await prisma.doctor.findUnique({ where: { id } });
    if (!doctor) throw new AppError("NOT_FOUND", "רופא לא נמצא", 404);

    // Main orders list hides DRAFT + DELETED — only real orders should block deletion.
    const activeOrderCount = await prisma.order.count({
      where: { doctorId: id, status: { notIn: ["DRAFT", "DELETED"] } },
    });
    if (activeOrderCount > 0) {
      throw new AppError(
        "VALIDATION_ERROR",
        `לא ניתן למחוק רופא עם ${activeOrderCount} הזמנות קיימות`,
        409,
      );
    }
    const stockCount = await prisma.doctorStockItem.count({ where: { doctorId: id } });
    if (stockCount > 0) {
      throw new AppError("VALIDATION_ERROR", `לא ניתן למחוק רופא עם ${stockCount} פריטים במלאי שלו`, 409);
    }

    const linkedUserId = doctor.userId;

    await prisma.$transaction(async (tx) => {
      // Abandoned drafts are invisible in the orders list but still FK-block doctor delete.
      const draftOrders = await tx.order.findMany({
        where: { doctorId: id, status: "DRAFT" },
        select: { id: true, patientId: true },
      });
      for (const draft of draftOrders) {
        await tx.inventoryUsage.deleteMany({ where: { orderId: draft.id } });
        await tx.payment.deleteMany({ where: { orderId: draft.id } });
        await tx.shipment.deleteMany({ where: { orderId: draft.id } });
        await tx.orderStatusHistory.deleteMany({ where: { orderId: draft.id } });
        await tx.orderFile.deleteMany({ where: { orderId: draft.id } });
        await tx.order.delete({ where: { id: draft.id } });
        const otherOrders = await tx.order.count({ where: { patientId: draft.patientId } });
        if (otherOrders === 0) {
          await tx.patient.delete({ where: { id: draft.patientId } }).catch(() => undefined);
        }
      }

      // Soft-deleted orders stay in recycle bin — detach doctor so history remains.
      await tx.order.updateMany({
        where: { doctorId: id, status: "DELETED" },
        data: { doctorId: null },
      });

      await tx.payment.deleteMany({ where: { doctorId: id } });
      await tx.doctor.delete({ where: { id } });
    });

    if (linkedUserId) {
      const linked = await prisma.user.findUnique({ where: { id: linkedUserId } });
      if (linked) {
        try {
          assertUserCanBeDeleted(mapUser(linked), actorId);
          await this.deleteUser(linkedUserId, actorId);
        } catch {
          await prisma.user.delete({ where: { id: linkedUserId } }).catch(() => undefined);
          if (linked.authUserId) {
            try {
              await deleteAuthUser(linked.authUserId);
            } catch {
              /* ignore */
            }
          }
        }
      }
    }

    await writeAuditLog({
      userId: actorId,
      action: "DOCTOR_DELETE",
      entityType: "Doctor",
      entityId: id,
      details: { name: doctor.name },
    });
  }

  async deleteCourier(id: string, actorId: string): Promise<void> {
    const actor = await prisma.user.findUnique({ where: { id: actorId } });
    if (!actor || !isSystemAdminUser(mapUser(actor))) {
      throw new AppError("FORBIDDEN", "אין הרשאה למחוק שליחים", 403);
    }

    const courier = await prisma.courier.findUnique({ where: { id } });
    if (!courier) throw new AppError("NOT_FOUND", "שליח לא נמצא", 404);

    // Shipments keep courierName/courierPhone; courierId becomes NULL (FK SetNull).
    await prisma.$transaction(async (tx) => {
      if (courier.userId) {
        await tx.user.update({ where: { id: courier.userId }, data: { isActive: false } });
      }
      await tx.courier.delete({ where: { id } });
    });

    await writeAuditLog({
      userId: actorId,
      action: "COURIER_DELETE",
      entityType: "Courier",
      entityId: id,
      details: { name: courier.name },
    });
  }

  async deleteInventoryItem(itemId: string, performedBy: string): Promise<void> {
    const item = await prisma.inventoryItem.findUnique({ where: { id: itemId } });
    if (!item) throw new AppError("NOT_FOUND", "פריט לא נמצא", 404);
    await prisma.$transaction(async (tx) => {
      await tx.inventoryMovement.create({
        data: {
          itemId,
          quantity: -item.quantity,
          type: "DELETE",
          unitCost: item.purchaseCost,
          notes: "מחיקת פריט",
          performedBy,
        },
      });
      await tx.inventoryItem.update({
        where: { id: itemId },
        data: { isActive: false, quantity: 0, updatedAt: new Date() },
      });
    });
    await writeAuditLog({
      userId: performedBy,
      action: "INVENTORY_DELETE",
      entityType: "InventoryItem",
      entityId: itemId,
      details: { name: item.name },
    });
  }

  async transferInventoryCategory(
    itemId: string,
    toCategory: string,
    performedBy: string,
    notes?: string,
  ): Promise<void> {
    const item = await prisma.inventoryItem.findUnique({ where: { id: itemId } });
    if (!item) throw new AppError("NOT_FOUND", "פריט לא נמצא", 404);
    await prisma.$transaction([
      prisma.inventoryItem.update({
        where: { id: itemId },
        data: { inventoryType: toCategory, updatedAt: new Date() },
      }),
      prisma.inventoryMovement.create({
        data: {
          itemId,
          quantity: 0,
          type: "CATEGORY_CHANGE",
          unitCost: item.purchaseCost,
          fromCategory: item.inventoryType,
          toCategory,
          notes: notes ?? `העברה לקטגוריה ${toCategory}`,
          performedBy,
        },
      }),
    ]);
    await writeAuditLog({
      userId: performedBy,
      action: "INVENTORY_TRANSFER_CATEGORY",
      entityType: "InventoryItem",
      entityId: itemId,
      details: { from: item.inventoryType, to: toCategory },
    });
  }

  async transferInventoryWarehouse(
    itemId: string,
    toLocation: string,
    performedBy: string,
    notes?: string,
  ): Promise<void> {
    const item = await prisma.inventoryItem.findUnique({ where: { id: itemId } });
    if (!item) throw new AppError("NOT_FOUND", "פריט לא נמצא", 404);
    await prisma.$transaction([
      prisma.inventoryItem.update({
        where: { id: itemId },
        data: { location: toLocation, updatedAt: new Date() },
      }),
      prisma.inventoryMovement.create({
        data: {
          itemId,
          quantity: 0,
          type: "TRANSFER",
          unitCost: item.purchaseCost,
          fromLocation: item.location,
          toLocation,
          notes: notes ?? `העברה ל${toLocation}`,
          performedBy,
        },
      }),
    ]);
    await writeAuditLog({
      userId: performedBy,
      action: "INVENTORY_TRANSFER_WAREHOUSE",
      entityType: "InventoryItem",
      entityId: itemId,
      details: { from: item.location, to: toLocation },
    });
  }

  async stockOutInventory(input: {
    itemId: string;
    quantity: number;
    reason: string;
    performedBy: string;
    notes?: string;
  }): Promise<void> {
    await this.addInventoryMovement({
      itemId: input.itemId,
      quantity: -Math.abs(input.quantity),
      type: "OUT",
      unitCost: 0,
      reason: input.reason,
      notes: input.notes ?? input.reason,
      performedBy: input.performedBy,
    });
    await writeAuditLog({
      userId: input.performedBy,
      action: "INVENTORY_STOCK_OUT",
      entityType: "InventoryItem",
      entityId: input.itemId,
      details: { quantity: input.quantity, reason: input.reason },
    });
  }

  async stockInInventory(input: {
    itemId: string;
    quantity: number;
    unitCost: number;
    supplier?: string;
    performedBy: string;
    notes?: string;
  }): Promise<void> {
    await this.addInventoryMovement({
      itemId: input.itemId,
      quantity: Math.abs(input.quantity),
      type: "IN",
      unitCost: input.unitCost,
      supplier: input.supplier ?? null,
      notes: input.notes ?? "קליטת מלאי",
      performedBy: input.performedBy,
    });
    await writeAuditLog({
      userId: input.performedBy,
      action: "INVENTORY_STOCK_IN",
      entityType: "InventoryItem",
      entityId: input.itemId,
      details: { quantity: input.quantity, supplier: input.supplier },
    });
  }

  async getItemAuditHistory(itemId: string): Promise<AuditLogEntry[]> {
    const [movements, audits] = await Promise.all([
      prisma.inventoryMovement.findMany({
        where: { itemId },
        orderBy: { createdAt: "desc" },
        include: { performer: { select: { name: true } } },
      }),
      prisma.auditLog.findMany({
        where: { entityType: "InventoryItem", entityId: itemId },
        orderBy: { createdAt: "desc" },
        include: { user: { select: { name: true } } },
      }),
    ]);

    const movementEntries: AuditLogEntry[] = movements.map((m) => ({
      id: m.id,
      userId: m.performedBy,
      action: m.type,
      entityType: "InventoryItem",
      entityId: itemId,
      details: {
        quantity: m.quantity,
        notes: m.notes,
        fromCategory: m.fromCategory,
        toCategory: m.toCategory,
        fromLocation: m.fromLocation,
        toLocation: m.toLocation,
        supplier: m.supplier,
        reason: m.reason,
      },
      createdAt: m.createdAt,
      userName: m.performer.name,
    }));

    const auditEntries: AuditLogEntry[] = audits.map((a) => ({
      id: a.id,
      userId: a.userId,
      action: a.action,
      entityType: a.entityType,
      entityId: a.entityId,
      details: (a.details as Record<string, unknown> | null) ?? null,
      createdAt: a.createdAt,
      userName: a.user.name,
    }));

    return [...movementEntries, ...auditEntries].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    );
  }

  async getOpenAttendanceRecord(userId: string) {
    return prisma.attendanceRecord.findFirst({
      where: { userId, checkOut: null },
      orderBy: { checkIn: "desc" },
    });
  }

  /**
   * Atomic check-in / check-out toggle for one employee.
   * Locks the User row and mutates attendance in the same transaction so parallel
   * QR punches cannot create two open check-ins or flip out→in on a double submit.
   */
  async toggleAttendanceForUser(
    userId: string,
    method: AttendanceMethod,
    meta?: import("@/lib/types").AttendanceCheckInMeta,
    opts?: {
      duplicateWindowMs?: number;
      /** When set, do not auto-toggle — enforce the employee-selected action. */
      intendedAction?: "check-in" | "check-out";
    },
  ): Promise<{
    action: "check-in" | "check-out";
    userId: string;
    recordId: string;
    checkIn: Date;
    checkOut: Date | null;
    durationHours: number | null;
    duplicate: boolean;
  }> {
    // Only collapses near-simultaneous duplicate requests (remount / retry),
    // not a normal second QR scan a few seconds later.
    const duplicateWindowMs = opts?.duplicateWindowMs ?? 3_500;
    const intendedAction = opts?.intendedAction;
    const { reverseGeocodeDetailed } = await import("@/lib/geocode");
    const prismaMethod = toPrismaAttendanceMethod(method);
    const device = meta?.device;
    const now = new Date();

    let geo = {
      formatted: null as string | null,
      country: null as string | null,
      city: null as string | null,
      street: null as string | null,
      houseNumber: null as string | null,
    };
    if (meta?.latitude != null && meta?.longitude != null) {
      geo = await reverseGeocodeDetailed(meta.latitude, meta.longitude);
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });

    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;

      const openRecords = await tx.attendanceRecord.findMany({
        where: { userId, checkOut: null },
        orderBy: { checkIn: "desc" },
      });

      const latest = await tx.attendanceRecord.findFirst({
        where: { userId },
        orderBy: { checkIn: "desc" },
        select: { id: true, checkIn: true, checkOut: true },
      });

      if (intendedAction === "check-in" && openRecords.length > 0) {
        const active = openRecords[0]!;
        if (now.getTime() - active.checkIn.getTime() < duplicateWindowMs) {
          return {
            action: "check-in" as const,
            userId,
            recordId: active.id,
            checkIn: active.checkIn,
            checkOut: null,
            durationHours: null,
            duplicate: true,
          };
        }
        const timeLabel = active.checkIn.toLocaleTimeString("he-IL", {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        });
        throw new AppError(
          "VALIDATION_ERROR",
          `כבר נכנסת היום בשעה ${timeLabel}.\nיש לבצע יציאה לפני כניסה חדשה.`,
          409,
          { code: "ALREADY_CHECKED_IN", checkIn: active.checkIn.toISOString() },
        );
      }

      if (intendedAction === "check-out" && openRecords.length === 0) {
        if (
          latest?.checkOut &&
          now.getTime() - latest.checkOut.getTime() < duplicateWindowMs
        ) {
          const durationHours =
            (latest.checkOut.getTime() - latest.checkIn.getTime()) / 3_600_000;
          return {
            action: "check-out" as const,
            userId,
            recordId: latest.id,
            checkIn: latest.checkIn,
            checkOut: latest.checkOut,
            durationHours,
            duplicate: true,
          };
        }
        throw new AppError(
          "VALIDATION_ERROR",
          "לא נמצאה כניסה פתוחה.\nיש לבצע כניסה לפני יציאה.",
          409,
          { code: "NO_OPEN_CHECK_IN" },
        );
      }

      // Legacy auto-toggle: duplicate punch right after check-out → return check-out.
      if (
        !intendedAction &&
        openRecords.length === 0 &&
        latest?.checkOut &&
        now.getTime() - latest.checkOut.getTime() < duplicateWindowMs
      ) {
        const durationHours =
          (latest.checkOut.getTime() - latest.checkIn.getTime()) / 3_600_000;
        return {
          action: "check-out" as const,
          userId,
          recordId: latest.id,
          checkIn: latest.checkIn,
          checkOut: latest.checkOut,
          durationHours,
          duplicate: true,
        };
      }

      if (openRecords.length > 0) {
        const [active, ...legacyOpenRecords] = openRecords;
        const exitIpNote = meta?.ipAddress ? `IP יציאה: ${meta.ipAddress}` : null;
        const notes = [active.notes, exitIpNote].filter(Boolean).join(" · ") || null;

        await tx.attendanceRecord.update({
          where: { id: active.id },
          data: {
            checkOut: now,
            method: prismaMethod,
            checkOutLatitude: meta?.latitude ?? null,
            checkOutLongitude: meta?.longitude ?? null,
            checkOutAccuracy: meta?.accuracy ?? null,
            checkOutAddress: geo.formatted,
            checkOutAddressCountry: geo.country,
            checkOutAddressCity: geo.city,
            checkOutAddressStreet: geo.street,
            checkOutAddressHouseNumber: geo.houseNumber,
            checkOutDeviceBrowser: device?.browser ?? null,
            checkOutDeviceOs: device?.os ?? null,
            checkOutDeviceType: device?.deviceType ?? null,
            checkOutUserAgent: device?.userAgent ?? null,
            checkOutScreenSize: device?.screenSize ?? null,
            checkOutTimezone: device?.timezone ?? null,
            deviceInfo: device
              ? `${device.browser} · ${device.os} · ${device.deviceType}`
              : active.deviceInfo,
            notes,
          },
        });

        if (legacyOpenRecords.length > 0) {
          await tx.attendanceRecord.updateMany({
            where: { id: { in: legacyOpenRecords.map((r) => r.id) } },
            data: { checkOut: now },
          });
        }

        const durationHours =
          (now.getTime() - active.checkIn.getTime()) / 3_600_000;
        return {
          action: "check-out" as const,
          userId,
          recordId: active.id,
          checkIn: active.checkIn,
          checkOut: now,
          durationHours,
          duplicate: false,
        };
      }

      const created = await tx.attendanceRecord.create({
        data: {
          userId,
          checkIn: now,
          method: prismaMethod,
          trustedDeviceId: meta?.trustedDeviceId ?? null,
          ipAddress: meta?.ipAddress ?? null,
          nfcTagId: user?.nfcTagId ?? null,
          latitude: meta?.latitude ?? null,
          longitude: meta?.longitude ?? null,
          checkInLatitude: meta?.latitude ?? null,
          checkInLongitude: meta?.longitude ?? null,
          checkInAccuracy: meta?.accuracy ?? null,
          checkInAddress: geo.formatted,
          checkInAddressCountry: geo.country,
          checkInAddressCity: geo.city,
          checkInAddressStreet: geo.street,
          checkInAddressHouseNumber: geo.houseNumber,
          checkInDeviceBrowser: device?.browser ?? null,
          checkInDeviceOs: device?.os ?? null,
          checkInDeviceType: device?.deviceType ?? null,
          checkInUserAgent: device?.userAgent ?? null,
          checkInScreenSize: device?.screenSize ?? null,
          checkInTimezone: device?.timezone ?? null,
          deviceInfo: device
            ? `${device.browser} · ${device.os} · ${device.deviceType}`
            : meta?.deviceInfo ?? null,
          notes: null,
        },
      });

      return {
        action: "check-in" as const,
        userId,
        recordId: created.id,
        checkIn: created.checkIn,
        checkOut: null,
        durationHours: null,
        duplicate: false,
      };
    });
  }

  async getUserByNfcTag(nfcTagId: string) {
    const tag = nfcTagId.trim();
    if (!tag) return null;
    const user = await prisma.user.findFirst({
      where: { nfcTagId: tag, isActive: true },
    });
    return user ? mapUser(user) : null;
  }

  async toggleAttendanceByNfc(
    nfcTagId: string,
    meta?: import("@/lib/types").AttendanceCheckInMeta,
  ): Promise<{
    action: "check-in" | "check-out";
    userId: string;
    userName: string;
    durationHours?: number | null;
  }> {
    const user = await this.getUserByNfcTag(nfcTagId);
    if (!user) throw new AppError("NOT_FOUND", "כרטיס NFC לא משויך לעובד פעיל", 404);

    const result = await this.toggleAttendanceForUser(user.id, "NFC", meta);
    return {
      action: result.action,
      userId: user.id,
      userName: user.name,
      durationHours: result.durationHours,
    };
  }

  async checkIn(
    userId: string,
    method: AttendanceMethod = "NFC",
    meta?: import("@/lib/types").AttendanceCheckInMeta,
  ): Promise<void> {
    const openRecord = await this.getOpenAttendanceRecord(userId);
    if (openRecord) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Employee already has an active attendance record.",
        409,
      );
    }

    const { reverseGeocodeDetailed } = await import("@/lib/geocode");
    const user = await prisma.user.findUnique({ where: { id: userId } });
    const now = new Date();

    let geo = {
      formatted: null as string | null,
      country: null as string | null,
      city: null as string | null,
      street: null as string | null,
      houseNumber: null as string | null,
    };

    if (meta?.latitude != null && meta?.longitude != null) {
      geo = await reverseGeocodeDetailed(meta.latitude, meta.longitude);
    }

    const device = meta?.device;

    await prisma.attendanceRecord.create({
      data: {
        userId,
        checkIn: now,
        method: toPrismaAttendanceMethod(method),
        trustedDeviceId: meta?.trustedDeviceId ?? null,
        ipAddress: meta?.ipAddress ?? null,
        nfcTagId: user?.nfcTagId ?? null,
        latitude: meta?.latitude ?? null,
        longitude: meta?.longitude ?? null,
        checkInLatitude: meta?.latitude ?? null,
        checkInLongitude: meta?.longitude ?? null,
        checkInAccuracy: meta?.accuracy ?? null,
        checkInAddress: geo.formatted,
        checkInAddressCountry: geo.country,
        checkInAddressCity: geo.city,
        checkInAddressStreet: geo.street,
        checkInAddressHouseNumber: geo.houseNumber,
        checkInDeviceBrowser: device?.browser ?? null,
        checkInDeviceOs: device?.os ?? null,
        checkInDeviceType: device?.deviceType ?? null,
        checkInUserAgent: device?.userAgent ?? null,
        checkInScreenSize: device?.screenSize ?? null,
        checkInTimezone: device?.timezone ?? null,
        deviceInfo: device
          ? `${device.browser} · ${device.os} · ${device.deviceType}`
          : meta?.deviceInfo ?? null,
        notes: null,
      },
    });
  }

  async checkOut(
    userId: string,
    method: AttendanceMethod = "NFC",
    meta?: import("@/lib/types").AttendanceLocationMeta,
  ): Promise<void> {
    const { reverseGeocodeDetailed } = await import("@/lib/geocode");
    const now = new Date();
    const openRecords = await prisma.attendanceRecord.findMany({
      where: { userId, checkOut: null },
      orderBy: { checkIn: "desc" },
    });
    if (!openRecords.length) {
      throw new AppError("NOT_FOUND", "אין רישום כניסה פתוח.", 404);
    }

    const [active, ...legacyOpenRecords] = openRecords;

    let geo = {
      formatted: null as string | null,
      country: null as string | null,
      city: null as string | null,
      street: null as string | null,
      houseNumber: null as string | null,
    };

    if (meta?.latitude != null && meta?.longitude != null) {
      geo = await reverseGeocodeDetailed(meta.latitude, meta.longitude);
    }

    const device = meta?.device;

    await prisma.attendanceRecord.update({
      where: { id: active.id },
      data: {
        checkOut: now,
        method: toPrismaAttendanceMethod(method),
        checkOutLatitude: meta?.latitude ?? null,
        checkOutLongitude: meta?.longitude ?? null,
        checkOutAccuracy: meta?.accuracy ?? null,
        checkOutAddress: geo.formatted,
        checkOutAddressCountry: geo.country,
        checkOutAddressCity: geo.city,
        checkOutAddressStreet: geo.street,
        checkOutAddressHouseNumber: geo.houseNumber,
        checkOutDeviceBrowser: device?.browser ?? null,
        checkOutDeviceOs: device?.os ?? null,
        checkOutDeviceType: device?.deviceType ?? null,
        checkOutUserAgent: device?.userAgent ?? null,
        checkOutScreenSize: device?.screenSize ?? null,
        checkOutTimezone: device?.timezone ?? null,
        deviceInfo: device
          ? `${device.browser} · ${device.os} · ${device.deviceType}`
          : active.deviceInfo,
        notes: [active.notes, meta?.ipAddress ? `IP יציאה: ${meta.ipAddress}` : null]
          .filter(Boolean)
          .join(" · ") || null,
      },
    });

    if (legacyOpenRecords.length > 0) {
      await prisma.attendanceRecord.updateMany({
        where: { id: { in: legacyOpenRecords.map((r) => r.id) } },
        data: { checkOut: now },
      });
    }
  }

  async updateAttendance(
    id: string,
    updates: Partial<Pick<import("@/lib/types").AttendanceRecord, "checkIn" | "checkOut" | "notes">>,
  ): Promise<void> {
    await prisma.attendanceRecord.update({ where: { id }, data: updates });
  }

  async updateLabSettings(updates: Partial<LabSettings>): Promise<LabSettings> {
    const current = mapLabSettings(await prisma.labSettings.findMany());
    const merged = { ...current, ...updates };
    const entries = labSettingsToEntries(merged);
    await prisma.$transaction(
      entries.map((entry) =>
        prisma.labSettings.upsert({
          where: { key: entry.key },
          create: entry,
          update: { value: entry.value },
        }),
      ),
    );
    return merged;
  }

  async getUsersByRole(role: UserRole): Promise<User[]> {
    const users = await prisma.user.findMany({
      where: {
        isActive: true,
        OR: [{ role }, { roles: { has: role } }],
      },
      orderBy: { name: "asc" },
    });
    return users.map(mapUser);
  }

  /** Push order delivery date into manager calendar (best-effort). */
  private async syncOrderCompletionToCalendar(
    order: Order,
    userId: string,
    meta: {
      doctorName?: string | null;
      patientName?: string | null;
      deliveryAt?: Date | null;
    },
  ): Promise<void> {
    if (meta.deliveryAt === undefined) return;
    try {
      const { calendarService } = await import("@/lib/services/calendar.service");
      await calendarService.syncOrderSchedule({
        orderId: order.id,
        serialNumber: order.serialNumber,
        doctorId: order.doctorId,
        patientId: order.patientId,
        doctorName: meta.doctorName,
        patientName: meta.patientName,
        deliveryAt: meta.deliveryAt,
        userId,
      });
    } catch (err) {
      console.error("[calendar] syncOrderCompletion failed", {
        orderId: order.id,
        error: err instanceof Error ? err.message : err,
      });
    }
  }
}

export const appDataService = new AppDataService();
