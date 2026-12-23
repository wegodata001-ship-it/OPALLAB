"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ClipboardList } from "lucide-react";

/** Count of doctor orders waiting for manager approval. Derived from current status, so it does not duplicate. */
export function PendingOrderBell() {
  const [pending, setPending] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void fetch("/api/orders/approval", { credentials: "include", cache: "no-store" })
        .then((response) => response.json())
        .then((body) => {
          if (!cancelled && body?.success) setPending(body.data.pending ?? 0);
        })
        .catch(() => undefined);
    };
    load();
    const timer = window.setInterval(load, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  if (pending === null) return null;
  return (
    <Link
      href="/orders/pending"
      className="relative inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm text-slate-700"
      aria-label={`הזמנות חדשות מרופאים ${pending}`}
    >
      <ClipboardList className="h-4 w-4" />
      {pending > 0 && (
        <span className="absolute -left-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
          {pending}
        </span>
      )}
    </Link>
  );
}
