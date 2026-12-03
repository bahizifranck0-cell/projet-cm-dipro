-- Retour arrière : supprime les colonnes du parcours et ramène les statuts à l'ancien jeu de valeurs.
ALTER TABLE "Appointment" DROP CONSTRAINT IF EXISTS "Appointment_visitId_fkey";
ALTER TABLE "Appointment" DROP CONSTRAINT IF EXISTS "Appointment_initialDoctorId_fkey";
DROP INDEX IF EXISTS "Appointment_visitId_key";
ALTER TABLE "Appointment" DROP COLUMN "arrivedAt", DROP COLUMN "completedAt", DROP COLUMN "initialDoctorId", DROP COLUMN "visitId";
ALTER TABLE "AppointmentEvent" DROP COLUMN "fromDoctorId", DROP COLUMN "toDoctorId";
CREATE TYPE "AppointmentStatus_old" AS ENUM ('SCHEDULED', 'HONORED', 'MISSED', 'CANCELLED', 'RESCHEDULED');
ALTER TABLE "Appointment" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Appointment" ALTER COLUMN "status" TYPE "AppointmentStatus_old" USING (CASE
  WHEN "status"::text IN ('CONFIRMED') THEN 'SCHEDULED' WHEN "status"::text IN ('ARRIVED','WAITING','IN_CONSULTATION','TRANSFERRED','COMPLETED') THEN 'HONORED' ELSE "status"::text END)::"AppointmentStatus_old";
ALTER TABLE "AppointmentEvent" ALTER COLUMN "status" TYPE "AppointmentStatus_old" USING (CASE
  WHEN "status"::text IN ('CONFIRMED') THEN 'SCHEDULED' WHEN "status"::text IN ('ARRIVED','WAITING','IN_CONSULTATION','TRANSFERRED','COMPLETED') THEN 'HONORED' ELSE "status"::text END)::"AppointmentStatus_old";
DROP TYPE "AppointmentStatus";
ALTER TYPE "AppointmentStatus_old" RENAME TO "AppointmentStatus";
ALTER TABLE "Appointment" ALTER COLUMN "status" SET DEFAULT 'SCHEDULED';
