// Pharmacie restructurée : Boutique & Consommation unique (Pharmacie, Urgences, Hospitalisation), ordonnances
// recherchables et délivrées en tout ou en partie, paiement comptant inscrit d'office dans la petite caisse pharmacie,
// crédit envoyé au Directeur général (la caisse ne bouge qu'au remboursement), une seule transaction même au double clic.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../../src/server/db";
import { ForbiddenError } from "../../src/server/auth/actor";
import * as patients from "../../src/server/services/patients";
import * as reception from "../../src/server/services/reception";
import * as spec from "../../src/server/services/specialties";
import * as cons from "../../src/server/services/consultations";
import * as hosp from "../../src/server/services/hospitalization";
import * as ph from "../../src/server/services/pharmacy";
import * as cash from "../../src/server/services/cash";
import * as billing from "../../src/server/services/billing";
import { actorWithRole, freshSeed } from "../helpers";

type A = Awaited<ReturnType<typeof actorWithRole>>;
let secr: A, recep: A, doc: A, pharma: A, nurse: A, urg: A, dg: A, caisse: A, admin: A;
let genId = "", doliId = "", sroId = "", gantsId = "", cdfId = "";
const iso = (days: number) => new Date(Date.now() + days * 86400e3).toISOString().slice(0, 10);
const newPatient = async (l: string, f = "Test") => (await patients.createPatient(secr.actor, { lastName: l, firstName: f, phone: `08${Math.floor(Math.random() * 1e8)}` }, { confirmedNotDuplicate: true })).patient!;
const stock = async (id: string) => (await db.product.findUniqueOrThrow({ where: { id } })).quantityOnHand;
const pharmacyCash = async () => {
  const s = await cash.currentSession(pharma.actor, "USD", "PHARMACY");
  return s ? Number(s.expected) : 0;
};
const key = () => randomUUID();

before(async () => {
  await freshSeed();
  [secr, recep, doc, pharma, nurse, urg, dg, caisse, admin] = await Promise.all(["SECRETAIRE", "RECEPTIONNISTE", "MEDECIN", "RESP_PHARMACIE", "INFIRMIER", "RESP_URGENCES_HOSPITALISATION", "DIRECTEUR_GENERAL", "CAISSIER", "SUPER_ADMIN"]
    .map((r) => actorWithRole(r, { superAdmin: r === "SUPER_ADMIN" })));
  genId = (await spec.createSpecialty(admin.actor, { name: "Médecine générale (pharmacie)" })).id;
  await spec.assignDoctor(admin.actor, genId, doc.emp.id);
  doliId = (await ph.createProduct(pharma.actor, { name: "Doliprane 1000 mg", price: "1.50", currency: "USD", minStockLevel: "2" })).id;
  sroId = (await ph.createProduct(pharma.actor, { name: "SRO sachet", price: "0.40", currency: "USD", minStockLevel: "2" })).id;
  gantsId = (await ph.createProduct(pharma.actor, { name: "Gants stériles (paire)", price: "0.30", currency: "USD", minStockLevel: "0", shopVisible: false })).id;
  cdfId = (await ph.createProduct(pharma.actor, { name: "Savon (CDF)", price: "2000", currency: "CDF", minStockLevel: "0" })).id;
  for (const [id, q] of [[doliId, 100], [sroId, 100], [gantsId, 100], [cdfId, 10]] as const) await ph.stockEntry(pharma.actor, id, q, undefined, { lotNumber: `L-${id.slice(0, 4)}`, expiryDate: iso(300) });
  await cash.openSession(pharma.actor, { register: "PHARMACY", currency: "USD", openingFloat: "10" });
});
after(() => db.$disconnect());

test("1 · recherche d'un médicament dans la Boutique : nom, prix et disponibilité", async () => {
  const found = await ph.listProducts(pharma.actor, { q: "doli" });
  assert.deepEqual(found.map((p) => p.name), ["Doliprane 1000 mg"]);
  assert.equal(found[0].price.toString(), "1.5"); assert.equal(found[0].quantityOnHand, 100);
  assert.equal((await ph.listProducts(nurse.actor, { q: "gants" })).length, 1, "les soignants voient aussi les produits de soins");
  await assert.rejects(ph.checkout(caisse.actor, { lines: [{ productId: doliId, quantity: 1 }], client: "NEW", mode: "INVOICE", requestKey: key() }), ForbiddenError, "la grande caisse ne vend pas à la pharmacie");
});

