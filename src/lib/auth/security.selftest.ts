/**
 * Delivery-PDF token + password policy self-tests (no DB).
 * Run: npx tsx src/lib/auth/security.selftest.ts
 */
import { signDeliveryPdfToken, verifyDeliveryPdfToken } from "@/lib/shipping/public-pdf-token";
import { buildPublicDeliveryPdfUrl } from "@/lib/shipping/whatsapp-message";
import { assertPasswordPolicy } from "@/lib/auth/password-policy";

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

function throws(fn: () => void): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

process.env.NEXTAUTH_SECRET ||= "selftest-secret";

const token = signDeliveryPdfToken("OP26-1234");
assert(token.length === 32, "token length");
assert(verifyDeliveryPdfToken("OP26-1234", token), "valid token accepted");
assert(!verifyDeliveryPdfToken("OP26-1235", token), "token bound to serial");
assert(!verifyDeliveryPdfToken("OP26-1234", null), "missing token rejected");
assert(!verifyDeliveryPdfToken("OP26-1234", "x"), "short token rejected");
assert(!verifyDeliveryPdfToken("OP26-1234", token.slice(0, 31) + (token[31] === "A" ? "B" : "A")), "tampered token rejected");

const url = buildPublicDeliveryPdfUrl("https://lab.example/", "OP26-1234");
assert(url === `https://lab.example/files/orders/OP26-1234.pdf?t=${token}`, `public url shape: ${url}`);

assert(throws(() => assertPasswordPolicy("1234")), "1234 rejected");
assert(throws(() => assertPasswordPolicy("12345678")), "12345678 rejected");
assert(throws(() => assertPasswordPolicy("short7!")), "7 chars rejected");
assert(!throws(() => assertPasswordPolicy("Opal-Lab-2026")), "strong password accepted");

console.log("security selftest: OK");
