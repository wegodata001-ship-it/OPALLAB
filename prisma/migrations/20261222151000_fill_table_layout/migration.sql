-- Additive only: saved fill-table row and column names.
-- Catalog products, quantities, and stock movements are not modified.
SET lock_timeout = '5s';

CREATE TABLE "InventoryFillLayout" (
    "id" TEXT NOT NULL,
    "module" "InventoryModuleType" NOT NULL,
    "tableId" TEXT NOT NULL,
    "targetKey" TEXT NOT NULL DEFAULT '',
    "rows" TEXT[],
    "columns" TEXT[],
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InventoryFillLayout_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "InventoryFillLayout_module_tableId_targetKey_key" ON "InventoryFillLayout"("module", "tableId", "targetKey");

ALTER TABLE "InventoryFillLayout" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE public."InventoryFillLayout" FROM %I', r);
    END IF;
  END LOOP;
END $$;