test("3 + 8 · vente à la Pharmacie, paiement comptant : stock, caisse pharmacie, reçu, référence, historique du patient", async () => {
  const p = await newPatient("Comptant");
  const before = await pharmacyCash();
  const r = await ph.checkout(pharma.actor, { lines: [{ productId: doliId, quantity: 2 }, { productId: sroId, quantity: 5 }, { productId: doliId, quantity: 1 }], client: "PATIENT", patientId: p.id, mode: "CASH", requestKey: key() });
  assert.match(r.sale.number, /^VTE-\d{4}-\d{5}$/, "référence de la transaction");
  assert.equal(r.sale.total.toString(), "6.5", "3 × 1,50 + 5 × 0,40 : lignes identiques regroupées");
  assert.equal(r.sale.paymentMode, "CASH"); assert.equal(r.sale.channel, "PHARMACIE"); assert.equal(r.sale.sellerId, pharma.user.id);
  assert.equal(await stock(doliId), 97); assert.equal(await stock(sroId), 95);
  const inv = await db.invoice.findUniqueOrThrow({ where: { id: r.invoice!.id } });
  assert.equal(inv.status, "PAID"); assert.equal(inv.patientId, p.id);
  assert.equal(await pharmacyCash(), before + 6.5, "petite caisse pharmacie augmentée automatiquement");
  const op = await db.cashOperation.findUniqueOrThrow({ where: { paymentId: r.payment!.id } });
  assert.equal(op.register, "PHARMACY"); assert.equal(op.amount.toString(), "6.5");
  assert.equal(await db.cashOperation.count({ where: { paymentId: r.payment!.id } }), 1, "une seule entrée de caisse");
  assert.ok(await db.document.findFirst({ where: { entityType: "Payment", entityId: r.payment!.id, type: "RECEIPT" } }), "reçu PDF généré");
  const tl = await db.patientTimelineEntry.findFirstOrThrow({ where: { patientId: p.id, type: "DISPENSATION", refType: "Sale", refId: r.sale.id } });
  assert.match(tl.summary, /Vente \(Pharmacie\) : Doliprane 1000 mg × 3, SRO sachet × 5 — payé 6,50 USD — reçu REC-/);
  assert.ok(await db.auditLog.findFirst({ where: { entityId: r.sale.id, action: "SALE" } }), "trace : utilisateur, date, référence");
  const detail = await ph.saleDetail(pharma.actor, r.sale.id);
  assert.equal(detail!.items.length, 2); assert.ok(detail!.receiptOf[r.payment!.id]);
});

