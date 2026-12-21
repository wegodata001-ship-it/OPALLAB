import { appDataService } from "@/lib/services/app-data.service";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/api/response";
import { requireSessionUser } from "@/lib/rbac";
import { AppError } from "@/lib/errors/app-error";
import type { ProductionPickCategory } from "@/lib/types";

export async function PUT(request: Request) {
  try {
    const user = await requireSessionUser();
    const body = await parseJsonBody<{
      orderId?: string;
      kind?: ProductionPickCategory;
      optionId?: string | null;
      label?: string | null;
    }>(request);
    if (!body.orderId || !body.kind) throw new AppError("VALIDATION_ERROR", "חסרים פרטי הזמנה או סוג בחירה", 400);
    const selection = await appDataService.setProductionSelection(user, {
      orderId: body.orderId,
      kind: body.kind,
      optionId: body.optionId ?? null,
      label: body.label ?? null,
    });
    return jsonOk({ selection });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const user = await requireSessionUser();
    const url = new URL(request.url);
    const orderId = url.searchParams.get("orderId");
    const kind = url.searchParams.get("kind") as ProductionPickCategory | null;
    if (!orderId || !kind) throw new AppError("VALIDATION_ERROR", "חסרים פרטי הזמנה או סוג בחירה", 400);
    await appDataService.clearProductionSelection(user, { orderId, kind });
    return jsonOk({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
