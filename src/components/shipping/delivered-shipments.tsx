"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { BadgeCheck, Camera, ExternalLink, MapPin, PackageCheck, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BillingDialog } from "@/components/finance/billing-dialog";
import { apiPost } from "@/lib/api/client";
import { canApproveDeliveries } from "@/lib/permissions";
import { useApp } from "@/providers/AppProvider";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { filterByDateRange } from "@/lib/date-filter";
import {
  SHIPMENT_DELIVERY_STATE_LABELS,
  shipmentDeliveryState,
  type ShipmentDeliveryState,
} from "@/lib/shipping/delivery-state";
import type { Courier, DateRange, OrderWithRelations, Shipment } from "@/lib/types";
import { cn, formatDateTime } from "@/lib/utils";

type Row = {
  shipment: Shipment;
  order: OrderWithRelations;
  state: ShipmentDeliveryState;
  courierName: string;
  doctorName: string;
  /** Delivery time when delivered, else arrival time. */
  when: Date;
};

type Proof = { title: string; url: string | null; when: Date | null | undefined; lat?: number | null; lng?: number | null; extra?: string | null };

const STATE_STYLE: Record<ShipmentDeliveryState, string> = {
  IN_TRANSIT: "bg-amber-100 text-amber-800",
  ARRIVED: "bg-sky-100 text-sky-800",
  PENDING_APPROVAL: "bg-orange-100 text-orange-800",
  DELIVERED: "bg-emerald-100 text-emerald-800",
};

/**
 * "משלוחים שנמסרו / הגיעו ליעד" — courier proofs only (arrival / delivery confirmation).
 * Legacy shipments without courier proof are not listed and never reinterpreted.
 */
