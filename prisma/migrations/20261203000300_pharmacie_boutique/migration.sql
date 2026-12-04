-- Pharmacie : Boutique & Consommation unifiées (une vente = une transaction, mode de paiement, origine, ordonnance).
ALTER TABLE "Sale" ADD COLUMN "requestKey" TEXT;
ALTER TABLE "Sale" ADD COLUMN "paymentMode" TEXT;
ALTER TABLE "Sale" ADD COLUMN "channel" TEXT NOT NULL DEFAULT 'PHARMACIE';
ALTER TABLE "Sale" ADD COLUMN "customerPhone" TEXT;
ALTER TABLE "Sale" ADD COLUMN "admissionId" TEXT;
ALTER TABLE "Sale" ADD COLUMN "prescriptionId" TEXT;
CREATE UNIQUE INDEX "Sale_requestKey_key" ON "Sale"("requestKey");
CREATE INDEX "Sale_patientId_createdAt_idx" ON "Sale"("patientId", "createdAt");
CREATE INDEX "Sale_prescriptionId_idx" ON "Sale"("prescriptionId");

-- Ventes existantes : mode déduit de la facture (payée → CASH, sinon à régler à la caisse). Rien n'est supprimé.
UPDATE "Sale" s SET "paymentMode" = CASE WHEN i.status = 'PAID' THEN 'CASH' ELSE 'INVOICE' END
FROM "Invoice" i WHERE i."saleId" = s.id AND s."paymentMode" IS NULL;
