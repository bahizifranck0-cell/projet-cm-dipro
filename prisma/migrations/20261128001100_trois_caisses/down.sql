ALTER TABLE "Payment" DROP COLUMN "reference";
DROP TRIGGER IF EXISTS sync_capture ON "CashTransfer";
DROP TRIGGER IF EXISTS cash_transfer_guard ON "CashTransfer";
DROP FUNCTION IF EXISTS cmdpro_transfer_guard();
DROP TABLE IF EXISTS "CashTransfer";
DROP INDEX IF EXISTS "CashSession_one_open_per_register_currency";
ALTER TABLE "Expense" DROP COLUMN "beneficiary", DROP COLUMN "receiptRef", DROP COLUMN "sourceRef", DROP COLUMN "cashOperationId";
ALTER TABLE "CashOperation" DROP COLUMN "correctsId", DROP COLUMN "register";
ALTER TABLE "CashSession" DROP COLUMN "register";
CREATE UNIQUE INDEX "CashSession_one_open_per_currency" ON "CashSession"("currency") WHERE "closedAt" IS NULL;
DROP TYPE "CashRegister"; DROP TYPE "TransferStatus";
-- La valeur FUNDING de LedgerEntryType ne peut pas être retirée simplement (PostgreSQL).
