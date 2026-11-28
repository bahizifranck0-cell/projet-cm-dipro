// Étape 6 (§7) : résultat Normal / Anormal / Critique avec alerte immédiate au médecin ; banque de sang.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../src/server/db";
import { ForbiddenError } from "../../src/server/auth/actor";
import * as patients from "../../src/server/services/patients";
import * as reception from "../../src/server/services/reception";
import * as spec from "../../src/server/services/specialties";
import * as cons from "../../src/server/services/consultations";
import * as lab from "../../src/server/services/laboratory";
import * as bb from "../../src/server/services/blood-bank";
import { actorWithRole, freshSeed } from "../helpers";

type A = Awaited<ReturnType<typeof actorWithRole>>;
let secr: A, recep: A, doc: A, labr: A, nurse: A, hp: A, admin: A, cashier: A;
let genId = "", nfsId = "";
const iso = (days: number) => new Date(Date.now() + days * 86400e3).toISOString().slice(0, 10);
const newPatient = async (l: string) => (await patients.createPatient(secr.actor, { lastName: l, firstName: "Test", phone: `07${Math.floor(Math.random() * 1e8)}` }, { confirmedNotDuplicate: true })).patient!;

before(async () => {
  await freshSeed();
  [secr, recep, doc, labr, nurse, hp, admin, cashier] = await Promise.all(["SECRETAIRE", "RECEPTIONNISTE", "MEDECIN", "RESP_LABORATOIRE", "INFIRMIER", "RESP_URGENCES_HOSPITALISATION", "SUPER_ADMIN", "CAISSIER"].map((r) => actorWithRole(r, { superAdmin: r === "SUPER_ADMIN" })));
  genId = (await spec.createSpecialty(admin.actor, { name: "Médecine générale" })).id;
  await spec.assignDoctor(admin.actor, genId, doc.emp.id);
  nfsId = (await lab.saveLabTest(labr.actor, { code: "HB", name: "Hémoglobine", unit: "g/dl", referenceRange: "12–16" })).id;
});
after(() => db.$disconnect());

test("résultat critique : alerte immédiate au médecin, avant même la validation ; interprétation obligatoire", async () => {
  const p = await newPatient("Critique");
  const v = await reception.registerArrival(recep.actor, p.id, { doctorId: doc.emp.id, priority: true });
  const c = await cons.startConsultation(doc.actor, v.id, genId);
  const req = await lab.requestLab(doc.actor, c.id, [nfsId], "Pâleur intense");
  const r = await db.labRequest.findUniqueOrThrow({ where: { id: req.id }, include: { items: true } });
  await lab.recordSample(labr.actor, r.id, "Sang veineux");
  await assert.rejects(lab.enterResults(labr.actor, r.id, { items: [{ id: r.items[0].id, resultValue: "4.1" }], submit: true }), /normal, anormal ou critique/);
  await lab.enterResults(labr.actor, r.id, { items: [{ id: r.items[0].id, resultValue: "4.1", flag: "critique bas" }], submit: true });
  const after = await db.labRequest.findUniqueOrThrow({ where: { id: r.id }, include: { items: true } });
  assert.equal(after.critical, true); assert.ok(after.criticalAlertAt);
  assert.equal(after.items[0].interpretation, "CRITICAL");
  const alert = await db.notification.findFirstOrThrow({ where: { recipientUserId: doc.user.id, type: "LAB_CRITICAL", entityId: r.id } });
  assert.match(alert.title, /RÉSULTAT CRITIQUE/); assert.match(alert.body ?? "", /Hémoglobine : 4\.1/);
  await lab.validateResults(labr.actor, r.id);
  const tl = await db.patientTimelineEntry.findFirstOrThrow({ where: { patientId: p.id, type: "LAB", summary: { startsWith: "Résultats validés" } } });
  assert.match(tl.summary, /CRITIQUE/);
  assert.equal(await db.notification.count({ where: { type: "LAB_CRITICAL", entityId: r.id, recipientUserId: doc.user.id } }), 1, "une seule alerte");
});

