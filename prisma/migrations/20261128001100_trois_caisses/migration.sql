-- Étape 4 (§8) : trois caisses (réception, pharmacie, grande caisse), versements confirmés, corrections par mouvement inverse,
-- dépenses avec bénéficiaire et pièce justificative, apports hors recettes.
-- CreateEnum
CREATE TYPE "CashRegister" AS ENUM ('RECEPTION', 'PHARMACY', 'MAIN');

-- CreateEnum
CREATE TYPE "TransferStatus" AS ENUM ('PENDING', 'CONFIRMED');

-- AlterEnum
ALTER TYPE "LedgerEntryType" ADD VALUE 'FUNDING';

-- DropForeignKey
ALTER TABLE "Expense" DROP CONSTRAINT "Expense_departmentId_fkey";

-- DropIndex
DROP INDEX "CashSession_currency_closedAt_idx";

-- DropIndex

-- AlterTable
ALTER TABLE "CashOperation" ADD COLUMN     "correctsId" TEXT,
ADD COLUMN     "register" "CashRegister" NOT NULL DEFAULT 'MAIN';

-- AlterTable
ALTER TABLE "CashSession" ADD COLUMN     "register" "CashRegister" NOT NULL DEFAULT 'MAIN';

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "beneficiary" TEXT,
ADD COLUMN     "cashOperationId" TEXT,
ADD COLUMN     "receiptRef" TEXT,
ADD COLUMN     "sourceRef" TEXT,
ALTER COLUMN "departmentId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "CashTransfer" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "fromRegister" "CashRegister" NOT NULL,
    "currency" "Currency" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "status" "TransferStatus" NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "fromSessionId" TEXT NOT NULL,
    "outOperationId" TEXT NOT NULL,
    "sentById" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "receivedAmount" DECIMAL(14,2),
    "difference" DECIMAL(14,2),
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "toSessionId" TEXT,
    "inOperationId" TEXT,
    "confirmationNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "origin" TEXT NOT NULL DEFAULT 'online',

    CONSTRAINT "CashTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CashTransfer_number_key" ON "CashTransfer"("number");

-- CreateIndex
CREATE UNIQUE INDEX "CashTransfer_outOperationId_key" ON "CashTransfer"("outOperationId");

-- CreateIndex
CREATE UNIQUE INDEX "CashTransfer_inOperationId_key" ON "CashTransfer"("inOperationId");

-- CreateIndex
CREATE INDEX "CashTransfer_status_fromRegister_idx" ON "CashTransfer"("status", "fromRegister");

-- CreateIndex
CREATE UNIQUE INDEX "CashOperation_correctsId_key" ON "CashOperation"("correctsId");

-- CreateIndex
CREATE INDEX "CashSession_register_currency_closedAt_idx" ON "CashSession"("register", "currency", "closedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Expense_sourceRef_key" ON "Expense"("sourceRef");

-- CreateIndex
CREATE UNIQUE INDEX "Expense_cashOperationId_key" ON "Expense"("cashOperationId");

-- AddForeignKey
ALTER TABLE "CashOperation" ADD CONSTRAINT "CashOperation_correctsId_fkey" FOREIGN KEY ("correctsId") REFERENCES "CashOperation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Une seule session ouverte par caisse et par devise (remplace « une par devise »).
DROP INDEX IF EXISTS "CashSession_one_open_per_currency";
CREATE UNIQUE INDEX "CashSession_one_open_per_register_currency" ON "CashSession"("register", "currency") WHERE "closedAt" IS NULL;

-- Montant d'un versement jamais modifié ; seule la confirmation complète la ligne.
CREATE OR REPLACE FUNCTION cmdpro_transfer_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Un versement ne se supprime pas.'; END IF;
  IF OLD.status = 'CONFIRMED' OR NEW.amount <> OLD.amount OR NEW."fromRegister" <> OLD."fromRegister" OR NEW.currency <> OLD.currency OR NEW."outOperationId" <> OLD."outOperationId" THEN
    RAISE EXCEPTION 'Un versement confirmé ou son montant ne se modifie pas.';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER cash_transfer_guard BEFORE UPDATE OR DELETE ON "CashTransfer" FOR EACH ROW EXECUTE FUNCTION cmdpro_transfer_guard();
CREATE TRIGGER sync_capture AFTER INSERT OR UPDATE OR DELETE ON "CashTransfer" FOR EACH ROW EXECUTE FUNCTION cmdpro_sync_capture();

-- §8 : mobile money avec la référence de transaction.
ALTER TABLE "Payment" ADD COLUMN "reference" TEXT;
