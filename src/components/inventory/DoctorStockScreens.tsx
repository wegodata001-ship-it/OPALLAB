"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Loader2, Plus, Search, Stethoscope } from "lucide-react";
import { Header } from "@/components/layout/sidebar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { InventoryMediaProvider } from "@/components/inventory/InventoryMedia";
import { ItemTable, MovementsModal, type InventoryModuleType, type Item, type Movement } from "@/components/inventory/InventoryStockTools";
import {
  DEFAULT_HUB_NAMES,
  InventoryHubGrid,
  inventoryCategoryBySlug,
  inventoryHubCards,
  inventoryHubCategories,
  type InventoryHubNames,
} from "@/components/inventory/InventoryHub";

type OwnerItem = Item & { stockId: string; minQuantity: number | null; inCatalog: boolean; quantity: number };
type Assignable = Omit<Item, "quantity">;
type Summary = Record<InventoryModuleType, { items: number; total: number; low: number }>;
type DoctorRef = { id: string; name: string };
type Payload = {
  doctor?: DoctorRef;
  canEdit?: boolean;
  items?: OwnerItem[] | Assignable[];
  movements?: Movement[];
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

/** Category hub for one owner — same cards as the lab hub, counting only this doctor's stock. */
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
    return inventoryHubCards(basePath, names, false).map((card) => {
      const entry = summary?.[byModule.get(card.key) as InventoryModuleType];
      if (!entry) return card;
      const meta = entry.items === 0 ? "אין פריטים" : `${entry.items} פריטים · ${entry.total} יחידות${entry.low > 0 ? ` · ${entry.low} מתחת למינימום` : ""}`;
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
              {doctorId ? "לרופא זה אין עדיין פריטים במלאי. כנסו לקטגוריה והוסיפו פריטים מהקטלוג." : "עדיין לא נרשמו פריטים במלאי שלך."}
            </p>
          )}
          <InventoryHubGrid cards={cards} />
        </>
      )}
    </>
  );
}

type MoveDraft = { item: OwnerItem; action: "IN" | "OUT" | "SET"; amount: string; reason: string; min: string };

