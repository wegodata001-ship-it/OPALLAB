import type { Content, TDocumentDefinitions } from "pdfmake/interfaces";
import { LAB_INFO, PAYMENT_METHOD_LABELS, TRANSACTION_TYPE_LABELS } from "@/lib/constants/labels";
import { signedLedgerAmount } from "@/lib/accounts/doctor-monthly-ledger";
import { bidiParagraph } from "@/lib/pdf/bidi-paragraph";
import { createPdfBuffer } from "@/lib/pdf/create-pdf";
import { ledgerPeriodLabel, summarizeLedgerPeriod, type LedgerPeriod } from "@/lib/portal/doctor-ledger";
import type { PaymentMethod, TransactionType } from "@/lib/types";

const TZ = "Asia/Jerusalem";
const PAGE_MARGIN_X = 30;
const CONTENT_WIDTH = 595.28 - PAGE_MARGIN_X * 2;
const PAD = 4;

export type LedgerPdfRow = {
  id: string;
  type: TransactionType;
  amount: number;
  createdAt: Date;
  serialNumber: string | null;
  patientName: string | null;
  description: string | null;
  paymentMethod: PaymentMethod | null;
  referenceNumber: string | null;
};

export type DoctorLedgerPdfInput = {
  doctor: { name: string; clinic: string | null };
  currentBalance: number;
  period: LedgerPeriod;
  rows: LedgerPdfRow[];
  issuedAt?: Date;
};

