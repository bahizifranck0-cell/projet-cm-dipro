// Module Caisse — transfert du module Caisse PREMIDIS (backend/routes/cash_routes.py) :
// sessions (ouverture avec fond, clôture avec billetage et écart), opérations d'entrée et de sortie,
// solde théorique, historique, rapport par catégorie. Écritures au journal financier et journal d'audit.
// Différences avec la source : une session par devise (USD et CDF), droits CMDI Pro (module « cash »),
// encaissements de factures inscrits automatiquement dans la session ouverte (équivalent PREMIDIS « vente → caisse »).
import { z } from "zod";
import { Prisma, type CashOpType, type CashRegister, type Currency } from "@prisma/client";
import { db, type Tx } from "../db";
import { assertCan, ForbiddenError, ValidationError, type Actor } from "../auth/actor";
import { audit } from "./audit";
import { notifyPermission } from "./notifications";
import { nextNumber } from "./sequences";
import { parse } from "./validation";
import { setCurrentUser } from "../context";

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const money = z.string().trim().regex(/^\d+([.,]\d{1,2})?$/, "Montant invalide (ex. 12.50).").transform((v) => D(v.replace(",", ".")));
const optMoney = z.string().trim().transform((v) => v || "0").pipe(money);

export const CURRENCIES = ["USD", "CDF"] as const satisfies readonly Currency[];

/** Coupures du billetage (PREMIDIS : 100, 50, 20, 10, 5, 1 $). Franc congolais : coupures en circulation. */
export const DENOMINATIONS: Record<Currency, number[]> = {
  USD: [100, 50, 20, 10, 5, 1],
  CDF: [20000, 10000, 5000, 1000, 500, 200, 100, 50],
};

/** Moyens de paiement des opérations (PREMIDIS : cash, transfer, mobile). */
export const METHODS: Record<string, string> = { cash: "Espèces", transfer: "Virement", mobile: "Mobile money" };

/**
 * Entrées saisies à la main (PREMIDIS : other, apport, remboursement). Aucune sortie à la main (§8) :
 * une sortie est une dépense approuvée par le Directeur général, un versement à la grande caisse ou une correction.
 */
export const CATEGORIES: Record<CashOpType, Record<string, string>> = {
  IN: { other: "Autre recette", apport: "Apport de fonds", remboursement: "Remboursement reçu" },
  OUT: {},
};
/** Catégories écrites par le système, et anciennes catégories de sortie (historique PREMIDIS). */
export const AUTO_CATEGORIES: Record<string, string> = {
  facture: "Encaissement de facture", dette: "Remboursement de dette", extourne: "Extourne d'encaissement",
  versement: "Versement à la grande caisse", versement_recu: "Versement reçu d'une petite caisse", depense: "Dépense approuvée", correction: "Correction (mouvement inverse)",
  expense: "Dépense", transport: "Transport", salaires: "Salaires", electricite: "Électricité", loyer: "Loyer", achats: "Achats", divers: "Divers",
};
export const categoryLabel = (c: string) => CATEGORIES.IN[c] ?? AUTO_CATEGORIES[c] ?? c;

// ── Les trois caisses (§8) ──
export const REGISTERS = ["RECEPTION", "PHARMACY", "MAIN"] as const satisfies readonly CashRegister[];
export const REGISTER_LABEL: Record<CashRegister, string> = { RECEPTION: "Petite caisse réception", PHARMACY: "Petite caisse pharmacie", MAIN: "Grande caisse" };
export const isSmall = (r: CashRegister) => r !== "MAIN";