test("compatibilité sanguine", () => {
  assert.equal(bb.compatible("RED_CELLS", "O_NEG", "AB_POS"), true);
  assert.equal(bb.compatible("RED_CELLS", "A_POS", "A_NEG"), false, "Rh− ne reçoit pas Rh+");
  assert.equal(bb.compatible("RED_CELLS", "B_NEG", "A_POS"), false);
  assert.equal(bb.compatible("RED_CELLS", "A_NEG", "AB_NEG"), true);
  assert.equal(bb.compatible("WHOLE_BLOOD", "O_NEG", "O_POS"), false, "sang total : groupe identique");
  assert.equal(bb.compatible("PLASMA", "AB_POS", "O_NEG"), true);
  assert.equal(bb.compatible("PLASMA", "O_POS", "A_POS"), false);
});

test("banque de sang : entrée, transfusion compatible tracée au cahier, poche périmée ou incompatible refusée", async () => {
  await assert.rejects(bb.receiveUnit(cashier.actor, { number: "X", bloodGroup: "O_POS", expiryDate: iso(10) }), ForbiddenError);
  await assert.rejects(bb.receiveUnit(labr.actor, { number: "P-OLD", bloodGroup: "O_POS", expiryDate: iso(-1) }), /déjà périmée/);
  const o = await bb.receiveUnit(labr.actor, { number: "P-001", bloodGroup: "O_NEG", component: "RED_CELLS", volumeMl: "300", expiryDate: iso(20), source: "CNTS Goma (fictif)" });
  const a = await bb.receiveUnit(labr.actor, { number: "P-002", bloodGroup: "A_POS", component: "RED_CELLS", expiryDate: iso(2) });
  await assert.rejects(bb.receiveUnit(labr.actor, { number: "P-001", bloodGroup: "O_POS", expiryDate: iso(5) }), /déjà ce numéro/);
  const stock = await bb.bloodStock(labr.actor);
  assert.equal(stock.byGroup.find((g) => g.group === "O_NEG")!.count, 1);
  assert.ok(stock.watch.some((u) => u.id === a.id), "péremption sous 3 jours");
  assert.ok(await db.notification.findFirst({ where: { recipientUserId: labr.user.id, type: "BLOOD_EXPIRY", entityId: a.id } }));

  const p = await newPatient("Transfuse");
  await reception.registerArrival(recep.actor, p.id, { doctorId: doc.emp.id, priority: true });
  await assert.rejects(bb.transfuse(labr.actor, o.id, { patientId: p.id }), /Groupe sanguin du patient inconnu/);
  await patients.setBloodGroup(labr.actor, p.id, "A_NEG");
  await assert.rejects(bb.transfuse(labr.actor, a.id, { patientId: p.id }), /Incompatible/);
  await assert.rejects(bb.transfuse(cashier.actor, o.id, { patientId: p.id }), ForbiddenError);
  await db.tariffItem.create({ data: { code: "TRANSFUSION", name: "Transfusion", category: "MEDICAL_SERVICE", price: "25", currency: "USD" } });
  const done = await bb.transfuse(hp.actor, o.id, { patientId: p.id, note: "Hb 4,1 g/dl" });
  assert.equal(done.status, "TRANSFUSED"); assert.equal(done.patientId, p.id);
  await assert.rejects(bb.transfuse(labr.actor, o.id, { patientId: p.id }), /n'est plus disponible/);
  const tl = await db.patientTimelineEntry.findFirstOrThrow({ where: { patientId: p.id, type: "TRANSFUSION" } });
  assert.match(tl.summary, /poche P-001, concentré de globules rouges O−, 300 ml/);
  assert.equal((await db.charge.findFirstOrThrow({ where: { patientId: p.id, sourceId: o.id } })).total.toString(), "25");
  await assert.rejects(db.bloodUnit.update({ where: { id: o.id }, data: { patientId: null } }), /ne se modifie plus/);
  await assert.rejects(db.bloodUnit.delete({ where: { id: a.id } }), /ne se supprime pas/);
  await assert.rejects(bb.discardUnit(labr.actor, a.id, ""), /motif/);
  await bb.discardUnit(labr.actor, a.id, "Poche abîmée");
  assert.equal((await bb.bloodHistory(labr.actor)).length, 2);
  // la transfusion n'apparaît pas à la caisse dans le cahier (entrée médicale)
  assert.equal((await db.patientTimelineEntry.findFirstOrThrow({ where: { patientId: p.id, type: "TRANSFUSION" } })).audience, "MEDICAL");
  void nurse;
});
