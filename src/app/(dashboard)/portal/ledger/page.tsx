"use client";

import { useMemo, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { Header } from "@/components/layout/sidebar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useDoctorPortalData } from "@/components/portal/portal-shared";
import { buildMonthlyLedger, formatMonthLabel, ledgerMonthKey, signedLedgerAmount } from "@/lib/accounts/doctor-monthly-ledger";
import { ledgerPeriodLabel, summarizeLedgerPeriod, type LedgerPeriod } from "@/lib/portal/doctor-ledger";
import { PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS, TRANSACTION_TYPE_LABELS } from "@/lib/constants/labels";
import { downloadFileFromApi } from "@/lib/export";
import { cn, formatCurrency, formatDate } from "@/lib/utils";

const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);

export default function PortalLedgerPage() {
  const { doctor, payments } = useDoctorPortalData();
  const nowKey = ledgerMonthKey(new Date());
  const [year, setYear] = useState(Number(nowKey.slice(0, 4)));
  const [month, setMonth] = useState<number | null>(Number(nowKey.slice(5, 7)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const years = useMemo(() => {
    const set = new Set<number>([Number(nowKey.slice(0, 4))]);
    for (const p of payments) set.add(Number(ledgerMonthKey(p.createdAt).slice(0, 4)));
    return [...set].sort((a, b) => b - a);
  }, [payments, nowKey]);

  if (!doctor) return null;

  const period: LedgerPeriod = { year, month };
  const summary = summarizeLedgerPeriod(payments, doctor.balance, period);
  const monthly = buildMonthlyLedger(payments, doctor.balance).filter((row) => row.month.startsWith(`${year}-`));

  async function downloadPdf() {
    setBusy(true);
    setError(null);
    try {
      await downloadFileFromApi("/api/portal/ledger-pdf", { year, month }, month ? `ledger-${year}-${String(month).padStart(2, "0")}.pdf` : `ledger-${year}.pdf`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "הורדת הקובץ נכשלה");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Header
        title="כרטסת ותשלומים"
        description={`${ledgerPeriodLabel(period)} · ${PAYMENT_STATUS_LABELS[doctor.paymentStatus]}`}
        actions={
          <Button size="sm" onClick={() => void downloadPdf()} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            הורדת PDF
          </Button>
        }
      />
      {error ? <p className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="שנה" className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm">
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <select value={month ?? "all"} onChange={(e) => setMonth(e.target.value === "all" ? null : Number(e.target.value))} aria-label="חודש" className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm">
          <option value="all">כל השנה</option>
          {MONTHS.map((m) => <option key={m} value={m}>{formatMonthLabel(`${year}-${String(m).padStart(2, "0")}`)}</option>)}
        </select>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Summary label="יתרת פתיחה" value={summary.opening} />
        <Summary label="חיובים בתקופה" value={summary.charges} tone="red" />
        <Summary label="תשלומים ששולמו" value={summary.payments} tone="emerald" />
        <Summary label="יתרה בסוף התקופה" value={summary.closing} signed />
        <Summary label="יתרה נוכחית" value={doctor.balance} signed strong />
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">סיכום חודשי {year}</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            {monthly.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-400">אין תנועות בשנה זו</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-right text-slate-500">
                    <th className="p-2 font-medium">חודש</th>
                    <th className="p-2 font-medium">חיובים</th>
                    <th className="p-2 font-medium">תשלומים</th>
                    <th className="p-2 font-medium">יתרה</th>
                  </tr>
                </thead>
                <tbody>
                  {monthly.map((row) => {
                    const m = Number(row.month.slice(5, 7));
                    return (
                      <tr key={row.month} onClick={() => setMonth(m)} className={cn("cursor-pointer border-b hover:bg-slate-50", month === m && "bg-amber-50/60")}>
                        <td className="p-2 font-medium">{formatMonthLabel(row.month)}</td>
                        <td className="p-2 tabular-nums text-red-600">{formatCurrency(row.charges)}</td>
                        <td className="p-2 tabular-nums text-emerald-600">{formatCurrency(row.payments)}</td>
                        <td className={cn("p-2 font-semibold tabular-nums", row.closingBalance < 0 ? "text-red-600" : "text-slate-900")}>{formatCurrency(row.closingBalance)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle className="text-base">תנועות — {ledgerPeriodLabel(period)}</CardTitle>
          </CardHeader>
          <CardContent className="max-h-[36rem] space-y-2 overflow-y-auto">
            {summary.entries.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-400">אין תנועות בתקופה זו</p>
            ) : (
              summary.entries.map((p) => {
                const signed = signedLedgerAmount(p);
                return (
                  <div key={p.id} className="rounded-xl border p-3 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <span className={cn("text-base font-bold tabular-nums", signed >= 0 ? "text-emerald-600" : "text-red-600")}>
                        {signed >= 0 ? "+" : "−"}{formatCurrency(Math.abs(signed))}
                      </span>
                      <span className="text-xs text-slate-400">{formatDate(p.createdAt)} · {TRANSACTION_TYPE_LABELS[p.type] ?? p.type}</span>
                    </div>
                    {p.serialNumber ? <p className="mt-1 font-medium text-opal-gold-dark">עבודה {p.serialNumber}</p> : null}
                    {p.patientName ? <p className="text-slate-600">מטופל: {p.patientName}</p> : null}
                    {p.description ? <p className="mt-0.5 text-slate-500">{p.description}</p> : null}
                    <div className="mt-1 flex flex-wrap gap-2 text-xs text-slate-400">
                      {p.paymentMethod ? <span>{PAYMENT_METHOD_LABELS[p.paymentMethod]}</span> : null}
                      {p.referenceNumber ? <span>אסמכתא: {p.referenceNumber}</span> : null}
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function Summary({ label, value, tone, signed, strong }: { label: string; value: number; tone?: "red" | "emerald"; signed?: boolean; strong?: boolean }) {
  const color = tone === "red" ? "text-red-600" : tone === "emerald" ? "text-emerald-600" : signed && value < 0 ? "text-red-600" : "text-slate-900";
  return (
    <div className={cn("rounded-2xl border bg-white p-4 shadow-sm", strong && "border-slate-900 bg-slate-900")}>
      <p className={cn("text-xs", strong ? "text-slate-400" : "text-slate-500")}>{label}</p>
      <p className={cn("mt-1 text-xl font-bold tabular-nums", strong ? (value < 0 ? "text-red-400" : "text-white") : color)}>{formatCurrency(value)}</p>
    </div>
  );
}
