// Étape 2 — patients et cahier (§7, §9) : chaque module écrit le cahier dans la même transaction que l'action,
// le cahier est inaltérable et lu selon le rôle ; groupe sanguin, allergies, archivage.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { TimelineType } from "@prisma/client";
import { db } from "../../src/server/db";
import { ForbiddenError, ValidationError } from "../../src/server/auth/actor";
import * as patients from "../../src/server/services/patients";
import * as reception from "../../src/server/services/reception";
import * as spec from "../../src/server/services/specialties";
import * as cons from "../../src/server/services/consultations";
import * as lab from "../../src/server/services/laboratory";
import * as billing from "../../src/server/services/billing";
import * as hosp from "../../src/server/services/hospitalization";
import * as appts from "../../src/server/services/appointments";
import * as ph from "../../src/server/services/pharmacy";
import { getTimeline } from "../../src/server/services/timeline";
import { backfillTimeline } from "../../scripts/backfill-timeline";
import { actorWithRole, freshSeed } from "../helpers";

type A = Awaited<ReturnType<typeof actorWithRole>>;
let secr: A, recep: A, doc: A, psy: A, labm: A, cashier: A, fin: A, hp: A, pharm: A, dg: A, admin: A, nurse: A;
let genId = "", psyId = "", patientId = "";
const types = async (who: A, pid = patientId) => (await getTimeline(who.actor, pid)).map((e) => e.type);
const count = (pid: string, type: TimelineType) => db.patientTimelineEntry.count({ where: { patientId: pid, type } });

before(async () => {
  await freshSeed();
  [secr, recep, doc, psy, labm, cashier, fin, hp, pharm, dg, admin, nurse] = await Promise.all(
    ["SECRETAIRE", "RECEPTIONNISTE", "MEDECIN", "MEDECIN", "RESP_LABORATOIRE", "CAISSIER", "FINANCE", "RESP_URGENCES_HOSPITALISATION", "RESP_PHARMACIE", "DIRECTEUR_GENERAL", "SUPER_ADMIN", "INFIRMIER"]
      .map((r) => actorWithRole(r, { superAdmin: r === "SUPER_ADMIN" })));
  genId = (await spec.createSpecialty(admin.actor, { name: "Médecine générale" })).id;
  psyId = (await spec.createSpecialty(admin.actor, { name: "Psychologie", confidential: true })).id;
  await spec.assignDoctor(admin.actor, genId, doc.emp.id);
  await spec.assignDoctor(admin.actor, psyId, psy.emp.id);
  await billing.saveTariff(admin.actor, { code: "CONS", name: "Consultation", category: "CONSULTATION", price: "5", currency: "USD", specialtyId: genId });
  patientId = (await patients.createPatient(secr.actor, { lastName: "Kahindo", firstName: "Rose", birthDate: "1990-04-12", phone: "0990001111" })).patient!.id;
});
after(() => db.$disconnect());

test("dossier : création et modification inscrites au cahier, doublon nom + date de naissance signalé", async () => {
  assert.equal(await count(patientId, "PATIENT"), 1);
  await patients.updatePatient(secr.actor, patientId, { lastName: "Kahindo", firstName: "Rose", birthDate: "1990-04-12", phone: "0990001112", address: "Goma" });
  const e = await db.patientTimelineEntry.findFirstOrThrow({ where: { patientId, summary: { startsWith: "Dossier modifié" } } });
  assert.match(e.summary, /téléphone, adresse/);
  const dup = await patients.createPatient(secr.actor, { lastName: "KAHINDO", firstName: "rose", birthDate: "1990-04-12" });
  assert.equal(dup.created, false);
  assert.ok(dup.duplicates!.some((d) => d.reasons.includes("même date de naissance")));
});

