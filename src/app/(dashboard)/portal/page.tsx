"use client";

import { useState } from "react";
import Link from "next/link";
import { CalendarClock, CheckCircle2, CreditCard, Factory, PackageCheck, Plus, Truck, Wallet } from "lucide-react";
import { Header } from "@/components/layout/sidebar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PortalStat, DoctorDeliveryBadge, useDoctorPortalData } from "@/components/portal/portal-shared";
import { comparePortalOrders, portalHomeStats, portalOrderBucket, portalStageProgress, PORTAL_BUCKET_LABELS } from "@/lib/portal/doctor-portal";
import { formatPatientDisplay } from "@/lib/orders/patient-id";
import { cn, formatCurrency, formatDate } from "@/lib/utils";

export default function DoctorPortalHomePage() {
  const { doctor, orders, payments } = useDoctorPortalData();
  const [now] = useState(() => Date.now());
  if (!doctor) return null;

  const stats = portalHomeStats({ orders, payments, balance: doctor.balance });
  const upcoming = orders
    .filter((order) => {
      const bucket = portalOrderBucket(order);
      return bucket === "IN_PROGRESS" || bucket === "COMPLETED";
    })
    .sort(comparePortalOrders)
    .slice(0, 6);

  return (
    <>
      <Header
        title={`שלום, ${doctor.name}`}
        description={doctor.clinic ?? doctor.address ?? "פורטל רופא — OPAL LAB"}
        actions={
          <Link href="/portal/new" className="inline-flex items-center gap-1.5 rounded-xl bg-opal-gold px-4 py-2 text-sm font-medium text-white shadow-md hover:opacity-95">
            <Plus className="h-4 w-4" />
            הזמנה חדשה
          </Link>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <PortalStat icon={Factory} tone="amber" label="ממתינות לאישור" value={stats.counts.AWAITING_APPROVAL} href="/portal/orders?bucket=AWAITING_APPROVAL" />
        <PortalStat icon={Factory} tone="blue" label="הזמנות בתהליך" value={stats.counts.IN_PROGRESS} href="/portal/orders?bucket=IN_PROGRESS" />
        <PortalStat icon={CheckCircle2} tone="violet" label="הושלמו — ממתינות למשלוח" value={stats.counts.COMPLETED} href="/portal/orders?bucket=COMPLETED" />
        <PortalStat icon={Truck} tone="sky" label="ממתינות למסירה" value={stats.counts.AWAITING_DELIVERY} href="/portal/orders?bucket=AWAITING_DELIVERY" />
        <PortalStat icon={PackageCheck} tone="emerald" label="נמסרו" value={stats.counts.DELIVERED} href="/portal/orders?bucket=DELIVERED" />
        <PortalStat icon={CreditCard} tone="emerald" label="שולם החודש" value={formatCurrency(stats.paidThisMonth)} href="/portal/ledger" />
        <PortalStat icon={Wallet} tone={stats.balanceDue > 0 ? "red" : "amber"} label={stats.credit > 0 ? "יתרת זכות" : "יתרה לתשלום"} value={formatCurrency(stats.credit > 0 ? stats.credit : stats.balanceDue)} href="/portal/ledger" />
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <CalendarClock className="h-5 w-5 text-opal-gold" />
            העבודות הקרובות למסירה
          </CardTitle>
          <Link href="/portal/orders" className="text-sm font-medium text-opal-gold-dark hover:underline">לכל ההזמנות</Link>
        </CardHeader>
        <CardContent className="space-y-2">
          {upcoming.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">אין עבודות פתוחות כרגע</p>
          ) : (
            upcoming.map((order) => {
              const progress = portalStageProgress(order);
              const overdue = order.completionDate ? new Date(order.completionDate).getTime() < now : false;
              return (
                <Link key={order.id} href={`/portal/orders?open=${order.id}`} className="block rounded-xl border border-slate-200 bg-white p-3 transition hover:border-opal-gold">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold">{order.serialNumber}</p>
                      <p className="truncate text-sm text-slate-600">{formatPatientDisplay(order.patient)}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-semibold text-slate-700">{PORTAL_BUCKET_LABELS[portalOrderBucket(order)]}</span>
                      <DoctorDeliveryBadge order={order} />
                      <span className={cn("font-medium", overdue ? "text-red-600" : "text-slate-500")}>יעד: {formatDate(order.completionDate)}</span>
                    </div>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full bg-opal-gold" style={{ width: `${progress.percent}%` }} />
                    </div>
                    <span className="shrink-0 text-xs text-slate-500">{progress.done}/{progress.total} שלבים{progress.currentLabel ? ` · ${progress.currentLabel}` : ""}</span>
                  </div>
                </Link>
              );
            })
          )}
        </CardContent>
      </Card>
    </>
  );
}
