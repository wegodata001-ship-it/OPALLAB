export type DoctorStockViewer = {
  /** Doctor portal account (DOCTOR without an admin role). */
  isDoctorPortal: boolean;
  hasInventoryModule: boolean;
  isSystemAdmin: boolean;
  /** Doctor row linked to the session user, if any. */
  ownDoctorId: string | null;
};

export type DoctorStockAccess =
  | { ok: true; doctorId: string; canEdit: boolean; scope: "doctor" | "staff" }
  | { ok: false; status: 400 | 403; message: string };

/**
 * Who may read or change which doctor's stock. A doctor is always pinned to their own
 * row and is read-only; any other `doctorId` they send is refused, never silently ignored.
 * Lab staff need the inventory module and an explicit doctor; only system admins edit.
 */
export function decideDoctorStockAccess(viewer: DoctorStockViewer, requestedDoctorId: string | null | undefined): DoctorStockAccess {
  const requested = requestedDoctorId?.trim() || null;
  if (viewer.isDoctorPortal) {
    if (!viewer.ownDoctorId) return { ok: false, status: 403, message: "החשבון אינו משויך לרופא" };
    if (requested && requested !== viewer.ownDoctorId) return { ok: false, status: 403, message: "אין הרשאה למלאי של רופא אחר" };
    return { ok: true, doctorId: viewer.ownDoctorId, canEdit: false, scope: "doctor" };
  }
  if (!viewer.hasInventoryModule) return { ok: false, status: 403, message: "אין הרשאה למלאי" };
  if (!requested) return { ok: false, status: 400, message: "יש לבחור רופא" };
  return { ok: true, doctorId: requested, canEdit: viewer.isSystemAdmin, scope: "staff" };
}

export type DoctorStockMoveAction = "IN" | "OUT" | "SET";

/** Next balance for a doctor-owned row; never touches any other owner. */
export function nextDoctorStockQuantity(current: number, action: DoctorStockMoveAction, amount: number): { ok: true; next: number } | { ok: false; message: string } {
  if (!Number.isInteger(amount) || amount < 0) return { ok: false, message: "הכמות אינה תקינה" };
  if (action !== "SET" && amount === 0) return { ok: false, message: "הכמות חייבת להיות גדולה מאפס" };
  if (action === "IN") return { ok: true, next: current + amount };
  if (action === "OUT") {
    if (amount > current) return { ok: false, message: "אין מספיק מלאי להפחתה" };
    return { ok: true, next: current - amount };
  }
  return { ok: true, next: amount };
}
