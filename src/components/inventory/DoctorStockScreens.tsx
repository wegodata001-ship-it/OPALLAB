"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Loader2, Search, Stethoscope } from "lucide-react";
import { Header } from "@/components/layout/sidebar";
import { Input } from "@/components/ui/input";
import type { InventoryModuleType } from "@/components/inventory/InventoryStockTools";
import {
  DEFAULT_HUB_NAMES,
  InventoryHubGrid,
  inventoryHubCards,
  inventoryHubCategories,
  type InventoryHubNames,
} from "@/components/inventory/InventoryHub";

type Summary = Record<InventoryModuleType, { items: number; total: number; low: number }>;
type DoctorRef = { id: string; name: string };
type Payload = {
  doctor?: DoctorRef;
  canEdit?: boolean;
  summary?: Summary;
  names?: InventoryHubNames;
  doctors?: { id: string; name: string; clinic: string | null; items: number; total: number }[];
};

async function requestDoctorStock(input: { query?: Record<string, string | undefined>; body?: unknown }): Promise<Payload> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input.query ?? {})) if (value) params.set(key, value);
  const res = await fetch(`/api/inventory/doctor-stock${input.body ? "" : `?${params.toString()}`}`, {
    method: input.body ? "POST" : "GET",
    credentials: "include",
    headers: input.body ? { "Content-Type": "application/json" } : undefined,
    body: input.body ? JSON.stringify(input.body) : undefined,
  });
  const json = (await res.json().catch(() => null)) as { success?: boolean; data?: Payload; error?: { message?: string } } | null;
  if (!json?.success || !json.data) throw new Error(json?.error?.message ?? "הפעולה נכשלה");
  return json.data;
}

function ErrorNote({ message }: { message: string | null }) {
  if (!message) return null;
  return <p className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{message}</p>;
}

function Spinner() {
  return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-opal-gold" /></div>;
}

/** Staff list for "מלאי רופאים". */
export function DoctorStockDoctorList() {
  const [doctors, setDoctors] = useState<NonNullable<Payload["doctors"]>>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void requestDoctorStock({ query: { doctors: "1" } })
      .then((data) => { if (!cancelled) setDoctors(data.doctors ?? []); })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : "שגיאה בטעינה"); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const term = query.trim().toLocaleLowerCase("he");
  const visible = doctors.filter((doctor) => !term || `${doctor.name} ${doctor.clinic ?? ""}`.toLocaleLowerCase("he").includes(term));

  return (
    <>
      <Header
        title="מלאי רופאים"
        description="בחרו רופא כדי לצפות ולנהל את המלאי שלו. המלאי של כל רופא נפרד ממלאי המעבדה ומרופאים אחרים."
        actions={<Link href="/inventory" className="text-sm font-medium text-slate-600 hover:text-opal-gold-dark hover:underline">חזרה לבחירת מלאי</Link>}
      />
      <ErrorNote message={error} />
      <div className="relative mb-4">
        <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="חיפוש רופא או מרפאה" aria-label="חיפוש רופא או מרפאה" className="pr-10" />
      </div>
      {loading ? <Spinner /> : visible.length === 0 ? (
        <p className="py-10 text-center text-sm text-slate-500">לא נמצאו רופאים</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {visible.map((doctor) => (
            <Link
              key={doctor.id}
              href={`/inventory/doctors/${doctor.id}`}
              className="group flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-opal-gold hover:shadow-md"
            >
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-slate-900 text-opal-gold"><Stethoscope className="h-6 w-6" /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-bold text-slate-900">{doctor.name}</span>
                {doctor.clinic ? <span className="block truncate text-xs text-slate-500">{doctor.clinic}</span> : null}
                <span className="mt-1 block text-xs text-slate-500">{doctor.items > 0 ? `${doctor.items} פריטים · ${doctor.total} יחידות` : "אין עדיין פריטים במלאי"}</span>
              </span>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

/** Category hub for one owner: the lab hub's cards, counting only this doctor's balances. */
export function DoctorStockHub({ doctorId, basePath, backHref, backLabel }: { doctorId?: string; basePath: string; backHref?: string; backLabel?: string }) {
  const [doctor, setDoctor] = useState<DoctorRef | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [names, setNames] = useState<InventoryHubNames>(DEFAULT_HUB_NAMES);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void requestDoctorStock({ query: { summary: "1", doctorId } })
      .then((data) => {
        if (cancelled) return;
        setDoctor(data.doctor ?? null);
        setSummary(data.summary ?? null);
        if (data.names) setNames(data.names);
      })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : "שגיאה בטעינה"); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [doctorId]);

  const cards = useMemo(() => {
    const byModule = new Map(inventoryHubCategories(names).map((category) => [category.slug, category.module]));
    return inventoryHubCards(basePath, names, true).map((card) => {
      const entry = summary?.[byModule.get(card.key) as InventoryModuleType];
      if (!entry) return card;
      const meta = entry.items === 0 ? "אין יתרות אצל הרופא" : `${entry.items} פריטים · ${entry.total} יחידות${entry.low > 0 ? ` · ${entry.low} מתחת למינימום` : ""}`;
      return { ...card, meta, tone: entry.low > 0 ? ("warn" as const) : undefined };
    });
  }, [basePath, names, summary]);

  const total = summary ? Object.values(summary).reduce((sum, entry) => sum + entry.items, 0) : 0;

  return (
    <>
      <Header
        title={doctor ? (doctorId ? `מלאי רופא — ${doctor.name}` : "המלאי שלי") : "מלאי רופא"}
        description={doctorId ? "המלאי של הרופא בלבד. שינוי כאן אינו משפיע על מלאי המעבדה או על רופאים אחרים." : "המלאי שלך במעבדה. לשינויים פנו למעבדה."}
        actions={backHref ? <Link href={backHref} className="text-sm font-medium text-slate-600 hover:text-opal-gold-dark hover:underline">{backLabel ?? "חזרה"}</Link> : undefined}
      />
      <ErrorNote message={error} />
      {loading ? <Spinner /> : error ? null : (
        <>
          {total === 0 && (
            <p className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
              {doctorId ? "לרופא זה אין עדיין יתרות. כל קטגוריה מציגה את כל מוצרי הקטלוג עם כמות 0 עד לעדכון." : "עדיין לא נרשמו יתרות במלאי שלך. כל קטגוריה מציגה את מוצרי הקטלוג עם כמות 0."}
            </p>
          )}
          <InventoryHubGrid cards={cards} />
        </>
      )}
    </>
  );
}
