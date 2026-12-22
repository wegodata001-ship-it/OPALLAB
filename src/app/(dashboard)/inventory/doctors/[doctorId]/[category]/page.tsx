"use client";

import { use } from "react";
import { DoctorStockPanel } from "@/components/inventory/DoctorStockScreens";

export default function DoctorInventoryCategoryPage({ params }: { params: Promise<{ doctorId: string; category: string }> }) {
  const { doctorId, category } = use(params);
  return <DoctorStockPanel slug={category} doctorId={doctorId} basePath={`/inventory/doctors/${doctorId}`} />;
}
