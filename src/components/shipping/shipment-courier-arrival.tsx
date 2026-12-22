"use client";

import { useState } from "react";
import { Camera, MapPin, PackageCheck } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import type { Courier, Shipment } from "@/lib/types";
import { formatDateTime } from "@/lib/utils";

/**
 * Shipping desk: courier arrival proof ("הגעתי ליעד") and stable courier link.
 * Arrival is informational only — it never marks the shipment as delivered.
 */
export function ShipmentCourierArrival({
  shipment,
  couriers,
  canAssign,
  onChanged,
}: {
  shipment: Shipment;
  couriers: Courier[];
  canAssign: boolean;
  onChanged: () => Promise<void> | void;
}) {
  const [photoOpen, setPhotoOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const linked = shipment.courierId ? couriers.find((c) => c.id === shipment.courierId) : undefined;

  const assign = async (courierId: string) => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/shipments/${shipment.id}/courier`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ courierId: courierId || null }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) throw new Error(body?.error?.message || "שיוך השליח נכשל");
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "שיוך השליח נכשל");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {shipment.deliveredAt && (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-800">
          <PackageCheck className="h-3.5 w-3.5" />
          נמסר · {formatDateTime(shipment.deliveredAt)}
          {shipment.deliveryRecipientName ? ` · ${shipment.deliveryRecipientName}` : ""}
        </span>
      )}
      {shipment.arrivedAt ? (
        <button
          type="button"
          onClick={() => setPhotoOpen(true)}
          className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 font-medium text-sky-800 hover:bg-sky-100"
          title="צפייה בהוכחת הגעה"
        >
          <Camera className="h-3.5 w-3.5" />
          שליח הגיע ליעד · {formatDateTime(shipment.arrivedAt)}
        </button>
      ) : shipment.courierId ? (
        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-800">טרם אושרה הגעה ע״י השליח</span>
      ) : null}

      {canAssign && !shipment.arrivedAt && (
        <select
          aria-label="שיוך לשליח"
          value={shipment.courierId ?? ""}
          disabled={busy}
          onChange={(e) => void assign(e.target.value)}
          className="h-7 rounded-md border border-slate-200 bg-white px-1.5 text-xs text-slate-600"
          title="שיוך המשלוח לשליח כדי שיופיע באזור האישי שלו"
        >
          <option value="">{shipment.courierId ? "ללא שיוך" : "שיוך לשליח (אזור אישי)…"}</option>
          {couriers
            .filter((c) => c.isActive || c.id === shipment.courierId)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </select>
      )}
      {!canAssign && linked && <span className="text-slate-400">משויך: {linked.name}</span>}
      {error && <span className="text-red-600">{error}</span>}

      <Modal open={photoOpen} onClose={() => setPhotoOpen(false)} title={`הוכחת הגעה · ${shipment.deliveryNote}`} className="max-w-md">
        <div className="space-y-2 text-sm">
          {shipment.arrivalPhotoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shipment.arrivalPhotoUrl} alt="הוכחת הגעה" className="max-h-[60vh] w-full rounded-lg object-contain" />
          ) : (
            <p className="text-slate-400">התמונה אינה זמינה</p>
          )}
          <p>שליח: {linked?.name ?? shipment.courierName ?? "—"}</p>
          <p>זמן הגעה: {formatDateTime(shipment.arrivedAt)}</p>
          {shipment.arrivalLatitude != null && shipment.arrivalLongitude != null && (
            <a
              className="inline-flex items-center gap-1 text-sky-700 underline"
              href={`https://www.google.com/maps?q=${shipment.arrivalLatitude},${shipment.arrivalLongitude}`}
              target="_blank"
              rel="noreferrer"
            >
              <MapPin className="h-3.5 w-3.5" />
              מיקום בעת האישור
            </a>
          )}
          {shipment.arrivalNotes && <p className="text-slate-600">{shipment.arrivalNotes}</p>}
          <p className="text-xs text-slate-400">אישור הגעה אינו מסמן את המשלוח כ״נמסר״.</p>
        </div>
      </Modal>
    </div>
  );
}
