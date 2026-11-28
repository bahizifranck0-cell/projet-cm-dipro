-- Fondations (cahier des charges §4, §9, §12) : traçabilité et synchronisation sur toutes les tables,
-- cahier du patient, file d'envoi de synchronisation. Ajouts uniquement. Annulation : down.sql

-- CreateEnum
CREATE TYPE "TimelineType" AS ENUM ('PATIENT', 'APPOINTMENT', 'VISIT', 'CONSULTATION', 'VITAL_SIGNS', 'PRESCRIPTION', 'DISPENSATION', 'LAB', 'TRANSFUSION', 'ADMISSION', 'BED', 'DISCHARGE', 'INVOICE', 'PAYMENT', 'EXIT_AUTHORIZATION', 'COVERAGE', 'CORRECTION');

-- CreateEnum
CREATE TYPE "TimelineAudience" AS ENUM ('MEDICAL', 'FINANCIAL', 'ADMINISTRATIVE');

-- DropIndex

-- AlterTable
ALTER TABLE "Admission" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "AdmissionNote" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Appointment" ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "AppointmentEvent" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "ApprovalRule" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "AttendanceRecord" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "syncId" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Bed" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "BedAssignment" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "CashOperation" ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "CashReconciliation" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "CashSession" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Charge" ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Consultation" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "CreditRequest" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Debt" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Department" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Discount" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "DoctorAssignment" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Employee" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online';

-- AlterTable
ALTER TABLE "EmployeeContract" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Evaluation" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "ExchangeRate" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "ExpenseCategory" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "FormTemplate" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "LabRequest" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "LabRequestItem" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "LabSample" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "LabTest" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "LeaveRequest" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "LedgerEntry" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "syncId" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "MaternityRecord" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Newborn" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Patient" ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online';

-- AlterTable
ALTER TABLE "PatientAccount" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "PaymentMethod" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "PayrollItem" ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Payslip" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Permission" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Prescription" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "PrescriptionItem" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online';

-- AlterTable
ALTER TABLE "Referral" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Role" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online';

-- AlterTable
ALTER TABLE "RolePermission" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Room" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Sale" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "SaleItem" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Sequence" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Setting" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online';

-- AlterTable
ALTER TABLE "ShiftAssignment" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Specialty" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "SpecialtyDepartment" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "StockMovement" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "StoredFile" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "TariffItem" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online';

-- AlterTable
ALTER TABLE "Visit" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "PatientTimelineEntry" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "type" "TimelineType" NOT NULL,
    "audience" "TimelineAudience" NOT NULL,
    "summary" TEXT NOT NULL,
    "department" TEXT,
    "authorId" TEXT,
    "authorRole" TEXT,
    "visitId" TEXT,
    "admissionId" TEXT,
    "refType" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "correctsId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "origin" TEXT NOT NULL DEFAULT 'online',

    CONSTRAINT "PatientTimelineEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncOutbox" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "seq" BIGSERIAL NOT NULL,
    "tableName" TEXT NOT NULL,
    "rowId" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "origin" TEXT NOT NULL DEFAULT 'online',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,

    CONSTRAINT "SyncOutbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncState" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncState_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "SyncConflict" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "tableName" TEXT NOT NULL,
    "rowId" TEXT NOT NULL,
    "localPayload" JSONB NOT NULL,
    "remotePayload" JSONB NOT NULL,
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "resolution" TEXT,

    CONSTRAINT "SyncConflict_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PatientTimelineEntry_patientId_at_idx" ON "PatientTimelineEntry"("patientId", "at");

-- CreateIndex
CREATE INDEX "PatientTimelineEntry_refType_refId_idx" ON "PatientTimelineEntry"("refType", "refId");

-- CreateIndex
CREATE UNIQUE INDEX "SyncOutbox_seq_key" ON "SyncOutbox"("seq");

-- CreateIndex
CREATE INDEX "SyncOutbox_sentAt_seq_idx" ON "SyncOutbox"("sentAt", "seq");

-- CreateIndex
CREATE INDEX "SyncConflict_resolvedAt_idx" ON "SyncConflict"("resolvedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AuditLog_syncId_key" ON "AuditLog"("syncId");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerEntry_syncId_key" ON "LedgerEntry"("syncId");

-- AddForeignKey
ALTER TABLE "PatientTimelineEntry" ADD CONSTRAINT "PatientTimelineEntry_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PatientTimelineEntry" ADD CONSTRAINT "PatientTimelineEntry_correctsId_fkey" FOREIGN KEY ("correctsId") REFERENCES "PatientTimelineEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ─── Cahier du patient : jamais modifié ni supprimé (§9) ───
CREATE TRIGGER patient_timeline_immutable   BEFORE UPDATE OR DELETE ON "PatientTimelineEntry" FOR EACH ROW EXECUTE FUNCTION cmdpro_forbid_change();
CREATE TRIGGER patient_timeline_no_truncate BEFORE TRUNCATE ON "PatientTimelineEntry" EXECUTE FUNCTION cmdpro_forbid_change();

-- ─── File d'envoi de synchronisation (§4) ───
-- Chaque écriture d'une table métier ajoute, dans la même transaction, une ligne à "SyncOutbox".
-- Pendant l'application de données reçues d'un autre serveur, poser SET LOCAL cmdpro.sync_apply = 'on' pour ne pas les renvoyer.
CREATE OR REPLACE FUNCTION cmdpro_sync_capture() RETURNS trigger AS $$
DECLARE
  rec jsonb;
  rid text;
BEGIN
  IF coalesce(current_setting('cmdpro.sync_apply', true), '') = 'on' THEN
    RETURN NULL;
  END IF;
  rec := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  -- Identifiant de la ligne : id, syncId, ou clé naturelle (clé de réglage, chemin de fichier, code, clé composée)
  rid := coalesce(rec->>'syncId', rec->>'id', rec->>'key', rec->>'path', rec->>'code',
                  concat_ws(':', rec->>'roleId', rec->>'permissionId', rec->>'specialtyId', rec->>'departmentId'));
  INSERT INTO "SyncOutbox" ("tableName", "rowId", "operation", "payload", "origin")
  VALUES (TG_TABLE_NAME, rid, TG_OP, rec, coalesce(rec->>'origin', 'online'));
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- Toutes les tables métier, sauf : la file elle-même, l'état et les conflits de synchro,
-- les sessions de connexion (propres à chaque serveur), les compteurs de numérotation et la table de Prisma.
DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      AND table_name NOT IN ('SyncOutbox', 'SyncState', 'SyncConflict', 'Session', 'Sequence', '_prisma_migrations')
  LOOP
    EXECUTE format('CREATE TRIGGER sync_capture AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION cmdpro_sync_capture()', t);
  END LOOP;
END $$;
