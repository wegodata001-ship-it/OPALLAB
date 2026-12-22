import { jsonError, jsonOk, parseJsonBody } from "@/lib/api/response";
import { requireSessionUser } from "@/lib/rbac";
import { attachmentFromForm, formText } from "@/lib/finance/finance-http";
import { assertFinanceAccess, cancelExpense, updateExpense } from "@/lib/services/finance.service";

/** Edit (multipart, optional new attachment / removeAttachment=1). */
export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireSessionUser();
    await assertFinanceAccess(user, "FINANCE_EXPENSE_UPDATE");
    const { id } = await context.params;
    const form = await request.formData();
    const expense = await updateExpense(
      user,
      id,
      {
        date: formText(form, "date"),
        amount: formText(form, "amount"),
        categoryId: formText(form, "categoryId"),
        payee: formText(form, "payee"),
        paymentMethod: formText(form, "paymentMethod"),
        description: formText(form, "description"),
        removeAttachment: formText(form, "removeAttachment") === "1",
      },
      await attachmentFromForm(form),
    );
    return jsonOk({ expense });
  } catch (error) {
    return jsonError(error);
  }
}

/** Body: `{ action: "cancel", reason }`. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    const body = await parseJsonBody<{ action?: string; reason?: string }>(request);
    if (body.action !== "cancel") return jsonOk({ ok: false });
    await cancelExpense(user, id, body.reason);
    return jsonOk({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
