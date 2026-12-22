"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, Loader2, MapPin, PackageCheck, Phone, RefreshCw, Truck } from "lucide-react";
import { useApp } from "@/providers/AppProvider";
import { Button } from "@/components/ui/button";
import { LAB_INFO } from "@/lib/constants/labels";
import { cn } from "@/lib/utils";

type CourierShipment = {
  id: string;
  deliveryNote: string;
  orderSerial: string;
  shippedAt: string | null;
  deliveredAt: string | null;
  status: "IN_TRANSIT" | "ARRIVED" | "PENDING_APPROVAL" | "DELIVERED";
  destination: { doctorName: string | null; clinic: string | null; address: string | null; phone: string | null };
  notes: string | null;
  arrivedAt: string | null;
  arrivalPhotoUrl: string | null;
  deliveryPhotoUrl: string | null;
  deliveryRecipientName: string | null;
};

const STATUS_LABEL: Record<CourierShipment["status"], string> = {
  IN_TRANSIT: "בדרך",
  ARRIVED: "הגעתי ליעד · ממתין לאישור מסירה",
  PENDING_APPROVAL: "נמסר · ממתין לאישור מנהל",
  DELIVERED: "נמסר · אושר",
};

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.success) throw new Error(body?.error?.message || "הפעולה נכשלה");
  return body.data as T;
}

function formatTime(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("he-IL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function getPosition(): Promise<{ latitude: number; longitude: number } | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
    );
  });
}

