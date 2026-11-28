-- Étape 3 (§7) : constantes, compléments de consultation, bon de convention sur le passage. Ajouts uniquement. Annulation : down.sql

-- DropIndex

-- AlterTable
ALTER TABLE "Visit" ADD COLUMN     "coverageVoucherId" TEXT;

-- CreateTable
CREATE TABLE "VitalSigns" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "visitId" TEXT,
    "consultationId" TEXT,
    "admissionId" TEXT,
    "temperature" DECIMAL(4,1),
    "systolic" INTEGER,
    "diastolic" INTEGER,
    "pulse" INTEGER,
    "respiratoryRate" INTEGER,
    "spo2" INTEGER,
    "weightKg" DECIMAL(5,1),
    "heightCm" DECIMAL(5,1),
    "glycemia" DECIMAL(5,2),
    "notes" TEXT,
    "recordedById" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "origin" TEXT NOT NULL DEFAULT 'online',

    CONSTRAINT "VitalSigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConsultationAddendum" (
    "id" TEXT NOT NULL,
    "consultationId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "signedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "origin" TEXT NOT NULL DEFAULT 'online',

    CONSTRAINT "ConsultationAddendum_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VitalSigns_patientId_recordedAt_idx" ON "VitalSigns"("patientId", "recordedAt");

-- CreateIndex
CREATE INDEX "VitalSigns_consultationId_idx" ON "VitalSigns"("consultationId");

-- CreateIndex
CREATE INDEX "ConsultationAddendum_consultationId_idx" ON "ConsultationAddendum"("consultationId");

-- Synchronisation (§4) et inaltérabilité (constantes et compléments ne se modifient ni ne se suppriment)
CREATE TRIGGER sync_capture AFTER INSERT OR UPDATE OR DELETE ON "VitalSigns" FOR EACH ROW EXECUTE FUNCTION cmdpro_sync_capture();
CREATE TRIGGER sync_capture AFTER INSERT OR UPDATE OR DELETE ON "ConsultationAddendum" FOR EACH ROW EXECUTE FUNCTION cmdpro_sync_capture();
CREATE TRIGGER vital_signs_immutable BEFORE UPDATE OR DELETE ON "VitalSigns" FOR EACH ROW EXECUTE FUNCTION cmdpro_forbid_change();
CREATE TRIGGER consultation_addendum_immutable BEFORE UPDATE OR DELETE ON "ConsultationAddendum" FOR EACH ROW EXECUTE FUNCTION cmdpro_forbid_change();
