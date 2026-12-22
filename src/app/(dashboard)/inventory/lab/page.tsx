"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Header } from "@/components/layout/sidebar";
import { DEFAULT_HUB_NAMES, InventoryHubGrid, inventoryHubCards, type InventoryHubNames } from "@/components/inventory/InventoryHub";

export default function LabInventoryHubPage() {
  const [names, setNames] = useState<InventoryHubNames>(DEFAULT_HUB_NAMES);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next = { ...DEFAULT_HUB_NAMES };
      try {
        const [titaniumRes, bmmaRes] = await Promise.all([
          fetch("/api/inventory/titanium", { credentials: "include" }),
          fetch("/api/inventory/bmma", { credentials: "include" }),
        ]);
        const titaniumJson = (await titaniumRes.json()) as {
          success: boolean;
          data?: { category?: { name: string; hubSortOrder: number; archivedAt: string | null } };
        };
        const bmmaJson = (await bmmaRes.json()) as {
          success: boolean;
          data?: { category?: { name: string } };
        };
        if (titaniumJson.success && titaniumJson.data?.category) {
          next.titaniumName = titaniumJson.data.category.name;
          next.titaniumHubSortOrder = titaniumJson.data.category.hubSortOrder;
          next.titaniumArchived = Boolean(titaniumJson.data.category.archivedAt);
        }
        if (bmmaJson.success && bmmaJson.data?.category?.name) next.bmmaName = bmmaJson.data.category.name;
      } catch {
        /* keep the default cards */
      }
      if (!cancelled) setNames(next);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <>
      <Header
        title="מלאי מעבדה"
        description="בחרו סוג מלאי לכניסה"
        actions={<Link href="/inventory" className="text-sm font-medium text-slate-600 hover:text-opal-gold-dark hover:underline">חזרה לבחירת מלאי</Link>}
      />

      <InventoryHubGrid cards={inventoryHubCards("/inventory", names, true)} />

      <p className="mt-8 text-sm text-slate-500">
        <Link href="/inventory/reminders" className="font-medium text-slate-700 underline-offset-4 hover:text-opal-gold-dark hover:underline">
          התראות וספירות חובה
        </Link>
      </p>
    </>
  );
}
