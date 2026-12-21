import { signDeliveryPdfToken } from "@/lib/shipping/public-pdf-token";

export function buildDeliveryReadyWhatsAppMessage(input: {
  orderNumber: string;
  pdfPublicUrl: string;
}): string {
  return [
    "שלום,",
    "",
    "ההזמנה שלכם מוכנה.",
    "",
    "מספר הזמנה:",
    input.orderNumber,
    "",
    "ניתן לצפות ולהוריד את קובץ ה־PDF בקישור:",
    "",
    input.pdfPublicUrl,
    "",
    "בברכה,",
    "OPAL LAB",
  ].join("\n");
}

export function buildWaMeUrl(phoneDigits: string, text: string): string {
  return `https://wa.me/${phoneDigits}?text=${encodeURIComponent(text)}`;
}

export function buildPublicDeliveryPdfPath(serialNumber: string): string {
  const serial = serialNumber.trim();
  const token = signDeliveryPdfToken(serial);
  return `/files/orders/${encodeURIComponent(`${serial}.pdf`)}?t=${token}`;
}

export function buildPublicDeliveryPdfUrl(origin: string, serialNumber: string): string {
  return `${origin.replace(/\/$/, "")}${buildPublicDeliveryPdfPath(serialNumber)}`;
}
