/**
 * "כספים — הכנסות והוצאות": operational cash in / cash out.
 * Separate from doctor ledgers: ledger receipts (Payment.type = PAYMENT) are read here, never copied.
 */
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors/app-error";
import { writeAuditLog } from "@/lib/audit-log";
import { logForbiddenAttempt } from "@/lib/rbac";
import { canAccessFinance, canManageFinanceSettings } from "@/lib/permissions";
import { STORAGE_BUCKETS } from "@/lib/supabase/admin";
import { deleteFile, getSignedUrl, uploadFile } from "@/lib/supabase/storage";
import {
  FINANCE_ATTACHMENT_MAX_BYTES,
  FINANCE_ATTACHMENT_MIME,
  findLikelyLedgerDuplicate,
  isFinancePaymentMethod,
  parseFinanceAmount,
  summarizeFinance,
  type FinanceCategoryRow,
  type FinanceEntryStatus,
  type FinanceExpenseRow,
  type FinanceIncomeRow,
  type FinancePaymentMethod,
  type LedgerReceiptRow,
} from "@/lib/finance/finance-shared";
import type { User } from "@/lib/types";

export interface FinanceFilters {
  from?: Date;
  to?: Date;
  q?: string;
  status?: FinanceEntryStatus | "ALL";
  paymentMethod?: FinancePaymentMethod;
  doctorId?: string;
  categoryId?: string;
}

export interface FinanceAttachment {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
}

export async function assertFinanceAccess(user: User, action = "FINANCE_ACCESS"): Promise<void> {
  if (!canAccessFinance(user)) {
    await logForbiddenAttempt({ user, action, entityType: "finance" });
    throw new AppError("FORBIDDEN", "אין הרשאה לאזור הכספים", 403);
  }
}

async function assertFinanceAdmin(user: User, action: string): Promise<void> {
  if (!canManageFinanceSettings(user)) {
    await logForbiddenAttempt({ user, action, entityType: "finance" });
    throw new AppError("FORBIDDEN", "פעולה זו זמינה למנהל מערכת בלבד", 403);
  }
}

/** Admin/owner edit anything; explicitly-granted staff edit only entries they created. */
async function assertCanModifyEntry(user: User, createdByUserId: string, action: string): Promise<void> {
  if (canManageFinanceSettings(user) || createdByUserId === user.id) return;
  await logForbiddenAttempt({ user, action, entityType: "finance" });
  throw new AppError("FORBIDDEN", "ניתן לערוך / לבטל רק רשומות שיצרת. פנה למנהל המערכת.", 403);
}

function requireAmount(value: unknown): number {
  const amount = parseFinanceAmount(value);
  if (amount == null) throw new AppError("VALIDATION_ERROR", "סכום לא תקין (חיובי, עד 2 ספרות אחרי הנקודה)", 400);
  return amount;
}

function requireDate(value: unknown): Date {
  const date = value instanceof Date ? value : typeof value === "string" ? new Date(value) : new Date(NaN);
  if (Number.isNaN(date.getTime())) throw new AppError("VALIDATION_ERROR", "תאריך לא תקין", 400);
  const year = date.getFullYear();
  if (year < 2000 || year > 2100) throw new AppError("VALIDATION_ERROR", "תאריך מחוץ לטווח", 400);
  return date;
}

function requireMethod(value: unknown): FinancePaymentMethod {
  if (!isFinancePaymentMethod(value)) throw new AppError("VALIDATION_ERROR", "אמצעי תשלום לא תקין", 400);
  return value;
}

function cleanText(value: unknown, max = 500): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim();
  return t ? t.slice(0, max) : null;
}

function dateRange(filters: FinanceFilters): Prisma.DateTimeFilter | undefined {
  if (!filters.from && !filters.to) return undefined;
  return { ...(filters.from ? { gte: filters.from } : {}), ...(filters.to ? { lte: filters.to } : {}) };
}

async function userNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const rows = await prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name]));
}

// ---------- Incomes ----------

const incomeInclude = {
  doctor: { select: { name: true } },
  order: { select: { serialNumber: true } },
} satisfies Prisma.FinanceIncomeInclude;

type IncomeWithRelations = Prisma.FinanceIncomeGetPayload<{ include: typeof incomeInclude }>;

