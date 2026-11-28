// Étape 3 (§7) : consultation payée d'avance, constantes, complément signé après clôture.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../src/server/db";
import { ForbiddenError, ValidationError } from "../../src/server/auth/actor";
import * as patients from "../../src/server/services/patients";
import * as reception from "../../src/server/services/reception";
import * as spec from "../../src/server/services/specialties";
import * as cons from "../../src/server/services/consultations";
import * as billing from "../../src/server/services/billing";
import * as hosp from "../../src/server/services/hospitalization";
import { actorWithRole, freshSeed } from "../helpers";

type A = Awaited<ReturnType<typeof actorWithRole>>;
let secr: A, recep: A, doc: A, doc2: A, other: A, nurse: A, hp: A, admin: A;
let genId = "", dentId = "";
const newPatient = async (l: string) => (await patients.createPatient(secr.actor, { lastName: l, firstName: "Test", phone: `09${Math.floor(Math.random() * 1e8)}` }, { confirmedNotDuplicate: true })).patient!;

before(async () => {
  await freshSeed();
  await db.setting.update({ where: { key: "consultations.prepaymentRequired" }, data: { value: true } }); // règle du §7 active
  [secr, recep, doc, doc2, other, nurse, hp, admin] = await Promise.all(["SECRETAIRE", "RECEPTIONNISTE", "MEDECIN", "MEDECIN", "MEDECIN", "INFIRMIER", "RESP_URGENCES_HOSPITALISATION", "SUPER_ADMIN"]
    .map((r) => actorWithRole(r, { superAdmin: r === "SUPER_ADMIN" })));
  genId = (await spec.createSpecialty(admin.actor, { name: "Médecine générale" })).id;
  dentId = (await spec.createSpecialty(admin.actor, { name: "Dentisterie" })).id;
  await spec.assignDoctor(admin.actor, genId, doc.emp.id);
  await spec.assignDoctor(admin.actor, genId, doc2.emp.id);
  await spec.assignDoctor(admin.actor, dentId, other.emp.id);
  await billing.saveTariff(admin.actor, { code: "CONS-GEN", name: "Consultation générale", category: "CONSULTATION", price: "5", currency: "USD", specialtyId: genId });
});
after(() => db.$disconnect());

