// Étape 1 — fondations : traçabilité et synchronisation sur toutes les tables, cahier du patient, portail désactivé.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../src/server/db";
import * as patients from "../../src/server/services/patients";
import { addTimelineEntry, getTimeline, readableTypes } from "../../src/server/services/timeline";
import { createPatientAccount } from "../../src/server/services/portal";
import { actorWithRole, freshSeed } from "../helpers";

type A = Awaited<ReturnType<typeof actorWithRole>>;
let secr: A, doctor: A, cashier: A, labm: A, pharm: A, rh: A, admin: A;
const EXCLUDED = ["SyncOutbox", "SyncState", "SyncConflict", "Session", "Sequence", "_prisma_migrations", "DemoSnapshot"];
// Fichiers (PDF) : colonnes de traçabilité, mais hors file d'envoi (trop lourds, synchronisés à part)
const NO_TRIGGER = ["StoredFile"];

before(async () => {
  await freshSeed();
  [secr, doctor, cashier, labm, pharm, rh, admin] = await Promise.all(["SECRETAIRE", "MEDECIN", "CAISSIER", "RESP_LABORATOIRE", "RESP_PHARMACIE", "ADMINISTRATION", "SUPER_ADMIN"]
    .map((r) => actorWithRole(r, { superAdmin: r === "SUPER_ADMIN" })));
});
after(() => db.$disconnect());

test("chaque table métier a ses colonnes de traçabilité et alimente la file d'envoi", async () => {
  const tables = await db.$queryRaw<{ t: string }[]>`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`;
  const business = tables.map((x) => x.t).filter((t) => !EXCLUDED.includes(t));
  assert.ok(business.length > 60);
  const cols = await db.$queryRaw<{ t: string; c: string }[]>`SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = 'public'`;
  const triggers = await db.$queryRaw<{ t: string }[]>`SELECT DISTINCT event_object_table AS t FROM information_schema.triggers WHERE trigger_name = 'sync_capture'`;
  const missing: string[] = [];
  for (const t of business) {
    for (const c of ["createdAt", "updatedAt", "createdById", "origin"]) if (!cols.some((x) => x.t === t && x.c === c)) missing.push(`${t}.${c}`);
    if (!NO_TRIGGER.includes(t) && !triggers.some((x) => x.t === t)) missing.push(`${t} (trigger sync_capture)`);
  }
  assert.deepEqual(missing, [], "une nouvelle table doit avoir les colonnes et le trigger de synchronisation");
});

test("écriture → ligne dans la file d'envoi, dans la même transaction ; annulation → aucune trace", async () => {
  const before = await db.syncOutbox.count();
  const r = await patients.createPatient(secr.actor, { lastName: "Synchro", firstName: "Test", phone: "0810000001" }, { confirmedNotDuplicate: true });
  const row = await db.syncOutbox.findFirstOrThrow({ where: { tableName: "Patient", rowId: r.patient!.id } });
  assert.equal(row.operation, "INSERT"); assert.equal((row.payload as { lastName: string }).lastName, "Synchro");
  assert.ok(await db.syncOutbox.count() > before);
  // Transaction annulée : ni la ligne, ni son entrée dans la file
  const marker = `Rollback-${Date.now()}`;
  await assert.rejects(db.$transaction(async (tx) => {
    await tx.patient.create({ data: { patientNumber: marker, lastName: marker, firstName: "X" } });
    throw new Error("annulation volontaire");
  }));
  assert.equal(await db.patient.count({ where: { lastName: marker } }), 0);
  assert.equal(await db.syncOutbox.count({ where: { tableName: "Patient", rowId: { not: "" }, payload: { path: ["lastName"], equals: marker } } }), 0);
});

