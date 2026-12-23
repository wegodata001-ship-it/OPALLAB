"use client";

import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronDown, ChevronUp, FileText, Package, Search } from "lucide-react";
import { Header } from "@/components/layout/sidebar";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DoctorOrderProgress } from "@/components/portal/doctor-order-progress";
import { DoctorDeliveryBadge, useDoctorPortalData } from "@/components/portal/portal-shared";
import { matchesOrderSearch } from "@/lib/orders/order-search";
import { formatPatientDisplay } from "@/lib/orders/patient-id";
import { catalogLabel } from "@/lib/orders/order-catalog";
import { ORDER_STATUS_LABELS } from "@/lib/constants/labels";
import { latestReturnNote, portalApprovalLabel } from "@/lib/orders/order-approval";
import {
  comparePortalOrders,
  matchesPortalFilter,
  portalOrderBucket,
  portalStageProgress,
  PORTAL_BUCKET_LABELS,
  type PortalBucket,
  type PortalOrderFilter,
} from "@/lib/portal/doctor-portal";
import { cn, formatCurrency, formatDate } from "@/lib/utils";
import type { OrderWithRelations } from "@/lib/types";

const BUCKETS: { key: PortalOrderFilter["bucket"]; label: string }[] = [
  { key: "OPEN", label: "פתוחות" },
  { key: "AWAITING_APPROVAL", label: PORTAL_BUCKET_LABELS.AWAITING_APPROVAL },
  { key: "RETURNED", label: PORTAL_BUCKET_LABELS.RETURNED },
  { key: "IN_PROGRESS", label: PORTAL_BUCKET_LABELS.IN_PROGRESS },
  { key: "COMPLETED", label: PORTAL_BUCKET_LABELS.COMPLETED },
  { key: "AWAITING_DELIVERY", label: PORTAL_BUCKET_LABELS.AWAITING_DELIVERY },
  { key: "DELIVERED", label: PORTAL_BUCKET_LABELS.DELIVERED },
  { key: "CANCELLED", label: PORTAL_BUCKET_LABELS.CANCELLED },
  { key: "ALL", label: "הכל" },
];

const PAGE = 40;

function initialBucket(raw: string | null): PortalOrderFilter["bucket"] {
  return BUCKETS.some((bucket) => bucket.key === raw) ? (raw as PortalOrderFilter["bucket"]) : "OPEN";
}

function PortalOrdersBody() {
  const params = useSearchParams();
  const { doctor, orders, orderCatalog } = useDoctorPortalData();
  const openParam = params.get("open");
  const [bucket, setBucket] = useState<PortalOrderFilter["bucket"]>(() => (openParam ? "ALL" : initialBucket(params.get("bucket"))));
  const [search, setSearch] = useState("");
  const [dateField, setDateField] = useState<PortalOrderFilter["dateField"]>("entry");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(openParam);
  const [limit, setLimit] = useState(PAGE);
  const created = params.get("created");

  const counts = useMemo(() => {
    const result: Record<string, number> = { ALL: orders.length, OPEN: 0 };
    for (const order of orders) {
      const b = portalOrderBucket(order);
      result[b] = (result[b] ?? 0) + 1;
      if (b !== "DELIVERED" && b !== "CANCELLED") result.OPEN += 1;
    }
    return result;
  }, [orders]);

  const visible = useMemo(
    () =>
      orders
        .filter((order) => matchesOrderSearch(order, search))
        .filter((order) => matchesPortalFilter(order, { bucket, dateField, from: from || undefined, to: to || undefined }))
        .sort(comparePortalOrders),
    [orders, search, bucket, dateField, from, to],
  );

  if (!doctor) return null;

  return (
    <>
      <Header title="ההזמנות שלי" description="מעקב אחר כל העבודות שלך — ממוין לפי מועד המסירה הקרוב" />

      {created ? (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          ההזמנה <strong>{created}</strong> נשלחה וממתינה לאישור המעבדה.
        </div>
      ) : null}

      <div className="mb-3 flex flex-wrap gap-2">
        {BUCKETS.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => { setBucket(item.key); setLimit(PAGE); }}
            className={cn(
              "rounded-full border px-3 py-1.5 text-xs font-medium transition",
              bucket === item.key ? "border-opal-gold bg-opal-gold text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50",
            )}
          >
            {item.label} ({counts[item.key] ?? 0})
          </button>
        ))}
      </div>

      <div className="mb-4 grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
        <div className="relative">
          <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input placeholder="חיפוש לפי מספר הזמנה, שם מטופל או ת.ז" value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }} className="pr-10" aria-label="חיפוש הזמנות" />
        </div>
        <select value={dateField} onChange={(e) => setDateField(e.target.value as PortalOrderFilter["dateField"])} aria-label="סוג תאריך" className="h-10 rounded-lg border border-slate-200 bg-white px-2 text-sm">
          <option value="entry">תאריך הזמנה</option>
          <option value="due">תאריך יעד</option>
        </select>
        <label className="flex items-center gap-1 text-xs text-slate-500">
          מ־
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="מתאריך" className="h-10 w-40" />
        </label>
        <label className="flex items-center gap-1 text-xs text-slate-500">
          עד
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="עד תאריך" className="h-10 w-40" />
        </label>
      </div>

      {visible.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center text-slate-500">
            <Package className="mx-auto mb-2 h-10 w-10 opacity-30" />
            <p>לא נמצאו הזמנות לפי הסינון</p>
            <Link href="/portal/new" className="mt-3 inline-block text-sm font-medium text-opal-gold-dark hover:underline">פתח הזמנה חדשה</Link>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {visible.slice(0, limit).map((order) => (
            <PortalOrderCard
              key={order.id}
              order={order}
              expanded={expandedId === order.id}
              onToggle={() => setExpandedId(expandedId === order.id ? null : order.id)}
              workTypes={order.workTypes.map((w) => catalogLabel(orderCatalog, "WORK_TYPE", w))}
              materials={order.materials.map((m) => catalogLabel(orderCatalog, "MATERIAL", m))}
            />
          ))}
          {visible.length > limit ? (
            <button type="button" onClick={() => setLimit(limit + PAGE)} className="w-full rounded-xl border bg-white py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50">
              הצג עוד ({visible.length - limit})
            </button>
          ) : null}
        </div>
      )}
    </>
  );
}

