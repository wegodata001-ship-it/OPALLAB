"use client";

import { use } from "react";
import { SharedInventoryCategory } from "@/components/inventory/SharedInventoryCategory";

export default function PortalInventoryCategoryPage({ params }: { params: Promise<{ category: string }> }) {
  const { category } = use(params);
  return <SharedInventoryCategory key={category} slug={category} />;
}
