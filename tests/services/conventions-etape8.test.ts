// Étape 8 (§8) : entreprise sous convention, bon de prise en charge à la réception, le patient ne paie rien,
// relevé mensuel facturé à l'entreprise (PDF), paiement de l'entreprise à la grande caisse, solde dû par entreprise.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../src/server/db";
import { ForbiddenError } from "../../src/server/auth/actor";
import * as patients from "../../src/server/services/patients";
import * as reception from "../../src/server/services/reception";
import * as spec from "../../src/server/services/specialties";
import * as cons from "../../src/server/services/consultations";
import * as billing from "../../src/server/services/billing";
import * as ph from "../../src/server/services/pharmacy";
import * as hosp from "../../src/server/services/hospitalization";
import * as cash from "../../src/server/services/cash";
import * as co from "../../src/server/services/companies";
import { financialClearance } from "../../src/server/services/clearance";
import { actorWithRole, freshSeed } from "../helpers";

type A = Awaited<ReturnType<typeof actorWithRole>>;
let secr: A, recep: A, doc: A, pharma: A, hp: A, fin: A, main: A, nurse: A, admin: A, dg: A;
let genId = "", companyId = "", amoxId = "";
const period = () => new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 7);

before(async () => {
  await freshSeed();
  await db.setting.update({ where: { key: "consultations.prepaymentRequired" }, data: { value: true } });
  [secr, recep, doc, pharma, hp, fin, main, nurse, admin, dg] = await Promise.all(["SECRETAIRE", "RECEPTIONNISTE", "MEDECIN", "RESP_PHARMACIE", "RESP_URGENCES_HOSPITALISATION", "FINANCE", "CAISSIER", "INFIRMIER", "SUPER_ADMIN", "DIRECTEUR_GENERAL"].map((r) => actorWithRole(r, { superAdmin: r === "SUPER_ADMIN" })));
  genId = (await spec.createSpecialty(admin.actor, { name: "Médecine générale" })).id;
  await spec.assignDoctor(admin.actor, genId, doc.emp.id);
  await billing.saveTariff(admin.actor, { code: "CONS-GEN", name: "Consultation générale", category: "CONSULTATION", price: "10", currency: "USD", specialtyId: genId });
  await billing.saveTariff(admin.actor, { code: "HOSP-NUIT", name: "Nuit", category: "HOSPITALIZATION", price: "15", currency: "USD" });
  amoxId = (await ph.createProduct(pharma.actor, { name: "Amoxicilline 500 mg", price: "0.50", currency: "USD", minStockLevel: "0" })).id;
  await ph.stockEntry(pharma.actor, amoxId, "50", undefined, { lotNumber: "A1", expiryDate: new Date(Date.now() + 300 * 86400e3).toISOString().slice(0, 10) });
});
after(() => db.$disconnect());

test("entreprise : créée par la gestion des tarifs ; code unique", async () => {
  await assert.rejects(co.saveCompany(recep.actor, { code: "X", name: "X" }), ForbiddenError);
  companyId = (await co.saveCompany(admin.actor, { code: "kivu", name: "Brasserie du Kivu (fictive)", contactName: "M. Bahati", currency: "USD" })).id;
  await assert.rejects(co.saveCompany(admin.actor, { code: "KIVU", name: "Autre" }), /existe déjà/);
});

test("bon à la réception : le patient ne paie ni la consultation, ni les médicaments, ni les nuits ; la sortie n'est pas bloquée", async () => {
  const p = (await patients.createPatient(secr.actor, { lastName: "Couvert", firstName: "Agent", phone: "0991234000" }, { confirmedNotDuplicate: true })).patient!;
  const v = await reception.registerArrival(recep.actor, p.id, { doctorId: doc.emp.id, reason: "Toux" });
  await assert.rejects(co.registerVoucher(nurse.actor, v.id, { companyId, voucherNumber: "B-1" }), ForbiddenError);
  await assert.rejects(co.registerVoucher(recep.actor, v.id, { companyId, voucherNumber: "B-1", validUntil: "2020-01-01" }), /plus valable/);
  await co.registerVoucher(recep.actor, v.id, { companyId, voucherNumber: "b-1001", holderName: "Agent Couvert" });
  await assert.rejects(co.registerVoucher(recep.actor, v.id, { companyId, voucherNumber: "B-1002" }), /déjà enregistré/);
  assert.ok(await db.patientTimelineEntry.findFirst({ where: { patientId: p.id, type: "COVERAGE", summary: { contains: "bon B-1001" } } }));
  // consultation ouverte sans paiement (bon), puis ordonnance délivrée sans paiement
  const c = await cons.startConsultation(doc.actor, v.id, genId);
  const rx = await cons.addPrescription(doc.actor, c.id, [{ medication: "Amoxicilline 500 mg", quantity: "6" }]);
  await cons.saveConsultation(doc.actor, c.id, { diagnosis: "Bronchite" });
  await cons.signConsultation(doc.actor, c.id, { closeVisit: false });
  const item = await db.prescriptionItem.findFirstOrThrow({ where: { prescriptionId: rx.id } });
  const r = await ph.dispensePrescription(pharma.actor, rx.id, { lines: [{ itemId: item.id, productId: amoxId, quantity: "6" }], pay: true });
  assert.equal(r.invoice, null); assert.equal(r.payment, null); assert.match(r.coveredBy ?? "", /Brasserie/);
  // hospitalisation d'une nuit pendant le même passage
  const room = await hosp.createRoom(hp.actor, { code: "C1", name: "Commune", category: "commune" });
  const bed = await hosp.addBed(hp.actor, room.id, "1");
  const adm = await hosp.admit(hp.actor, { patientId: p.id, type: "HOSPITALIZATION", visitId: v.id, bedId: bed.id });
  const fc = await financialClearance(p.id);
  assert.equal(fc.ok, true, "prestations prises en charge : la sortie n'est pas bloquée");
  await hosp.discharge(hp.actor, adm.id, "Amélioré");
  const charges = await db.charge.findMany({ where: { patientId: p.id, status: "ACTIVE" } });
  assert.ok(charges.length >= 3 && charges.every((x) => x.companyId === companyId && x.invoiceId === null), "consultation, médicaments et nuit au compte de l'entreprise");
  await assert.rejects(billing.createPatientInvoice(main.actor, p.id, "USD"), /Aucune prestation à facturer pour ce patient/);
});

