"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { inventoryFetch } from "@/lib/inventory/inventory-scope";
import { useInventoryRefresh, useInventoryScope } from "@/components/inventory/InventoryScope";
import { InventoryFillTableButton } from "@/components/inventory/InventoryFillTable";
import type { InventoryModuleType } from "@/components/inventory/InventoryStockTools";

type Item = {
  id: string;
  name: string;
  modelName: string;
  kindName: string;
  colorName: string;
  sizeName: string;
  barcode: string;
  quantity: number | null;
  minQuantity: number | null;
};

type Movement = { id: string; action: string; before: number; after: number; userName: string; reason: string; createdAt: string };

const TITLES: Record<InventoryModuleType, string> = {
  ZIRCONIA: "זירקונים",
  TITANIUM: "טיטניום",
  BMMA: "BMMA",
  DRILLS: "מקדחים",
  IMPLANTS: "שתלים",
  CLINIC_MATERIALS: "חומרים למרפאה",
  OTHER_MATERIALS: "חומרים שונים",
  DOCTOR_PARTS: "חלקים רופאים",
};

function qty(value: number | null | undefined) {
  return value === null || value === undefined ? "—" : String(value);
}

function productTitle(item: Item) {
  const parts = [item.modelName, item.kindName, item.colorName, item.sizeName || item.name]
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.filter((part, index) => parts.indexOf(part) === index).join(" · ") || item.name;
}

export function InventoryWorkspace({ type }: { type: InventoryModuleType }) {
  const scope = useInventoryScope();
  const [ownerName, setOwnerName] = useState(scope.kind === "lab" ? "מעבדה" : "");
  const [canManage, setCanManage] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | "low" | "empty">("all");
  const [dialog, setDialog] = useState<"add" | "move" | "history" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(async () => {
    const [counts, manage] = await Promise.all([
      inventoryFetch(`/api/inventory/counts?type=${type}`, { credentials: "include" }).then((res) => res.json()),
      inventoryFetch(`/api/inventory/catalog-add?module=${type}`, { credentials: "include" }).then((res) => res.json()),
    ]);
    if (counts.success) setItems(counts.data.items ?? []);
    if (manage.success) setCanManage(Boolean(manage.data.canManage));
    setLoaded(true);
  }, [type]);

  useInventoryRefresh(() => { void reload().catch((err: unknown) => setError(err instanceof Error ? err.message : "טעינת המלאי נכשלה")); });

  useEffect(() => {
    setLoaded(false);
    void reload().catch((err: unknown) => setError(err instanceof Error ? err.message : "טעינת המלאי נכשלה"));
    if (scope.kind === "lab") setOwnerName("מעבדה");
    else {
      const doctorId = scope.kind === "doctor" ? `&doctorId=${encodeURIComponent(scope.doctorId)}` : "";
      void fetch(`/api/inventory/doctor-stock?doctor=1${doctorId}`, { credentials: "include" })
        .then((res) => res.json())
        .then((json: { data?: { doctor?: { name: string } } }) => setOwnerName(json.data?.doctor?.name ? `ד"ר ${json.data.doctor.name}` : "רופא"))
        .catch(() => undefined);
    }
  }, [type, scope.kind, scope.kind === "doctor" ? scope.doctorId : ""]);

  const total = items.reduce((sum, item) => sum + (item.quantity ?? 0), 0);
  const visible = useMemo(() => {
    const term = query.trim().toLocaleLowerCase("he");
    return items.filter((item) => {
      const hay = `${productTitle(item)} ${item.name} ${item.modelName} ${item.kindName} ${item.colorName} ${item.sizeName} ${item.barcode}`.toLocaleLowerCase("he");
      if (term && !hay.includes(term)) return false;
      if (status === "empty") return (item.quantity ?? 0) === 0;
      if (status === "low") return item.quantity !== null && item.minQuantity !== null && item.quantity <= item.minQuantity;
      return true;
    });
  }, [items, query, status]);

  return (
    <section className="mb-4 space-y-3 rounded-2xl border border-slate-200 bg-white p-4" dir="rtl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm text-slate-500">בעל המלאי: {ownerName || "…"}</p>
          <h2 className="text-xl font-bold text-slate-900">{TITLES[type]}</h2>
          <p className="text-sm text-slate-600">{loaded ? `${items.length} מוצרים · כמות כוללת ${total}` : "טוען נתונים..."}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canManage && <Button onClick={() => setDialog("add")}>הוסף מוצר</Button>}
          {canManage && <InventoryFillTableButton type={type} />}
          {canManage && <Button variant="outline" onClick={() => setDialog("move")}>כניסה / יציאה</Button>}
          <Button variant="outline" onClick={() => setDialog("history")}>היסטוריית מלאי</Button>
        </div>
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <input className="h-10 min-w-48 flex-1 rounded-lg border border-slate-200 px-3 text-sm" placeholder="חיפוש לפי שם, קוד או מאפיין" value={query} onChange={(event) => setQuery(event.target.value)} />
        <select className="h-10 rounded-lg border border-slate-200 px-2 text-sm" value={status} onChange={(event) => setStatus(event.target.value as typeof status)}>
          <option value="all">כל המוצרים</option>
          <option value="low">כמות נמוכה</option>
          <option value="empty">אזל או אפס</option>
        </select>
      </div>
      <div className="max-h-72 overflow-auto rounded-xl border border-slate-100">
        <table className="min-w-full text-sm">
          <thead className="sticky top-0 bg-slate-50 text-right">
            <tr>
              <th className="px-2 py-2">שם</th>
              <th className="px-2 py-2">קוד</th>
              <th className="px-2 py-2">מאפיינים</th>
              <th className="px-2 py-2">כמות</th>
              <th className="px-2 py-2">מינימום</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((item) => (
              <tr key={item.id} className="border-t border-slate-100">
                <td className="px-2 py-2 font-medium">{productTitle(item)}</td>
                <td className="px-2 py-2">{item.barcode || "—"}</td>
                <td className="px-2 py-2 text-slate-600">{[item.modelName, item.kindName, item.colorName, item.sizeName].filter(Boolean).join(" · ") || "—"}</td>
                <td className="px-2 py-2">{qty(item.quantity)}</td>
                <td className="px-2 py-2">{qty(item.minQuantity)}</td>
              </tr>
            ))}
            {loaded && visible.length === 0 && <tr><td className="px-2 py-4 text-slate-500" colSpan={5}>אין מוצרים להצגה</td></tr>}
            {!loaded && <tr><td className="px-2 py-4 text-slate-500" colSpan={5}>טוען נתונים...</td></tr>}
          </tbody>
        </table>
      </div>
      {dialog === "add" && <AddDialog type={type} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); void reload(); }} />}
      {dialog === "move" && <MoveDialog type={type} items={items} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); void reload(); }} />}
      {dialog === "history" && <HistoryDialog type={type} onClose={() => setDialog(null)} />}
    </section>
  );
}