test("groupe sanguin et allergies : tracés, jamais supprimés, visibles dans le résumé", async () => {
  await assert.rejects(patients.setBloodGroup(cashier.actor, patientId, "O_POS"), ForbiddenError);
  await assert.rejects(patients.setBloodGroup(doc.actor, patientId, "Z"), ValidationError);
  await patients.setBloodGroup(labm.actor, patientId, "O_POS");
  await patients.setBloodGroup(doc.actor, patientId, "A_POS");
  assert.ok(await db.patientTimelineEntry.findFirst({ where: { patientId, summary: "Groupe sanguin corrigé : O+ → A+" } }));
  const al = await patients.addAllergy(secr.actor, patientId, { substance: "Pénicilline", reaction: "Urticaire", severity: "SEVERE" });
  await assert.rejects(patients.addAllergy(doc.actor, patientId, { substance: "pénicilline" }), /déjà enregistrée/);
  await assert.rejects(db.patientAllergy.delete({ where: { id: al.id } }), "une allergie ne se supprime pas");
  await patients.addAllergy(doc.actor, patientId, { substance: "Arachide", severity: "MILD" });
  const ara = await db.patientAllergy.findFirstOrThrow({ where: { patientId, substance: "Arachide" } });
  await assert.rejects(patients.removeAllergy(doc.actor, ara.id, " "), /motif/);
  await patients.removeAllergy(doc.actor, ara.id, "Test négatif");
  const s = await patients.patientSummary(secr.actor, patientId);
  assert.equal(s.bloodGroup, "A+"); assert.deepEqual(s.allergies.map((a) => a.substance), ["Pénicilline"]);
  assert.equal(s.balance, null, "le secrétariat ne voit pas le solde");
  assert.notEqual((await patients.patientSummary(recep.actor, patientId)).balance, null, "la réception (petite caisse) voit le solde");
  assert.equal(await db.patientAllergy.count({ where: { patientId } }), 2, "l'allergie écartée reste en base");
});

test("parcours complet : chaque module écrit le cahier ; une action refusée n'y laisse rien", async () => {
  const appt = await appts.createAppointment(secr.actor, { patientId, doctorId: doc.emp.id, specialtyId: genId, scheduledAt: new Date(Date.now() + 86400e3).toISOString().slice(0, 11) + "09:00", reason: "Contrôle" });
  await appts.cancelAppointment(secr.actor, appt.id, "Patient indisponible");
  const v = await reception.registerArrival(recep.actor, patientId, { doctorId: doc.emp.id, reason: "Fièvre" });
  const c = await cons.startConsultation(doc.actor, v.id, genId);
  await cons.saveConsultation(doc.actor, c.id, { diagnosis: "Paludisme simple", observations: "Fièvre 39 °C" });
  await cons.addPrescription(doc.actor, c.id, [{ medication: "Artéméther", dosage: "80 mg" }, { medication: "Paracétamol", dosage: "500 mg" }]);
  const test1 = await lab.saveLabTest(labm.actor, { code: "GE", name: "Goutte épaisse", category: "Parasitologie" });
  const lr = await lab.requestLab(doc.actor, c.id, [test1.id]);
  await cons.signConsultation(doc.actor, c.id, { closeVisit: true });
  await lab.recordSample(labm.actor, lr.id, "Sang");
  const item = await db.labRequestItem.findFirstOrThrow({ where: { labRequestId: lr.id } });
  await lab.enterResults(labm.actor, lr.id, { items: [{ id: item.id, resultValue: "Positif", flag: "anormal" }], submit: true });
  await lab.validateResults(labm.actor, lr.id);
  const inv = await billing.createPatientInvoice(cashier.actor, patientId, "USD");
  await assert.rejects(billing.recordPayment(cashier.actor, inv.id, { amount: "999", currency: "USD" }), /dépasse/);
  assert.equal(await count(patientId, "PAYMENT"), 0, "paiement refusé : aucune entrée");
  const pay = await billing.recordPayment(cashier.actor, inv.id, { amount: "5", currency: "USD" });
  await billing.reversePayment(fin.actor, pay.id, "Erreur de caisse");

  const all = await getTimeline(admin.actor, patientId);
  const has = (t: TimelineType, re: RegExp) => assert.ok(all.some((e) => e.type === t && re.test(e.summary)), `${t} ${re}`);
  has("APPOINTMENT", /pris pour le/); has("APPOINTMENT", /annulé — Patient indisponible/);
  has("VISIT", /Arrivée — orienté vers Dr/); has("VISIT", /Pris en charge en consultation/); has("VISIT", /Fin du passage/);
  has("CONSULTATION", /Médecine générale — Dr .* : Paludisme simple/);
  has("PRESCRIPTION", /Ordonnance : 2 médicaments/);
  has("LAB", /Analyses demandées .* Goutte épaisse/); has("LAB", /Prélèvement \(Sang\)/); has("LAB", /Résultats validés .* Positif \(anormal\)/);
  has("INVOICE", /Facture FAC-.* : 5,00 USD/); has("PAYMENT", /Paiement de 5,00 USD \(espèces\)/);
  const corr = all.find((e) => e.type === "CORRECTION" && /extourné/.test(e.summary))!;
  assert.ok(corr.correctsId, "l'extourne renvoie au paiement d'origine");
  assert.equal(all[0].type, "CORRECTION", "du plus récent au plus ancien");
  const visitEntries = all.filter((e) => e.visitId === v.id);
  assert.ok(visitEntries.length >= 6, "les entrées du passage sont rattachées à la visite");
});

