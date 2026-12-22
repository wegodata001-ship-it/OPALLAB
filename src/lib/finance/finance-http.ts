import { AppError } from "@/lib/errors/app-error";
import { isFinancePaymentMethod } from "@/lib/finance/finance-shared";
import type { FinanceAttachment, FinanceFilters } from "@/lib/services/finance.service";

function parseDate(value: string | null, endOfDay: boolean): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new AppError("VALIDATION_ERROR", "תאריך לא תקין", 400);
  if (value.length === 10 && endOfDay) return new Date(date.getTime() + 24 * 60 * 60 * 1000 - 1);
  return date;
}

export function financeFiltersFromUrl(url: URL): FinanceFilters {
  const p = url.searchParams;
  const status = p.get("status");
  const method = p.get("method");
  return {
    from: parseDate(p.get("from"), false),
    to: parseDate(p.get("to"), true),
    q: p.get("q")?.slice(0, 100) || undefined,
    status: status === "ACTIVE" || status === "CANCELLED" || status === "ALL" ? status : "ACTIVE",
    paymentMethod: isFinancePaymentMethod(method) ? method : undefined,
    doctorId: p.get("doctorId") || undefined,
    categoryId: p.get("categoryId") || undefined,
  };
}

export async function attachmentFromForm(form: FormData): Promise<FinanceAttachment | null> {
  const file = form.get("attachment");
  if (!(file instanceof File) || file.size === 0) return null;
  return {
    buffer: Buffer.from(await file.arrayBuffer()),
    mimeType: file.type || "application/octet-stream",
    fileName: file.name || "receipt",
  };
}

export function formText(form: FormData, key: string): string | undefined {
  const v = form.get(key);
  return typeof v === "string" ? v : undefined;
}
