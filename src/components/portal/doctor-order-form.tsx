"use client";

import { startTransition, useEffect, useRef, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DentalChart } from "@/components/DentalChart";
import { ShadePicker } from "@/components/orders/shade-picker";
import {
  OrderUploadTiles,
  type OrderUploadTilesHandle,
  type FmUploadAggregate,
} from "@/components/orders/order-upload-tiles";
import { FmSaveUploadHint } from "@/components/file-manager-v2/fm-global-progress";
import { TelegramOrderButton } from "@/components/orders/telegram-order-button";
import { CatalogChipField } from "@/components/orders/catalog-chip-field";
import { OrderPricePanel } from "@/components/orders/order-price-panel";
import { useApp } from "@/providers/AppProvider";
import { useOrderCreateDraft } from "@/hooks/use-order-create-draft";
import { useOrderPricingForm } from "@/hooks/use-order-pricing-form";
import {
  OTHER_WORK_TYPE_CODE,
  type OtherWorkKind,
  type PricingMode,
} from "@/lib/orders/doctor-pricing";
import { GENDER_LABELS } from "@/lib/constants/labels";
import { syncWorkTypesWithSplint } from "@/lib/orders/splint-types";
import { SplintTypeSelect } from "@/components/orders/splint-type-select";
import { OrderDoctorPartsField, type SelectedDoctorPart } from "@/components/inventory/OrderDoctorPartsField";
import { orderNeedsDoctorParts } from "@/lib/inventory/doctor-parts-rules";
import { openTelegramOrderShare } from "@/lib/orders/telegram-order";
import { cn } from "@/lib/utils";
import type { Gender, MaterialType, Order, OrderWithRelations, WorkType } from "@/lib/types";
import { apiPost } from "@/lib/api/client";
import { Plus } from "lucide-react";
import { loadPendingFromDraft, persistSlotUploads } from "@/lib/orders/persist-slot-uploads";

interface DoctorOrderFormProps {
  doctorId: string;
  correction?: OrderWithRelations;
  onCreated?: (serialNumber: string) => void;
}

