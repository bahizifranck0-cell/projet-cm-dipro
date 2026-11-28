// Étape 3 dans le navigateur : encaissement de la consultation à la réception, consultation, constantes, complément signé.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { chromium, type Browser } from "playwright";
import { BASE, axeViolations, startServer, stopServer } from "./lib/server";
import { account, openAs, type Acc } from "./lib/accounts";
import { db } from "../../src/server/db";

const tag = `e3${Date.now().toString(36)}`;
const LAST = `KASEREKA${tag}`.toUpperCase();
const KEY = "consultations.prepaymentRequired";
let server: ChildProcess, browser: Browser;
const errors: string[] = [];
let recep: Acc, doc: Acc;

before(async () => {
  [recep, doc] = [await account(tag, "RECEPTIONNISTE", "Amani", "Accueil"), await account(tag, "MEDECIN", "Moise", "Docteur")];
  const s = await db.specialty.create({ data: { code: `G-${tag}`, name: `Générale ${tag}` } });
  await db.doctorAssignment.create({ data: { employeeId: doc.empId, specialtyId: s.id } });
  await db.tariffItem.create({ data: { code: `C-${tag}`, name: "Consultation générale", category: "CONSULTATION", specialtyId: s.id, price: "5.00", currency: "USD" } });
  const p = await db.patient.create({ data: { patientNumber: `P-${tag}`, lastName: LAST, firstName: "Moïse", searchName: `${LAST.toLowerCase()} moise` } });
  await db.visit.create({ data: { patientId: p.id, status: "ORIENTED", orientedToDoctorId: doc.empId } });
  await db.setting.upsert({ where: { key: KEY }, create: { key: KEY, value: true }, update: { value: true } });
  server = await startServer(); browser = await chromium.launch();
});
after(async () => {
  await db.setting.update({ where: { key: KEY }, data: { value: false } }); // les autres scénarios n'encaissent pas d'avance
  await browser?.close(); stopServer(server); await db.$disconnect();
});

test("Étape 3 — consultation payée d'avance, constantes, complément", async (t) => {
  const d = await openAs(browser, errors, doc.username);
  await t.test("non payée : le médecin est arrêté avec un message clair", async () => {
    await d.goto(`${BASE}/medecin`);
    await d.getByRole("button", { name: `Recevoir ${LAST} Moïse` }).click();
    await d.getByText(/Consultation non payée/).first().waitFor();
  });
  await t.test("la réception encaisse la consultation", async () => {
    const r = await openAs(browser, errors, recep.username);
    await r.goto(`${BASE}/reception`);
    const row = r.getByRole("listitem").filter({ hasText: LAST });
    await row.getByText("Consultation à payer").waitFor();
    await row.getByRole("button", { name: "Encaisser la consultation" }).click();
    await r.getByRole("dialog").getByRole("button", { name: "Encaisser" }).click();
    await r.getByRole("status").filter({ hasText: /Consultation payée — reçu REC-/ }).waitFor();
    await r.getByRole("listitem").filter({ hasText: LAST }).getByText("Consultation payée").waitFor();
    assert.deepEqual(await axeViolations(r), []);
  });
  await t.test("le médecin ouvre la consultation, saisit les constantes, signe", async () => {
    await d.goto(`${BASE}/medecin`);
    await d.getByRole("button", { name: `Recevoir ${LAST} Moïse` }).click();
    await d.waitForURL(/consultations/);
    await d.getByLabel("Température (°C)").fill("38.4");
    await d.getByLabel("Tension systolique (mmHg)").fill("125");
    await d.getByLabel("Tension diastolique (mmHg)").fill("82");
    await d.getByRole("button", { name: "Enregistrer les constantes" }).click();
    await d.getByText(/T 38,4 °C · TA 125\/82 mmHg/).waitFor();
    await d.getByRole("textbox", { name: "Diagnostic" }).fill("Paludisme simple");
    await d.getByRole("button", { name: "Signer la consultation" }).click();
    await d.getByRole("dialog").getByRole("button", { name: "Signer" }).click();
    await d.getByText(/Signée le/).waitFor();
  });
  await t.test("complément signé après clôture", async () => {
    await d.getByLabel("Complément *").fill("Résultat de la goutte épaisse : positif.");
    await d.getByRole("button", { name: "Signer le complément" }).click();
    await d.getByText("Résultat de la goutte épaisse : positif.").waitFor();
    assert.deepEqual(await axeViolations(d), []);
  });
  assert.deepEqual(errors.filter((e) => !/Consultation non payée/.test(e)), []);
});
