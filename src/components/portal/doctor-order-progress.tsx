"use client";

import { Check, Circle, Loader2 } from "lucide-react";
import type { OrderStatus, OrderWithRelations } from "@/lib/types";
import { PRODUCTION_STAGES, getProductionStageState, type ProductionStageState } from "@/lib/workflow-permissions";
import { formatDateTime } from "@/lib/utils";
import { cn } from "@/lib/utils";

const POST_PRODUCTION: OrderStatus[] = ["SHIPPED", "DELIVERED"];

/** Per-stage state from real production data (completedStages + current status). */
export function doctorStageStates(order: Pick<OrderWithRelations, "status" | "completedStages">) {
  const finished = POST_PRODUCTION.includes(order.status);
  return PRODUCTION_STAGES.map((stage) => {
    const state: ProductionStageState = finished
      ? "COMPLETED"
      : getProductionStageState(stage.status, order.status, order.completedStages as Record<string, never>);
    return {
      status: stage.status,
      label: stage.label,
      state,
      completedAt: order.completedStages[stage.status]?.completedAt ?? null,
    };
  });
}

/** What is done and what is in progress — no staff identities are shown to the doctor. */
export function DoctorOrderProgress({ order }: { order: Pick<OrderWithRelations, "status" | "completedStages"> }) {
  const stages = doctorStageStates(order);
  const notStarted = order.status === "RECEIVED" || order.status === "FILES_ATTACHED";
  return (
    <div className="space-y-1.5">
      {notStarted && <p className="text-xs text-slate-500">ההזמנה התקבלה וממתינה לתחילת ייצור</p>}
      <ol className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {stages.map((s) => (
          <li
            key={s.status}
            className={cn(
              "flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs",
              s.state === "COMPLETED" && "border-emerald-200 bg-emerald-50 text-emerald-800",
              s.state === "CURRENT" && "border-opal-gold/50 bg-opal-gold/10 text-slate-900",
              s.state === "WAITING" && "border-slate-100 bg-white text-slate-400",
            )}
          >
            {s.state === "COMPLETED" ? (
              <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={3} />
            ) : s.state === "CURRENT" ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
            ) : (
              <Circle className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="font-medium">{s.label}</span>
            {s.state === "COMPLETED" && s.completedAt && (
              <span className="mr-auto text-[10px] opacity-70">{formatDateTime(s.completedAt)}</span>
            )}
            {s.state === "CURRENT" && <span className="mr-auto text-[10px]">בתהליך</span>}
          </li>
        ))}
      </ol>
      {order.status === "SHIPPED" && <p className="text-xs text-emerald-700">הייצור הושלם — העבודה נשלחה</p>}
      {order.status === "DELIVERED" && <p className="text-xs text-emerald-700">העבודה נמסרה</p>}
    </div>
  );
}
