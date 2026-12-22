import { jsonError, jsonOk } from "@/lib/api/response";
import { requireSessionUser } from "@/lib/rbac";
import { writeAuditLog } from "@/lib/audit-log";
import { prisma } from "@/lib/prisma";
import { financeFiltersFromUrl } from "@/lib/finance/finance-http";
import { renderFinancePdf, renderFinanceWorkbook } from "@/lib/finance/finance-report-export";
import { assertFinanceAccess, buildFinanceReport } from "@/lib/services/finance.service";

export async function GET(request: Request) {
  try {
    const user = await requireSessionUser();
    await assertFinanceAccess(user, "FINANCE_REPORT");
    const url = new URL(request.url);
    const { from, to, categoryId } = financeFiltersFromUrl(url);
    const report = await buildFinanceReport({ from, to, categoryId });
    const format = url.searchParams.get("format");
    if (format === "pdf" || format === "xlsx") {
      const category = categoryId
        ? await prisma.financeExpenseCategory.findUnique({ where: { id: categoryId }, select: { name: true } })
        : null;
      const meta = { from, to, categoryName: category?.name ?? null };
      const body = format === "pdf" ? await renderFinancePdf(report, meta) : await renderFinanceWorkbook(report, meta);
      await writeAuditLog({
        userId: user.id,
        action: "FINANCE_REPORT_EXPORT",
        entityType: "finance",
        entityId: format,
        details: { format, from: from?.toISOString() ?? null, to: to?.toISOString() ?? null, categoryId: categoryId ?? null },
      });
      return new Response(new Uint8Array(body), {
        headers: {
          "Content-Type": format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="opal-finance-report.${format}"`,
          "Cache-Control": "no-store",
        },
      });
    }
    return jsonOk({ summary: report.summary });
  } catch (error) {
    return jsonError(error);
  }
}