function PortalOrderCard({ order, expanded, onToggle, workTypes, materials }: { order: OrderWithRelations; expanded: boolean; onToggle: () => void; workTypes: string[]; materials: string[] }) {
  const [now] = useState(() => Date.now());
  const progress = portalStageProgress(order);
  const bucket: PortalBucket = portalOrderBucket(order);
  const open = bucket === "IN_PROGRESS" || bucket === "COMPLETED";
  const overdue = open && order.completionDate ? new Date(order.completionDate).getTime() < now : false;
  const files = order.files.filter((file) => file.isCurrent !== false);
  const approvalLabel = portalApprovalLabel(order);
  const returnNote = order.status === "RETURNED" ? latestReturnNote(order.statusHistory) : null;
  return (
    <Card className="overflow-hidden">
      <button type="button" className="w-full text-right" onClick={onToggle} aria-expanded={expanded}>
        <CardContent className="p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-lg font-bold">{order.serialNumber}</p>
              <p className="text-sm text-slate-600">מטופל: {formatPatientDisplay(order.patient)}</p>
              {workTypes.length > 0 ? <p className="text-xs text-slate-500">סוג עבודה: {workTypes.join(", ")}</p> : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">{approvalLabel ?? PORTAL_BUCKET_LABELS[bucket]}</span>
              <DoctorDeliveryBadge order={order} />
              {expanded ? <ChevronUp className="h-4 w-4 text-slate-400" /> : <ChevronDown className="h-4 w-4 text-slate-400" />}
            </div>
          </div>
          <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
            <p className="text-slate-500">שלב נוכחי: <strong className="text-slate-800">{approvalLabel ?? progress.currentLabel ?? ORDER_STATUS_LABELS[order.status]}</strong></p>
            <p className={cn(overdue ? "text-red-600" : "text-slate-500")}>מועד מסירה: <strong>{formatDate(order.completionDate)}</strong>{overdue ? " · באיחור" : ""}</p>
            <p className="text-slate-500">נכנסה: {formatDate(order.entryDate)}</p>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
              <div className={cn("h-full rounded-full", progress.percent === 100 ? "bg-emerald-500" : "bg-opal-gold")} style={{ width: `${progress.percent}%` }} />
            </div>
            <span className="shrink-0 text-xs text-slate-500">{progress.done}/{progress.total} שלבים</span>
          </div>
        </CardContent>
      </button>
      {expanded ? (
        <div className="space-y-3 border-t bg-slate-50/50 px-4 py-4 text-sm">
          <DoctorOrderProgress order={order} />
          <div className="grid gap-1 sm:grid-cols-2">
            {materials.length > 0 ? <p className="text-slate-600">חומר: {materials.join(", ")}</p> : null}
            {order.shade ? <p className="text-slate-600">צבע: {order.shade}</p> : null}
            {order.selectedTeeth.length > 0 ? <p className="text-slate-600">שיניים: {order.selectedTeeth.join(", ")}</p> : null}
            {order.shipment?.deliveryNote ? <p className="text-slate-600">תעודת משלוח: {order.shipment.deliveryNote}</p> : null}
            {order.totalPrice ? <p className="font-semibold text-opal-gold-dark">עלות: {formatCurrency(order.totalPrice)}</p> : null}
          </div>
          {returnNote ? <p className="rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-orange-900">סיבת ההחזרה: {returnNote}</p> : null}
          {order.status === "RETURNED" ? (
            <Link href={`/portal/orders/${order.id}/correct`} className="inline-flex rounded-lg bg-opal-gold px-3 py-2 text-sm font-medium text-white">תיקון ושליחה מחדש</Link>
          ) : null}
          {order.description ? <p className="text-slate-500">{order.description}</p> : null}
          <div>
            <p className="mb-1 font-medium text-slate-700">קבצים</p>
            {files.length === 0 ? (
              <p className="text-xs text-slate-400">אין קבצים בהזמנה</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {files.map((file) => (
                  <li key={file.id}>
                    <a
                      href={`/api/orders/files/view/${order.id}/${file.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex max-w-[16rem] items-center gap-1.5 rounded-lg border bg-white px-2.5 py-1.5 text-xs text-slate-700 hover:border-opal-gold"
                    >
                      <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span className="truncate">{file.fileName}</span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </Card>
  );
}

export default function PortalOrdersPage() {
  return (
    <Suspense fallback={null}>
      <PortalOrdersBody />
    </Suspense>
  );
}
