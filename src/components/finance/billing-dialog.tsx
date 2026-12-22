"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { apiGet, apiPost } from "@/lib/api/client";
import {
  BILLING_DOCUMENT_TYPES,
  BILLING_DOCUMENT_TYPE_LABELS,
  BILLING_NOT_LEGAL_NOTE,
  UNPAID_METHOD,
  resolveBillingPayment,
  type BillingDocumentType,
  type BillingDraft,
  type BillingPaymentChoice,
} from "@/lib/finance/billing-shared";
import { FINANCE_PAYMENT_METHODS, FINANCE_PAYMENT_METHOD_LABELS } from "@/lib/finance/finance-shared";
import { PRICE_PENDING_LABEL } from "@/lib/orders/price-pending";
import { cn, formatCurrency, formatDate, formatDateTime } from "@/lib/utils";
import { Field, selectClass, toDateInput } from "@/components/finance/finance-ui";

/** Manager dialog after delivery approval: document type, payment, amount, date, notes. */
export function BillingDialog({
  orderId,
  onClose,
  onSaved,
}: {
  orderId: string | null;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const [draft, setDraft] = useState<BillingDraft | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [documentType, setDocumentType] = useState<BillingDocumentType>("TAX_INVOICE");
  const [choice, setChoice] = useState<BillingPaymentChoice>(UNPAID_METHOD);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(toDateInput(new Date()));
  const [notes, setNotes] = useState("");
  const [received, setReceived] = useState(false);
  const [linkPaymentId, setLinkPaymentId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!orderId) return;
    let cancelled = false;
    const t = setTimeout(() => {
      setDraft(null);
      setLoadError(null);
      setError(null);
      setDocumentType("TAX_INVOICE");
      setChoice(UNPAID_METHOD);
      setReceived(false);
      setLinkPaymentId(null);
      setNotes("");
      setDate(toDateInput(new Date()));
      apiGet<{ draft: BillingDraft }>(`/api/finance/billing?orderId=${encodeURIComponent(orderId)}`)
        .then(({ draft: d }) => {
          if (cancelled) return;
          setDraft(d);
          setAmount(d.totalPrice != null && d.totalPrice > 0 ? String(d.totalPrice) : "");
        })
        .catch((e) => !cancelled && setLoadError(e instanceof Error ? e.message : "טעינה נכשלה"));
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [orderId]);

  const resolved = resolveBillingPayment({ documentType, paymentChoice: choice, paymentReceivedConfirmed: received });
  const unlinkedPayments = draft?.existingLedgerPayments.filter((p) => !p.linked) ?? [];

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setError(null);
    try {
      await apiPost("/api/finance/billing", {
        orderId: draft.orderId,
        documentType,
        paymentChoice: choice,
        amount,
        documentDate: date,
        notes,
        paymentReceivedConfirmed: received,
        linkLedgerPaymentId: resolved.createsLedgerReceipt ? linkPaymentId : null,
      });
      onSaved?.();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "השמירה נכשלה");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={Boolean(orderId)} onClose={onClose} title="רישום חיוב להזמנה שנמסרה" className="max-w-lg">
      {loadError && <p className="text-sm text-red-600">{loadError}</p>}
      {!draft && !loadError && <p className="text-sm text-slate-400">טוען…</p>}
      {draft && (
        <form
          className="space-y-3 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3">
            <span className="text-slate-500">הזמנה</span>
            <span className="font-semibold">{draft.serialNumber}</span>
            <span className="text-slate-500">רופא</span>
            <span>{draft.doctorName ?? "—"}</span>
            {draft.patientName && (
              <>
                <span className="text-slate-500">מטופל</span>
                <span>{draft.patientName}</span>
              </>
            )}
            <span className="text-slate-500">נמסר</span>
            <span>{formatDateTime(draft.deliveredAt)}</span>
            <span className="text-slate-500">אושר ע״י מנהל</span>
            <span>{formatDateTime(draft.deliveryApprovedAt)}</span>
            <span className="text-slate-500">מחיר הזמנה</span>
            <span className={cn("font-semibold", draft.pricePending ? "text-amber-700" : "text-opal-gold-dark")}>
              {draft.pricePending ? PRICE_PENDING_LABEL : formatCurrency(draft.totalPrice ?? 0)}
            </span>
          </div>

          {draft.existingDocumentStatus === "ACTIVE" ? (
            <p className="rounded-lg bg-amber-50 p-3 text-amber-800">כבר קיים מסמך חיוב פעיל להזמנה זו.</p>
          ) : (
            <>
              <Field label="סוג מסמך *">
                <div className="flex gap-2">
                  {BILLING_DOCUMENT_TYPES.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setDocumentType(t)}
                      className={cn(
                        "flex-1 rounded-lg border px-3 py-2 font-medium",
                        documentType === t ? "border-opal-gold bg-opal-gold/10 text-opal-gold-dark" : "bg-white text-slate-600",
                      )}
                    >
                      {BILLING_DOCUMENT_TYPE_LABELS[t]}
                    </button>
                  ))}
                </div>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="סוג תשלום *">
                  <select className={selectClass} value={choice} onChange={(e) => setChoice(e.target.value as BillingPaymentChoice)}>
                    {FINANCE_PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {FINANCE_PAYMENT_METHOD_LABELS[m]}
                      </option>
                    ))}
                    <option value={UNPAID_METHOD}>טרם שולם</option>
                  </select>
                </Field>
                <Field label="תאריך *">
                  <Input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
                </Field>
              </div>
              <Field label="סכום ₪ *">
                <Input type="number" min={0.01} step="0.01" required dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </Field>
              {draft.pricePending && (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  להזמנה אין מחיר. הסכום שיוזן ייקבע כמחיר ההזמנה ויחויב בכרטסת הרופא פעם אחת.
                </p>
              )}
              {!draft.pricePending && draft.totalPrice != null && amount && Number(amount) !== draft.totalPrice && (
                <p className="text-xs text-slate-500">
                  הסכום שונה ממחיר ההזמנה ({formatCurrency(draft.totalPrice)}). החיוב בכרטסת נשאר לפי מחיר ההזמנה — לשינוי החיוב יש לעדכן את מחיר ההזמנה.
                </p>
              )}

              {documentType === "TAX_INVOICE_RECEIPT" && choice !== UNPAID_METHOD && (
                <label className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">
                  <input type="checkbox" className="mt-0.5 accent-opal-gold" checked={received} onChange={(e) => setReceived(e.target.checked)} />
                  אני מאשר/ת שהתשלום התקבל בפועל. התקבול יירשם בכרטסת הרופא.
                </label>
              )}
              {resolved.createsLedgerReceipt && unlinkedPayments.length > 0 && (
                <div className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
                  <p>כבר רשום בכרטסת תשלום להזמנה זו. כדי לא לרשום פעמיים, קשר אותו למסמך:</p>
                  {unlinkedPayments.map((p) => (
                    <label key={p.id} className="flex items-center gap-2">
                      <input type="radio" name="link-payment" checked={linkPaymentId === p.id} onChange={() => setLinkPaymentId(p.id)} />
                      {formatCurrency(p.amount)} · {formatDate(p.date)}
                    </label>
                  ))}
                </div>
              )}
              {draft.activeManualIncomeTotal > 0 && (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  קיימת הכנסה ידנית להזמנה זו ({formatCurrency(draft.activeManualIncomeTotal)}). רישום תקבול ייחסם עד לביטולה, כדי לא לספור פעמיים.
                </p>
              )}

              <Field label="הערות">
                <Textarea rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </Field>

              <p className="rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-700">
                תוצאה: <strong>{resolved.createsLedgerReceipt ? "תקבול — יירשם בכרטסת ובהכנסות" : "ממתין לתשלום — לא נרשם כהכנסה"}</strong>
                {documentType === "TAX_INVOICE" && " (חשבונית מס אינה קבלה; אישור התשלום ייעשה בהמשך)"}
              </p>
              <p className="text-xs text-slate-500">{BILLING_NOT_LEGAL_NOTE}</p>
              {error && <p className="text-red-600">{error}</p>}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={onClose}>
                  אחר כך
                </Button>
                <Button
                  type="submit"
                  disabled={saving || (resolved.createsLedgerReceipt && unlinkedPayments.length > 0 && !linkPaymentId)}
                >
                  {saving ? "שומר…" : "שמור רישום"}
                </Button>
              </div>
            </>
          )}
        </form>
      )}
    </Modal>
  );
}
