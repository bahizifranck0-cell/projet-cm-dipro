-- Rendez-vous : parcours complet (Programmé → Confirmé → Arrivé → En attente → En consultation → Terminé,
-- Transféré, Annulé, Absent, Reporté), médecin initial conservé, passage lié, réaffectations tracées.

-- AlterEnum : « Honoré » (arrivée enregistrée) est remplacé par les étapes du parcours
BEGIN;
CREATE TYPE "AppointmentStatus_new" AS ENUM ('SCHEDULED', 'CONFIRMED', 'ARRIVED', 'WAITING', 'IN_CONSULTATION', 'TRANSFERRED', 'COMPLETED', 'CANCELLED', 'MISSED', 'RESCHEDULED');
ALTER TABLE "Appointment" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Appointment" ALTER COLUMN "status" TYPE "AppointmentStatus_new"
  USING (CASE WHEN "status"::text = 'HONORED' THEN 'COMPLETED' ELSE "status"::text END)::"AppointmentStatus_new";
-- Dans l'historique, « Honoré » correspondait à l'enregistrement de l'arrivée
ALTER TABLE "AppointmentEvent" ALTER COLUMN "status" TYPE "AppointmentStatus_new"
  USING (CASE WHEN "status"::text = 'HONORED' THEN 'ARRIVED' ELSE "status"::text END)::"AppointmentStatus_new";
ALTER TYPE "AppointmentStatus" RENAME TO "AppointmentStatus_old";
ALTER TYPE "AppointmentStatus_new" RENAME TO "AppointmentStatus";
DROP TYPE "AppointmentStatus_old";
ALTER TABLE "Appointment" ALTER COLUMN "status" SET DEFAULT 'SCHEDULED';
COMMIT;

-- AlterTable
ALTER TABLE "Appointment" ADD COLUMN     "arrivedAt" TIMESTAMP(3),
ADD COLUMN     "completedAt" TIMESTAMP(3),
ADD COLUMN     "initialDoctorId" TEXT,
ADD COLUMN     "visitId" TEXT;

-- AlterTable
ALTER TABLE "AppointmentEvent" ADD COLUMN     "fromDoctorId" TEXT,
ADD COLUMN     "toDoctorId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Appointment_visitId_key" ON "Appointment"("visitId");

-- AddForeignKey
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_initialDoctorId_fkey" FOREIGN KEY ("initialDoctorId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "Visit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Reprise des données : médecin initial = médecin actuel
UPDATE "Appointment" SET "initialDoctorId" = "doctorId" WHERE "initialDoctorId" IS NULL;

-- Reprise : passage ouvert à l'arrivée (motif « Rendez-vous RDV-… » posé par l'accueil)
UPDATE "Appointment" a SET "visitId" = v.id, "arrivedAt" = v."arrivedAt"
FROM (
  SELECT DISTINCT ON (ap.id) ap.id AS appt_id, vi.id, vi."arrivedAt"
  FROM "Appointment" ap JOIN "Visit" vi ON vi."patientId" = ap."patientId" AND vi.reason LIKE 'Rendez-vous ' || ap.number || '%'
  WHERE ap.status = 'COMPLETED'
  ORDER BY ap.id, vi."arrivedAt"
) v
WHERE a.id = v.appt_id AND NOT EXISTS (SELECT 1 FROM "Appointment" x WHERE x."visitId" = v.id);

-- Reprise : statut aligné sur le passage
UPDATE "Appointment" a SET status = CASE v.status::text
    WHEN 'WAITING' THEN 'WAITING'::"AppointmentStatus"
    WHEN 'ORIENTED' THEN 'WAITING'::"AppointmentStatus"
    WHEN 'IN_CONSULTATION' THEN 'IN_CONSULTATION'::"AppointmentStatus"
    WHEN 'CANCELLED' THEN 'CANCELLED'::"AppointmentStatus"
    ELSE 'COMPLETED'::"AppointmentStatus" END,
  "completedAt" = CASE WHEN v.status::text IN ('CLOSED', 'ADMITTED') THEN COALESCE(v."closedAt", v."arrivedAt") ELSE NULL END
FROM "Visit" v WHERE a."visitId" = v.id;