test("lecture selon le rôle sur des données réelles", async () => {
  const ofCash = await types(cashier);
  assert.ok(ofCash.includes("PAYMENT") && ofCash.includes("INVOICE") && ofCash.includes("CORRECTION"));
  assert.ok(!ofCash.includes("CONSULTATION") && !ofCash.includes("LAB"), "la caisse ne voit ni diagnostic ni résultat");
  const ofLab = await types(labm);
  assert.ok(ofLab.includes("LAB") && !ofLab.includes("CONSULTATION") && !ofLab.includes("PAYMENT"));
  const ofDoc = await types(doc);
  assert.ok(ofDoc.includes("CONSULTATION") && ofDoc.includes("LAB") && !ofDoc.includes("PAYMENT"));
  assert.ok(!(await getTimeline(doc.actor, patientId)).some((e) => /extourné/.test(e.summary)), "correction financière cachée au médecin");
  const ofPharm = await types(pharm);
  assert.ok(ofPharm.includes("PRESCRIPTION") && !ofPharm.includes("CONSULTATION"));
  const ofDg = await types(dg);
  for (const t of ["CONSULTATION", "LAB", "PAYMENT", "VISIT"] as TimelineType[]) assert.ok(ofDg.includes(t), `le DG lit ${t}`);
});

test("spécialité confidentielle : le diagnostic n'entre jamais dans le cahier", async () => {
  const p = (await patients.createPatient(secr.actor, { lastName: "Secret", firstName: "Paul", phone: "0990002222" })).patient!;
  const v = await reception.registerArrival(recep.actor, p.id, { doctorId: psy.emp.id });
  const c = await cons.startConsultation(psy.actor, v.id, psyId);
  await cons.saveConsultation(psy.actor, c.id, { diagnosis: "Dépression sévère" });
  await cons.signConsultation(psy.actor, c.id, { closeVisit: true });
  const e = await db.patientTimelineEntry.findFirstOrThrow({ where: { patientId: p.id, type: "CONSULTATION" } });
  assert.match(e.summary, /Psychologie \(confidentielle\)/);
  assert.equal(await db.patientTimelineEntry.count({ where: { patientId: p.id, summary: { contains: "Dépression" } } }), 0);
});

test("hospitalisation, lit, note, délivrance, crédit du DG et sortie", async () => {
  const room = await hosp.createRoom(hp.actor, { code: "C2", name: "Chambre 2", category: "Commune" });
  const b1 = await hosp.addBed(hp.actor, room.id, "1"); const b2 = await hosp.addBed(hp.actor, room.id, "2");
  const adm = await hosp.admit(hp.actor, { patientId, type: "HOSPITALIZATION", reason: "Paludisme grave", bedId: b1.id });
  await hosp.assignBed(hp.actor, adm.id, b2.id);
  await hosp.addNote(nurse.actor, adm.id, "Constantes", "TA 12/8, T 38,2 °C");
  const prod = await ph.createProduct(pharm.actor, { name: "Sérum 500 ml", price: "2", currency: "USD", minStockLevel: 1 });
  await ph.stockEntry(pharm.actor, prod.id, 10, "Entrée");
  await ph.consumeForPatient(hp.actor, { patientId, productId: prod.id, quantity: 2, reason: "Perfusion" });
  await billing.saveTariff(admin.actor, { code: "NUIT", name: "Nuit", category: "HOSPITALIZATION", price: "10", currency: "USD" });
  await hosp.updateStayCharge(hp.actor, adm.id);
  // L'ancienne facture (paiement extourné au test précédent) bloque aussi la sortie : elle est d'abord réglée.
  for (const old of await db.invoice.findMany({ where: { patientId, status: { in: ["ISSUED", "PARTIALLY_PAID"] } } }))
    await billing.recordPayment(cashier.actor, old.id, { amount: old.total.sub(old.amountPaid).toString(), currency: old.currency });
  const inv = await billing.createPatientInvoice(cashier.actor, patientId, "USD");
  const cr = await billing.requestCredit(cashier.actor, inv.id, "Famille sans ressources");
  await billing.decideCredit(dg.actor, cr.id, true, "Patient connu");
  await hosp.discharge(hp.actor, adm.id, "Guéri");
  const all = await getTimeline(admin.actor, patientId);
  const has = (t: TimelineType, re: RegExp) => assert.ok(all.some((e) => e.type === t && re.test(e.summary)), `${t} ${re}`);
  has("ADMISSION", /Admission \(hospitalisation\) — Paludisme grave/); has("BED", /Lit attribué : Chambre 2 — lit 1/); has("BED", /Changement de lit : Chambre 2 — lit 2/);
  has("VITAL_SIGNS", /Constantes : TA 12\/8/); has("DISPENSATION", /Consommation \(Pharmacie\) : Sérum 500 ml × 2 — ajouté au compte du patient/);
  has("EXIT_AUTHORIZATION", /Demande de sortie sans paiement/); has("EXIT_AUTHORIZATION", /autorisée par le Directeur général.*dette/);
  has("DISCHARGE", /Sortie \(solde couvert par un crédit du Directeur général\) — Guéri/);
  assert.ok(all.filter((e) => e.admissionId === adm.id).length >= 5, "les entrées du séjour sont rattachées à l'admission");
});