function mapIncome(row: IncomeWithRelations, names: Map<string, string>): FinanceIncomeRow {
  return {
    id: row.id,
    date: row.date,
    amount: row.amount,
    source: row.source,
    paymentMethod: row.paymentMethod,
    notes: row.notes,
    doctorId: row.doctorId,
    doctorName: row.doctor?.name ?? null,
    orderId: row.orderId,
    orderSerial: row.order?.serialNumber ?? null,
    status: row.status,
    cancelReason: row.cancelReason,
    createdByUserId: row.createdByUserId,
    createdByName: names.get(row.createdByUserId) ?? null,
    createdAt: row.createdAt,
  };
}

export async function listIncomes(filters: FinanceFilters): Promise<FinanceIncomeRow[]> {
  const q = filters.q?.trim();
  const rows = await prisma.financeIncome.findMany({
    where: {
      date: dateRange(filters),
      ...(filters.status && filters.status !== "ALL" ? { status: filters.status } : {}),
      ...(filters.paymentMethod ? { paymentMethod: filters.paymentMethod } : {}),
      ...(filters.doctorId ? { doctorId: filters.doctorId } : {}),
      ...(q
        ? {
            OR: [
              { source: { contains: q, mode: "insensitive" } },
              { notes: { contains: q, mode: "insensitive" } },
              { doctor: { name: { contains: q, mode: "insensitive" } } },
              { order: { serialNumber: { contains: q, mode: "insensitive" } } },
            ],
          }
        : {}),
    },
    include: incomeInclude,
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    take: 2000,
  });
  const names = await userNames(rows.map((r) => r.createdByUserId));
  return rows.map((r) => mapIncome(r, names));
}

export interface IncomeInput {
  date: unknown;
  amount: unknown;
  source: unknown;
  paymentMethod: unknown;
  notes?: unknown;
  doctorId?: unknown;
  orderId?: unknown;
  /** Alternative to orderId — the order's serial number (e.g. OP26-1234). */
  orderSerial?: unknown;
  /** User saw the "looks like a ledger payment" warning and confirmed it is a different income. */
  confirmNotDuplicate?: boolean;
}

async function normalizeIncome(input: IncomeInput) {
  const source = cleanText(input.source, 200);
  if (!source) throw new AppError("VALIDATION_ERROR", "יש להזין מקור הכנסה", 400);
  let doctorId = cleanText(input.doctorId, 64);
  let orderId = cleanText(input.orderId, 64);
  const orderSerial = cleanText(input.orderSerial, 40);
  if (!orderId && orderSerial) {
    const bySerial = await prisma.order.findFirst({
      where: { serialNumber: { equals: orderSerial, mode: "insensitive" } },
      select: { id: true },
    });
    if (!bySerial) throw new AppError("VALIDATION_ERROR", `הזמנה ${orderSerial} לא נמצאה`, 400);
    orderId = bySerial.id;
  }
  if (orderId) {
    const order = await prisma.order.findUnique({ where: { id: orderId }, select: { doctorId: true } });
    if (!order) throw new AppError("VALIDATION_ERROR", "ההזמנה לא נמצאה", 400);
    if (doctorId && order.doctorId && order.doctorId !== doctorId) {
      throw new AppError("VALIDATION_ERROR", "ההזמנה שייכת לרופא אחר", 400);
    }
    doctorId = doctorId ?? order.doctorId ?? null;
  }
  if (doctorId) {
    const doctor = await prisma.doctor.findUnique({ where: { id: doctorId }, select: { id: true } });
    if (!doctor) throw new AppError("VALIDATION_ERROR", "הרופא לא נמצא", 400);
  }
  return {
    date: requireDate(input.date),
    amount: requireAmount(input.amount),
    source,
    paymentMethod: requireMethod(input.paymentMethod),
    notes: cleanText(input.notes, 1000),
    doctorId,
    orderId,
  };
}

async function assertNotLedgerDuplicate(
  data: { doctorId: string | null; amount: number; date: Date },
  confirmed: boolean | undefined,
) {
  if (!data.doctorId || confirmed) return;
  const window = 3 * 24 * 60 * 60 * 1000;
  const receipts = await listLedgerReceipts({
    from: new Date(data.date.getTime() - window),
    to: new Date(data.date.getTime() + window),
    doctorId: data.doctorId,
  });
  const dup = findLikelyLedgerDuplicate(data, receipts);
  if (dup) {
    throw new AppError(
      "CONFLICT",
      `נמצא תשלום זהה מרופא זה בכרטסת (${dup.amount.toLocaleString("he-IL")} ₪). תשלומי כרטסת כבר נכללים בדוח — אין לרשום אותם פעמיים.`,
      409,
      { code: "LIKELY_LEDGER_DUPLICATE", ledgerPaymentId: dup.id },
    );
  }
}