/** Qui tient quelle caisse : réception (réceptionniste), pharmacie (pharmacien), grande caisse (caissière principale / comptable). */
export function canUseRegister(a: Actor, r: CashRegister) {
  if (a.isSuperAdmin) return true;
  const p = a.permissions;
  if (r === "MAIN") return p.has("cash.update");
  return p.has("cash.create") && p.has(r === "RECEPTION" ? "reception.create" : "pharmacy.create");
}
export function registersOf(a: Actor): CashRegister[] { return REGISTERS.filter((r) => canUseRegister(a, r)); }
/** Caisse proposée par défaut : celle que la personne tient (grande caisse d'abord). */
export function defaultRegister(a: Actor): CashRegister {
  return (["MAIN", "PHARMACY", "RECEPTION"] as const).find((r) => canUseRegister(a, r)) ?? "MAIN";
}
function assertRegister(a: Actor, r: CashRegister) {
  setCurrentUser(a.userId);
  if (!canUseRegister(a, r)) throw new ForbiddenError(`Vous ne tenez pas la ${REGISTER_LABEL[r].toLowerCase()}.`);
}
const registerSchema = z.enum(REGISTERS, { message: "Caisse inconnue." });
const registerOf = (a: Actor, raw?: string | null) => (raw ? parse(registerSchema, raw) : defaultRegister(a));

const canRead = (a: Actor) => a.isSuperAdmin || a.permissions.has("cash.view") || a.permissions.has("finance.view");

async function opNumber(tx: Tx) {
  const y = new Date().getUTCFullYear();
  return `CAI-${y}-${String(await nextNumber(`CAI-${y}`, tx)).padStart(5, "0")}`;
}

async function totalsOf(sessionId: string, tx: Tx = db) {
  const g = await tx.cashOperation.groupBy({ by: ["type"], where: { sessionId }, _sum: { amount: true } });
  const sum = (t: CashOpType) => g.find((x) => x.type === t)?._sum.amount ?? D(0);
  return { totalIn: sum("IN"), totalOut: sum("OUT") };
}

export async function openSessionOf(currency: Currency, tx: Tx = db, register: CashRegister = "MAIN") {
  return tx.cashSession.findFirst({ where: { register, currency, closedAt: null }, orderBy: { openedAt: "desc" } });
}

/**
 * Session où inscrire un encaissement : celle que la personne a ouverte dans cette devise (quelle que soit la caisse),
 * sinon la caisse naturelle de la facture (pharmacie pour une vente de médicaments, réception sinon).
 */
export async function sessionForPayment(tx: Tx, userId: string, currency: Currency, fallback: CashRegister) {
  return (await tx.cashSession.findFirst({ where: { cashierId: userId, currency, closedAt: null }, orderBy: { openedAt: "desc" } }))
    ?? (await openSessionOf(currency, tx, fallback));
}

async function balanceOf(sessionId: string, tx: Tx) {
  const s = await tx.cashSession.findUniqueOrThrow({ where: { id: sessionId } });
  const { totalIn, totalOut } = await totalsOf(sessionId, tx);
  return s.openingFloat.add(totalIn).sub(totalOut);
}

/** Session ouverte avec ses totaux et le solde théorique (fond + entrées − sorties). */
export async function currentSession(actor: Actor, currency: Currency, register: CashRegister = defaultRegister(actor)) {
  if (!canRead(actor)) throw new ForbiddenError();
  const s = await openSessionOf(currency, db, register);
  if (!s) return null;
  const { totalIn, totalOut } = await totalsOf(s.id);
  const opener = await db.user.findUnique({ where: { id: s.cashierId }, select: { username: true, employee: { select: { firstName: true, lastName: true } } } });
  return { ...s, totalIn, totalOut, expected: s.openingFloat.add(totalIn).sub(totalOut), openedByName: nameOf(opener) };
}

function nameOf(u: { username: string; employee: { firstName: string; lastName: string } | null } | null) {
  if (!u) return "—";
  return u.employee ? `${u.employee.firstName} ${u.employee.lastName}` : u.username;
}

