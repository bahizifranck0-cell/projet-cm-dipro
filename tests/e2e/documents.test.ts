// Bibliothèque documentaire dans le navigateur : accès sous le profil (Paramètres → Documents), classement automatique
// (reçu, ordonnance, résultat, rapport), dossiers non mélangés, recherche, filtres, dépôt, doublon, archivage, droits.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import type { ChildProcess } from "node:child_process";
import { chromium, type Browser } from "playwright";
import { ADMIN, BASE, axeViolations, overflowPx, startServer, stopServer } from "./lib/server";
import { account, openAs, type Acc } from "./lib/accounts";
import { db } from "../../src/server/db";
import { actorWithRole } from "../helpers";
import * as patients from "../../src/server/services/patients";
import * as billing from "../../src/server/services/billing";
import * as cash from "../../src/server/services/cash";
import * as docs from "../../src/server/services/documents";

const tag = `do${Date.now().toString(36)}`;
let server: ChildProcess, browser: Browser;
const errors: string[] = [];
let labo: Acc;
let receiptNumber = "", receiptId = "", patientLast = "";
const dir = mkdtempSync(path.join(tmpdir(), "cmdpro-doc-"));

before(async () => {
  labo = await account(tag, "RESP_LABORATOIRE", "Lea", "Labo");
  const [secr, main, doc] = await Promise.all(["SECRETAIRE", "CAISSIER", "MEDECIN"].map((r) => actorWithRole(r)));
  patientLast = `Biblio${tag}`;
  const p = (await patients.createPatient(secr.actor, { lastName: patientLast, firstName: "Ange", phone: `09${String(Date.now()).slice(-8)}` }, { confirmedNotDuplicate: true })).patient!;
  await db.charge.create({ data: { patientId: p.id, source: "CONSULTATION", description: "Consultation", quantity: 1, unitPrice: "5", currency: "USD", total: "5", createdById: main.user.id } });
  await cash.openSession(main.actor, { register: "MAIN", currency: "USD", openingFloat: "0" }).catch(() => undefined);
  const inv = await billing.createPatientInvoice(main.actor, p.id, "USD");
  const pay = await billing.recordPayment(main.actor, inv.id, { amount: "5", currency: "USD" });
  const rec = await db.document.findFirstOrThrow({ where: { entityType: "Payment", entityId: pay.id } });
  receiptNumber = rec.number; receiptId = rec.id;
  await docs.storeDocument({ type: "PRESCRIPTION", title: `Ordonnance — ${patientLast}`, pdf: Buffer.from("%PDF-1.4\n% ord\n%%EOF"), number: await docs.documentNumber("PRESCRIPTION"), createdById: doc.user.id, patientId: p.id });
  writeFileSync(path.join(dir, "note-de-service.pdf"), Buffer.from(`%PDF-1.4\n% note ${tag}\n%%EOF`));
  server = await startServer(); browser = await chromium.launch();
});
after(async () => { await browser?.close(); stopServer(server); await db.$disconnect(); });

