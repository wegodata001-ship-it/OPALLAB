"use client";

import { useState } from "react";
import { Check, ImageOff, Loader2, Settings2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { CatalogManageModal } from "@/components/orders/catalog-manage-modal";
import { useApp } from "@/providers/AppProvider";
import { canManageOrderCatalog } from "@/lib/permissions";
import { activeCatalogOptions, CATALOG_CATEGORY_LABELS } from "@/lib/orders/order-catalog";
import { isImageOnlyOption } from "@/lib/orders/catalog-display";
import {
  STAGE_PICK_FIELDS,
  STAGE_PICK_PROMPT,
  type ProductionPickField,
  type ProductionPickStage,
} from "@/lib/workflow/production-picks";
import type { OrderCatalogOption, OrderProductionSelection, ProductionPickCategory } from "@/lib/types";
import { cn } from "@/lib/utils";

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.success) throw new Error(body?.error?.message || "הפעולה נכשלה");
  return body.data as T;
}

/** Pending choice for one pick-list: a catalog option, or a manually typed label. */
type Draft = { optionId: string; label?: undefined } | { optionId?: undefined; label: string };

function draftFromSelection(selection: OrderProductionSelection | undefined): Draft | undefined {
  if (!selection) return undefined;
  return selection.optionId ? { optionId: selection.optionId } : { label: selection.label };
}

