/**
 * Courier delivery → manager approval → billing document (tracking) → receipt in the doctor ledger.
 * The doctor ledger stays the single source of truth for money: the work CHARGE comes from the existing
 * order-pricing flow, a confirmed receipt becomes exactly one Payment(PAYMENT) linked by ledgerPaymentId.
 */
import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors/app-error";
import { writeAuditLog } from "@/lib/audit-log";
import { logForbiddenAttempt } from "@/lib/rbac";
import { canApproveDeliveries, canManageBillingDocuments } from "@/lib/permissions";
import { isFinancePaymentMethod, parseFinanceAmount, FINANCE_PAYMENT_METHOD_LABELS, type FinancePaymentMethod } from "@/lib/finance/finance-shared";
import {
  BILLING_DOCUMENT_TYPE_LABELS,
  UNPAID_METHOD,
  isBillingDocumentType,
  ledgerPaymentMethod,
  resolveBillingPayment,
  type BillingDocumentRow,
  type BillingDraft,
  type BillingPaymentChoice,
  type BillingQueueRow,
} from "@/lib/finance/billing-shared";
import { isOrderPricePending } from "@/lib/orders/price-pending";
import { appDataService } from "@/lib/services/app-data.service";
import type { Prisma } from "@prisma/client";
import type { User } from "@/lib/types";

async function deny(user: User, action: string, message: string): Promise<never> {
  await logForbiddenAttempt({ user, action, entityType: "billing" });
  throw new AppError("FORBIDDEN", message, 403);
}

function requireDate(value: unknown): Date {
  const date = typeof value === "string" || value instanceof Date ? new Date(value) : new Date(NaN);
  if (Number.isNaN(date.getTime()) || date.getFullYear() < 2000 || date.getFullYear() > 2100) {
    throw new AppError("VALIDATION_ERROR", "תאריך לא תקין", 400);
  }
  return date;
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim();
  return t ? t.slice(0, max) : null;
}

function parseChoice(value: unknown): BillingPaymentChoice {
  if (value === UNPAID_METHOD) return UNPAID_METHOD;
  if (isFinancePaymentMethod(value)) return value;
  throw new AppError("VALIDATION_ERROR", "סוג תשלום לא תקין", 400);
}

// ---------- Manager approval of the courier's delivery ----------

export async function approveShipmentDelivery(user: User, shipmentId: string): Promise<{ orderId: string; serialNumber: string }> {
  if (!canApproveDeliveries(user)) await deny(user, "SHIPMENT_DELIVERY_APPROVE", "אישור מסירה זמין למנהל מערכת בלבד");
  const shipment = await prisma.shipment.findUnique({
    where: { id: shipmentId },
    select: { id: true, orderId: true, deliveredAt: true, deliveryApprovedAt: true, deliveryNote: true, order: { select: { serialNumber: true } } },
  });
  if (!shipment) throw new AppError("NOT_FOUND", "המשלוח לא נמצא", 404);
  if (!shipment.deliveredAt) throw new AppError("VALIDATION_ERROR", "השליח טרם אישר מסירה למשלוח זה", 409);
  if (shipment.deliveryApprovedAt) throw new AppError("CONFLICT", "המסירה כבר אושרה ע״י מנהל", 409);

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.shipment.updateMany({
      where: { id: shipment.id, deliveredAt: { not: null }, deliveryApprovedAt: null },
      data: { deliveryApprovedAt: now, deliveryApprovedByUserId: user.id },
    });
    if (claimed.count === 0) throw new AppError("CONFLICT", "המסירה כבר אושרה ע״י מנהל", 409);
    const moved = await tx.order.updateMany({
      where: { id: shipment.orderId, status: "SHIPPED" },
      data: { status: "DELIVERED", updatedAt: now },
    });
    if (moved.count > 0) {
      await tx.orderStatusHistory.create({
        data: {
          orderId: shipment.orderId,
          status: "DELIVERED",
          changedBy: user.id,
          notes: `מסירה אושרה ע״י מנהל · ${shipment.deliveryNote}`,
        },
      });
    }
  });
  await writeAuditLog({
    userId: user.id,
    action: "SHIPMENT_DELIVERY_APPROVED",
    entityType: "Shipment",
    entityId: shipment.id,
    details: { orderId: shipment.orderId, deliveryNote: shipment.deliveryNote },
  });
  return { orderId: shipment.orderId, serialNumber: shipment.order.serialNumber };
}

