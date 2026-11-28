DROP TABLE IF EXISTS "PatientAllergy";
ALTER TABLE "Patient" DROP COLUMN IF EXISTS "bloodGroup", DROP COLUMN IF EXISTS "archivedAt", DROP COLUMN IF EXISTS "archivedById", DROP COLUMN IF EXISTS "archiveReason";
DROP TYPE IF EXISTS "BloodGroup", "AllergySeverity";
