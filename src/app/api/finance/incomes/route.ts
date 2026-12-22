import { jsonError, jsonOk, parseJsonBody } from "@/lib/api/response";
import { requireSessionUser } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { financeFiltersFromUrl } from "@/lib/finance/finance-http";
import {
  assertFinanceAccess,
  createIncome,
  listIncomes,
  listLedgerReceipts,
  type IncomeInput,
} from "@/lib/services/finance.service";

/** Manual incomes + (separately) doctor ledger receipts, which are read-only here. */
export async function GET(request: Request) {
  try {
    const user = await requireSessionUser();
    await assertFinanceAccess(user, "FINANCE_INCOME_LIST");
    const filters = financeFiltersFromUrl(new URL(request.url));
    const [incomes, ledgerReceipts, doctors] = await Promise.all([
      listIncomes(filters),
      listLedgerReceipts(filters),
      prisma.doctor.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
    ]);
    return jsonOk({ incomes, ledgerReceipts, doctors });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireSessionUser();
    const body = await parseJsonBody<IncomeInput>(request);
    const income = await createIncome(user, body);
    return jsonOk({ income }, 201);
  } catch (error) {
    return jsonError(error);
  }
}
