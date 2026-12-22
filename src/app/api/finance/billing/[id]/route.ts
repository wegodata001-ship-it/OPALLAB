import { jsonError, jsonOk, parseJsonBody } from "@/lib/api/response";
import { AppError } from "@/lib/errors/app-error";
import { requireSessionUser } from "@/lib/rbac";
import { assertFinanceAccess } from "@/lib/services/finance.service";
import { cancelBillingDocument, confirmBillingPayment, recordExternalIssue } from "@/lib/services/billing.service";

/** Body `action`: "confirmPayment" | "recordIssue" | "cancel". */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireSessionUser();
    await assertFinanceAccess(user, "BILLING_DOCUMENT_UPDATE");
    const { id } = await context.params;
    const body = await parseJsonBody<{
      action?: string;
      paymentMethod?: string;
      paidAt?: string;
      linkLedgerPaymentId?: string;
      externalDocNumber?: string;
      reason?: string;
    }>(request);
    switch (body.action) {
      case "confirmPayment":
        return jsonOk({ document: await confirmBillingPayment(user, id, body) });
      case "recordIssue":
        return jsonOk({ document: await recordExternalIssue(user, id, body) });
      case "cancel":
        await cancelBillingDocument(user, id, body.reason);
        return jsonOk({ ok: true });
      default:
        throw new AppError("VALIDATION_ERROR", "פעולה לא מוכרת", 400);
    }
  } catch (error) {
    return jsonError(error);
  }
}
