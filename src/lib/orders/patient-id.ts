import { AppError } from "@/lib/errors/app-error";

export const PATIENT_ID_MAX_LENGTH = 20;

/**
 * Normalize a patient national ID (ת.ז) for storage. Kept as text so leading zeros survive.
 * Spaces and dashes are stripped; empty → null. `undefined` means "not provided" (keep existing).
 */
export function normalizePatientIdNumber(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const cleaned = String(value).replace(/[\s-]+/g, "").trim();
  if (!cleaned) return null;
  if (cleaned.length > PATIENT_ID_MAX_LENGTH || !/^[\p{L}\p{N}]+$/u.test(cleaned)) {
    throw new AppError("VALIDATION_ERROR", "ת.ז מטופל יכולה להכיל ספרות ואותיות בלבד (עד 20 תווים)", 400);
  }
  return cleaned;
}

/** Order description line: "שם המטופל / ת.ז מטופל" — name only when the ID is missing or hidden. */
export function formatPatientDisplay(patient: { name?: string | null; idNumber?: string | null } | null | undefined): string {
  const name = patient?.name?.trim() || "—";
  const id = patient?.idNumber?.trim();
  return id ? `${name} / ${id}` : name;
}
