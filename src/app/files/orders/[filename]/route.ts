import { getDeliveryPdfBufferBySerial } from "@/lib/shipping/delivery-note-pdf";
import { verifyDeliveryPdfToken } from "@/lib/shipping/public-pdf-token";
import { getSessionUserId } from "@/lib/auth/session";
import { assertCanAccessOrder } from "@/lib/orders/assert-order-file-access";
import { mapUser } from "@/lib/mappers/prisma-to-app";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

async function sessionCanAccessSerial(serial: string): Promise<boolean> {
  const userId = await getSessionUserId();
  if (!userId) return false;
  const [row, order] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId } }),
    prisma.order.findUnique({ where: { serialNumber: serial }, select: { id: true } }),
  ]);
  if (!row?.isActive || !order) return false;
  try {
    await assertCanAccessOrder(mapUser(row), order.id);
    return true;
  } catch {
    return false;
  }
}

/**
 * Shareable delivery-note PDF:
 * GET /files/orders/OP26-8419.pdf?t=<signed token>
 * Without a valid token, only a signed-in user with access to the order may open it.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ filename: string }> },
) {
  const { filename } = await context.params;
  const serial = decodeURIComponent(filename).replace(/\.pdf$/i, "").trim();
  if (!serial) {
    return new Response("Not found", { status: 404 });
  }

  const token = new URL(request.url).searchParams.get("t");
  const allowed = verifyDeliveryPdfToken(serial, token) || (await sessionCanAccessSerial(serial));
  if (!allowed) {
    return new Response("Not found", { status: 404 });
  }

  const buffer = await getDeliveryPdfBufferBySerial(serial);
  if (!buffer) {
    return new Response("PDF not found", { status: 404 });
  }

  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${serial}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