test("archivage : jamais de suppression, hors des recherches, réactivable", async () => {
  const p = (await patients.createPatient(secr.actor, { lastName: "Archive", firstName: "Jean", phone: "0990003333" })).patient!;
  await reception.registerArrival(recep.actor, p.id, { reason: "Test" });
  await assert.rejects(patients.archivePatient(secr.actor, p.id, "Doublon"), /visite ou un séjour en cours/);
  const v = await db.visit.findFirstOrThrow({ where: { patientId: p.id } });
  await reception.cancelVisit(recep.actor, v.id, "Erreur");
  await assert.rejects(patients.archivePatient(secr.actor, p.id, ""), /motif/);
  await patients.archivePatient(secr.actor, p.id, "Doublon");
  assert.equal((await patients.searchPatients(secr.actor, "Archive Jean")).length, 0);
  assert.equal((await patients.searchPatients(secr.actor, "Archive Jean", 30, { includeArchived: true })).length, 1);
  await patients.restorePatient(secr.actor, p.id);
  assert.equal((await patients.searchPatients(secr.actor, "Archive Jean")).length, 1);
  const t = await getTimeline(admin.actor, p.id);
  assert.ok(t.some((e) => /Dossier archivé — Doublon/.test(e.summary)) && t.some((e) => e.summary === "Dossier réactivé"));
  assert.ok(t.some((e) => /Passage annulé — Erreur/.test(e.summary)));
});

test("résumé : solde à payer pour la caisse", async () => {
  const p = (await patients.createPatient(secr.actor, { lastName: "Solde", firstName: "Anne", phone: "0990004444" })).patient!;
  await db.charge.create({ data: { patientId: p.id, source: "SERVICE", description: "Soin", quantity: 1, unitPrice: "7", currency: "USD", total: "7", createdById: admin.user.id } });
  const inv = await billing.createPatientInvoice(cashier.actor, p.id, "USD");
  await billing.recordPayment(cashier.actor, inv.id, { amount: "2", currency: "USD" });
  const s = await patients.patientSummary(cashier.actor, p.id);
  assert.deepEqual(s.balance!.map((b) => [b.currency, b.amount.toString()]), [["USD", "5"]]);
});

test("rattrapage des données antérieures : ne recrée rien de ce qui existe, une seule fois", async () => {
  const before = await db.patientTimelineEntry.count();
  // Donnée « ancienne » sans entrée de cahier (créée sans passer par les services)
  const old = await db.patient.create({ data: { patientNumber: `OLD-${Date.now()}`, lastName: "Ancien", firstName: "Dossier" } });
  await backfillTimeline(() => {});
  const added = (await db.patientTimelineEntry.count()) - before;
  assert.equal(await db.patientTimelineEntry.count({ where: { patientId: old.id, type: "PATIENT" } }), 1, "le dossier ancien reçoit son entrée");
  assert.equal(added, 1, "aucune entrée déjà écrite par les modules n'est dupliquée");
  await backfillTimeline(() => {});
  assert.equal(await db.patientTimelineEntry.count(), before + 1, "deuxième passage : rien");
});
