// Rendez-vous : médecin créateur responsable, département, arrivée → file du médecin, consultation → Terminé,
// réaffectation (médecin initial conservé, historique), séparation entre médecins, droits de la caisse.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../src/server/db";
import { ForbiddenError } from "../../src/server/auth/actor";
import * as spec from "../../src/server/services/specialties";
import * as cons from "../../src/server/services/consultations";
import * as appts from "../../src/server/services/appointments";
import * as patients from "../../src/server/services/patients";
import * as reception from "../../src/server/services/reception";
import { actorWithRole, freshSeed } from "../helpers";

type A = Awaited<ReturnType<typeof actorWithRole>>;
let admin: A, drA: A, drB: A, recep: A, secr: A, caisse: A;
let gen = "", dept = "", p1 = "", p2 = "", p3 = "";
let n = 0;
/** Date locale (Goma) dans `days` jours, à une minute unique pour éviter les conflits d'horaire. */
const slot = (days: number) => new Date(Date.now() + days * 86400e3 + (10 + n++) * 60e3 + 2 * 3600e3).toISOString().slice(0, 16);
const status = async (id: string) => (await db.appointment.findUniqueOrThrow({ where: { id } })).status;

before(async () => {
  await freshSeed();
  [admin, drA, drB, recep, secr, caisse] = await Promise.all([
    actorWithRole("SUPER_ADMIN", { superAdmin: true }), actorWithRole("MEDECIN"), actorWithRole("MEDECIN"),
    actorWithRole("RECEPTIONNISTE"), actorWithRole("SECRETAIRE"), actorWithRole("CAISSIER"),
  ]);
  dept = (await db.department.create({ data: { code: "MED-RDV", name: "Médecine générale RDV" } })).id;
  gen = (await spec.createSpecialty(admin.actor, { name: "Médecine générale (rendez-vous)" })).id;
  await spec.assignDoctor(admin.actor, gen, drA.emp.id, dept);
  await spec.assignDoctor(admin.actor, gen, drB.emp.id, dept);
  const mk = async (lastName: string) => (await patients.createPatient(secr.actor, { lastName, firstName: "Test" }, { confirmedNotDuplicate: true })).patient!.id;
  [p1, p2, p3] = [await mk("Bahati"), await mk("Neema"), await mk("Furaha")];
});
after(() => db.$disconnect());

test("le médecin qui crée le rendez-vous en devient responsable ; département déduit ; statut Programmé", async () => {
  const a = await appts.createAppointment(drA.actor, { patientId: p1, specialtyId: gen, scheduledAt: slot(0.02), reason: "Contrôle" });
  assert.equal(a.doctorId, drA.emp.id);
  assert.equal(a.initialDoctorId, drA.emp.id, "médecin initial enregistré");
  assert.equal(a.departmentId, dept, "département de l'affectation du médecin");
  assert.equal(a.status, "SCHEDULED");
  assert.equal(appts.APPT_STATUS.SCHEDULED, "Programmé");
  await assert.rejects(appts.createAppointment(secr.actor, { patientId: p1, scheduledAt: slot(1), reason: "X" }), /médecin responsable/, "la secrétaire doit choisir le médecin");
  await assert.rejects(appts.createAppointment(caisse.actor, { patientId: p1, doctorId: drA.emp.id, scheduledAt: slot(1), reason: "X" }), ForbiddenError, "la caisse ne crée pas de rendez-vous");
});

