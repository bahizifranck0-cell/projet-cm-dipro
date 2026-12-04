import { z } from "zod";
import { Prisma, type Currency } from "@prisma/client";
import { db } from "../db";
import { canUseRegister, payFromMain } from "./cash";
import { importDocument } from "./documents";
import { assertCan, ForbiddenError, ValidationError, type Actor } from "../auth/actor";
import { audit } from "./audit";
import { notifyPermission } from "./notifications";
import { nextNumber } from "./sequences";
import { opt, parse, req } from "./validation";

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const money = z.string().trim().regex(/^\d+([.,]\d{1,2})?$/, "Montant invalide (ex. 12.50).").transform((v) => D(v.replace(",", ".")));

export async function listCategories() { return db.expenseCategory.findMany({ orderBy: { name: "asc" } }); }
export async function createCategory(actor: Actor, name: string) {
  assertCan(actor, "finance", "update");
  const n = name?.trim();
  if (!n) throw new ValidationError("Le nom est obligatoire.", "name");
  if (await db.expenseCategory.findFirst({ where: { name: { equals: n, mode: "insensitive" } } })) throw new ValidationError("Cette catégorie existe déjà.", "name");
  const c = await db.expenseCategory.create({ data: { name: n } });
  await audit(actor, { action: "CREATE", module: "finance", entityType: "ExpenseCategory", entityId: c.id, details: { name: n } });
  return c;
}

// ── Plafonds de validation (configurables : aucune règle n'est imposée) ──
export async function listApprovalRules() { return db.approvalRule.findMany({ where: { module: "expenses", active: true }, include: { role: true } }); }
export async function setApprovalRule(actor: Actor, roleId: string, currency: Currency, maxAmount: string | null) {
  if (!actor.isSuperAdmin) assertCan(actor, "settings", "update");
  const max = maxAmount?.trim() ? parse(money, maxAmount) : null;
  await db.approvalRule.updateMany({ where: { module: "expenses", roleId, currency, active: true }, data: { active: false } });
  const r = await db.approvalRule.create({ data: { module: "expenses", roleId, currency, maxAmount: max } });
  await audit(actor, { action: "UPDATE", module: "settings", entityType: "ApprovalRule", entityId: r.id, details: { roleId, currency, maxAmount: max?.toString() ?? "sans plafond" } });
}

/** Une dépense est validable si le rôle du validateur a un plafond suffisant (quand des plafonds sont définis). */
async function canApproveAmount(actor: Actor, amount: Prisma.Decimal, currency: Currency) {
  if (actor.isSuperAdmin) return true;
  const rules = await db.approvalRule.findMany({ where: { module: "expenses", currency, active: true } });
  if (!rules.length) return true; // plafonds non encore définis par l'hôpital
  const mine = rules.find((r) => r.roleId === actor.roleId);
  return !!mine && (mine.maxAmount === null || mine.maxAmount.gte(amount));
}

// ── Dépenses (§8) : saisies par la grande caisse, approuvées par le Directeur général, payées par la grande caisse ──
const expenseInput = z.object({
  departmentId: opt(40), categoryId: req("La catégorie", 40), description: req("Le motif", 500),
  beneficiary: req("Le bénéficiaire", 200), receiptRef: opt(80),
  amount: money.refine((v) => v.gt(0), "Le montant doit être positif."), currency: z.enum(["USD", "CDF"]),
});

async function expenseNumber() {
  const y = new Date().getUTCFullYear();
  return `DEP-${y}-${String(await nextNumber(`DEP-${y}`)).padStart(5, "0")}`;
}
const notifyDg = (e: { id: string; number: string; description: string }, actorId: string) =>
  notifyPermission("expenses", "validate", { module: "finance", type: "EXPENSE", title: `Dépense à approuver (${e.number})`, body: e.description, entityType: "Expense", entityId: e.id, link: "/finance/depenses", dedupeKey: `exp:${e.id}` }, db, actorId);

