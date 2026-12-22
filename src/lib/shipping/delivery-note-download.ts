import type { Content, TDocumentDefinitions } from "pdfmake/interfaces";
import { LAB_INFO } from "@/lib/constants/labels";
import { bidiParagraph } from "@/lib/pdf/bidi-paragraph";
import { createPdfBuffer } from "@/lib/pdf/create-pdf";

const TZ = "Asia/Jerusalem";
const DELIVERY_NOTE_RE = /^DN-\d{1,12}$/;
const SIGNATURE_DATA_URL_RE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;
const MAX_SIGNATURE_CHARS = 2_000_000;

const PAGE_MARGIN_X = 34;
const CONTENT_WIDTH = 595.28 - PAGE_MARGIN_X * 2;
const LABEL_COL = 130;
const CELL_PAD = 9;
const VALUE_COL = CONTENT_WIDTH - LABEL_COL - CELL_PAD * 4 - 3;

export function isDeliveryNoteNumber(value: unknown): value is string {
  return typeof value === "string" && DELIVERY_NOTE_RE.test(value);
}

/** `DN-265707` → `DN-265707.pdf` */
export function deliveryNoteFilename(note: string): string {
  const safe = note.replace(/[^A-Za-z0-9-]+/g, "").slice(0, 40) || "delivery-note";
  return `${safe}.pdf`;
}

export function isSafeSignatureDataUrl(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_SIGNATURE_CHARS && SIGNATURE_DATA_URL_RE.test(value);
}

function dateIL(d: Date): string {
  return d.toLocaleDateString("en-GB", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" });
}

function dateTimeIL(d: Date): string {
  const time = d.toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
  return `${dateIL(d)} ${time}`;
}

export interface DeliveryNotePdfInput {
  note: string;
  order: {
    serialNumber: string;
    doctorName: string | null;
    clinic: string | null;
    patientName: string;
    selectedTeeth: (string | number)[];
    workTypes: string[];
    remarks: string | null;
  };
  courierLabel?: string | null;
  signature?: { imageDataUrl: string; signedAt: Date; signerName?: string | null } | null;
  issuedAt?: Date;
}

/** Same content and order as `buildDeliveryNoteHtml` (the printed delivery note), rendered as a real PDF. */
export function buildDeliveryNotePdfDefinition(input: DeliveryNotePdfInput): TDocumentDefinitions {
  const { note, order } = input;
  const teeth = order.selectedTeeth.length ? order.selectedTeeth.join(", ") : "—";
  const work = order.workTypes.length ? order.workTypes.join(", ") : "—";
  const issued = input.issuedAt ?? new Date();

  const row = (label: string, value: string | null | undefined): Content[] => [
    bidiParagraph(value ?? "—", { width: VALUE_COL }) as Content,
    bidiParagraph(label, { width: LABEL_COL, bold: true }) as Content,
  ];

  const table: Content = {
    table: {
      widths: ["*", LABEL_COL],
      body: [
        row("מספר תעודה", note),
        row("מספר הזמנה", order.serialNumber),
        row("רופא", order.doctorName),
        row("מרפאה", order.clinic),
        row("מטופל", order.patientName),
        row("שיניים", teeth),
        row("סוג עבודה", work),
        row("כמות", "1"),
        row("הערות", order.remarks),
        row("שליח", input.courierLabel),
      ],
    },
    layout: {
      hLineColor: () => "#94a3b8",
      vLineColor: () => "#94a3b8",
      paddingTop: () => 7,
      paddingBottom: () => 7,
      paddingLeft: () => CELL_PAD,
      paddingRight: () => CELL_PAD,
    },
    margin: [0, 14, 0, 0],
  };

  const signature: Content[] = input.signature
    ? [
        { ...(bidiParagraph("חתימת מקבל", { width: CONTENT_WIDTH, bold: true, color: "#0f172a" }) as object), margin: [0, 28, 0, 6] } as Content,
        {
          columns: [
            { width: "*", text: "" },
            {
              width: 260,
              table: {
                widths: ["*"],
                body: [
                  [
                    {
                      stack: [
                        { image: input.signature.imageDataUrl, fit: [236, 110], alignment: "right" },
                        {
                          ...(bidiParagraph(
                            `${dateTimeIL(input.signature.signedAt)}${input.signature.signerName ? ` · ${input.signature.signerName}` : ""}`,
                            { width: 236, fontSize: 9, color: "#64748b" },
                          ) as object),
                          margin: [0, 6, 0, 0],
                        },
                      ],
                      fillColor: "#f8fafc",
                    },
                  ],
                ],
              },
              layout: {
                hLineColor: () => "#e2e8f0",
                vLineColor: () => "#e2e8f0",
                paddingTop: () => 9,
                paddingBottom: () => 9,
                paddingLeft: () => 9,
                paddingRight: () => 9,
              },
            },
          ],
          unbreakable: true,
        } as Content,
      ]
    : [];

  return {
    pageSize: "A4",
    pageMargins: [PAGE_MARGIN_X, 40, PAGE_MARGIN_X, 40],
    info: { title: note, author: LAB_INFO.fullName },
    content: [
      bidiParagraph(`${LAB_INFO.fullName} · ${LAB_INFO.phone} · ${LAB_INFO.email}`, {
        width: CONTENT_WIDTH,
        fontSize: 9,
        color: "#666666",
        alignment: "center",
      }) as Content,
      { ...(bidiParagraph(LAB_INFO.name, { width: CONTENT_WIDTH, fontSize: 22, bold: true, color: "#0f172a", alignment: "center" }) as object), margin: [0, 12, 0, 4] } as Content,
      bidiParagraph(`תעודת משלוח ${note}`, { width: CONTENT_WIDTH, fontSize: 17, bold: true, alignment: "center" }) as Content,
      { ...(bidiParagraph(`תאריך: ${dateIL(issued)}`, { width: CONTENT_WIDTH, color: "#64748b", alignment: "center" }) as object), margin: [0, 6, 0, 0] } as Content,
      table,
      ...signature,
      {
        columns: [
          { width: "*", text: "" },
          {
            width: 220,
            stack: [
              { canvas: [{ type: "line", x1: 0, y1: 0, x2: 220, y2: 0, lineWidth: 1, lineColor: "#94a3b8" }] },
              { ...(bidiParagraph("חתימת מעבדה", { width: 220, alignment: "center" }) as object), margin: [0, 6, 0, 0] },
            ],
          },
        ],
        margin: [0, 40, 0, 0],
      } as Content,
      {
        ...(bidiParagraph(`${LAB_INFO.businessId} · ${LAB_INFO.location}`, { width: CONTENT_WIDTH, fontSize: 8, color: "#888888", alignment: "center" }) as object),
        margin: [0, 28, 0, 0],
      } as Content,
    ],
  };
}

export function createDeliveryNotePdf(input: DeliveryNotePdfInput): Promise<Buffer> {
  return createPdfBuffer(buildDeliveryNotePdfDefinition(input));
}