/** One category of one owner's stock, built on the shared stock table and history modal. */
export function DoctorStockPanel({ slug, doctorId, basePath }: { slug: string; doctorId?: string; basePath: string }) {
  const category = inventoryCategoryBySlug(slug);
  const type = category?.module ?? null;
  const [doctor, setDoctor] = useState<DoctorRef | null>(null);
  const [items, setItems] = useState<OwnerItem[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [query, setQuery] = useState("");
  const [modelFilter, setModelFilter] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [movements, setMovements] = useState<{ title: string; rows: Movement[] } | null>(null);
  const [move, setMove] = useState<MoveDraft | null>(null);
  const [adding, setAdding] = useState(false);

  const apply = useCallback((data: Payload) => {
    if (data.doctor) setDoctor(data.doctor);
    setCanEdit(Boolean(data.canEdit));
    setItems((data.items as OwnerItem[] | undefined) ?? []);
  }, []);

  const load = useCallback(async () => {
    if (!type) return;
    apply(await requestDoctorStock({ query: { type, doctorId } }));
  }, [apply, doctorId, type]);

  useEffect(() => {
    if (!type) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void requestDoctorStock({ query: { type, doctorId } })
        .then((data) => { if (!cancelled) apply(data); })
        .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : "שגיאה בטעינה"); })
        .finally(() => { if (!cancelled) setLoading(false); });
    }, 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [apply, doctorId, type]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "השמירה נכשלה");
    } finally {
      setBusy(false);
    }
  }

  const isLow = (item: Item) => {
    const row = item as OwnerItem;
    return row.minQuantity !== null && row.quantity <= row.minQuantity;
  };
  const term = query.trim().toLocaleLowerCase("he");
  const modelNames = useMemo(() => [...new Set(items.map((item) => item.modelName).filter(Boolean))], [items]);
  const visible = items.filter((item) =>
    (!term || `${item.name} ${item.modelName} ${item.kindName} ${item.colorName} ${item.sizeName} ${item.barcode}`.toLocaleLowerCase("he").includes(term)) &&
    (!modelFilter || item.modelName === modelFilter) &&
    (!lowOnly || isLow(item)),
  );
  const totalUnits = items.reduce((sum, item) => sum + item.quantity, 0);

  if (!category || !type) {
    return <p className="py-16 text-center text-slate-500">קטגוריית מלאי לא נמצאה</p>;
  }

  const body = (
    <>
      <Header
        title={doctor ? `${category.title} — ${doctorId ? doctor.name : "המלאי שלי"}` : category.title}
        description={doctorId ? `מלאי הרופא ${doctor?.name ?? ""} בלבד · ${items.length} פריטים · ${totalUnits} יחידות` : `${items.length} פריטים · ${totalUnits} יחידות`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canEdit && <Button size="sm" disabled={busy} onClick={() => setAdding(true)}><Plus className="h-4 w-4" />הוספת פריט</Button>}
            <Link href={basePath} className="text-sm font-medium text-slate-600 hover:text-opal-gold-dark hover:underline">חזרה לקטגוריות</Link>
          </div>
        }
      />
      <ErrorNote message={error} />
      {!loading && !canEdit && (
        <p className="mb-3 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600">
          {doctorId ? "צפייה בלבד. עדכון מלאי רופא זמין למנהל." : "צפייה בלבד. לעדכון כמויות פנו למעבדה."}
        </p>
      )}
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="חיפוש לפי שם, דגם או ברקוד" aria-label="חיפוש לפי שם, דגם או ברקוד" />
        {modelNames.length > 0 && (
          <select value={modelFilter} onChange={(event) => setModelFilter(event.target.value)} aria-label="סינון לפי דגם" className="h-10 rounded-lg border border-slate-200 bg-white px-2 text-sm">
            <option value="">כל הדגמים</option>
            {modelNames.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        )}
        <label className="flex shrink-0 items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={lowOnly} onChange={(event) => setLowOnly(event.target.checked)} />
          מתחת למינימום
        </label>
      </div>
      {loading ? <Spinner /> : (
        <ItemTable
          items={visible}
          canEdit={canEdit}
          allowNegative={false}
          mediaEditable={false}
          isLow={isLow}
          onAdjust={(id, delta) => {
            const item = items.find((row) => row.id === id);
            if (!item) return;
            void run(async () => {
              apply(await requestDoctorStock({ body: { action: "move", doctorId, type, stockId: item.stockId, moveAction: delta > 0 ? "IN" : "OUT", amount: Math.abs(delta) } }));
            });
          }}
          onMove={(item) => {
            const row = item as OwnerItem;
            setMove({ item: row, action: "IN", amount: "", reason: "", min: row.minQuantity === null ? "" : String(row.minQuantity) });
          }}
          onHistory={(item) => void run(async () => {
            const row = item as OwnerItem;
            const data = await requestDoctorStock({ query: { type, doctorId, history: "1", stockId: row.stockId } });
            setMovements({ title: row.name, rows: data.movements ?? [] });
          })}
        />
      )}
      <MovementsModal movements={movements} onClose={() => setMovements(null)} />
      {move && (
        <MoveDialog
          draft={move}
          busy={busy}
          onChange={setMove}
          onClose={() => setMove(null)}
          onSave={() => void run(async () => {
            const minRaw = move.min.trim();
            const nextMin = minRaw === "" ? null : Number(minRaw);
            if (nextMin !== move.item.minQuantity) {
              await requestDoctorStock({ body: { action: "min", doctorId, type, stockId: move.item.stockId, minQuantity: nextMin } });
            }
            if (move.amount.trim() !== "") {
              await requestDoctorStock({ body: { action: "move", doctorId, type, stockId: move.item.stockId, moveAction: move.action, amount: Number(move.amount), reason: move.reason } });
            }
            await load();
            setMove(null);
          })}
        />
      )}
      {adding && (
        <AssignDialog
          type={type}
          doctorId={doctorId}
          doctorName={doctor?.name ?? ""}
          onClose={() => setAdding(false)}
          onSaved={(data) => { apply(data); setAdding(false); }}
        />
      )}
    </>
  );

  // Staff see the lab catalog images; the doctor portal has no access to lab media.
  return doctorId ? <InventoryMediaProvider module={type}>{body}</InventoryMediaProvider> : body;
}

