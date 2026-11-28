-- Étape 6 (§7) : interprétation Normal / Anormal / Critique avec alerte au médecin ; banque de sang.
-- CreateEnum
CREATE TYPE "LabInterpretation" AS ENUM ('NORMAL', 'ABNORMAL', 'CRITICAL');

-- CreateEnum
CREATE TYPE "BloodComponent" AS ENUM ('WHOLE_BLOOD', 'RED_CELLS', 'PLASMA', 'PLATELETS');

-- CreateEnum
CREATE TYPE "BloodUnitStatus" AS ENUM ('AVAILABLE', 'TRANSFUSED', 'DISCARDED');

-- DropIndex

-- AlterTable
ALTER TABLE "LabRequest" ADD COLUMN     "critical" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "criticalAlertAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "LabRequestItem" ADD COLUMN     "interpretation" "LabInterpretation";

-- CreateTable
CREATE TABLE "BloodUnit" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "bloodGroup" "BloodGroup" NOT NULL,
    "component" "BloodComponent" NOT NULL DEFAULT 'WHOLE_BLOOD',
    "volumeMl" INTEGER,
    "collectedAt" DATE,
    "expiryDate" DATE NOT NULL,
    "source" TEXT,
    "status" "BloodUnitStatus" NOT NULL DEFAULT 'AVAILABLE',
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "receivedById" TEXT NOT NULL,
    "patientId" TEXT,
    "admissionId" TEXT,
    "transfusedAt" TIMESTAMP(3),
    "transfusedById" TEXT,
    "discardedAt" TIMESTAMP(3),
    "discardedById" TEXT,
    "outReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "origin" TEXT NOT NULL DEFAULT 'online',

    CONSTRAINT "BloodUnit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BloodUnit_number_key" ON "BloodUnit"("number");

-- CreateIndex
CREATE INDEX "BloodUnit_status_bloodGroup_expiryDate_idx" ON "BloodUnit"("status", "bloodGroup", "expiryDate");

-- CreateIndex
CREATE INDEX "BloodUnit_patientId_idx" ON "BloodUnit"("patientId");

-- AddForeignKey
ALTER TABLE "BloodUnit" ADD CONSTRAINT "BloodUnit_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Résultats existants : interprétation déduite de l'ancien repère.
UPDATE "LabRequestItem" SET "interpretation" = CASE WHEN flag = 'normal' THEN 'NORMAL'::"LabInterpretation" ELSE 'ABNORMAL'::"LabInterpretation" END
WHERE flag IS NOT NULL AND flag <> '';

-- Une poche ne se supprime jamais ; une fois transfusée ou écartée, elle ne change plus.
CREATE OR REPLACE FUNCTION cmdpro_blood_unit_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Une poche de sang ne se supprime pas.'; END IF;
  IF OLD.status <> 'AVAILABLE' THEN RAISE EXCEPTION 'Une poche transfusée ou écartée ne se modifie plus.'; END IF;
  IF NEW."bloodGroup" <> OLD."bloodGroup" OR NEW.number <> OLD.number OR NEW."expiryDate" <> OLD."expiryDate" OR NEW.component <> OLD.component THEN
    RAISE EXCEPTION 'Les caractéristiques d''une poche ne se modifient pas.';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER blood_unit_guard BEFORE UPDATE OR DELETE ON "BloodUnit" FOR EACH ROW EXECUTE FUNCTION cmdpro_blood_unit_guard();
CREATE TRIGGER sync_capture AFTER INSERT OR UPDATE OR DELETE ON "BloodUnit" FOR EACH ROW EXECUTE FUNCTION cmdpro_sync_capture();