function draftChanged(draft: Draft | undefined, selection: OrderProductionSelection | undefined): boolean {
  if (!draft) return false;
  if (draft.optionId) return draft.optionId !== selection?.optionId;
  const label = draft.label?.trim() ?? "";
  return label !== "" && (Boolean(selection?.optionId) || label !== selection?.label);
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

function PickSection({
  field,
  selection,
  draft,
  busy,
  onDraft,
  onClear,
  onManage,
  canManage,
}: {
  field: ProductionPickField;
  selection: OrderProductionSelection | undefined;
  draft: Draft | undefined;
  busy: boolean;
  onDraft: (draft: Draft | undefined) => void;
  onClear: () => void;
  onManage: () => void;
  canManage: boolean;
}) {
  const { orderCatalog } = useApp();
  const options = activeCatalogOptions(orderCatalog, field.kind);
  const manual = draft && !draft.optionId ? draft.label : "";

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-800">{field.prompt}</h3>
        <div className="flex items-center gap-2">
          {selection && (
            <button
              type="button"
              disabled={busy}
              className="inline-flex items-center gap-0.5 text-[11px] text-red-600 underline disabled:opacity-50"
              onClick={onClear}
            >
              <X className="h-3 w-3" />
              ניקוי
            </button>
          )}
          {canManage && (
            <button
              type="button"
              onClick={onManage}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-500 hover:border-opal-gold/40 hover:text-opal-gold"
              title={`ניהול ${CATALOG_CATEGORY_LABELS[field.kind]}`}
            >
              <Settings2 className="h-3 w-3" />
              ניהול
            </button>
          )}
        </div>
      </div>
      <div className={cn("grid gap-2", field.gallery ? "grid-cols-2" : "grid-cols-3")}>
        {options.map((option) => {
          const on = draft?.optionId === option.id;
          if (field.gallery) {
            return (
              <button
                key={option.id}
                type="button"
                disabled={busy}
                aria-pressed={on}
                onClick={() => onDraft(on ? draftFromSelection(selection) : { optionId: option.id })}
                className={cn(
                  "relative flex flex-col items-center gap-1.5 rounded-xl border-2 bg-white p-2 transition-all disabled:opacity-50",
                  on
                    ? "border-opal-gold bg-opal-gold/10 shadow-sm ring-2 ring-opal-gold/40"
                    : "border-slate-200 hover:border-slate-300 hover:shadow-sm",
                )}
                title={option.description || option.label}
              >
                {on && (
                  <span className="absolute left-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-opal-gold text-white">
                    <Check className="h-3 w-3" strokeWidth={3} />
                  </span>
                )}
                {option.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={option.imageUrl} alt={option.label} className="h-28 w-full rounded-lg bg-white object-contain" />
                ) : (
                  <span className="flex h-28 w-full items-center justify-center rounded-lg bg-slate-50 text-slate-300">
                    <ImageOff className="h-6 w-6" />
                  </span>
                )}
                <span className="w-full text-center text-[11px] font-medium leading-tight text-slate-700" dir="auto">
                  {option.label}
                </span>
              </button>
            );
          }
          return (
            <button
              key={option.id}
              type="button"
              disabled={busy}
              aria-pressed={on}
              onClick={() => onDraft(on ? draftFromSelection(selection) : { optionId: option.id })}
              className={cn(
                "rounded-xl border p-2 transition-colors disabled:opacity-50",
                on ? "border-opal-gold bg-opal-gold/10 ring-1 ring-opal-gold/40" : "border-slate-200 hover:border-slate-300",
              )}
              title={option.description || option.label}
            >
              <OptionFace option={option} />
            </button>
          );
        })}
        {options.length === 0 && (
          <p className={cn("text-center text-xs text-slate-400", field.gallery ? "col-span-2" : "col-span-3")}>
            אין עדיין אפשרויות ברשימה{canManage ? " — הוסיפו דרך «ניהול»" : ""}. ניתן להזין ידנית.
          </p>
        )}
      </div>
      <input
        aria-label={`הזנה ידנית · ${field.shortLabel}`}
        value={manual}
        disabled={busy}
        onChange={(e) => onDraft(e.target.value ? { label: e.target.value } : draftFromSelection(selection))}
        placeholder="או הזנה ידנית"
        maxLength={80}
        className="h-9 w-full rounded-lg border px-2 text-sm"
      />
    </section>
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
  const { currentUser, orderCatalog } = useApp();
  const canManage = currentUser ? canManageOrderCatalog(currentUser) : false;
  const [open, setOpen] = useState(false);
  const [manageKind, setManageKind] = useState<ProductionPickCategory | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<ProductionPickCategory, Draft>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fields = STAGE_PICK_FIELDS[stage];
  const prompt = STAGE_PICK_PROMPT[stage];
  const selectionFor = (kind: ProductionPickCategory) => selections.find((s) => s.kind === kind);
  const saved = fields.map((field) => ({ field, selection: selectionFor(field.kind) })).filter((x) => x.selection);
  if (!canRecord && saved.length === 0) return null;

  const pending = fields.filter((field) => draftChanged(drafts[field.kind], selectionFor(field.kind)));

  function openDialog() {
    setError(null);
    setDrafts(Object.fromEntries(fields.map((f) => [f.kind, draftFromSelection(selectionFor(f.kind))])));
    setOpen(true);
  }

  async function saveAll() {
    if (busy || pending.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      for (const field of pending) {
        const draft = drafts[field.kind]!;
        const payload = draft.optionId ? { optionId: draft.optionId } : { label: draft.label!.trim() };
        await readJson(
          await fetch("/api/workflow/selections", {
            method: "PUT",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ orderId, kind: field.kind, ...payload }),
          }),
        );
      }
      setOpen(false);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "השמירה נכשלה");
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function clear(field: ProductionPickField) {
    if (busy || !window.confirm(`לנקות את הבחירה של ${field.shortLabel}?`)) return;
    setBusy(true);
    setError(null);
    try {
      await readJson(
        await fetch(`/api/workflow/selections?orderId=${encodeURIComponent(orderId)}&kind=${field.kind}`, {
          method: "DELETE",
          credentials: "include",
        }),
      );
      setDrafts((prev) => ({ ...prev, [field.kind]: undefined }));
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "הפעולה נכשלה");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 flex flex-col items-center gap-1 border-t border-slate-200 pt-2 text-center">
      {saved.map(({ field, selection }) => (
        <div key={field.kind} className="flex items-center justify-center gap-1 text-[10px] leading-4 text-slate-700">
          <span className="text-slate-400">{field.shortLabel}:</span>
          {selection!.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={selection!.imageUrl} alt="" className="h-5 w-5 rounded bg-white object-contain" />
          )}
          <span className="font-medium">{selection!.label}</span>
        </div>
      ))}
      {canRecord && (
        <Button type="button" variant="outline" size="sm" className="mt-1 h-8 w-full px-2 text-xs" onClick={openDialog}>
          {prompt}
        </Button>
      )}
      <Modal open={open} onClose={() => !busy && setOpen(false)} title={prompt} className="max-w-md">
        <div className="space-y-4 text-right text-sm">
          {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700">{error}</p>}
          {fields.map((field, index) => (
            <div key={field.kind} className={cn(index > 0 && "border-t pt-4")}>
              <PickSection
                field={field}
                selection={selectionFor(field.kind)}
                draft={drafts[field.kind]}
                busy={busy}
                canManage={canManage}
                onDraft={(draft) => setDrafts((prev) => ({ ...prev, [field.kind]: draft }))}
                onClear={() => void clear(field)}
                onManage={() => setManageKind(field.kind)}
              />
            </div>
          ))}
          <div className="flex justify-center gap-2 border-t pt-3">
            <Button type="button" className="min-w-28" disabled={busy || pending.length === 0} onClick={() => void saveAll()}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              שמירה
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              ביטול
            </Button>
          </div>
        </div>
      </Modal>
      {canManage && manageKind && (
        <CatalogManageModal
          open
          category={manageKind}
          options={orderCatalog}
          withImages
          onClose={() => setManageKind(null)}
          onChanged={onChanged}
        />
      )}
    </div>
  );
}
