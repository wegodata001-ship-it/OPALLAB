"use client";

import { useCallback, useEffect, useState } from "react";
import { Ban, Pencil, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { apiGet, apiPatch, apiPost } from "@/lib/api/client";
import { PAYMENT_METHOD_LABELS } from "@/lib/constants/labels";
import {
  FINANCE_PAYMENT_METHOD_LABELS,
  LEDGER_RECEIPTS_NOTE,
  roundMoney,
  type FinanceIncomeRow,
  type FinancePaymentMethod,
  type LedgerReceiptRow,
} from "@/lib/finance/finance-shared";
import type { DateRange } from "@/lib/types";
import { BillingSection } from "@/components/finance/billing-section";
import { formatCurrency, formatDate } from "@/lib/utils";
import {
  CancelledTag,
  Field,
  PaymentMethodSelect,
  StatCard,
  StatusSelect,
  currentMonthRange,
  rangeParams,
  selectClass,
  toDateInput,
} from "@/components/finance/finance-ui";

type Doctor = { id: string; name: string };

interface FormState {
  id?: string;
  date: string;
  amount: string;
  source: string;
  paymentMethod: FinancePaymentMethod;
  doctorId: string;
  orderSerial: string;
  notes: string;
}

const emptyForm = (): FormState => ({
  date: toDateInput(new Date()),
  amount: "",
  source: "",
  paymentMethod: "CASH",
  doctorId: "",
  orderSerial: "",
  notes: "",
});

const DUPLICATE_HINT = "אין לרשום אותם פעמיים";

export function IncomesTab({ canModify }: { canModify: (createdByUserId: string) => boolean }) {
  const [range, setRange] = useState<DateRange>(currentMonthRange);
  const [q, setQ] = useState("");
  const [method, setMethod] = useState("");
  const [doctorId, setDoctorId] = useState("");
  const [status, setStatus] = useState("ACTIVE");
  const [incomes, setIncomes] = useState<FinanceIncomeRow[]>([]);
  const [receipts, setReceipts] = useState<LedgerReceiptRow[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<FinanceIncomeRow | null>(null);
  const [cancelReason, setCancelReason] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiGet<{ incomes: FinanceIncomeRow[]; ledgerReceipts: LedgerReceiptRow[]; doctors: Doctor[] }>(
        `/api/finance/incomes?${rangeParams(range, { q: q.trim() || undefined, method: method || undefined, doctorId: doctorId || undefined, status })}`,
      );
      setIncomes(data.incomes);
      setReceipts(data.ledgerReceipts);
      setDoctors(data.doctors);
    } catch (e) {
      setError(e instanceof Error ? e.message : "טעינה נכשלה");
    } finally {
      setLoading(false);
    }
  }, [range, q, method, doctorId, status]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 250);
    return () => clearTimeout(t);
  }, [load]);

  const save = async (confirmNotDuplicate = false) => {
    if (!form) return;
    setSaving(true);
    setFormError(null);
    const body = {
      date: form.date,
      amount: form.amount,
      source: form.source,
      paymentMethod: form.paymentMethod,
      doctorId: form.doctorId || null,
      orderSerial: form.orderSerial.trim() || null,
      notes: form.notes,
      confirmNotDuplicate,
    };
    try {
      if (form.id) await apiPatch(`/api/finance/incomes/${form.id}`, body);
      else await apiPost("/api/finance/incomes", body);
      setForm(null);
      setDuplicateWarning(null);
      await load();
    } catch (e) {
      const message = e instanceof Error ? e.message : "השמירה נכשלה";
      if (message.includes(DUPLICATE_HINT)) setDuplicateWarning(message);
      else setFormError(message);
    } finally {
      setSaving(false);
    }
  };

  const confirmCancel = async () => {
    if (!cancelTarget) return;
    setSaving(true);
    try {
      await apiPatch(`/api/finance/incomes/${cancelTarget.id}`, { action: "cancel", reason: cancelReason });
      setCancelTarget(null);
      setCancelReason("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "הביטול נכשל");
    } finally {
      setSaving(false);
    }
  };

  const manualTotal = roundMoney(incomes.filter((i) => i.status === "ACTIVE").reduce((s, i) => s + i.amount, 0));
  const receiptsTotal = roundMoney(receipts.reduce((s, r) => s + r.amount, 0));

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="הכנסות ידניות (בסינון)" value={formatCurrency(manualTotal)} tone="green" />
        <StatCard label="תקבולים מכרטסות רופאים" value={formatCurrency(receiptsTotal)} tone="blue" />
        <StatCard label="סה״כ התקבל" value={formatCurrency(roundMoney(manualTotal + receiptsTotal))} />
      </div>

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
            <div className="relative flex-1">
              <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input placeholder="חיפוש: מקור, הערות, רופא, הזמנה" value={q} onChange={(e) => setQ(e.target.value)} className="pr-10" />
            </div>
            <div className="w-40">
              <PaymentMethodSelect value={method} onChange={setMethod} allowAll />
            </div>
            <select aria-label="רופא" className={`${selectClass} lg:w-48`} value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
              <option value="">כל הרופאים</option>
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <div className="w-32">
              <StatusSelect value={status} onChange={setStatus} />
            </div>
            <Button onClick={() => { setForm(emptyForm()); setFormError(null); setDuplicateWarning(null); }}>
              <Plus className="h-4 w-4" />
              הוסף הכנסה
            </Button>
          </div>
          <DateRangeFilter value={range} onChange={setRange} />
          {error && <p className="text-sm text-red-600">{error}</p>}
        </CardContent>
      </Card>

      <BillingSection range={range} status={status} onLedgerChanged={() => void load()} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">הכנסות שנרשמו ידנית ({incomes.length})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {loading && incomes.length === 0 ? (
            <p className="text-sm text-slate-400">טוען…</p>
          ) : incomes.length === 0 ? (
            <p className="text-sm text-slate-400">אין הכנסות בסינון זה</p>
          ) : (
            incomes.map((i) => (
              <div key={i.id} className="flex flex-col gap-2 rounded-lg border bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold tabular-nums text-emerald-700">{formatCurrency(i.amount)}</span>
                    <span className="font-medium">{i.source}</span>
                    <span className="text-xs text-slate-500">{FINANCE_PAYMENT_METHOD_LABELS[i.paymentMethod]}</span>
                    {i.status === "CANCELLED" && <CancelledTag reason={i.cancelReason} />}
                  </div>
                  <p className="text-xs text-slate-500">
                    {formatDate(i.date)}
                    {i.doctorName ? ` · רופא: ${i.doctorName}` : ""}
                    {i.orderSerial ? ` · הזמנה: ${i.orderSerial}` : ""}
                    {i.createdByName ? ` · נרשם ע״י ${i.createdByName}` : ""}
                  </p>
                  {i.notes && <p className="text-xs text-slate-600">{i.notes}</p>}
                </div>
                {i.status === "ACTIVE" && canModify(i.createdByUserId) && (
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setFormError(null);
                        setDuplicateWarning(null);
                        setForm({
                          id: i.id,
                          date: toDateInput(i.date),
                          amount: String(i.amount),
                          source: i.source,
                          paymentMethod: i.paymentMethod,
                          doctorId: i.doctorId ?? "",
                          orderSerial: i.orderSerial ?? "",
                          notes: i.notes ?? "",
                        });
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      עריכה
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => { setCancelTarget(i); setCancelReason(""); }}>
                      <Ban className="h-3.5 w-3.5" />
                      ביטול
                    </Button>
                  </div>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">תקבולים מכרטסות רופאים — לקריאה בלבד ({receipts.length})</CardTitle>
          <p className="text-xs text-slate-500">{LEDGER_RECEIPTS_NOTE} רישום / תיקון תשלום מרופא נעשה במסך הכרטסות.</p>
        </CardHeader>
        <CardContent className="space-y-1.5">
          {receipts.length === 0 ? (
            <p className="text-sm text-slate-400">אין תקבולים בטווח זה</p>
          ) : (
            receipts.map((r) => (
              <div key={r.id} className="flex flex-wrap justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                <span>
                  {formatDate(r.date)} · {r.doctorName ?? "—"}
                  {r.paymentMethod ? ` · ${(PAYMENT_METHOD_LABELS as Record<string, string>)[r.paymentMethod] ?? r.paymentMethod}` : ""}
                  {r.referenceNumber ? ` · אסמכתא ${r.referenceNumber}` : ""}
                </span>
                <span className="font-semibold tabular-nums text-sky-700">{formatCurrency(r.amount)}</span>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <Modal open={Boolean(form)} onClose={() => setForm(null)} title={form?.id ? "עריכת הכנסה" : "הכנסה חדשה"} className="max-w-lg">
        {form && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void save(false);
            }}
          >
            <div className="grid grid-cols-2 gap-3">
              <Field label="תאריך *">
                <Input type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
              </Field>
              <Field label="סכום ₪ *">
                <Input type="number" min={0.01} step="0.01" required dir="ltr" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
              </Field>
            </div>
            <Field label="מקור ההכנסה *">
              <Input required maxLength={200} placeholder="לדוגמה: תשלום מזומן מלקוח פרטי" value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} />
            </Field>
            <Field label="אמצעי תשלום *">
              <PaymentMethodSelect value={form.paymentMethod} onChange={(v) => setForm({ ...form, paymentMethod: v as FinancePaymentMethod })} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="שיוך לרופא (אופציונלי)">
                <select className={selectClass} value={form.doctorId} onChange={(e) => setForm({ ...form, doctorId: e.target.value })}>
                  <option value="">ללא</option>
                  {doctors.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="מספר הזמנה (אופציונלי)">
                <Input dir="ltr" placeholder="OP26-1234" value={form.orderSerial} onChange={(e) => setForm({ ...form, orderSerial: e.target.value })} />
              </Field>
            </div>
            <Field label="הערות">
              <Textarea rows={2} maxLength={1000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </Field>
            {form.doctorId && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                שים לב: תשלום של רופא על עבודות נרשם בכרטסת הרופא ונכלל כאן אוטומטית. השתמש בהכנסה ידנית רק עבור כסף שלא נרשם בכרטסת.
              </p>
            )}
            {duplicateWarning && (
              <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                <p>{duplicateWarning}</p>
                <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => void save(true)}>
                  זו הכנסה נפרדת — שמור בכל זאת
                </Button>
              </div>
            )}
            {formError && <p className="text-sm text-red-600">{formError}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setForm(null)}>
                סגור
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "שומר…" : "שמור"}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={Boolean(cancelTarget)} onClose={() => setCancelTarget(null)} title="ביטול הכנסה" className="max-w-md">
        {cancelTarget && (
          <div className="space-y-3 text-sm">
            <p>
              ביטול הכנסה של <strong>{formatCurrency(cancelTarget.amount)}</strong> ({cancelTarget.source}). הרשומה נשמרת כמבוטלת ואינה נמחקת.
            </p>
            <Field label="סיבת ביטול *">
              <Input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} maxLength={500} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setCancelTarget(null)}>
                חזור
              </Button>
              <Button disabled={saving || !cancelReason.trim()} onClick={() => void confirmCancel()}>
                בטל הכנסה
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