// ---------- Queue + documents ----------

export async function listBillingQueue(): Promise<BillingQueueRow[]> {
  const rows = await prisma.shipment.findMany({
    where: {
      deliveryApprovedAt: { not: null },
      order: { OR: [{ billingDocument: null }, { billingDocument: { status: "CANCELLED" } }] },
    },
    select: {
      deliveredAt: true,
      deliveryApprovedAt: true,
      deliveryRecipientName: true,
      order: {
        select: {
          id: true,
          serialNumber: true,
          doctorId: true,
          totalPrice: true,
          otherWorkKind: true,
          doctor: { select: { name: true } },
          patient: { select: { name: true } },
          billingDocument: { select: { status: true } },
        },
      },
    },
    orderBy: { deliveryApprovedAt: "desc" },
    take: 500,
  });
  return rows.map((r) => ({
    orderId: r.order.id,
    serialNumber: r.order.serialNumber,
    doctorId: r.order.doctorId,
    doctorName: r.order.doctor?.name ?? null,
    patientName: r.order.patient?.name ?? null,
    totalPrice: r.order.totalPrice,
    pricePending: isOrderPricePending({ totalPrice: r.order.totalPrice, otherWorkKind: r.order.otherWorkKind }),
    deliveredAt: r.deliveredAt,
    deliveryApprovedAt: r.deliveryApprovedAt!,
    deliveryRecipientName: r.deliveryRecipientName,
    hasCancelledDocument: r.order.billingDocument?.status === "CANCELLED",
  }));
}

const documentInclude = {
  order: { select: { serialNumber: true } },
  doctor: { select: { name: true } },
} satisfies Prisma.OrderBillingDocumentInclude;

function mapDocument(d: Prisma.OrderBillingDocumentGetPayload<{ include: typeof documentInclude }>): BillingDocumentRow {
  return {
    id: d.id,
    orderId: d.orderId,
    serialNumber: d.order.serialNumber,
    doctorName: d.doctor?.name ?? null,
    documentType: d.documentType,
    amount: d.amount,
    documentDate: d.documentDate,
    paymentMethod: d.paymentMethod,
    paymentStatus: d.paymentStatus,
    paidAt: d.paidAt,
    ledgerPaymentId: d.ledgerPaymentId,
    notes: d.notes,
    issueStatus: d.issueStatus,
    externalDocNumber: d.externalDocNumber,
    status: d.status,
    cancelReason: d.cancelReason,
    createdAt: d.createdAt,
  };
}

export async function listBillingDocuments(filters: { from?: Date; to?: Date; status?: string }): Promise<BillingDocumentRow[]> {
  const rows = await prisma.orderBillingDocument.findMany({
    where: {
      ...(filters.from || filters.to
        ? { documentDate: { ...(filters.from ? { gte: filters.from } : {}), ...(filters.to ? { lte: filters.to } : {}) } }
        : {}),
      ...(filters.status === "CANCELLED" ? { status: "CANCELLED" } : filters.status === "ALL" ? {} : { status: "ACTIVE" }),
    },
    include: documentInclude,
    orderBy: [{ documentDate: "desc" }, { createdAt: "desc" }],
    take: 1000,
  });
  return rows.map(mapDocument);
}

/** Open invoices (חשבונית מס / receipt not yet confirmed) — receivables, never counted as income. */
export async function awaitingPaymentTotal(): Promise<{ count: number; total: number }> {
  const agg = await prisma.orderBillingDocument.aggregate({
    where: { status: "ACTIVE", paymentStatus: "AWAITING_PAYMENT" },
    _sum: { amount: true },
    _count: true,
  });
  return { count: agg._count, total: Math.round((agg._sum.amount ?? 0) * 100) / 100 };
}

