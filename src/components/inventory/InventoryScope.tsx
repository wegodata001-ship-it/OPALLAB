"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Stethoscope } from "lucide-react";
import { INVENTORY_CHANGED_EVENT, inventoryScopeFromPath, scopedInventoryHref, type InventoryScope } from "@/lib/inventory/inventory-scope";

/** Whose stock the current inventory page shows (lab, a doctor as staff see it, or the portal doctor). */
export function useInventoryScope(): InventoryScope {
  return inventoryScopeFromPath(usePathname() ?? "");
}

/** A lab link inside a shared screen, kept inside the current scope. */
export function useScopedHref(href: string) {
  return scopedInventoryHref(href, useInventoryScope());
}

/** Reloads a screen after a fill-table save or another inventory write on this page. */
export function useInventoryRefresh(reload: () => void) {
  useEffect(() => {
    const onChange = () => reload();
    window.addEventListener(INVENTORY_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(INVENTORY_CHANGED_EVENT, onChange);
  }, [reload]);
}

/** Marks a shared screen as one doctor's stock, so it is never mistaken for the lab. */
export function InventoryOwnerBar({ scope }: { scope: Exclude<InventoryScope, { kind: "lab" }> }) {
  const [owner, setOwner] = useState<{ name: string; canAdjust: boolean } | null>(null);
  const doctorId = scope.kind === "doctor" ? scope.doctorId : null;
  useEffect(() => {
    let cancelled = false;
    const query = doctorId ? `&doctorId=${encodeURIComponent(doctorId)}` : "";
    void fetch(`/api/inventory/doctor-stock?doctor=1${query}`, { credentials: "include" })
      .then((res) => res.json())
      .then((json: { success?: boolean; data?: { doctor?: { name: string }; canEdit?: boolean } }) => {
        if (!cancelled && json.success && json.data?.doctor) setOwner({ name: json.data.doctor.name, canAdjust: Boolean(json.data.canEdit) });
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [doctorId]);
  const note = scope.kind === "portal"
    ? "המלאי שלך במעבדה. צפייה בלבד; לעדכון כמויות פנו למעבדה."
    : owner?.canAdjust
      ? "אותו קטלוג של המעבדה, עם הכמויות של הרופא בלבד. הוספת מוצר מעדכנת כמות רק במלאי הזה, ואינה משנה את מלאי המעבדה או מלאי רופא אחר."
      : "אותו קטלוג של המעבדה, עם הכמויות של הרופא בלבד. צפייה בלבד.";
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-opal-gold/40 bg-amber-50/60 px-4 py-3 text-sm" role="note" aria-label="מלאי רופא">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-opal-gold"><Stethoscope className="h-5 w-5" /></span>
      <span className="min-w-0 flex-1">
        <span className="block font-bold text-slate-900">{scope.kind === "portal" ? "המלאי שלי" : `מלאי רופא${owner ? ` — ${owner.name}` : ""}`}</span>
        <span className="block text-slate-600">{note}</span>
      </span>
      <Link href={scope.hubHref} className="text-sm font-medium text-slate-700 hover:text-opal-gold-dark hover:underline">כל הקטגוריות</Link>
    </div>
  );
}