function MoveDialog({ draft, busy, onChange, onClose, onSave }: { draft: MoveDraft; busy: boolean; onChange: (next: MoveDraft) => void; onClose: () => void; onSave: () => void }) {
  const amount = draft.amount.trim() === "" ? null : Number(draft.amount);
  const preview = amount === null || !Number.isInteger(amount) || amount < 0
    ? null
    : draft.action === "IN" ? draft.item.quantity + amount : draft.action === "OUT" ? draft.item.quantity - amount : amount;
  return (
    <Modal open onClose={onClose} title={`תנועת מלאי — ${draft.item.name}`} className="max-w-md">
      <div className="space-y-3 text-sm">
        <p className="text-slate-600">כמות נוכחית אצל הרופא: <strong>{draft.item.quantity}</strong></p>
        <div className="grid grid-cols-3 gap-2">
          {([["IN", "כניסה"], ["OUT", "יציאה"], ["SET", "קביעת כמות"]] as const).map(([value, label]) => (
            <button key={value} type="button" onClick={() => onChange({ ...draft, action: value })} className={`rounded-lg border px-2 py-2 font-medium ${draft.action === value ? "border-opal-gold bg-opal-gold text-white" : "border-slate-200 bg-white text-slate-700"}`}>{label}</button>
          ))}
        </div>
        <Input inputMode="numeric" value={draft.amount} onChange={(event) => onChange({ ...draft, amount: event.target.value })} placeholder={draft.action === "SET" ? "כמות חדשה" : "כמות"} aria-label="כמות" />
        <Input value={draft.reason} onChange={(event) => onChange({ ...draft, reason: event.target.value })} placeholder="סיבה / הערה" aria-label="סיבה" />
        <Input inputMode="numeric" value={draft.min} onChange={(event) => onChange({ ...draft, min: event.target.value })} placeholder="כמות מינימום (לא חובה)" aria-label="כמות מינימום" />
        {preview !== null && <p className={preview < 0 ? "text-red-600" : "text-slate-600"}>אחרי השמירה: <strong>{preview}</strong></p>}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={onClose}>ביטול</Button>
          <Button disabled={busy || (preview !== null && preview < 0)} onClick={onSave}>שמירה</Button>
        </div>
      </div>
    </Modal>
  );
}

function AssignDialog({ type, doctorId, doctorName, onClose, onSaved }: { type: InventoryModuleType; doctorId?: string; doctorName: string; onClose: () => void; onSaved: (data: Payload) => void }) {
  const [options, setOptions] = useState<Assignable[]>([]);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Assignable | null>(null);
  const [quantity, setQuantity] = useState("");
  const [min, setMin] = useState("");
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void requestDoctorStock({ query: { type, doctorId, assignable: "1" } })
      .then((data) => { if (!cancelled) setOptions((data.items as Assignable[] | undefined) ?? []); })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : "שגיאה בטעינה"); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [doctorId, type]);

  const term = query.trim().toLocaleLowerCase("he");
  const visible = options.filter((item) => !term || `${item.name} ${item.modelName} ${item.kindName} ${item.colorName} ${item.sizeName} ${item.barcode}`.toLocaleLowerCase("he").includes(term)).slice(0, 80);

  async function save() {
    if (!picked) return;
    setBusy(true);
    setError(null);
    try {
      onSaved(await requestDoctorStock({
        body: { action: "assign", doctorId, type, itemId: picked.id, quantity: quantity.trim() === "" ? 0 : Number(quantity), minQuantity: min.trim() === "" ? null : Number(min), reason },
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "השמירה נכשלה");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={`הוספת פריט למלאי של ${doctorName}`} className="max-w-lg">
      <div className="space-y-3 text-sm">
        <p className="text-slate-600">הפריט נלקח מהקטלוג המשותף. הכמות נרשמת לרופא בלבד ואינה יורדת ממלאי המעבדה.</p>
        <ErrorNote message={error} />
        {!picked ? (
          <>
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="חיפוש בקטלוג" aria-label="חיפוש בקטלוג" />
            {loading ? <Spinner /> : visible.length === 0 ? <p className="text-slate-500">אין פריטים זמינים להוספה</p> : (
              <ul className="max-h-80 space-y-1 overflow-y-auto">
                {visible.map((item) => (
                  <li key={item.id}>
                    <button type="button" onClick={() => setPicked(item)} className="block w-full rounded-lg border border-slate-200 px-3 py-2 text-right hover:border-opal-gold hover:bg-amber-50/40">
                      <span className="font-medium">{item.name}</span>
                      <span className="block text-xs text-slate-500">{[item.modelName, item.kindName, item.colorName, item.sizeName].filter(Boolean).join(" · ")}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <>
            <div className="rounded-lg border border-opal-gold bg-amber-50/40 px-3 py-2">
              <p className="font-medium">{picked.name}</p>
              <p className="text-xs text-slate-500">{[picked.modelName, picked.kindName, picked.colorName, picked.sizeName].filter(Boolean).join(" · ")}</p>
              <button type="button" className="mt-1 text-xs text-slate-600 hover:underline" onClick={() => setPicked(null)}>בחירת פריט אחר</button>
            </div>
            <Input inputMode="numeric" value={quantity} onChange={(event) => setQuantity(event.target.value)} placeholder="כמות פתיחה אצל הרופא" aria-label="כמות פתיחה" />
            <Input inputMode="numeric" value={min} onChange={(event) => setMin(event.target.value)} placeholder="כמות מינימום (לא חובה)" aria-label="כמות מינימום" />
            <Input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="הערה (לא חובה)" aria-label="הערה" />
          </>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={onClose}>ביטול</Button>
          <Button disabled={busy || !picked} onClick={() => void save()}>הוספה</Button>
        </div>
      </div>
    </Modal>
  );
}
