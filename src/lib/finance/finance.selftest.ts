import {
  findLikelyLedgerDuplicate,
  financeDayKey,
  parseFinanceAmount,
  summarizeFinance,
} from "./finance-shared";
import { resolveBillingPayment, ledgerPaymentMethod, UNPAID_METHOD } from "@/lib/finance/billing-shared";
import { canAccessFinance, canAccessModule, canApproveDeliveries, canManageBillingDocuments, canManageFinanceSettings } from "@/lib/permissions";
import { shipmentDeliveryState } from "@/lib/shipping/delivery-state";
import type { UserRole } from "@/lib/types";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

// ---- Amount validation ----
assert(parseFinanceAmount("120.5") === 120.5, "decimal amount");
assert(parseFinanceAmount(0) === null, "zero rejected");
assert(parseFinanceAmount(-5) === null, "negative rejected");
assert(parseFinanceAmount("1.005") === null, "more than 2 decimals rejected");
assert(parseFinanceAmount("abc") === null, "NaN rejected");
assert(parseFinanceAmount(1e9) === null, "absurd amount rejected");

// ---- Israel-day buckets ----
assert(financeDayKey(new Date("2026-12-21T23:30:00Z")) === "2026-12-22", "UTC late night is next Israeli day");

// ---- Report math: no double counting, cancelled excluded, float-safe ----
const d = (s: string) => new Date(s);
const summary = summarizeFinance({
  incomes: [
    { date: d("2026-12-01T10:00:00Z"), amount: 0.1, status: "ACTIVE" },
    { date: d("2026-12-01T11:00:00Z"), amount: 0.2, status: "ACTIVE" },
    { date: d("2026-12-02T10:00:00Z"), amount: 999, status: "CANCELLED" },
    { date: d("2026-11-15T10:00:00Z"), amount: 100, status: "ACTIVE" },
  ],
  expenses: [
    { date: d("2026-12-01T09:00:00Z"), amount: 50, categoryId: "c1", categoryName: "חומרים", status: "ACTIVE" },
    { date: d("2026-12-03T09:00:00Z"), amount: 25.5, categoryId: "c2", categoryName: "שכירות", status: "ACTIVE" },
    { date: d("2026-12-03T09:00:00Z"), amount: 400, categoryId: "c2", categoryName: "שכירות", status: "CANCELLED" },
  ],
  ledgerReceipts: [
    { id: "p1", date: d("2026-12-02T08:00:00Z"), amount: 300 },
    { id: "p1", date: d("2026-12-02T08:00:00Z"), amount: 300 },
  ],
});
assert(summary.manualIncomeTotal === 100.3, `manual income total ${summary.manualIncomeTotal}`);
assert(summary.ledgerReceiptsTotal === 300, `ledger receipt counted once (${summary.ledgerReceiptsTotal})`);
assert(summary.incomeTotal === 400.3, `income total ${summary.incomeTotal}`);
assert(summary.expenseTotal === 75.5, `expense total ${summary.expenseTotal}`);
assert(summary.balance === 324.8, `balance ${summary.balance}`);
assert(summary.byMonth.map((m) => m.key).join() === "2026-11,2026-12", "months sorted");
const dec = summary.byMonth.find((m) => m.key === "2026-12")!;
assert(dec.income === 300.3 && dec.expenses === 75.5 && dec.balance === 224.8, "december bucket");
const dec1 = summary.byDay.find((x) => x.key === "2026-12-01")!;
assert(dec1.manualIncome === 0.3 && dec1.expenses === 50 && dec1.balance === -49.7, "day bucket");
assert(summary.byCategory[0].name === "חומרים" && summary.byCategory[1].total === 25.5, "category breakdown excludes cancelled");

// ---- Ledger duplicate guard ----
const receipts = [{ doctorId: "doc1", amount: 300, date: d("2026-12-02T08:00:00Z") }];
assert(findLikelyLedgerDuplicate({ doctorId: "doc1", amount: 300, date: d("2026-12-03T00:00:00Z") }, receipts), "same doctor/amount within 3 days is flagged");
assert(!findLikelyLedgerDuplicate({ doctorId: "doc1", amount: 300, date: d("2026-12-09T00:00:00Z") }, receipts), "outside window not flagged");
assert(!findLikelyLedgerDuplicate({ doctorId: "doc2", amount: 300, date: d("2026-12-02T00:00:00Z") }, receipts), "other doctor not flagged");
assert(!findLikelyLedgerDuplicate({ doctorId: null, amount: 300, date: d("2026-12-02T00:00:00Z") }, receipts), "no doctor link not flagged");

