DROP TABLE IF EXISTS "StockMovementLot";
DROP TABLE IF EXISTS "ProductLot";
ALTER TABLE "PrescriptionItem" DROP COLUMN "quantity", DROP COLUMN "dispensedQty";
ALTER TABLE "Prescription" DROP COLUMN "status", DROP COLUMN "dispensedAt", DROP COLUMN "cancelledAt", DROP COLUMN "cancelledById", DROP COLUMN "cancelReason";
DROP TYPE "PrescriptionStatus";
