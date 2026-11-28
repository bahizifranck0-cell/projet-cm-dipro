// Étape 5 (§7) : ordonnance → pharmacie (statuts), stock par lot, sortie FEFO, péremption, allergies, encaissement pharmacie.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../src/server/db";
import { ForbiddenError } from "../../src/server/auth/actor";
import * as patients from "../../src/server/services/patients";
import * as reception from "../../src/server/services/reception";
import * as spec from "../../src/server/services/specialties";
import * as cons from "../../src/server/services/consultations";
import * as ph from "../../src/server/services/pharmacy";
import * as cash from "../../src/server/services/cash";
import { actorWithRole, freshSeed } from "../helpers";

type A = Awaited<ReturnType<typeof actorWithRole>>;
let secr: A, recep: A, doc: A, pharma: A, nurse: A, admin: A, fin: A;
let genId = "", amoxId = "", paraId = "";
const iso = (days: number) => new Date(Date.now() + days * 86400e3).toISOString().slice(0, 10);
const newPatient = async (l: string) => (await patients.createPatient(secr.actor, { lastName: l, firstName: "Test", phone: `08${Math.floor(Math.random() * 1e8)}` }, { confirmedNotDuplicate: true })).patient!;

before(async () => {
  await freshSeed();
  [secr, recep, doc, pharma, nurse, admin, fin] = await Promise.all(["SECRETAIRE", "RECEPTIONNISTE", "MEDECIN", "RESP_PHARMACIE", "INFIRMIER", "SUPER_ADMIN", "FINANCE"].map((r) => actorWithRole(r, { superAdmin: r === "SUPER_ADMIN" })));
  genId = (await spec.createSpecialty(admin.actor, { name: "Médecine générale" })).id;
  await spec.assignDoctor(admin.actor, genId, doc.emp.id);
  amoxId = (await ph.createProduct(pharma.actor, { name: "Amoxicilline 500 mg", price: "0.50", currency: "USD", minStockLevel: "5" })).id;
  paraId = (await ph.createProduct(pharma.actor, { name: "Paracétamol 500 mg", price: "0.10", currency: "USD", minStockLevel: "10" })).id;
});
after(() => db.$disconnect());

test("lots : entrée avec numéro, péremption, prix ; lot périmé refusé ; prix de vente repris", async () => {
  await assert.rejects(ph.stockEntry(pharma.actor, amoxId, "10", undefined, { lotNumber: "OLD", expiryDate: iso(-1) }), /déjà périmé/);
  await ph.stockEntry(pharma.actor, amoxId, "10", undefined, { lotNumber: "A-LATE", expiryDate: iso(300), purchasePrice: "0.20", salePrice: "0.60" });
  await ph.stockEntry(pharma.actor, amoxId, "4", undefined, { lotNumber: "A-SOON", expiryDate: iso(20), purchasePrice: "0.25" });
  await ph.stockEntry(pharma.actor, amoxId, "2", undefined, { lotNumber: "A-SOON" }); // même lot : complété
  const p = await db.product.findUniqueOrThrow({ where: { id: amoxId }, include: { lots: true } });
  assert.equal(p.quantityOnHand, 16); assert.equal(p.price.toString(), "0.6");
  assert.equal(p.lots.reduce((a, l) => a + l.quantityOnHand, 0), 16, "stock = somme des lots");
  assert.equal(p.lots.find((l) => l.lotNumber === "A-SOON")!.quantityReceived, 6);
  const exp = await ph.expiringLots(30);
  assert.ok(exp.some((l) => l.lotNumber === "A-SOON"));
  assert.ok(await db.notification.findFirst({ where: { recipientUserId: pharma.user.id, type: "EXPIRY" } }), "alerte de péremption sous 30 jours");
  const v = await ph.stockValue(fin.actor);
  assert.equal(v.USD.purchase.toString(), "3.5"); // 10 × 0,20 + 6 × 0,25
});

test("sortie FEFO : le lot qui périme en premier part d'abord ; un lot périmé n'est jamais délivré", async () => {
  const { sale } = await ph.directSale(pharma.actor, [{ productId: amoxId, quantity: 8 }]);
  const m = await db.stockMovement.findFirstOrThrow({ where: { saleId: sale.id }, include: { lots: { include: { lot: true } } } });
  assert.deepEqual(m.lots.map((x) => [x.lot.lotNumber, x.quantity]).sort(), [["A-LATE", -2], ["A-SOON", -6]]);
  // un lot périmé (créé comme tel pour le test) reste en stock mais n'est pas délivrable
  await ph.stockEntry(pharma.actor, paraId, "5", undefined, { lotNumber: "P-OK", expiryDate: iso(100) });
  const expired = await db.productLot.create({ data: { productId: paraId, lotNumber: "P-EXP", expiryDate: new Date(Date.now() - 5 * 86400e3), quantityReceived: 20, quantityOnHand: 20 } });
  await db.product.update({ where: { id: paraId }, data: { quantityOnHand: { increment: 20 } } });
  await assert.rejects(ph.directSale(pharma.actor, [{ productId: paraId, quantity: 6 }]), /20 unités périmées/);
  await ph.directSale(pharma.actor, [{ productId: paraId, quantity: 5 }]);
  await ph.adjustStock(pharma.actor, paraId, "-20", "Destruction du lot périmé", expired.id);
  assert.equal((await db.productLot.findUniqueOrThrow({ where: { id: expired.id } })).quantityOnHand, 0);
  await assert.rejects(db.stockMovementLot.deleteMany({}));
});

