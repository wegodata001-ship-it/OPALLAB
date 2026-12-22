/** Client-safe billing-document types, labels and rules (no Prisma). */
import type { FinancePaymentMethod } from "@/lib/finance/finance-shared";

export type BillingDocumentType = "TAX_INVOICE" | "TAX_INVOICE_RECEIPT";
export type BillingPaymentStatus = "AWAITING_PAYMENT" | "PAID";
export type BillingIssueStatus = "NOT_ISSUED" | "ISSUED_EXTERNALLY";

export const BILLING_DOCUMENT_TYPES: BillingDocumentType[] = ["TAX_INVOICE", "TAX_INVOICE_RECEIPT"];

export const BILLING_DOCUMENT_TYPE_LABELS: Record<BillingDocumentType, string> = {
  TAX_INVOICE: "חשבונית מס",
  TAX_INVOICE_RECEIPT: "חשבונית מס קבלה",
};

export const BILLING_PAYMENT_STATUS_LABELS: Record<BillingPaymentStatus, string> = {
  AWAITING_PAYMENT: "ממתין לתשלום",
  PAID: "שולם",
};

export const BILLING_ISSUE_STATUS_LABELS: Record<BillingIssueStatus, string> = {
  NOT_ISSUED: "טרם הופק — נדרשת הפקה במערכת חשבוניות",
  ISSUED_EXTERNALLY: "הופק במערכת חשבוניות חיצונית",
};

/** Shown wherever a document is displayed: this system records the choice, it does not issue legal documents. */
export const BILLING_NOT_LEGAL_NOTE =
  "המערכת אינה מחוברת למערכת הפקת חשבוניות. כאן נשמרים הבחירה והמעקב בלבד — יש להפיק את המסמך החוקי במערכת החשבוניות ולרשום את מספרו.";

/** "טרם שולם" in the UI. */
export const UNPAID_METHOD = "UNPAID" as const;
export type BillingPaymentChoice = FinancePaymentMethod | typeof UNPAID_METHOD;

export function isBillingDocumentType(value: unknown): value is BillingDocumentType {
  return value === "TAX_INVOICE" || value === "TAX_INVOICE_RECEIPT";
}

/**
 * Financial meaning of the manager's choice:
 * - חשבונית מס → always awaiting payment (an invoice is not a receipt), even if a method was picked.
 * - חשבונית מס קבלה → a receipt only when a real method was picked AND the manager confirmed the money arrived.
 */
export function resolveBillingPayment(input: {
  documentType: BillingDocumentType;
  paymentChoice: BillingPaymentChoice;
  paymentReceivedConfirmed: boolean;
}): { paymentStatus: BillingPaymentStatus; paymentMethod: FinancePaymentMethod | null; createsLedgerReceipt: boolean } {
  const method = input.paymentChoice === UNPAID_METHOD ? null : input.paymentChoice;
  const paid =
    input.documentType === "TAX_INVOICE_RECEIPT" && method !== null && input.paymentReceivedConfirmed === true;
  return { paymentStatus: paid ? "PAID" : "AWAITING_PAYMENT", paymentMethod: method, createsLedgerReceipt: paid };
}

/** Ledger Payment.paymentMethod has no "OTHER" — it is stored as null with the method in the description. */
export function ledgerPaymentMethod(method: FinancePaymentMethod | null): "CASH" | "CHECK" | "TRANSFER" | "CREDIT_CARD" | null {
  return method === "CASH" || method === "CHECK" || method === "TRANSFER" || method === "CREDIT_CARD" ? method : null;
}

export interface BillingQueueRow {
  orderId: string;
  serialNumber: string;
  doctorId: string | null;
  doctorName: string | null;
  patientName: string | null;
  totalPrice: number | null;
  pricePending: boolean;
  deliveredAt: Date | null;
  deliveryApprovedAt: Date;
  deliveryRecipientName: string | null;
  /** A cancelled document exists — creating again reuses that record. */
  hasCancelledDocument: boolean;
}

export interface BillingDocumentRow {
  id: string;
  orderId: string;
  serialNumber: string;
  doctorName: string | null;
  documentType: BillingDocumentType;
  amount: number;
  documentDate: Date;
  paymentMethod: FinancePaymentMethod | null;
  paymentStatus: BillingPaymentStatus;
  paidAt: Date | null;
  ledgerPaymentId: string | null;
  notes: string | null;
  issueStatus: BillingIssueStatus;
  externalDocNumber: string | null;
  status: "ACTIVE" | "CANCELLED";
  cancelReason: string | null;
  createdAt: Date;
}

export interface BillingDraft {
  orderId: string;
  serialNumber: string;
  doctorId: string | null;
  doctorName: string | null;
  patientName: string | null;
  totalPrice: number | null;
  pricePending: boolean;
  deliveredAt: Date | null;
  deliveryApprovedAt: Date | null;
  existingDocumentStatus: "ACTIVE" | "CANCELLED" | null;
  /** Ledger payments already recorded for this order (shown to avoid double receipts). */
  existingLedgerPayments: { id: string; amount: number; date: Date; linked: boolean }[];
  activeManualIncomeTotal: number;
}
