-- Additive only: manager approval of courier deliveries + per-order billing document tracking.
-- No existing rows are modified. Legacy shipments keep deliveryApprovedAt NULL.
SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "BillingDocumentType" AS ENUM ('TAX_INVOICE', 'TAX_INVOICE_RECEIPT');

-- CreateEnum
CREATE TYPE "BillingPaymentStatus" AS ENUM ('AWAITING_PAYMENT', 'PAID');

-- CreateEnum
CREATE TYPE "BillingIssueStatus" AS ENUM ('NOT_ISSUED', 'ISSUED_EXTERNALLY');

-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "deliveryApprovedAt" TIMESTAMP(3),
ADD COLUMN     "deliveryApprovedByUserId" TEXT;

-- CreateTable
CREATE TABLE "OrderBillingDocument" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "shipmentId" TEXT,
    "doctorId" TEXT,
    "documentType" "BillingDocumentType" NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "documentDate" TIMESTAMP(3) NOT NULL,
    "paymentMethod" "FinancePaymentMethod",
    "paymentStatus" "BillingPaymentStatus" NOT NULL DEFAULT 'AWAITING_PAYMENT',
    "paidAt" TIMESTAMP(3),
    "paymentConfirmedByUserId" TEXT,
    "ledgerPaymentId" TEXT,
    "notes" TEXT,
    "issueStatus" "BillingIssueStatus" NOT NULL DEFAULT 'NOT_ISSUED',
    "externalDocNumber" TEXT,
    "issuedAt" TIMESTAMP(3),
    "status" "FinanceEntryStatus" NOT NULL DEFAULT 'ACTIVE',
    "cancelledAt" TIMESTAMP(3),
    "cancelledByUserId" TEXT,
    "cancelReason" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrderBillingDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OrderBillingDocument_orderId_key" ON "OrderBillingDocument"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderBillingDocument_ledgerPaymentId_key" ON "OrderBillingDocument"("ledgerPaymentId");

-- CreateIndex
CREATE INDEX "OrderBillingDocument_status_documentDate_idx" ON "OrderBillingDocument"("status", "documentDate");

-- CreateIndex
CREATE INDEX "OrderBillingDocument_paymentStatus_idx" ON "OrderBillingDocument"("paymentStatus");

-- CreateIndex
CREATE INDEX "OrderBillingDocument_doctorId_idx" ON "OrderBillingDocument"("doctorId");

-- CreateIndex
CREATE INDEX "Shipment_deliveryApprovedAt_idx" ON "Shipment"("deliveryApprovedAt");

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_deliveryApprovedByUserId_fkey" FOREIGN KEY ("deliveryApprovedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderBillingDocument" ADD CONSTRAINT "OrderBillingDocument_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderBillingDocument" ADD CONSTRAINT "OrderBillingDocument_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderBillingDocument" ADD CONSTRAINT "OrderBillingDocument_ledgerPaymentId_fkey" FOREIGN KEY ("ledgerPaymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Same lockdown as 20261221100000: Data API roles never reach application tables.
ALTER TABLE "OrderBillingDocument" ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON "OrderBillingDocument" FROM %I', r);
    END IF;
  END LOOP;
END $$;

RESET lock_timeout;
