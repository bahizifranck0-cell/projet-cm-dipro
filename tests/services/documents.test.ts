// Bibliothèque documentaire : classement automatique par nature, filtres, recherche, droits, import, archivage.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../src/server/db";
import { ForbiddenError, ValidationError } from "../../src/server/auth/actor";
import * as patients from "../../src/server/services/patients";
import * as billing from "../../src/server/services/billing";
import * as cash from "../../src/server/services/cash";
import { hubPdf } from "../../src/server/services/report-hub";
import * as docs from "../../src/server/services/documents";
import { actorWithRole, freshSeed } from "../helpers";

type A = Awaited<ReturnType<typeof actorWithRole>>;
let secr: A, main: A, labr: A, doc: A, dg: A, admin: A, adm: A;
let patientId = "", deptLab = "", deptFin = "";
const from = new Date(Date.now() - 30 * 86400e3), to = new Date(Date.now() + 86400e3);
const pdf = (s: string) => Buffer.from(`%PDF-1.4\n% ${s}\n%%EOF`);

before(async () => {
  await freshSeed();
  [secr, main, labr, doc, dg, admin, adm] = await Promise.all(["SECRETAIRE", "CAISSIER", "RESP_LABORATOIRE", "MEDECIN", "DIRECTEUR_GENERAL", "SUPER_ADMIN", "ADMINISTRATION"].map((r) => actorWithRole(r, { superAdmin: r === "SUPER_ADMIN" })));
  deptLab = (await db.department.create({ data: { code: "LABO-T", name: "Laboratoire test" } })).id;
  deptFin = (await db.department.create({ data: { code: "FIN-T", name: "Finances test" } })).id;
  await db.employee.update({ where: { id: labr.emp.id }, data: { departmentId: deptLab } });
  await db.employee.update({ where: { id: main.emp.id }, data: { departmentId: deptFin } });
  patientId = (await patients.createPatient(secr.actor, { lastName: "Archive", firstName: "Jean", phone: "0997770101" }, { confirmedNotDuplicate: true })).patient!.id;
  await db.charge.create({ data: { patientId, source: "CONSULTATION", description: "Consultation", quantity: 1, unitPrice: "6", currency: "USD", total: "6", createdById: admin.user.id } });
  await cash.openSession(main.actor, { register: "MAIN", currency: "USD", openingFloat: "0" });
  const inv = await billing.createPatientInvoice(main.actor, patientId, "USD");
  await billing.recordPayment(main.actor, inv.id, { amount: "6", currency: "USD" }); // le reçu PDF est généré au paiement
  await docs.storeDocument({ type: "LAB_RESULT", title: "Résultats LAB-T", pdf: pdf("lab"), number: await docs.documentNumber("LAB_RESULT"), createdById: labr.user.id, patientId });
  await docs.storeDocument({ type: "PRESCRIPTION", title: "Ordonnance — Archive Jean", pdf: pdf("ord"), number: await docs.documentNumber("PRESCRIPTION"), createdById: doc.user.id, patientId });
  await hubPdf(dg.actor, ["general", "finances"], { from, to });
  await hubPdf(dg.actor, ["personnel"], { from, to });
});
after(() => db.$disconnect());

test("classement automatique selon la nature du document", async () => {
  const folder = async (type: string) => (await db.document.findFirstOrThrow({ where: { type: type as never } })).folder;
  assert.equal(await folder("RECEIPT"), "finances.recus", "le reçu de la grande caisse va dans « Reçus de paiement »");
  assert.equal(await folder("LAB_RESULT"), "laboratoire.resultats");
  assert.equal(await folder("PRESCRIPTION"), "medical.ordonnances");
  const reports = await db.document.findMany({ where: { type: "REPORT" }, select: { folder: true, title: true } });
  assert.ok(reports.some((r) => r.folder === "rapports.consolides" && r.title.startsWith("Rapport consolidé")));
  assert.ok(reports.some((r) => r.folder === "rapports.rh"));
  const rec = await db.document.findFirstOrThrow({ where: { type: "RECEIPT" } });
  assert.equal(rec.departmentId, deptFin, "département d'origine : celui de la caissière");
  assert.equal((await db.document.findFirstOrThrow({ where: { type: "LAB_RESULT" } })).departmentId, deptLab);
});

test("un dossier ne contient que sa catégorie ; filtres département, période et auteur", async () => {
  const recus = await docs.searchDocuments(dg.actor, { folder: "finances.recus" });
  assert.ok(recus.length >= 1 && recus.every((d) => d.folder === "finances.recus"), "aucune ordonnance ni résultat mêlés aux reçus");
  const ords = await docs.searchDocuments(admin.actor, { folder: "medical.ordonnances" });
  assert.ok(ords.length === 1 && ords[0].type === "PRESCRIPTION");
  assert.equal((await docs.searchDocuments(admin.actor, { folder: "finances.recus", departmentId: deptLab })).length, 0);
  assert.equal((await docs.searchDocuments(admin.actor, { folder: "finances.recus", departmentId: deptFin })).length, 1);
  assert.equal((await docs.searchDocuments(admin.actor, { folder: "finances", from: new Date(Date.now() + 2 * 86400e3) })).length, 0, "période sans document");
  assert.equal((await docs.searchDocuments(admin.actor, { createdById: labr.user.id })).length, 1);
  const counts = await docs.folderCounts(admin.actor);
  assert.equal(counts["finances.recus"], 1); assert.equal(counts["laboratoire.resultats"], 1);
});

