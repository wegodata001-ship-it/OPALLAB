"use client";

import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { useApp } from "@/providers/AppProvider";
import { cn, formatDate } from "@/lib/utils";
import { SHIPMENT_DELIVERY_STATE_LABELS } from "@/lib/shipping/delivery-state";
import { isPortalVisible, portalDeliveryState } from "@/lib/portal/doctor-portal";
import type { OrderWithRelations } from "@/lib/types";

/** Everything here is already limited to the signed-in doctor by the server snapshot. */
export function useDoctorPortalData() {
  const { currentUser, getDoctorForUser, getOrdersByDoctor, payments, orderCatalog } = useApp();
  const doctor = currentUser ? getDoctorForUser(currentUser.id) ?? null : null;
  const orders = doctor ? getOrdersByDoctor(doctor.id).filter(isPortalVisible) : [];
  const doctorPayments = doctor
    ? payments.filter((p) => p.doctorId === doctor.id).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    : [];
  return { doctor, orders, payments: doctorPayments, orderCatalog };
}

export function DoctorDeliveryBadge({ order }: { order: OrderWithRelations }) {
  const state = portalDeliveryState(order);
  if (!state) return null;
  const when = state === "ARRIVED" ? order.shipment?.arrivedAt : state === "IN_TRANSIT" ? order.shipment?.shippedAt : order.shipment?.deliveredAt;
  return (
    <span
      className={cn(
        "rounded-full px-2.5 py-0.5 text-xs font-semibold",
        state === "DELIVERED" && "bg-emerald-100 text-emerald-800",
        state === "PENDING_APPROVAL" && "bg-amber-100 text-amber-800",
        state === "ARRIVED" && "bg-sky-100 text-sky-800",
        state === "IN_TRANSIT" && "bg-indigo-100 text-indigo-800",
      )}
    >
      {SHIPMENT_DELIVERY_STATE_LABELS[state]}
      {when ? ` · ${formatDate(when)}` : ""}
    </span>
  );
}

export function PortalStat({ label, value, tone, href, icon: Icon }: { label: string; value: string | number; tone: "blue" | "emerald" | "amber" | "sky" | "violet" | "red"; href?: string; icon: LucideIcon }) {
  const tones = {
    blue: "border-blue-100 text-blue-500",
    emerald: "border-emerald-100 text-emerald-500",
    amber: "border-amber-100 text-amber-500",
    sky: "border-sky-100 text-sky-500",
    violet: "border-violet-100 text-violet-500",
    red: "border-red-100 text-red-500",
  } as const;
  const body = (
    <div className={cn("flex h-full items-center gap-3 rounded-2xl border bg-white p-4 shadow-sm transition", tones[tone], href && "hover:-translate-y-0.5 hover:shadow-md")}>
      <Icon className="h-8 w-8 shrink-0" />
      <div className="min-w-0">
        <p className="truncate text-2xl font-bold text-slate-900 tabular-nums">{value}</p>
        <p className="text-xs text-slate-500">{label}</p>
      </div>
    </div>
  );
  return href ? <Link href={href} className="block h-full">{body}</Link> : body;
}
