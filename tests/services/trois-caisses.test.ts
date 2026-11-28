// Étape 4 (§8) : petites caisses réception et pharmacie, grande caisse, versements confirmés, salaires.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../src/server/db";
import { ForbiddenError } from "../../src/server/auth/actor";
import * as cash from "../../src/server/services/cash";
import * as billing from "../../src/server/services/billing";
import * as fin from "../../src/server/services/finance";
import { actorWithRole, freshSeed } from "../helpers";

type A = Awaited<ReturnType<typeof actorWithRole>>;
let recep: A, pharma: A, main: A, compta: A, dg: A, nurse: A, admin: A;
let patientId = "";
const charge = (amount: string) => db.charge.create({ data: { patientId, source: "SERVICE", description: "Soins", quantity: 1, unitPrice: amount, currency: "USD", total: amount, createdById: admin.user.id } });

before(async () => {
  await freshSeed();
  [recep, pharma, main, compta, dg, nurse, admin] = await Promise.all(["RECEPTIONNISTE", "RESP_PHARMACIE", "CAISSIER", "FINANCE", "DIRECTEUR_GENERAL", "INFIRMIER", "SUPER_ADMIN"]
    .map((r) => actorWithRole(r, { superAdmin: r === "SUPER_ADMIN" })));
  patientId = (await db.patient.create({ data: { patientNumber: `P3C-${Date.now()}`, lastName: "Bahati", firstName: "Joel", searchName: "bahati joel" } })).id;
});
after(() => db.$disconnect());

test("chaque caisse est tenue par son rôle ; une session par caisse et par devise", async () => {
  assert.deepEqual(cash.registersOf(recep.actor), ["RECEPTION"]);
  assert.deepEqual(cash.registersOf(pharma.actor), ["PHARMACY"]);
  assert.deepEqual(cash.registersOf(main.actor), ["MAIN"]);
  assert.deepEqual(cash.registersOf(nurse.actor), []);
  await assert.rejects(cash.openSession(recep.actor, { register: "MAIN", currency: "USD", openingFloat: "0" }), ForbiddenError);
  await assert.rejects(cash.openSession(recep.actor, { register: "PHARMACY", currency: "USD", openingFloat: "0" }), ForbiddenError);
  await cash.openSession(recep.actor, { currency: "USD", openingFloat: "10" }); // caisse par défaut : réception
  await cash.openSession(pharma.actor, { currency: "USD", openingFloat: "5" });
  await cash.openSession(main.actor, { currency: "USD", openingFloat: "0" });
  assert.equal((await cash.currentSession(recep.actor, "USD"))!.register, "RECEPTION");
  assert.equal((await cash.currentSession(pharma.actor, "USD"))!.register, "PHARMACY");
  assert.equal((await cash.currentSession(main.actor, "USD"))!.register, "MAIN");
  await assert.rejects(cash.openSession(recep.actor, { currency: "USD", openingFloat: "0" }), /déjà ouverte/);
});

test("l'encaissement va dans la caisse de la personne ; sinon dans la caisse naturelle de la facture", async () => {
  await charge("30");
  const inv = await billing.createPatientInvoice(recep.actor, patientId, "USD").catch(() => billing.createPatientInvoice(admin.actor, patientId, "USD"));
  const p1 = await billing.recordPayment(recep.actor, inv.id, { amount: "20", currency: "USD" });
  const s1 = await db.cashSession.findUniqueOrThrow({ where: { id: p1.cashSessionId! } });
  assert.equal(s1.register, "RECEPTION");
  const p2 = await billing.recordPayment(admin.actor, inv.id, { amount: "10", currency: "USD" }); // sans session à son nom
  assert.equal((await db.cashSession.findUniqueOrThrow({ where: { id: p2.cashSessionId! } })).register, "RECEPTION");
  assert.equal((await db.cashOperation.findUniqueOrThrow({ where: { paymentId: p2.id } })).register, "RECEPTION");
  assert.equal((await cash.currentSession(recep.actor, "USD"))!.expected.toString(), "40");
});