test("parcours : confirmé → arrivée (file du médecin) → en consultation → terminé, jamais confondus", async () => {
  const a = await appts.createAppointment(secr.actor, { patientId: p2, doctorId: drA.emp.id, scheduledAt: slot(0.03), reason: "Douleurs" });
  await appts.confirmAppointment(secr.actor, a.id);
  assert.equal(await status(a.id), "CONFIRMED");
  const v = await reception.registerArrival(recep.actor, p2, { appointmentId: a.id });
  assert.equal(v.orientedToDoctorId, drA.emp.id, "le patient entre dans la file du médecin responsable");
  const arrived = await db.appointment.findUniqueOrThrow({ where: { id: a.id } });
  assert.equal(arrived.status, "WAITING"); assert.equal(arrived.visitId, v.id); assert.ok(arrived.arrivedAt);
  assert.equal(arrived.completedAt, null, "l'arrivée n'est pas la fin de consultation");
  assert.ok((await cons.doctorQueue(drA.actor)).some((x) => x.id === v.id && x.appointment?.id === a.id));
  assert.ok(!(await cons.doctorQueue(drB.actor)).some((x) => x.id === v.id), "pas dans la file d'un autre médecin");
  assert.ok((await appts.listAppointments(drA.actor, { view: "attente" })).some((x) => x.id === a.id));
  await assert.rejects(appts.cancelAppointment(secr.actor, a.id, "x"), /programmé ou confirmé/, "un patient arrivé ne s'annule pas comme un rendez-vous");
  const c = await cons.startConsultation(drA.actor, v.id, gen);
  assert.equal(await status(a.id), "IN_CONSULTATION");
  assert.ok((await appts.listAppointments(drA.actor, { view: "en-cours" })).some((x) => x.id === a.id));
  await cons.saveConsultation(drA.actor, c.id, { diagnosis: "Gastrite", observations: "RAS" });
  await cons.signConsultation(drA.actor, c.id, { closeVisit: true });
  const done = await db.appointment.findUniqueOrThrow({ where: { id: a.id }, include: { events: { orderBy: { at: "asc" } } } });
  assert.equal(done.status, "COMPLETED"); assert.ok(done.completedAt);
  assert.deepEqual(done.events.map((e) => e.status), ["SCHEDULED", "CONFIRMED", "ARRIVED", "WAITING", "IN_CONSULTATION", "COMPLETED"]);
  assert.ok(!(await appts.listAppointments(drA.actor, { view: "attente" })).some((x) => x.id === a.id), "sorti de la liste active");
  assert.ok((await appts.listAppointments(drA.actor, { view: "historique" })).some((x) => x.id === a.id), "conservé dans l'historique");
  assert.ok((await appts.listAppointments(drA.actor, { view: "terminees" })).some((x) => x.id === a.id));
  const detail = await appts.getAppointment(drA.actor, a.id);
  assert.equal(detail!.medical![0].diagnosis, "Gastrite", "rendez-vous lié au dossier médical");
});

test("réaffectation : médecin absent → nouveau médecin, initial conservé, historique ; patient arrivé transféré dans la file", async () => {
  const a = await appts.createAppointment(drA.actor, { patientId: p3, scheduledAt: slot(0.04), reason: "Suivi" });
  await assert.rejects(appts.reassignAppointment(secr.actor, a.id, { doctorId: drB.emp.id }), /motif/);
  await appts.reassignAppointment(secr.actor, a.id, { doctorId: drB.emp.id, reason: "Dr A absent" });
  let r = await db.appointment.findUniqueOrThrow({ where: { id: a.id } });
  assert.equal(r.doctorId, drB.emp.id); assert.equal(r.initialDoctorId, drA.emp.id); assert.equal(r.status, "SCHEDULED", "avant l'arrivée le statut reste");
  const v = await reception.registerArrival(recep.actor, p3, { appointmentId: a.id });
  assert.equal(v.orientedToDoctorId, drB.emp.id, "arrivée chez le médecin désigné");
  await assert.rejects(appts.reassignAppointment(recep.actor, a.id, { doctorId: drA.emp.id, reason: "x" }), ForbiddenError, "réaffecter : droit Rendez-vous — Modifier");
  await appts.reassignAppointment(secr.actor, a.id, { doctorId: drA.emp.id, reason: "Dr A revenu" });
  r = await db.appointment.findUniqueOrThrow({ where: { id: a.id } });
  assert.equal(r.status, "TRANSFERRED"); assert.equal(r.initialDoctorId, drA.emp.id);
  assert.equal((await db.visit.findUniqueOrThrow({ where: { id: v.id } })).orientedToDoctorId, drA.emp.id, "le passage suit dans la file du nouveau médecin");
  const ev = await db.appointmentEvent.findMany({ where: { appointmentId: a.id, fromDoctorId: { not: null } }, orderBy: { at: "asc" } });
  assert.deepEqual(ev.map((e) => [e.fromDoctorId, e.toDoctorId, e.reason]), [[drA.emp.id, drB.emp.id, "Dr A absent"], [drB.emp.id, drA.emp.id, "Dr A revenu"]]);
  assert.ok(await db.auditLog.findFirst({ where: { entityId: a.id, action: "REASSIGN" } }));
  await cons.startConsultation(drA.actor, v.id, gen);
  assert.equal(await status(a.id), "IN_CONSULTATION");
  await assert.rejects(appts.reassignAppointment(secr.actor, a.id, { doctorId: drB.emp.id, reason: "x" }), /consultation a déjà commencé/);
});