test("ordonnance → pharmacie : en attente, délivrée en partie puis totalement, encaissée à la petite caisse pharmacie", async () => {
  const p = await newPatient("Ordonnance");
  const v = await reception.registerArrival(recep.actor, p.id, { doctorId: doc.emp.id, priority: true });
  const c = await cons.startConsultation(doc.actor, v.id, genId);
  const rx = await cons.addPrescription(doc.actor, c.id, [{ medication: "Amoxicilline 500 mg", dosage: "1 gélule", frequency: "3 fois par jour", duration: "5 jours", quantity: "6" }, { medication: "Paracétamol", quantity: "" }]);
  assert.equal(rx.status, "PENDING");
  assert.equal((await ph.prescriptionQueue(pharma.actor)).some((r) => r.id === rx.id), false, "pas encore signée : invisible à la pharmacie");
  await cons.saveConsultation(doc.actor, c.id, { diagnosis: "Angine" });
  await cons.signConsultation(doc.actor, c.id, { closeVisit: true });
  assert.ok(await db.notification.findFirst({ where: { recipientUserId: pharma.user.id, type: "PRESCRIPTION", entityId: rx.id } }), "nouvelle ordonnance notifiée");
  const q = (await ph.prescriptionQueue(pharma.actor)).find((r) => r.id === rx.id)!;
  assert.ok(q && !("diagnosis" in q), "la pharmacie ne reçoit pas le diagnostic");
  const [amox, para] = [q.items.find((i) => i.medication.startsWith("Amox"))!, q.items.find((i) => i.medication === "Paracétamol")!];
  await assert.rejects(ph.dispensePrescription(nurse.actor, rx.id, { lines: [{ itemId: amox.id, productId: amoxId, quantity: "2" }] }), ForbiddenError);
  await assert.rejects(ph.dispensePrescription(pharma.actor, rx.id, { lines: [{ itemId: amox.id, productId: amoxId, quantity: "7" }] }), /6 unité\(s\) restent/);
  await cash.openSession(pharma.actor, { register: "PHARMACY", currency: "USD", openingFloat: "0" });
  const r1 = await ph.dispensePrescription(pharma.actor, rx.id, { lines: [{ itemId: amox.id, productId: amoxId, quantity: "4" }], pay: true });
  assert.equal(r1.complete, false);
  assert.equal((await db.prescription.findUniqueOrThrow({ where: { id: rx.id } })).status, "PARTIAL");
  assert.equal((await db.invoice.findUniqueOrThrow({ where: { id: r1.invoice!.id } })).status, "PAID");
  assert.equal((await db.cashSession.findUniqueOrThrow({ where: { id: r1.payment!.cashSessionId! } })).register, "PHARMACY");
  const r2 = await ph.dispensePrescription(pharma.actor, rx.id, { lines: [{ itemId: amox.id, productId: amoxId, quantity: "2" }] });
  assert.equal(r2.complete, false, "paracétamol pas encore délivré");
  await assert.rejects(ph.dispensePrescription(pharma.actor, rx.id, { lines: [{ itemId: para.id, productId: paraId, quantity: "1" }] }), /insuffisant/);
  await ph.stockEntry(pharma.actor, paraId, "30", undefined, { lotNumber: "P-NEW", expiryDate: iso(200) });
  const r3 = await ph.dispensePrescription(pharma.actor, rx.id, { lines: [{ itemId: para.id, productId: paraId, quantity: "10" }] });
  assert.equal(r3.complete, true);
  const done = await db.prescription.findUniqueOrThrow({ where: { id: rx.id } });
  assert.equal(done.status, "DISPENSED"); assert.ok(done.dispensedAt);
  await assert.rejects(ph.dispensePrescription(pharma.actor, rx.id, { lines: [{ itemId: para.id, productId: paraId, quantity: "1" }] }), /déjà délivrée/);
  await assert.rejects(ph.cancelPrescription(pharma.actor, rx.id, "x"), /ne peut plus être annulée/);
  assert.ok(await db.patientTimelineEntry.findFirst({ where: { patientId: p.id, type: "DISPENSATION", summary: { startsWith: "Ordonnance délivrée" } } }));
});

test("allergies : alerte à la prescription et à la délivrance, contournable seulement sur confirmation", async () => {
  const p = await newPatient("Allergique");
  await patients.addAllergy(doc.actor, p.id, { substance: "Amoxicilline", severity: "SEVERE" });
  const v = await reception.registerArrival(recep.actor, p.id, { doctorId: doc.emp.id, priority: true });
  const c = await cons.startConsultation(doc.actor, v.id, genId);
  await assert.rejects(cons.addPrescription(doc.actor, c.id, [{ medication: "amoxicilline 1 g" }]), /Allergie signalée : amoxicilline 1 g ↔ Amoxicilline \(sévère\)/);
  const rx = await cons.addPrescription(doc.actor, c.id, [{ medication: "amoxicilline 1 g", quantity: "1" }], undefined, { allergyOverride: true });
  await cons.saveConsultation(doc.actor, c.id, { diagnosis: "Infection dentaire" });
  await cons.signConsultation(doc.actor, c.id, { closeVisit: true });
  const item = (await db.prescriptionItem.findFirstOrThrow({ where: { prescriptionId: rx.id } }));
  await assert.rejects(ph.dispensePrescription(pharma.actor, rx.id, { lines: [{ itemId: item.id, productId: amoxId, quantity: "1" }] }), /Allergie signalée/);
  await assert.rejects(ph.directSale(pharma.actor, [{ productId: amoxId, quantity: 1 }], undefined, p.id), /Allergie signalée/);
  await ph.cancelPrescription(doc.actor, rx.id, "Remplacée par une autre molécule");
  assert.equal((await db.prescription.findUniqueOrThrow({ where: { id: rx.id } })).status, "CANCELLED");
  assert.equal((await ph.prescriptionQueue(pharma.actor)).some((r) => r.id === rx.id), false);
});