export async function createIncome(user: User, input: IncomeInput): Promise<FinanceIncomeRow> {
  await assertFinanceAccess(user, "FINANCE_INCOME_CREATE");
  const data = await normalizeIncome(input);
  await assertNotLedgerDuplicate(data, input.confirmNotDuplicate);
  const row = await prisma.financeIncome.create({
    data: { ...data, createdByUserId: user.id },
    include: incomeInclude,
  });
  await writeAuditLog({
    userId: user.id,
    action: "FINANCE_INCOME_CREATE",
    entityType: "FinanceIncome",
    entityId: row.id,
    details: { amount: row.amount, date: row.date.toISOString(), method: row.paymentMethod, doctorId: row.doctorId, orderId: row.orderId, confirmedNotDuplicate: Boolean(input.confirmNotDuplicate) },
  });
  return mapIncome(row, new Map([[user.id, user.name]]));
}

export async function updateIncome(user: User, id: string, input: IncomeInput): Promise<FinanceIncomeRow> {
  await assertFinanceAccess(user, "FINANCE_INCOME_UPDATE");
  const existing = await prisma.financeIncome.findUnique({ where: { id } });
  if (!existing) throw new AppError("NOT_FOUND", "ההכנסה לא נמצאה", 404);
  await assertCanModifyEntry(user, existing.createdByUserId, "FINANCE_INCOME_UPDATE");
  if (existing.status !== "ACTIVE") throw new AppError("CONFLICT", "לא ניתן לערוך הכנסה מבוטלת", 409);
  const data = await normalizeIncome(input);
  const relinked = data.doctorId !== existing.doctorId || data.amount !== existing.amount;
  if (relinked) await assertNotLedgerDuplicate(data, input.confirmNotDuplicate);
  const row = await prisma.financeIncome.update({
    where: { id },
    data: { ...data, updatedByUserId: user.id },
    include: incomeInclude,
  });
  await writeAuditLog({
    userId: user.id,
    action: "FINANCE_INCOME_UPDATE",
    entityType: "FinanceIncome",
    entityId: id,
    details: {
      before: { amount: existing.amount, date: existing.date.toISOString(), method: existing.paymentMethod, doctorId: existing.doctorId, orderId: existing.orderId },
      after: { amount: row.amount, date: row.date.toISOString(), method: row.paymentMethod, doctorId: row.doctorId, orderId: row.orderId },
    },
  });
  const names = await userNames([row.createdByUserId]);
  return mapIncome(row, names);
}

export async function cancelIncome(user: User, id: string, reason: unknown): Promise<void> {
  await assertFinanceAccess(user, "FINANCE_INCOME_CANCEL");
  const existing = await prisma.financeIncome.findUnique({ where: { id } });
  if (!existing) throw new AppError("NOT_FOUND", "ההכנסה לא נמצאה", 404);
  await assertCanModifyEntry(user, existing.createdByUserId, "FINANCE_INCOME_CANCEL");
  const cancelReason = cleanText(reason, 500);
  if (!cancelReason) throw new AppError("VALIDATION_ERROR", "יש לציין סיבת ביטול", 400);
  const result = await prisma.financeIncome.updateMany({
    where: { id, status: "ACTIVE" },
    data: { status: "CANCELLED", cancelledAt: new Date(), cancelledByUserId: user.id, cancelReason, updatedByUserId: user.id },
  });
  if (result.count === 0) throw new AppError("CONFLICT", "ההכנסה כבר בוטלה", 409);
  await writeAuditLog({
    userId: user.id,
    action: "FINANCE_INCOME_CANCEL",
    entityType: "FinanceIncome",
    entityId: id,
    details: { amount: existing.amount, reason: cancelReason },
  });
}

// ---------- Ledger receipts (read-only) ----------