export async function getBillingDraft(orderId: string): Promise<BillingDraft> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      serialNumber: true,
      doctorId: true,
      totalPrice: true,
      otherWorkKind: true,
      doctor: { select: { name: true } },
      patient: { select: { name: true } },
      shipment: { select: { deliveredAt: true, deliveryApprovedAt: true } },
      billingDocument: { select: { status: true, ledgerPaymentId: true } },
    },
  });
  if (!order) throw new AppError("NOT_FOUND", "ההזמנה לא נמצאה", 404);
  const [payments, manual, linked] = await Promise.all([
    prisma.payment.findMany({
      where: { orderId, type: "PAYMENT" },
      select: { id: true, amount: true, paidAt: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.financeIncome.aggregate({ where: { orderId, status: "ACTIVE" }, _sum: { amount: true } }),
    prisma.orderBillingDocument.findMany({ where: { ledgerPaymentId: { not: null } }, select: { ledgerPaymentId: true } }),
  ]);
  const linkedIds = new Set(linked.map((l) => l.ledgerPaymentId));
  return {
    orderId: order.id,
    serialNumber: order.serialNumber,
    doctorId: order.doctorId,
    doctorName: order.doctor?.name ?? null,
    patientName: order.patient?.name ?? null,
    totalPrice: order.totalPrice,
    pricePending: isOrderPricePending({ totalPrice: order.totalPrice, otherWorkKind: order.otherWorkKind }),
    deliveredAt: order.shipment?.deliveredAt ?? null,
    deliveryApprovedAt: order.shipment?.deliveryApprovedAt ?? null,
    existingDocumentStatus: order.billingDocument?.status ?? null,
    existingLedgerPayments: payments.map((p) => ({
      id: p.id,
      amount: p.amount,
      date: p.paidAt ?? p.createdAt,
      linked: linkedIds.has(p.id),
    })),
    activeManualIncomeTotal: manual._sum.amount ?? 0,
  };
}

// ---------- Ledger receipt (single writer) ----------

type Tx = Prisma.TransactionClient;

/**
 * Writes the receipt into the doctor ledger exactly like AppDataService.addPayment (Payment + balance),
 * or links an existing unlinked ledger PAYMENT of the same order instead of creating a second one.
 */
async function recordLedgerReceipt(
  tx: Tx,
  input: {
    documentId: string;
    order: { id: string; serialNumber: string; doctorId: string | null; patientName: string | null };
    amount: number;
    paidAt: Date;
    method: FinancePaymentMethod;
    documentLabel: string;
    linkLedgerPaymentId?: string | null;
  },
): Promise<string> {
  if (!input.order.doctorId) {
    throw new AppError("VALIDATION_ERROR", "להזמנה אין רופא משויך — לא ניתן לרשום תקבול בכרטסת", 400);
  }
  const manual = await tx.financeIncome.count({ where: { orderId: input.order.id, status: "ACTIVE" } });
  if (manual > 0) {
    throw new AppError(
      "CONFLICT",
      "קיימת הכנסה ידנית פעילה להזמנה זו. כדי לא לספור את הכסף פעמיים, בטל אותה תחילה במסך ההכנסות.",
      409,
    );
  }

  if (input.linkLedgerPaymentId) {
    const existing = await tx.payment.findUnique({ where: { id: input.linkLedgerPaymentId } });
    if (!existing || existing.orderId !== input.order.id || existing.type !== "PAYMENT") {
      throw new AppError("VALIDATION_ERROR", "התשלום בכרטסת אינו שייך להזמנה זו", 400);
    }
    const alreadyLinked = await tx.orderBillingDocument.findFirst({ where: { ledgerPaymentId: existing.id } });
    if (alreadyLinked) throw new AppError("CONFLICT", "התשלום כבר מקושר למסמך אחר", 409);
    return existing.id;
  }

  const unlinked = await tx.payment.findMany({
    where: { orderId: input.order.id, type: "PAYMENT", billingDocument: null },
    select: { id: true, amount: true },
  });
  if (unlinked.length > 0) {
    throw new AppError(
      "CONFLICT",
      `כבר רשום בכרטסת תשלום להזמנה זו (${unlinked.map((p) => `${p.amount.toLocaleString("he-IL")} ₪`).join(", ")}). קשר אותו למסמך במקום ליצור תשלום נוסף.`,
      409,
      { code: "LEDGER_PAYMENT_EXISTS", paymentIds: unlinked.map((p) => p.id) },
    );
  }

  const payment = await tx.payment.create({
    data: {
      doctorId: input.order.doctorId,
      orderId: input.order.id,
      serialNumber: input.order.serialNumber,
      patientName: input.order.patientName,
      amount: input.amount,
      type: "PAYMENT",
      status: "PAID",
      paidAt: input.paidAt,
      paymentMethod: ledgerPaymentMethod(input.method),
      description: `תקבול — ${input.documentLabel} · ${input.order.serialNumber}${input.method === "OTHER" ? ` · ${FINANCE_PAYMENT_METHOD_LABELS.OTHER}` : ""}`,
      createdAt: new Date(),
    },
  });
  await tx.doctor.update({
    where: { id: input.order.doctorId },
    data: { balance: { increment: input.amount }, paymentStatus: "PAID", updatedAt: new Date() },
  });
  return payment.id;
}

// ---------- Create / pay / issue / cancel ----------

export interface CreateBillingInput {
  orderId: unknown;
  documentType: unknown;
  paymentChoice: unknown;
  amount: unknown;
  documentDate: unknown;
  notes?: unknown;
  paymentReceivedConfirmed?: unknown;
  linkLedgerPaymentId?: unknown;
}

export async function createBillingDocument(user: User, input: CreateBillingInput): Promise<BillingDocumentRow> {
  if (!canManageBillingDocuments(user)) await deny(user, "BILLING_DOCUMENT_CREATE", "רישום מסמך חיוב זמין למנהל מערכת בלבד");
  const orderId = cleanText(input.orderId, 64);
  if (!orderId) throw new AppError("VALIDATION_ERROR", "חסרה הזמנה", 400);
  if (!isBillingDocumentType(input.documentType)) throw new AppError("VALIDATION_ERROR", "יש לבחור סוג מסמך", 400);
  const documentType = input.documentType;
  const amount = parseFinanceAmount(input.amount);
  if (amount == null) throw new AppError("VALIDATION_ERROR", "סכום לא תקין", 400);
  const documentDate = requireDate(input.documentDate);
  const notes = cleanText(input.notes, 1000);
  const resolved = resolveBillingPayment({
    documentType,
    paymentChoice: parseChoice(input.paymentChoice),
    paymentReceivedConfirmed: input.paymentReceivedConfirmed === true,
  });

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      serialNumber: true,
      doctorId: true,
      status: true,
      totalPrice: true,
      otherWorkKind: true,
      patient: { select: { name: true } },
      shipment: { select: { id: true, deliveryApprovedAt: true } },
      billingDocument: { select: { id: true, status: true } },
    },
  });
  if (!order) throw new AppError("NOT_FOUND", "ההזמנה לא נמצאה", 404);
  if (!order.shipment?.deliveryApprovedAt) {
    throw new AppError("VALIDATION_ERROR", "ניתן לרשום מסמך חיוב רק אחרי אישור מנהל למסירה", 409);
  }
  if (order.billingDocument?.status === "ACTIVE") {
    throw new AppError("CONFLICT", "כבר קיים מסמך חיוב פעיל להזמנה זו", 409);
  }

  // Unpriced order: price it once through the existing ledger flow (creates the work CHARGE exactly once).
  let pricedNow = false;
  if (isOrderPricePending({ totalPrice: order.totalPrice, otherWorkKind: order.otherWorkKind })) {
    await appDataService.adminAdjustWorkChargePrice(
      { orderId: order.id, newPrice: amount, reason: "תמחור בעת רישום מסמך חיוב אחרי מסירה" },
      user,
    );
    pricedNow = true;
  }

  const now = new Date();
  const row = await prisma.$transaction(async (tx) => {
    const data = {
      shipmentId: order.shipment!.id,
      doctorId: order.doctorId,
      documentType,
      amount,
      documentDate,
      paymentMethod: resolved.paymentMethod,
      paymentStatus: "AWAITING_PAYMENT" as const,
      paidAt: null,
      paymentConfirmedByUserId: null,
      ledgerPaymentId: null,
      notes,
      issueStatus: "NOT_ISSUED" as const,
      externalDocNumber: null,
      issuedAt: null,
      status: "ACTIVE" as const,
      cancelledAt: null,
      cancelledByUserId: null,
      cancelReason: null,
    };
    let documentId: string;
    if (order.billingDocument) {
      const reopened = await tx.orderBillingDocument.updateMany({
        where: { id: order.billingDocument.id, status: "CANCELLED" },
        data: { ...data, updatedByUserId: user.id },
      });
      if (reopened.count === 0) throw new AppError("CONFLICT", "כבר קיים מסמך חיוב פעיל להזמנה זו", 409);
      documentId = order.billingDocument.id;
    } else {
      const created = await tx.orderBillingDocument.create({ data: { ...data, orderId: order.id, createdByUserId: user.id } });
      documentId = created.id;
    }

    if (resolved.createsLedgerReceipt) {
      const paymentId = await recordLedgerReceipt(tx, {
        documentId,
        order: { id: order.id, serialNumber: order.serialNumber, doctorId: order.doctorId, patientName: order.patient?.name ?? null },
        amount,
        paidAt: documentDate,
        method: resolved.paymentMethod!,
        documentLabel: BILLING_DOCUMENT_TYPE_LABELS[documentType],
        linkLedgerPaymentId: cleanText(input.linkLedgerPaymentId, 64),
      });
      await tx.orderBillingDocument.update({
        where: { id: documentId },
        data: { paymentStatus: "PAID", paidAt: documentDate, paymentConfirmedByUserId: user.id, ledgerPaymentId: paymentId },
      });
    }
    return tx.orderBillingDocument.findUniqueOrThrow({ where: { id: documentId }, include: documentInclude });
  });

  await writeAuditLog({
    userId: user.id,
    action: "BILLING_DOCUMENT_CREATE",
    entityType: "OrderBillingDocument",
    entityId: row.id,
    details: {
      orderId: order.id,
      documentType,
      amount,
      paymentStatus: row.paymentStatus,
      paymentMethod: row.paymentMethod,
      ledgerPaymentId: row.ledgerPaymentId,
      pricedOrderNow: pricedNow,
      reopenedCancelled: Boolean(order.billingDocument),
      at: now.toISOString(),
    },
  });
  return mapDocument(row);
}