export function DeliveredShipments({
  shipments,
  orders,
  couriers,
  onChanged,
}: {
  shipments: Shipment[];
  orders: OrderWithRelations[];
  couriers: Courier[];
  onChanged?: () => void;
}) {
  const { currentUser } = useApp();
  const canApprove = currentUser ? canApproveDeliveries(currentUser) : false;
  const [approveTarget, setApproveTarget] = useState<Row | null>(null);
  const [approving, setApproving] = useState(false);
  const [approveError, setApproveError] = useState<string | null>(null);
  const [billingOrderId, setBillingOrderId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [stateFilter, setStateFilter] = useState<"ALL" | ShipmentDeliveryState>("ALL");
  const [doctorFilter, setDoctorFilter] = useState("");
  const [courierFilter, setCourierFilter] = useState("");
  const [dateRange, setDateRange] = useState<DateRange>({ from: null, to: null });
  const [proof, setProof] = useState<Proof | null>(null);

  const rows = useMemo<Row[]>(() => {
    const orderById = new Map(orders.map((o) => [o.id, o]));
    const courierById = new Map(couriers.map((c) => [c.id, c]));
    const out: Row[] = [];
    for (const shipment of shipments) {
      if (!shipment.arrivedAt && !shipment.deliveredAt) continue;
      const order = orderById.get(shipment.orderId);
      if (!order) continue;
      const state = shipmentDeliveryState({
        arrivedAt: shipment.arrivedAt,
        deliveredAt: shipment.deliveredAt,
        deliveryApprovedAt: shipment.deliveryApprovedAt,
        orderStatus: order.status,
      });
      out.push({
        shipment,
        order,
        state,
        courierName:
          (shipment.courierId ? courierById.get(shipment.courierId)?.name : undefined) ?? shipment.courierName ?? "—",
        doctorName: order.doctor?.name ?? "—",
        when: new Date(shipment.deliveredAt ?? shipment.arrivedAt!),
      });
    }
    return out.sort((a, b) => b.when.getTime() - a.when.getTime());
  }, [shipments, orders, couriers]);

  const doctorOptions = useMemo(() => [...new Set(rows.map((r) => r.doctorName))].sort(), [rows]);
  const courierOptions = useMemo(() => [...new Set(rows.map((r) => r.courierName))].sort(), [rows]);

  const q = search.trim().toLowerCase();
  const visible = filterByDateRange(
    rows.filter(
      (r) =>
        (stateFilter === "ALL" || r.state === stateFilter) &&
        (!doctorFilter || r.doctorName === doctorFilter) &&
        (!courierFilter || r.courierName === courierFilter) &&
        (!q ||
          r.order.serialNumber.toLowerCase().includes(q) ||
          r.shipment.deliveryNote.toLowerCase().includes(q) ||
          r.doctorName.toLowerCase().includes(q) ||
          r.courierName.toLowerCase().includes(q) ||
          (r.shipment.deliveryRecipientName ?? "").toLowerCase().includes(q)),
    ),
    (r) => r.when,
    dateRange,
  );
  const deliveredCount = rows.filter((r) => r.state === "DELIVERED").length;
  const arrivedCount = rows.filter((r) => r.state === "ARRIVED").length;
  const pendingCount = rows.filter((r) => r.state === "PENDING_APPROVAL").length;

  const approve = async () => {
    if (!approveTarget) return;
    setApproving(true);
    setApproveError(null);
    try {
      await apiPost(`/api/shipping/shipments/${approveTarget.shipment.id}/approve-delivery`);
      const orderId = approveTarget.order.id;
      setApproveTarget(null);
      onChanged?.();
      setBillingOrderId(orderId);
    } catch (e) {
      setApproveError(e instanceof Error ? e.message : "האישור נכשל");
    } finally {
      setApproving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 text-sm">
        {(
          [
            ["ALL", `הכל (${rows.length})`],
            ["PENDING_APPROVAL", `ממתינים לאישור מנהל (${pendingCount})`],
            ["DELIVERED", `נמסרו ואושרו (${deliveredCount})`],
            ["ARRIVED", `הגיעו ליעד — ממתינים לאישור מסירה (${arrivedCount})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setStateFilter(key)}
            className={cn(
              "rounded-full border px-3 py-1",
              stateFilter === key ? "border-opal-gold bg-opal-gold/10 font-semibold text-opal-gold-dark" : "bg-white text-slate-600",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
        <div className="relative flex-1">
          <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            placeholder="חיפוש: מספר הזמנה, תעודת משלוח, רופא, שליח, מקבל"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pr-10"
          />
        </div>
        <select
          aria-label="סינון לפי רופא"
          value={doctorFilter}
          onChange={(e) => setDoctorFilter(e.target.value)}
          className="h-10 rounded-lg border border-slate-200 bg-white px-2 text-sm"
        >
          <option value="">כל הרופאים</option>
          {doctorOptions.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
        <select
          aria-label="סינון לפי שליח"
          value={courierFilter}
          onChange={(e) => setCourierFilter(e.target.value)}
          className="h-10 rounded-lg border border-slate-200 bg-white px-2 text-sm"
        >
          <option value="">כל השליחים</option>
          {courierOptions.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <DateRangeFilter value={dateRange} onChange={setDateRange} />
      </div>

      {visible.length === 0 ? (
        <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400">
          אין משלוחים עם אישור הגעה או מסירה בסינון זה
        </p>
      ) : (
        <div className="space-y-2">
          {visible.map((r) => {
            const s = r.shipment;
            return (
              <Card key={s.id}>
                <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900">{r.order.serialNumber}</span>
                      <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", STATE_STYLE[r.state])}>
                        {SHIPMENT_DELIVERY_STATE_LABELS[r.state]}
                      </span>
                      <span className="text-xs text-slate-400" dir="ltr">
                        {s.deliveryNote}
                      </span>
                    </div>
                    <p className="text-sm text-slate-700">
                      רופא: {r.doctorName} · שליח: {r.courierName}
                    </p>
                    <p className="text-xs text-slate-500">
                      {s.arrivedAt ? `הגעה: ${formatDateTime(s.arrivedAt)}` : ""}
                      {s.deliveredAt ? ` · מסירה: ${formatDateTime(s.deliveredAt)}` : ""}
                      {s.deliveryRecipientName ? ` · מקבל: ${s.deliveryRecipientName}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {s.arrivedAt && (
                      <button
                        type="button"
                        onClick={() =>
                          setProof({
                            title: `אישור הגעה · ${r.order.serialNumber}`,
                            url: s.arrivalPhotoUrl ?? null,
                            when: s.arrivedAt,
                            lat: s.arrivalLatitude,
                            lng: s.arrivalLongitude,
                            extra: s.arrivalNotes,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-medium text-sky-800 hover:bg-sky-100"
                      >
                        <Camera className="h-3.5 w-3.5" />
                        תמונת הגעה
                      </button>
                    )}
                    {s.deliveredAt && (
                      <button
                        type="button"
                        onClick={() =>
                          setProof({
                            title: `אישור מסירה · ${r.order.serialNumber}`,
                            url: s.deliveryPhotoUrl ?? null,
                            when: s.deliveredAt,
                            lat: s.deliveryLatitude,
                            lng: s.deliveryLongitude,
                            extra: [s.deliveryRecipientName && `מקבל: ${s.deliveryRecipientName}`, s.deliveryNotes]
                              .filter(Boolean)
                              .join(" · "),
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                      >
                        <PackageCheck className="h-3.5 w-3.5" />
                        תמונת מסירה
                      </button>
                    )}
                    {r.state === "PENDING_APPROVAL" && canApprove && (
                      <Button size="sm" onClick={() => { setApproveError(null); setApproveTarget(r); }}>
                        <BadgeCheck className="h-3.5 w-3.5" />
                        אישור מנהל
                      </Button>
                    )}
                    <Link
                      href={`/orders/${r.order.id}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      פרטי הזמנה
                    </Link>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Modal open={Boolean(proof)} onClose={() => setProof(null)} title={proof?.title ?? ""} className="max-w-md">
        {proof && (
          <div className="space-y-2 text-sm">
            {proof.url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={proof.url} alt={proof.title} className="max-h-[60vh] w-full rounded-lg object-contain" />
            ) : (
              <p className="text-slate-400">התמונה אינה זמינה</p>
            )}
            <p>זמן: {formatDateTime(proof.when)}</p>
            {proof.lat != null && proof.lng != null && (
              <a
                className="inline-flex items-center gap-1 text-sky-700 underline"
                href={`https://www.google.com/maps?q=${proof.lat},${proof.lng}`}
                target="_blank"
                rel="noreferrer"
              >
                <MapPin className="h-3.5 w-3.5" />
                מיקום בעת האישור
              </a>
            )}
            {proof.extra && <p className="text-slate-600">{proof.extra}</p>}
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(approveTarget)}
        onClose={() => setApproveTarget(null)}
        title={`אישור מנהל למסירה · ${approveTarget?.order.serialNumber ?? ""}`}
        className="max-w-md"
      >
        {approveTarget && (
          <div className="space-y-3 text-sm">
            {approveTarget.shipment.deliveryPhotoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={approveTarget.shipment.deliveryPhotoUrl}
                alt="תמונת מסירה"
                className="max-h-[45vh] w-full rounded-lg object-contain"
              />
            ) : (
              <p className="text-slate-400">אין תמונת מסירה זמינה</p>
            )}
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-50 p-3">
              <span className="text-slate-500">רופא</span>
              <span>{approveTarget.doctorName}</span>
              <span className="text-slate-500">שליח</span>
              <span>{approveTarget.courierName}</span>
              <span className="text-slate-500">זמן מסירה</span>
              <span>{formatDateTime(approveTarget.shipment.deliveredAt)}</span>
              <span className="text-slate-500">שם המקבל</span>
              <span>{approveTarget.shipment.deliveryRecipientName || "—"}</span>
              {approveTarget.shipment.deliveryNotes && (
                <>
                  <span className="text-slate-500">הערות</span>
                  <span>{approveTarget.shipment.deliveryNotes}</span>
                </>
              )}
              {approveTarget.shipment.deliveryLatitude != null && approveTarget.shipment.deliveryLongitude != null && (
                <a
                  className="col-span-2 inline-flex items-center gap-1 text-sky-700 underline"
                  href={`https://www.google.com/maps?q=${approveTarget.shipment.deliveryLatitude},${approveTarget.shipment.deliveryLongitude}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <MapPin className="h-3.5 w-3.5" />
                  מיקום בעת המסירה
                </a>
              )}
            </div>
            <p className="text-xs text-slate-500">
              לאחר האישור ההזמנה תסומן &quot;נמסר&quot; ותעבור לרישום חיוב באזור כספים ← הכנסות.
            </p>
            {approveError && <p className="text-red-600">{approveError}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setApproveTarget(null)}>
                סגור
              </Button>
              <Button disabled={approving} onClick={() => void approve()}>
                {approving ? "מאשר…" : "אישור מנהל"}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <BillingDialog orderId={billingOrderId} onClose={() => setBillingOrderId(null)} onSaved={onChanged} />
    </div>
  );
}
