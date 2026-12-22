"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { inventoryFetch, notifyInventoryChanged } from "@/lib/inventory/inventory-scope";
import { useInventoryScope } from "@/components/inventory/InventoryScope";
import { tablesForModule } from "@/lib/inventory/fill-table-templates";
import { nextFillCell, parseFillPaste } from "@/lib/inventory/fill-table-input";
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

function skeletonGrid(type: InventoryModuleType): FillGrid | null {
  const table = tablesForModule(type)[0];
  if (!table) return null;
  const columns = table.kind === "list" ? ["כמות"] : table.columns;
  return {
    tableId: table.id,
    title: table.title,
    kind: table.kind,
    corner: table.corner,
    columns,
    rows: table.rows,
    targetId: null,
    targets: table.pick ? [{ id: "", label: "" }] : [],
    cells: [],
  };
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

const FillInput = memo(function FillInput({
  cellKey,
  label,
  value,
  current,
  disabled,
  rowIndex,
  colIndex,
  loading,
  onValue,
  onMove,
  onPasteGrid,
}: {
  cellKey: string;
  label: string;
  value: string;
  current: number | null;
  disabled: boolean;
  rowIndex: number;
  colIndex: number;
  loading: boolean;
  onValue: (key: string, value: string) => void;
  onMove: (row: number, column: number, key: string) => void;
  onPasteGrid: (row: number, column: number, text: string) => void;
}) {
  return (
    <td className="border border-slate-200 p-1 align-top">
      <input
        inputMode="numeric"
        disabled={disabled}
        aria-label={label}
        data-fill={`${rowIndex}:${colIndex}`}
        className="h-10 w-16 rounded-md border border-slate-300 px-1 text-center text-base sm:w-20"
        value={value}
        onChange={(event) => onValue(cellKey, event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Tab") return;
          if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter"].includes(event.key)) {
            event.preventDefault();
            onMove(rowIndex, colIndex, event.key);
          }
        }}
        onPaste={(event) => {
          const text = event.clipboardData.getData("text");
          if (!text.includes("\t") && !text.includes("\n")) return;
          event.preventDefault();
          onPasteGrid(rowIndex, colIndex, text);
        }}
      />
      <div className="mt-0.5 text-center text-[10px] text-slate-500">{loading ? "טוען" : `כעת ${qty(current)}`}</div>
    </td>
  );
});