/** Seule la grande caisse crée une dépense : les petites caisses n'en créent aucune. */
function assertMainCash(actor: Actor) {
  assertCan(actor, "expenses", "create");
  if (!actor.isSuperAdmin && !canUseRegister(actor, "MAIN")) throw new ForbiddenError("Seule la grande caisse enregistre et paie les dépenses.");
}

export async function createExpense(actor: Actor, raw: unknown, receipt?: { data: Buffer; fileName: string }) {
  assertMainCash(actor);
  const d = parse(expenseInput, raw);
  const e = await db.expense.create({ data: { ...d, departmentId: d.departmentId || null, receiptRef: d.receiptRef || null, number: await expenseNumber(), requestedById: actor.userId, status: "SUBMITTED" } });
  if (receipt?.data.length) {
    try {
      const doc = await importDocument(actor, { data: receipt.data, fileName: receipt.fileName, title: `Justificatif ${e.number}`, folder: "finances.depenses", entityType: "Expense", entityId: e.id, allowDuplicate: true }, { trusted: true });
      await db.expense.update({ where: { id: e.id }, data: { receiptDocumentId: doc.id } });
    } catch (err) { await db.expense.delete({ where: { id: e.id } }); throw err; }
  }
  await audit(actor, { action: "CREATE", module: "finance", entityType: "Expense", entityId: e.id, details: { amount: d.amount.toString(), currency: d.currency, beneficiary: d.beneficiary } });
  await notifyDg(e, actor.userId);
  return e;
}

/**
 * Salaires du mois (§8) : une dépense de la grande caisse par devise, du montant net des derniers bulletins
 * de la période. Une seule par mois et par devise ; elle suit le circuit normal (approbation du directeur).
 */
export async function createSalaryExpense(actor: Actor, period: string, currency: Currency) {
  assertMainCash(actor);
  periodBounds(period);
  const slips = await db.payslip.findMany({ where: { period, currency }, orderBy: { version: "desc" }, include: { employee: true } });
  const latest = [...new Map(slips.reverse().map((p) => [p.employeeId, p])).values()].filter((p) => p.netPayable.gt(0)); // dernière version de chaque bulletin
  if (!latest.length) throw new ValidationError(`Aucun bulletin de paie en ${currency} pour ${period} : générez d'abord les bulletins (Personnel).`);
  const amount = latest.reduce((a, p) => a.add(p.netPayable), D(0));
  const sourceRef = `SALAIRES:${period}:${currency}`;
  if (await db.expense.findUnique({ where: { sourceRef } })) throw new ValidationError(`La dépense des salaires ${period} (${currency}) existe déjà.`);
  let cat = await db.expenseCategory.findFirst({ where: { name: { equals: "Salaires", mode: "insensitive" } } });
  cat ??= await db.expenseCategory.create({ data: { name: "Salaires" } });
  const e = await db.expense.create({ data: {
    number: await expenseNumber(), categoryId: cat.id, sourceRef, amount, currency, requestedById: actor.userId, status: "SUBMITTED",
    description: `Salaires ${period} — ${latest.length} bulletin${latest.length > 1 ? "s" : ""}`, beneficiary: "Personnel (bulletins de paie)", receiptRef: `Bulletins ${period}`,
  } });
  await audit(actor, { action: "CREATE", module: "finance", entityType: "Expense", entityId: e.id, details: { salaries: period, amount: amount.toString(), currency } });
  await notifyDg(e, actor.userId);
  return e;
}

export async function decideExpense(actor: Actor, id: string, approve: boolean, note?: string) {
  assertCan(actor, "expenses", "validate");
  const e = await db.expense.findUniqueOrThrow({ where: { id } });
  if (e.status !== "SUBMITTED") throw new ValidationError("Cette dépense a déjà été traitée.");
  if (!approve && !note?.trim()) throw new ValidationError("Indiquez le motif du refus.", "note");
  if (e.requestedById === actor.userId && !actor.isSuperAdmin) throw new ForbiddenError("Une dépense ne peut pas être validée par la personne qui l'a saisie.");
  if (approve && !(await canApproveAmount(actor, e.amount, e.currency))) throw new ForbiddenError("Ce montant dépasse votre plafond de validation.");
  await db.expense.update({ where: { id }, data: { status: approve ? "APPROVED" : "REJECTED", decidedById: actor.userId, decidedAt: new Date(), decisionNote: note?.trim() || null } });
  await audit(actor, { action: approve ? "APPROVE" : "REJECT", module: "finance", entityType: "Expense", entityId: id, details: { note: note ?? null } });
}