function AddDialog({ type, onClose, onSaved }: { type: InventoryModuleType; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: string, value: string) => setForm((prev) => ({ ...prev, [key]: value }));
  const fields = fieldsFor(type);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const quantity = form.quantity?.trim() ? Number(form.quantity) : null;
      const minQuantity = form.minQuantity?.trim() ? Number(form.minQuantity) : null;
      const response = await inventoryFetch("/api/inventory/catalog-add", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ module: type, ...form, quantity, minQuantity }),
      });
      const json = await response.json() as { success?: boolean; error?: { message?: string } };
      if (!response.ok || !json.success) throw new Error(json.error?.message || "הוספת המוצר נכשלה");
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "הוספת המוצר נכשלה");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="הוסף מוצר" className="max-w-lg">
      <div className="space-y-3" dir="rtl">
        <p className="text-sm text-slate-600">המוצר נוסף לקטלוג המשותף. כמות, אם הוזנה, מתעדכנת רק במלאי הפתוח עכשיו.</p>
        {fields.map((field) => (
          <label key={field.key} className="block text-sm">{field.label}
            <input className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3" value={form[field.key] ?? ""} onChange={(event) => set(field.key, event.target.value)} />
          </label>
        ))}
        <label className="block text-sm">כמות למלאי הזה (אופציונלי)
          <input className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3" inputMode="numeric" value={form.quantity ?? ""} onChange={(event) => set("quantity", event.target.value)} />
        </label>
        <label className="block text-sm">מינימום (אופציונלי)
          <input className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3" inputMode="numeric" value={form.minQuantity ?? ""} onChange={(event) => set("minQuantity", event.target.value)} />
        </label>
        {error && <p className="text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>ביטול</Button>
          <Button disabled={busy} onClick={() => void save()}>שמור מוצר</Button>
        </div>
      </div>
    </Modal>
  );
}

