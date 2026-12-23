"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Header } from "@/components/layout/sidebar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { useApp } from "@/providers/AppProvider";
import { canReviewDoctorOrders, latestReturnNote } from "@/lib/orders/order-approval";
import { formatPatientDisplay } from "@/lib/orders/patient-id";
import { catalogLabel } from "@/lib/orders/order-catalog";
import { formatDate } from "@/lib/utils";
import { DentalChart } from "@/components/DentalChart";
import { OrderFilesSection } from "@/components/orders/order-files-section";
import { PricePendingBadge } from "@/components/orders/price-pending-badge";
import { StatusBadge } from "@/components/orders/status-badge";
import { OrderHistoryButton } from "@/components/orders/order-history-modal";
import { apiPost } from "@/lib/api/client";
import { ArrowRight } from "lucide-react";

export default function PendingDoctorOrderReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { getOrderById, currentUser, orderCatalog, refresh } = useApp();
  const order = getOrderById(id);
  const [reason, setReason] = useState("");
  const [returning, setReturning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!currentUser) return null;
  if (!canReviewDoctorOrders(currentUser)) {
    return <p className="py-16 text-center text-slate-500">אין הרשאה לאשר הזמנות</p>;
  }
  if (!order) {
    return (
      <div className="py-16 text-center">
        <p className="mb-4 text-slate-500">הזמנה לא נמצאה</p>
        <Link href="/orders/pending"><Button>חזרה להזמנות חדשות</Button></Link>
      </div>
    );
  }

  const workLabels = order.workTypes.map((work) => catalogLabel(orderCatalog, "WORK_TYPE", work));
  const materialLabels = order.materials.map((material) => catalogLabel(orderCatalog, "MATERIAL", material));
  const returnNote = latestReturnNote(order.statusHistory);
  const canAct = order.status === "PENDING_APPROVAL";

  const run = async (action: "approve" | "return") => {
    setBusy(true);
    setError("");
    try {
      await apiPost("/api/orders/approval", {
        action,
        orderId: order.id,
        reason: action === "return" ? reason : undefined,
      });
      await refresh();
      router.push("/orders/pending");
    } catch (err) {
      setError(err instanceof Error ? err.message : "הפעולה נכשלה");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Header
        title={`בדיקת הזמנה ${order.serialNumber}`}
        description={`${order.doctor?.name ?? "—"} · ${formatPatientDisplay(order.patient)}`}
        actions={<OrderHistoryButton order={order} showLabel />}
      />
      <Link href="/orders/pending" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700">
        <ArrowRight className="h-4 w-4" />
        חזרה להזמנות חדשות מרופאים
      </Link>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <StatusBadge status={order.status} />
        <PricePendingBadge order={order} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>פרטי ההזמנה</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-2 text-sm">
            <span className="text-slate-500">מספר הזמנה</span><span className="font-medium">{order.serialNumber}</span>
            <span className="text-slate-500">רופא</span><span>{order.doctor?.name ?? "—"}</span>
            <span className="text-slate-500">מטופל</span><span>{formatPatientDisplay(order.patient)}</span>
            <span className="text-slate-500">סוג עבודה</span><span>{workLabels.join(", ") || "—"}</span>
            <span className="text-slate-500">חומרים</span><span>{materialLabels.join(", ") || "—"}</span>
            <span className="text-slate-500">גוון</span><span>{order.shade || "—"}</span>
            <span className="text-slate-500">תאריך מסירה מבוקש</span><span>{formatDate(order.completionDate)}</span>
            <span className="text-slate-500">שיניים</span><span>{order.selectedTeeth.join(", ") || "—"}</span>
            <span className="text-slate-500">הערות</span><span>{order.description || order.otherWorkNotes || "—"}</span>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>שיניים</CardTitle></CardHeader>
          <CardContent>
            <DentalChart selectedTeeth={order.selectedTeeth} onChange={() => undefined} bridgeGroups={order.bridgeGroups} readOnly />
          </CardContent>
        </Card>
      </div>

      <div className="mt-4">
        <OrderFilesSection orderId={order.id} files={order.files} canUpload={false} onUpload={() => undefined} />
      </div>

      {returnNote && order.status === "RETURNED" ? (
        <p className="mt-4 rounded-xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-900">סיבת ההחזרה: {returnNote}</p>
      ) : null}

      {canAct ? (
        <Card className="mt-4">
          <CardContent className="space-y-3 p-4">
            {returning ? (
              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="return-reason">סיבה או הערה לרופא</label>
                <Textarea id="return-reason" value={reason} onChange={(event) => setReason(event.target.value)} rows={3} />
              </div>
            ) : null}
            {error ? <p className="text-sm text-red-600">{error}</p> : null}
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={() => void run("approve")}>אישור הזמנה</Button>
              {returning ? (
                <Button variant="outline" disabled={busy || !reason.trim()} onClick={() => void run("return")}>שליחת החזרה לתיקון</Button>
              ) : (
                <Button variant="outline" disabled={busy} onClick={() => setReturning(true)}>החזרה לתיקון</Button>
              )}
            </div>
            <p className="text-xs text-slate-500">מחיר חסר אינו חוסם את אישור ההזמנה.</p>
          </CardContent>
        </Card>
      ) : (
        <p className="mt-4 text-sm text-slate-600">ההזמנה אינה ממתינה לאישור.</p>
      )}
    </>
  );
}
