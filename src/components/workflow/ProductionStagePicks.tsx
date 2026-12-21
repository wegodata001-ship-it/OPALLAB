"use client";

import { useState } from "react";
import { Loader2, Settings2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { CatalogManageModal } from "@/components/orders/catalog-manage-modal";
import { useApp } from "@/providers/AppProvider";
import { canManageOrderCatalog } from "@/lib/permissions";
import { activeCatalogOptions, CATALOG_CATEGORY_LABELS } from "@/lib/orders/order-catalog";
import { isImageOnlyOption } from "@/lib/orders/catalog-display";
import { STAGE_PICK_FIELDS, type ProductionPickField, type ProductionPickStage } from "@/lib/workflow/production-picks";
import type { OrderCatalogOption, OrderProductionSelection } from "@/lib/types";
import { cn } from "@/lib/utils";

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.success) throw new Error(body?.error?.message || "הפעולה נכשלה");
  return body.data as T;
}

function OptionFace({ option, compact }: { option: Pick<OrderCatalogOption, "label" | "imageUrl" | "imagePath" | "group">; compact?: boolean }) {
  const imageOnly = isImageOnlyOption(option);
  return (
    <span className="flex flex-col items-center gap-1">
      {option.imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={option.imageUrl}
          alt={option.label}
          className={cn("rounded-lg bg-white object-contain", compact ? "h-8 w-8" : "h-16 w-16")}
        />
      )}
      {!imageOnly && <span className={cn("font-medium", compact ? "text-[10px]" : "text-xs")}>{option.label}</span>}
    </span>
  );
}

function PickField({
  orderId,
  field,
  selection,
  canRecord,
  onChanged,
}: {
  orderId: string;
  field: ProductionPickField;
  selection: OrderProductionSelection | undefined;
  canRecord: boolean;
  onChanged: () => Promise<void>;
}) {
  const { currentUser, orderCatalog } = useApp();
  const canManage = currentUser ? canManageOrderCatalog(currentUser) : false;
  const [open, setOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [manual, setManual] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = activeCatalogOptions(orderCatalog, field.kind);
  const selectedOption = selection?.optionId ? orderCatalog.find((o) => o.id === selection.optionId) : undefined;

  if (!canRecord && !selection) return null;

  async function save(payload: { optionId?: string; label?: string }) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await readJson(
        await fetch("/api/workflow/selections", {
          method: "PUT",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId, kind: field.kind, ...payload }),
        }),
      );
      setManual("");
      setOpen(false);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "השמירה נכשלה");
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    if (busy || !window.confirm("לנקות את הבחירה?")) return;
    setBusy(true);
    setError(null);
    try {
      await readJson(
        await fetch(`/api/workflow/selections?orderId=${encodeURIComponent(orderId)}&kind=${field.kind}`, {
          method: "DELETE",
          credentials: "include",
        }),
      );
      setOpen(false);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "הפעולה נכשלה");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="text-right">
      {selection ? (
        <div className="flex items-center justify-center gap-1 text-[10px] leading-4 text-slate-700">
          <span className="text-slate-400">{field.shortLabel}:</span>
          {selection.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={selection.imageUrl} alt="" className="h-5 w-5 rounded bg-white object-contain" />
          )}
          <span className="font-medium">{selection.label}</span>
        </div>
      ) : null}
      {canRecord && (
        <button
          type="button"
          className="mt-0.5 text-[10px] font-medium text-slate-800 underline"
          onClick={() => {
            setError(null);
            setOpen(true);
          }}
        >
          {field.prompt}
        </button>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={field.prompt} className="max-w-md">
        <div className="space-y-3 text-sm">
          {canManage && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setManageOpen(true)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-500 hover:border-opal-gold/40 hover:text-opal-gold"
                title={`ניהול ${CATALOG_CATEGORY_LABELS[field.kind]}`}
              >
                <Settings2 className="h-3 w-3" />
                ניהול
              </button>
            </div>
          )}
          {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700">{error}</p>}
          <div className="grid grid-cols-3 gap-2">
            {options.map((option) => {
              const on = selection?.optionId === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void save({ optionId: option.id })}
                  className={cn(
                    "rounded-xl border p-2 transition-colors disabled:opacity-50",
                    on ? "border-opal-gold bg-opal-gold/10" : "border-slate-200 hover:border-slate-300",
                  )}
                  title={option.description || option.label}
                >
                  <OptionFace option={option} />
                </button>
              );
            })}
            {options.length === 0 && (
              <p className="col-span-3 text-center text-xs text-slate-400">
                אין עדיין אפשרויות ברשימה{canManage ? " — הוסיפו דרך «ניהול»" : ""}. ניתן להזין ידנית.
              </p>
            )}
          </div>
          <div className="flex items-end gap-2 border-t pt-3">
            <input
              aria-label="הזנה ידנית"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              placeholder="הזנה ידנית"
              maxLength={80}
              className="h-9 flex-1 rounded-lg border px-2"
              onKeyDown={(e) => {
                if (e.key === "Enter" && manual.trim()) {
                  e.preventDefault();
                  void save({ label: manual.trim() });
                }
              }}
            />
            <Button type="button" disabled={busy || !manual.trim()} onClick={() => void save({ label: manual.trim() })}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              שמירה
            </Button>
          </div>
          {selection && (
            <div className="flex items-center justify-between border-t pt-2 text-xs text-slate-500">
              <span>
                נבחר: {selectedOption ? <OptionFace option={selectedOption} compact /> : selection.label}
                {!selection.optionId && " (הזנה ידנית)"}
              </span>
              <button type="button" className="inline-flex items-center gap-0.5 text-red-600 underline" onClick={() => void clear()}>
                <X className="h-3 w-3" />
                ניקוי
              </button>
            </div>
          )}
        </div>
      </Modal>
      {canManage && (
        <CatalogManageModal
          open={manageOpen}
          category={field.kind}
          options={orderCatalog}
          withImages
          onClose={() => setManageOpen(false)}
          onChanged={onChanged}
        />
      )}
    </div>
  );
}

export function ProductionStagePicks({
  orderId,
  stage,
  selections,
  canRecord,
  onChanged,
}: {
  orderId: string;
  stage: ProductionPickStage;
  selections: OrderProductionSelection[];
  canRecord: boolean;
  onChanged: () => Promise<void>;
}) {
  const fields = STAGE_PICK_FIELDS[stage];
  const visible = fields.filter((f) => canRecord || selections.some((s) => s.kind === f.kind));
  if (visible.length === 0) return null;
  return (
    <div className="mt-2 space-y-1 border-t border-slate-200 pt-2">
      {visible.map((field) => (
        <PickField
          key={field.kind}
          orderId={orderId}
          field={field}
          selection={selections.find((s) => s.kind === field.kind)}
          canRecord={canRecord}
          onChanged={onChanged}
        />
      ))}
    </div>
  );
}
