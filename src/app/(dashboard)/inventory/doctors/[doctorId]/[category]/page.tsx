"use client";

import { use } from "react";
import { SharedInventoryCategory } from "@/components/inventory/SharedInventoryCategory";

export default function DoctorInventoryCategoryPage({ params }: { params: Promise<{ doctorId: string; category: string }> }) {
  const { doctorId, category } = use(params);
  return <SharedInventoryCategory key={`${doctorId}:${category}`} slug={category} />;
}
