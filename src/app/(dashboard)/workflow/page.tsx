"use client";

import Link from "next/link";
import { Header } from "@/components/layout/sidebar";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { ExportActions } from "@/components/shared/export-actions";
import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { useApp } from "@/providers/AppProvider";
import { StatusBadge } from "@/components/orders/status-badge";
import { PricePendingBadge } from "@/components/orders/price-pending-badge";
import { PRICE_PENDING_LABEL, isOrderPricePending } from "@/lib/orders/price-pending";
import { ORDER_STATUS_LABELS } from "@/lib/constants/labels";
import { formatDate, formatDateTime } from "@/lib/utils";
import { Check, Circle, Loader2, RotateCcw, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { ProductionStagePicks } from "@/components/workflow/ProductionStagePicks";
import { isProductionPickStage } from "@/lib/workflow/production-picks";
import { matchesOrderSearch, ORDER_SEARCH_PLACEHOLDER } from "@/lib/orders/order-search";
import { formatPatientDisplay } from "@/lib/orders/patient-id";
import type { DateRange, OrderWithRelations } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Fragment, useCallback, useRef, useState } from "react";
import { filterByDateRange } from "@/lib/date-filter";
import {
  PRODUCTION_STAGES,
  canAdminForceCompleteProduction,
  canCompleteStage,
  canForceCompleteOrderProduction,
  canUndoStage,
  getProductionStageState,
  hasStageCompletionRole,
  isStageCompletionAdmin,
} from "@/lib/workflow-permissions";
import { OrderHistoryButton } from "@/components/orders/order-history-modal";
import { isSystemAdminUser } from "@/lib/user-roles";
import { shippingLog } from "@/lib/shipping/action-log";
import {
  isProductionComplete,
  matchesWorkflowProgress,
  sortWorkflowOrders,
  type WorkflowProgressFilter,
} from "@/lib/workflow/workflow-sort";
import { isHeldForLabReview } from "@/lib/orders/order-approval";

const PROGRESS_FILTERS: { value: WorkflowProgressFilter; label: string }[] = [
  { value: "ALL", label: "הכל" },
  { value: "IN_PROGRESS", label: "בתהליך" },
  { value: "COMPLETED", label: "הושלמו" },
];

