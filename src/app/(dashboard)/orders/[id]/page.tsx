"use client";

import { Fragment, use, useEffect, useState } from "react";
import { formatPatientDisplay } from "@/lib/orders/patient-id";
import Link from "next/link";
import { Header } from "@/components/layout/sidebar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useApp } from "@/providers/AppProvider";
import { prefetchOrderModels } from "@/lib/orders/load-model-fast";
import { StatusBadge } from "@/components/orders/status-badge";
import { PricePendingBadge } from "@/components/orders/price-pending-badge";
import { PRICE_PENDING_LABEL, isOrderPricePending } from "@/lib/orders/price-pending";
import { WorkflowTracker } from "@/components/orders/workflow-tracker";
import { DentalChart } from "@/components/DentalChart";
import { OrderEditForm } from "@/components/orders/order-edit-form";
import { OrderFilesSection } from "@/components/orders/order-files-section";
import { TelegramOrderButton } from "@/components/orders/telegram-order-button";
import { ExportActions } from "@/components/shared/export-actions";
import { OrderHistoryButton } from "@/components/orders/order-history-modal";
import { cn, formatDate, formatCurrency } from "@/lib/utils";
import { canEditOrders, canDeleteOrders, canEditOrderFinalPrice } from "@/lib/permissions";
import { catalogLabel, CATALOG_CATEGORY_LABELS } from "@/lib/orders/order-catalog";
import {
  GENDER_LABELS,
  ORDER_STATUS_LABELS,
  LAB_INFO,
} from "@/lib/constants/labels";
import { ArrowRight, User, Pencil } from "lucide-react";
import { OrderDeleteButton } from "@/components/orders/order-delete-button";
import { canReviewDoctorOrders, isHeldForLabReview } from "@/lib/orders/order-approval";

