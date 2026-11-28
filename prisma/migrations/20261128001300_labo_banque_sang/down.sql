DROP TABLE IF EXISTS "BloodUnit";
DROP FUNCTION IF EXISTS cmdpro_blood_unit_guard();
ALTER TABLE "LabRequestItem" DROP COLUMN "interpretation";
ALTER TABLE "LabRequest" DROP COLUMN "critical", DROP COLUMN "criticalAlertAt";
DROP TYPE "BloodUnitStatus"; DROP TYPE "BloodComponent"; DROP TYPE "LabInterpretation";
