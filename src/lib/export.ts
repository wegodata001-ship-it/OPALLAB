import { LAB_INFO } from "@/lib/constants/labels";
import { normalizeWhatsAppPhone } from "@/lib/shipping/phone";

/** Open WhatsApp chat. Returns false if the popup was blocked. */
export function shareWhatsApp(text: string, phone?: string): boolean {
  const digits = phone ? normalizeWhatsAppPhone(phone) : null;
  const encoded = encodeURIComponent(text);
  const url = digits
    ? `https://wa.me/${digits}?text=${encoded}`
    : `https://wa.me/?text=${encoded}`;
  return openWhatsAppUrl(url);
}

/** Open a prebuilt wa.me URL. Returns false if blocked by the browser. */
export function openWhatsAppUrl(url: string): boolean {
  const win = window.open(url, "_blank", "noopener,noreferrer");
  return !!win;
}

export function downloadTextAsFile(content: string, filename: string) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) return decodeURIComponent(star[1]);
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain ? plain[1] : null;
}

/**
 * POST to an API that answers with `Content-Disposition: attachment` and save the file on the device
 * (desktop downloads folder / mobile download manager) without opening a tab.
 */
export async function downloadFileFromApi(url: string, body: unknown, fallbackName: string): Promise<void> {
  const res = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.error?.message || "הורדת הקובץ נכשלה");
  }
  const blob = await res.blob();
  const filename = filenameFromDisposition(res.headers.get("content-disposition")) ?? fallbackName;
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = filename;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Mobile Safari reads the blob asynchronously after click.
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}

/** Shared print/PDF HTML shell — Rubik + full RTL for Hebrew/Arabic/English. */
export function printHtml(title: string, bodyHtml: string) {
  const win = window.open("", "_blank");
  if (!win) return;
  win.document.write(`<!DOCTYPE html>
<html dir="rtl" lang="he">
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Rubik:wght@400;600;700&family=Noto+Sans+Arabic:wght@400;700&display=swap" rel="stylesheet" />
  <style>
    @page { size: A4; margin: 16mm; }
    html { direction: rtl; unicode-bidi: embed; }
    body {
      font-family: "Rubik", "Noto Sans Arabic", Arial, sans-serif;
      direction: rtl;
      unicode-bidi: embed;
      padding: 28px;
      color: #111;
      max-width: 900px;
      margin: 0 auto;
      font-size: 14px;
      line-height: 1.55;
      text-align: right;
    }
    h1, h2, h3 {
      color: #a8861f;
      text-align: right;
      font-weight: 700;
      line-height: 1.35;
    }
    h1 { border-bottom: 2px solid #c9a227; padding-bottom: 8px; font-size: 22px; }
    .meta { color: #666; font-size: 13px; margin-bottom: 22px; text-align: right; }
    table { width: 100%; border-collapse: collapse; margin: 16px 0; direction: rtl; }
    th, td {
      border: 1px solid #ddd;
      padding: 10px 12px;
      text-align: right;
      font-size: 13px;
      vertical-align: top;
      unicode-bidi: embed;
    }
    th { background: #f5ecd3; font-weight: 700; }
    img { max-width: 100%; height: auto; }
    .footer { margin-top: 40px; font-size: 12px; color: #888; text-align: center; }
    .ltr, [dir="ltr"] { direction: ltr; unicode-bidi: embed; text-align: left; display: inline-block; }
  </style>
</head>
<body>
  <h1>${LAB_INFO.fullName}</h1>
  <div class="meta">${LAB_INFO.subtitle} · ${LAB_INFO.phone} · ${LAB_INFO.email}</div>
  ${bodyHtml}
  <div class="footer">${LAB_INFO.businessId} · ${LAB_INFO.location}</div>
</body>
</html>`);
  win.document.close();
  win.focus();
  // Wait for webfonts before print so Hebrew glyphs are not missing.
  setTimeout(() => win.print(), 700);
}