export default function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { getOrderById, currentUser, addOrderFile, orderCatalog, splintTypes } = useApp();
  const [editing, setEditing] = useState(false);
  const order = getOrderById(id);

  useEffect(() => {
    if (!order?.files?.length) return;
    void prefetchOrderModels(order.files);
  }, [order?.id, order?.files]);

  if (!order) {
    return (
      <div className="text-center py-20">
        <p className="text-slate-500 mb-4">הזמנה לא נמצאה</p>
        <Link href="/orders"><Button>חזרה להזמנות</Button></Link>
      </div>
    );
  }

  const canEdit = currentUser && canEditOrders(currentUser);
  const canEditPrice = Boolean(canEdit && currentUser && canEditOrderFinalPrice(currentUser));
  const canDelete = currentUser && canDeleteOrders(currentUser);
  const materialLabels = order.materials.map((m) => catalogLabel(orderCatalog, "MATERIAL", m));
  const workLabels = order.workTypes
    .filter((w) => w !== "NIGHT_GUARD_WHITENING_MILLED")
    .map((w) => catalogLabel(orderCatalog, "WORK_TYPE", w));
  const splintIds =
    order.splintTypeIds?.length
      ? order.splintTypeIds
      : order.splintTypeId
        ? [order.splintTypeId]
        : [];
  const splintLabels = splintIds
    .map((id) => splintTypes.find((t) => t.id === id)?.name ?? order.splintType?.name)
    .filter(Boolean) as string[];

  const pdfHtml = `
    <h2>הזמנה ${order.serialNumber}</h2>
    <table>
      <tr><td>רופא</td><td>${order.doctor?.name ?? "—"}</td></tr>
      <tr><td>מטופל</td><td>${formatPatientDisplay(order.patient)}</td></tr>
      <tr><td>צבע</td><td>${order.shade ?? "—"}</td></tr>
      <tr><td>שיניים</td><td>${order.selectedTeeth.join(", ") || "—"}</td></tr>
      <tr><td>חומרים</td><td>${materialLabels.join(", ")}</td></tr>
      <tr><td>סוג עבודה</td><td>${[...workLabels, ...splintLabels].filter(Boolean).join(", ")}</td></tr>
      <tr><td>תיאור</td><td>${order.description ?? "—"}</td></tr>
      <tr><td>סטטוס</td><td>${ORDER_STATUS_LABELS[order.status]}</td></tr>
      <tr><td>מחיר</td><td>${order.totalPrice ? formatCurrency(order.totalPrice) : "—"}</td></tr>
    </table>`;

  const waText = `${LAB_INFO.name}\nהזמנה: ${order.serialNumber}\nרופא: ${order.doctor?.name ?? "—"}\nמטופל: ${order.patient.name}\nסטטוס: ${ORDER_STATUS_LABELS[order.status]}\nיעד: ${formatDate(order.completionDate)}`;

  return (
    <>
      <Header
        title={order.serialNumber}
        description={`${order.doctor?.name ?? "—"} · ${formatPatientDisplay(order.patient)}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <OrderHistoryButton order={order} showLabel />
            {canEdit && !editing && (
              <Button variant="outline" onClick={() => setEditing(true)}>
                <Pencil className="h-4 w-4" />עריכה
              </Button>
            )}
            {canDelete && <OrderDeleteButton order={order} />}
            <TelegramOrderButton
              size="md"
              order={{
                serialNumber: order.serialNumber,
                patientName: order.patient.name,
                doctorName: order.doctor?.name ?? "—",
                workTypes: order.workTypes,
                orderId: order.id,
              }}
            />
            <ExportActions title={`הזמנה ${order.serialNumber}`} whatsappText={waText} pdfHtml={pdfHtml} phone={order.doctor?.phone ?? undefined} />
          </div>
        }
      />

      <Link href="/orders" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700 mb-4">
        <ArrowRight className="h-4 w-4" />חזרה להזמנות
      </Link>

      {editing && <OrderEditForm order={order} onDone={() => setEditing(false)} />}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <StatusBadge status={order.status} className="text-sm px-3 py-1" />
        <PricePendingBadge order={order} className="text-sm px-3 py-1" />
      </div>

      <Card
        className={cn(
          "mb-6 border-2",
          isOrderPricePending(order) ? "border-amber-300 bg-amber-50/40" : "border-opal-gold/40",
        )}
      >
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <p className="text-xs font-medium text-slate-500">מחיר הזמנה ₪</p>
            {order.totalPrice != null ? (
              <p className="text-3xl font-bold tabular-nums text-opal-gold-dark">{formatCurrency(order.totalPrice)}</p>
            ) : order.otherWorkKind === "REWORK_FREE" ? (
              <p className="text-xl font-semibold text-slate-600">עבודה חוזרת — ללא חיוב</p>
            ) : (
              <p className="text-2xl font-bold text-amber-700">{PRICE_PENDING_LABEL}</p>
            )}
            {order.calculatedPrice != null && order.totalPrice !== order.calculatedPrice && (
              <p className="text-xs text-slate-500">מחיר ממחירון: {formatCurrency(order.calculatedPrice)}</p>
            )}
          </div>
          {canEditPrice && !editing && (
            <Button variant={order.totalPrice == null ? "default" : "outline"} size="sm" onClick={() => setEditing(true)}>
              {order.totalPrice == null ? "הזן מחיר" : "שנה מחיר"}
            </Button>
          )}
        </CardContent>
      </Card>

      {isHeldForLabReview(order.status) ? (
        <Card className="mb-6 border-amber-200 bg-amber-50">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm text-amber-950">
            <p>ההזמנה אינה בייצור עד לאישור המעבדה.</p>
            {currentUser && canReviewDoctorOrders(currentUser) && order.status === "PENDING_APPROVAL" ? (
              <Link href={`/orders/pending/${order.id}`}><Button size="sm">לבדיקת ההזמנה</Button></Link>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <Card className="mb-6">
          <CardContent className="p-4"><WorkflowTracker currentStatus={order.status} /></CardContent>
        </Card>
      )}

      <div className="grid lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><User className="h-5 w-5" />פרטים</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-2 text-sm">
            <span className="text-slate-500">רופא</span><span className="font-medium">{order.doctor?.name ?? "—"}</span>
            <span className="text-slate-500">מטופל</span><span>{order.patient.name}{order.patient.age ? ` (${order.patient.age})` : ""}{order.patient.gender ? ` ${GENDER_LABELS[order.patient.gender]}` : ""}</span>
            {order.patient.idNumber && (
              <>
                <span className="text-slate-500">ת.ז מטופל</span>
                <span dir="ltr" className="text-right tabular-nums">{order.patient.idNumber}</span>
              </>
            )}
            {(order.productionSelections ?? []).map((sel) => (
              <Fragment key={sel.id}>
                <span className="text-slate-500">{CATALOG_CATEGORY_LABELS[sel.kind]}</span>
                <span className="flex items-center gap-1">
                  {sel.imageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={sel.imageUrl} alt="" className="h-5 w-5 rounded bg-white object-contain" />
                  )}
                  {sel.label}
                </span>
              </Fragment>
            ))}
            {(order.doctorParts?.length ?? 0) > 0 && (
              <>
                <span className="text-slate-500">חלקים</span>
                <span>
                  {(order.doctorParts ?? []).map((part) => `${part.name} × ${part.quantity}`).join(" · ")}
                </span>
              </>
            )}
            <span className="text-slate-500">צבע</span><span>{order.shade || "—"}</span>
            <span className="text-slate-500">כניסה</span><span>{formatDate(order.entryDate)}</span>
            <span className="text-slate-500">יעד</span><span>{formatDate(order.completionDate)}</span>
            <span className="text-slate-500">מחיר הזמנה ₪</span>
            <span className="font-semibold text-opal-gold-dark">
              {order.totalPrice != null ? (
                formatCurrency(order.totalPrice)
              ) : order.otherWorkKind === "REWORK_FREE" ? (
                "—"
              ) : (
                <span className="inline-flex flex-wrap items-center gap-2 font-normal">
                  <span className="text-amber-700">{PRICE_PENDING_LABEL}</span>
                  {canEditPrice && !editing && (
                    <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
                      הזן מחיר
                    </Button>
                  )}
                </span>
              )}
            </span>
            <span className="text-slate-500">כרטסת</span>
            <span className="text-sm">
              {order.ledgerChargeId ? (
                <span className="text-emerald-700 font-medium">
                  חויב בכרטסת
                  {order.totalPrice != null ? `: ${formatCurrency(order.totalPrice)}` : ""}
                </span>
              ) : order.totalPrice != null && order.totalPrice > 0 ? (
                <span className="text-amber-700">טרם חויב בכרטסת</span>
              ) : isOrderPricePending(order) ? (
                <span className="text-amber-700">
                  לא חויב — {PRICE_PENDING_LABEL}. החיוב ייווצר אחרי הזנת מחיר וסיום הייצור.
                </span>
              ) : (
                <span className="text-slate-500">ללא חיוב</span>
              )}
            </span>
            {(order.priceQuantity != null ||
              order.calculatedPrice != null ||
              order.otherWorkKind ||
              order.pricingMode === "ALL_IN_X" ||
              (order.priceLines?.length ?? 0) > 0) && (
              <>
                <span className="text-slate-500 col-span-2">פירוט תמחור</span>
                <div className="col-span-2 space-y-1 text-sm">
                  {order.pricingMode === "ALL_IN_X" && (
                    <>
                      <div className="flex justify-between gap-2">
                        <span>ALL IN X</span>
                        <span>{order.allInXType ?? "—"}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span>מחיר ללסת</span>
                        <span className="tabular-nums">
                          {order.pricePerJaw != null ? formatCurrency(order.pricePerJaw) : "—"}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span>מספר לסתות</span>
                        <span className="tabular-nums">{order.jawCount ?? "—"}</span>
                      </div>
                    </>
                  )}
                  {order.otherWorkKind === "REWORK_FREE" && (
                    <p>
                      עבודה חוזרת – ללא חיוב
                      {order.otherWorkNotes ? (
                        <span className="block text-slate-500 whitespace-pre-wrap mt-1">
                          {order.otherWorkNotes}
                        </span>
                      ) : null}
                    </p>
                  )}
                  {order.otherWorkKind === "REPAIR_OTHER" && (
                    <p>
                      תיקון / עבודה אחרת
                      {order.otherWorkNotes ? (
                        <span className="block text-slate-500 whitespace-pre-wrap mt-1">
                          {order.otherWorkNotes}
                        </span>
                      ) : null}
                    </p>
                  )}
                  {(!order.pricingMode || order.pricingMode === "REGULAR") &&
                    !order.otherWorkKind &&
                    order.priceLines?.length === 1 && (
                    <>
                      <div className="flex justify-between gap-2">
                        <span>מחיר ליחידה</span>
                        <span className="tabular-nums">
                          {formatCurrency(order.priceUnit ?? order.priceLines[0].unitPrice)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span>כמות</span>
                        <span className="tabular-nums">
                          {order.priceQuantity ?? order.priceLines[0].quantity}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span>מחיר מחושב</span>
                        <span className="tabular-nums">
                          {formatCurrency(
                            order.calculatedPrice ?? order.priceLines[0].lineTotal,
                          )}
                        </span>
                      </div>
                    </>
                  )}
                  {(!order.pricingMode || order.pricingMode === "REGULAR") &&
                    !order.otherWorkKind &&
                    (order.priceLines?.length ?? 0) > 1 &&
                    order.priceLines.map((line) => (
                      <div
                        key={`${line.catalogOptionId}-${line.code}`}
                        className="flex justify-between gap-2"
                      >
                        <span>
                          {line.nameSnapshot} · {formatCurrency(line.unitPrice)} × {line.quantity}
                        </span>
                        <span className="tabular-nums">{formatCurrency(line.lineTotal)}</span>
                      </div>
                    ))}
                  {order.calculatedPrice != null &&
                    (order.pricingMode === "ALL_IN_X" || order.priceManuallyEdited) && (
                    <div className="flex justify-between gap-2">
                      <span>מחיר מחושב</span>
                      <span className="tabular-nums">{formatCurrency(order.calculatedPrice)}</span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2 border-t border-slate-100 pt-1 font-semibold">
                    <span>סה״כ</span>
                    <span className="tabular-nums text-opal-gold-dark">
                      {order.totalPrice != null ? formatCurrency(order.totalPrice) : "—"}
                    </span>
                  </div>
                  {order.priceManuallyEdited &&
                    order.calculatedPrice != null &&
                    order.totalPrice != null &&
                    order.totalPrice !== order.calculatedPrice && (
                      <p className="text-xs text-slate-400">
                        נערך ידנית (מחושב: {formatCurrency(order.calculatedPrice)})
                      </p>
                    )}
                </div>
              </>
            )}
            <span className="text-slate-500 col-span-2">חומרים</span>
            <span className="col-span-2">{materialLabels.join(", ") || "—"}</span>
            <span className="text-slate-500 col-span-2">עבודה</span>
            <span className="col-span-2">
              {[...workLabels, ...splintLabels].filter(Boolean).join(", ") || "—"}
            </span>
            {order.description && <><span className="text-slate-500 col-span-2">תיאור</span><span className="col-span-2">{order.description}</span></>}
            {order.shipment && <><span className="text-slate-500">תעודת משלוח</span><span className="font-bold text-opal-gold-dark">{order.shipment.deliveryNote}</span></>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>מבנה שיניים</CardTitle></CardHeader>
          <CardContent>
            <DentalChart
              selectedTeeth={order.selectedTeeth}
              bridgeGroups={order.bridgeGroups}
              onChange={() => {}}
              readOnly
            />
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>
              קבצים (
              {order.files.filter((f) => f.isCurrent !== false).length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-500 mb-3">
              הקבצים נטענים ממסד הנתונים · זמינים גם אחרי רענון או ממכשיר אחר
            </p>
            <OrderFilesSection
              orderId={order.id}
              files={order.files}
              canUpload={!!canEdit}
              onUpload={async (f, folderId, meta, onProgress) => {
                await addOrderFile(
                  order.id,
                  f,
                  undefined,
                  folderId,
                  {
                    category: meta?.category,
                    slotKey: meta?.slotKey,
                  },
                  onProgress,
                );
              }}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>היסטוריית תנועות</CardTitle>
            <OrderHistoryButton order={order} showLabel />
          </CardHeader>
          <CardContent>
            <p className="text-sm text-slate-500">
              {order.statusHistory.length} תנועות · לחץ על היסטוריה לצפייה מלאה
            </p>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