export async function listLedgerReceipts(filters: FinanceFilters): Promise<LedgerReceiptRow[]> {
  const range = dateRange(filters);
  const rows = await prisma.payment.findMany({
    where: {
      type: "PAYMENT",
      doctorId: filters.doctorId ? filters.doctorId : { not: null },
      ...(range
        ? { OR: [{ paidAt: range }, { paidAt: null, createdAt: range }] }
        : {}),
    },
    include: { doctor: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: 5000,
  });
  return rows.map((p) => ({
    id: p.id,
    date: p.paidAt ?? p.createdAt,
    amount: p.amount,
    doctorId: p.doctorId,
    doctorName: p.doctor?.name ?? null,
    paymentMethod: p.paymentMethod,
    description: p.description,
    referenceNumber: p.referenceNumber,
  }));
}

// ---------- Expense categories ----------

export async function listCategories(): Promise<FinanceCategoryRow[]> {
  const rows = await prisma.financeExpenseCategory.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
  return rows.map((r) => ({ id: r.id, name: r.name, isActive: r.isActive, sortOrder: r.sortOrder }));
}

export async function createCategory(user: User, input: { name: unknown; sortOrder?: unknown }): Promise<FinanceCategoryRow> {
  await assertFinanceAccess(user, "FINANCE_CATEGORY_CREATE");
  await assertFinanceAdmin(user, "FINANCE_CATEGORY_CREATE");
  const name = cleanText(input.name, 80);
  if (!name) throw new AppError("VALIDATION_ERROR", "יש להזין שם קטגוריה", 400);
  const exists = await prisma.financeExpenseCategory.findFirst({ where: { name: { equals: name, mode: "insensitive" } } });
  if (exists) throw new AppError("CONFLICT", "קטגוריה בשם זה כבר קיימת", 409);
  const sortOrder = Number.isInteger(input.sortOrder) ? Number(input.sortOrder) : 0;
  const row = await prisma.financeExpenseCategory.create({ data: { name, sortOrder } });
  await writeAuditLog({ userId: user.id, action: "FINANCE_CATEGORY_CREATE", entityType: "FinanceExpenseCategory", entityId: row.id, details: { name } });
  return { id: row.id, name: row.name, isActive: row.isActive, sortOrder: row.sortOrder };
}

export async function updateCategory(
  user: User,
  id: string,
  input: { name?: unknown; isActive?: unknown; sortOrder?: unknown },
): Promise<FinanceCategoryRow> {
  await assertFinanceAccess(user, "FINANCE_CATEGORY_UPDATE");
  await assertFinanceAdmin(user, "FINANCE_CATEGORY_UPDATE");
  const existing = await prisma.financeExpenseCategory.findUnique({ where: { id } });
  if (!existing) throw new AppError("NOT_FOUND", "הקטגוריה לא נמצאה", 404);
  const data: Prisma.FinanceExpenseCategoryUpdateInput = {};
  if (input.name !== undefined) {
    const name = cleanText(input.name, 80);
    if (!name) throw new AppError("VALIDATION_ERROR", "יש להזין שם קטגוריה", 400);
    const clash = await prisma.financeExpenseCategory.findFirst({
      where: { id: { not: id }, name: { equals: name, mode: "insensitive" } },
    });
    if (clash) throw new AppError("CONFLICT", "קטגוריה בשם זה כבר קיימת", 409);
    data.name = name;
  }
  if (typeof input.isActive === "boolean") data.isActive = input.isActive;
  if (Number.isInteger(input.sortOrder)) data.sortOrder = Number(input.sortOrder);
  const row = await prisma.financeExpenseCategory.update({ where: { id }, data });
  await writeAuditLog({
    userId: user.id,
    action: "FINANCE_CATEGORY_UPDATE",
    entityType: "FinanceExpenseCategory",
    entityId: id,
    details: { before: { name: existing.name, isActive: existing.isActive }, after: { name: row.name, isActive: row.isActive } },
  });
  return { id: row.id, name: row.name, isActive: row.isActive, sortOrder: row.sortOrder };
}

// ---------- Expenses ----------

const expenseInclude = { category: { select: { name: true } } } satisfies Prisma.FinanceExpenseInclude;
type ExpenseWithCategory = Prisma.FinanceExpenseGetPayload<{ include: typeof expenseInclude }>;

async function mapExpense(row: ExpenseWithCategory, names: Map<string, string>): Promise<FinanceExpenseRow> {
  return {
    id: row.id,
    date: row.date,
    amount: row.amount,
    categoryId: row.categoryId,
    categoryName: row.category.name,
    payee: row.payee,
    paymentMethod: row.paymentMethod,
    description: row.description,
    attachmentName: row.attachmentName,
    attachmentUrl: row.attachmentPath
      ? await getSignedUrl(STORAGE_BUCKETS.ORDER_FILES, row.attachmentPath).catch(() => null)
      : null,
    status: row.status,
    cancelReason: row.cancelReason,
    createdByUserId: row.createdByUserId,
    createdByName: names.get(row.createdByUserId) ?? null,
    createdAt: row.createdAt,
  };
}

export async function listExpenses(filters: FinanceFilters, opts: { signAttachments?: boolean } = {}): Promise<FinanceExpenseRow[]> {
  const q = filters.q?.trim();
  const rows = await prisma.financeExpense.findMany({
    where: {
      date: dateRange(filters),
      ...(filters.status && filters.status !== "ALL" ? { status: filters.status } : {}),
      ...(filters.paymentMethod ? { paymentMethod: filters.paymentMethod } : {}),
      ...(filters.categoryId ? { categoryId: filters.categoryId } : {}),
      ...(q
        ? {
            OR: [
              { payee: { contains: q, mode: "insensitive" } },
              { description: { contains: q, mode: "insensitive" } },
              { category: { name: { contains: q, mode: "insensitive" } } },
            ],
          }
        : {}),
    },
    include: expenseInclude,
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    take: 2000,
  });
  const names = await userNames(rows.map((r) => r.createdByUserId));
  if (opts.signAttachments === false) {
    return Promise.all(rows.map((r) => mapExpense({ ...r, attachmentPath: null }, names)));
  }
  return Promise.all(rows.map((r) => mapExpense(r, names)));
}

export interface ExpenseInput {
  date: unknown;
  amount: unknown;
  categoryId: unknown;
  payee?: unknown;
  paymentMethod: unknown;
  description?: unknown;
  removeAttachment?: boolean;
}

async function normalizeExpense(input: ExpenseInput) {
  const categoryId = cleanText(input.categoryId, 64);
  if (!categoryId) throw new AppError("VALIDATION_ERROR", "יש לבחור קטגוריה", 400);
  const category = await prisma.financeExpenseCategory.findUnique({ where: { id: categoryId } });
  if (!category) throw new AppError("VALIDATION_ERROR", "הקטגוריה לא נמצאה", 400);
  return {
    date: requireDate(input.date),
    amount: requireAmount(input.amount),
    categoryId,
    categoryActive: category.isActive,
    payee: cleanText(input.payee, 200),
    paymentMethod: requireMethod(input.paymentMethod),
    description: cleanText(input.description, 1000),
  };
}

function validateAttachment(file: FinanceAttachment) {
  if (file.buffer.byteLength === 0) throw new AppError("VALIDATION_ERROR", "הקובץ ריק", 400);
  if (file.buffer.byteLength > FINANCE_ATTACHMENT_MAX_BYTES) {
    throw new AppError("VALIDATION_ERROR", "הקובץ גדול מדי (עד 10MB)", 400);
  }
  if (!FINANCE_ATTACHMENT_MIME.includes(file.mimeType)) {
    throw new AppError("VALIDATION_ERROR", "ניתן לצרף PDF או תמונה בלבד", 400);
  }
}

function attachmentPath(expenseId: string, file: FinanceAttachment) {
  const ext = (file.fileName.split(".").pop() ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "bin";
  return `Finance/expenses/${expenseId}/${Date.now()}-${randomUUID().slice(0, 8)}.${ext}`;
}

export async function createExpense(user: User, input: ExpenseInput, file?: FinanceAttachment | null): Promise<FinanceExpenseRow> {
  await assertFinanceAccess(user, "FINANCE_EXPENSE_CREATE");
  const { categoryActive, ...data } = await normalizeExpense(input);
  if (!categoryActive) throw new AppError("VALIDATION_ERROR", "הקטגוריה אינה פעילה", 400);
  if (file) validateAttachment(file);

  const id = randomUUID().replace(/-/g, "");
  let path: string | null = null;
  if (file) {
    path = attachmentPath(id, file);
    await uploadFile(STORAGE_BUCKETS.ORDER_FILES, path, file.buffer, file.mimeType);
  }
  try {
    const row = await prisma.financeExpense.create({
      data: {
        id,
        ...data,
        attachmentPath: path,
        attachmentName: file ? file.fileName.slice(0, 200) : null,
        attachmentMime: file ? file.mimeType : null,
        createdByUserId: user.id,
      },
      include: expenseInclude,
    });
    await writeAuditLog({
      userId: user.id,
      action: "FINANCE_EXPENSE_CREATE",
      entityType: "FinanceExpense",
      entityId: row.id,
      details: { amount: row.amount, date: row.date.toISOString(), categoryId: row.categoryId, method: row.paymentMethod, hasAttachment: Boolean(path) },
    });
    return mapExpense(row, new Map([[user.id, user.name]]));
  } catch (error) {
    if (path) await deleteFile(STORAGE_BUCKETS.ORDER_FILES, path).catch(() => undefined);
    throw error;
  }
}

export async function updateExpense(
  user: User,
  id: string,
  input: ExpenseInput,
  file?: FinanceAttachment | null,
): Promise<FinanceExpenseRow> {
  await assertFinanceAccess(user, "FINANCE_EXPENSE_UPDATE");
  const existing = await prisma.financeExpense.findUnique({ where: { id } });
  if (!existing) throw new AppError("NOT_FOUND", "ההוצאה לא נמצאה", 404);
  await assertCanModifyEntry(user, existing.createdByUserId, "FINANCE_EXPENSE_UPDATE");
  if (existing.status !== "ACTIVE") throw new AppError("CONFLICT", "לא ניתן לערוך הוצאה מבוטלת", 409);
  const { categoryActive, ...data } = await normalizeExpense(input);
  if (!categoryActive && data.categoryId !== existing.categoryId) {
    throw new AppError("VALIDATION_ERROR", "הקטגוריה אינה פעילה", 400);
  }
  if (file) validateAttachment(file);

  let newPath: string | null = null;
  if (file) {
    newPath = attachmentPath(id, file);
    await uploadFile(STORAGE_BUCKETS.ORDER_FILES, newPath, file.buffer, file.mimeType);
  }
  const attachmentData = file
    ? { attachmentPath: newPath, attachmentName: file.fileName.slice(0, 200), attachmentMime: file.mimeType }
    : input.removeAttachment
      ? { attachmentPath: null, attachmentName: null, attachmentMime: null }
      : {};
  let row: ExpenseWithCategory;
  try {
    row = await prisma.financeExpense.update({
      where: { id },
      data: { ...data, ...attachmentData, updatedByUserId: user.id },
      include: expenseInclude,
    });
  } catch (error) {
    if (newPath) await deleteFile(STORAGE_BUCKETS.ORDER_FILES, newPath).catch(() => undefined);
    throw error;
  }
  // Old receipt files are kept in storage (audit trail); only the reference changes.
  await writeAuditLog({
    userId: user.id,
    action: "FINANCE_EXPENSE_UPDATE",
    entityType: "FinanceExpense",
    entityId: id,
    details: {
      before: { amount: existing.amount, date: existing.date.toISOString(), categoryId: existing.categoryId, method: existing.paymentMethod, attachmentPath: existing.attachmentPath },
      after: { amount: row.amount, date: row.date.toISOString(), categoryId: row.categoryId, method: row.paymentMethod, attachmentPath: row.attachmentPath },
    },
  });
  const names = await userNames([row.createdByUserId]);
  return mapExpense(row, names);
}

export async function cancelExpense(user: User, id: string, reason: unknown): Promise<void> {
  await assertFinanceAccess(user, "FINANCE_EXPENSE_CANCEL");
  const existing = await prisma.financeExpense.findUnique({ where: { id } });
  if (!existing) throw new AppError("NOT_FOUND", "ההוצאה לא נמצאה", 404);
  await assertCanModifyEntry(user, existing.createdByUserId, "FINANCE_EXPENSE_CANCEL");
  const cancelReason = cleanText(reason, 500);
  if (!cancelReason) throw new AppError("VALIDATION_ERROR", "יש לציין סיבת ביטול", 400);
  const result = await prisma.financeExpense.updateMany({
    where: { id, status: "ACTIVE" },
    data: { status: "CANCELLED", cancelledAt: new Date(), cancelledByUserId: user.id, cancelReason, updatedByUserId: user.id },
  });
  if (result.count === 0) throw new AppError("CONFLICT", "ההוצאה כבר בוטלה", 409);
  await writeAuditLog({
    userId: user.id,
    action: "FINANCE_EXPENSE_CANCEL",
    entityType: "FinanceExpense",
    entityId: id,
    details: { amount: existing.amount, reason: cancelReason },
  });
}

// ---------- Report ----------

export async function buildFinanceReport(filters: Pick<FinanceFilters, "from" | "to" | "categoryId">) {
  const [incomes, expenses, ledgerReceipts] = await Promise.all([
    listIncomes({ from: filters.from, to: filters.to, status: "ACTIVE" }),
    listExpenses({ from: filters.from, to: filters.to, status: "ACTIVE", categoryId: filters.categoryId }, { signAttachments: false }),
    listLedgerReceipts({ from: filters.from, to: filters.to }),
  ]);
  return {
    summary: summarizeFinance({ incomes, expenses, ledgerReceipts }),
    incomes,
    expenses,
    ledgerReceipts,
  };
}
