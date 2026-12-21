import { createHmac, timingSafeEqual } from "node:crypto";

function getSecret(): string {
  const secret = process.env.NEXTAUTH_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("Session secret is not configured");
  return secret;
}

/** Unguessable per-order token for the shareable delivery-note PDF link. */
export function signDeliveryPdfToken(serialNumber: string): string {
  return createHmac("sha256", getSecret())
    .update(`delivery-pdf:${serialNumber.trim()}`)
    .digest("base64url")
    .slice(0, 32);
}

export function verifyDeliveryPdfToken(serialNumber: string, token: string | null | undefined): boolean {
  if (!token) return false;
  const expected = Buffer.from(signDeliveryPdfToken(serialNumber));
  const given = Buffer.from(token);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