test("sans paiement : le médecin ne peut pas ouvrir la consultation ; payée à la réception : il peut, sans double facturation", async () => {
  const p = await newPatient("Prepaye");
  const v = await reception.registerArrival(recep.actor, p.id, { doctorId: doc.emp.id, reason: "Fièvre" });
  await assert.rejects(cons.startConsultation(doc.actor, v.id, genId), /Consultation non payée/);
  await assert.rejects(billing.prepayConsultation(secr.actor, v.id, { specialtyId: genId }), ForbiddenError, "le secrétariat n'encaisse pas");
  await assert.rejects(billing.prepayConsultation(recep.actor, v.id, { specialtyId: dentId }), /Aucun tarif de consultation/);
  const { invoice, payment } = await billing.prepayConsultation(recep.actor, v.id, { specialtyId: genId });
  assert.equal(invoice.total.toString(), "5"); assert.match(payment.number, /^REC-/);
  assert.equal((await db.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).status, "PAID");
  await assert.rejects(billing.prepayConsultation(recep.actor, v.id, { specialtyId: genId }), /déjà payée/);
  const c = await cons.startConsultation(doc.actor, v.id, genId);
  assert.equal((await db.charge.findFirstOrThrow({ where: { invoiceId: invoice.id } })).sourceId, c.id, "le paiement est rattaché à la consultation");
  await cons.saveConsultation(doc.actor, c.id, { diagnosis: "Grippe" });
  await cons.signConsultation(doc.actor, c.id, { closeVisit: true });
  assert.equal(await db.charge.count({ where: { patientId: p.id, source: "CONSULTATION", status: "ACTIVE" } }), 1, "pas de deuxième facturation à la signature");
  assert.equal(await db.charge.count({ where: { patientId: p.id, invoiceId: null, status: "ACTIVE" } }), 0);
  const tl = await db.patientTimelineEntry.findMany({ where: { patientId: p.id } });
  assert.ok(tl.some((e) => e.type === "INVOICE" && /payée d'avance/.test(e.summary)) && tl.some((e) => e.type === "PAYMENT"));
});

test("orientation vers un confrère : la deuxième consultation se paie à son tour", async () => {
  const p = await newPatient("Deux");
  const v = await reception.registerArrival(recep.actor, p.id, { doctorId: doc.emp.id });
  await billing.prepayConsultation(recep.actor, v.id, { specialtyId: genId });
  const c1 = await cons.startConsultation(doc.actor, v.id, genId);
  await cons.saveConsultation(doc.actor, c1.id, { diagnosis: "Avis demandé" });
  await cons.referPatient(doc.actor, c1.id, { toDoctorId: doc2.emp.id, reason: "Second avis" });
  await cons.signConsultation(doc.actor, c1.id, { closeVisit: false });
  await assert.rejects(cons.startConsultation(doc2.actor, v.id, genId), /Consultation non payée/);
  await billing.prepayConsultation(recep.actor, v.id, { specialtyId: genId });
  await cons.startConsultation(doc2.actor, v.id, genId);
});

test("exceptions : urgence signalée ; réglage désactivable", async () => {
  const u = await newPatient("Urgence");
  const vu = await reception.registerArrival(recep.actor, u.id, { doctorId: doc.emp.id, priority: true });
  await cons.startConsultation(doc.actor, vu.id, genId);
  const n = await newPatient("Reglage");
  const vn = await reception.registerArrival(recep.actor, n.id, { doctorId: doc.emp.id });
  await db.setting.update({ where: { key: "consultations.prepaymentRequired" }, data: { value: false } });
  try { await cons.startConsultation(doc.actor, vn.id, genId); } finally { await db.setting.update({ where: { key: "consultations.prepaymentRequired" }, data: { value: true } }); }
});

test("constantes : valeurs vérifiées, auteur contrôlé, inaltérables, inscrites au cahier", async () => {
  const p = await newPatient("Constantes");
  const v = await reception.registerArrival(recep.actor, p.id, { doctorId: doc.emp.id, priority: true });
  const c = await cons.startConsultation(doc.actor, v.id, genId);
  await assert.rejects(cons.recordVitals(doc.actor, { consultationId: c.id }, {}), /au moins une constante/);
  await assert.rejects(cons.recordVitals(doc.actor, { consultationId: c.id }, { temperature: "52" }), /Température : valeur impossible/);
  await assert.rejects(cons.recordVitals(doc.actor, { consultationId: c.id }, { systolic: "120" }), /deux valeurs/);
  await assert.rejects(cons.recordVitals(doc2.actor, { consultationId: c.id }, { pulse: "80" }), ForbiddenError);
  const vs = await cons.recordVitals(doc.actor, { consultationId: c.id }, { temperature: "38.2", systolic: "120", diastolic: "80", pulse: "88", spo2: "97", weightKg: "62" });
  assert.equal(cons.vitalsSummary(vs), "T 38,2 °C · TA 120/80 mmHg · P 88/min · SpO2 97 % · 62 kg");
  await assert.rejects(db.vitalSigns.update({ where: { id: vs.id }, data: { pulse: 60 } }));
  const e = await db.patientTimelineEntry.findFirstOrThrow({ where: { patientId: p.id, type: "VITAL_SIGNS" } });
  assert.match(e.summary, /^Constantes : T 38,2 °C/);
  // Hospitalisation : l'infirmier saisit les constantes du séjour
  const adm = await hosp.admit(hp.actor, { patientId: p.id, type: "HOSPITALIZATION", visitId: v.id });
  await cons.recordVitals(nurse.actor, { admissionId: adm.id }, { temperature: "37.4" });
  assert.equal((await cons.vitalsOf(nurse.actor, { admissionId: adm.id })).length, 1);
});

test("complément : seulement après signature, par un médecin de la spécialité, signé et inaltérable", async () => {
  const p = await newPatient("Complement");
  const v = await reception.registerArrival(recep.actor, p.id, { doctorId: doc.emp.id, priority: true });
  const c = await cons.startConsultation(doc.actor, v.id, genId);
  await cons.saveConsultation(doc.actor, c.id, { diagnosis: "Paludisme simple" });
  await assert.rejects(cons.addAddendum(doc.actor, c.id, "Précision"), /pas encore signée/);
  await cons.signConsultation(doc.actor, c.id, { closeVisit: true });
  await assert.rejects(cons.saveConsultation(doc.actor, c.id, { diagnosis: "autre" }), /signée/);
  await assert.rejects(cons.addAddendum(other.actor, c.id, "Avis dentaire"), ForbiddenError, "autre spécialité");
  await assert.rejects(cons.addAddendum(doc.actor, c.id, "  "), ValidationError);
  const a = await cons.addAddendum(doc2.actor, c.id, "Goutte épaisse positive : paludisme confirmé.");
  assert.equal(a.authorId, doc2.emp.id);
  await assert.rejects(db.consultationAddendum.update({ where: { id: a.id }, data: { content: "x" } }));
  const orig = await db.patientTimelineEntry.findFirstOrThrow({ where: { refType: "Consultation", refId: c.id, type: "CONSULTATION" } });
  const fix = await db.patientTimelineEntry.findFirstOrThrow({ where: { refType: "ConsultationAddendum", refId: a.id } });
  assert.equal(fix.correctsId, orig.id); assert.equal(fix.audience, "MEDICAL"); assert.match(fix.summary, /paludisme confirmé/);
});