function FillDialog({ type, onClose }: { type: InventoryModuleType; onClose: () => void }) {
  const [tables, setTables] = useState<Array<{ id: string; title: string }>>([]);
  const [tableId, setTableId] = useState("");
  const [targetId, setTargetId] = useState<string | null>(null);
  const [grid, setGrid] = useState<FillGrid | null>(() => skeletonGrid(type));
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [changes, setChanges] = useState<FillChange[] | null>(null);
  const [canSave, setCanSave] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const saving = useRef(false);

  async function load(nextTable = tableId, nextTarget = targetId) {
    setLoading(true);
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
      setLoading(false);
    }
  }

  useEffect(() => { void load(""); }, [type]);

  const cells = useMemo(() => new Map((grid?.cells ?? []).map((cell) => [`${cell.row}\u0000${cell.column}`, cell])), [grid]);
  const filledTotal = useMemo(() => {
    let total = 0;
    for (const raw of Object.values(drafts)) {
      if (/^\d+$/.test(raw.trim())) total += Number(raw.trim());
    }
    return total;
  }, [drafts]);

  const onValue = useCallback((key: string, value: string) => {
    setDrafts((prev) => ({ ...prev, [key]: value }));
    setChanges(null);
    setSaved(null);
  }, []);

  const focusCell = useCallback((row: number, column: number) => {
    const input = document.querySelector<HTMLInputElement>(`input[data-fill="${row}:${column}"]`);
    input?.focus();
    input?.select();
  }, []);

  const onMove = useCallback((row: number, column: number, key: string) => {
    if (!grid) return;
    const next = nextFillCell(row, column, grid.rows.length, grid.columns.length, key);
    if (next) focusCell(next.row, next.column);
  }, [focusCell, grid]);

  const onPasteGrid = useCallback((row: number, column: number, text: string) => {
    if (!grid) return;
    const block = parseFillPaste(text);
    setDrafts((prev) => {
      const next = { ...prev };
      block.forEach((line, rowOffset) => {
        line.forEach((value, columnOffset) => {
          const targetRow = grid.rows[row + rowOffset];
          const targetColumn = grid.columns[column + columnOffset];
          if (!targetRow || !targetColumn) return;
          const cell = cells.get(`${targetRow}\u0000${targetColumn}`);
          if (cell) next[cell.key] = value;
        });
      });
      return next;
    });
    setChanges(null);
    setSaved(null);
  }, [cells, grid]);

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
    if (!changes || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      const response = await inventoryFetch("/api/inventory/fill-table", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "save", module: type, tableId, targetId, entries: entries() }),
      });
      const json = await response.json() as { success?: boolean; data?: { changed: number; grid?: FillGrid }; error?: { message?: string } };
      if (!response.ok || !json.success || !json.data) throw new Error(json.error?.message || "השמירה נכשלה");
      if (json.data.grid) {
        setGrid(json.data.grid);
        setTargetId(json.data.grid.targetId);
      }
      setDrafts({});
      setChanges(null);
      setSaved(`נשמרו ${json.data.changed} עדכונים. הכמויות עודכנו במלאי.`);
      notifyInventoryChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "השמירה נכשלה");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const showTable = Boolean(grid && grid.rows.length > 0 && grid.columns.length > 0 && (!grid.targets.length || grid.targetId || loading));
  const inputsLocked = !canSave || busy || loading || Boolean(grid?.targets.length && !grid.targetId);

  return (
    <Modal
      open
      onClose={onClose}
      title="מילוי מלאי בטבלה"
      className="max-w-6xl"
      footer={(
        <div className="flex flex-wrap justify-end gap-2" dir="rtl">
          <Button variant="outline" onClick={onClose}>ביטול</Button>
          <Button variant="outline" disabled={!canSave || busy || loading || !grid?.targetId && Boolean(grid?.targets.length)} onClick={() => void preview()}>בדיקת שינויים</Button>
          <Button disabled={!canSave || busy || loading || !changes || changes.length === 0} onClick={() => void save()}>שמור מלאי</Button>
        </div>
      )}
    >
      <div className="space-y-3" dir="rtl">
        <p className="text-sm text-slate-600">המספר בתא הוא יתרת המלאי הסופית. תא ריק לא משנה כמות. 0 מעדכן את הכמות לאפס. אפשר לעבור בין תאים עם Tab והחצים, ולהדביק טווח מ-Excel.</p>
        {tables.length > 1 && (
          <label className="block text-sm">
            סוג טבלה
            <select className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-2" value={tableId} onChange={(event) => { setTableId(event.target.value); void load(event.target.value, null); }}>
              {tables.map((table) => <option key={table.id} value={table.id}>{table.title}</option>)}
            </select>
          </label>
        )}
        {grid && grid.targets.length > 0 && grid.targets[0]?.id && (
          <label className="block text-sm">
            דגם
            <select className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-2" value={targetId ?? ""} onChange={(event) => { const next = event.target.value || null; setTargetId(next); void load(tableId, next); }}>
              <option value="">בחרו דגם</option>
              {grid.targets.map((target) => <option key={target.id} value={target.id}>{target.label}</option>)}
            </select>
          </label>
        )}
        {loading && <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">טוען כמויות...</p>}
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        {saved && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{saved}</p>}
        {!canSave && grid && !loading && <p className="text-sm text-slate-600">צפייה בלבד. שמירת מלאי זמינה למנהל.</p>}
        {grid && grid.targets.length > 0 && !grid.targetId && !loading && <p className="text-sm text-slate-600">בחרו דגם כדי להציג את טבלת הכמויות.</p>}
        {showTable && grid && (
          <div className="max-h-[55vh] overflow-auto rounded-xl border border-slate-200">
            <table className="min-w-full border-collapse text-sm">
              <thead className="sticky top-0 z-20 bg-slate-50">
                <tr>
                  <th className="sticky right-0 z-30 border border-slate-200 bg-slate-100 px-2 py-2 text-right">{grid.corner}</th>
                  {grid.columns.map((column) => <th key={column} className="border border-slate-200 bg-slate-50 px-2 py-2 text-center whitespace-nowrap">{column}</th>)}
                </tr>
              </thead>
              <tbody>
                {grid.rows.map((row, rowIndex) => (
                  <tr key={row}>
                    <th className="sticky right-0 z-10 border border-slate-200 bg-white px-2 py-1 text-right font-medium whitespace-nowrap">{row}</th>
                    {grid.columns.map((column, colIndex) => {
                      const cell = cells.get(`${row}\u0000${column}`);
                      return (
                        <FillInput
                          key={column}
                          cellKey={cell?.key ?? `${row}\u0000${column}`}
                          label={`${row} ${column}`}
                          value={cell ? (drafts[cell.key] ?? "") : ""}
                          current={cell?.current ?? null}
                          disabled={inputsLocked || !cell}
                          rowIndex={rowIndex}
                          colIndex={colIndex}
                          loading={loading || !cell}
                          onValue={onValue}
                          onMove={onMove}
                          onPasteGrid={onPasteGrid}
                        />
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
      </div>
    </Modal>
  );
}