test("séparation : chaque médecin ne voit que ses rendez-vous ; l'accueil voit tout ; la caisse n'a pas accès", async () => {
  const mine = await appts.createAppointment(drB.actor, { patientId: p1, scheduledAt: slot(2), reason: "Privé B" });
  const listA = await appts.listAppointments(drA.actor, {});
  assert.ok(!listA.some((x) => x.id === mine.id), "Dr A ne voit pas le rendez-vous de Dr B");
  assert.ok(listA.every((x) => x.doctorId === drA.emp.id || x.initialDoctorId === drA.emp.id));
  assert.ok((await appts.listAppointments(drB.actor, {})).some((x) => x.id === mine.id));
  assert.ok((await appts.listAppointments(recep.actor, {})).some((x) => x.id === mine.id));
  await assert.rejects(appts.getAppointment(drA.actor, mine.id), ForbiddenError);
  await assert.rejects(appts.cancelAppointment(drA.actor, mine.id, "pas à moi"), ForbiddenError);
  await assert.rejects(appts.reassignAppointment(drA.actor, mine.id, { doctorId: drA.emp.id, reason: "x" }), ForbiddenError);
  await assert.rejects(appts.listAppointments(caisse.actor, {}), ForbiddenError, "la caisse : aucune donnée de rendez-vous");
  await assert.rejects(cons.getConsultation(caisse.actor, (await db.consultation.findFirstOrThrow()).id), ForbiddenError, "ni données médicales");
  const recDetail = await appts.getAppointment(recep.actor, mine.id);
  assert.equal(recDetail!.medical, null, "l'accueil ne voit pas le volet médical");
});

test("absent, annulation, report : sorties tracées ; passage annulé à l'accueil → rendez-vous annulé", async () => {
  const a = await appts.createAppointment(drA.actor, { patientId: p1, scheduledAt: slot(1), reason: "A" });
  await appts.markMissed(drA.actor, a.id);
  assert.equal(await status(a.id), "MISSED"); assert.equal(appts.APPT_STATUS.MISSED, "Absent");
  const b = await appts.createAppointment(drA.actor, { patientId: p1, scheduledAt: slot(0.05), reason: "B" });
  const v = await reception.registerArrival(recep.actor, p1, { appointmentId: b.id });
  await reception.cancelVisit(recep.actor, v.id, "Patient reparti");
  assert.equal(await status(b.id), "CANCELLED");
  const c = await appts.createAppointment(drA.actor, { patientId: p1, scheduledAt: slot(3), reason: "C" });
  const c2 = await appts.rescheduleAppointment(drA.actor, c.id, { scheduledAt: slot(4) });
  assert.equal(c2.initialDoctorId, drA.emp.id, "le report garde le médecin initial");
  const counts = await appts.viewCounts(recep.actor, { from: new Date(Date.now() - 86400e3), to: new Date(Date.now() + 86400e3) });
  assert.ok((counts.terminees ?? 0) >= 1 && (counts["en-cours"] ?? 0) >= 1);
});
