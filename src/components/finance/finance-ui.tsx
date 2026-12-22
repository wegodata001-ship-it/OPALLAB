"use client";

import type { ReactNode } from "react";
import { Label } from "@/components/ui/input";
import type { DateRange } from "@/lib/types";
import { FINANCE_PAYMENT_METHODS, FINANCE_PAYMENT_METHOD_LABELS } from "@/lib/finance/finance-shared";
import { cn } from "@/lib/utils";

export const selectClass = "h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm";

export function toDateInput(d: Date | null | undefined): string {
  if (!d) return "";
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

export function currentMonthRange(): DateRange {
  const now = new Date();
  return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: new Date(now.getFullYear(), now.getMonth() + 1, 0) };
}

export function rangeParams(range: DateRange, extra: Record<string, string | undefined> = {}): string {
  const p = new URLSearchParams();
  if (range.from) p.set("from", toDateInput(range.from));
  if (range.to) p.set("to", toDateInput(range.to));
  for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
  return p.toString();
}

export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <Label className="text-xs">{label}</Label>
      {children}
    </div>
  );
}

export function PaymentMethodSelect({
  value,
  onChange,
  allowAll,
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  allowAll?: boolean;
  id?: string;
}) {
  return (
    <select id={id} className={selectClass} value={value} onChange={(e) => onChange(e.target.value)}>
      {allowAll && <option value="">כל אמצעי התשלום</option>}
      {FINANCE_PAYMENT_METHODS.map((m) => (
        <option key={m} value={m}>
          {FINANCE_PAYMENT_METHOD_LABELS[m]}
        </option>
      ))}
    </select>
  );
}

export function StatusSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <select className={selectClass} value={value} onChange={(e) => onChange(e.target.value)} aria-label="סטטוס">
      <option value="ACTIVE">פעילות</option>
      <option value="CANCELLED">מבוטלות</option>
      <option value="ALL">הכל</option>
    </select>
  );
}

export function StatCard({ label, value, tone }: { label: string; value: string; tone?: "green" | "red" | "slate" | "blue" }) {
  return (
    <div
      className={cn(
        "rounded-xl border bg-white p-4",
        tone === "green" && "border-emerald-200",
        tone === "red" && "border-red-200",
        tone === "blue" && "border-sky-200",
      )}
    >
      <p className="text-xs text-slate-500">{label}</p>
      <p
        className={cn(
          "mt-1 text-2xl font-bold tabular-nums",
          tone === "green" && "text-emerald-700",
          tone === "red" && "text-red-700",
          tone === "blue" && "text-sky-700",
        )}
      >
        {value}
      </p>
    </div>
  );
}

export function CancelledTag({ reason }: { reason: string | null }) {
  return (
    <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs text-slate-600" title={reason ?? undefined}>
      בוטל{reason ? ` · ${reason}` : ""}
    </span>
  );
}