// ---- Permissions: admin/owner by role; others only with an explicit grant; never doctors/couriers ----
const u = (roles: UserRole[], financeAccess?: boolean) => ({ role: roles[0], roles, financeAccess });
assert(canAccessFinance(u(["ADMIN"])), "admin has finance");
assert(canAccessFinance(u(["OWNER"])), "owner has finance");
assert(!canAccessFinance(u(["SECRETARY"])), "secretary has no finance by default");
assert(canAccessFinance(u(["SECRETARY"], true)), "secretary with explicit grant");
assert(!canAccessFinance(u(["DESIGNER"])), "designer has no finance");
assert(!canAccessFinance(u(["DOCTOR"], true)), "doctor never gets finance even if flagged");
assert(!canAccessFinance(u(["COURIER"], true)), "courier never gets finance even if flagged");
assert(!canAccessModule(u(["SECRETARY"], true), "deleted-orders"), "finance grant does not leak other modules");
assert(canManageFinanceSettings(u(["ADMIN"])) && !canManageFinanceSettings(u(["SECRETARY"])), "only admin/owner manage finance settings");

// ---- Delivery state: arrival never becomes delivery on its own ----
assert(shipmentDeliveryState({ arrivedAt: null, deliveredAt: null, orderStatus: "SHIPPED" }) === "IN_TRANSIT", "in transit");
assert(shipmentDeliveryState({ arrivedAt: new Date(), deliveredAt: null, orderStatus: "SHIPPED" }) === "ARRIVED", "arrived only");
assert(shipmentDeliveryState({ arrivedAt: new Date(), deliveredAt: new Date(), orderStatus: "SHIPPED" }) === "PENDING_APPROVAL", "courier delivered -> awaiting manager");
assert(shipmentDeliveryState({ arrivedAt: new Date(), deliveredAt: new Date(), deliveryApprovedAt: new Date(), orderStatus: "DELIVERED" }) === "DELIVERED", "manager approved");
assert(shipmentDeliveryState({ arrivedAt: new Date(), deliveredAt: new Date(), orderStatus: "DELIVERED" }) === "DELIVERED", "delivered");

// delivery approval / billing permissions
assert(canApproveDeliveries(u(["ADMIN"])) && canApproveDeliveries(u(["OWNER"])), "admin/owner approve deliveries");
for (const r of ["SECRETARY", "PACKAGING", "COURIER", "DOCTOR", "DESIGNER"] as UserRole[]) {
  assert(!canApproveDeliveries(u([r], true)), `${r} cannot approve deliveries`);
  assert(!canManageBillingDocuments(u([r], true)), `${r} cannot manage billing documents`);
}

// billing financial meaning
const inv = resolveBillingPayment({ documentType: "TAX_INVOICE", paymentChoice: "CASH", paymentReceivedConfirmed: true });
assert(inv.paymentStatus === "AWAITING_PAYMENT" && !inv.createsLedgerReceipt, "tax invoice is never a receipt");
const unconfirmed = resolveBillingPayment({ documentType: "TAX_INVOICE_RECEIPT", paymentChoice: "TRANSFER", paymentReceivedConfirmed: false });
assert(unconfirmed.paymentStatus === "AWAITING_PAYMENT" && !unconfirmed.createsLedgerReceipt, "receipt needs confirmation");
const unpaid = resolveBillingPayment({ documentType: "TAX_INVOICE_RECEIPT", paymentChoice: UNPAID_METHOD, paymentReceivedConfirmed: true });
assert(unpaid.paymentStatus === "AWAITING_PAYMENT" && unpaid.paymentMethod === null, "unpaid choice stays awaiting");
const paid = resolveBillingPayment({ documentType: "TAX_INVOICE_RECEIPT", paymentChoice: "CREDIT_CARD", paymentReceivedConfirmed: true });
assert(paid.paymentStatus === "PAID" && paid.createsLedgerReceipt && paid.paymentMethod === "CREDIT_CARD", "confirmed receipt");
assert(ledgerPaymentMethod("OTHER") === null && ledgerPaymentMethod("CHECK") === "CHECK", "ledger method mapping");
assert(shipmentDeliveryState({ arrivedAt: null, deliveredAt: null, orderStatus: "DELIVERED" }) === "DELIVERED", "legacy DELIVERED order");

console.log("finance.selftest: ALL PASSED");