test("petites caisses : aucune dépense ; versement à la clôture, confirmé par la grande caisse ; écart signalé au directeur", async () => {
  await assert.rejects(cash.createOperation(recep.actor, { type: "OUT", currency: "USD", amount: "5", category: "transport", method: "cash" }), /Aucune sortie/);
  await assert.rejects(cash.closeSession(recep.actor, { currency: "USD", counts: {}, transfer: "100" }), /dépasse le solde/);
  await assert.rejects(cash.closeSession(main.actor, { currency: "USD", counts: {}, transfer: "1" }), /ne fait pas de versement/);
  const closed = await cash.closeSession(recep.actor, { currency: "USD", counts: { "10": "1" }, transfer: "30" }); // 40 − 30 versés = 10 comptés
  assert.equal(closed.difference!.toString(), "0");
  const t = await db.cashTransfer.findFirstOrThrow({ where: { fromSessionId: closed.id } });
  assert.equal(t.status, "PENDING"); assert.equal(t.amount.toString(), "30"); assert.match(t.number, /^VER-\d{4}-\d{5}$/);
  const out = await db.cashOperation.findUniqueOrThrow({ where: { id: t.outOperationId } });
  assert.equal(out.type, "OUT"); assert.equal(out.category, "versement"); assert.equal(out.register, "RECEPTION");
  assert.ok(await db.notification.findFirst({ where: { recipientUserId: main.user.id, entityId: t.id } }), "la grande caisse est prévenue");
  await assert.rejects(cash.confirmTransfer(recep.actor, t.id, { received: "30" }), ForbiddenError);
  // la comptable a reçu 29 au lieu de 30
  const done = await cash.confirmTransfer(main.actor, t.id, { received: "29", note: "Un billet manquant" });
  assert.equal(done.status, "CONFIRMED"); assert.equal(done.difference!.toString(), "-1");
  await assert.rejects(cash.confirmTransfer(main.actor, t.id, { received: "30" }), /déjà confirmé/);
  assert.equal((await cash.currentSession(main.actor, "USD"))!.expected.toString(), "29");
  assert.ok(await db.notification.findFirst({ where: { recipientUserId: dg.user.id, type: "transfer_variance" } }));
  assert.equal(await db.ledgerEntry.count({ where: { sourceId: { in: [out.id, done.inOperationId!] } } }), 0, "un versement n'est ni recette ni dépense");
  await assert.rejects(db.cashTransfer.update({ where: { id: t.id }, data: { amount: "1" } }));
  await assert.rejects(db.cashTransfer.delete({ where: { id: t.id } }));
});

test("versement en cours de journée depuis la pharmacie ; la grande caisse doit être ouverte pour recevoir", async () => {
  const t = await cash.sendTransfer(pharma.actor, { register: "PHARMACY", currency: "USD", amount: "5" });
  await cash.closeSession(main.actor, { currency: "USD", counts: { "20": "1", "5": "1", "1": "4" } });
  await assert.rejects(cash.confirmTransfer(main.actor, t.id, { received: "5" }), /Ouvrez la grande caisse/);
  await cash.openSession(main.actor, { currency: "USD", openingFloat: "29" });
  await cash.confirmTransfer(compta.actor, t.id, { received: "5" });
  assert.equal((await cash.currentSession(main.actor, "USD"))!.expected.toString(), "34");
  assert.equal((await cash.listTransfers(dg.actor, { status: "PENDING" })).length, 0);
});

test("salaires : dépense de la grande caisse calculée sur les bulletins, approuvée par le directeur", async () => {
  const period = "2026-10";
  for (const [i, net] of [["1", "120"], ["2", "80"]] as const) {
    const emp = await db.employee.create({ data: { matricule: `SAL-${i}-${Date.now()}`, firstName: "Agent", lastName: `N${i}`, position: "Infirmier" } });
    await db.payslip.create({ data: { employeeId: emp.id, period, version: 1, currency: "USD", baseSalary: net, bonuses: 0, deductions: 0, advances: 0, alreadyPaid: 0, netPayable: net, balance: net, generatedById: admin.user.id } });
    if (i === "1") await db.payslip.create({ data: { employeeId: emp.id, period, version: 2, currency: "USD", baseSalary: "130", bonuses: 0, deductions: 0, advances: 0, alreadyPaid: 0, netPayable: "130", balance: "130", generatedById: admin.user.id } });
  }
  await assert.rejects(fin.createSalaryExpense(recep.actor, period, "USD"), ForbiddenError);
  await assert.rejects(fin.createSalaryExpense(main.actor, period, "CDF"), /Aucun bulletin/);
  const e = await fin.createSalaryExpense(main.actor, period, "USD");
  assert.equal(e.amount.toString(), "210", "dernière version de chaque bulletin");
  assert.equal(e.status, "SUBMITTED");
  await assert.rejects(fin.createSalaryExpense(compta.actor, period, "USD"), /existe déjà/);
  await fin.decideExpense(dg.actor, e.id, true);
  await assert.rejects(fin.payExpense(main.actor, e.id), /Solde insuffisant/);
});

test("un apport de fonds n'est pas compté dans les recettes", async () => {
  const before = (await fin.financialSummary(dg.actor, new Date(Date.now() - 86400e3), new Date(Date.now() + 60e3)))[0].revenue;
  await cash.createOperation(main.actor, { type: "IN", currency: "USD", amount: "500", category: "apport", method: "cash", description: "Apport du propriétaire" });
  const after = (await fin.financialSummary(dg.actor, new Date(Date.now() - 86400e3), new Date(Date.now() + 60e3)))[0].revenue;
  assert.equal(after.toString(), before.toString());
});
