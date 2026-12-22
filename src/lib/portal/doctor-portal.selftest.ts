import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  comparePortalOrders,
  isPortalVisible,
  matchesPortalFilter,
  portalHomeStats,
  portalOrderBucket,
  portalStageProgress,
  type PortalOrder,
} from "./doctor-portal";
import { parseLedgerPeriod, summarizeLedgerPeriod } from "./doctor-ledger";
import { createDoctorLedgerPdf, doctorLedgerFilename } from "./doctor-ledger-pdf";
import { buildMonthlyLedger, ledgerMonthKey } from "@/lib/accounts/doctor-monthly-ledger";
import { PRODUCTION_STAGES } from "@/lib/workflow-permissions";
import type { OrderStatus, Payment, StageCompletion, TransactionType } from "@/lib/types";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const allStagesDone = Object.fromEntries(
  PRODUCTION_STAGES.map((stage) => [stage.status, { completedAt: "2026-12-01T10:00:00.000Z" } as unknown as StageCompletion]),
) as Partial<Record<OrderStatus, StageCompletion>>;

const o = (serial: string, status: OrderStatus, extra: Partial<PortalOrder> = {}): PortalOrder => ({ serialNumber: serial, status, completedStages: {}, ...extra });

async function main() {
  // Buckets are disjoint and follow the shipping rules.
  assert(portalOrderBucket(o("A", "RECEIVED")) === "IN_PROGRESS", "new order is in progress");
  assert(portalOrderBucket(o("B", "RECEIVED", { completedStages: allStagesDone })) === "COMPLETED", "all stages signed = completed even if status lagged");
  assert(portalOrderBucket(o("C", "SHIPPED", { shipment: { shippedAt: "2026-12-10" } })) === "AWAITING_DELIVERY", "shipped = awaiting delivery");
  assert(portalOrderBucket(o("D", "SHIPPED", { shipment: { shippedAt: "2026-12-10", deliveredAt: "2026-12-11" } })) === "AWAITING_DELIVERY", "courier delivery awaiting manager approval is not delivered yet");
  assert(portalOrderBucket(o("E", "SHIPPED", { shipment: { shippedAt: "2026-12-10", deliveredAt: "2026-12-11", deliveryApprovedAt: "2026-12-11" } })) === "DELIVERED", "approved delivery = delivered");
  assert(portalOrderBucket(o("F", "DELIVERED")) === "DELIVERED", "legacy delivered status");
  assert(portalOrderBucket(o("G", "CANCELLED")) === "CANCELLED", "cancelled");
  assert(!isPortalVisible(o("H", "DRAFT")) && !isPortalVisible(o("I", "DELETED")), "drafts and deleted hidden");

  // Real stage progress.
  const fresh = portalStageProgress(o("J", "RECEIVED"));
  assert(fresh.done === 0 && fresh.total === PRODUCTION_STAGES.length, "fresh order has no done stages");
  const finished = portalStageProgress(o("K", "SHIPPED"));
  assert(finished.done === finished.total && finished.percent === 100, "shipped order shows all stages done");

  // Sort: open first, nearest due date, no date last.
  const sorted = [
    o("late", "RECEIVED", { completionDate: "2026-12-30" }),
    o("none", "RECEIVED"),
    o("soon", "RECEIVED", { completionDate: "2026-12-23" }),
    o("done", "DELIVERED", { completionDate: "2026-12-01" }),
  ].sort(comparePortalOrders).map((x) => x.serialNumber);
  assert(sorted.join(",") === "soon,late,none,done", `sort by due date: ${sorted.join(",")}`);

  // Filters.
  const dated = o("L", "RECEIVED", { entryDate: "2026-12-05T22:30:00.000Z", completionDate: "2026-12-20" });
  assert(matchesPortalFilter(dated, { bucket: "OPEN", dateField: "entry", from: "2026-12-06", to: "2026-12-06" }), "entry date uses Israel day (22:30Z = 6th in Israel)");
  assert(!matchesPortalFilter(dated, { bucket: "DELIVERED", dateField: "entry" }), "bucket filter");
  assert(!matchesPortalFilter(dated, { bucket: "ALL", dateField: "due", from: "2026-12-21" }), "due date from");
  assert(!matchesPortalFilter(o("M", "DELIVERED"), { bucket: "OPEN", dateField: "entry" }), "open excludes delivered");

  // Home stats: paid this month counts only real PAYMENT rows of the current lab month.
  const now = new Date("2026-12-22T10:00:00.000Z");
  const stats = portalHomeStats({
    orders: [o("A", "RECEIVED"), o("B", "SHIPPED"), o("C", "DELIVERED"), o("D", "DRAFT")],
    payments: [
      { type: "PAYMENT", amount: 500, createdAt: "2026-12-03T10:00:00.000Z" },
      { type: "PAYMENT", amount: 100, createdAt: "2026-11-30T23:30:00.000Z" }, // Dec 1st in Israel
      { type: "PAYMENT", amount: 999, createdAt: "2026-11-15T10:00:00.000Z" },
      { type: "CHARGE", amount: 700, createdAt: "2026-12-04T10:00:00.000Z" },
    ],
    balance: -1250,
    now,
  });
  assert(stats.counts.IN_PROGRESS === 1 && stats.counts.AWAITING_DELIVERY === 1 && stats.counts.DELIVERED === 1, "home counts skip drafts");
  assert(stats.paidThisMonth === 600, `paid this month ${stats.paidThisMonth}`);
  assert(stats.balanceDue === 1250 && stats.credit === 0, "balance due from negative balance");
  assert(ledgerMonthKey("2026-11-30T23:30:00.000Z") === "2026-12", "ledger month in Israel time");

  // Period summary anchors to the official balance and matches the monthly ledger.
  const rows: (Payment & { type: TransactionType })[] = [
    { id: "p1", type: "CHARGE", amount: 1000, status: "PENDING", createdAt: new Date("2026-10-10T10:00:00Z"), serialNumber: "OP26-1", patientName: "דנה כהן" },
    { id: "p2", type: "PAYMENT", amount: 400, status: "PAID", createdAt: new Date("2026-11-05T10:00:00Z"), paymentMethod: "TRANSFER", referenceNumber: "7788" },
    { id: "p3", type: "CHARGE", amount: 650, status: "PENDING", createdAt: new Date("2026-11-20T10:00:00Z"), serialNumber: "OP26-2", patientName: "Yossi (בדיקה)" },
    { id: "p4", type: "ADJUSTMENT", amount: 50, status: "PENDING", createdAt: new Date("2026-12-02T10:00:00Z"), description: "התאמת מחיר" },
    { id: "p5", type: "PAYMENT", amount: 300, status: "PAID", createdAt: new Date("2026-12-12T10:00:00Z"), paymentMethod: "CASH" },
    { id: "p6", type: "SALARY", amount: 9999, status: "PAID", createdAt: new Date("2026-12-12T10:00:00Z") },
  ];
  const balance = -1000; // -1000 +400 -650 -50 +300
  const nov = summarizeLedgerPeriod(rows, balance, { year: 2026, month: 11 });
  assert(nov.charges === 650 && nov.payments === 400, "november totals");
  assert(nov.opening === -1000 && nov.closing === -1250, `november balances ${nov.opening} ${nov.closing}`);
  const monthly = buildMonthlyLedger(rows as Payment[], balance).find((row) => row.month === "2026-11");
  assert(monthly && monthly.closingBalance === nov.closing, "period summary agrees with monthly ledger");
  const year = summarizeLedgerPeriod(rows, balance, { year: 2026, month: null });
  assert(year.entries.length === 5 && year.closing === balance && year.opening === 0, "year summary ignores salary rows");
  assert(parseLedgerPeriod("2026", "13") === null && parseLedgerPeriod("abc", null) === null, "period validation");
  assert(parseLedgerPeriod("2026", "all")?.month === null, "whole year");
  assert(doctorLedgerFilename({ year: 2026, month: 3 }) === "ledger-2026-03.pdf", "pdf filename");

  const pdf = await createDoctorLedgerPdf({
    doctor: { name: "ד\"ר אחמד חסן", clinic: "מרפאת השיניים (נצרת)" },
    currentBalance: balance,
    period: { year: 2026, month: null },
    rows: rows.map((row) => ({
      id: row.id,
      type: row.type,
      amount: row.amount,
      createdAt: row.createdAt,
      serialNumber: row.serialNumber ?? null,
      patientName: row.patientName ?? null,
      description: row.description ?? null,
      paymentMethod: row.paymentMethod ?? null,
      referenceNumber: row.referenceNumber ?? null,
    })),
    issuedAt: now,
  });
  assert(pdf.subarray(0, 5).toString() === "%PDF-", "ledger pdf renders");
  const out = join(tmpdir(), "opal-ledger-selftest.pdf");
  writeFileSync(out, pdf);
  console.log(`doctor-portal selftest: OK (${out})`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