function fieldsFor(type: InventoryModuleType) {
  if (type === "IMPLANTS") return [{ key: "company", label: "חברה" }, { key: "model", label: "דגם" }, { key: "type", label: "סוג" }, { key: "diameter", label: "קוטר" }, { key: "length", label: "אורך" }];
  if (type === "ZIRCONIA") return [{ key: "model", label: "דגם" }, { key: "variant", label: "תת-דגם (אם יש)" }, { key: "color", label: "צבע" }, { key: "height", label: "גובה" }];
  if (type === "TITANIUM") return [{ key: "kind", label: "סוג" }, { key: "grade", label: "דרגה" }, { key: "size", label: "מידה" }];
  if (type === "BMMA") return [{ key: "model", label: "דגם" }, { key: "color", label: "צבע" }, { key: "height", label: "גובה" }];
  if (type === "DOCTOR_PARTS") return [{ key: "name", label: "שם" }, { key: "code", label: "קוד" }];
  if (type === "DRILLS") return [{ key: "machine", label: "דגם" }, { key: "material", label: "חומר" }, { key: "bit", label: "מספר מקדח" }];
  return [{ key: "name", label: "שם מוצר" }, { key: "unit", label: "יחידה" }];
}

function MoveDialog({ type, items, onClose, onSaved }: { type: InventoryModuleType; items: Item[]; onClose: () => void; onSaved: () => void }) {
  const [itemId, setItemId] = useState(items[0]?.id ?? "");
  const [direction, setDirection] = useState<"in" | "out">("in");
  const [amount, setAmount] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const value = Number(amount);
      if (!Number.isInteger(value) || value <= 0) throw new Error("יש להזין כמות גדולה מאפס");
      const response = await inventoryFetch("/api/inventory/counts", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "adjust", type, itemId, delta: direction === "in" ? value : -value }),
      });
      const json = await response.json() as { success?: boolean; error?: { message?: string } };
      if (!response.ok || !json.success) throw new Error(json.error?.message || "עדכון הכמות נכשל");
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "עדכון הכמות נכשל");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="כניסה / יציאה" className="max-w-lg">
      <div className="space-y-3" dir="rtl">
        <p className="text-sm text-slate-600">הפעולה משנה רק את המלאי הפתוח עכשיו.</p>
        <select className="h-10 w-full rounded-lg border border-slate-200 px-2" value={itemId} onChange={(event) => setItemId(event.target.value)}>
          {items.map((item) => <option key={item.id} value={item.id}>{productTitle(item)}</option>)}
        </select>
        <div className="flex gap-2">
          <Button variant={direction === "in" ? "default" : "outline"} onClick={() => setDirection("in")}>כניסה</Button>
          <Button variant={direction === "out" ? "default" : "outline"} onClick={() => setDirection("out")}>יציאה</Button>
        </div>
        <input className="h-10 w-full rounded-lg border border-slate-200 px-3" inputMode="numeric" value={amount} onChange={(event) => setAmount(event.target.value)} />
        {error && <p className="text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>ביטול</Button>
          <Button disabled={busy || !itemId} onClick={() => void save()}>עדכן כמות</Button>
        </div>
      </div>
    </Modal>
  );
}

function HistoryDialog({ type, onClose }: { type: InventoryModuleType; onClose: () => void }) {
  const [rows, setRows] = useState<Movement[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void inventoryFetch(`/api/inventory/catalog-add?module=${type}&history=1`, { credentials: "include" })
      .then((res) => res.json())
      .then((json: { success?: boolean; data?: { movements: Movement[] }; error?: { message?: string } }) => {
        if (!json.success || !json.data) throw new Error(json.error?.message || "טעינת ההיסטוריה נכשלה");
        setRows(json.data.movements);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "טעינת ההיסטוריה נכשלה"));
  }, [type]);
  return (
    <Modal open onClose={onClose} title="היסטוריית מלאי" className="max-w-2xl">
      <div className="space-y-2" dir="rtl">
        {error && <p className="text-sm text-red-700">{error}</p>}
        {rows.length === 0 && !error && <p className="text-sm text-slate-500">אין תנועות להצגה</p>}
        {rows.map((row) => (
          <p key={row.id} className="rounded-lg border border-slate-100 px-3 py-2 text-sm">
            {new Date(row.createdAt).toLocaleString("he-IL")} · {row.userName} · {row.before} → {row.after}{row.reason ? ` · ${row.reason}` : ""}
          </p>
        ))}
      </div>
    </Modal>
  );
}