export async function openSession(actor: Actor, raw: { currency: string; openingFloat: string; notes?: string; register?: string }) {
  assertCan(actor, "cash", "create");
  const register = registerOf(actor, raw.register);
  assertRegister(actor, register);
  const currency = parse(z.enum(CURRENCIES, { message: "Devise inconnue." }), raw.currency);
  const openingFloat = parse(optMoney, raw.openingFloat ?? "");
  try {
    return await db.$transaction(async (tx) => {
      if (await openSessionOf(currency, tx, register)) throw new ValidationError(`Une session ${currency} est déjà ouverte.`);
      const s = await tx.cashSession.create({ data: { register, cashierId: actor.userId, currency, openingFloat, notes: raw.notes?.trim() || null } });
      await audit(actor, { action: "OPEN", module: "cash", entityType: "CashSession", entityId: s.id, details: { summary: `Ouverture ${REGISTER_LABEL[register].toLowerCase()} (fond ${openingFloat.toFixed(2)} ${currency})` } }, tx);
      return s;
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new ValidationError(`Une session ${currency} est déjà ouverte.`);
    throw e;
  }
}

/**
 * Clôture : billetage (coupure × nombre), compté, écart ; écart signalé à la Finance et au Directeur général.
 * Petite caisse : le versement à la grande caisse (« transfer ») sort AVANT le comptage ; on compte ce qui reste (le fond).
 */
export async function closeSession(actor: Actor, raw: { currency: string; counts: Record<string, string>; notes?: string; register?: string; transfer?: string }) {
  assertCan(actor, "cash", "create");
  const register = registerOf(actor, raw.register);
  assertRegister(actor, register);
  const currency = parse(z.enum(CURRENCIES), raw.currency);
  const transfer = raw.transfer?.trim() ? parse(money, raw.transfer) : D(0);
  if (transfer.gt(0) && !isSmall(register)) throw new ValidationError("La grande caisse ne fait pas de versement.", "transfer");
  const denoms = DENOMINATIONS[currency].map((denomination) => {
    const v = (raw.counts[String(denomination)] ?? "").trim() || "0";
    if (!/^\d{1,6}$/.test(v)) throw new ValidationError(`Nombre de billets invalide pour ${denomination}.`, `count_${denomination}`);
    return { denomination, count: Number(v) };
  });
  const counted = denoms.reduce((a, d) => a.add(D(d.denomination).mul(d.count)), D(0));
  const result = await db.$transaction(async (tx) => {
    const s = await openSessionOf(currency, tx, register);
    if (!s) throw new ValidationError("Aucune session ouverte.");
    await tx.$queryRaw`SELECT id FROM "CashSession" WHERE id = ${s.id} FOR UPDATE`;
    if (transfer.gt(0)) await sendTransferTx(tx, actor, s, transfer, raw.notes?.trim() || null);
    const { totalIn, totalOut } = await totalsOf(s.id, tx);
    const expected = s.openingFloat.add(totalIn).sub(totalOut);
    const difference = counted.sub(expected);
    if (difference.abs().gt(0.01) && !raw.notes?.trim()) throw new ValidationError(`Écart de ${difference.toFixed(2)} ${currency} entre le compté et le solde théorique : une observation est obligatoire.`, "notes");
    const closed = await tx.cashSession.update({ where: { id: s.id }, data: {
      closedAt: new Date(), closedById: actor.userId, totalIn, totalOut, expectedAmount: expected, countedAmount: counted,
      difference, denominations: denoms, notes: raw.notes?.trim() || s.notes,
    } });
    await audit(actor, { action: "CLOSE", module: "cash", entityType: "CashSession", entityId: s.id, details: { summary: `Clôture ${REGISTER_LABEL[register].toLowerCase()} : attendu ${expected.toFixed(2)}, compté ${counted.toFixed(2)}, écart ${difference.toFixed(2)} ${currency}` } }, tx);
    if (difference.abs().gt(0.01)) {
      const n = {
        module: "finance", type: "cash_variance", title: `Écart de caisse — ${REGISTER_LABEL[register]}`,
        body: `Écart de ${difference.gt(0) ? "+" : ""}${difference.toFixed(2)} ${currency} lors de la clôture`,
        link: `/caisse?vue=historique&caisse=${register}`, entityType: "CashSession", entityId: s.id, dedupeKey: `cash-variance-${s.id}`,
      };
      await notifyPermission("finance", "validate", n, tx);
      await notifyPermission("expenses", "validate", { ...n, dedupeKey: `cash-variance-dg-${s.id}` }, tx); // §8 : signalé au directeur
    }
    return closed;
  });
  return result;
}

/**
 * Entrée de caisse saisie à la main (PREMIDIS create_operation). Un apport de fonds n'est pas une recette :
 * il est inscrit au journal comme « FUNDING » et n'entre pas dans le chiffre d'affaires.
 */
export async function createOperation(actor: Actor, raw: { type: string; currency: string; amount: string; category: string; method: string; description?: string; register?: string }) {
  assertCan(actor, "cash", "create");
  const register = registerOf(actor, raw.register);
  assertRegister(actor, register);
  const type = parse(z.enum(["IN", "OUT"], { message: "Type d'opération inconnu." }), raw.type);
  if (type === "OUT") throw new ValidationError("Aucune sortie à la main : une sortie est une dépense approuvée par le Directeur général (grande caisse), un versement ou une correction.");
  const currency = parse(z.enum(CURRENCIES, { message: "Devise inconnue." }), raw.currency);
  const amount = parse(money.refine((v) => v.gt(0), "Le montant doit être positif."), raw.amount ?? "");
  if (!CATEGORIES[type][raw.category]) throw new ValidationError("Catégorie inconnue.", "category");
  if (!METHODS[raw.method]) throw new ValidationError("Méthode inconnue.", "method");
  const description = raw.description?.trim() || null;
  return db.$transaction(async (tx) => {
    const session = await openSessionOf(currency, tx, register);
    // Une session clôturée est verrouillée : aucun mouvement manuel hors session ouverte.
    if (!session) throw new ValidationError(`Aucune session ${currency} ouverte : ouvrez la session avant d'enregistrer un mouvement.`);
    const op = await tx.cashOperation.create({ data: { number: await opNumber(tx), register, sessionId: session.id, type, category: raw.category, amount, currency, method: raw.method, description, createdById: actor.userId } });
    await tx.ledgerEntry.create({ data: {
      type: raw.category === "apport" ? "FUNDING" : "REVENUE", amount, currency,
      sourceType: "CASH_OPERATION", sourceId: op.id, createdById: actor.userId,
      description: description ?? `${categoryLabel(raw.category)} (${REGISTER_LABEL[register].toLowerCase()}) — ${op.number}`,
    } });
    await audit(actor, { action: type === "IN" ? "CASH_IN" : "CASH_OUT", module: "cash", entityType: "CashOperation", entityId: op.id, details: { summary: `${type === "IN" ? "Entrée" : "Sortie"} caisse ${amount.toFixed(2)} ${currency} — ${categoryLabel(raw.category)}` } }, tx);
    return op;
  });
}

/**
 * Lien avec la facturation (PREMIDIS : validation de vente → opération de caisse « sale »).
 * Appelé dans la transaction d'un encaissement ou d'une extourne. Le journal financier est déjà
 * écrit par la facturation : aucune écriture en double ici.
 */
export async function recordInvoiceCash(tx: Tx, p: { paymentId: string; sessionId: string | null; register?: CashRegister; type: CashOpType; category: "facture" | "dette" | "extourne"; amount: Prisma.Decimal; currency: Currency; method: string; description: string; userId: string }) {
  const register = p.register ?? (p.sessionId ? (await tx.cashSession.findUniqueOrThrow({ where: { id: p.sessionId }, select: { register: true } })).register : "MAIN");
  return tx.cashOperation.create({ data: { number: await opNumber(tx), register, sessionId: p.sessionId, type: p.type, category: p.category, amount: p.amount.abs(), currency: p.currency, method: p.method, description: p.description, paymentId: p.paymentId, createdById: p.userId } });
}

/**
 * Correction d'une entrée saisie à la main : mouvement inverse lié à l'original (jamais de suppression, §8),
 * et contre-passation de son écriture au journal financier.
 */
export async function correctOperation(actor: Actor, operationId: string, reason: string) {
  assertCan(actor, "cash", "create");
  if (!reason?.trim()) throw new ValidationError("Le motif de la correction est obligatoire.", "reason");
  return db.$transaction(async (tx) => {
    const op = await tx.cashOperation.findUnique({ where: { id: operationId }, include: { correction: true } });
    if (!op) throw new ValidationError("Opération introuvable.");
    assertRegister(actor, op.register);
    if (op.correction) throw new ValidationError("Cette opération a déjà été corrigée.");
    if (!CATEGORIES.IN[op.category] || op.type !== "IN") throw new ValidationError("Seule une entrée saisie à la main se corrige ici (un encaissement se corrige par une extourne, un versement ou une dépense par la grande caisse).");
    const session = await openSessionOf(op.currency, tx, op.register);
    if (!session) throw new ValidationError(`Ouvrez la session ${op.currency} de la ${REGISTER_LABEL[op.register].toLowerCase()} pour enregistrer la correction.`);
    if ((await balanceOf(session.id, tx)).lt(op.amount)) throw new ValidationError("Solde insuffisant dans la caisse pour ce mouvement inverse.");
    const fix = await tx.cashOperation.create({ data: { number: await opNumber(tx), register: op.register, sessionId: session.id, type: "OUT", category: "correction", amount: op.amount, currency: op.currency, method: op.method, description: `Correction de ${op.number} : ${reason.trim()}`.slice(0, 300), correctsId: op.id, createdById: actor.userId } });
    const orig = await tx.ledgerEntry.findFirst({ where: { sourceType: "CASH_OPERATION", sourceId: op.id } });
    if (orig) await tx.ledgerEntry.create({ data: { type: orig.type === "FUNDING" ? "FUNDING" : "REVERSAL", amount: orig.amount.neg(), currency: orig.currency, sourceType: "CASH_CORRECTION", sourceId: fix.id, description: `Correction de ${op.number} : ${reason.trim()}`.slice(0, 300), createdById: actor.userId, reversesId: orig.id } });
    await audit(actor, { action: "CORRECT", module: "cash", entityType: "CashOperation", entityId: op.id, details: { summary: `Correction de ${op.number} (${op.amount.toFixed(2)} ${op.currency}) : ${reason.trim()}` } }, tx);
    return fix;
  });
}

// ── Versements des petites caisses vers la grande caisse (§8) ──
async function transferNumber(tx: Tx) {
  const y = new Date().getUTCFullYear();
  return `VER-${y}-${String(await nextNumber(`VER-${y}`, tx)).padStart(5, "0")}`;
}

async function sendTransferTx(tx: Tx, actor: Actor, s: { id: string; register: CashRegister; currency: Currency }, amount: Prisma.Decimal, note: string | null) {
  if (!isSmall(s.register)) throw new ValidationError("Seule une petite caisse verse à la grande caisse.");
  if (amount.lte(0)) throw new ValidationError("Le montant du versement doit être positif.", "transfer");
  const balance = await balanceOf(s.id, tx);
  if (amount.gt(balance)) throw new ValidationError(`Le versement dépasse le solde de la caisse (${balance.toFixed(2)} ${s.currency}).`, "transfer");
  const number = await transferNumber(tx);
  const out = await tx.cashOperation.create({ data: { number: await opNumber(tx), register: s.register, sessionId: s.id, type: "OUT", category: "versement", amount, currency: s.currency, method: "cash", description: `Versement ${number} à la grande caisse`, createdById: actor.userId } });
  const t = await tx.cashTransfer.create({ data: { number, fromRegister: s.register, currency: s.currency, amount, note, fromSessionId: s.id, outOperationId: out.id, sentById: actor.userId } });
  await audit(actor, { action: "TRANSFER", module: "cash", entityType: "CashTransfer", entityId: t.id, details: { summary: `Versement ${number} de la ${REGISTER_LABEL[s.register].toLowerCase()} : ${amount.toFixed(2)} ${s.currency}` } }, tx);
  await notifyPermission("cash", "update", { module: "cash", type: "cash_transfer", title: `Versement à confirmer (${number})`, body: `${REGISTER_LABEL[s.register]} : ${amount.toFixed(2)} ${s.currency}`, link: "/caisse?caisse=MAIN&vue=versements", entityType: "CashTransfer", entityId: t.id, dedupeKey: `transfer-${t.id}` }, tx, actor.userId);
  return t;
}

/** Versement en cours de journée (sans clôturer) depuis une petite caisse. */
export async function sendTransfer(actor: Actor, raw: { register: string; currency: string; amount: string; note?: string }) {
  assertCan(actor, "cash", "create");
  const register = parse(registerSchema, raw.register);
  assertRegister(actor, register);
  const currency = parse(z.enum(CURRENCIES), raw.currency);
  const amount = parse(money, raw.amount ?? "");
  return db.$transaction(async (tx) => {
    const s = await openSessionOf(currency, tx, register);
    if (!s) throw new ValidationError(`Aucune session ${currency} ouverte dans la ${REGISTER_LABEL[register].toLowerCase()}.`);
    await tx.$queryRaw`SELECT id FROM "CashSession" WHERE id = ${s.id} FOR UPDATE`;
    return sendTransferTx(tx, actor, s, amount, raw.note?.trim() || null);
  });
}

/**
 * La comptable confirme avoir reçu l'argent : entrée dans la grande caisse (session ouverte de la devise).
 * Le montant reçu peut différer : l'écart est enregistré et signalé au Directeur général.
 * Un versement n'est ni une recette ni une dépense : rien au journal financier.
 */
export async function confirmTransfer(actor: Actor, transferId: string, raw: { received: string; note?: string }) {
  assertCan(actor, "cash", "update");
  assertRegister(actor, "MAIN");
  const received = parse(money, raw.received ?? "");
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CashTransfer" WHERE id = ${transferId} FOR UPDATE`;
    const t = await tx.cashTransfer.findUnique({ where: { id: transferId } });
    if (!t) throw new ValidationError("Versement introuvable.");
    if (t.status !== "PENDING") throw new ValidationError("Ce versement est déjà confirmé.");
    if (t.sentById === actor.userId && !actor.isSuperAdmin) throw new ForbiddenError("Le versement doit être confirmé par une autre personne que celle qui l'a fait.");
    const main = await openSessionOf(t.currency, tx, "MAIN");
    if (!main) throw new ValidationError(`Ouvrez la grande caisse en ${t.currency} pour recevoir ce versement.`);
    const difference = received.sub(t.amount);
    const inOp = received.gt(0) ? await tx.cashOperation.create({ data: { number: await opNumber(tx), register: "MAIN", sessionId: main.id, type: "IN", category: "versement_recu", amount: received, currency: t.currency, method: "cash", description: `Versement ${t.number} reçu de la ${REGISTER_LABEL[t.fromRegister].toLowerCase()}`, createdById: actor.userId } }) : null;
    const done = await tx.cashTransfer.update({ where: { id: t.id }, data: { status: "CONFIRMED", receivedAmount: received, difference, confirmedById: actor.userId, confirmedAt: new Date(), toSessionId: main.id, inOperationId: inOp?.id ?? null, confirmationNote: raw.note?.trim() || null } });
    await audit(actor, { action: "CONFIRM", module: "cash", entityType: "CashTransfer", entityId: t.id, details: { summary: `Versement ${t.number} confirmé : reçu ${received.toFixed(2)} ${t.currency} (annoncé ${t.amount.toFixed(2)})` } }, tx);
    if (!difference.isZero()) await notifyPermission("expenses", "validate", { module: "cash", type: "transfer_variance", title: `Écart sur le versement ${t.number}`, body: `Annoncé ${t.amount.toFixed(2)}, reçu ${received.toFixed(2)} ${t.currency} (${REGISTER_LABEL[t.fromRegister]})`, link: "/caisse?caisse=MAIN&vue=versements", entityType: "CashTransfer", entityId: t.id, dedupeKey: `transfer-var-${t.id}` }, tx);
    return done;
  });
}

