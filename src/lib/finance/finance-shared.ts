/** Client-safe finance types, labels and report math (no Prisma). */

export type FinancePaymentMethod = "CASH" | "CREDIT_CARD" | "TRANSFER" | "CHECK" | "OTHER";
export type FinanceEntryStatus = "ACTIVE" | "CANCELLED";

export const FINANCE_PAYMENT_METHODS: FinancePaymentMethod[] = ["CASH", "CREDIT_CARD", "TRANSFER", "CHECK", "OTHER"];

export const FINANCE_PAYMENT_METHOD_LABELS: Record<FinancePaymentMethod, string> = {
  CASH: "מזומן",
  CREDIT_CARD: "אשראי",
  TRANSFER: "העברה בנקאית",
  CHECK: "צ'ק",
  OTHER: "אחר",
};

export const FINANCE_REPORT_NOTE =
  "דוח תזרים תפעולי (כסף שהתקבל / שולם בפועל) — אינו דוח רווח והפסד מלא. חיובי עבודות בכרטסות אינם הכנסה עד שמתקבל תשלום.";

export const LEDGER_RECEIPTS_NOTE =
  "תקבולים מרופאים שנרשמו בכרטסת נכללים אוטומטית — אין לרשום אותם שוב כהכנסה ידנית.";

export const FINANCE_MAX_AMOUNT = 10_000_000;
export const FINANCE_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const FINANCE_ATTACHMENT_MIME = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];

export interface FinanceIncomeRow {
  id: string;
  date: Date;
  amount: number;
  source: string;
  paymentMethod: FinancePaymentMethod;
  notes: string | null;
  doctorId: string | null;
  doctorName: string | null;
  orderId: string | null;
  orderSerial: string | null;
  status: FinanceEntryStatus;
  cancelReason: string | null;
  createdByUserId: string;
  createdByName: string | null;
  createdAt: Date;
}

export interface FinanceExpenseRow {
  id: string;
  date: Date;
  amount: number;
  categoryId: string;
  categoryName: string;
  payee: string | null;
  paymentMethod: FinancePaymentMethod;
  description: string | null;
  attachmentName: string | null;
  attachmentUrl: string | null;
  status: FinanceEntryStatus;
  cancelReason: string | null;
  createdByUserId: string;
  createdByName: string | null;
  createdAt: Date;
}

/** Doctor payment already recorded in a ledger (Payment.type = PAYMENT). Read-only here. */
export interface LedgerReceiptRow {
  id: string;
  date: Date;
  amount: number;
  doctorId: string | null;
  doctorName: string | null;
  paymentMethod: string | null;
  description: string | null;
  referenceNumber: string | null;
}

export interface FinanceCategoryRow {
  id: string;
  name: string;
  isActive: boolean;
  sortOrder: number;
}

export interface FinancePeriodTotals {
  key: string;
  manualIncome: number;
  ledgerReceipts: number;
  income: number;
  expenses: number;
  balance: number;
}

export interface FinanceReportSummary {
  manualIncomeTotal: number;
  ledgerReceiptsTotal: number;
  incomeTotal: number;
  expenseTotal: number;
  balance: number;
  byDay: FinancePeriodTotals[];
  byMonth: FinancePeriodTotals[];
  byCategory: { categoryId: string; name: string; total: number }[];
}

export function isFinancePaymentMethod(value: unknown): value is FinancePaymentMethod {
  return typeof value === "string" && (FINANCE_PAYMENT_METHODS as string[]).includes(value);
}

/** Rounds to agorot so float sums never drift. */
export function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Validates a user-entered amount (positive, finite, ≤ 2 decimals, sane ceiling). */
export function parseFinanceAmount(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : NaN;
  if (!Number.isFinite(n) || n <= 0 || n > FINANCE_MAX_AMOUNT) return null;
  if (Math.abs(roundMoney(n) - n) > 1e-9) return null;
  return n;
}

/** Calendar day in Israel time (YYYY-MM-DD) — report buckets follow the lab's local day. */
export function financeDayKey(date: Date): string {
  return date.toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
}

export function financeMonthKey(date: Date): string {
  return financeDayKey(date).slice(0, 7);
}

type Activeish = { status: FinanceEntryStatus };

