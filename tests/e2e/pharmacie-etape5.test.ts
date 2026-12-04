// Étape 5 dans le navigateur : ordonnance (quantité, alerte d'allergie) → file de la pharmacie → délivrance partielle
// payée à la petite caisse pharmacie ; alerte de péremption.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { chromium, type Browser } from "playwright";
import { BASE, axeViolations, overflowPx, startServer, stopServer } from "./lib/server";
import { account, openAs, type Acc } from "./lib/accounts";
import { db } from "../../src/server/db";

const tag = `e5${Date.now().toString(36)}`;
const LAST = `MUHINDO${tag}`.toUpperCase();
const AMOX = `Amoxicilline ${tag}`;
let server: ChildProcess, browser: Browser;
const errors: string[] = [];
let doc: Acc, pharm: Acc;

before(async () => {
  [doc, pharm] = [await account(tag, "MEDECIN", "Esther", "Docteur"), await account(tag, "RESP_PHARMACIE", "Jean", "Pharma")];
  const s = await db.specialty.create({ data: { code: `G5-${tag}`, name: `Générale ${tag}` } });
  await db.doctorAssignment.create({ data: { employeeId: doc.empId, specialtyId: s.id } });
  const p = await db.patient.create({ data: { patientNumber: `P5-${tag}`, lastName: LAST, firstName: "Ange", searchName: `${LAST.toLowerCase()} ange` } });
  await db.patientAllergy.create({ data: { patientId: p.id, substance: "Aspirine", severity: "SEVERE" } });
  await db.visit.create({ data: { patientId: p.id, status: "ORIENTED", orientedToDoctorId: doc.empId } });
  const amox = await db.product.create({ data: { sku: `S5-${tag}`, name: AMOX, price: "0.50", currency: "USD", quantityOnHand: 20 } });
  await db.productLot.create({ data: { productId: amox.id, lotNumber: `AM-${tag}`, expiryDate: new Date(Date.now() + 15 * 86400e3), quantityReceived: 20, quantityOnHand: 20, purchasePrice: "0.20" } });
  server = await startServer(); browser = await chromium.launch();
});
after(async () => { await browser?.close(); stopServer(server); await db.$disconnect(); });

test("Étape 5 — ordonnance, pharmacie, délivrance par lot", async (t) => {
  const d = await openAs(browser, errors, doc.username);
  await t.test("le médecin prescrit ; l'allergie connue est signalée et doit être confirmée", async () => {
    await d.goto(`${BASE}/medecin`);
    await d.getByRole("button", { name: `Recevoir ${LAST} Ange` }).click();
    await d.waitForURL(/consultations/);
    await d.getByLabel("Médicament 1").fill("Aspirine 500 mg");
    await d.getByRole("button", { name: "Ajouter l'ordonnance" }).click();
    await d.getByText(/Allergie signalée : Aspirine 500 mg ↔ Aspirine \(sévère\)/).first().waitFor();
    if (!(await d.getByLabel("Médicament 1").inputValue())) await d.getByLabel("Médicament 1").fill("Aspirine 500 mg");
    await d.getByLabel(/Je prescris malgré l'allergie/).check();
    await d.getByRole("button", { name: "Ajouter l'ordonnance" }).click();
    await d.getByRole("status").filter({ hasText: "Ordonnance ajoutée." }).waitFor();
    // le formulaire se vide après l'ajout (nouvelle saisie) : attendre la liste à jour et le formulaire vierge
    await d.getByRole("listitem").filter({ hasText: "Aspirine 500 mg" }).first().waitFor();
    await d.waitForFunction(() => !document.querySelector<HTMLInputElement>("input[name=medication]")?.value && !document.querySelector("input[name=allergyOverride]"));
    await d.getByLabel("Médicament 1").fill(AMOX);
    await d.getByLabel("Quantité à délivrer").fill("4");
    await d.getByRole("button", { name: "Ajouter l'ordonnance" }).click();
    await d.getByText("4 unité(s)").first().waitFor();
    await d.getByRole("textbox", { name: "Diagnostic" }).fill("Angine bactérienne");
    await d.getByRole("button", { name: "Signer la consultation" }).click();
    await d.getByRole("dialog").getByRole("button", { name: "Signer" }).click();
    await d.getByText(/Signée le/).waitFor();
    await d.getByText("En attente").first().waitFor();
  });
  await t.test("la pharmacie ouvre sa caisse, délivre l'amoxicilline et encaisse", async () => {
    const p = await openAs(browser, errors, pharm.username);
    await p.goto(`${BASE}/caisse`);
    await p.getByRole("heading", { name: "Petite caisse pharmacie" }).waitFor();
    await p.getByRole("button", { name: "Ouvrir la caisse" }).click();
    await p.getByRole("dialog").getByRole("button", { name: "Ouvrir" }).click();
    await p.getByRole("status").filter({ hasText: "Petite caisse pharmacie : session USD ouverte." }).waitFor();
    await p.goto(`${BASE}/pharmacie/stock`);
    await p.getByText("Lots à surveiller (péremption sous 30 jours)").waitFor();
    await p.getByText(new RegExp(`lot AM-${tag}, 20 unité`)).waitFor();
    await p.goto(`${BASE}/pharmacie`);
    await p.waitForURL(/\/pharmacie\/ordonnances/);
    // deux ordonnances : l'aspirine (prescrite malgré l'allergie, non délivrée ici) et l'amoxicilline
    const card = p.getByRole("listitem").filter({ hasText: LAST }).filter({ has: p.getByRole("group", { name: AMOX }) }).first();
    await card.getByText("Allergie : Aspirine").waitFor();
    const amox = card.getByRole("group", { name: AMOX });
    assert.equal(await amox.getByLabel("Quantité").inputValue(), "4");
    assert.equal(await card.getByRole("combobox", { name: /^Paiement/ }).inputValue(), "CASH", "la pharmacie encaisse par défaut");
    await card.getByRole("button", { name: "Délivrer" }).click();
    await p.getByRole("status").filter({ hasText: /Ordonnance délivrée — VTE-\d{4}-\d{5} : payé, reçu REC-.* \(petite caisse pharmacie\)/ }).waitFor();
    assert.deepEqual(await axeViolations(p), []);
    const prod = await db.product.findFirstOrThrow({ where: { name: AMOX }, include: { lots: true } });
    assert.equal(prod.quantityOnHand, 16); assert.equal(prod.lots[0].quantityOnHand, 16);
    const rx = await db.prescription.findFirstOrThrow({ where: { patient: { lastName: LAST }, items: { some: { medication: AMOX } } } });
    assert.equal(rx.status, "DISPENSED");
  });
  await t.test("téléphone : file de la pharmacie sans débordement", async () => {
    const m = await openAs(browser, errors, pharm.username, undefined, { width: 390, height: 844 });
    await m.goto(`${BASE}/pharmacie/ordonnances?statut=all`);
    await m.getByRole("navigation", { name: "Espaces de la pharmacie" }).getByRole("link", { name: /Ordonnances/ }).waitFor();
    assert.ok((await overflowPx(m)) <= 0);
    assert.deepEqual(await axeViolations(m), []);
  });
  assert.deepEqual(errors.filter((e) => !/Allergie signalée/.test(e)), []);
});
