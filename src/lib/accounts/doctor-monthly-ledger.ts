import type { Payment } from "@/lib/types";

/** Same sign convention as the accounts module: payments +, charges / price adjustments −. */
export function signedLedgerAmount(p: Pick<Payment, "type" | "amount">): number {
  if (p.type === "PAYMENT") return p.amount;
  if (p.type === "CHARGE" || p.type === "ADJUSTMENT") return -p.amount;
  return 0;
}

export type MonthlyLedgerRow = {
  /** YYYY-MM */
  month: string;
  charges: number;
  payments: number;
  /** payments − charges for the month */
  net: number;
  /** Balance at month end, anchored to the official current balance. Negative = doctor owes. */
  closingBalance: number;
  entries: Payment[];
};

const MONTH_PARTS = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit" });

/** YYYY-MM in lab time, so the browser view and server-rendered PDFs group identically. */
export function ledgerMonthKey(d: Date | string): string {
  const parts = MONTH_PARTS.formatToParts(new Date(d));
  const year = parts.find((part) => part.type === "year")?.value ?? "0000";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  return `${year}-${month}`;
}

const monthKey = ledgerMonthKey;

/**
 * Group a doctor's ledger by calendar month (newest first). Closing balances are derived
 * backwards from `currentBalance` (Doctor.balance) so they always match the official balance,
 * even when an opening balance pre-dates the ledger rows.
 */
export function buildMonthlyLedger(payments: Payment[], currentBalance: number): MonthlyLedgerRow[] {
  const relevant = payments.filter((p) => p.type === "PAYMENT" || p.type === "CHARGE" || p.type === "ADJUSTMENT");
  const groups = new Map<string, Payment[]>();
  for (const p of relevant) {
    const key = monthKey(new Date(p.createdAt));
    const list = groups.get(key);
    if (list) list.push(p);
    else groups.set(key, [p]);
  }
  const months = [...groups.keys()].sort().reverse();
  let balanceAfter = currentBalance;
  return months.map((month) => {
    const entries = groups
      .get(month)!
      .slice()
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    let charges = 0;
    let paid = 0;
    for (const e of entries) {
      if (e.type === "PAYMENT") paid += e.amount;
      else charges += e.amount;
    }
    const net = paid - charges;
    const row: MonthlyLedgerRow = {
      month,
      charges: round2(charges),
      payments: round2(paid),
      net: round2(net),
      closingBalance: round2(balanceAfter),
      entries,
    };
    balanceAfter -= net;
    return row;
  });
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function formatMonthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(y!, (m ?? 1) - 1, 1).toLocaleDateString("he-IL", { month: "long", year: "numeric" });
}
