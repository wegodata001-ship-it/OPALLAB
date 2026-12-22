"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { LucideIcon } from "lucide-react";
import { Boxes, ClipboardList, Home, Plus, Wallet } from "lucide-react";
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

const NAV: { href: string; label: string; icon: LucideIcon; exact?: boolean }[] = [
  { href: "/portal", label: "ראשי", icon: Home, exact: true },
  { href: "/portal/orders", label: "ההזמנות שלי", icon: ClipboardList },
  { href: "/portal/new", label: "הזמנה חדשה", icon: Plus },
  { href: "/portal/inventory", label: "המלאי שלי", icon: Boxes },
  { href: "/portal/ledger", label: "כרטסת ותשלומים", icon: Wallet },
];

export function PortalNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="ניווט פורטל רופא" className="-mx-1 mb-5 overflow-x-auto pb-1">
      <ul className="flex min-w-max gap-2 pl-1 pr-14 lg:pr-1">
        {NAV.map(({ href, label, icon: Icon, exact }) => {
          const active = exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-2.5 text-sm font-medium transition-all",
                  active ? "bg-opal-gold text-white shadow-md" : "border bg-white text-slate-600 hover:bg-slate-50",
                )}
              >
                <Icon className="h-4 w-4" />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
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
