-- Finance / Caisse / Crédits : échéance des dettes et justificatif des dépenses (aucune donnée supprimée).
ALTER TABLE "Debt" ADD COLUMN "dueDate" TIMESTAMP(3);
UPDATE "Debt" SET "dueDate" = "createdAt" + INTERVAL '30 days' WHERE "dueDate" IS NULL;
CREATE INDEX "Debt_dueDate_idx" ON "Debt"("dueDate");
ALTER TABLE "Expense" ADD COLUMN "receiptDocumentId" TEXT;