export async function listTransfers(actor: Actor, f: { status?: "PENDING" | "CONFIRMED"; register?: CashRegister; take?: number } = {}) {
  if (!canRead(actor)) throw new ForbiddenError();
  const ts = await db.cashTransfer.findMany({ where: { status: f.status, fromRegister: f.register }, orderBy: { sentAt: "desc" }, take: Math.min(f.take ?? 100, 500) });
  const users = await db.user.findMany({ where: { id: { in: [...new Set(ts.flatMap((t) => [t.sentById, t.confirmedById ?? ""]))] } }, select: { id: true, username: true, employee: { select: { firstName: true, lastName: true } } } });
  const by = Object.fromEntries(users.map((u) => [u.id, nameOf(u)]));
  return ts.map((t) => ({ ...t, sentByName: by[t.sentById] ?? "—", confirmedByName: t.confirmedById ? by[t.confirmedById] ?? "—" : null }));
}

/** Sortie de la grande caisse pour une dépense approuvée (appelée par la Finance dans sa transaction). */
export async function payFromMain(tx: Tx, actor: Actor, p: { amount: Prisma.Decimal; currency: Currency; description: string }) {
  assertRegister(actor, "MAIN");
  const main = await openSessionOf(p.currency, tx, "MAIN");
  if (!main) throw new ValidationError(`Ouvrez la grande caisse en ${p.currency} pour payer cette dépense.`);
  await tx.$queryRaw`SELECT id FROM "CashSession" WHERE id = ${main.id} FOR UPDATE`;
  const balance = await balanceOf(main.id, tx);
  if (balance.lt(p.amount)) throw new ValidationError(`Solde insuffisant dans la grande caisse (${balance.toFixed(2)} ${p.currency}).`);
  return tx.cashOperation.create({ data: { number: await opNumber(tx), register: "MAIN", sessionId: main.id, type: "OUT", category: "depense", amount: p.amount, currency: p.currency, method: "cash", description: p.description.slice(0, 300), createdById: actor.userId } });
}