export function DoctorOrderForm({ doctorId, correction, onCreated }: DoctorOrderFormProps) {
  const { refresh, refreshQuiet, doctors, orderCatalog } = useApp();
  const doctorName = doctors.find((d) => d.id === doctorId)?.name ?? "רופא";
  const uploadRef = useRef<OrderUploadTilesHandle>(null);
  const [patientName, setPatientName] = useState("");
  const [patientIdNumber, setPatientIdNumber] = useState("");
  const [patientAge, setPatientAge] = useState("");
  const [patientGender, setPatientGender] = useState<Gender | "">("");
  const [shade, setShade] = useState("");
  const [materials, setMaterials] = useState<MaterialType[]>([]);
  const [workTypes, setWorkTypes] = useState<WorkType[]>([]);
  const [doctorParts, setDoctorParts] = useState<SelectedDoctorPart[]>([]);
  const [splintTypeIds, setSplintTypeIds] = useState<string[]>([]);
  const [selectedTeeth, setSelectedTeeth] = useState<number[]>([]);
  const [bridgeGroups, setBridgeGroups] = useState<number[][]>([]);
  const [description, setDescription] = useState("");
  const [completionDate, setCompletionDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [uploadState, setUploadState] = useState<FmUploadAggregate | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [otherWorkKind, setOtherWorkKind] = useState<OtherWorkKind | null>(null);
  const [otherWorkNotes, setOtherWorkNotes] = useState("");
  const [pricingMode, setPricingMode] = useState<PricingMode>("REGULAR");
  const [allInXType, setAllInXType] = useState<string | null>(null);

  const pricing = useOrderPricingForm({
    doctorId,
    pricingMode,
    materials,
    workTypes,
    splintTypeIds,
    selectedTeeth,
    otherWorkKind,
    allInXType,
  });

  const handlePricingModeChange = (mode: PricingMode) => {
    setPricingMode(mode);
    if (mode === "ALL_IN_X") {
      setMaterials([]);
      setWorkTypes([]);
      setSplintTypeIds([]);
      setOtherWorkKind(null);
      setOtherWorkNotes("");
    } else if (mode === "OTHER") {
      setMaterials([]);
      setWorkTypes([OTHER_WORK_TYPE_CODE]);
      setSplintTypeIds([]);
      setAllInXType(null);
    } else {
      setAllInXType(null);
      setOtherWorkKind(null);
      setOtherWorkNotes("");
      setWorkTypes((prev) => prev.filter((w) => w !== OTHER_WORK_TYPE_CODE));
    }
  };

  const draftKey = `doctor-order-${doctorId}`;
  const draft = useOrderCreateDraft(draftKey, { doctorId, enabled: !correction });
  const saveDraftFields = draft.saveDraftFields;
  const draftOrderId = draft.orderId;

  const hasUploadFiles = (uploadState?.total ?? 0) > 0;
  const uploadBlocking = uploadState?.hasBlocking ?? false;
  const saveReady = correction
    ? !uploadBlocking && (!hasUploadFiles || uploadState?.isComplete === true)
    : draft.ready && !uploadBlocking && (!hasUploadFiles || uploadState?.isComplete === true);

  const toggleMaterial = (m: string) =>
    setMaterials((p) => (p.includes(m) ? p.filter((x) => x !== m) : [...p, m]));
  const toggleWorkType = (w: string) =>
    setWorkTypes((p) => {
      const next = p.includes(w) ? p.filter((x) => x !== w) : [...p, w];
      if (!next.includes(OTHER_WORK_TYPE_CODE)) {
        setOtherWorkKind(null);
        setOtherWorkNotes("");
      }
      return next;
    });

  const onSplintTypeChange = (ids: string[]) => {
    setSplintTypeIds(ids);
    setWorkTypes((prev) => syncWorkTypesWithSplint(prev, ids));
  };

  useEffect(() => {
    const h = correction ?? draft.hydrateFromDraft;
    if (!h) return;
    startTransition(() => {
      if (h.patient?.name && h.patient.name !== "טיוטה") setPatientName(h.patient.name);
      if (h.patient?.idNumber) setPatientIdNumber(h.patient.idNumber);
      if (h.patient?.age != null) setPatientAge(String(h.patient.age));
      if (h.patient?.gender) setPatientGender(h.patient.gender);
      if (h.shade) setShade(h.shade);
      if (h.materials?.length) setMaterials(h.materials);
      if (h.workTypes?.length) setWorkTypes(h.workTypes);
      if (h.splintTypeIds?.length) setSplintTypeIds(h.splintTypeIds);
      else if (h.splintTypeId) setSplintTypeIds([h.splintTypeId]);
      if (h.selectedTeeth?.length) setSelectedTeeth(h.selectedTeeth);
      if (h.bridgeGroups != null) {
        setBridgeGroups(
          Array.isArray(h.bridgeGroups)
            ? h.bridgeGroups.filter((g): g is number[] => Array.isArray(g))
            : [],
        );
      }
      if (h.description) setDescription(h.description);
      if (h.completionDate) {
        setCompletionDate(new Date(h.completionDate).toISOString().slice(0, 10));
      }
    });
  }, [correction, draft.hydrateFromDraft]);

  useEffect(() => {
    if (correction?.doctorParts?.length) {
      setDoctorParts(correction.doctorParts.map((part) => ({ partId: part.partId, quantity: part.quantity, name: part.name })));
    }
  }, [correction]);

  useEffect(() => {
    if (correction || !draftOrderId) return;
    const t = window.setTimeout(() => {
      void saveDraftFields({
        doctorId,
        patientName: patientName.trim() || "טיוטה",
        patientIdNumber: patientIdNumber.trim() || null,
        patientAge: patientAge ? parseInt(patientAge, 10) : null,
        patientGender: patientGender || null,
        shade: shade || null,
        materials,
        workTypes,
        splintTypeIds,
        selectedTeeth,
        bridgeGroups,
        description: description || null,
        completionDate: completionDate ? new Date(completionDate) : null,
      });
    }, 900);
    return () => window.clearTimeout(t);
  }, [
    draftOrderId,
    doctorId,
    patientName,
    patientIdNumber,
    patientAge,
    patientGender,
    shade,
    materials,
    workTypes,
    splintTypeIds,
    selectedTeeth,
    bridgeGroups,
    description,
    completionDate,
    saveDraftFields,
    correction,
  ]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (uploadRef.current?.hasFiles()) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  const resetForm = () => {
    setPatientName("");
    setPatientIdNumber("");
    setPatientAge("");
    setPatientGender("");
    setShade("");
    setMaterials([]);
    setWorkTypes([]);
    setDoctorParts([]);
    setSelectedTeeth([]);
    setDescription("");
    setCompletionDate("");
    setOtherWorkKind(null);
    setOtherWorkNotes("");
    setPricingMode("REGULAR");
    setAllInXType(null);
  };

  const saveOrder = async (): Promise<Order> => {
    if (uploadRef.current?.hasBlockingUploads()) {
      throw new Error("יש להמתין עד שכל הקבצים יסתיימו");
    }
    await uploadRef.current?.waitForUploads();
    const alreadyOnServer = uploadRef.current?.hasUploadedFiles() ?? false;
    let pending = uploadRef.current?.getPendingUploads() ?? [];
    if (pending.length === 0 && !alreadyOnServer) {
      pending = await loadPendingFromDraft(draftKey);
    }

    const payload = {
      doctorId,
      patientName: patientName.trim(),
      patientIdNumber: patientIdNumber.trim() || undefined,
      patientAge: patientAge ? parseInt(patientAge, 10) : undefined,
      patientGender: patientGender || undefined,
      shade: shade || undefined,
      materials,
      workTypes,
      splintTypeIds,
      selectedTeeth,
      bridgeGroups,
      description: description || undefined,
      completionDate: completionDate ? new Date(completionDate) : undefined,
      totalPrice: typeof pricing.finalPrice === "number" ? pricing.finalPrice : undefined,
      priceLines: pricing.lines,
      priceUnit: pricing.unitPrice,
      priceQuantity: pricing.quantity,
      calculatedPrice: pricing.calculatedPrice,
      priceManuallyEdited: pricing.priceManuallyEdited,
      pricingMode,
      allInXType: pricingMode === "ALL_IN_X" ? allInXType : null,
      pricePerJaw: pricing.pricePerJaw,
      jawCount: pricing.jawCount,
      otherWorkKind: pricingMode === "OTHER" ? otherWorkKind : null,
      otherWorkNotes: otherWorkNotes.trim() || null,
      doctorParts: orderNeedsDoctorParts({ materials, workTypes, allInXType, pricingMode })
        ? doctorParts.map(({ partId, quantity }) => ({ partId, quantity }))
        : [],
    };
    const order = correction
      ? (await apiPost<{ order: Order }>("/api/orders/approval", { action: "resubmit", orderId: correction.id, input: payload })).order
      : await draft.finalize(payload);

    if (!order?.id) {
      throw new Error("ההזמנה נשמרה ללא מזהה");
    }

    if (pending.length > 0) {
      await persistSlotUploads(order.id, pending, {
        askVersionMode: (fileName, existingName, existingVersion) =>
          uploadRef.current?.askVersionMode(fileName, existingName, existingVersion) ??
          Promise.resolve("new_version"),
      });
    }

    await uploadRef.current?.clear();
    await refresh();
    return order;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccess("");
    if (!patientName.trim()) {
      setError("יש למלא שם מטופל");
      return;
    }
    setSaving(true);
    try {
      const order = await saveOrder();
      setSuccess("ההזמנה נשמרה");
      resetForm();
      onCreated?.(order.serialNumber);
    } catch (err) {
      console.error("[doctor-order] submit failed", err);
      setError(err instanceof Error ? err.message : "שגיאה בשליחת ההזמנה");
      try {
        await refresh();
      } catch {
        /* ignore */
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="border-opal-gold/20">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Plus className="h-5 w-5 text-opal-gold" />
          הזמנה חדשה למעבדה
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid sm:grid-cols-4 gap-3">
            <div>
              <Label>שם המטופל *</Label>
              <Input value={patientName} onChange={(e) => setPatientName(e.target.value)} required />
            </div>
            <div>
              <Label>ת.ז מטופל</Label>
              <Input
                value={patientIdNumber}
                onChange={(e) => setPatientIdNumber(e.target.value)}
                inputMode="numeric"
                dir="ltr"
                maxLength={20}
                placeholder="אופציונלי"
              />
            </div>
            <div>
              <Label>גיל</Label>
              <Input type="number" value={patientAge} onChange={(e) => setPatientAge(e.target.value)} />
            </div>
            <div>
              <Label>מין</Label>
              <div className="mt-2 flex gap-3">
                {(["MALE", "FEMALE"] as Gender[]).map((g) => (
                  <label key={g} className="flex cursor-pointer items-center gap-1 text-sm">
                    <input
                      type="radio"
                      checked={patientGender === g}
                      onChange={() => setPatientGender(g)}
                      className="accent-opal-gold"
                    />
                    {GENDER_LABELS[g]}
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <Label>צבע Shade</Label>
              <ShadePicker value={shade} onChange={setShade} />
            </div>
            <div>
              <Label>תאריך סיום מבוקש</Label>
              <Input type="date" value={completionDate} onChange={(e) => setCompletionDate(e.target.value)} />
            </div>
          </div>

          <OrderPricePanel
            pricing={pricing}
            pricingMode={pricingMode}
            onPricingModeChange={handlePricingModeChange}
            doctorId={doctorId}
            otherWorkKind={otherWorkKind}
            onOtherWorkKindChange={setOtherWorkKind}
            otherWorkNotes={otherWorkNotes}
            onOtherWorkNotesChange={setOtherWorkNotes}
            allInXType={allInXType}
            onAllInXTypeChange={setAllInXType}
            allowFinalEdit={false}
          />

          {pricingMode === "REGULAR" && (
            <>
              <CatalogChipField
                category="MATERIAL"
                title="סוג חומר"
                catalog={orderCatalog}
                selected={materials}
                onToggle={toggleMaterial}
                onCatalogChanged={refreshQuiet}
              />
              <div className="space-y-2">
                <CatalogChipField
                  category="WORK_TYPE"
                  title="סוג עבודה"
                  catalog={orderCatalog}
                  selected={workTypes}
                  onToggle={toggleWorkType}
                  onCatalogChanged={refreshQuiet}
                />
                <div className="max-w-xs">
                  <SplintTypeSelect value={splintTypeIds} onChange={onSplintTypeChange} />
                </div>
              </div>
            </>
          )}

          <OrderDoctorPartsField
            materials={materials}
            workTypes={workTypes}
            allInXType={allInXType}
            pricingMode={pricingMode}
            value={doctorParts}
            onChange={setDoctorParts}
          />
          <div>
            <Label>מבנה שיניים</Label>
            <DentalChart
              selectedTeeth={selectedTeeth}
              onChange={setSelectedTeeth}
              bridgeGroups={bridgeGroups}
              onBridgeGroupsChange={setBridgeGroups}
              className="mt-1.5"
            />
          </div>

          <div>
            <Label>הערות / תיאור עבודה</Label>
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} />
          </div>

          <div>
            <Label>תמונות וסריקות</Label>
            <div className="mt-2">
              <OrderUploadTiles
                ref={uploadRef}
                draftKey={draftKey}
                orderId={correction?.id ?? draft.orderId ?? undefined}
                ensureOrderId={() => (correction ? Promise.resolve(correction.id) : draft.ensureDraft(doctorId))}
                onUploadStateChange={setUploadState}
              />
            </div>
          </div>

          {error && <p className="text-sm text-red-600">{error}</p>}
          {draft.error && <p className="text-sm text-amber-700">{draft.error}</p>}
          {success && <p className="text-sm text-emerald-700 font-medium">{success}</p>}
          <FmSaveUploadHint
            state={
              uploadState ?? {
                total: 0,
                queued: 0,
                uploading: 0,
                done: 0,
                error: 0,
                overallProgress: 0,
                isUploading: false,
                isComplete: true,
                hasBlocking: false,
                kindSummary: [],
              }
            }
            hasAnyFiles={hasUploadFiles}
          />

          <div className="flex flex-col sm:flex-row gap-2">
            <Button
              type="submit"
              className={cn(
                "flex-1",
                saveReady && hasUploadFiles && "bg-opal-gold hover:bg-opal-gold-dark text-white",
              )}
              size="lg"
              disabled={saving || !saveReady}
            >
              {saving ? "שומר הזמנה..." : correction ? "שליחה מחדש לאישור" : "שלח הזמנה למעבדה"}
            </Button>
            <TelegramOrderButton
              className="flex-1"
              disabled={saving || !saveReady}
              onClick={async () => {
                if (!patientName.trim()) {
                  setError("יש למלא שם מטופל");
                  return;
                }
                setSaving(true);
                setError("");
                try {
                  const savedPatient = patientName.trim();
                  const savedWork = workTypes;
                  const order = await saveOrder();
                  openTelegramOrderShare({
                    serialNumber: order.serialNumber,
                    patientName: savedPatient,
                    doctorName,
                    workTypes: savedWork,
                    orderId: order.id,
                  });
                  setSuccess("ההזמנה נשמרה");
                  resetForm();
                  onCreated?.(order.serialNumber);
                } catch (err) {
                  setError(err instanceof Error ? err.message : "שגיאה בשליחת ההזמנה");
                } finally {
                  setSaving(false);
                }
              }}
            />
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