export async function confirmBillingPayment(
  user: User,
  id: string,
  input: { paymentMethod?: unknown; paidAt?: unknown; linkLedgerPaymentId?: unknown },
): Promise<BillingDocumentRow> {
  if (!canManageBillingDocuments(user)) await deny(user, "BILLING_PAYMENT_CONFIRM", "אישור תשלום זמין למנהל מערכת בלבד");
  if (!isFinancePaymentMethod(input.paymentMethod)) throw new AppError("VALIDATION_ERROR", "יש לבחור אמצעי תשלום", 400);
  const method = input.paymentMethod;
  const paidAt = requireDate(input.paidAt);
  const doc = await prisma.orderBillingDocument.findUnique({
    where: { id },
    include: { order: { select: { id: true, serialNumber: true, doctorId: true, patient: { select: { name: true } } } } },
  });
  if (!doc) throw new AppError("NOT_FOUND", "המסמך לא נמצא", 404);
  if (doc.status !== "ACTIVE") throw new AppError("CONFLICT", "המסמך מבוטל", 409);
  if (doc.paymentStatus === "PAID") throw new AppError("CONFLICT", "התשלום כבר נרשם", 409);

  const row = await prisma.$transaction(async (tx) => {
    const claimed = await tx.orderBillingDocument.updateMany({
      where: { id, status: "ACTIVE", paymentStatus: "AWAITING_PAYMENT", ledgerPaymentId: null },
      data: { paymentStatus: "PAID", paidAt, paymentMethod: method, paymentConfirmedByUserId: user.id, updatedByUserId: user.id },
    });
    if (claimed.count === 0) throw new AppError("CONFLICT", "התשלום כבר נרשם", 409);
    const paymentId = await recordLedgerReceipt(tx, {
      documentId: id,
      order: { id: doc.order.id, serialNumber: doc.order.serialNumber, doctorId: doc.order.doctorId, patientName: doc.order.patient?.name ?? null },
      amount: doc.amount,
      paidAt,
      method,
      documentLabel: BILLING_DOCUMENT_TYPE_LABELS[doc.documentType],
      linkLedgerPaymentId: cleanText(input.linkLedgerPaymentId, 64),
    });
    await tx.orderBillingDocument.update({ where: { id }, data: { ledgerPaymentId: paymentId } });
    return tx.orderBillingDocument.findUniqueOrThrow({ where: { id }, include: documentInclude });
  });
  await writeAuditLog({
    userId: user.id,
    action: "BILLING_PAYMENT_CONFIRMED",
    entityType: "OrderBillingDocument",
    entityId: id,
    details: { amount: row.amount, method, ledgerPaymentId: row.ledgerPaymentId, linkedExisting: Boolean(input.linkLedgerPaymentId) },
  });
  return mapDocument(row);
}