test("données reçues d'un autre serveur (cmdpro.sync_apply) : pas renvoyées", async () => {
  const marker = `Recu-${Date.now()}`;
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('cmdpro.sync_apply', 'on', true)`;
    await tx.patient.create({ data: { patientNumber: marker, lastName: marker, firstName: "Distant" } });
  });
  assert.equal(await db.syncOutbox.count({ where: { payload: { path: ["lastName"], equals: marker } } }), 0);
});

test("auteur et origine remplis automatiquement à la création", async () => {
  const r = await patients.createPatient(secr.actor, { lastName: "Auteur", firstName: "Test", phone: "0810000002" }, { confirmedNotDuplicate: true });
  const p = await db.patient.findUniqueOrThrow({ where: { id: r.patient!.id } });
  assert.equal(p.origin, "online"); assert.equal(p.createdById, secr.user.id);
  assert.match(p.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "identifiant UUID");
  const audit = await db.auditLog.findFirstOrThrow({ where: { entityId: p.id } });
  assert.match(audit.syncId, /^[0-9a-f-]{36}$/, "journal : identifiant de synchronisation UUID");
});

test("cahier : entrée inaltérable, correction liée, lecture filtrée par rôle", async () => {
  const p = (await patients.createPatient(secr.actor, { lastName: "Cahier", firstName: "Test", phone: "0810000003" }, { confirmedNotDuplicate: true })).patient!;
  const [cons, pay] = await db.$transaction(async (tx) => [
    await addTimelineEntry(tx, { patientId: p.id, type: "CONSULTATION", summary: "Consultation : paludisme simple", refType: "Consultation", refId: "c1", actor: doctor.actor }),
    await addTimelineEntry(tx, { patientId: p.id, type: "PAYMENT", summary: "Paiement de 5,00 USD (espèces)", refType: "Payment", refId: "p1", actor: cashier.actor }),
  ]);
  await assert.rejects(db.patientTimelineEntry.update({ where: { id: cons.id }, data: { summary: "modifié" } }));
  await assert.rejects(db.patientTimelineEntry.delete({ where: { id: pay.id } }));
  const fix = await db.$transaction((tx) => addTimelineEntry(tx, { patientId: p.id, type: "CORRECTION", summary: "Diagnostic précisé : paludisme grave", refType: "Consultation", refId: "c1", correctsId: cons.id, actor: doctor.actor }));
  assert.equal(fix.correctsId, cons.id);
  await assert.rejects(db.$transaction((tx) => addTimelineEntry(tx, { patientId: p.id, type: "VISIT", summary: "   ", refType: "Visit", refId: "v" })));

  const ofDoctor = await getTimeline(doctor.actor, p.id);
  assert.deepEqual(ofDoctor.map((e) => e.type).sort(), ["CONSULTATION", "CORRECTION", "PATIENT"], "le médecin lit le médical et l'administratif, pas les paiements");
  assert.equal(ofDoctor[0].type, "CORRECTION", "du plus récent au plus ancien");
  assert.equal(ofDoctor.find((e) => e.type === "CONSULTATION")!.authorName.length > 0, true);
  assert.deepEqual((await getTimeline(cashier.actor, p.id)).map((e) => e.type).sort(), ["PATIENT", "PAYMENT"], "la caisse lit les paiements et l'administratif, pas les diagnostics");
  assert.deepEqual((await getTimeline(labm.actor, p.id)).map((e) => e.type), ["PATIENT"], "le laboratoire ne lit pas les diagnostics");
  assert.ok(!readableTypes(pharm.actor).includes("CONSULTATION"));
  assert.ok(!readableTypes(rh.actor).includes("CONSULTATION"), "l'administration ne lit pas le médical");
  assert.equal((await getTimeline(admin.actor, p.id)).length, 4, "création du dossier + 3 entrées");
  assert.deepEqual((await getTimeline(doctor.actor, p.id, { types: ["PAYMENT", "CONSULTATION"] })).map((e) => e.type), ["CONSULTATION"], "un filtre ne peut pas élargir les droits");
});

test("portail patient désactivé par défaut (§2 : aucun accès des patients)", async () => {
  const p = (await patients.createPatient(secr.actor, { lastName: "Portail", firstName: "Test", phone: "0810000004" }, { confirmedNotDuplicate: true })).patient!;
  const saved = process.env.CMDPRO_PATIENT_PORTAL;
  delete process.env.CMDPRO_PATIENT_PORTAL;
  try { await assert.rejects(createPatientAccount(secr.actor, p.id, "portail.test", "Provisoire2026"), /pas activé/); }
  finally { if (saved !== undefined) process.env.CMDPRO_PATIENT_PORTAL = saved; }
});
