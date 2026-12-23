"use client";

import { use } from "react";
import { useRouter } from "next/navigation";
import { Header } from "@/components/layout/sidebar";
import { DoctorOrderForm } from "@/components/portal/doctor-order-form";
import { useDoctorPortalData } from "@/components/portal/portal-shared";
import { latestReturnNote } from "@/lib/orders/order-approval";

export default function CorrectReturnedOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { doctor, orders } = useDoctorPortalData();
  const order = orders.find((row) => row.id === id);
  if (!doctor) return null;
  if (!order || order.status !== "RETURNED") {
    return <p className="py-16 text-center text-slate-500">ניתן לתקן רק הזמנה שהוחזרה אליך</p>;
  }
  const reason = latestReturnNote(order.statusHistory);
  return (
    <>
      <Header title={`תיקון הזמנה ${order.serialNumber}`} description="עדכנו את הפרטים ושלחו שוב לאישור המעבדה" />
      {reason ? <p className="mb-4 rounded-xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-900">סיבת ההחזרה: {reason}</p> : null}
      <DoctorOrderForm
        doctorId={doctor.id}
        correction={order}
        onCreated={(serial) => router.push(`/portal/orders?created=${encodeURIComponent(serial)}`)}
      />
    </>
  );
}