export function money(n: number): string {
  const abs = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n < 0 ? "-" : ""}₪${abs}`;
}

function dateIL(d: Date): string {
  return d.toLocaleDateString("en-GB", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" });
}

/** `כרטסת-2026-12.pdf` style ASCII-safe name for the download header. */
export function doctorLedgerFilename(period: LedgerPeriod): string {
  return period.month ? `ledger-${period.year}-${String(period.month).padStart(2, "0")}.pdf` : `ledger-${period.year}.pdf`;
}

const COLS = { amount: 70, patient: 82, serial: 64, type: 58, date: 60 };
const DESC_COL = CONTENT_WIDTH - (COLS.amount + COLS.patient + COLS.serial + COLS.type + COLS.date) - PAD * 2 * 6 - 7;

function cell(text: string, width: number, extra: { bold?: boolean; color?: string; fontSize?: number } = {}): Content {
  return bidiParagraph(text, { width: width - 2, fontSize: extra.fontSize ?? 8.5, bold: extra.bold, color: extra.color }) as Content;
}

export function buildDoctorLedgerPdfDefinition(input: DoctorLedgerPdfInput): TDocumentDefinitions {
  const summary = summarizeLedgerPeriod(input.rows, input.currentBalance, input.period);
  const issued = input.issuedAt ?? new Date();
  const label = ledgerPeriodLabel(input.period);

  const sumRow = (name: string, value: number, color?: string): Content[] => [
    cell(money(value), 150, { bold: true, color }),
    cell(name, 150, { bold: true }),
  ];

  const summaryTable: Content = {
    columns: [
      { width: "*", text: "" },
      {
        width: 320,
        table: {
          widths: ["*", 150],
          body: [
            sumRow("יתרת פתיחה", summary.opening, summary.opening < 0 ? "#b91c1c" : undefined),
            sumRow("חיובים בתקופה", summary.charges, "#b91c1c"),
            sumRow("תשלומים בתקופה", summary.payments, "#047857"),
            sumRow("יתרה בסוף התקופה", summary.closing, summary.closing < 0 ? "#b91c1c" : undefined),
            sumRow("יתרה נוכחית", input.currentBalance, input.currentBalance < 0 ? "#b91c1c" : undefined),
          ],
        },
        layout: {
          hLineColor: () => "#cbd5e1",
          vLineColor: () => "#cbd5e1",
          paddingTop: () => 5,
          paddingBottom: () => 5,
          paddingLeft: () => 8,
          paddingRight: () => 8,
        },
      },
    ],
    margin: [0, 14, 0, 0],
  };

  const header = [
    cell("סכום", COLS.amount, { bold: true, color: "#ffffff" }),
    cell("תיאור", DESC_COL, { bold: true, color: "#ffffff" }),
    cell("מטופל", COLS.patient, { bold: true, color: "#ffffff" }),
    cell("עבודה", COLS.serial, { bold: true, color: "#ffffff" }),
    cell("סוג", COLS.type, { bold: true, color: "#ffffff" }),
    cell("תאריך", COLS.date, { bold: true, color: "#ffffff" }),
  ];
  const body: Content[][] = summary.entries.map((row) => {
    const signed = signedLedgerAmount(row);
    const details = [
      row.description ?? "",
      row.paymentMethod ? PAYMENT_METHOD_LABELS[row.paymentMethod] : "",
      row.referenceNumber ? `אסמכתא ${row.referenceNumber}` : "",
    ].filter(Boolean).join(" · ");
    return [
      cell(`${signed >= 0 ? "+" : "-"}${money(Math.abs(signed))}`, COLS.amount, { bold: true, color: signed >= 0 ? "#047857" : "#b91c1c" }),
      cell(details || "—", DESC_COL),
      cell(row.patientName || "—", COLS.patient),
      cell(row.serialNumber || "—", COLS.serial),
      cell(TRANSACTION_TYPE_LABELS[row.type] ?? row.type, COLS.type),
      cell(dateIL(row.createdAt), COLS.date),
    ];
  });

  const entriesTable: Content = summary.entries.length === 0
    ? ({ ...(bidiParagraph("אין תנועות בתקופה זו", { width: CONTENT_WIDTH, color: "#64748b", alignment: "center" }) as object), margin: [0, 20, 0, 0] } as Content)
    : {
        table: {
          headerRows: 1,
          dontBreakRows: true,
          widths: [COLS.amount, "*", COLS.patient, COLS.serial, COLS.type, COLS.date],
          body: [header, ...body],
        },
        layout: {
          fillColor: (rowIndex: number) => (rowIndex === 0 ? "#0f172a" : rowIndex % 2 === 0 ? "#f8fafc" : null),
          hLineColor: () => "#e2e8f0",
          vLineColor: () => "#e2e8f0",
          paddingTop: () => 4,
          paddingBottom: () => 4,
          paddingLeft: () => PAD,
          paddingRight: () => PAD,
        },
        margin: [0, 16, 0, 0],
      };

  return {
    pageSize: "A4",
    pageMargins: [PAGE_MARGIN_X, 36, PAGE_MARGIN_X, 36],
    info: { title: `כרטסת ${input.doctor.name} ${label}`, author: LAB_INFO.fullName },
    content: [
      bidiParagraph(`${LAB_INFO.fullName} · ${LAB_INFO.phone} · ${LAB_INFO.email}`, { width: CONTENT_WIDTH, fontSize: 9, color: "#666666", alignment: "center" }) as Content,
      { ...(bidiParagraph(LAB_INFO.name, { width: CONTENT_WIDTH, fontSize: 20, bold: true, color: "#0f172a", alignment: "center" }) as object), margin: [0, 10, 0, 4] } as Content,
      bidiParagraph(`כרטסת ותשלומים — ${input.doctor.name}`, { width: CONTENT_WIDTH, fontSize: 15, bold: true, alignment: "center" }) as Content,
      ...(input.doctor.clinic ? [bidiParagraph(input.doctor.clinic, { width: CONTENT_WIDTH, color: "#475569", alignment: "center" }) as Content] : []),
      { ...(bidiParagraph(`תקופה: ${label} · הופק ${dateIL(issued)}`, { width: CONTENT_WIDTH, color: "#64748b", alignment: "center" }) as object), margin: [0, 6, 0, 0] } as Content,
      summaryTable,
      entriesTable,
      {
        ...(bidiParagraph(`${LAB_INFO.businessId} · ${LAB_INFO.location}`, { width: CONTENT_WIDTH, fontSize: 8, color: "#888888", alignment: "center" }) as object),
        margin: [0, 24, 0, 0],
      } as Content,
    ],
  };
}

export function createDoctorLedgerPdf(input: DoctorLedgerPdfInput): Promise<Buffer> {
  return createPdfBuffer(buildDoctorLedgerPdfDefinition(input));
}
