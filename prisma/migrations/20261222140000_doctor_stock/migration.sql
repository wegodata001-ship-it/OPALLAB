-- Additive only: per-doctor stock balances + movements over the shared inventory catalog.
-- Lab stock (the quantity columns on the catalog tables) is not read or modified here.
-- No existing rows are modified and no doctor receives stock automatically.
SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "DoctorStockAction" AS ENUM ('ASSIGN', 'IN', 'OUT', 'SET');

-- CreateTable
CREATE TABLE "DoctorStockItem" (
    "id" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "module" "InventoryModuleType" NOT NULL,
    "itemId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "minQuantity" INTEGER,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DoctorStockItem_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DoctorStockItem_quantity_check" CHECK ("quantity" >= 0),
    CONSTRAINT "DoctorStockItem_minQuantity_check" CHECK ("minQuantity" IS NULL OR "minQuantity" >= 0)
);

-- CreateTable
CREATE TABLE "DoctorStockMovement" (
    "id" TEXT NOT NULL,
    "stockItemId" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "action" "DoctorStockAction" NOT NULL,
    "quantityBefore" INTEGER NOT NULL,
    "quantityChange" INTEGER NOT NULL,
    "quantityAfter" INTEGER NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "performedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DoctorStockMovement_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DoctorStockMovement_balance_check" CHECK ("quantityAfter" = "quantityBefore" + "quantityChange" AND "quantityAfter" >= 0)
);

-- CreateIndex
CREATE INDEX "DoctorStockItem_doctorId_module_idx" ON "DoctorStockItem"("doctorId", "module");

-- CreateIndex
CREATE UNIQUE INDEX "DoctorStockItem_doctorId_module_itemId_key" ON "DoctorStockItem"("doctorId", "module", "itemId");

-- CreateIndex
CREATE UNIQUE INDEX "DoctorStockItem_id_doctorId_key" ON "DoctorStockItem"("id", "doctorId");

-- CreateIndex
CREATE INDEX "DoctorStockMovement_stockItemId_createdAt_idx" ON "DoctorStockMovement"("stockItemId", "createdAt");

-- CreateIndex
CREATE INDEX "DoctorStockMovement_doctorId_createdAt_idx" ON "DoctorStockMovement"("doctorId", "createdAt");

-- AddForeignKey
ALTER TABLE "DoctorStockItem" ADD CONSTRAINT "DoctorStockItem_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorStockItem" ADD CONSTRAINT "DoctorStockItem_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorStockMovement" ADD CONSTRAINT "DoctorStockMovement_stockItemId_doctorId_fkey" FOREIGN KEY ("stockItemId", "doctorId") REFERENCES "DoctorStockItem"("id", "doctorId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorStockMovement" ADD CONSTRAINT "DoctorStockMovement_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorStockMovement" ADD CONSTRAINT "DoctorStockMovement_performedBy_fkey" FOREIGN KEY ("performedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Same lockdown as 20261221100000: Data API roles never reach application tables.
ALTER TABLE "DoctorStockItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DoctorStockMovement" ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON "DoctorStockItem" FROM %I', r);
      EXECUTE format('REVOKE ALL ON "DoctorStockMovement" FROM %I', r);
    END IF;
  END LOOP;
END $$;

RESET lock_timeout;
