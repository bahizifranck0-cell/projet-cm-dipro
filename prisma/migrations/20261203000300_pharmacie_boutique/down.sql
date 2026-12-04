DROP INDEX IF EXISTS "Sale_prescriptionId_idx";
DROP INDEX IF EXISTS "Sale_patientId_createdAt_idx";
DROP INDEX IF EXISTS "Sale_requestKey_key";
ALTER TABLE "Sale" DROP COLUMN "prescriptionId", DROP COLUMN "admissionId", DROP COLUMN "customerPhone", DROP COLUMN "channel", DROP COLUMN "paymentMode", DROP COLUMN "requestKey";
