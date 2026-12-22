import { jsonError, parseJsonBody } from "@/lib/api/response";
import { AppError } from "@/lib/errors/app-error";
import { canAccessModule, isDoctorPortalUser } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { logForbiddenAttempt, requireSessionUser } from "@/lib/rbac";
import { parseLedgerPeriod } from "@/lib/portal/doctor-ledger";
import { createDoctorLedgerPdf, doctorLedgerFilename } from "@/lib/portal/doctor-ledger-pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Read-only statement from existing ledger rows; never creates charges or receipts. */
export async function POST(request: Request) {
  try {
    const user = await requireSessionUser();
    const body = await parseJsonBody<{ doctorId?: string; year?: number | string; month?: number | string | null }>(request);
    const requested = body.doctorId?.trim() || null;
    let doctorId: string;
    if (isDoctorPortalUser(user)) {
      const own = await prisma.doctor.findUnique({ where: { userId: user.id }, select: { id: true } });
      if (!own || (requested && requested !== own.id)) {
        await logForbiddenAttempt({ user, action: "DOCTOR_LEDGER_PDF", entityType: "Doctor", entityId: requested ?? undefined });
        throw new AppError("FORBIDDEN", "אין הרשאה לכרטסת זו", 403);
      }
      doctorId = own.id;
    } else {
      if (!canAccessModule(user, "accounts")) throw new AppError("FORBIDDEN", "אין הרשאה לכרטסות", 403);
      if (!requested) throw new AppError("VALIDATION_ERROR", "יש לבחור רופא", 400);
      doctorId = requested;
    }

    const period = parseLedgerPeriod(body.year == null ? null : String(body.year), body.month == null ? null : String(body.month));
    if (!period) throw new AppError("VALIDATION_ERROR", "תקופה לא תקינה", 400);

    const doctor = await prisma.doctor.findUnique({ where: { id: doctorId }, select: { name: true, clinic: true, address: true, balance: true } });
    if (!doctor) throw new AppError("NOT_FOUND", "רופא לא נמצא", 404);
    const rows = await prisma.payment.findMany({
      where: { doctorId, type: { in: ["PAYMENT", "CHARGE", "ADJUSTMENT"] } },
      orderBy: { createdAt: "desc" },
      select: { id: true, type: true, amount: true, createdAt: true, serialNumber: true, patientName: true, description: true, paymentMethod: true, referenceNumber: true },
    });

    const pdf = await createDoctorLedgerPdf({
      doctor: { name: doctor.name, clinic: doctor.clinic ?? doctor.address ?? null },
      currentBalance: doctor.balance,
      period,
      rows,
    });
    const filename = doctorLedgerFilename(period);
    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Content-Length": String(pdf.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
