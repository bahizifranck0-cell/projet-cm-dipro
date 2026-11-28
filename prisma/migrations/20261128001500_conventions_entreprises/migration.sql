-- Étape 8 (§8) : entreprises sous convention, bons de prise en charge, relevé mensuel facturé à l'entreprise.
-- CreateEnum
CREATE TYPE "VoucherStatus" AS ENUM ('ACTIVE', 'CANCELLED');

-- AlterEnum
ALTER TYPE "InvoiceType" ADD VALUE 'COMPANY';

-- DropIndex

-- AlterTable
ALTER TABLE "Charge" ADD COLUMN     "companyId" TEXT,
ADD COLUMN     "voucherId" TEXT;

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "companyId" TEXT,
ADD COLUMN     "period" TEXT;

-- CreateTable
CREATE TABLE "Company" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contactName" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "currency" "Currency" NOT NULL DEFAULT 'USD',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "origin" TEXT NOT NULL DEFAULT 'online',

    CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoverageVoucher" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "voucherNumber" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "holderName" TEXT,
    "validUntil" DATE,
    "status" "VoucherStatus" NOT NULL DEFAULT 'ACTIVE',
    "registeredById" TEXT NOT NULL,
    "registeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "origin" TEXT NOT NULL DEFAULT 'online',

    CONSTRAINT "CoverageVoucher_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Company_code_key" ON "Company"("code");

-- CreateIndex
CREATE INDEX "CoverageVoucher_patientId_idx" ON "CoverageVoucher"("patientId");

-- CreateIndex
CREATE UNIQUE INDEX "CoverageVoucher_companyId_voucherNumber_key" ON "CoverageVoucher"("companyId", "voucherNumber");

-- AddForeignKey
UPDATE "Visit" SET "coverageVoucherId" = NULL WHERE "coverageVoucherId" IS NOT NULL AND "coverageVoucherId" NOT IN (SELECT id FROM "CoverageVoucher");
ALTER TABLE "Visit" ADD CONSTRAINT "Visit_coverageVoucherId_fkey" FOREIGN KEY ("coverageVoucherId") REFERENCES "CoverageVoucher"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoverageVoucher" ADD CONSTRAINT "CoverageVoucher_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoverageVoucher" ADD CONSTRAINT "CoverageVoucher_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;


CREATE INDEX "Charge_companyId_invoiceId_idx" ON "Charge"("companyId", "invoiceId");
CREATE TRIGGER sync_capture AFTER INSERT OR UPDATE OR DELETE ON "Company" FOR EACH ROW EXECUTE FUNCTION cmdpro_sync_capture();
CREATE TRIGGER sync_capture AFTER INSERT OR UPDATE OR DELETE ON "CoverageVoucher" FOR EACH ROW EXECUTE FUNCTION cmdpro_sync_capture();