/** Records that the legal document was produced in the external invoicing system (number only). */
export async function recordExternalIssue(
  user: User,
  id: string,
  input: { externalDocNumber?: unknown },
): Promise<BillingDocumentRow> {
  if (!canManageBillingDocuments(user)) await deny(user, "BILLING_DOCUMENT_ISSUE", "פעולה זו זמינה למנהל מערכת בלבד");
  const number = cleanText(input.externalDocNumber, 60);
  const doc = await prisma.orderBillingDocument.findUnique({ where: { id } });
  if (!doc) throw new AppError("NOT_FOUND", "המסמך לא נמצא", 404);
  if (doc.status !== "ACTIVE") throw new AppError("CONFLICT", "המסמך מבוטל", 409);
  const row = await prisma.orderBillingDocument.update({
    where: { id },
    data: number
      ? { issueStatus: "ISSUED_EXTERNALLY", externalDocNumber: number, issuedAt: doc.issuedAt ?? new Date(), updatedByUserId: user.id }
      : { issueStatus: "NOT_ISSUED", externalDocNumber: null, issuedAt: null, updatedByUserId: user.id },
    include: documentInclude,
  });
  await writeAuditLog({
    userId: user.id,
    action: "BILLING_DOCUMENT_ISSUE_RECORDED",
    entityType: "OrderBillingDocument",
    entityId: id,
    details: { before: doc.externalDocNumber, after: number },
  });
  return mapDocument(row);
}

/** Only unpaid documents can be cancelled; a recorded receipt is reversed in the doctor ledger, not here. */
export async function cancelBillingDocument(user: User, id: string, reason: unknown): Promise<void> {
  if (!canManageBillingDocuments(user)) await deny(user, "BILLING_DOCUMENT_CANCEL", "ביטול מסמך זמין למנהל מערכת בלבד");
  const cancelReason = cleanText(reason, 500);
  if (!cancelReason) throw new AppError("VALIDATION_ERROR", "יש לציין סיבת ביטול", 400);
  const result = await prisma.orderBillingDocument.updateMany({
    where: { id, status: "ACTIVE", paymentStatus: "AWAITING_PAYMENT" },
    data: { status: "CANCELLED", cancelledAt: new Date(), cancelledByUserId: user.id, cancelReason, updatedByUserId: user.id },
  });
  if (result.count === 0) {
    throw new AppError("CONFLICT", "ניתן לבטל רק מסמך פעיל שטרם שולם. תשלום שנרשם מתוקן בכרטסת הרופא.", 409);
  }
  await writeAuditLog({ userId: user.id, action: "BILLING_DOCUMENT_CANCEL", entityType: "OrderBillingDocument", entityId: id, details: { reason: cancelReason } });
}
