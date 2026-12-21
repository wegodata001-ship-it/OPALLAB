-- AlterEnum
ALTER TYPE "UserRole" ADD VALUE 'COURIER';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "OrderCatalogCategory" ADD VALUE 'DESIGNER';
ALTER TYPE "OrderCatalogCategory" ADD VALUE 'PRINTER';
ALTER TYPE "OrderCatalogCategory" ADD VALUE 'PRINT_MATERIAL';
ALTER TYPE "OrderCatalogCategory" ADD VALUE 'MILLING_MACHINE';
ALTER TYPE "OrderCatalogCategory" ADD VALUE 'MILLING_MATERIAL';

-- AlterTable
ALTER TABLE "Courier" ADD COLUMN     "userId" TEXT;

-- AlterTable
ALTER TABLE "Patient" ADD COLUMN     "idNumber" TEXT;

-- AlterTable
ALTER TABLE "OrderCatalogOption" ADD COLUMN     "description" TEXT,
ADD COLUMN     "imagePath" TEXT;

-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "arrivalLatitude" DOUBLE PRECISION,
ADD COLUMN     "arrivalLongitude" DOUBLE PRECISION,
ADD COLUMN     "arrivalNotes" TEXT,
ADD COLUMN     "arrivalPhotoPath" TEXT,
ADD COLUMN     "arrivedAt" TIMESTAMP(3),
ADD COLUMN     "arrivedByUserId" TEXT,
ADD COLUMN     "courierId" TEXT;

-- CreateTable
CREATE TABLE "OrderProductionSelection" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "kind" "OrderCatalogCategory" NOT NULL,
    "optionId" TEXT,
    "label" TEXT NOT NULL,
    "imagePath" TEXT,
    "recordedById" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrderProductionSelection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OrderProductionSelection_optionId_idx" ON "OrderProductionSelection"("optionId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderProductionSelection_orderId_kind_key" ON "OrderProductionSelection"("orderId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "Courier_userId_key" ON "Courier"("userId");

-- CreateIndex
CREATE INDEX "Patient_idNumber_idx" ON "Patient"("idNumber");

-- CreateIndex
CREATE INDEX "Shipment_courierId_idx" ON "Shipment"("courierId");

-- AddForeignKey
ALTER TABLE "Courier" ADD CONSTRAINT "Courier_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderProductionSelection" ADD CONSTRAINT "OrderProductionSelection_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderProductionSelection" ADD CONSTRAINT "OrderProductionSelection_optionId_fkey" FOREIGN KEY ("optionId") REFERENCES "OrderCatalogOption"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderProductionSelection" ADD CONSTRAINT "OrderProductionSelection_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_courierId_fkey" FOREIGN KEY ("courierId") REFERENCES "Courier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_arrivedByUserId_fkey" FOREIGN KEY ("arrivedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