/** Paiement d'une dépense approuvée : sortie de la grande caisse (le solde ne baisse qu'ici, §8) + journal financier. */
export async function payExpense(actor: Actor, id: string) {
  assertMainCash(actor);
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Expense" WHERE id = ${id} FOR UPDATE`;
    const e = await tx.expense.findUniqueOrThrow({ where: { id } });
    if (e.status !== "APPROVED") throw new ValidationError("Seule une dépense approuvée par le Directeur général peut être payée.");
    const op = await payFromMain(tx, actor, { amount: e.amount, currency: e.currency, description: `Dépense ${e.number} — ${e.beneficiary ? `${e.beneficiary} : ` : ""}${e.description}` });
    await tx.expense.update({ where: { id }, data: { status: "PAID", paidAt: new Date(), paidById: actor.userId, cashOperationId: op.id } });
    await tx.ledgerEntry.create({ data: { type: "EXPENSE", amount: e.amount.neg(), currency: e.currency, departmentId: e.departmentId, sourceType: "EXPENSE", sourceId: e.id, description: `Dépense ${e.number} — ${e.description}`, createdById: actor.userId } });
    await audit(actor, { action: "PAY", module: "finance", entityType: "Expense", entityId: id }, tx);
  });
}

export async function listExpenses(actor: Actor, status?: string | string[], take = 200) {
  if (!actor.isSuperAdmin && !actor.permissions.has("expenses.view") && !actor.permissions.has("finance.view")) throw new ForbiddenError();
  const where = Array.isArray(status) ? { status: { in: status as never[] } } : status ? { status: status as never } : {};
  const list = await db.expense.findMany({ where, orderBy: { requestedAt: "desc" }, take, include: { department: true, category: true } });
  const ids = [...new Set(list.flatMap((e) => [e.requestedById, e.decidedById ?? "", e.paidById ?? ""]).filter(Boolean))];
  const users = await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true, employee: { select: { firstName: true, lastName: true } } } });
  const name = Object.fromEntries(users.map((u) => [u.id, u.employee ? `${u.employee.firstName} ${u.employee.lastName}` : u.username]));
  return list.map((e) => ({ ...e, requestedByName: name[e.requestedById] ?? "—", decidedByName: e.decidedById ? name[e.decidedById] ?? "—" : null, paidByName: e.paidById ? name[e.paidById] ?? "—" : null }));
}

// ── Journal de caisse et réconciliation mensuelle ──
export function periodBounds(period: string) {
  if (!/^\d{4}-\d{2}$/.test(period)) throw new ValidationError("Période invalide (AAAA-MM).", "period");
  const [y, m] = period.split("-").map(Number);
  return { from: new Date(Date.UTC(y, m - 1, 1) - 2 * 3600e3), to: new Date(Date.UTC(y, m, 1) - 2 * 3600e3) };
}

export async function cashJournal(actor: Actor, from: Date, to: Date, cashierId?: string) {
  if (!actor.isSuperAdmin && !actor.permissions.has("cash.view") && !actor.permissions.has("finance.view")) throw new ForbiddenError();
  const payments = await db.payment.findMany({ where: { receivedAt: { gte: from, lt: to }, cashierId }, orderBy: { receivedAt: "asc" }, include: { invoice: { include: { patient: true, sale: true } }, method: true } });
  const totals: Record<string, Prisma.Decimal> = {};
  for (const p of payments) totals[p.currency] = (totals[p.currency] ?? D(0)).add(p.amount);
  const cashiers = await db.user.findMany({ where: { id: { in: [...new Set(payments.map((p) => p.cashierId))] } }, select: { id: true, username: true } });
  return { payments, totals, cashierName: Object.fromEntries(cashiers.map((c) => [c.id, c.username])) };
}

