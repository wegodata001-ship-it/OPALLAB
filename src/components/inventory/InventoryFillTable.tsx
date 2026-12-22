"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { inventoryFetch } from "@/lib/inventory/inventory-scope";
import { useInventoryScope } from "@/components/inventory/InventoryScope";
import type { InventoryModuleType } from "@/components/inventory/InventoryStockTools";

type FillCell = { key: string; row: string; column: string; itemId: string | null; current: number | null };
type FillGrid = {
  tableId: string;
  title: string;
  kind: "grid" | "list";
  corner: string;
  columns: string[];
  rows: string[];
  targetId: string | null;
  targets: Array<{ id: string; label: string }>;
  cells: FillCell[];
};
type FillChange = { key: string; row: string; column: string; before: number | null; after: number; createsProduct: boolean };

function qty(value: number | null) {
  return value === null ? "—" : String(value);
}

export function InventoryFillTableButton({ type }: { type: InventoryModuleType }) {
  const scope = useInventoryScope();
  const [open, setOpen] = useState(false);
  if (scope.kind === "portal") return null;
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>מילוי מלאי בטבלה</Button>
      {open && <FillDialog type={type} onClose={() => setOpen(false)} />}
    </>
  );
}

function FillDialog({ type, onClose }: { type: InventoryModuleType; onClose: () => void }) {
  const [tables, setTables] = useState<Array<{ id: string; title: string }>>([]);
  const [tableId, setTableId] = useState("");
  const [targetId, setTargetId] = useState<string | null>(null);
  const [grid, setGrid] = useState<FillGrid | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [changes, setChanges] = useState<FillChange[] | null>(null);
  const [canSave, setCanSave] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  async function load(nextTable = tableId, nextTarget = targetId) {
    setBusy(true);
    setError(null);
    setChanges(null);
    setSaved(null);
    try {
      const query = new URLSearchParams({ module: type });
      if (nextTable) query.set("table", nextTable);
      if (nextTarget) query.set("target", nextTarget);
      const response = await inventoryFetch(`/api/inventory/fill-table?${query}`, { credentials: "include" });
      const json = await response.json() as { success?: boolean; data?: { canSave: boolean; tables: Array<{ id: string; title: string }>; grid: FillGrid }; error?: { message?: string } };
      if (!response.ok || !json.success || !json.data) throw new Error(json.error?.message || "טעינת הטבלה נכשלה");
      setTables(json.data.tables);
      setCanSave(json.data.canSave);
      setGrid(json.data.grid);
      setTableId(json.data.grid.tableId);
      setTargetId(json.data.grid.targetId);
      setDrafts({});
    } catch (err) {
      setError(err instanceof Error ? err.message : "טעינת הטבלה נכשלה");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { void load(""); }, [type]);

  const cells = useMemo(() => new Map((grid?.cells ?? []).map((cell) => [cell.key, cell])), [grid]);
  const filledTotal = useMemo(() => {
    let total = 0;
    for (const raw of Object.values(drafts)) {
      if (/^\d+$/.test(raw.trim())) total += Number(raw.trim());
    }
    return total;
  }, [drafts]);

  function entries() {
    if (!grid) return [];
    return grid.cells.map((cell) => ({ key: cell.key, raw: drafts[cell.key] ?? "", itemId: cell.itemId, expected: cell.current }));
  }

  async function preview() {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      const response = await inventoryFetch("/api/inventory/fill-table", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "preview", module: type, tableId, targetId, entries: entries() }),
      });
      const json = await response.json() as { success?: boolean; data?: { changes: FillChange[] }; error?: { message?: string } };
      if (!response.ok || !json.success || !json.data) throw new Error(json.error?.message || "בדיקת השינויים נכשלה");
      setChanges(json.data.changes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "בדיקת השינויים נכשלה");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!changes) return;
    setBusy(true);
    setError(null);
    try {
      const response = await inventoryFetch("/api/inventory/fill-table", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "save", module: type, tableId, targetId, entries: entries() }),
      });
      const json = await response.json() as { success?: boolean; data?: { changed: number }; error?: { message?: string } };
      if (!response.ok || !json.success || !json.data) throw new Error(json.error?.message || "השמירה נכשלה");
      const changed = json.data.changed;
      setChanges(null);
      await load(tableId, targetId);
      setSaved(`נשמרו ${changed} עדכונים. הכמויות עודכנו במלאי.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "השמירה נכשלה");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="מילוי מלאי בטבלה" className="max-w-6xl">
      <div className="space-y-3" dir="rtl">
        <p className="text-sm text-slate-600">המספר בתא הוא יתרת המלאי הסופית. תא ריק לא משנה כמות. 0 מעדכן את הכמות לאפס.</p>
        {tables.length > 1 && (
          <label className="block text-sm">
            סוג טבלה
            <select className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-2" value={tableId} onChange={(event) => { setTableId(event.target.value); void load(event.target.value, null); }}>
              {tables.map((table) => <option key={table.id} value={table.id}>{table.title}</option>)}
            </select>
          </label>
        )}
        {grid && grid.targets.length > 0 && (
          <label className="block text-sm">
            דגם
            <select className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-2" value={targetId ?? ""} onChange={(event) => { const next = event.target.value || null; setTargetId(next); void load(tableId, next); }}>
              <option value="">בחרו דגם</option>
              {grid.targets.map((target) => <option key={target.id} value={target.id}>{target.label}</option>)}
            </select>
          </label>
        )}
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        {saved && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{saved}</p>}
        {!canSave && grid && <p className="text-sm text-slate-600">צפייה בלבד. שמירת מלאי זמינה למנהל.</p>}
        {grid && grid.targets.length > 0 && !grid.targetId && <p className="text-sm text-slate-600">בחרו דגם כדי להציג את טבלת הכמויות.</p>}
        {grid && (!grid.targets.length || grid.targetId) && grid.rows.length > 0 && grid.columns.length > 0 && (
          <div className="max-h-[55vh] overflow-auto rounded-xl border border-slate-200">
            <table className="min-w-full border-collapse text-sm">
              <thead className="sticky top-0 bg-slate-50">
                <tr>
                  <th className="sticky right-0 z-10 border border-slate-200 bg-slate-100 px-2 py-2 text-right">{grid.corner}</th>
                  {grid.columns.map((column) => <th key={column} className="border border-slate-200 px-2 py-2 text-center whitespace-nowrap">{column}</th>)}
                </tr>
              </thead>
              <tbody>
                {grid.rows.map((row) => (
                  <tr key={row}>
                    <th className="sticky right-0 border border-slate-200 bg-white px-2 py-1 text-right font-medium whitespace-nowrap">{row}</th>
                    {grid.columns.map((column) => {
                      const cell = grid.cells.find((item) => item.row === row && item.column === column) ?? cells.get(`${row}\u0000${column}`);
                      if (!cell) return <td key={column} className="border border-slate-200" />;
                      return (
                        <td key={column} className="border border-slate-200 p-1 align-top">
                          <input
                            inputMode="numeric"
                            disabled={!canSave || busy}
                            aria-label={`${row} ${column}`}
                            className="h-10 w-16 rounded-md border border-slate-300 px-1 text-center text-base sm:w-20"
                            value={drafts[cell.key] ?? ""}
                            onChange={(event) => { setDrafts((prev) => ({ ...prev, [cell.key]: event.target.value })); setChanges(null); }}
                          />
                          <div className="mt-0.5 text-center text-[10px] text-slate-500">כעת {qty(cell.current)}</div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-sm font-medium">סך היחידות שמולאו: {filledTotal}</p>
        {changes && (
          <div className="max-h-48 overflow-auto rounded-xl border border-slate-200">
            {changes.length === 0 ? <p className="p-3 text-sm text-slate-600">אין שינויים. תאים ריקים או זהים ליתרה הנוכחית לא נשמרים.</p> : (
              <table className="min-w-full text-sm">
                <thead><tr className="bg-slate-50"><th className="px-2 py-1 text-right">פריט</th><th className="px-2 py-1">כמות קודמת</th><th className="px-2 py-1">כמות חדשה</th></tr></thead>
                <tbody>
                  {changes.map((change) => (
                    <tr key={change.key} className="border-t border-slate-100">
                      <td className="px-2 py-1">{change.row} · {change.column}{change.createsProduct ? " · ייווצר בקטלוג" : ""}</td>
                      <td className="px-2 py-1 text-center">{qty(change.before)}</td>
                      <td className="px-2 py-1 text-center">{change.after}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={onClose}>ביטול</Button>
          <Button variant="outline" disabled={!canSave || busy || !grid} onClick={() => void preview()}>בדיקת שינויים</Button>
          <Button disabled={!canSave || busy || !changes || changes.length === 0} onClick={() => void save()}>שמור מלאי</Button>
        </div>
      </div>
    </Modal>
  );
}
