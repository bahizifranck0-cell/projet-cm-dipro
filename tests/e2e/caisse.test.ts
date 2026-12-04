// Les trois caisses (§8) dans le navigateur : petite caisse réception → versement → grande caisse, correction, billetage,
// dépense approuvée par le directeur puis payée par la grande caisse, historique, rapport, lecture par le directeur.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { chromium, type Browser, type Page } from "playwright";
import { BASE, axeViolations, overflowPx, startServer, stopServer } from "./lib/server";
import { account, openAs, type Acc } from "./lib/accounts";
import { db } from "../../src/server/db";

const tag = `cai${Date.now().toString(36)}`;
let server: ChildProcess, browser: Browser;
const errors: string[] = [];
let cashier: Acc, recep: Acc, dg: Acc;

before(async () => {
  [cashier, recep, dg] = [await account(tag, "CAISSIER", "Imani", "Caisse"), await account(tag, "RECEPTIONNISTE", "Neema", "Accueil"), await account(tag, "DIRECTEUR_GENERAL", "Paul", "Directeur")];
  if (!(await db.expenseCategory.findFirst({ where: { name: "Fournitures" } }))) await db.expenseCategory.create({ data: { name: "Fournitures" } });
  server = await startServer(); browser = await chromium.launch();
});
after(async () => { await browser?.close(); stopServer(server); await db.$disconnect(); });

const dialog = (p: Page) => p.getByRole("dialog");
const sessionBox = (p: Page) => p.getByRole("region", { name: "Session de caisse en cours" });