test("6 · vente à un nouveau client : sans dossier, identité facultative ; crédit et compte refusés ; produits de soins non vendus", async () => {
  const r = await ph.checkout(pharma.actor, { lines: [{ productId: sroId, quantity: 2 }], client: "NEW", mode: "CASH", requestKey: key() });
  assert.equal(r.sale.customerName, "Nouveau client"); assert.equal(r.sale.patientId, null);
  const r2 = await ph.checkout(pharma.actor, { lines: [{ productId: sroId, quantity: 1 }], client: "NEW", customerName: "Kahindo Neema", customerPhone: "0990000000", mode: "CASH", methodCode: "MOBILE", reference: "AM-778", requestKey: key() });
  assert.equal(r2.sale.customerName, "Kahindo Neema"); assert.equal(r2.payment!.methodCode, "MOBILE", "les autres moyens de paiement restent disponibles");
  await assert.rejects(ph.checkout(pharma.actor, { lines: [{ productId: sroId, quantity: 1 }], client: "NEW", mode: "CASH", methodCode: "MOBILE", requestKey: key() }), /référence/);
  await assert.rejects(ph.checkout(pharma.actor, { lines: [{ productId: sroId, quantity: 1 }], client: "NEW", mode: "CREDIT", creditReason: "x", requestKey: key() }), /patient enregistré/);
  await assert.rejects(ph.checkout(pharma.actor, { lines: [{ productId: gantsId, quantity: 1 }], client: "NEW", mode: "CASH", requestKey: key() }), /réservé aux patients/);
  await assert.rejects(ph.checkout(pharma.actor, { lines: [{ productId: sroId, quantity: 1 }, { productId: cdfId, quantity: 1 }], client: "NEW", mode: "CASH", requestKey: key() }), /USD et CDF/);
  await assert.rejects(ph.checkout(pharma.actor, { lines: [{ productId: cdfId, quantity: 1 }], client: "NEW", mode: "CASH", requestKey: key() }), /petite caisse pharmacie n'est pas ouverte en CDF/);
  await assert.rejects(ph.checkout(pharma.actor, { lines: [{ productId: sroId, quantity: 1000 }], client: "NEW", mode: "CASH", requestKey: key() }), /insuffisant/);
  assert.equal(await db.sale.count({ where: { total: { gt: 300 } } }), 0, "rien d'enregistré quand la vente échoue");
});

test("double clic : une seule vente, un seul mouvement de stock, une seule entrée de caisse", async () => {
  const k = key();
  const body = { lines: [{ productId: doliId, quantity: 1 }], client: "NEW" as const, mode: "CASH" as const, requestKey: k };
  const stockBefore = await stock(doliId), cashBefore = await pharmacyCash();
  const [a, b, c] = await Promise.all([ph.checkout(pharma.actor, body), ph.checkout(pharma.actor, body), ph.checkout(pharma.actor, body)]);
  assert.equal(a.sale.id, b.sale.id); assert.equal(b.sale.id, c.sale.id);
  assert.equal(await db.sale.count({ where: { requestKey: k } }), 1);
  assert.equal(await stock(doliId), stockBefore - 1);
  assert.equal(await pharmacyCash(), cashBefore + 1.5);
  assert.ok([a, b, c].filter((x) => x.duplicate).length >= 2, "les répétitions renvoient la vente existante");
});

test("4 · vente depuis les Urgences : contexte du patient et du séjour, au compte du patient (facturé avec ses soins)", async () => {
  const p = await newPatient("Urgence");
  await reception.registerArrival(recep.actor, p.id, { priority: true });
  const adm = await hosp.admit(urg.actor, { patientId: p.id, type: "EMERGENCY", reason: "Déshydratation" });
  const cashBefore = await pharmacyCash();
  await assert.rejects(ph.checkout(nurse.actor, { lines: [{ productId: sroId, quantity: 1 }], client: "PATIENT", patientId: p.id, mode: "CASH", channel: "URGENCES", requestKey: key() }), ForbiddenError, "l'infirmier n'encaisse pas");
  const r = await ph.checkout(urg.actor, { lines: [{ productId: sroId, quantity: 3 }, { productId: gantsId, quantity: 2 }], client: "PATIENT", patientId: p.id, admissionId: adm.id, mode: "ACCOUNT", channel: "URGENCES", requestKey: key() });
  assert.equal(r.sale.channel, "URGENCES"); assert.equal(r.sale.admissionId, adm.id); assert.equal(r.sale.paymentMode, "ACCOUNT"); assert.equal(r.invoice, null);
  const charges = await db.charge.findMany({ where: { patientId: p.id, source: "PRODUCT" } });
  assert.equal(charges.length, 2); assert.ok(charges.every((c) => c.admissionId === adm.id && c.invoiceId === null && c.status === "ACTIVE"));
  const mv = await db.stockMovement.findMany({ where: { saleId: r.sale.id } });
  assert.ok(mv.every((m) => m.type === "PATIENT_CONSUMPTION" && m.chargeId && m.patientId === p.id));
  assert.equal(await pharmacyCash(), cashBefore, "pas d'argent reçu : la caisse ne bouge pas");
  assert.ok(await db.patientTimelineEntry.findFirst({ where: { patientId: p.id, refId: r.sale.id, department: "Urgences", admissionId: adm.id } }));
  await assert.rejects(ph.checkout(urg.actor, { lines: [{ productId: sroId, quantity: 1 }], client: "PATIENT", patientId: (await newPatient("Autre")).id, admissionId: adm.id, mode: "ACCOUNT", requestKey: key() }), /Séjour introuvable/);
});

test("5 · consommation depuis l'Hospitalisation par l'infirmier ; allergie bloquante sauf confirmation", async () => {
  const p = await newPatient("Hospit");
  await patients.addAllergy(doc.actor, p.id, { substance: "Doliprane", severity: "SEVERE" });
  await reception.registerArrival(recep.actor, p.id, { priority: true });
  const adm = await hosp.admit(urg.actor, { patientId: p.id, type: "HOSPITALIZATION", reason: "Paludisme" });
  const body = { lines: [{ productId: doliId, quantity: 2 }], client: "PATIENT" as const, patientId: p.id, admissionId: adm.id, mode: "ACCOUNT" as const, channel: "HOSPITALISATION" as const };
  await assert.rejects(ph.checkout(nurse.actor, { ...body, requestKey: key() }), /Allergie/);
  const r = await ph.checkout(nurse.actor, { ...body, requestKey: key(), allergyOverride: true });
  assert.equal(r.sale.channel, "HOSPITALISATION"); assert.equal(r.sale.sellerId, nurse.user.id);
  const charge = await db.charge.findFirstOrThrow({ where: { patientId: p.id, admissionId: adm.id } });
  assert.equal(charge.total.toString(), "3");
  // les consommations rejoignent la facture du patient avec ses autres prestations
  const inv = await billing.createPatientInvoice(caisse.actor, p.id, "USD");
  assert.ok((await db.charge.findUniqueOrThrow({ where: { id: charge.id } })).invoiceId === inv.id);
});

test("9 · crédit : circuit d'approbation, dette après accord, caisse augmentée seulement au remboursement réel", async () => {
  const p = await newPatient("Credit");
  const cashBefore = await pharmacyCash();
  await assert.rejects(ph.checkout(pharma.actor, { lines: [{ productId: doliId, quantity: 4 }], client: "PATIENT", patientId: p.id, mode: "CREDIT", requestKey: key() }), /Expliquez/);
  await assert.rejects(ph.checkout(nurse.actor, { lines: [{ productId: doliId, quantity: 4 }], client: "PATIENT", patientId: p.id, mode: "CREDIT", creditReason: "x", requestKey: key() }), ForbiddenError);
  const r = await ph.checkout(pharma.actor, { lines: [{ productId: doliId, quantity: 4 }], client: "PATIENT", patientId: p.id, mode: "CREDIT", creditReason: "Famille sans ressources ce jour", requestKey: key() });
  assert.equal(r.credit!.status, "PENDING"); assert.equal(r.credit!.amount.toString(), "6");
  assert.equal((await db.invoice.findUniqueOrThrow({ where: { id: r.invoice!.id } })).status, "ISSUED");
  assert.equal(await pharmacyCash(), cashBefore, "la caisse n'augmente pas tant que l'argent n'est pas reçu");
  assert.ok(await db.notification.findFirst({ where: { recipientUserId: dg.user.id, type: "CREDIT_REQUEST", entityId: r.credit!.id } }), "demande transmise au Directeur général");
  assert.equal(await db.debt.count({ where: { invoiceId: r.invoice!.id } }), 0, "pas de dette avant l'approbation");
  await assert.rejects(billing.decideCredit(pharma.actor, r.credit!.id, true), ForbiddenError);
  await billing.decideCredit(dg.actor, r.credit!.id, true, "Accord");
  const debt = await db.debt.findUniqueOrThrow({ where: { invoiceId: r.invoice!.id } });
  assert.equal(debt.status, "OPEN"); assert.equal(debt.originalAmount.toString(), "6");
  assert.ok((await billing.listDebts(dg.actor)).some((d) => d.id === debt.id), "visible dans Crédits & Dettes");
  assert.ok(await db.patientTimelineEntry.findFirst({ where: { patientId: p.id, summary: { startsWith: "Crédit pharmacie approuvé" } } }));
  // remboursement réel (partiel) à la pharmacie : la petite caisse pharmacie augmente de ce montant seulement
  await billing.recordPayment(pharma.actor, r.invoice!.id, { amount: "2", currency: "USD" });
  assert.equal(await pharmacyCash(), cashBefore + 2);
  assert.equal((await db.debt.findUniqueOrThrow({ where: { id: debt.id } })).status, "PARTIALLY_PAID");
  const op = await db.cashOperation.findFirstOrThrow({ where: { category: "dette" }, orderBy: { createdAt: "desc" } });
  assert.equal(op.register, "PHARMACY"); assert.equal(op.amount.toString(), "2");
});

test("2 + 7 · ordonnances : recherche (patient, numéro, médecin, date, statut), délivrance partielle puis totale, stock et historique", async () => {
  const p = await newPatient("Ordonnancee", "Grace");
  const v = await reception.registerArrival(recep.actor, p.id, { doctorId: doc.emp.id });
  const c = await cons.startConsultation(doc.actor, v.id, genId);
  const rx = await cons.addPrescription(doc.actor, c.id, [{ medication: "Doliprane 1000 mg", dosage: "1 cp", frequency: "3 fois par jour", duration: "3 jours", instructions: "Après le repas", quantity: "9" }]);
  await cons.saveConsultation(doc.actor, c.id, { diagnosis: "Grippe" });
  await cons.signConsultation(doc.actor, c.id, { closeVisit: false });
  const ids = async (f: Parameters<typeof ph.searchPrescriptions>[1]) => (await ph.searchPrescriptions(pharma.actor, f)).map((r) => r.id);
  assert.ok((await ids({ q: "ordonnancee" })).includes(rx.id), "par nom du patient");
  assert.ok((await ids({ q: p.patientNumber })).includes(rx.id), "par numéro du patient");
  const drName = (await db.employee.findUniqueOrThrow({ where: { id: doc.emp.id } })).lastName;
  assert.ok((await ids({ q: `Dr ${drName}` })).includes(rx.id), "par médecin");
  assert.ok((await ids({ from: iso(0), to: iso(0) })).includes(rx.id), "par date");
  assert.ok(!(await ids({ from: iso(1) })).includes(rx.id));
  assert.ok((await ids({ status: "PENDING" })).includes(rx.id)); assert.ok(!(await ids({ status: "DISPENSED" })).includes(rx.id));
  const row = (await ph.searchPrescriptions(pharma.actor, { q: p.patientNumber }))[0];
  assert.equal(row.items[0].instructions, "Après le repas"); assert.equal(row.items[0].quantity, 9);
  const item = row.items[0].id, s0 = await stock(doliId), cash0 = await pharmacyCash();
  const k = key();
  const r1 = await ph.dispensePrescription(pharma.actor, rx.id, { lines: [{ itemId: item, productId: doliId, quantity: "4" }], mode: "CASH", requestKey: k });
  const again = await ph.dispensePrescription(pharma.actor, rx.id, { lines: [{ itemId: item, productId: doliId, quantity: "4" }], mode: "CASH", requestKey: k });
  assert.equal(again.sale.id, r1.sale.id, "double clic sur « Délivrer » : rien de plus");
  assert.equal(r1.complete, false); assert.equal(r1.sale.prescriptionId, rx.id);
  assert.equal(await stock(doliId), s0 - 4); assert.equal(await pharmacyCash(), cash0 + 6);
  assert.equal((await db.prescription.findUniqueOrThrow({ where: { id: rx.id } })).status, "PARTIAL");
  assert.ok((await ids({ status: "PARTIAL" })).includes(rx.id));
  const r2 = await ph.dispensePrescription(pharma.actor, rx.id, { lines: [{ itemId: item, productId: doliId, quantity: "5" }], mode: "ACCOUNT" });
  assert.equal(r2.complete, true); assert.equal(r2.sale.paymentMode, "ACCOUNT");
  assert.equal((await db.prescriptionItem.findUniqueOrThrow({ where: { id: item } })).dispensedQty, 9);
  assert.equal(await stock(doliId), s0 - 9);
  const done = (await ph.searchPrescriptions(pharma.actor, { q: p.patientNumber, status: "DISPENSED" }))[0];
  assert.deepEqual(done.sales.map((s) => s.number), [r1.sale.number, r2.sale.number], "références des délivrances");
  const hist = await db.patientTimelineEntry.findMany({ where: { patientId: p.id, type: "DISPENSATION" } });
  assert.equal(hist.length, 2); assert.ok(hist.every((h) => /Ordonnance délivrée/.test(h.summary)));
});

test("10 · stock et historique : chaque sortie a son mouvement relié à la vente, au patient et à l'utilisateur", async () => {
  const journal = await ph.stockJournal(pharma.actor, { type: "SALE" });
  assert.ok(journal.length > 0 && journal.every((m) => m.type === "SALE" && m.sale?.number && m.userName !== "—"));
  const cons = await ph.stockJournal(pharma.actor, { type: "PATIENT_CONSUMPTION" });
  assert.ok(cons.every((m) => m.patientId && m.chargeId));
  const sales = await ph.listSales(pharma.actor, { q: "Credit" });
  assert.equal(sales.length, 1); assert.equal(sales[0].invoice!.status, "PARTIALLY_PAID");
  // cohérence : stock du produit = somme de ses lots = entrées − sorties
  for (const id of [doliId, sroId, gantsId]) {
    const p = await db.product.findUniqueOrThrow({ where: { id }, include: { lots: true, movements: true } });
    assert.equal(p.lots.reduce((a, l) => a + l.quantityOnHand, 0), p.quantityOnHand);
    assert.equal(p.movements.reduce((a, m) => a + m.quantity, 0), p.quantityOnHand);
  }
  await assert.rejects(ph.stockJournal(caisse.actor), ForbiddenError);
});
