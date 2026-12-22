import { jsonError, jsonOk, parseJsonBody } from "@/lib/api/response";
import { requireSessionUser } from "@/lib/rbac";
import { financeFiltersFromUrl } from "@/lib/finance/finance-http";
import { assertFinanceAccess } from "@/lib/services/finance.service";
import {
  awaitingPaymentTotal,
  createBillingDocument,
  getBillingDraft,
  listBillingDocuments,
  listBillingQueue,
  type CreateBillingInput,
} from "@/lib/services/billing.service";

/** `?orderId=` → draft for the billing dialog; otherwise the queue + documents. */
export async function GET(request: Request) {
  try {
    const user = await requireSessionUser();
    await assertFinanceAccess(user, "BILLING_LIST");
    const url = new URL(request.url);
    const orderId = url.searchParams.get("orderId");
    if (orderId) return jsonOk({ draft: await getBillingDraft(orderId) });
    const { from, to, status } = financeFiltersFromUrl(url);
    const [queue, documents, awaiting] = await Promise.all([
      listBillingQueue(),
      listBillingDocuments({ from, to, status }),
      awaitingPaymentTotal(),
    ]);
    return jsonOk({ queue, documents, awaiting });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireSessionUser();
    await assertFinanceAccess(user, "BILLING_DOCUMENT_CREATE");
    const body = await parseJsonBody<CreateBillingInput>(request);
    return jsonOk({ document: await createBillingDocument(user, body) }, 201);
  } catch (error) {
    return jsonError(error);
  }
}
