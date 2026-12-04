// Étapes 9-10 (§10, §11) : tableau de bord unique (Administrateur = Directeur ; autres rôles : leurs seules données),
// rapports PDF de chaque service, cahier d'un patient filtré selon le rôle.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../src/server/db";
import { ForbiddenError } from "../../src/server/auth/actor";
import * as patients from "../../src/server/services/patients";
import * as reception from "../../src/server/services/reception";
import * as spec from "../../src/server/services/specialties";
import * as cons from "../../src/server/services/consultations";
import * as billing from "../../src/server/services/billing";
import * as cash from "../../src/server/services/cash";
import { roleDashboard } from "../../src/server/services/dashboard";
import { hospitalDashboard, stockLevel } from "../../src/server/services/hospital-dashboard";
import { reportPdf, reportsFor, runReport } from "../../src/server/services/report-catalog";
import { buildSections, categoriesFor, hubPdf, buckets } from "../../src/server/services/report-hub";
import { actorWithRole, freshSeed } from "../helpers";

type A = Awaited<ReturnType<typeof actorWithRole>>;
let secr: A, recep: A, doc: A, labr: A, pharma: A, main: A, fin: A, dg: A, admin: A, nurse: A;
let patientId = "";
const from = new Date(Date.now() - 30 * 86400e3), to = new Date(Date.now() + 86400e3);

before(async () => {
  await freshSeed();
  [secr, recep, doc, labr, pharma, main, fin, dg, admin, nurse] = await Promise.all(["SECRETAIRE", "RECEPTIONNISTE", "MEDECIN", "RESP_LABORATOIRE", "RESP_PHARMACIE", "CAISSIER", "FINANCE", "DIRECTEUR_GENERAL", "SUPER_ADMIN", "INFIRMIER"].map((r) => actorWithRole(r, { superAdmin: r === "SUPER_ADMIN" })));
  const g = (await spec.createSpecialty(admin.actor, { name: "Médecine générale" })).id;
  await spec.assignDoctor(admin.actor, g, doc.emp.id);
  const p = (await patients.createPatient(secr.actor, { lastName: "Tableau", firstName: "Test", phone: "0997770001" }, { confirmedNotDuplicate: true })).patient!;
  patientId = p.id;
  const v = await reception.registerArrival(recep.actor, p.id, { doctorId: doc.emp.id, priority: true });
  const c = await cons.startConsultation(doc.actor, v.id, g);
  await cons.saveConsultation(doc.actor, c.id, { diagnosis: "Paludisme simple" });
  await cons.signConsultation(doc.actor, c.id, { closeVisit: true });
  await db.charge.create({ data: { patientId: p.id, source: "LAB", description: "Goutte épaisse", quantity: 1, unitPrice: "4", currency: "USD", total: "4", createdById: admin.user.id } });
  await db.charge.create({ data: { patientId: p.id, source: "CONSULTATION", description: "Consultation", quantity: 1, unitPrice: "6", currency: "USD", total: "6", createdById: admin.user.id } });
  await cash.openSession(main.actor, { register: "MAIN", currency: "USD", openingFloat: "20" });
  const inv = await billing.createPatientInvoice(main.actor, p.id, "USD");
  await billing.recordPayment(main.actor, inv.id, { amount: "10", currency: "USD" });
});
after(() => db.$disconnect());

test("tableau de bord : chaque rôle ne reçoit que les sections de son service", async () => {
  const keys = async (a: A) => (await roleDashboard(a.actor)).map((s) => s.key);
  assert.deepEqual(await keys(recep), ["reception"]);
  assert.deepEqual(await keys(doc), ["medecin"]);
  assert.deepEqual(await keys(labr), ["labo"]);
  assert.deepEqual(await keys(pharma), ["pharmacie"]);
  assert.ok((await keys(main)).includes("grande-caisse"));
  assert.ok(!(await keys(nurse)).includes("grande-caisse"), "l'infirmier ne voit pas la caisse");
  assert.ok((await keys(admin)).includes("admin"));
  const gc = (await roleDashboard(main.actor)).find((s) => s.key === "grande-caisse")!;
  assert.match(String(gc.cards.find((c) => c.label === "Solde actuel")!.value), /30,00/);
});