test("recherche par mot-clé : titre, numéro, patient", async () => {
  const rec = await db.document.findFirstOrThrow({ where: { type: "RECEIPT" } });
  assert.equal((await docs.searchDocuments(admin.actor, { q: rec.number.toLowerCase() }))[0]?.id, rec.id);
  const byPatient = await docs.searchDocuments(admin.actor, { q: "archive" });
  assert.ok(byPatient.length >= 3 && byPatient.every((d) => d.patientId === patientId));
});

test("droits : chacun ne voit que les dossiers de son service (et ce qu'il a produit)", async () => {
  const keys = (a: A) => docs.foldersFor(a.actor).map((f) => f.key);
  assert.ok(keys(labr).includes("laboratoire") && !keys(labr).includes("finances") && !keys(labr).includes("medical"));
  assert.ok(keys(main).includes("finances") && !keys(main).includes("laboratoire"));
  assert.equal((await docs.searchDocuments(labr.actor, { q: "archive" })).every((d) => d.folder.startsWith("laboratoire.")), true);
  const ord = await db.document.findFirstOrThrow({ where: { type: "PRESCRIPTION" } });
  await assert.rejects(docs.readDocumentForStaff(labr.actor, ord.id), ForbiddenError);
  const rh = await db.document.findFirstOrThrow({ where: { folder: "rapports.rh" } });
  await assert.rejects(docs.getDocument(main.actor, rh.id), ForbiddenError, "rapport RH : pas pour la caisse");
});

test("import manuel : format reconnu, doublon détecté, classement et déplacement", async () => {
  const file = pdf("contrat de travail");
  await assert.rejects(docs.importDocument(dg.actor, { data: file, fileName: "x.pdf", folder: "rh.contrats" }), ForbiddenError, "sans droit Documents — Créer");
  await assert.rejects(docs.importDocument(labr.actor, { data: file, fileName: "x.pdf", folder: "rh.contrats" }), ForbiddenError, "pas dans un dossier qui ne lui est pas ouvert");
  await assert.rejects(docs.importDocument(adm.actor, { data: Buffer.from("MZ binaire"), fileName: "virus.pdf", folder: "rh.contrats" }), /Format non reconnu/);
  const d = await docs.importDocument(adm.actor, { data: file, fileName: "Contrat Mukendi.pdf", folder: "rh.contrats", employeeId: labr.emp.id });
  assert.equal(d.folder, "rh.contrats"); assert.equal(d.source, "imported"); assert.equal(d.title, "Contrat Mukendi");
  await assert.rejects(docs.importDocument(adm.actor, { data: file, fileName: "copie.pdf", folder: "rh.contrats" }), (e: Error) => e instanceof ValidationError && /existe déjà/.test(e.message));
  await docs.updateDocumentMeta(adm.actor, d.id, { title: "Contrat de travail — Mukendi", folder: "rh.attestations", description: "Signé" });
  assert.equal((await db.document.findUniqueOrThrow({ where: { id: d.id } })).folder, "rh.attestations");
  assert.ok(await db.auditLog.findFirst({ where: { entityId: d.id, action: "DOCUMENT_MOVE" } }), "déplacement tracé");
  const loose = await docs.importDocument(adm.actor, { data: pdf("divers"), fileName: "divers.pdf" });
  assert.equal(loose.folder, "autres.non-classes", "sans catégorie : en attente de classement");
});

test("archivage, restauration, corbeille réservée aux documents importés", async () => {
  const rec = await db.document.findFirstOrThrow({ where: { type: "RECEIPT" } });
  await assert.rejects(docs.setDocumentStatus(main.actor, rec.id, "ARCHIVED"), ForbiddenError, "sans droit Documents — Modifier");
  await docs.setDocumentStatus(dg.actor, rec.id, "ARCHIVED");
  assert.equal((await docs.searchDocuments(dg.actor, { folder: "finances.recus" })).length, 0, "archivé : hors des listes courantes");
  assert.equal((await docs.searchDocuments(dg.actor, { folder: "finances.recus", status: "ARCHIVED" })).length, 1);
  await assert.rejects(docs.setDocumentStatus(admin.actor, rec.id, "TRASHED"), /ne peut pas être supprimé/);
  await docs.setDocumentStatus(dg.actor, rec.id, "ACTIVE");
  const imp = await db.document.findFirstOrThrow({ where: { source: "imported", folder: "autres.non-classes" } });
  await assert.rejects(docs.setDocumentStatus(adm.actor, imp.id, "TRASHED"), ForbiddenError, "corbeille : droit Supprimer");
  await docs.setDocumentStatus(admin.actor, imp.id, "TRASHED");
  assert.equal((await docs.searchDocuments(adm.actor, { folder: "autres.non-classes" })).length, 0);
  assert.ok(await db.document.findUnique({ where: { id: imp.id } }), "jamais effacé de la base");
  assert.ok(await docs.readDocumentForStaff(admin.actor, imp.id));
});

test("documents existants : toujours lisibles, bulletin confidentiel", async () => {
  const lab = await db.document.findFirstOrThrow({ where: { type: "LAB_RESULT" } });
  assert.equal((await docs.readDocumentForStaff(labr.actor, lab.id))!.data.subarray(0, 5).toString(), "%PDF-");
  const pay = await db.payment.findFirstOrThrow();
  await assert.rejects(docs.readDocumentForStaff(labr.actor, (await db.document.findFirstOrThrow({ where: { entityId: pay.id } })).id), ForbiddenError, "le reçu : pas pour le laboratoire");
});
