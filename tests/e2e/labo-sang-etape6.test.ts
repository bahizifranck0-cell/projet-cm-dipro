// Étape 6 dans le navigateur : résultat CRITIQUE → alerte immédiate au médecin ; banque de sang (entrée, transfusion au cahier).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { chromium, type Browser } from "playwright";
import { BASE, axeViolations, overflowPx, startServer, stopServer } from "./lib/server";
import { account, openAs, type Acc } from "./lib/accounts";
import { db } from "../../src/server/db";

const tag = `e6${Date.now().toString(36)}`;
const LAST = `KAHINDO${tag}`.toUpperCase();
const UNIT = `PS-${tag}`.toUpperCase();
let server: ChildProcess, browser: Browser;
const errors: string[] = [];
let doc: Acc, labm: Acc;
let patientId = "";

before(async () => {
  [doc, labm] = [await account(tag, "MEDECIN", "Furaha", "Docteur"), await account(tag, "RESP_LABORATOIRE", "Baraka", "Labo")];
  const s = await db.specialty.create({ data: { code: `G6-${tag}`, name: `Générale ${tag}` } });
  await db.doctorAssignment.create({ data: { employeeId: doc.empId, specialtyId: s.id } });
  patientId = (await db.patient.create({ data: { patientNumber: `P6-${tag}`, lastName: LAST, firstName: "Rose", searchName: `${LAST.toLowerCase()} rose`, bloodGroup: "A_POS" } })).id;
  await db.visit.create({ data: { patientId, status: "ORIENTED", orientedToDoctorId: doc.empId, reason: "Pâleur" } });
  await db.labTest.create({ data: { code: `HB${tag}`.toUpperCase().slice(0, 20), name: `Hémoglobine ${tag}`, unit: "g/dl", referenceRange: "12–16", sampleType: "Sang" } });
  server = await startServer(); browser = await chromium.launch();
});
after(async () => { await browser?.close(); stopServer(server); await db.$disconnect(); });

test("Étape 6 — résultat critique et banque de sang", async (t) => {
  const d = await openAs(browser, errors, doc.username);
  const l = await openAs(browser, errors, labm.username);
  let reqUrl = "";
  await t.test("demande, prélèvement, résultat CRITIQUE soumis : le médecin est alerté aussitôt", async () => {
    await d.goto(`${BASE}/medecin`);
    await d.getByRole("button", { name: `Recevoir ${LAST} Rose` }).click();
    await d.waitForURL(/consultations/);
    await d.getByLabel(new RegExp(`Hémoglobine ${tag}`)).check();
    await d.getByRole("button", { name: "Envoyer au laboratoire" }).click();
    await d.getByRole("status").filter({ hasText: /Demande LAB-\d{4}-\d{5} envoyée/ }).waitFor();
    await l.goto(`${BASE}/laboratoire`);
    await l.getByRole("link", { name: new RegExp(LAST) }).click();
    await l.waitForURL(/\/laboratoire\/[0-9a-f-]{36}/); reqUrl = l.url();
    await l.getByRole("button", { name: "Enregistrer le prélèvement" }).click();
    await l.getByRole("status").filter({ hasText: "Prélèvement enregistré." }).waitFor();
    await l.getByLabel("Résultat").fill("4,1");
    await l.getByLabel("Interprétation").selectOption("critique bas");
    await l.getByRole("button", { name: "Soumettre pour validation" }).click();
    await l.getByRole("status").filter({ hasText: "Résultats soumis pour validation." }).waitFor();
    await l.getByText(/Résultat critique/).first().waitFor();
    const n = await db.notification.findFirstOrThrow({ where: { recipientUserId: doc.userId, type: "LAB_CRITICAL" } });
    assert.match(n.title, new RegExp(`RÉSULTAT CRITIQUE — ${LAST}`));
    await d.goto(reqUrl);
    await d.getByText(/le médecin a été alerté/).waitFor();
    assert.deepEqual(await axeViolations(l), []);
  });
  await t.test("banque de sang : entrée d'une poche puis transfusion compatible, inscrite au cahier", async () => {
    await l.goto(`${BASE}/laboratoire/banque-de-sang`);
    await l.getByRole("button", { name: "Entrée d'une poche" }).click();
    const dlg = l.getByRole("dialog");
    await dlg.getByLabel("N° de la poche *").fill(UNIT);
    await dlg.getByLabel("Groupe sanguin *").selectOption("O_NEG");
    await dlg.getByLabel("Produit").selectOption("RED_CELLS");
    await dlg.getByLabel("Péremption *").fill(new Date(Date.now() + 20 * 86400e3).toISOString().slice(0, 10));
    await dlg.getByLabel("Volume (ml)").fill("300");
    await dlg.getByRole("button", { name: "Enregistrer" }).click();
    await l.getByRole("status").filter({ hasText: `Poche ${UNIT} entrée en stock.` }).waitFor();
    await l.getByRole("button", { name: `Transfuser la poche ${UNIT}` }).click();
    await l.getByRole("dialog").getByLabel("Patient *").selectOption({ label: `${LAST} Rose — P6-${tag} — A+` });
    await l.getByRole("dialog").getByRole("button", { name: "Enregistrer la transfusion" }).click();
    await l.getByRole("status").filter({ hasText: `Transfusion de la poche ${UNIT} enregistrée au cahier du patient.` }).waitFor();
    await l.getByText(new RegExp(`${UNIT} O− — transfusée à`)).waitFor();
    assert.deepEqual(await axeViolations(l), []);
    await d.goto(`${BASE}/patients/${patientId}`);
    await d.getByText(new RegExp(`Transfusion : poche ${UNIT}`)).waitFor();
  });
  await t.test("téléphone : banque de sang sans débordement", async () => {
    const m = await openAs(browser, errors, labm.username, undefined, { width: 390, height: 844 });
    await m.goto(`${BASE}/laboratoire/banque-de-sang`);
    await m.getByRole("heading", { name: "Banque de sang" }).waitFor();
    assert.ok((await overflowPx(m)) <= 0);
    assert.deepEqual(await axeViolations(m), []);
  });
  assert.deepEqual(errors, []);
});