test("tableau de bord unique : l'Administrateur et le Directeur voient exactement le même tableau", async () => {
  const [a, g] = await Promise.all([hospitalDashboard(admin.actor), hospitalDashboard(dg.actor)]);
  assert.equal(a.scope.full, true); assert.equal(g.scope.full, true);
  assert.deepEqual(JSON.parse(JSON.stringify(g)), JSON.parse(JSON.stringify(a)));
  assert.deepEqual(g.extras, [], "pas d'autres blocs que ceux de la maquette");
  assert.equal(g.kpis.patients!.value, 1);
  assert.equal(g.kpis.emergencies!.value, 1, "arrivée signalée urgente");
  assert.equal(g.kpis.revenue!.value, 10);
  assert.equal(g.kpis.revenue!.spark.length, 7); assert.equal(g.kpis.revenue!.spark[6], 10);
  assert.equal(g.services!.total, 1);
  assert.equal(g.finance!.points.length, 30); assert.equal(g.finance!.totals.rev, 10); assert.equal(g.finance!.points[29].bal, 10);
  assert.equal((await hospitalDashboard(dg.actor, { finance: "1a" })).finance!.points.length, 12);
  assert.equal((await hospitalDashboard(dg.actor, { finance: "7j" })).finance!.points.length, 7);
  assert.ok(g.stock, "alertes de stock visibles");
  assert.ok(g.activity.some((x) => x.kind === "caisse" && x.title === "Paiement reçu : $10"));
  assert.ok(g.activity.some((x) => x.kind === "patient"));
});

test("tableau de bord unique : les autres rôles n'ont que les blocs et chiffres de leurs droits", async () => {
  const l = await hospitalDashboard(labr.actor);
  assert.equal(l.scope.full, false);
  assert.equal(l.finance, null); assert.equal(l.kpis.revenue, null); assert.equal(l.stock, null);
  assert.ok(l.extras.some((s) => s.key === "labo" && s.cards.some((c) => c.label === "Analyses en attente")));
  assert.ok(!l.activity.some((x) => x.kind === "caisse"), "le laboratoire ne voit pas les paiements");
  const c = await hospitalDashboard(main.actor);
  assert.equal(c.scope.full, false); assert.ok(c.finance); assert.equal(c.kpis.revenue!.value, 10);
  const f = await hospitalDashboard(fin.actor);
  assert.equal(f.scope.full, false); assert.equal(f.finance?.scope, "all");
  const r = await hospitalDashboard(recep.actor);
  assert.ok(r.kpis.patients && r.kpis.beds && r.services);
  if (r.finance) assert.equal(r.finance.scope, "registers", "l'accueil : seulement la petite caisse qu'il tient");
  assert.ok(!r.extras.flatMap((s) => s.cards).some((x) => x.label.startsWith("Lits ")), "pas de doublon avec la carte « Lits occupés »");
  const p = await hospitalDashboard(pharma.actor);
  assert.ok(p.stock); assert.ok(p.extras.some((x) => x.key === "pharmacie"));
  const n = await hospitalDashboard(nurse.actor);
  assert.equal(n.finance, null, "l'infirmier ne voit pas l'analyse financière");
});

test("niveaux d'alerte de stock", () => {
  assert.equal(stockLevel(0, 10), "critique"); assert.equal(stockLevel(5, 10), "critique");
  assert.equal(stockLevel(8, 10), "faible"); assert.equal(stockLevel(15, 10), "surveiller");
  assert.equal(stockLevel(16, 10), "ok"); assert.equal(stockLevel(0, 0), "critique"); assert.equal(stockLevel(3, 0), "ok");
});