test("Bibliothèque documentaire", async (t) => {
  const a = await openAs(browser, errors, ADMIN.u, ADMIN.p);
  await t.test("Documents est sous le profil, plus dans les modules ; aussi dans Paramètres", async () => {
    const side = a.locator("#cmdpro-sidebar");
    await side.getByRole("link", { name: "Documents", exact: true }).waitFor();
    assert.equal(await side.getByRole("navigation").getByRole("link", { name: "Documents", exact: true }).count(), 0, "pas dans la liste des modules");
    await a.goto(`${BASE}/parametres`);
    await a.getByRole("main").getByRole("link", { name: /Documents/ }).first().waitFor();
    await a.goto(`${BASE}/documents`);
    await a.waitForURL(/\/parametres\/documents/);
    await a.getByRole("heading", { name: "Documents", exact: true }).waitFor();
    assert.deepEqual(await axeViolations(a), []);
  });
  await t.test("le reçu est dans « Reçus de paiement », sans ordonnance mêlée", async () => {
    await a.goto(`${BASE}/parametres/documents?dossier=finances.recus`);
    await a.getByRole("heading", { name: "Reçus de paiement" }).waitFor();
    await a.getByRole("link", { name: new RegExp(receiptNumber) }).first().waitFor();
    assert.equal(await a.getByText(`Ordonnance — ${patientLast}`).count(), 0);
    await a.goto(`${BASE}/parametres/documents?dossier=medical.ordonnances`);
    await a.getByRole("link", { name: `Ordonnance — ${patientLast}` }).waitFor();
    assert.equal(await a.getByRole("link", { name: new RegExp(receiptNumber) }).count(), 0);
  });
  await t.test("recherche et filtres (patient, période)", async () => {
    await a.goto(`${BASE}/parametres/documents`);
    await a.getByRole("textbox", { name: "Recherche", exact: true }).fill(patientLast);
    await a.getByRole("button", { name: "Rechercher" }).click();
    await a.waitForURL(/q=/);
    await a.getByRole("link", { name: new RegExp(receiptNumber) }).waitFor();
    await a.getByRole("link", { name: `Ordonnance — ${patientLast}` }).waitFor();
    await a.goto(`${BASE}/parametres/documents?q=${patientLast}&du=2099-01-01`);
    await a.getByText("Aucun document ne correspond.").waitFor();
  });
  await t.test("fiche : aperçu, informations, archivage puis restauration", async () => {
    await a.goto(`${BASE}/parametres/documents/${receiptId}`);
    await a.getByRole("heading", { name: new RegExp(receiptNumber) }).waitFor();
    await a.getByText("Généré par CMDI Pro").waitFor();
    assert.equal(await a.locator(`iframe[src="/fichiers/documents/${receiptId}"]`).count(), 1);
    const res = await a.request.get(`${BASE}/fichiers/documents/${receiptId}`);
    assert.equal(res.headers()["x-frame-options"], "SAMEORIGIN");
    assert.equal(await a.getByRole("button", { name: "Mettre à la corbeille" }).count(), 0, "document officiel : jamais supprimé");
    await a.getByRole("button", { name: "Archiver" }).click();
    await a.getByRole("button", { name: "Restaurer" }).waitFor();
    await a.goto(`${BASE}/parametres/documents?dossier=finances.recus&q=${receiptNumber}`);
    await a.getByText("Aucun document ne correspond.").waitFor();
    await a.goto(`${BASE}/parametres/documents/${receiptId}`);
    await a.getByRole("button", { name: "Restaurer" }).click();
    await a.getByRole("button", { name: "Archiver" }).waitFor();
    await a.getByText("Archivé", { exact: true }).first().waitFor();
  });
  await t.test("dépôt manuel : classé dans la catégorie choisie, doublon refusé", async () => {
    await a.goto(`${BASE}/parametres/documents/importer`);
    await a.getByLabel("Fichier *").setInputFiles(path.join(dir, "note-de-service.pdf"));
    await a.getByLabel("Catégorie *").selectOption("rh.administratifs");
    await a.getByRole("button", { name: "Déposer le document" }).click();
    await a.waitForURL(/importe=1/);
    await a.getByText("Document déposé et classé dans « Documents administratifs »").waitFor();
    await a.goto(`${BASE}/parametres/documents/importer`);
    await a.getByLabel("Fichier *").setInputFiles(path.join(dir, "note-de-service.pdf"));
    await a.getByLabel("Catégorie *").selectOption("rh.administratifs");
    await a.getByRole("button", { name: "Déposer le document" }).click();
    await a.getByText(/Ce fichier existe déjà/).waitFor();
    assert.deepEqual(await axeViolations(a), []);
  });
  await t.test("un rapport généré est archivé dans « Rapports »", async () => {
    const r = await a.request.get(`${BASE}/rapports/pdf?cat=personnel`);
    assert.equal(r.status(), 200);
    await a.goto(`${BASE}/parametres/documents?dossier=rapports.rh`);
    await a.getByRole("link", { name: /Rapport des ressources humaines/ }).first().waitFor();
  });
  await t.test("droits : le laboratoire ne voit ni les finances ni le reçu", async () => {
    const l = await openAs(browser, errors, labo.username);
    await l.goto(`${BASE}/parametres/documents`);
    const nav = l.getByRole("navigation", { name: "Dossiers" });
    await nav.getByText("Laboratoire", { exact: true }).waitFor();
    assert.equal(await nav.getByText("Finances et paiements").count(), 0);
    assert.equal((await l.request.get(`${BASE}/fichiers/documents/${receiptId}`)).status(), 403);
  });
  await t.test("téléphone : sans débordement", async () => {
    const m = await openAs(browser, errors, ADMIN.u, ADMIN.p, { width: 390, height: 844 });
    await m.goto(`${BASE}/parametres/documents?dossier=finances.recus`);
    await m.getByRole("heading", { name: "Reçus de paiement" }).waitFor();
    assert.ok((await overflowPx(m)) <= 0);
  });
  await t.test("aucune erreur dans la console", () => assert.deepEqual(errors, []));
});
