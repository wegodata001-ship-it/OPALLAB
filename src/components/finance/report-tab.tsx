"use client";

import { useCallback, useEffect, useState } from "react";
import { FileSpreadsheet, FileText } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { apiGet } from "@/lib/api/client";
import { FINANCE_REPORT_NOTE, type FinanceCategoryRow, type FinancePeriodTotals, type FinanceReportSummary } from "@/lib/finance/finance-shared";
import type { DateRange } from "@/lib/types";
import { cn, formatCurrency } from "@/lib/utils";
import { StatCard, currentMonthRange, rangeParams, selectClass } from "@/components/finance/finance-ui";

function PeriodTable({ title, rows }: { title: string; rows: FinancePeriodTotals[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        {rows.length === 0 ? (
          <p className="text-sm text-slate-400">אין נתונים בטווח זה</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-xs text-slate-500">
                <th className="py-2 text-right">תקופה</th>
                <th className="text-right">הכנסות ידניות</th>
                <th className="text-right">תקבולי כרטסת</th>
                <th className="text-right">סה״כ הכנסות</th>
                <th className="text-right">הוצאות</th>
                <th className="text-right">יתרה</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-b last:border-0 tabular-nums">
                  <td className="py-1.5" dir="ltr">
                    {r.key}
                  </td>
                  <td>{formatCurrency(r.manualIncome)}</td>
                  <td>{formatCurrency(r.ledgerReceipts)}</td>
                  <td className="font-medium text-emerald-700">{formatCurrency(r.income)}</td>
                  <td className="text-red-700">{formatCurrency(r.expenses)}</td>
                  <td className={cn("font-semibold", r.balance < 0 ? "text-red-700" : "text-slate-900")}>{formatCurrency(r.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}

export function ReportTab() {
  const [range, setRange] = useState<DateRange>(currentMonthRange);
  const [categoryId, setCategoryId] = useState("");
  const [categories, setCategories] = useState<FinanceCategoryRow[]>([]);
  const [summary, setSummary] = useState<FinanceReportSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    apiGet<{ categories: FinanceCategoryRow[] }>("/api/finance/categories")
      .then((d) => setCategories(d.categories))
      .catch(() => undefined);
  }, []);

  const query = rangeParams(range, { categoryId: categoryId || undefined });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiGet<{ summary: FinanceReportSummary }>(`/api/finance/report?${query}`);
      setSummary(data.summary);
    } catch (e) {
      setError(e instanceof Error ? e.message : "טעינת הדוח נכשלה");
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 200);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex flex-wrap items-end gap-3">
            <DateRangeFilter value={range} onChange={setRange} />
            <select aria-label="קטגוריית הוצאה" className={`${selectClass} w-48`} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">כל קטגוריות ההוצאה</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex gap-2">
            <a
              href={`/api/finance/report?${query}&format=xlsx`}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800 hover:bg-emerald-100"
            >
              <FileSpreadsheet className="h-4 w-4" />
              ייצוא Excel
            </a>
            <a
              href={`/api/finance/report?${query}&format=pdf`}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <FileText className="h-4 w-4" />
              ייצוא PDF
            </a>
          </div>
        </CardContent>
      </Card>

      <p className="rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">
        {FINANCE_REPORT_NOTE} סינון קטגוריה חל על ההוצאות בלבד.
      </p>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {loading && !summary && <p className="text-sm text-slate-400">טוען…</p>}

      {summary && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <StatCard label="הכנסות ידניות" value={formatCurrency(summary.manualIncomeTotal)} tone="green" />
            <StatCard label="תקבולים מכרטסות" value={formatCurrency(summary.ledgerReceiptsTotal)} tone="blue" />
            <StatCard label="סה״כ הכנסות" value={formatCurrency(summary.incomeTotal)} tone="green" />
            <StatCard label="סה״כ הוצאות" value={formatCurrency(summary.expenseTotal)} tone="red" />
            <StatCard label="יתרה" value={formatCurrency(summary.balance)} tone={summary.balance < 0 ? "red" : "slate"} />
          </div>
          <PeriodTable title="לפי חודש" rows={summary.byMonth} />
          <PeriodTable title="לפי יום" rows={summary.byDay} />
          {summary.byCategory.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">הוצאות לפי קטגוריה</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1.5">
                {summary.byCategory.map((c) => (
                  <div key={c.categoryId} className="flex justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm">
                    <span>{c.name}</span>
                    <span className="font-semibold tabular-nums text-red-700">{formatCurrency(c.total)}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
