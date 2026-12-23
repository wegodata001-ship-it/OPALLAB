-- Doctor portal orders wait for lab-manager approval.
-- Additive enum values only. Existing orders keep their current status.
ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'PENDING_APPROVAL';
ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'RETURNED';