test("rapports : chaque rôle n'exporte que ceux de son service ; le directeur les exporte tous", async () => {
  const k = (a: A) => reportsFor(a.actor).map((r) => r.key).sort();
  assert.deepEqual(k(labr), ["cahier-patient", "laboratoire"]);
  assert.deepEqual(k(recep), ["cahier-patient", "caisse-jour"]);
  assert.ok(k(pharma).includes("pharmacie") && !k(pharma).includes("financier"));
  assert.equal(k(dg).length, 9, "le directeur : tous les rapports");
  await assert.rejects(runReport(labr.actor, "financier", { from, to }), ForbiddenError);
  await assert.rejects(runReport(recep.actor, "caisse-jour", { from, to, register: "MAIN" }), /ne tenez pas cette caisse/);
});

test("PDF : données du rapport, en-tête, archivé dans les documents", async () => {
  const fr = await runReport(dg.actor, "financier", { from, to });
  assert.equal(fr.tables[0].rows.find((r) => r[0] === "Laboratoire")![1], "4,00 USD");
  const { pdf } = await reportPdf(dg.actor, "financier", { from, to });
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  assert.ok(await db.document.findFirst({ where: { type: "REPORT", title: { startsWith: "Rapport financier" } } }), "archivé dans les documents");
  const { pdf: book } = await reportPdf(main.actor, "livre-caisse", { from, to, register: "MAIN" });
  assert.equal(book.subarray(0, 4).toString(), "%PDF");
  const act = await runReport(dg.actor, "activite", { from, to });
  assert.ok(act.tables[0].rows.some((r) => r[0] === "Consultations" && r[1] === "1"));
});

test("cahier d'un patient : filtré selon le rôle (la caisse ne voit pas le diagnostic)", async () => {
  const forDoc = await runReport(doc.actor, "cahier-patient", { from, to, patientId });
  const forCash = await runReport(main.actor, "cahier-patient", { from: new Date(Date.now() - 86400e3), to, patientId }).catch((e) => e);
  assert.ok(forDoc.tables[0].rows.some((r) => /Paludisme simple/.test(r[2])));
  if (!(forCash instanceof Error)) assert.ok(!forCash.tables[0].rows.some((r: string[]) => /Paludisme/.test(r[2])), "pas d'entrée médicale pour la caisse");
});

test("module Rapports : catégories selon le rôle, chiffres réels, un seul PDF consolidé", async () => {
  const keys = (a: A) => categoriesFor(a.actor).map((c) => c.key);
  assert.deepEqual(keys(labr).filter((k) => k !== "cahier").sort(), ["laboratoire"].sort().concat(keys(labr).includes("general") ? ["general"] : []).sort());
  assert.ok(!keys(labr).includes("finances") && !keys(recep).includes("finances"), "pas de finances hors service financier");
  assert.ok(keys(dg).includes("finances") && keys(dg).includes("personnel") && keys(dg).includes("departements"));
  await assert.rejects(buildSections(labr.actor, ["finances"], { from, to }), ForbiddenError);
  const all = keys(dg).filter((k) => k !== "cahier");
  const { sections } = await buildSections(dg.actor, all, { from, to });
  assert.equal(sections.length, all.length);
  const fin = sections.find((s) => s.key === "finances")!;
  assert.equal(fin.kpis.find((k) => k.label.startsWith("Recettes"))!.value, "10,00 $");
  const act = sections.find((s) => s.key === "activite")!;
  assert.equal(act.kpis.find((k) => k.label === "Consultations")!.value, "1");
  const rh = sections.find((s) => s.key === "personnel")!;
  assert.ok(rh.notes.some((n) => /pointage/.test(n)), "le pointage absent est signalé, pas inventé");
  const { pdf } = await hubPdf(dg.actor, all, { from, to });
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  assert.ok(await db.document.findFirst({ where: { type: "REPORT", title: { startsWith: "Rapport consolidé" } } }));
  const { pdf: one } = await hubPdf(dg.actor, ["cahier"], { from, to, patientId });
  assert.equal(one.subarray(0, 4).toString(), "%PDF");
  assert.equal(buckets(from, to).length, 31);
});
