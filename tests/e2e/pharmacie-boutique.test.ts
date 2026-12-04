// Pharmacie restructurée dans le navigateur : trois espaces, Boutique & Consommation depuis la Pharmacie, les Urgences
// et l'Hospitalisation (contexte patient conservé), nouveau client, paiement comptant inscrit dans la petite caisse
// pharmacie, crédit approuvé par le Directeur général, ordonnances recherchées et délivrées, accessibilité et téléphone.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { chromium, type Browser, type Page } from "playwright";
import { BASE, axeViolations, overflowPx, startServer, stopServer } from "./lib/server";
import { account, openAs, type Acc } from "./lib/accounts";
import { db } from "../../src/server/db";

const tag = `pb${Date.now().toString(36)}`;
const T = tag.toUpperCase();
const DOLI = `Doliprane ${tag}`, SRO = `SRO ${tag}`, GANTS = `Gants ${tag}`;
const URG = `KAVIRA${T}`, HOS = `MASIKA${T}`, RXP = `PALUKU${T}`, CRED = `SAFARI${T}`;
let server: ChildProcess, browser: Browser;
const errors: string[] = [];
let pharm: Acc, urg: Acc, nurse: Acc, dg: Acc, doc: Acc;
const ids: Record<string, string> = {};

async function patient(last: string, first: string) {
  return (await db.patient.create({ data: { patientNumber: `PB-${last.slice(0, 6)}-${Math.floor(Math.random() * 1e6)}`.toUpperCase(), lastName: last, firstName: first, searchName: `${last.toLowerCase()} ${first.toLowerCase()}` } })).id;
}
async function product(name: string, price: string, qty: number, shopVisible = true) {
  const p = await db.product.create({ data: { sku: `PB-${name.slice(0, 4)}-${tag}`, name, price, currency: "USD", quantityOnHand: qty, minStockLevel: 2, shopVisible } });
  await db.productLot.create({ data: { productId: p.id, lotNumber: `L-${p.sku}`, expiryDate: new Date(Date.now() + 300 * 86400e3), quantityReceived: qty, quantityOnHand: qty } });
  return p.id;
}
const stock = async (id: string) => (await db.product.findUniqueOrThrow({ where: { id } })).quantityOnHand;
const lastSale = async (page: Page) => { await page.waitForURL(/\/pharmacie\/ventes\/[0-9a-f-]{36}/); return db.sale.findUniqueOrThrow({ where: { id: page.url().match(/ventes\/([0-9a-f-]{36})/)![1] }, include: { invoice: { include: { payments: true, creditRequests: true } } } }); };

before(async () => {
  [pharm, urg, nurse, dg, doc] = await Promise.all([
    account(tag, "RESP_PHARMACIE", "Furaha", "Pharma"), account(tag, "RESP_URGENCES_HOSPITALISATION", "Amani", "Urgences"),
    account(tag, "INFIRMIER", "Zawadi", "Infirmiere"), account(tag, "DIRECTEUR_GENERAL", "Jean", "Directeur"), account(tag, "MEDECIN", "Esther", `Prescrit${T}`),
  ]);
  ids.doli = await product(DOLI, "1.50", 100); ids.sro = await product(SRO, "0.40", 100); ids.gants = await product(GANTS, "0.30", 50, false);
  ids.urg = await patient(URG, "Rose"); ids.hos = await patient(HOS, "Ruth"); ids.rx = await patient(RXP, "Josue"); ids.cred = await patient(CRED, "Pacifique");
  for (const [k, type] of [["urg", "EMERGENCY"], ["hos", "HOSPITALIZATION"]] as const) {
    const v = await db.visit.create({ data: { patientId: ids[k], status: "ADMITTED", priority: type === "EMERGENCY" } });
    ids[`adm_${k}`] = (await db.admission.create({ data: { patientId: ids[k], visitId: v.id, type, reason: "Test pharmacie", admittedById: urg.userId } })).id;
  }
  const rx = await db.prescription.create({ data: { patientId: ids.rx, prescriberId: doc.empId, items: { create: [{ medication: DOLI, dosage: "1 cp", frequency: "3 fois par jour", instructions: "Après le repas", quantity: 6 }] } } });
  ids.prescription = rx.id;
  if (!(await db.cashSession.findFirst({ where: { register: "PHARMACY", currency: "USD", closedAt: null } })))
    ids.session = (await db.cashSession.create({ data: { register: "PHARMACY", currency: "USD", cashierId: pharm.userId, openingFloat: "0" } })).id;
  server = await startServer(); browser = await chromium.launch();
});
after(async () => {
  await browser?.close(); stopServer(server);
  // ne rien laisser ouvert pour les scénarios suivants : séjours de test terminés, caisse de test fermée
  await db.admission.updateMany({ where: { id: { in: [ids.adm_urg, ids.adm_hos].filter(Boolean) } }, data: { status: "DISCHARGED", dischargedAt: new Date() } });
  await db.visit.updateMany({ where: { patientId: { in: [ids.urg, ids.hos].filter(Boolean) } }, data: { status: "CLOSED" } });
  if (ids.session) await db.cashSession.update({ where: { id: ids.session }, data: { closedAt: new Date(), closedById: pharm.userId } });
  await db.$disconnect();
});

