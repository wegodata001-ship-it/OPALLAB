"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Ban, CheckCircle2, FileText, Receipt } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { apiGet, apiPatch } from "@/lib/api/client";
import {
  BILLING_DOCUMENT_TYPE_LABELS,
  BILLING_ISSUE_STATUS_LABELS,
  BILLING_NOT_LEGAL_NOTE,
  BILLING_PAYMENT_STATUS_LABELS,
  type BillingDocumentRow,
  type BillingDraft,
  type BillingQueueRow,
} from "@/lib/finance/billing-shared";
import { FINANCE_PAYMENT_METHOD_LABELS, type FinancePaymentMethod } from "@/lib/finance/finance-shared";
import { PRICE_PENDING_LABEL } from "@/lib/orders/price-pending";
import { canManageBillingDocuments } from "@/lib/permissions";
import { useApp } from "@/providers/AppProvider";
import type { DateRange } from "@/lib/types";
import { cn, formatCurrency, formatDate, formatDateTime } from "@/lib/utils";
import { BillingDialog } from "@/components/finance/billing-dialog";
import { CancelledTag, Field, PaymentMethodSelect, StatCard, rangeParams, toDateInput } from "@/components/finance/finance-ui";

type Action =
  | { kind: "pay"; doc: BillingDocumentRow; method: FinancePaymentMethod; paidAt: string; unlinked: BillingDraft["existingLedgerPayments"]; linkId: string | null }
  | { kind: "issue"; doc: BillingDocumentRow; number: string }
  | { kind: "cancel"; doc: BillingDocumentRow; reason: string };