export type OpFilter = { sessionId?: string; register?: CashRegister; type?: CashOpType; category?: string; take?: number; createdById?: string; currency?: Currency; from?: Date; to?: Date };
const opWhere = (f: OpFilter): Prisma.CashOperationWhereInput => ({ sessionId: f.sessionId, register: f.register, type: f.type, category: f.category, createdById: f.createdById, currency: f.currency, createdAt: f.from || f.to ? { gte: f.from, lt: f.to } : undefined });

export async function listOperations(actor: Actor, f: OpFilter) {
  if (!canRead(actor)) throw new ForbiddenError();
  const ops = await db.cashOperation.findMany({ where: opWhere(f), orderBy: { createdAt: "desc" }, take: Math.min(f.take ?? 300, 1000), include: { correction: { select: { number: true } } } });
  const users = await db.user.findMany({ where: { id: { in: [...new Set(ops.map((o) => o.createdById))] } }, select: { id: true, username: true, employee: { select: { firstName: true, lastName: true } } } });
  const by = Object.fromEntries(users.map((u) => [u.id, nameOf(u)]));
  return ops.map((o) => ({ ...o, createdByName: by[o.createdById] ?? "—" }));
}

export async function listSessions(actor: Actor, take = 50, register?: CashRegister) {
  if (!canRead(actor)) throw new ForbiddenError();
  const ss = await db.cashSession.findMany({ where: { register }, orderBy: { openedAt: "desc" }, take: Math.min(take, 200), include: { _count: { select: { operations: true } } } });
  const users = await db.user.findMany({ where: { id: { in: [...new Set(ss.flatMap((s) => [s.cashierId, s.closedById ?? ""]))] } }, select: { id: true, username: true, employee: { select: { firstName: true, lastName: true } } } });
  const by = Object.fromEntries(users.map((u) => [u.id, nameOf(u)]));
  return ss.map((s) => ({ ...s, openedByName: by[s.cashierId] ?? "—", closedByName: s.closedById ? by[s.closedById] ?? "—" : null }));
}

