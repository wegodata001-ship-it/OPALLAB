import type { Prisma } from "@prisma/client";
import type { AppDataSnapshot } from "@/lib/services/app-data.service";
import type { Doctor, User } from "@/lib/types";
import { canAccessModule, canViewAllOrders, isDoctorPortalUser } from "@/lib/permissions";
import { getDoctorIdForUser, isAssistantOnlyUser, isLabEmployee, isSystemAdminUser, userHasRole } from "@/lib/user-roles";
import { isHeldForLabReview } from "@/lib/orders/order-approval";

/**
 * Prisma filter for orders visible to a user.
 * - Admin / secretary / owner: all orders
 * - Production staff: approved orders only
 * - Doctor portal: linked doctor only
 */
export function buildOrderWhereForUser(
  user: User,
  doctors: Pick<Doctor, "id" | "userId">[],
): Prisma.OrderWhereInput | null {
  if (isAssistantOnlyUser(user) || (userHasRole(user, "ASSISTANT") && !canAccessModule(user, "orders"))) {
    return { id: { in: [] } };
  }

  if (isDoctorPortalUser(user)) {
    const doctorId = getDoctorIdForUser(user, doctors);
    if (!doctorId) return { id: { in: [] } };
    return { doctorId };
  }

  if (isSystemAdminUser(user)) {
    return null;
  }

  // Production staff see approved work only. Pending and returned doctor orders stay with the manager.
  if (isLabEmployee(user)) {
    return { status: { notIn: ["PENDING_APPROVAL", "RETURNED"] } };
  }

  return { id: { in: [] } };
}

const EMPTY_LAB_SETTINGS: AppDataSnapshot["labSettings"] = {
  labLatitude: null,
  labLongitude: null,
  geofenceRadiusMeters: null,
  gateToken: null,
};

/** Name/colour only — strips salary, contact, NFC and auth ids. */
export function redactUser(user: User): User {
  return {
    id: user.id,
    username: "",
    password: "",
    email: "",
    name: user.name,
    phone: null,
    role: user.role,
    roles: user.roles,
    authUserId: null,
    nfcTagId: null,
    address: null,
    salary: null,
    salaryType: null,
    hourlyRate: null,
    color: user.color,
    isActive: user.isActive,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

type SnapshotOrder = AppDataSnapshot["orders"][number];

/** Patient national ID: system admins (admin/owner/secretary) and the order's own doctor only. */
export function canViewPatientIdNumber(user: Pick<User, "role" | "roles">): boolean {
  return isSystemAdminUser(user);
}

export function redactPatientIdNumber<T extends { patient: { idNumber?: string | null } }>(order: T): T {
  if (order.patient?.idNumber == null) return order;
  return { ...order, patient: { ...order.patient, idNumber: null } };
}

function redactOrderStaff(order: SnapshotOrder): SnapshotOrder {
  return {
    ...order,
    assignedDesigner: order.assignedDesigner ? redactUser(order.assignedDesigner) : null,
    processingEmployee: order.processingEmployee ? redactUser(order.processingEmployee) : null,
    finishEmployee: order.finishEmployee ? redactUser(order.finishEmployee) : null,
  };
}

/** Doctor view: no staff identities. */
function doctorSafeOrder(order: SnapshotOrder): SnapshotOrder {
  return {
    ...order,
    assignedDesigner: null,
    processingEmployee: null,
    finishEmployee: null,
    productionSelections: [],
  };
}

export function filterSnapshotForUser(snapshot: AppDataSnapshot, user: User): AppDataSnapshot {
  const isCourierOnly = canAccessModule(user, "courier") && !canAccessModule(user, "dashboard") && !isDoctorPortalUser(user);
  if (
    isCourierOnly ||
    isAssistantOnlyUser(user) ||
    (userHasRole(user, "ASSISTANT") && !canAccessModule(user, "dashboard"))
  ) {
    const me = snapshot.users.find((u) => u.id === user.id);
    return {
      ...snapshot,
      users: me ? [me] : [],
      doctors: [],
      couriers: [],
      payments: [],
      orders: [],
      inventory: [],
      inventoryCategories: [],
      movements: [],
      shipments: [],
      attendance: [],
      labSettings: EMPTY_LAB_SETTINGS,
      warehouses: [],
      auditLogs: [],
      splintTypes: [],
      orderCatalog: [],
      doctorPrices: [],
    };
  }

  if (isDoctorPortalUser(user)) {
    const doctorId = getDoctorIdForUser(user, snapshot.doctors);
    return {
      ...snapshot,
      users: [],
      couriers: [],
      inventory: [],
      inventoryCategories: [],
      movements: [],
      payments: doctorId
        ? snapshot.payments.filter((p) => p.doctorId === doctorId)
        : [],
      orders: doctorId
        ? snapshot.orders.filter((o) => o.doctorId === doctorId).map(doctorSafeOrder)
        : [],
      shipments: doctorId
        ? snapshot.shipments.filter((s) =>
            snapshot.orders.some((o) => o.id === s.orderId && o.doctorId === doctorId),
          )
        : [],
      attendance: [],
      labSettings: EMPTY_LAB_SETTINGS,
      doctors: doctorId
        ? snapshot.doctors.filter((d) => d.id === doctorId)
        : [],
      warehouses: [],
      auditLogs: [],
      doctorPrices: doctorId
        ? (snapshot.doctorPrices ?? []).filter((p) => p.doctorId === doctorId)
        : [],
    };
  }

  const filtered: AppDataSnapshot = { ...snapshot };

  if (!canAccessModule(user, "settings")) {
    filtered.users = [];
    // Shipping desk needs courier name/phone to dispatch; the login link stays hidden.
    filtered.couriers = canAccessModule(user, "shipping")
      ? snapshot.couriers.map((c) => ({ ...c, userId: null }))
      : [];
    filtered.labSettings = EMPTY_LAB_SETTINGS;
    filtered.orders = snapshot.orders.map(redactOrderStaff);
  }

  if (!canViewPatientIdNumber(user)) {
    filtered.orders = filtered.orders.map(redactPatientIdNumber);
  }

  if (!isSystemAdminUser(user) && !isDoctorPortalUser(user)) {
    filtered.orders = filtered.orders.filter((order) => !isHeldForLabReview(order.status));
  }

  if (!canAccessModule(user, "inventory")) {
    filtered.inventory = [];
    filtered.inventoryCategories = [];
    filtered.movements = [];
    filtered.warehouses = [];
  }

  if (!canAccessModule(user, "accounts")) {
    filtered.payments = [];
    filtered.doctors = canViewAllOrders(user) ? snapshot.doctors : [];
  }

  if (!canAccessModule(user, "attendance")) {
    filtered.attendance = [];
  }

  // Lab staff see all orders; shipments follow visible orders
  if (canViewAllOrders(user)) {
    const visibleOrderIds = new Set(filtered.orders.map((o) => o.id));
    if (!canAccessModule(user, "shipping") && !isSystemAdminUser(user)) {
      // Keep shipment refs for order context, but packaging module still owns the shipping desk
      filtered.shipments = snapshot.shipments.filter((s) => visibleOrderIds.has(s.orderId));
    }
  } else {
    filtered.orders = [];
    filtered.shipments = [];
  }

  filtered.auditLogs = [];

  return filtered;
}
