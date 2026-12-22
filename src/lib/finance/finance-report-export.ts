import ExcelJS from "exceljs";
import { buildEmbeddedFontCss, loadLogoDataUrl } from "@/lib/attendance/pdf-v2/fonts";
import { htmlToPdfBuffer } from "@/lib/attendance/pdf-v2/render-pdf";
import { PAYMENT_METHOD_LABELS } from "@/lib/constants/labels";
import { FINANCE_PAYMENT_METHOD_LABELS, FINANCE_REPORT_NOTE, financeDayKey } from "@/lib/finance/finance-shared";
import type { buildFinanceReport } from "@/lib/services/finance.service";

type Report = Awaited<ReturnType<typeof buildFinanceReport>>;

export interface FinanceReportMeta {
  from?: Date;
  to?: Date;
  categoryName?: string | null;
}

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function money(n: number) {
  return `${n.toLocaleString("he-IL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₪`;
}

function rangeLabel(meta: FinanceReportMeta) {
  const from = meta.from ? financeDayKey(meta.from) : "ללא התחלה";
  const to = meta.to ? financeDayKey(meta.to) : "ללא סיום";
  return `${from} עד ${to}`;
}

function ledgerMethod(method: string | null) {
  return method ? (PAYMENT_METHOD_LABELS as Record<string, string>)[method] ?? method : "—";
}

function totalsLines(report: Report, meta: FinanceReportMeta): string[][] {
  const s = report.summary;
  return [
    ["טווח תאריכים", rangeLabel(meta)],
    ["קטגוריית הוצאה", meta.categoryName ?? "הכל"],
    ["הכנסות ידניות", money(s.manualIncomeTotal)],
    ["תקבולים מכרטסות רופאים", money(s.ledgerReceiptsTotal)],
    ["סה״כ הכנסות", money(s.incomeTotal)],
    ["סה״כ הוצאות", money(s.expenseTotal)],
    ["יתרה (הכנסות פחות הוצאות)", money(s.balance)],
  ];
}