/** Rapport de caisse d'une période (PREMIDIS /reports/cash) : entrées, sorties, net, ventilation par catégorie. */
export async function cashReport(actor: Actor, from: Date, to: Date, register?: CashRegister) {
  if (!canRead(actor)) throw new ForbiddenError();
  const g = await db.cashOperation.groupBy({ by: ["currency", "type", "category"], where: { createdAt: { gte: from, lt: to }, register }, _sum: { amount: true }, _count: true });
  return CURRENCIES.map((currency) => {
    const rows = g.filter((x) => x.currency === currency);
    const part = (t: CashOpType) => rows.filter((x) => x.type === t).map((x) => ({ category: x.category, label: categoryLabel(x.category), amount: x._sum.amount ?? D(0), count: x._count })).sort((a, b) => b.amount.cmp(a.amount));
    const sum = (t: CashOpType) => part(t).reduce((a, x) => a.add(x.amount), D(0));
    return { currency, totalIn: sum("IN"), totalOut: sum("OUT"), net: sum("IN").sub(sum("OUT")), inByCategory: part("IN"), outByCategory: part("OUT") };
  });
}

/**
 * Livre d'une session avec solde avant / après chaque mouvement (du plus récent au plus ancien).
 * Une session clôturée reste consultable mais n'accepte plus de mouvement (verrouillée).
 */