export async function expectedCash(period: string, currency: Currency) {
  const { from, to } = periodBounds(period);
  const s = await db.payment.aggregate({ where: { receivedAt: { gte: from, lt: to }, currency, methodCode: "CASH" }, _sum: { amount: true } });
  const e = await db.ledgerEntry.aggregate({ where: { at: { gte: from, lt: to }, currency, type: "EXPENSE" }, _sum: { amount: true } });
  return (s._sum.amount ?? D(0)).add(e._sum.amount ?? D(0)); // encaissements − dépenses payées
}

export async function createReconciliation(actor: Actor, raw: { period: string; currency: Currency; counted: string; notes?: string }) {
  assertCan(actor, "finance", "create");
  const counted = parse(money, raw.counted);
  const expected = await expectedCash(raw.period, raw.currency);
  if (await db.cashReconciliation.findUnique({ where: { period_currency: { period: raw.period, currency: raw.currency } } })) throw new ValidationError("Une réconciliation existe déjà pour cette période et cette devise.");
  const r = await db.cashReconciliation.create({ data: { period: raw.period, currency: raw.currency, expectedAmount: expected, countedAmount: counted, difference: counted.sub(expected), notes: raw.notes?.trim() || null, preparedById: actor.userId } });
  await audit(actor, { action: "CREATE", module: "finance", entityType: "CashReconciliation", entityId: r.id, details: { period: raw.period, expected: expected.toString(), counted: counted.toString() } });
  return r;
}
export async function approveReconciliation(actor: Actor, id: string) {
  assertCan(actor, "finance", "validate");
  const r = await db.cashReconciliation.findUniqueOrThrow({ where: { id } });
  if (r.status !== "PENDING") throw new ValidationError("Déjà traitée.");
  if (r.preparedById === actor.userId && !actor.isSuperAdmin) throw new ForbiddenError("La réconciliation doit être validée par une autre personne.");
  await db.cashReconciliation.update({ where: { id }, data: { status: "APPROVED", approvedById: actor.userId, approvedAt: new Date() } });
  await audit(actor, { action: "APPROVE", module: "finance", entityType: "CashReconciliation", entityId: id });
}

/** Situation financière d'une période (recettes, dépenses, dettes ouvertes), par devise. */
export async function financialSummary(actor: Actor, from: Date, to: Date) {
  assertCan(actor, "finance", "view");
  const [ledger, invoiced, debts] = await Promise.all([
    db.ledgerEntry.groupBy({ by: ["type", "currency"], where: { at: { gte: from, lt: to } }, _sum: { amount: true } }),
    db.invoice.groupBy({ by: ["currency"], where: { issuedAt: { gte: from, lt: to }, status: { not: "CANCELLED" } }, _sum: { total: true } }),
    db.debt.findMany({ where: { status: { not: "SETTLED" } }, include: { invoice: true } }),
  ]);
  const by = (t: string, c: string) => ledger.find((l) => l.type === t && l.currency === c)?._sum.amount ?? D(0);
  return (["USD", "CDF"] as const).map((c) => ({
    currency: c,
    revenue: by("REVENUE", c).add(by("REVERSAL", c)),
    expenses: by("EXPENSE", c).neg(),
    invoiced: invoiced.find((i) => i.currency === c)?._sum.total ?? D(0),
    openDebts: debts.filter((d) => d.currency === c).reduce((s, d) => s.add(d.invoice.total.sub(d.invoice.amountPaid)), D(0)),
  }));
}

export async function listLedger(actor: Actor, from: Date, to: Date) {
  assertCan(actor, "finance", "view");
  return db.ledgerEntry.findMany({ where: { at: { gte: from, lt: to } }, orderBy: { id: "desc" }, take: 500, include: { department: true } });
}
