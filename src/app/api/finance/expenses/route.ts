import { jsonError, jsonOk } from "@/lib/api/response";
import { requireSessionUser } from "@/lib/rbac";
import { attachmentFromForm, financeFiltersFromUrl, formText } from "@/lib/finance/finance-http";
import { assertFinanceAccess, createExpense, listCategories, listExpenses } from "@/lib/services/finance.service";

export async function GET(request: Request) {
  try {
    const user = await requireSessionUser();
    await assertFinanceAccess(user, "FINANCE_EXPENSE_LIST");
    const filters = financeFiltersFromUrl(new URL(request.url));
    const [expenses, categories] = await Promise.all([listExpenses(filters), listCategories()]);
    return jsonOk({ expenses, categories });
  } catch (error) {
    return jsonError(error);
  }
}

/** multipart: date, amount, categoryId, payee, paymentMethod, description, attachment (optional PDF/image). */
export async function POST(request: Request) {
  try {
    const user = await requireSessionUser();
    await assertFinanceAccess(user, "FINANCE_EXPENSE_CREATE");
    const form = await request.formData();
    const expense = await createExpense(
      user,
      {
        date: formText(form, "date"),
        amount: formText(form, "amount"),
        categoryId: formText(form, "categoryId"),
        payee: formText(form, "payee"),
        paymentMethod: formText(form, "paymentMethod"),
        description: formText(form, "description"),
      },
      await attachmentFromForm(form),
    );
    return jsonOk({ expense }, 201);
  } catch (error) {
    return jsonError(error);
  }
}
