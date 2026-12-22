"use client";

import { useRouter } from "next/navigation";
import { Header } from "@/components/layout/sidebar";
import { DoctorOrderForm } from "@/components/portal/doctor-order-form";
import { useDoctorPortalData } from "@/components/portal/portal-shared";

export default function PortalNewOrderPage() {
  const router = useRouter();
  const { doctor } = useDoctorPortalData();
  if (!doctor) return null;
  return (
    <>
      <Header title="הזמנה חדשה" description="מילוי פרטי העבודה ושליחה למעבדה" />
      <DoctorOrderForm doctorId={doctor.id} onCreated={(serial) => router.push(`/portal/orders?created=${encodeURIComponent(serial)}`)} />
    </>
  );
}
