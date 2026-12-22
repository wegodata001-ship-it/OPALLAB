import type { TransactionType } from "@/lib/types";
import { ledgerMonthKey, signedLedgerAmount } from "@/lib/accounts/doctor-monthly-ledger";

/** month: 1–12, or null for the whole year. */
export type LedgerPeriod = { year: number; month: number | null };

export type LedgerRow = {
  id: string;
  type: TransactionType;
  amount: number;
  createdAt: Date | string;
};

const LEDGER_TYPES: TransactionType[] = ["PAYMENT", "CHARGE", "ADJUSTMENT"];

export function parseLedgerPeriod(yearRaw: string | null | undefined, monthRaw: string | null | undefined): LedgerPeriod | null {
  const year = Number(yearRaw);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
  if (monthRaw == null || monthRaw === "" || monthRaw === "all") return { year, month: null };
  const month = Number(monthRaw);
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  return { year, month };
}

function periodBounds(period: LedgerPeriod): { first: string; last: string } {
  if (period.month) {
    const key = `${period.year}-${String(period.month).padStart(2, "0")}`;
    return { first: key, last: key };
  }
  return { first: `${period.year}-01`, last: `${period.year}-12` };
}

export function ledgerPeriodLabel(period: LedgerPeriod): string {
  if (!period.month) return `שנת ${period.year}`;
  return new Date(Date.UTC(period.year, period.month - 1, 15)).toLocaleDateString("he-IL", { month: "long", year: "numeric", timeZone: "UTC" });
}

/**
 * Charges and payments inside the period plus opening/closing balances, derived backwards from the
 * official current balance (Doctor.balance) exactly like the monthly ledger — nothing is recomputed
 * or written. Negative balance = the doctor owes the lab.
 */
export function summarizeLedgerPeriod<T extends LedgerRow>(rows: T[], currentBalance: number, period: LedgerPeriod) {
  const { first, last } = periodBounds(period);
  let charges = 0;
  let payments = 0;
  let after = 0;
  const entries: T[] = [];
  for (const row of rows) {
    if (!LEDGER_TYPES.includes(row.type)) continue;
    const key = ledgerMonthKey(row.createdAt);
    if (key > last) {
      after += signedLedgerAmount(row);
    } else if (key >= first) {
      entries.push(row);
      if (row.type === "PAYMENT") payments += row.amount;
      else charges += row.amount;
    }
  }
  entries.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const closing = currentBalance - after;
  const opening = closing - (payments - charges);
  return {
    entries,
    charges: round2(charges),
    payments: round2(payments),
    opening: round2(opening),
    closing: round2(closing),
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