test("Pharmacie — Ordonnances, Boutique & Consommation, Stock", async (t) => {
  const p = await openAs(browser, errors, pharm.username);

  await t.test("trois espaces ; l'ancienne adresse ouvre les Ordonnances", async () => {
    await p.goto(`${BASE}/pharmacie`);
    await p.waitForURL(/\/pharmacie\/ordonnances/);
    const nav = p.getByRole("navigation", { name: "Espaces de la pharmacie" });
    for (const n of ["Ordonnances", "Boutique & Consommation", "Stock"]) await nav.getByRole("link", { name: new RegExp(n) }).waitFor();
    assert.equal(await nav.getByRole("link").count(), 3);
  });

  await t.test("2 · ordonnances : recherche par patient, par médecin, par statut ; consignes affichées", async () => {
    await p.goto(`${BASE}/pharmacie/ordonnances?q=${RXP}`);
    const card = p.getByRole("listitem").filter({ hasText: RXP });
    await card.getByText("Après le repas", { exact: false }).waitFor();
    await card.getByText(/Prescrit : 6/).waitFor();
    await p.goto(`${BASE}/pharmacie/ordonnances`);
    await p.getByRole("searchbox", { name: /Patient, n° de dossier ou médecin/ }).fill(`Prescrit${T}`);
    await p.getByRole("button", { name: "Rechercher" }).click();
    await p.waitForURL(/q=/);
    await p.getByRole("listitem").filter({ hasText: RXP }).waitFor();
    await p.goto(`${BASE}/pharmacie/ordonnances?q=${RXP}&statut=DISPENSED`);
    await p.getByText("Aucune ordonnance ne correspond à la recherche.").waitFor();
    assert.deepEqual(await axeViolations(p), []);
  });

  await t.test("7 · délivrance partielle payée, puis le reste au compte du patient", async () => {
    await p.goto(`${BASE}/pharmacie/ordonnances?q=${RXP}`);
    const card = p.getByRole("listitem").filter({ hasText: RXP });
    await card.getByLabel("Produit délivré").selectOption(ids.doli);
    await card.getByLabel("Quantité").fill("4");
    assert.equal(await card.getByRole("combobox", { name: /^Paiement/ }).inputValue(), "CASH");
    await card.getByRole("button", { name: "Délivrer" }).click();
    await p.getByRole("status").filter({ hasText: /Délivrance enregistrée — VTE-.* : payé, reçu REC-/ }).waitFor();
    assert.equal(await stock(ids.doli), 96);
    assert.equal((await db.prescription.findUniqueOrThrow({ where: { id: ids.prescription } })).status, "PARTIAL");
    await p.reload();
    const again = p.getByRole("listitem").filter({ hasText: RXP });
    await again.getByText("Délivrée en partie").waitFor();
    assert.equal(await again.getByLabel("Quantité").inputValue(), "2", "il reste 2 unités à délivrer");
    await again.getByRole("combobox", { name: /^Paiement/ }).selectOption("ACCOUNT");
    await again.getByRole("button", { name: "Délivrer" }).click();
    await p.getByRole("status").filter({ hasText: /Ordonnance délivrée — VTE-.* : ajouté au compte du patient/ }).waitFor();
    assert.equal((await db.prescription.findUniqueOrThrow({ where: { id: ids.prescription } })).status, "DISPENSED");
    assert.equal(await db.patientTimelineEntry.count({ where: { patientId: ids.rx, type: "DISPENSATION" } }), 2, "historique du patient");
  });

  await t.test("1 + 3 + 8 · recherche, panier, vente comptant : petite caisse pharmacie et reçu", async () => {
    await p.goto(`${BASE}/pharmacie/boutique`);
    await p.getByRole("searchbox", { name: "Rechercher un produit" }).fill(`doliprane ${tag}`);
    const list = p.getByRole("list", { name: "Produits" });
    await list.getByText(DOLI).waitFor();
    assert.equal(await list.getByRole("listitem").count(), 1, "la recherche filtre par nom");
    await list.getByText("1,50 USD").waitFor(); await list.getByText(/Disponible : 94/).waitFor();
    await p.getByRole("button", { name: `Ajouter ${DOLI} au panier` }).click();
    await p.getByRole("searchbox", { name: "Rechercher un produit" }).fill(SRO);
    await p.getByRole("button", { name: `Ajouter ${SRO} au panier` }).click();
    await p.getByRole("button", { name: `Augmenter la quantité de ${DOLI}` }).click();
    await p.getByRole("spinbutton", { name: `Quantité de ${SRO}` }).fill("5");
    assert.equal((await p.getByTestId("total").textContent())?.trim(), "5,00 USD", "2 × 1,50 + 5 × 0,40");
    await p.getByRole("button", { name: `Retirer ${SRO} du panier` }).click();
    assert.equal((await p.getByTestId("total").textContent())?.trim(), "3,00 USD");
    await p.locator("label").filter({ hasText: "Patient enregistré" }).click();
    assert.equal(await p.getByRole("radio", { name: "Patient enregistré" }).isChecked(), true);
    await p.getByLabel(/Rechercher le patient/).fill(CRED);
    await p.getByRole("button", { name: new RegExp(CRED, "i") }).click();
    await p.getByRole("radio", { name: /Payer maintenant/ }).check();
    assert.deepEqual(await axeViolations(p), []);
    const before = await db.cashOperation.count({ where: { register: "PHARMACY" } });
    await p.getByRole("button", { name: "Valider la vente" }).dblclick();
    const sale = await lastSale(p);
    await p.getByText(/Payée et inscrite dans la petite caisse pharmacie/).waitFor();
    await p.getByRole("link", { name: "Imprimer le reçu" }).waitFor();
    assert.equal(sale.paymentMode, "CASH"); assert.equal(sale.patientId, ids.cred); assert.equal(sale.total.toString(), "3");
    assert.equal(await db.sale.count({ where: { patientId: ids.cred } }), 1, "double clic : une seule vente");
    assert.equal(await db.cashOperation.count({ where: { register: "PHARMACY" } }), before + 1, "une seule entrée dans la petite caisse pharmacie");
    assert.equal(sale.invoice!.payments.length, 1);
    assert.equal(await stock(ids.doli), 92);
  });

  await t.test("6 · nouveau client : vente sans dossier ; les produits de soins ne sont pas vendus", async () => {
    await p.goto(`${BASE}/pharmacie/boutique`);
    await p.locator("label").filter({ hasText: "Nouveau client" }).click();
    await p.getByRole("searchbox", { name: "Rechercher un produit" }).fill(GANTS);
    assert.equal(await p.getByRole("button", { name: `Ajouter ${GANTS} au panier` }).count(), 0, "réservé aux patients");
    await p.getByRole("searchbox", { name: "Rechercher un produit" }).fill(SRO);
    await p.getByRole("button", { name: `Ajouter ${SRO} au panier` }).click();
    await p.getByLabel("Nom (facultatif)").fill(`Client ${tag}`);
    assert.equal(await p.getByRole("radio", { name: /Crédit/ }).count(), 0, "pas de crédit pour un nouveau client");
    await p.getByRole("button", { name: "Valider la vente" }).click();
    const sale = await lastSale(p);
    assert.equal(sale.patientId, null); assert.equal(sale.customerName, `Client ${tag}`); assert.equal(sale.paymentMode, "CASH");
  });

  await t.test("9 · crédit : envoyé au Directeur général, dette après approbation, caisse inchangée", async () => {
    await p.goto(`${BASE}/pharmacie/boutique?patient=${ids.cred}`);
    await p.getByText(new RegExp(`${CRED}`, "i")).first().waitFor();
    await p.getByRole("searchbox", { name: "Rechercher un produit" }).fill(SRO);
    await p.getByRole("button", { name: `Ajouter ${SRO} au panier` }).click();
    await p.getByRole("radio", { name: /Crédit/ }).check();
    await p.getByLabel("Motif du crédit *").fill("Famille sans argent aujourd'hui");
    const ops = await db.cashOperation.count({ where: { register: "PHARMACY" } });
    await p.getByRole("button", { name: "Valider la vente" }).click();
    const sale = await lastSale(p);
    await p.getByText(/Demande de crédit envoyée au Directeur général/).waitFor();
    assert.equal(sale.invoice!.creditRequests[0].status, "PENDING");
    assert.equal(await db.cashOperation.count({ where: { register: "PHARMACY" } }), ops, "la caisse n'augmente pas");
    const d = await openAs(browser, errors, dg.username);
    await d.goto(`${BASE}/credits`);
    const item = d.getByRole("listitem").filter({ hasText: new RegExp(CRED, "i") }).first();
    await item.getByRole("button", { name: "Approuver" }).click();
    await d.getByRole("dialog").getByRole("button", { name: "Approuver" }).click();
    await d.getByRole("status").first().waitFor();
    const debt = await db.debt.findUniqueOrThrow({ where: { invoiceId: sale.invoice!.id } });
    assert.equal(debt.status, "OPEN"); assert.equal(debt.originalAmount.toString(), "0.4");
    await p.goto(`${BASE}/pharmacie/ventes/${sale.id}`);
    await p.getByText(/Approuvé — dette enregistrée/).waitFor();
  });

  await t.test("4 · Urgences : bouton du séjour → Boutique avec le patient, au compte du patient", async () => {
    const u = await openAs(browser, errors, urg.username);
    await u.goto(`${BASE}/hospitalisation/${ids.adm_urg}`);
    await u.getByRole("link", { name: "Boutique & Consommation" }).click();
    await u.waitForURL(/\/pharmacie\/boutique\?patient=.*origine=urgences/);
    await u.getByText("Depuis les Urgences").waitFor();
    await u.getByRole("button", { name: "Changer de patient" }).waitFor(); // patient déjà choisi : rien à ressaisir
    await u.getByRole("searchbox", { name: "Rechercher un produit" }).fill(GANTS);
    await u.getByRole("button", { name: `Ajouter ${GANTS} au panier` }).click();
    assert.equal(await u.getByRole("radio", { name: /Au compte du patient/ }).isChecked(), true, "mode proposé aux urgences");
    await u.getByRole("button", { name: "Valider la vente" }).click();
    const sale = await lastSale(u);
    assert.equal(sale.channel, "URGENCES"); assert.equal(sale.admissionId, ids.adm_urg); assert.equal(sale.paymentMode, "ACCOUNT");
    assert.equal(await db.charge.count({ where: { patientId: ids.urg, admissionId: ids.adm_urg, productId: ids.gants } }), 1);
    await u.getByRole("link", { name: "Séjour" }).click();
    await u.waitForURL(new RegExp(`/hospitalisation/${ids.adm_urg}`));
  });

  await t.test("5 · Hospitalisation sur téléphone (infirmière) : sans débordement, sans encaissement", async () => {
    const n = await openAs(browser, errors, nurse.username, undefined, { width: 390, height: 844 });
    await n.goto(`${BASE}/hospitalisation/${ids.adm_hos}`);
    await n.getByRole("link", { name: "Boutique & Consommation" }).click();
    await n.waitForURL(/origine=hospitalisation/);
    await n.getByText("Depuis l'Hospitalisation").waitFor();
    await n.getByRole("searchbox", { name: "Rechercher un produit" }).fill(SRO);
    await n.getByRole("button", { name: `Ajouter ${SRO} au panier` }).click();
    assert.equal(await n.getByRole("radio", { name: /Payer maintenant/ }).count(), 0);
    assert.ok((await overflowPx(n)) <= 0);
    assert.deepEqual(await axeViolations(n), []);
    await n.getByRole("button", { name: "Valider la vente" }).click();
    const sale = await lastSale(n);
    assert.equal(sale.channel, "HOSPITALISATION"); assert.equal(sale.sellerId, nurse.userId);
    assert.ok((await overflowPx(n)) <= 0);
  });

  await t.test("10 · stock : journal des mouvements reliés aux ventes", async () => {
    await p.goto(`${BASE}/pharmacie/stock?q=${tag}&mouvement=PATIENT_CONSUMPTION`);
    await p.getByRole("link", { name: /VTE-\d{4}-\d{5}/ }).first().waitFor();
    await p.getByText(new RegExp(`${URG}`, "i")).first().waitFor();
    assert.deepEqual(await axeViolations(p), []);
    const m = await openAs(browser, errors, pharm.username, undefined, { width: 390, height: 844 });
    for (const path of ["/pharmacie/stock", "/pharmacie/boutique", "/pharmacie/ordonnances?statut=all"]) { await m.goto(`${BASE}${path}`); assert.ok((await overflowPx(m)) <= 0, path); }
  });

  await t.test("aucune erreur dans la console", () => assert.deepEqual(errors, []));
});
