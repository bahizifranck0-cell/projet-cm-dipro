DROP INDEX IF EXISTS "Document_sha256_idx";
DROP INDEX IF EXISTS "Document_folder_status_createdAt_idx";
ALTER TABLE "Document" DROP CONSTRAINT IF EXISTS "Document_departmentId_fkey";
ALTER TABLE "Document" DROP COLUMN IF EXISTS "folder", DROP COLUMN IF EXISTS "departmentId", DROP COLUMN IF EXISTS "status", DROP COLUMN IF EXISTS "source",
  DROP COLUMN IF EXISTS "originalName", DROP COLUMN IF EXISTS "description", DROP COLUMN IF EXISTS "updatedById", DROP COLUMN IF EXISTS "archivedAt";
DROP TYPE IF EXISTS "DocumentStatus";
