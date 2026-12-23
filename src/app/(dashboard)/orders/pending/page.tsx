"use client";

import Link from "next/link";
import { Header } from "@/components/layout/sidebar";
import { Card, CardContent } from "@/components/ui/card";
import { useApp } from "@/providers/AppProvider";
import { canReviewDoctorOrders } from "@/lib/orders/order-approval";
import { formatPatientDisplay } from "@/lib/orders/patient-id";
import { catalogLabel } from "@/lib/orders/order-catalog";
import { formatDate } from "@/lib/utils";
import { PricePendingBadge } from "@/components/orders/price-pending-badge";

export default function PendingDoctorOrdersPage() {
  const { orders, currentUser, orderCatalog } = useApp();
  if (!currentUser) return null;
  if (!canReviewDoctorOrders(currentUser)) {
    return <p className="py-16 text-center text-slate-500">אין הרשאה לאשר הזמנות</p>;
  }

  const pending = orders
    .filter((order) => order.status === "PENDING_APPROVAL")
    .sort((a, b) => new Date(a.entryDate).getTime() - new Date(b.entryDate).getTime());

  return (
    <>
      <Header
        title="הזמנות חדשות מרופאים"
        description="הזמנות שממתינות לבדיקה ולאישור לפני כניסה לייצור"
      />
      {pending.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center text-slate-500">אין הזמנות שממתינות לאישור</CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {pending.map((order) => (
            <Link key={order.id} href={`/orders/pending/${order.id}`} className="block">
              <Card className="transition hover:border-opal-gold">
                <CardContent className="flex flex-wrap items-start justify-between gap-3 p-4">
                  <div>
                    <p className="text-lg font-bold">{order.serialNumber}</p>
                    <p className="text-sm text-slate-600">{order.doctor?.name ?? "—"} · {formatPatientDisplay(order.patient)}</p>
                    <p className="text-xs text-slate-500">
                      {order.workTypes.map((work) => catalogLabel(orderCatalog, "WORK_TYPE", work)).join(", ") || "סוג עבודה לא צוין"}
                    </p>
                  </div>
                  <div className="text-left text-sm text-slate-500">
                    <p>מסירה: {formatDate(order.completionDate)}</p>
                    <PricePendingBadge order={order} />
                  </div>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