export async function renderFinanceWorkbook(report: Report, meta: FinanceReportMeta): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "OPAL LAB";
  const rtl = { views: [{ rightToLeft: true }] };

  const summary = workbook.addWorksheet("סיכום", rtl);
  summary.addRow(["OPAL LAB", "דוח הכנסות והוצאות"]);
  summary.addRow(["הבהרה", FINANCE_REPORT_NOTE]);
  summary.addRow([]);
  for (const line of totalsLines(report, meta)) summary.addRow(line);
  summary.getColumn(1).width = 32;
  summary.getColumn(2).width = 60;

  const addPeriodSheet = (name: string, rows: Report["summary"]["byDay"]) => {
    const sheet = workbook.addWorksheet(name, rtl);
    sheet.addRow(["תקופה", "הכנסות ידניות", "תקבולי כרטסת", "סה״כ הכנסות", "הוצאות", "יתרה"]);
    for (const r of rows) {
      const row = sheet.addRow([r.key, r.manualIncome, r.ledgerReceipts, r.income, r.expenses, r.balance]);
      for (let c = 2; c <= 6; c++) row.getCell(c).numFmt = "#,##0.00";
    }
    if (rows.length === 0) sheet.addRow(["אין נתונים בטווח זה"]);
  };
  addPeriodSheet("לפי חודש", report.summary.byMonth);
  addPeriodSheet("לפי יום", report.summary.byDay);

  const incomes = workbook.addWorksheet("הכנסות ידניות", rtl);
  incomes.addRow(["תאריך", "סכום", "מקור", "אמצעי תשלום", "רופא", "הזמנה", "הערות", "נרשם ע״י"]);
  for (const i of report.incomes) {
    const row = incomes.addRow([financeDayKey(i.date), i.amount, i.source, FINANCE_PAYMENT_METHOD_LABELS[i.paymentMethod], i.doctorName ?? "", i.orderSerial ?? "", i.notes ?? "", i.createdByName ?? ""]);
    row.getCell(2).numFmt = "#,##0.00";
  }

  const receipts = workbook.addWorksheet("תקבולי כרטסת", rtl);
  receipts.addRow(["תאריך", "סכום", "רופא", "אמצעי תשלום", "אסמכתא", "תיאור"]);
  for (const r of report.ledgerReceipts) {
    const row = receipts.addRow([financeDayKey(r.date), r.amount, r.doctorName ?? "", ledgerMethod(r.paymentMethod), r.referenceNumber ?? "", r.description ?? ""]);
    row.getCell(2).numFmt = "#,##0.00";
  }

  const expenses = workbook.addWorksheet("הוצאות", rtl);
  expenses.addRow(["תאריך", "סכום", "קטגוריה", "ספק / מקבל", "אמצעי תשלום", "תיאור", "קבלה מצורפת", "נרשם ע״י"]);
  for (const e of report.expenses) {
    const row = expenses.addRow([financeDayKey(e.date), e.amount, e.categoryName, e.payee ?? "", FINANCE_PAYMENT_METHOD_LABELS[e.paymentMethod], e.description ?? "", e.attachmentName ? "כן" : "לא", e.createdByName ?? ""]);
    row.getCell(2).numFmt = "#,##0.00";
  }

  const categories = workbook.addWorksheet("הוצאות לפי קטגוריה", rtl);
  categories.addRow(["קטגוריה", "סה״כ"]);
  for (const c of report.summary.byCategory) {
    const row = categories.addRow([c.name, c.total]);
    row.getCell(2).numFmt = "#,##0.00";
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function renderFinancePdf(report: Report, meta: FinanceReportMeta): Promise<Buffer> {
  const logo = loadLogoDataUrl();
  const totals = totalsLines(report, meta)
    .map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`)
    .join("");
  const periodTable = (title: string, rows: Report["summary"]["byMonth"]) =>
    `<h2>${title}</h2><table><thead><tr><th>תקופה</th><th>הכנסות ידניות</th><th>תקבולי כרטסת</th><th>סה״כ הכנסות</th><th>הוצאות</th><th>יתרה</th></tr></thead><tbody>${
      rows.length === 0
        ? `<tr><td colspan="6">אין נתונים בטווח זה</td></tr>`
        : rows
            .map(
              (r) =>
                `<tr><td>${escapeHtml(r.key)}</td><td>${money(r.manualIncome)}</td><td>${money(r.ledgerReceipts)}</td><td>${money(r.income)}</td><td>${money(r.expenses)}</td><td>${money(r.balance)}</td></tr>`,
            )
            .join("")
    }</tbody></table>`;
  const categories = report.summary.byCategory.length
    ? `<h2>הוצאות לפי קטגוריה</h2><table><tbody>${report.summary.byCategory
        .map((c) => `<tr><td>${escapeHtml(c.name)}</td><td>${money(c.total)}</td></tr>`)
        .join("")}</tbody></table>`
    : "";
  const html = `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><style>${buildEmbeddedFontCss()} body{font-family:"Noto Sans Hebrew",sans-serif;color:#0f172a} table{width:100%;border-collapse:collapse;margin-top:8px} th,td{border:1px solid #e2e8f0;padding:6px;text-align:right;font-size:12px} th{background:#0f172a;color:#fff} h1{font-size:20px;margin:0} h2{font-size:14px;margin-top:16px} .meta{color:#64748b;font-size:12px} .note{font-size:11px;color:#475569}</style></head><body><header>${logo ? `<img src="${logo}" alt="OPAL LAB" width="42" height="42">` : ""}<h1>OPAL LAB</h1><p>דוח הכנסות והוצאות</p><p class="meta">${escapeHtml(rangeLabel(meta))}</p><p class="note">${escapeHtml(FINANCE_REPORT_NOTE)}</p></header><table><tbody>${totals}</tbody></table>${periodTable("לפי חודש", report.summary.byMonth)}${periodTable("לפי יום", report.summary.byDay)}${categories}</body></html>`;
  return htmlToPdfBuffer(html, { landscape: false, footerLabel: "דוח הכנסות והוצאות" });
}