export async function sessionLedger(actor: Actor, sessionId: string, f: { type?: CashOpType; category?: string; mine?: boolean } = {}) {
  if (!canRead(actor)) throw new ForbiddenError();
  const s = await db.cashSession.findUnique({ where: { id: sessionId } });
  if (!s) throw new ValidationError("Session introuvable.");
  const all = await listOperations(actor, { sessionId, take: 1000 });
  let bal = s.openingFloat;
  const rows = [...all].reverse().map((o) => { const before = bal; bal = o.type === "IN" ? bal.add(o.amount) : bal.sub(o.amount); return { ...o, before, after: bal }; }).reverse();
  return { session: s, balance: bal, ops: rows.filter((o) => (!f.type || o.type === f.type) && (!f.category || o.category === f.category) && (!f.mine || o.createdById === actor.userId)) };
}

/** Catégories qui ne sont ni des recettes ni des dépenses : mouvements internes entre caisses et corrections. */
export const INTERNAL_CATEGORIES = ["versement", "versement_recu", "correction", "extourne"];

/**
 * Rapports › Caisses (lecture seule) : journal consolidé des trois caisses avec filtres, totaux par caisse et devise
 * (recettes encaissées hors versements internes, dépenses payées, versements), soldes théoriques des sessions ouvertes.
 */