/**
 * Cash report: manual incomes + ledger receipts (each counted once, from its own table),
 * minus expenses. Cancelled entries are excluded.
 */
export function summarizeFinance(input: {
  incomes: (Pick<FinanceIncomeRow, "date" | "amount"> & Activeish)[];
  expenses: (Pick<FinanceExpenseRow, "date" | "amount" | "categoryId" | "categoryName"> & Activeish)[];
  ledgerReceipts: Pick<LedgerReceiptRow, "id" | "date" | "amount">[];
}): FinanceReportSummary {
  const incomes = input.incomes.filter((i) => i.status === "ACTIVE");
  const expenses = input.expenses.filter((e) => e.status === "ACTIVE");
  const seenReceipts = new Set<string>();
  const receipts = input.ledgerReceipts.filter((r) => {
    if (seenReceipts.has(r.id)) return false;
    seenReceipts.add(r.id);
    return true;
  });

  const day = new Map<string, FinancePeriodTotals>();
  const month = new Map<string, FinancePeriodTotals>();
  const bucket = (map: Map<string, FinancePeriodTotals>, key: string) => {
    let b = map.get(key);
    if (!b) {
      b = { key, manualIncome: 0, ledgerReceipts: 0, income: 0, expenses: 0, balance: 0 };
      map.set(key, b);
    }
    return b;
  };
  const add = (date: Date, field: "manualIncome" | "ledgerReceipts" | "expenses", amount: number) => {
    for (const b of [bucket(day, financeDayKey(date)), bucket(month, financeMonthKey(date))]) {
      b[field] += amount;
    }
  };

  for (const i of incomes) add(i.date, "manualIncome", i.amount);
  for (const r of receipts) add(r.date, "ledgerReceipts", r.amount);
  const byCategory = new Map<string, { categoryId: string; name: string; total: number }>();
  for (const e of expenses) {
    add(e.date, "expenses", e.amount);
    const c = byCategory.get(e.categoryId) ?? { categoryId: e.categoryId, name: e.categoryName, total: 0 };
    c.total += e.amount;
    byCategory.set(e.categoryId, c);
  }

  const finalize = (map: Map<string, FinancePeriodTotals>) =>
    [...map.values()]
      .map((b) => {
        const manualIncome = roundMoney(b.manualIncome);
        const ledgerReceipts = roundMoney(b.ledgerReceipts);
        const income = roundMoney(manualIncome + ledgerReceipts);
        const exp = roundMoney(b.expenses);
        return { key: b.key, manualIncome, ledgerReceipts, income, expenses: exp, balance: roundMoney(income - exp) };
      })
      .sort((a, b) => a.key.localeCompare(b.key));

  const manualIncomeTotal = roundMoney(incomes.reduce((s, i) => s + i.amount, 0));
  const ledgerReceiptsTotal = roundMoney(receipts.reduce((s, r) => s + r.amount, 0));
  const incomeTotal = roundMoney(manualIncomeTotal + ledgerReceiptsTotal);
  const expenseTotal = roundMoney(expenses.reduce((s, e) => s + e.amount, 0));
  return {
    manualIncomeTotal,
    ledgerReceiptsTotal,
    incomeTotal,
    expenseTotal,
    balance: roundMoney(incomeTotal - expenseTotal),
    byDay: finalize(day),
    byMonth: finalize(month),
    byCategory: [...byCategory.values()]
      .map((c) => ({ ...c, total: roundMoney(c.total) }))
      .sort((a, b) => b.total - a.total),
  };
}

const DUPLICATE_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

/** A manual income that looks like a doctor payment already in the ledger (same doctor + amount, ±3 days). */
export function findLikelyLedgerDuplicate<T extends Pick<LedgerReceiptRow, "doctorId" | "amount" | "date">>(
  income: { doctorId: string | null; amount: number; date: Date },
  receipts: T[],
): T | null {
  if (!income.doctorId) return null;
  return (
    receipts.find(
      (r) =>
        r.doctorId === income.doctorId &&
        Math.abs(r.amount - income.amount) < 0.005 &&
        Math.abs(r.date.getTime() - income.date.getTime()) <= DUPLICATE_WINDOW_MS,
    ) ?? null
  );
}