test("relevé mensuel : facture « entreprise » avec PDF, paiement à la grande caisse, solde par entreprise", async () => {
  const before = (await co.companyBalances(fin.actor)).find((x) => x.company.id === companyId)!;
  assert.equal(before.notYetBilled.USD.toString(), "28"); // 10 + 6 × 0,50 + 15
  const st = await co.companyStatement(fin.actor, companyId, period());
  assert.equal(st.charges.length, 3); assert.ok(st.charges.every((x) => x.voucherNumber === "B-1001"));
  await assert.rejects(co.issueCompanyInvoice(recep.actor, companyId, period()), ForbiddenError);
  const inv = await co.issueCompanyInvoice(fin.actor, companyId, period());
  assert.equal(inv.type, "COMPANY"); assert.equal(inv.total.toString(), "28"); assert.equal(inv.patientId, null);
  assert.ok(await db.document.findFirst({ where: { entityType: "Invoice", entityId: inv.id, type: "INVOICE" } }), "relevé PDF");
  await assert.rejects(co.issueCompanyInvoice(fin.actor, companyId, period()), /Aucune prestation/);
  const mid = (await co.companyBalances(dg.actor)).find((x) => x.company.id === companyId)!;
  assert.equal(mid.invoicesDue.USD.toString(), "28"); assert.equal(mid.notYetBilled.USD, undefined);
  // la réception ne peut pas encaisser un paiement d'entreprise ; la grande caisse oui
  await cash.openSession(recep.actor, { currency: "USD", openingFloat: "0" });
  await assert.rejects(billing.recordPayment(recep.actor, inv.id, { amount: "28", currency: "USD" }), /grande caisse/);
  await cash.openSession(main.actor, { register: "MAIN", currency: "USD", openingFloat: "0" });
  const pay = await billing.recordPayment(main.actor, inv.id, { amount: "28", currency: "USD", methodCode: "MOBILE", reference: "AIRTEL-77812" });
  assert.equal((await db.cashSession.findUniqueOrThrow({ where: { id: pay.cashSessionId! } })).register, "MAIN");
  assert.equal(pay.reference, "AIRTEL-77812");
  assert.equal((await db.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status, "PAID");
  assert.equal((await co.companyBalances(dg.actor)).find((x) => x.company.id === companyId)!.openInvoices, 0);
  await assert.rejects(billing.recordPayment(main.actor, inv.id, { amount: "1", currency: "USD" }), /déjà payée/);
});

test("mobile money : la référence de transaction est obligatoire ; le directeur saisit le taux de change", async () => {
  const p = (await patients.createPatient(secr.actor, { lastName: "Mobile", firstName: "Pay", phone: "0991234111" }, { confirmedNotDuplicate: true })).patient!;
  await db.charge.create({ data: { patientId: p.id, source: "SERVICE", description: "Soins", quantity: 1, unitPrice: "5", currency: "USD", total: "5", createdById: admin.user.id } });
  const inv = await billing.createPatientInvoice(main.actor, p.id, "USD");
  await assert.rejects(billing.recordPayment(main.actor, inv.id, { amount: "5", currency: "USD", methodCode: "MOBILE" }), /référence de la transaction mobile money/);
  await billing.setRate(dg.actor, "2850");
  await assert.rejects(billing.setRate(recep.actor, "1"), ForbiddenError);
  assert.equal((await billing.currentRate())!.toString(), "2850");
});
