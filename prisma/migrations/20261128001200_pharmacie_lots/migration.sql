-- Étape 5 (§7) : ordonnances suivies jusqu'à la délivrance, stock par lot (péremption, prix), sortie FEFO.
-- CreateEnum
CREATE TYPE "PrescriptionStatus" AS ENUM ('PENDING', 'PARTIAL', 'DISPENSED', 'CANCELLED');

-- DropIndex

-- AlterTable
ALTER TABLE "Prescription" ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "cancelledById" TEXT,
ADD COLUMN     "dispensedAt" TIMESTAMP(3),
ADD COLUMN     "status" "PrescriptionStatus" NOT NULL DEFAULT 'PENDING';

-- AlterTable
ALTER TABLE "PrescriptionItem" ADD COLUMN     "dispensedQty" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "quantity" INTEGER;

-- CreateTable
CREATE TABLE "ProductLot" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "lotNumber" TEXT NOT NULL,
    "expiryDate" DATE,
    "quantityReceived" INTEGER NOT NULL,
    "quantityOnHand" INTEGER NOT NULL,
    "purchasePrice" DECIMAL(14,2),
    "salePrice" DECIMAL(14,2),
    "supplier" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "receivedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "origin" TEXT NOT NULL DEFAULT 'online',

    CONSTRAINT "ProductLot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockMovementLot" (
    "id" TEXT NOT NULL,
    "movementId" TEXT NOT NULL,
    "lotId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "origin" TEXT NOT NULL DEFAULT 'online',

    CONSTRAINT "StockMovementLot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProductLot_productId_expiryDate_idx" ON "ProductLot"("productId", "expiryDate");

-- CreateIndex
CREATE UNIQUE INDEX "ProductLot_productId_lotNumber_key" ON "ProductLot"("productId", "lotNumber");

-- CreateIndex
CREATE INDEX "StockMovementLot_movementId_idx" ON "StockMovementLot"("movementId");

-- CreateIndex
CREATE INDEX "StockMovementLot_lotId_idx" ON "StockMovementLot"("lotId");

-- AddForeignKey
ALTER TABLE "ProductLot" ADD CONSTRAINT "ProductLot_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovementLot" ADD CONSTRAINT "StockMovementLot_movementId_fkey" FOREIGN KEY ("movementId") REFERENCES "StockMovement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovementLot" ADD CONSTRAINT "StockMovementLot_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "ProductLot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "ProductLot" ADD CONSTRAINT "ProductLot_quantity_nonnegative" CHECK ("quantityOnHand" >= 0);

-- Stock existant : un lot « REPRISE » par produit (péremption inconnue), pour que somme des lots = stock du produit.
INSERT INTO "ProductLot" (id, "productId", "lotNumber", "expiryDate", "quantityReceived", "quantityOnHand", "salePrice", "receivedAt", "updatedAt")
SELECT gen_random_uuid()::text, p.id, 'REPRISE', NULL, p."quantityOnHand", p."quantityOnHand", p.price, now(), now()
FROM "Product" p WHERE p."quantityOnHand" > 0;

CREATE TRIGGER stock_movement_lot_immutable BEFORE UPDATE OR DELETE ON "StockMovementLot" FOR EACH ROW EXECUTE FUNCTION cmdpro_forbid_change();
CREATE TRIGGER sync_capture AFTER INSERT OR UPDATE OR DELETE ON "ProductLot" FOR EACH ROW EXECUTE FUNCTION cmdpro_sync_capture();
CREATE TRIGGER sync_capture AFTER INSERT OR UPDATE OR DELETE ON "StockMovementLot" FOR EACH ROW EXECUTE FUNCTION cmdpro_sync_capture();