/** Approved deliveries waiting for a billing record + the billing documents (tracking only). */
export function BillingSection({ range, status, onLedgerChanged }: { range: DateRange; status: string; onLedgerChanged: () => void }) {
  const { currentUser } = useApp();
  const canManage = currentUser ? canManageBillingDocuments(currentUser) : false;
  const [queue, setQueue] = useState<BillingQueueRow[]>([]);
  const [documents, setDocuments] = useState<BillingDocumentRow[]>([]);
  const [awaiting, setAwaiting] = useState({ count: 0, total: 0 });
  const [error, setError] = useState<string | null>(null);
  const [dialogOrderId, setDialogOrderId] = useState<string | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await apiGet<{ queue: BillingQueueRow[]; documents: BillingDocumentRow[]; awaiting: { count: number; total: number } }>(
        `/api/finance/billing?${rangeParams(range, { status })}`,
      );
      setQueue(data.queue);
      setDocuments(data.documents);
      setAwaiting(data.awaiting);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "טעינה נכשלה");
    }
  }, [range, status]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const afterSave = () => {
    void load();
    onLedgerChanged();
  };

  const openPay = async (doc: BillingDocumentRow) => {
    setActionError(null);
    let unlinked: BillingDraft["existingLedgerPayments"] = [];
    try {
      const draft = await apiGet<BillingDraft>(`/api/finance/billing?orderId=${encodeURIComponent(doc.orderId)}`);
      unlinked = draft.existingLedgerPayments.filter((p) => !p.linked);
    } catch {
      // the server still refuses a second receipt for the order
    }
    setAction({ kind: "pay", doc, method: doc.paymentMethod ?? "TRANSFER", paidAt: toDateInput(new Date()), unlinked, linkId: unlinked[0]?.id ?? null });
  };

  const runAction = async () => {
    if (!action) return;
    setBusy(true);
    setActionError(null);
    try {
      const url = `/api/finance/billing/${action.doc.id}`;
      if (action.kind === "pay") await apiPatch(url, { action: "confirmPayment", paymentMethod: action.method, paidAt: action.paidAt, linkLedgerPaymentId: action.linkId });
      if (action.kind === "issue") await apiPatch(url, { action: "recordIssue", externalDocNumber: action.number });
      if (action.kind === "cancel") await apiPatch(url, { action: "cancel", reason: action.reason });
      setAction(null);
      afterSave();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "הפעולה נכשלה");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card className={cn(queue.length > 0 && "border-orange-300")}>
        <CardHeader>
          <CardTitle className="text-base">הזמנות שנמסרו ואושרו — ממתינות לרישום חיוב ({queue.length})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {error && <p className="text-sm text-red-600">{error}</p>}
          {queue.length === 0 ? (
            <p className="text-sm text-slate-400">אין הזמנות ממתינות</p>
          ) : (
            queue.map((q) => (
              <div key={q.orderId} className="flex flex-col gap-2 rounded-lg border bg-white p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/orders/${q.orderId}`} className="font-bold hover:underline">
                      {q.serialNumber}
                    </Link>
                    <span>{q.doctorName ?? "—"}</span>
                    <span className={cn("font-semibold", q.pricePending ? "text-amber-700" : "text-opal-gold-dark")}>
                      {q.pricePending ? PRICE_PENDING_LABEL : formatCurrency(q.totalPrice ?? 0)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    נמסר {formatDateTime(q.deliveredAt)} · אושר {formatDateTime(q.deliveryApprovedAt)}
                    {q.deliveryRecipientName ? ` · מקבל: ${q.deliveryRecipientName}` : ""}
                  </p>
                </div>
                {canManage && (
                  <Button size="sm" onClick={() => setDialogOrderId(q.orderId)}>
                    <Receipt className="h-3.5 w-3.5" />
                    רישום חיוב
                  </Button>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2">
        <StatCard label={`ממתין לתשלום (${awaiting.count} מסמכים) — אינו הכנסה`} value={formatCurrency(awaiting.total)} tone="red" />
        <StatCard label="מסמכי חיוב בסינון" value={String(documents.length)} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">מסמכי חיוב להזמנות</CardTitle>
          <p className="text-xs text-slate-500">{BILLING_NOT_LEGAL_NOTE}</p>
        </CardHeader>
        <CardContent className="space-y-2">
          {documents.length === 0 ? (
            <p className="text-sm text-slate-400">אין מסמכים בסינון זה</p>
          ) : (
            documents.map((d) => (
              <div key={d.id} className="flex flex-col gap-2 rounded-lg border bg-white p-3 text-sm lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/orders/${d.orderId}`} className="font-bold hover:underline">
                      {d.serialNumber}
                    </Link>
                    <span>{d.doctorName ?? "—"}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs">{BILLING_DOCUMENT_TYPE_LABELS[d.documentType]}</span>
                    <span className="font-semibold tabular-nums">{formatCurrency(d.amount)}</span>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-xs font-semibold",
                        d.paymentStatus === "PAID" ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800",
                      )}
                    >
                      {BILLING_PAYMENT_STATUS_LABELS[d.paymentStatus]}
                    </span>
                    {d.status === "CANCELLED" && <CancelledTag reason={d.cancelReason} />}
                  </div>
                  <p className="text-xs text-slate-500">
                    {formatDate(d.documentDate)}
                    {d.paymentMethod ? ` · ${FINANCE_PAYMENT_METHOD_LABELS[d.paymentMethod]}` : " · טרם שולם"}
                    {d.paidAt ? ` · שולם ${formatDate(d.paidAt)} (נרשם בכרטסת)` : ""}
                  </p>
                  <p className={cn("text-xs", d.issueStatus === "ISSUED_EXTERNALLY" ? "text-emerald-700" : "text-amber-700")}>
                    <FileText className="me-1 inline h-3 w-3" />
                    {BILLING_ISSUE_STATUS_LABELS[d.issueStatus]}
                    {d.externalDocNumber ? ` · מס׳ ${d.externalDocNumber}` : ""}
                  </p>
                  {d.notes && <p className="text-xs text-slate-600">{d.notes}</p>}
                </div>
                {canManage && d.status === "ACTIVE" && (
                  <div className="flex flex-wrap gap-2">
                    {d.paymentStatus === "AWAITING_PAYMENT" && (
                      <Button
                        size="sm"
                        onClick={() => void openPay(d)}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        אישור קבלת תשלום
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setActionError(null);
                        setAction({ kind: "issue", doc: d, number: d.externalDocNumber ?? "" });
                      }}
                    >
                      מספר מסמך חיצוני
                    </Button>
                    {d.paymentStatus === "AWAITING_PAYMENT" && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setActionError(null);
                          setAction({ kind: "cancel", doc: d, reason: "" });
                        }}
                      >
                        <Ban className="h-3.5 w-3.5" />
                        ביטול
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <BillingDialog orderId={dialogOrderId} onClose={() => setDialogOrderId(null)} onSaved={afterSave} />

      <Modal
        open={Boolean(action)}
        onClose={() => setAction(null)}
        title={
          action?.kind === "pay" ? "אישור קבלת תשלום" : action?.kind === "issue" ? "מספר מסמך במערכת החשבוניות" : "ביטול מסמך חיוב"
        }
        className="max-w-md"
      >
        {action && (
          <div className="space-y-3 text-sm">
            <p>
              {action.doc.serialNumber} · {BILLING_DOCUMENT_TYPE_LABELS[action.doc.documentType]} · {formatCurrency(action.doc.amount)}
            </p>
            {action.kind === "pay" && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="אמצעי תשלום">
                    <PaymentMethodSelect value={action.method} onChange={(v) => setAction({ ...action, method: v as FinancePaymentMethod })} />
                  </Field>
                  <Field label="תאריך התקבול">
                    <Input type="date" value={action.paidAt} onChange={(e) => setAction({ ...action, paidAt: e.target.value })} />
                  </Field>
                </div>
                {action.unlinked.length > 0 && (
                  <div className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs">
                    <p className="font-semibold text-amber-900">כבר קיים תשלום בכרטסת להזמנה זו — יקושר במקום רישום תקבול חדש:</p>
                    {action.unlinked.map((p) => (
                      <label key={p.id} className="flex items-center gap-2">
                        <input type="radio" checked={action.linkId === p.id} onChange={() => setAction({ ...action, linkId: p.id })} />
                        {formatCurrency(p.amount)} · {formatDate(p.date)}
                      </label>
                    ))}
                  </div>
                )}
                <p className="text-xs text-slate-600">
                  התקבול יירשם פעם אחת בכרטסת הרופא ויופיע בדוח ההכנסות.
                  {action.doc.documentType === "TAX_INVOICE" && " לחשבונית מס יש להפיק קבלה נפרדת במערכת החשבוניות."}
                </p>
              </>
            )}
            {action.kind === "issue" && (
              <>
                <Field label="מספר המסמך שהופק במערכת החשבוניות (ריק = טרם הופק)">
                  <Input dir="ltr" maxLength={60} value={action.number} onChange={(e) => setAction({ ...action, number: e.target.value })} />
                </Field>
                <p className="text-xs text-slate-500">{BILLING_NOT_LEGAL_NOTE}</p>
              </>
            )}
            {action.kind === "cancel" && (
              <Field label="סיבת ביטול *">
                <Input maxLength={500} value={action.reason} onChange={(e) => setAction({ ...action, reason: e.target.value })} />
              </Field>
            )}
            {actionError && <p className="text-red-600">{actionError}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setAction(null)}>
                סגור
              </Button>
              <Button disabled={busy || (action.kind === "cancel" && !action.reason.trim())} onClick={() => void runAction()}>
                {busy ? "שומר…" : "אישור"}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
