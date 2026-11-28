ALTER TABLE "Visit" DROP CONSTRAINT IF EXISTS "Visit_coverageVoucherId_fkey";
ALTER TABLE "Invoice" DROP CONSTRAINT IF EXISTS "Invoice_companyId_fkey";
DROP TABLE IF EXISTS "CoverageVoucher";
DROP TABLE IF EXISTS "Company";
ALTER TABLE "Invoice" DROP COLUMN "companyId", DROP COLUMN "period";
ALTER TABLE "Charge" DROP COLUMN "companyId", DROP COLUMN "voucherId";
DROP TYPE "VoucherStatus";
-- La valeur COMPANY de InvoiceType ne peut pas être retirée simplement (PostgreSQL).