test("Caisses — réception, versement, grande caisse, dépense", async (t) => {
  const r = await openAs(browser, errors, recep.username);
  const c = await openAs(browser, errors, cashier.username);
  await t.test("petite caisse réception : ouverture, entrée, clôture avec versement", async () => {
    await r.goto(`${BASE}/caisse`);
    await r.getByRole("heading", { name: "Petite caisse réception" }).waitFor();
    await r.getByRole("button", { name: "Ouvrir la caisse" }).click();
    await dialog(r).getByLabel("Fond de caisse (USD)").fill("10");
    await dialog(r).getByRole("button", { name: "Ouvrir" }).click();
    await r.getByRole("status").filter({ hasText: "Petite caisse réception : session USD ouverte." }).waitFor();
    await r.getByRole("button", { name: "Entrée" }).click();
    await dialog(r).getByLabel("Montant (USD) *").fill("20");
    await dialog(r).getByLabel("Catégorie").selectOption("other");
    await dialog(r).getByLabel("Description").fill("Frais de carte");
    await dialog(r).getByRole("button", { name: "Enregistrer" }).click();
    await sessionBox(r).getByText("30,00 USD", { exact: true }).waitFor();
    assert.equal(await r.getByRole("button", { name: "Sortie" }).count(), 0, "une petite caisse ne paie aucune dépense");
    await r.getByRole("button", { name: "Clôturer" }).click();
    assert.equal(await dialog(r).getByLabel("Versé à la grande caisse (USD)").inputValue(), "20", "tout sauf le fond");
    await dialog(r).getByLabel("Nombre de coupures de 10", { exact: true }).fill("1");
    await dialog(r).getByText("+0,00 USD").waitFor();
    assert.deepEqual(await axeViolations(r), []);
    await dialog(r).getByRole("button", { name: "Clôturer" }).click();
    await r.getByRole("status").filter({ hasText: "Session clôturée (écart +0.00 USD) — versement envoyé à la grande caisse." }).waitFor();
  });
  await t.test("grande caisse : ouverture, réception du versement", async () => {
    await c.goto(`${BASE}/caisse`);
    await c.getByRole("heading", { name: "Grande caisse" }).waitFor();
    await c.getByRole("button", { name: "Ouvrir la caisse" }).click();
    await dialog(c).getByLabel("Fond de caisse (USD)").fill("50");
    await dialog(c).getByRole("button", { name: "Ouvrir" }).click();
    await sessionBox(c).getByText("Solde théorique").waitFor();
    await c.getByRole("link", { name: "Versements" }).click();
    const item = c.getByRole("listitem").filter({ hasText: /VER-.*Petite caisse réception/ }).filter({ hasText: "À confirmer" }).first();
    await item.getByRole("button", { name: "Confirmer la réception" }).click();
    await c.getByRole("status").filter({ hasText: /Versement VER-.* reçu\./ }).waitFor();
    await sessionBox(c).getByText("70,00 USD", { exact: true }).waitFor();
    assert.deepEqual(await axeViolations(c), []);
  });
  await t.test("entrée erronée corrigée par un mouvement inverse", async () => {
    await c.getByRole("link", { name: "Livre de caisse" }).click();
    await c.getByRole("button", { name: "Entrée" }).click();
    await dialog(c).getByLabel("Montant (USD) *").fill("15");
    await dialog(c).getByLabel("Catégorie").selectOption("apport");
    await dialog(c).getByLabel("Description").fill("Apport saisi par erreur");
    await dialog(c).getByRole("button", { name: "Enregistrer" }).click();
    await sessionBox(c).getByText("85,00 USD", { exact: true }).waitFor();
    await c.getByRole("listitem").filter({ hasText: "Apport saisi par erreur" }).getByRole("button", { name: /Corriger/ }).click();
    await dialog(c).getByLabel("Motif *").fill("Doublon");
    await dialog(c).getByRole("button", { name: "Enregistrer le mouvement inverse" }).click();
    await c.getByRole("status").filter({ hasText: /Mouvement inverse CAI-.* enregistré/ }).waitFor();
    await c.getByText(/Corrigée \(CAI-/).waitFor();
    await sessionBox(c).getByText("70,00 USD", { exact: true }).waitFor();
  });
  await t.test("dépense : soumise par la grande caisse, approuvée par le directeur, payée", async () => {
    await c.goto(`${BASE}/caisse?vue=depenses`);
    await c.getByRole("button", { name: "DÉPENSES — Nouvelle demande" }).click();
    await dialog(c).getByLabel("Motif *").fill(`Papier d'impression ${tag}`);
    await dialog(c).getByLabel("Catégorie *").selectOption({ label: "Fournitures" });
    await dialog(c).getByLabel("Bénéficiaire *").fill("Librairie du Lac");
    await dialog(c).getByLabel("N° de pièce justificative").fill("BL-204");
    await dialog(c).getByLabel("Justificatif (PDF ou image)").setInputFiles({ name: "bl-204.pdf", mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.4\n% ${tag}\n%%EOF\n`) });
    await dialog(c).getByLabel("Montant *").fill("12");
    await dialog(c).getByRole("button", { name: "Soumettre à Finance" }).click();
    await c.getByRole("status").filter({ hasText: /envoyée à Finance pour approbation/ }).waitFor();
    assert.equal(await c.getByRole("button", { name: "Approuver" }).count(), 0, "la caisse n'approuve pas");
    const d = await openAs(browser, errors, dg.username);
    await d.goto(`${BASE}/finance/approbations`);
    const row = d.getByRole("listitem").filter({ hasText: `Papier d'impression ${tag}` });
    await row.getByRole("link", { name: "justificatif" }).waitFor();
    await row.getByRole("button", { name: "Refuser" }).click();
    await d.getByRole("dialog", { name: /Refuser la dépense/ }).getByRole("button", { name: "Refuser" }).click();
    await d.getByText("Indiquez le motif du refus.").first().waitFor();
    await row.getByRole("textbox", { name: /Commentaire d'approbation/ }).fill("Budget fournitures");
    await row.getByRole("button", { name: "Approuver" }).click();
    await d.getByRole("dialog", { name: /Approuver la dépense/ }).getByRole("button", { name: "Approuver" }).click();
    await d.getByRole("status").filter({ hasText: /Dépense approuvée/ }).waitFor();
    await d.goto(`${BASE}/finance/historique`);
    await d.getByText(/Budget fournitures/).first().waitFor();
    assert.deepEqual(await axeViolations(d), []);
    await c.reload();
    await sessionBox(c).getByText("70,00 USD", { exact: true }).waitFor(); // approuvée mais non payée : solde inchangé
    await c.getByRole("listitem").filter({ hasText: `Papier d'impression ${tag}` }).getByRole("button", { name: "Payer (grande caisse)" }).click();
    await c.getByRole("status").filter({ hasText: /payée par la grande caisse/ }).waitFor();
    await c.goto(`${BASE}/caisse`);
    await sessionBox(c).getByText("58,00 USD", { exact: true }).waitFor();
    await c.getByText(/Librairie du Lac/).first().waitFor();
  });
  await t.test("clôture de la grande caisse, historique et rapport", async () => {
    await c.getByRole("button", { name: "Clôturer" }).click();
    await dialog(c).getByLabel("Nombre de coupures de 50", { exact: true }).fill("1");
    await dialog(c).getByLabel("Nombre de coupures de 5", { exact: true }).fill("1");
    await dialog(c).getByLabel("Nombre de coupures de 1", { exact: true }).fill("3");
    await dialog(c).getByText("+0,00 USD").waitFor();
    await dialog(c).getByRole("button", { name: "Clôturer" }).click();
    await c.getByRole("status").filter({ hasText: "Session clôturée (écart +0.00 USD)." }).waitFor();
    await c.getByRole("link", { name: "Historique des sessions" }).click();
    await c.getByText("Clôturée sans écart").first().waitFor();
    await c.getByText("Billetage").first().click();
    await c.getByText("50 × 1 = 50,00 USD").waitFor();
    await c.getByRole("link", { name: /mouvements? — voir le détail/ }).first().click();
    await c.getByText("Clôturée — verrouillée").waitFor();
    await c.getByText(/Solde avant .* → après/).first().waitFor();
    assert.equal(await c.getByRole("link", { name: "Rapport", exact: true }).count(), 0, "les rapports sont centralisés dans Rapports");
    await c.goto(`${BASE}/rapports/caisses?periode=jour`);
    await c.getByRole("heading", { name: "Rapports des caisses" }).waitFor();
    await c.getByRole("region", { name: "Journal consolidé des caisses" }).getByText(/Versement reçu d'une petite caisse/).first().waitFor();
    const csv = await c.request.get(`${BASE}/rapports/caisses/export?periode=jour`);
    if (csv.status() === 200) assert.match(await csv.text(), /Référence;Date;Caisse/);
    assert.deepEqual(await axeViolations(c), []);
  });
  await t.test("factures : le parcours de facturation reste disponible", async () => {
    await c.goto(`${BASE}/caisse`);
    await c.getByRole("link", { name: /^Factures/ }).click();
    await c.getByLabel("Rechercher une facture").first().waitFor();
    await c.getByText("Encaissé aujourd'hui (USD)").waitFor();
  });
  await t.test("téléphone : sans débordement horizontal", async () => {
    const m = await openAs(browser, errors, cashier.username, undefined, { width: 390, height: 844 });
    await m.goto(`${BASE}/caisse?devise=CDF`);
    await m.getByText("Aucune session CDF ouverte", { exact: true }).last().waitFor();
    assert.ok((await overflowPx(m)) <= 0);
    assert.deepEqual(await axeViolations(m), []);
  });
  await t.test("le directeur voit les trois caisses sans pouvoir opérer", async () => {
    const d = await openAs(browser, errors, dg.username);
    await d.goto(`${BASE}/caisse?vue=historique`);
    const nav = d.getByRole("navigation", { name: "Caisses" });
    for (const n of ["Petite caisse réception", "Petite caisse pharmacie", "Grande caisse"]) await nav.getByRole("link", { name: new RegExp(n) }).waitFor();
    await d.getByText("Clôturée sans écart").first().waitFor();
    assert.equal(await d.getByRole("button", { name: /Ouvrir/ }).count(), 0);
  });
  assert.deepEqual(errors, []);
});
