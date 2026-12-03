-- Bibliothèque documentaire : classement par nature, département d'origine, archivage, import manuel.
CREATE TYPE "DocumentStatus" AS ENUM ('ACTIVE', 'ARCHIVED', 'TRASHED');

ALTER TABLE "Document"
  ADD COLUMN "folder" TEXT NOT NULL DEFAULT 'autres.non-classes',
  ADD COLUMN "departmentId" TEXT,
  ADD COLUMN "status" "DocumentStatus" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN "source" TEXT NOT NULL DEFAULT 'generated',
  ADD COLUMN "originalName" TEXT,
  ADD COLUMN "description" TEXT,
  ADD COLUMN "updatedById" TEXT,
  ADD COLUMN "archivedAt" TIMESTAMP(3);

ALTER TABLE "Document" ADD CONSTRAINT "Document_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Document_folder_status_createdAt_idx" ON "Document"("folder", "status", "createdAt");
CREATE INDEX "Document_sha256_idx" ON "Document"("sha256");

-- Classement des documents déjà enregistrés, selon leur nature (aucun fichier n'est déplacé ni copié).
UPDATE "Document" SET "folder" = CASE "type"
  WHEN 'RECEIPT' THEN 'finances.recus'
  WHEN 'INVOICE' THEN 'finances.factures'
  WHEN 'LAB_RESULT' THEN 'laboratoire.resultats'
  WHEN 'PRESCRIPTION' THEN 'medical.ordonnances'
  WHEN 'APPOINTMENT' THEN 'rendez-vous.confirmations'
  WHEN 'PAYSLIP' THEN 'rh.bulletins'
  WHEN 'MEDICAL' THEN 'medical.documents'
  WHEN 'ADMINISTRATIVE' THEN 'rh.administratifs'
  WHEN 'REPORT' THEN CASE
    WHEN "title" LIKE 'Rapport consolidé%' THEN 'rapports.consolides'
    WHEN "title" LIKE 'Rapport financier%' OR "title" LIKE 'Rapport des caisses%' OR "title" LIKE 'Rapport de caisse%' OR "title" LIKE 'Livre de caisse%' OR "title" LIKE '%entreprise%' THEN 'rapports.financiers'
    WHEN "title" LIKE 'Rapport des ressources humaines%' THEN 'rapports.rh'
    WHEN "title" LIKE 'Rapport du département%' OR "title" LIKE 'Rapport par département%' THEN 'rapports.departements'
    WHEN "title" LIKE 'Vue générale%' THEN 'rapports.generaux'
    WHEN "title" LIKE 'Cahier%' THEN 'medical.documents'
    ELSE 'rapports.activites' END
  ELSE 'autres.non-classes' END;

-- Département d'origine : celui de la personne qui a produit le document.
UPDATE "Document" d SET "departmentId" = COALESCE(u."departmentId", e."departmentId")
FROM "User" u LEFT JOIN "Employee" e ON e."id" = u."employeeId"
WHERE u."id" = d."createdById" AND d."departmentId" IS NULL;