function ShipmentCard({ shipment, onArrived }: { shipment: CourierShipment; onArrived: () => Promise<void> }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const deliveryFileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const d = shipment.destination;
  const mapsUrl = d.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(d.address)}` : null;

  async function submit(file: File, action: "arrive" | "deliver") {
    setBusy(true);
    setError("");
    try {
      const position = await getPosition();
      const form = new FormData();
      form.set("photo", file);
      if (position) {
        form.set("latitude", String(position.latitude));
        form.set("longitude", String(position.longitude));
      }
      if (action === "deliver" && recipientName.trim()) form.set("recipientName", recipientName.trim());
      await readJson(
        await fetch(`/api/courier/shipments/${shipment.id}/${action}`, { method: "POST", body: form, credentials: "include" }),
      );
      await onArrived();
    } catch (err) {
      setError(err instanceof Error ? err.message : "שליחת האישור נכשלה");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xs text-slate-400">תעודת משלוח</p>
          <p className="font-bold text-slate-900" dir="ltr">{shipment.deliveryNote}</p>
          <p className="text-xs text-slate-500" dir="ltr">{shipment.orderSerial}</p>
        </div>
        <span
          className={cn(
            "rounded-full px-2.5 py-1 text-xs font-semibold",
            shipment.status === "IN_TRANSIT" && "bg-amber-100 text-amber-800",
            shipment.status === "ARRIVED" && "bg-sky-100 text-sky-800",
            shipment.status === "PENDING_APPROVAL" && "bg-orange-100 text-orange-800",
            shipment.status === "DELIVERED" && "bg-emerald-100 text-emerald-800",
          )}
        >
          {STATUS_LABEL[shipment.status]}
        </span>
      </div>

      <div className="mt-3 space-y-1.5 text-sm">
        <p className="font-semibold text-slate-800">
          {d.doctorName ?? "—"}
          {d.clinic ? <span className="font-normal text-slate-500"> · {d.clinic}</span> : null}
        </p>
        {d.address && (
          <a href={mapsUrl ?? undefined} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-slate-700 underline-offset-2 hover:underline">
            <MapPin className="h-4 w-4 shrink-0 text-slate-400" />
            {d.address}
          </a>
        )}
        {d.phone && (
          <a href={`tel:${d.phone}`} className="flex items-center gap-1.5 text-slate-700" dir="ltr">
            <Phone className="h-4 w-4 shrink-0 text-slate-400" />
            {d.phone}
          </a>
        )}
        {shipment.notes && <p className="text-xs text-slate-500">{shipment.notes}</p>}
        <p className="text-xs text-slate-400">יצא: {formatTime(shipment.shippedAt)}</p>
      </div>

      {shipment.arrivedAt && (
        <div className="mt-3 flex items-center gap-3 rounded-xl bg-sky-50 p-2 text-sm text-sky-900">
          {shipment.arrivalPhotoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shipment.arrivalPhotoUrl} alt="" className="h-14 w-14 rounded-lg object-cover" />
          )}
          <span className="flex items-center gap-1">
            <CheckCircle2 className="h-4 w-4" />
            הגעה תועדה · {formatTime(shipment.arrivedAt)}
          </span>
        </div>
      )}
      {shipment.deliveredAt && (
        <div className="mt-2 flex items-center gap-3 rounded-xl bg-emerald-50 p-2 text-sm text-emerald-900">
          {shipment.deliveryPhotoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shipment.deliveryPhotoUrl} alt="" className="h-14 w-14 rounded-lg object-cover" />
          )}
          <span className="flex items-center gap-1">
            <PackageCheck className="h-4 w-4" />
            נמסר · {formatTime(shipment.deliveredAt)}
            {shipment.deliveryRecipientName ? ` · ${shipment.deliveryRecipientName}` : ""}
          </span>
        </div>
      )}
      {shipment.status === "ARRIVED" && (
        <div className="mt-3 space-y-2">
          <input
            ref={deliveryFileRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void submit(file, "deliver");
            }}
          />
          <input
            value={recipientName}
            onChange={(e) => setRecipientName(e.target.value)}
            placeholder="שם המקבל (לא חובה)"
            maxLength={120}
            className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm"
          />
          <Button
            type="button"
            size="lg"
            disabled={busy}
            onClick={() => deliveryFileRef.current?.click()}
            className="h-14 w-full rounded-xl bg-sky-700 text-base font-bold text-white hover:bg-sky-800"
          >
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <PackageCheck className="h-5 w-5" />}
            אישור מסירה — צילום
          </Button>
        </div>
      )}
      {!shipment.arrivedAt && shipment.status === "IN_TRANSIT" ? (
        <>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void submit(file, "arrive");
            }}
          />
          <Button
            type="button"
            size="lg"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
            className="mt-3 h-14 w-full rounded-xl bg-emerald-600 text-base font-bold text-white hover:bg-emerald-700"
          >
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Camera className="h-5 w-5" />}
            הגעתי ליעד — צילום הוכחה
          </Button>
        </>
      ) : null}
      {error && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
    </li>
  );
}

type CourierShipmentsResponse = { courier: { id: string } | null; shipments: CourierShipment[] };

async function fetchCourierShipments(): Promise<CourierShipmentsResponse> {
  return readJson<CourierShipmentsResponse>(
    await fetch("/api/courier/shipments", { credentials: "include", cache: "no-store" }),
  );
}

export default function CourierPage() {
  const { currentUser, logout } = useApp();
  const [shipments, setShipments] = useState<CourierShipment[]>([]);
  const [hasProfile, setHasProfile] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const apply = useCallback((result: Promise<CourierShipmentsResponse>) => {
    return result
      .then((data) => {
        setError("");
        setHasProfile(Boolean(data.courier));
        setShipments(data.shipments);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "טעינת המשלוחים נכשלה"))
      .finally(() => setLoading(false));
  }, []);

  const load = useCallback(() => apply(fetchCourierShipments()), [apply]);

  useEffect(() => {
    void apply(fetchCourierShipments());
  }, [apply]);

  const open = shipments.filter((s) => !s.deliveredAt);
  const done = shipments.filter((s) => Boolean(s.deliveredAt));

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col px-4 py-6">
      <header className="mb-5 flex items-center justify-between">
        <div>
          <p className="text-xs text-slate-400">{LAB_INFO.name}</p>
          <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900">
            <Truck className="h-5 w-5" />
            המשלוחים שלי
          </h1>
          <p className="text-sm text-slate-500">{currentUser?.name}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            void load();
          }}
          className="rounded-full border border-slate-200 bg-white p-2 text-slate-500"
          aria-label="רענון"
        >
          <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
        </button>
      </header>

      {error && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {loading && shipments.length === 0 ? (
        <p className="flex items-center justify-center gap-2 py-10 text-sm text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          טוען משלוחים...
        </p>
      ) : !hasProfile ? (
        <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">
          החשבון אינו משויך לשליח פעיל. פנו למשרד המעבדה.
        </p>
      ) : (
        <>
          <section>
            <h2 className="mb-2 text-sm font-semibold text-slate-600">לביצוע ({open.length})</h2>
            {open.length === 0 ? (
              <p className="rounded-xl bg-white p-4 text-center text-sm text-slate-400">אין משלוחים פתוחים</p>
            ) : (
              <ul className="space-y-3">
                {open.map((s) => (
                  <ShipmentCard key={s.id} shipment={s} onArrived={load} />
                ))}
              </ul>
            )}
          </section>
          {done.length > 0 && (
            <section className="mt-6">
              <h2 className="mb-2 text-sm font-semibold text-slate-600">הושלמו לאחרונה</h2>
              <ul className="space-y-3">
                {done.map((s) => (
                  <ShipmentCard key={s.id} shipment={s} onArrived={load} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <footer className="mt-auto pt-8 text-center">
        <button
          type="button"
          onClick={() => void logout()}
          className="text-sm text-slate-400 underline-offset-2 hover:text-slate-600 hover:underline"
        >
          התנתקות
        </button>
      </footer>
    </div>
  );
}