export async function cashOverview(actor: Actor, f: OpFilter) {
  if (!canRead(actor)) throw new ForbiddenError();
  const where = opWhere(f);
  const [g, ops, open, transfers] = await Promise.all([
    db.cashOperation.groupBy({ by: ["register", "currency", "type", "category"], where, _sum: { amount: true }, _count: true }),
    listOperations(actor, { ...f, take: f.take ?? 1000 }),
    db.cashSession.findMany({ where: { closedAt: null, register: f.register, currency: f.currency } }),
    db.cashTransfer.findMany({ where: { fromRegister: f.register && f.register !== "MAIN" ? f.register : undefined, currency: f.currency, sentAt: f.from || f.to ? { gte: f.from, lt: f.to } : undefined }, orderBy: { sentAt: "desc" }, take: 300 }),
  ]);
  const totals = REGISTERS.filter((r) => !f.register || r === f.register).flatMap((register) => CURRENCIES.filter((c) => !f.currency || c === f.currency).map((currency) => {
    const rows = g.filter((x) => x.register === register && x.currency === currency);
    const sum = (pred: (x: (typeof rows)[number]) => boolean) => rows.filter(pred).reduce((a, x) => a.add(x._sum.amount ?? 0), D(0));
    return {
      register, currency,
      recettes: sum((x) => x.type === "IN" && !INTERNAL_CATEGORIES.includes(x.category)),
      depenses: sum((x) => x.type === "OUT" && !INTERNAL_CATEGORIES.includes(x.category)),
      versementsEnvoyes: sum((x) => x.category === "versement"), versementsRecus: sum((x) => x.category === "versement_recu"),
      entrees: sum((x) => x.type === "IN"), sorties: sum((x) => x.type === "OUT"),
    };
  }));
  const balances = await Promise.all(open.map(async (s) => { const t = await totalsOf(s.id); return { register: s.register, currency: s.currency, sessionId: s.id, openedAt: s.openedAt, balance: s.openingFloat.add(t.totalIn).sub(t.totalOut) }; }));
  return { totals, ops, balances, transfers };
}