export default function WorkflowPage() {
  const { orders, currentUser, completeStage, undoStage, adminCompleteProduction, users, refreshQuiet } =
    useApp();
  const [dateRange, setDateRange] = useState<DateRange>({ from: null, to: null });
  const [search, setSearch] = useState("");
  const [progressFilter, setProgressFilter] = useState<WorkflowProgressFilter>("IN_PROGRESS");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [confirmOrder, setConfirmOrder] = useState<OrderWithRelations | null>(null);
  const lockRef = useRef<Set<string>>(new Set());

  const runStageAction = useCallback(
    async (key: string, fn: () => Promise<void>) => {
      if (lockRef.current.has(key)) {
        shippingLog("click", key, { ignored: "double-submit" });
        return;
      }
      lockRef.current.add(key);
      setBusyKey(key);
      setActionError(null);
      setActionSuccess(null);
      shippingLog("click", key);
      try {
        await fn();
        shippingLog("ui:updated", key);
      } catch (error) {
        const message = error instanceof Error ? error.message : "הפעולה נכשלה";
        setActionError(message);
        shippingLog("error", key, { message });
      } finally {
        lockRef.current.delete(key);
        setBusyKey(null);
      }
    },
    [],
  );

  if (!currentUser) return null;

  const isAdmin = isStageCompletionAdmin(currentUser);
  const canForceComplete = canAdminForceCompleteProduction(currentUser);
  const visibleStages = PRODUCTION_STAGES;

  const searchedOrders = filterByDateRange(
    orders.filter(
      (o) => !["DELIVERED", "CANCELLED", "SHIPPED"].includes(o.status) && !isHeldForLabReview(o.status) && matchesOrderSearch(o, search),
    ),
    (o) => o.entryDate,
    dateRange,
  );
  const completedCount = searchedOrders.filter((o) => isProductionComplete(o)).length;
  const progressCounts: Record<WorkflowProgressFilter, number> = {
    ALL: searchedOrders.length,
    IN_PROGRESS: searchedOrders.length - completedCount,
    COMPLETED: completedCount,
  };
  const activeOrders = sortWorkflowOrders(searchedOrders.filter((o) => matchesWorkflowProgress(o, progressFilter)));
  const firstFinishedIndex =
    progressFilter === "ALL" ? activeOrders.findIndex((o) => isProductionComplete(o)) : -1;

  const exportHtml = `<h2>מעקב ייצור</h2><table><tr><th>עבודה</th><th>מטופל</th><th>שלב</th></tr>
    ${activeOrders.map((o) => `<tr><td>${o.serialNumber}</td><td>${o.patient.name}</td><td>${ORDER_STATUS_LABELS[o.status]}</td></tr>`).join("")}
    </table>`;

  const confirmForceComplete = async () => {
    if (!confirmOrder) return;
    const serial = confirmOrder.serialNumber;
    const orderId = confirmOrder.id;
    const pricePending = isOrderPricePending(confirmOrder);
    setConfirmOrder(null);
    await runStageAction(`admin-complete:${orderId}`, async () => {
      await adminCompleteProduction(orderId);
      setActionSuccess(
        pricePending
          ? `העבודה ${serial} הסתיימה והועברה לשלב הבא — ${PRICE_PENDING_LABEL}: לא נוצר חיוב בכרטסת עד להזנת מחיר.`
          : "העבודה הסתיימה והועברה לשלב הבא",
      );
    });
  };

  return (
    <>
      <Header
        title="מעקב ייצור"
        description={
          isAdmin
            ? "ניהול מלא — ניתן לסמן, להחזיר ולדלג לכל שלב"
            : "כל ההזמנות גלויות — ניתן לבצע פעולה רק בשלב שלך"
        }
        actions={
          <div className="flex items-center gap-3">
            {isSystemAdminUser(currentUser) && (
              <Link href="/inventory/material-usage" className="text-sm font-medium text-slate-600 hover:underline">
                שימוש בחומרים
              </Link>
            )}
            <ExportActions
              title="מעקב ייצור"
              whatsappText={activeOrders
                .map((o) => `${o.serialNumber}: ${ORDER_STATUS_LABELS[o.status]}`)
                .join("\n")}
              pdfHtml={exportHtml}
            />
          </div>
        }
      />

      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            placeholder={ORDER_SEARCH_PLACEHOLDER}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pr-10"
          />
        </div>
        <DateRangeFilter value={dateRange} onChange={setDateRange} />
      </div>

      <div className="mb-4 inline-flex rounded-xl border border-slate-200 bg-white p-1" role="tablist" aria-label="מצב ייצור">
        {PROGRESS_FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            role="tab"
            aria-selected={progressFilter === f.value}
            onClick={() => setProgressFilter(f.value)}
            className={cn(
              "rounded-lg px-4 py-2 text-sm font-medium transition-colors",
              progressFilter === f.value ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100",
            )}
          >
            {f.label} ({progressCounts[f.value]})
          </button>
        ))}
      </div>

      {actionError && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {actionError}
        </div>
      )}
      {actionSuccess && (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {actionSuccess}
        </div>
      )}

      <div className="space-y-4">
        {activeOrders.map((order, index) => (
          <Fragment key={order.id}>
          {index === firstFinishedIndex && (
            <div className="flex items-center gap-3 pt-4 text-sm font-semibold text-slate-500">
              <span className="h-px flex-1 bg-slate-200" />
              הושלמו — כל שלבי הייצור סומנו
              <span className="h-px flex-1 bg-slate-200" />
            </div>
          )}
          <Card className="overflow-hidden">
            <div className="flex flex-col lg:flex-row">
              <div className="relative lg:w-56 bg-slate-900 text-white p-4 shrink-0">
                <div className="absolute left-3 top-3">
                  <OrderHistoryButton
                    order={order}
                    className="border-slate-600 bg-slate-800 text-slate-200 hover:border-violet-400 hover:bg-slate-700 hover:text-white"
                  />
                </div>
                <Link href={`/orders/${order.id}`} className="hover:text-opal-gold transition-colors">
                  <p className="text-xl font-bold pl-8 lg:pl-0">{order.serialNumber}</p>
                </Link>
                <p className="text-sm text-slate-300 mt-1">{formatPatientDisplay(order.patient)}</p>
                <p className="text-xs text-slate-400">{order.doctor?.name ?? "—"}</p>
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <StatusBadge status={order.status} />
                  <PricePendingBadge order={order} />
                </div>
                <p className="text-xs text-slate-500 mt-2">יעד: {formatDate(order.completionDate)}</p>
                {canForceComplete && canForceCompleteOrderProduction(order.status) && (
                  <Button
                    size="sm"
                    className="mt-3 h-8 w-full bg-emerald-600 text-xs hover:bg-emerald-500"
                    disabled={Boolean(busyKey)}
                    onClick={() => {
                      setActionSuccess(null);
                      setConfirmOrder(order);
                    }}
                  >
                    {busyKey === `admin-complete:${order.id}` ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Check className="h-3.5 w-3.5" strokeWidth={3} />
                    )}
                    סיום עבודה
                  </Button>
                )}
              </div>

              <CardContent className="flex-1 p-4">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  {visibleStages.map((stage) => {
                    const stageState = getProductionStageState(
                      stage.status,
                      order.status,
                      order.completedStages,
                    );
                    const done = stageState === "COMPLETED";
                    const isCurrent = stageState === "CURRENT";
                    const completion = order.completedStages[stage.status];
                    const completer = completion
                      ? users.find((u) => u.id === completion.completedBy)
                      : null;
                    const hasRole = hasStageCompletionRole(currentUser, stage.status);
                    const canDo = canCompleteStage(
                      currentUser,
                      stage.status,
                      order.status,
                      order.completedStages,
                    );
                    const canUndo = canUndoStage(
                      currentUser,
                      stage.status,
                      order.completedStages,
                      order.status,
                    );
                    const noPermission = !isAdmin && isCurrent && !hasRole;

                    return (
                      <div
                        key={stage.status}
                        className={cn(
                          "rounded-xl border-2 p-3 text-center transition-all",
                          done && "border-emerald-300 bg-emerald-50",
                          isCurrent && "border-opal-gold bg-opal-gold/5 ring-2 ring-opal-gold/20",
                          stageState === "WAITING" && "border-slate-100 bg-slate-50",
                          isAdmin && stageState === "WAITING" && "border-slate-200 bg-white",
                        )}
                      >
                        <p className="text-xs font-medium text-slate-600 mb-2">{stage.label}</p>
                        {done ? (
                          <div className="flex flex-col items-center gap-1">
                            <div className="h-10 w-10 rounded-full bg-emerald-500 flex items-center justify-center">
                              <Check className="h-6 w-6 text-white" strokeWidth={3} />
                            </div>
                            <p className="text-[10px] text-emerald-700 font-medium">
                              {completion?.adminOverride
                                ? "מנהל"
                                : (completer?.name?.split(" ")[0] ?? "הושלם")}
                            </p>
                            {completion?.completedAt ? (
                              <p className="text-[9px] text-slate-400">
                                {formatDateTime(completion.completedAt)}
                              </p>
                            ) : (
                              <p className="text-[9px] text-slate-400">שלב קודם</p>
                            )}
                            {canUndo ? (
                              <button
                                type="button"
                                disabled={busyKey === `undo:${order.id}:${stage.status}`}
                                onClick={() =>
                                  void runStageAction(`undo:${order.id}:${stage.status}`, () =>
                                    undoStage({
                                      orderId: order.id,
                                      stage: stage.status,
                                      undoneBy: currentUser.id,
                                    }),
                                  )
                                }
                                className="mt-1 inline-flex items-center gap-0.5 text-[10px] text-red-500 hover:underline disabled:opacity-50"
                              >
                                {busyKey === `undo:${order.id}:${stage.status}` ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <RotateCcw className="h-3 w-3" />
                                )}
                                {isAdmin ? "החזר שלב" : "ביטול שלי"}
                              </button>
                            ) : (
                              <p className="mt-1 text-[9px] text-slate-300">נחתם</p>
                            )}
                          </div>
                        ) : canDo ? (
                          <Button
                            size="sm"
                            className="h-10 w-full"
                            disabled={Boolean(busyKey)}
                            onClick={() =>
                              void runStageAction(`complete:${order.id}:${stage.status}`, () =>
                                completeStage({
                                  orderId: order.id,
                                  stage: stage.status,
                                  completedBy: currentUser.id,
                                }),
                              )
                            }
                          >
                            {busyKey === `complete:${order.id}:${stage.status}` ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Check className="h-4 w-4" />
                            )}
                            {busyKey === `complete:${order.id}:${stage.status}`
                              ? "שומר..."
                              : isAdmin && !isCurrent
                                ? "השלם עד כאן"
                                : "סיימתי"}
                          </Button>
                        ) : noPermission ? (
                          <span
                            title="אין לך הרשאה לסמן שלב זה"
                            className="inline-flex w-full cursor-not-allowed"
                          >
                            <Button
                              size="sm"
                              className="pointer-events-none h-10 w-full"
                              disabled
                              aria-label="אין לך הרשאה לסמן שלב זה"
                            >
                              <Check className="h-4 w-4" />
                              סיימתי
                            </Button>
                          </span>
                        ) : (
                          <div className="flex flex-col items-center gap-1">
                            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full border-2 border-dashed border-slate-200">
                              <Circle className="h-4 w-4 text-slate-300" />
                            </div>
                            <p className="text-[10px] text-slate-400">ממתין</p>
                          </div>
                        )}
                        {isProductionPickStage(stage.status) && (
                          <ProductionStagePicks
                            orderId={order.id}
                            stage={stage.status}
                            selections={order.productionSelections ?? []}
                            canRecord={hasStageCompletionRole(currentUser, stage.status)}
                            onChanged={refreshQuiet}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </div>
          </Card>
          </Fragment>
        ))}

        {activeOrders.length === 0 && (
          <div className="py-16 text-center text-slate-400">
            <Check className="mx-auto mb-3 h-12 w-12 opacity-30" />
            <p>{progressFilter === "COMPLETED" ? "אין הזמנות שהייצור שלהן הסתיים" : "אין עבודות פעילות כרגע"}</p>
          </div>
        )}
      </div>

      <Modal
        open={Boolean(confirmOrder)}
        onClose={() => setConfirmOrder(null)}
        title="סיום עבודת ייצור"
        className="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-700">
            האם לסמן את העבודה כהושלמה ולהעביר אותה לשלב הבא?
          </p>
          {confirmOrder && (
            <p className="text-sm font-semibold text-slate-900">
              הזמנה: {confirmOrder.serialNumber}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmOrder(null)}>
              ביטול
            </Button>
            <Button
              className="bg-emerald-600 hover:bg-emerald-500"
              disabled={Boolean(busyKey)}
              onClick={() => void confirmForceComplete()}
            >
              <Check className="h-4 w-4" strokeWidth={3} />
              סיום עבודה
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
