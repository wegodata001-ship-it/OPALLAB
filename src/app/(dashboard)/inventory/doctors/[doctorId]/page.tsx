"use client";

import { use } from "react";
import { DoctorStockHub } from "@/components/inventory/DoctorStockScreens";

export default function DoctorInventoryHubPage({ params }: { params: Promise<{ doctorId: string }> }) {
  const { doctorId } = use(params);
  return <DoctorStockHub doctorId={doctorId} basePath={`/inventory/doctors/${doctorId}`} backHref="/inventory/doctors" backLabel="חזרה לרשימת הרופאים" />;
}
