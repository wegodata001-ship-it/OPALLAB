"use client";

import { use } from "react";
import { DoctorStockPanel } from "@/components/inventory/DoctorStockScreens";

export default function PortalInventoryCategoryPage({ params }: { params: Promise<{ category: string }> }) {
  const { category } = use(params);
  return <DoctorStockPanel slug={category} basePath="/portal/inventory" />;
}
