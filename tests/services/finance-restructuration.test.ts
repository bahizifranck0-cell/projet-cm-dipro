// Restructuration Finance / Caisse / Crédits / Rapports : Finance approuve ; la grande caisse exécute ;
// Crédits & Dettes suit les engagements ; Rapports centralise (lecture seule).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../src/server/db";
import { ForbiddenError } from "../../src/server/auth/actor";
import * as cash from "../../src/server/services/cash";
import * as billing from "../../src/server/services/billing";
import * as fin from "../../src/server/services/finance";
import { actorWithRole, freshSeed } from "../helpers";

type A = Awaited<ReturnType<typeof actorWithRole>>;
let recep: A, main: A, dg: A, admin: A;
let catId = "", patientId = "";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

before(async () => {
  await freshSeed();
  [recep, main, dg, admin] = await Promise.all(["RECEPTIONNISTE", "CAISSIER", "DIRECTEUR_GENERAL", "SUPER_ADMIN"].map((r) => actorWithRole(r, { superAdmin: r === "SUPER_ADMIN" })));
  catId = (await fin.createCategory(admin.actor, `Fournitures ${Date.now()}`)).id;
  patientId = (await db.patient.create({ data: { patientNumber: `PFR-${Date.now()}`, lastName: "Kabila", firstName: "Ange", searchName: "kabila ange" } })).id;
  await cash.openSession(main.actor, { currency: "USD", openingFloat: "100" });
  await cash.openSession(recep.actor, { currency: "USD", openingFloat: "0" });
});
after(() => db.$disconnect());

const expense = (a: A, amount = "40", receipt?: { data: Buffer; fileName: string }) =>
  fin.createExpense(a.actor, { categoryId: catId, description: "Papier", beneficiary: "Librairie", amount, currency: "USD" }, receipt);

test("seule la grande caisse crée une dépense ; justificatif rangé dans les documents", async () => {
  await assert.rejects(expense(recep), ForbiddenError);
  await assert.rejects(expense(dg), ForbiddenError);
  const e = await expense(main, "40", { data: PDF, fileName: "facture.pdf" });
  assert.equal(e.status, "SUBMITTED");
  const saved = await db.expense.findUniqueOrThrow({ where: { id: e.id } });
  const doc = await db.document.findUniqueOrThrow({ where: { id: saved.receiptDocumentId! } });
  assert.equal(doc.folder, "finances.depenses"); assert.equal(doc.entityType, "Expense"); assert.equal(doc.entityId, e.id);
});

test("Finance approuve sans payer ; refus avec commentaire obligatoire ; seul le paiement baisse le solde", async () => {
  const [e1, e2] = [await expense(main, "30"), await expense(main, "5")];
  const before = (await cash.currentSession(main.actor, "USD"))!.expected.toString();
  await assert.rejects(fin.decideExpense(dg.actor, e2.id, false), /motif du refus/);
  await fin.decideExpense(dg.actor, e2.id, false, "Hors budget");
  await fin.decideExpense(dg.actor, e1.id, true, "OK");
  assert.equal((await cash.currentSession(main.actor, "USD"))!.expected.toString(), before, "approuvée mais non payée : solde inchangé");
  await assert.rejects(fin.payExpense(recep.actor, e1.id), ForbiddenError);
  await fin.payExpense(main.actor, e1.id);
  assert.equal((await cash.currentSession(main.actor, "USD"))!.expected.toString(), String(Number(before) - 30));
  const list = await fin.listExpenses(dg.actor, ["PAID", "REJECTED"]);
  assert.ok(list.find((x) => x.id === e1.id)?.paidByName);
  assert.equal(list.find((x) => x.id === e2.id)?.decisionNote, "Hors budget");
});

test("livre de session : solde avant / après ; clôture avec écart exige une observation puis verrouille", async () => {
  await cash.createOperation(recep.actor, { type: "IN", currency: "USD", amount: "12", category: "other", method: "cash", description: "Recette" });
  const s = (await cash.currentSession(recep.actor, "USD"))!;
  const { ops } = await cash.sessionLedger(recep.actor, s.id);
  assert.equal(ops[0].before.toString(), "0"); assert.equal(ops[0].after.toString(), "12");
  assert.equal((await cash.sessionLedger(recep.actor, s.id, { mine: true })).ops.length, 1);
  await assert.rejects(cash.closeSession(recep.actor, { currency: "USD", counts: { "10": "1" } }), /observation est obligatoire/);
  const closed = await cash.closeSession(recep.actor, { currency: "USD", counts: { "10": "1" }, notes: "Pièce manquante" });
  assert.equal(closed.difference!.toString(), "-2");
  await assert.rejects(cash.createOperation(recep.actor, { type: "IN", currency: "USD", amount: "1", category: "other", method: "cash" }), /session/i);
});

test("crédit approuvé avec échéance ; pas une recette ; rapport : versements internes hors recettes", async () => {
  const charge = await db.charge.create({ data: { patientId, source: "SERVICE", description: "Soins", quantity: 1, unitPrice: "50", currency: "USD", total: "50", createdById: admin.user.id } });
  assert.ok(charge);
  const inv = await billing.createPatientInvoice(admin.actor, patientId, "USD");
  const c = await billing.requestCredit(admin.actor, inv.id, "Indigent");
  const due = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  await billing.decideCredit(dg.actor, c.id, true, "Accordé", due);
  const debt = await db.debt.findUniqueOrThrow({ where: { creditRequestId: c.id } });
  assert.equal(debt.dueDate!.toISOString().slice(0, 10), due);
  const ov = await cash.cashOverview(dg.actor, { from: new Date(Date.now() - 86_400_000), to: new Date(Date.now() + 86_400_000) });
  const recepUsd = ov.totals.find((t) => t.register === "RECEPTION" && t.currency === "USD")!;
  assert.equal(recepUsd.recettes.toString(), "12", "le crédit n'est pas une recette");
  const mainUsd = ov.totals.find((t) => t.register === "MAIN" && t.currency === "USD")!;
  assert.equal(mainUsd.depenses.toString(), "30");
  assert.ok(ov.balances.some((b) => b.register === "MAIN"));
});
