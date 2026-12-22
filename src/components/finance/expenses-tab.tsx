"use client";

import { useCallback, useEffect, useState } from "react";
import { Ban, Paperclip, Pencil, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { apiGet, apiPatch, apiPost, apiPut } from "@/lib/api/client";
import {
  FINANCE_ATTACHMENT_MAX_BYTES,
  FINANCE_ATTACHMENT_MIME,
  FINANCE_PAYMENT_METHOD_LABELS,
  roundMoney,
  type FinanceCategoryRow,
  type FinanceExpenseRow,
  type FinancePaymentMethod,
} from "@/lib/finance/finance-shared";
import type { DateRange } from "@/lib/types";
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

interface FormState {
  id?: string;
  date: string;
  amount: string;
  categoryId: string;
  payee: string;
  paymentMethod: FinancePaymentMethod;
  description: string;
  existingAttachment: string | null;
  removeAttachment: boolean;
  file: File | null;
}

export function ExpensesTab({ canModify }: { canModify: (createdByUserId: string) => boolean }) {
  const [range, setRange] = useState<DateRange>(currentMonthRange);
  const [q, setQ] = useState("");
  const [method, setMethod] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [status, setStatus] = useState("ACTIVE");
  const [expenses, setExpenses] = useState<FinanceExpenseRow[]>([]);
  const [categories, setCategories] = useState<FinanceCategoryRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<FinanceExpenseRow | null>(null);
  const [cancelReason, setCancelReason] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiGet<{ expenses: FinanceExpenseRow[]; categories: FinanceCategoryRow[] }>(
        `/api/finance/expenses?${rangeParams(range, { q: q.trim() || undefined, method: method || undefined, categoryId: categoryId || undefined, status })}`,
      );
      setExpenses(data.expenses);
      setCategories(data.categories);
    } catch (e) {
      setError(e instanceof Error ? e.message : "טעינה נכשלה");
    } finally {
      setLoading(false);
    }
  }, [range, q, method, categoryId, status]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 250);
    return () => clearTimeout(t);
  }, [load]);

  const activeCategories = categories.filter((c) => c.isActive);

  const openNew = () => {
    setFormError(null);
    setForm({
      date: toDateInput(new Date()),
      amount: "",
      categoryId: activeCategories[0]?.id ?? "",
      payee: "",
      paymentMethod: "TRANSFER",
      description: "",
      existingAttachment: null,
      removeAttachment: false,
      file: null,
    });
  };

  const save = async () => {
    if (!form) return;
    if (form.file && form.file.size > FINANCE_ATTACHMENT_MAX_BYTES) {
      setFormError("הקובץ גדול מדי (עד 10MB)");
      return;
    }
    setSaving(true);
    setFormError(null);
    const fd = new FormData();
    fd.set("date", form.date);
    fd.set("amount", form.amount);
    fd.set("categoryId", form.categoryId);
    fd.set("payee", form.payee);
    fd.set("paymentMethod", form.paymentMethod);
    fd.set("description", form.description);
    if (form.file) fd.set("attachment", form.file);
    if (form.removeAttachment) fd.set("removeAttachment", "1");
    try {
      if (form.id) await apiPut(`/api/finance/expenses/${form.id}`, fd);
      else await apiPost("/api/finance/expenses", fd);
      setForm(null);
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "השמירה נכשלה");
    } finally {
      setSaving(false);
    }
  };

  const confirmCancel = async () => {
    if (!cancelTarget) return;
    setSaving(true);
    try {
      await apiPatch(`/api/finance/expenses/${cancelTarget.id}`, { action: "cancel", reason: cancelReason });
      setCancelTarget(null);
      setCancelReason("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "הביטול נכשל");
    } finally {
      setSaving(false);
    }
  };

  const total = roundMoney(expenses.filter((e) => e.status === "ACTIVE").reduce((s, e) => s + e.amount, 0));

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="סה״כ הוצאות (בסינון)" value={formatCurrency(total)} tone="red" />
        <StatCard label="מספר הוצאות" value={String(expenses.filter((e) => e.status === "ACTIVE").length)} />
        <StatCard label="עם קבלה מצורפת" value={String(expenses.filter((e) => e.attachmentName).length)} />
      </div>

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
            <div className="relative flex-1">
              <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input placeholder="חיפוש: ספק, תיאור, קטגוריה" value={q} onChange={(e) => setQ(e.target.value)} className="pr-10" />
            </div>
            <select aria-label="קטגוריה" className={`${selectClass} lg:w-48`} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">כל הקטגוריות</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.isActive ? "" : " (לא פעילה)"}
                </option>
              ))}
            </select>
            <div className="w-40">
              <PaymentMethodSelect value={method} onChange={setMethod} allowAll />
            </div>
            <div className="w-32">
              <StatusSelect value={status} onChange={setStatus} />
            </div>
            <Button onClick={openNew} disabled={activeCategories.length === 0} title={activeCategories.length === 0 ? "יש להגדיר קטגוריה תחילה" : undefined}>
              <Plus className="h-4 w-4" />
              הוסף הוצאה
            </Button>
          </div>
          <DateRangeFilter value={range} onChange={setRange} />
          {activeCategories.length === 0 && !loading && (
            <p className="text-sm text-amber-700">אין קטגוריות הוצאה פעילות — מנהל המערכת יכול להוסיף בלשונית &quot;קטגוריות&quot;.</p>
          )}
          {error && <p className="text-sm text-red-600">{error}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">הוצאות ({expenses.length})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {loading && expenses.length === 0 ? (
            <p className="text-sm text-slate-400">טוען…</p>
          ) : expenses.length === 0 ? (
            <p className="text-sm text-slate-400">אין הוצאות בסינון זה</p>
          ) : (
            expenses.map((x) => (
              <div key={x.id} className="flex flex-col gap-2 rounded-lg border bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold tabular-nums text-red-700">{formatCurrency(x.amount)}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs">{x.categoryName}</span>
                    {x.payee && <span className="font-medium">{x.payee}</span>}
                    <span className="text-xs text-slate-500">{FINANCE_PAYMENT_METHOD_LABELS[x.paymentMethod]}</span>
                    {x.status === "CANCELLED" && <CancelledTag reason={x.cancelReason} />}
                  </div>
                  <p className="text-xs text-slate-500">
                    {formatDate(x.date)}
                    {x.createdByName ? ` · נרשם ע״י ${x.createdByName}` : ""}
                  </p>
                  {x.description && <p className="text-xs text-slate-600">{x.description}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {x.attachmentUrl && (
                    <a
                      href={x.attachmentUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
                    >
                      <Paperclip className="h-3.5 w-3.5" />
                      חשבונית / קבלה
                    </a>
                  )}
                  {x.status === "ACTIVE" && canModify(x.createdByUserId) && (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setFormError(null);
                          setForm({
                            id: x.id,
                            date: toDateInput(x.date),
                            amount: String(x.amount),
                            categoryId: x.categoryId,
                            payee: x.payee ?? "",
                            paymentMethod: x.paymentMethod,
                            description: x.description ?? "",
                            existingAttachment: x.attachmentName,
                            removeAttachment: false,
                            file: null,
                          });
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        עריכה
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => { setCancelTarget(x); setCancelReason(""); }}>
                        <Ban className="h-3.5 w-3.5" />
                        ביטול
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <Modal open={Boolean(form)} onClose={() => setForm(null)} title={form?.id ? "עריכת הוצאה" : "הוצאה חדשה"} className="max-w-lg">
        {form && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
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
            <div className="grid grid-cols-2 gap-3">
              <Field label="קטגוריה *">
                <select className={selectClass} required value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
                  {categories
                    .filter((c) => c.isActive || c.id === form.categoryId)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label="אמצעי תשלום *">
                <PaymentMethodSelect value={form.paymentMethod} onChange={(v) => setForm({ ...form, paymentMethod: v as FinancePaymentMethod })} />
              </Field>
            </div>
            <Field label="ספק / מקבל התשלום">
              <Input maxLength={200} value={form.payee} onChange={(e) => setForm({ ...form, payee: e.target.value })} />
            </Field>
            <Field label="תיאור">
              <Textarea rows={2} maxLength={1000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </Field>
            <Field label="חשבונית / קבלה (PDF או תמונה, עד 10MB)">
              {form.existingAttachment && !form.removeAttachment && !form.file && (
                <div className="mb-1 flex items-center gap-2 text-xs text-slate-600">
                  <Paperclip className="h-3.5 w-3.5" />
                  {form.existingAttachment}
                  <button type="button" className="text-red-600 underline" onClick={() => setForm({ ...form, removeAttachment: true })}>
                    הסר
                  </button>
                </div>
              )}
              <Input
                type="file"
                accept={FINANCE_ATTACHMENT_MIME.join(",")}
                onChange={(e) => setForm({ ...form, file: e.target.files?.[0] ?? null, removeAttachment: false })}
              />
            </Field>
            {formError && <p className="text-sm text-red-600">{formError}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setForm(null)}>
                סגור
              </Button>
              <Button type="submit" disabled={saving || !form.categoryId}>
                {saving ? "שומר…" : "שמור"}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={Boolean(cancelTarget)} onClose={() => setCancelTarget(null)} title="ביטול הוצאה" className="max-w-md">
        {cancelTarget && (
          <div className="space-y-3 text-sm">
            <p>
              ביטול הוצאה של <strong>{formatCurrency(cancelTarget.amount)}</strong> ({cancelTarget.categoryName}). הרשומה והקבלה נשמרות כמבוטלות ואינן נמחקות.
            </p>
            <Field label="סיבת ביטול *">
              <Input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} maxLength={500} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setCancelTarget(null)}>
                חזור
              </Button>
              <Button disabled={saving || !cancelReason.trim()} onClick={() => void confirmCancel()}>
                בטל הוצאה
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
