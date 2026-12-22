-- Additive only: courier delivery confirmation, explicit finance permission, operational finance (incomes / expenses).
-- No existing rows are modified. Legacy shipments keep deliveredAt NULL.
SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "FinanceEntryStatus" AS ENUM ('ACTIVE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FinancePaymentMethod" AS ENUM ('CASH', 'CREDIT_CARD', 'TRANSFER', 'CHECK', 'OTHER');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "financeAccess" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "deliveredByUserId" TEXT,
ADD COLUMN     "deliveryLatitude" DOUBLE PRECISION,
ADD COLUMN     "deliveryLongitude" DOUBLE PRECISION,
ADD COLUMN     "deliveryNotes" TEXT,
ADD COLUMN     "deliveryPhotoPath" TEXT,
ADD COLUMN     "deliveryRecipientName" TEXT;

-- CreateTable
CREATE TABLE "FinanceIncome" (
    "id" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "source" TEXT NOT NULL,
    "paymentMethod" "FinancePaymentMethod" NOT NULL,
    "notes" TEXT,
    "doctorId" TEXT,
    "orderId" TEXT,
    "status" "FinanceEntryStatus" NOT NULL DEFAULT 'ACTIVE',
    "cancelledAt" TIMESTAMP(3),
    "cancelledByUserId" TEXT,
    "cancelReason" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinanceIncome_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinanceExpenseCategory" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinanceExpenseCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinanceExpense" (
    "id" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "categoryId" TEXT NOT NULL,
    "payee" TEXT,
    "paymentMethod" "FinancePaymentMethod" NOT NULL,
    "description" TEXT,
    "attachmentPath" TEXT,
    "attachmentName" TEXT,
    "attachmentMime" TEXT,
    "status" "FinanceEntryStatus" NOT NULL DEFAULT 'ACTIVE',
    "cancelledAt" TIMESTAMP(3),
    "cancelledByUserId" TEXT,
    "cancelReason" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinanceExpense_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FinanceIncome_date_idx" ON "FinanceIncome"("date");

-- CreateIndex
CREATE INDEX "FinanceIncome_status_date_idx" ON "FinanceIncome"("status", "date");

-- CreateIndex
CREATE INDEX "FinanceIncome_doctorId_idx" ON "FinanceIncome"("doctorId");

-- CreateIndex
CREATE UNIQUE INDEX "FinanceExpenseCategory_name_key" ON "FinanceExpenseCategory"("name");

-- CreateIndex
CREATE INDEX "FinanceExpense_date_idx" ON "FinanceExpense"("date");

-- CreateIndex
CREATE INDEX "FinanceExpense_status_date_idx" ON "FinanceExpense"("status", "date");

-- CreateIndex
CREATE INDEX "FinanceExpense_categoryId_idx" ON "FinanceExpense"("categoryId");

-- CreateIndex
CREATE INDEX "Shipment_deliveredAt_idx" ON "Shipment"("deliveredAt");

-- CreateIndex
CREATE INDEX "Shipment_arrivedAt_idx" ON "Shipment"("arrivedAt");

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_deliveredByUserId_fkey" FOREIGN KEY ("deliveredByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceIncome" ADD CONSTRAINT "FinanceIncome_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceIncome" ADD CONSTRAINT "FinanceIncome_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceExpense" ADD CONSTRAINT "FinanceExpense_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "FinanceExpenseCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Same lockdown as 20261221100000: Data API roles never reach application tables.
ALTER TABLE "FinanceIncome" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceExpenseCategory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceExpense" ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON "FinanceIncome", "FinanceExpenseCategory", "FinanceExpense" FROM %I', r);
    END IF;
  END LOOP;
END $$;

RESET lock_timeout;
