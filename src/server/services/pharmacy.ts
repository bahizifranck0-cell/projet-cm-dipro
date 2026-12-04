import { z } from "zod";
import { Prisma, type Currency } from "@prisma/client";
import { db, type Tx } from "../db";
import { assertCan, can, ForbiddenError, ValidationError, type Actor } from "../auth/actor";
import { savePhoto } from "../storage";
import { audit } from "./audit";
import { notifyPermission } from "./notifications";
import { nextNumber } from "./sequences";
import { opt, parse, req } from "./validation";
import { addTimelineEntry } from "./timeline";
import { allergyConflicts, allergyMessage } from "./patients";
import { randomUUID } from "node:crypto";
import { fmtMoney, paymentMethodOf, paymentTx, receiptPdf } from "./billing";
import { canUseRegister, openSessionOf } from "./cash";
import { displayName } from "./patients";
import { coverageOf } from "./companies";

const money = z.string().trim().regex(/^\d+([.,]\d{1,2})?$/, "Prix invalide (ex. 2.50).").transform((v) => v.replace(",", "."));
const productInput = z.object({
  name: req("Le nom", 120), description: opt(1000), unit: opt(30), price: money, currency: z.enum(["USD", "CDF"]),
  minStockLevel: z.coerce.number().int().min(0, "Le seuil ne peut pas être négatif.").max(1_000_000), shopVisible: z.coerce.boolean().default(true),
});

export async function listProducts(actor: Actor, opts: { q?: string; shop?: boolean; low?: boolean } = {}) {
  if (!can(actor, "pharmacy", "view") && !can(actor, "hospitalization", "update")) throw new ForbiddenError();
  const rows = await db.product.findMany({
    where: { active: true, ...(opts.shop ? { shopVisible: true } : {}), ...(opts.q ? { OR: [{ name: { contains: opts.q, mode: "insensitive" } }, { sku: { contains: opts.q.toUpperCase() } }] } : {}) },
    orderBy: { name: "asc" }, take: 500,
  });
  return opts.low ? rows.filter((p) => p.quantityOnHand <= p.minStockLevel) : rows;
}

export async function createProduct(actor: Actor, raw: unknown, photo?: Buffer) {
  assertCan(actor, "pharmacy", "create");
  const d = parse(productInput, raw);
  const sku = `PRD-${String(await nextNumber("PRD")).padStart(5, "0")}`;
  const p = await db.product.create({ data: { ...d, unit: d.unit ?? "unité", sku } });
  if (photo?.length) await db.product.update({ where: { id: p.id }, data: { photoPath: await savePhoto(`products/${p.id}`, photo) } });
  await audit(actor, { action: "CREATE", module: "pharmacy", entityType: "Product", entityId: p.id, details: { sku, name: d.name, price: d.price, currency: d.currency } });
  return p;
}

export async function updateProduct(actor: Actor, id: string, raw: unknown, photo?: Buffer) {
  assertCan(actor, "pharmacy", "update");
  const d = parse(productInput, raw);
  const before = await db.product.findUniqueOrThrow({ where: { id } });
  const p = await db.product.update({ where: { id }, data: { ...d, unit: d.unit ?? "unité", description: d.description ?? null, ...(photo?.length ? { photoPath: await savePhoto(`products/${id}`, photo) } : {}) } });
  await audit(actor, { action: "UPDATE", module: "pharmacy", entityType: "Product", entityId: id, details: { price: { before: before.price.toString(), after: d.price }, currency: d.currency, minStockLevel: d.minStockLevel } });
  return p;
}

export async function setProductActive(actor: Actor, id: string, active: boolean) {
  assertCan(actor, "pharmacy", "delete");
  await db.product.update({ where: { id }, data: { active } });
  await audit(actor, { action: active ? "ACTIVATE" : "DEACTIVATE", module: "pharmacy", entityType: "Product", entityId: id });
}

type MoveType = "ENTRY" | "SALE" | "PATIENT_CONSUMPTION" | "ADJUSTMENT" | "REVERSAL";
export type LotInput = { lotNumber?: string | null; expiryDate?: string | null; purchasePrice?: string | null; salePrice?: string | null; supplier?: string | null };
const today = () => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); return d; };

/**
 * Mouvement atomique : le stock ne peut jamais passer sous zéro, même avec deux postes simultanés.
 * Stock par lot (§7) : une sortie prend d'abord le lot qui périme en premier (FEFO) ; un lot périmé n'est
 * jamais délivré (seule une correction d'inventaire peut le sortir). Chaque mouvement garde sa répartition par lot.
 */
async function move(tx: Tx, input: { productId: string; delta: number; type: MoveType; reason?: string | null; userId: string; patientId?: string | null; saleId?: string; chargeId?: string; departmentId?: string | null; reversesId?: string; lot?: LotInput; lotId?: string }) {
  if (!Number.isInteger(input.delta) || input.delta === 0) throw new ValidationError("Quantité invalide.", "quantity");
  const rows = await tx.$queryRaw<{ quantityOnHand: number; name: string; minStockLevel: number }[]>`
    UPDATE "Product" SET "quantityOnHand" = "quantityOnHand" + ${input.delta}, "updatedAt" = now()
    WHERE id = ${input.productId} AND active AND "quantityOnHand" + ${input.delta} >= 0
    RETURNING "quantityOnHand", name, "minStockLevel"`;
  if (!rows.length) {
    const p = await tx.product.findUnique({ where: { id: input.productId } });
    if (!p || !p.active) throw new ValidationError("Produit introuvable ou retiré.");
    throw new ValidationError(`Stock insuffisant pour « ${p.name} » : ${p.quantityOnHand} disponible(s).`, "quantity");
  }
  const parts = await lotSplit(tx, input, rows[0].name);
  const m = await tx.stockMovement.create({ data: {
    productId: input.productId, type: input.type, quantity: input.delta, balanceAfter: rows[0].quantityOnHand, reason: input.reason ?? null,
    userId: input.userId, patientId: input.patientId ?? null, saleId: input.saleId, chargeId: input.chargeId, departmentId: input.departmentId ?? null, reversesId: input.reversesId,
    lots: { create: parts.map((x) => ({ lotId: x.lotId, quantity: x.quantity })) },
  } });
  return { movement: m, ...rows[0] };
}

/** Répartition par lot d'un mouvement (et mise à jour des quantités des lots). */
async function lotSplit(tx: Tx, input: Parameters<typeof move>[1], name: string): Promise<{ lotId: string; quantity: number }[]> {
  const bump = async (lotId: string, q: number) => {
    const n = await tx.$executeRaw`UPDATE "ProductLot" SET "quantityOnHand" = "quantityOnHand" + ${q}, "updatedAt" = now() WHERE id = ${lotId} AND "quantityOnHand" + ${q} >= 0`;
    if (!n) throw new ValidationError(`Quantité insuffisante dans le lot pour « ${name} ».`, "quantity");
    return { lotId, quantity: q };
  };
  if (input.delta > 0) {
    if (input.type === "REVERSAL" && input.reversesId) { // on remet dans les lots d'origine
      const orig = await tx.stockMovementLot.findMany({ where: { movementId: input.reversesId } });
      if (orig.length) return Promise.all(orig.map((o) => bump(o.lotId, -o.quantity)));
    }
    if (input.lotId) return [await bump(input.lotId, input.delta)];
    const l = input.lot ?? {};
    const lotNumber = l.lotNumber?.trim() || (input.type === "ENTRY" ? `SANS-N°-${new Date().toISOString().slice(0, 10)}` : "AJUSTEMENT");
    const existing = await tx.productLot.findUnique({ where: { productId_lotNumber: { productId: input.productId, lotNumber } } });
    if (existing) {
      if (input.type === "ENTRY") await tx.productLot.update({ where: { id: existing.id }, data: { quantityReceived: { increment: input.delta } } });
      return [await bump(existing.id, input.delta)];
    }
    const lot = await tx.productLot.create({ data: {
      productId: input.productId, lotNumber, expiryDate: l.expiryDate ? new Date(`${l.expiryDate}T00:00:00Z`) : null, quantityReceived: input.delta, quantityOnHand: input.delta,
      purchasePrice: l.purchasePrice ? new Prisma.Decimal(l.purchasePrice) : null, salePrice: l.salePrice ? new Prisma.Decimal(l.salePrice) : null, supplier: l.supplier?.trim() || null, receivedById: input.userId,
    } });
    return [{ lotId: lot.id, quantity: input.delta }];
  }
  if (input.lotId) return [await bump(input.lotId, input.delta)];
  // Sortie FEFO ; les lots périmés ne sont délivrés à personne (une correction d'inventaire peut les retirer).
  const dispensing = input.type === "SALE" || input.type === "PATIENT_CONSUMPTION";
  const lots = await tx.$queryRaw<{ id: string; quantityOnHand: number; expiryDate: Date | null }[]>`
    SELECT id, "quantityOnHand", "expiryDate" FROM "ProductLot" WHERE "productId" = ${input.productId} AND "quantityOnHand" > 0
    ORDER BY "expiryDate" ASC NULLS LAST, "receivedAt" ASC FOR UPDATE`;
  const usable = dispensing ? lots.filter((x) => !x.expiryDate || x.expiryDate >= today()) : lots;
  let need = -input.delta; const out: { lotId: string; quantity: number }[] = [];
  for (const x of usable) {
    if (!need) break;
    const take = Math.min(need, x.quantityOnHand);
    out.push(await bump(x.id, -take)); need -= take;
  }
  if (need > 0) {
    const expired = lots.filter((x) => x.expiryDate && x.expiryDate < today()).reduce((a, x) => a + x.quantityOnHand, 0);
    throw new ValidationError(`Stock délivrable insuffisant pour « ${name} »${expired ? ` (${expired} unité${expired > 1 ? "s" : ""} périmée${expired > 1 ? "s" : ""} à retirer du stock)` : ""}.`, "quantity");
  }
  return out;
}

async function lowStockAlert(tx: Tx, productId: string, r: { quantityOnHand: number; name: string; minStockLevel: number }, actorId: string) {
  if (r.quantityOnHand > r.minStockLevel) return;
  const entries = await tx.stockMovement.count({ where: { productId, type: "ENTRY" } }); // une alerte par cycle de réapprovisionnement
  await notifyPermission("pharmacy", "update", {
    module: "pharmacy", type: "LOW_STOCK", title: `Stock bas : ${r.name}`, body: `${r.quantityOnHand} restant(s) — seuil ${r.minStockLevel}`,
    entityType: "Product", entityId: productId, link: `/pharmacie/produits/${productId}`, dedupeKey: `stock-low:${productId}:${entries}`,
  }, tx, undefined);
  void actorId;
}

const qty = z.coerce.number().int("Quantité entière attendue.").positive("La quantité doit être positive.");

const lotInput = z.object({
  lotNumber: opt(40), expiryDate: z.string().trim().optional().transform((v) => v || null).refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Date de péremption invalide."),
  purchasePrice: z.string().trim().optional().transform((v) => (v ? v.replace(",", ".") : null)).refine((v) => !v || /^\d+(\.\d{1,2})?$/.test(v), "Prix d'achat invalide."),
  salePrice: z.string().trim().optional().transform((v) => (v ? v.replace(",", ".") : null)).refine((v) => !v || /^\d+(\.\d{1,2})?$/.test(v), "Prix de vente invalide."),
  supplier: opt(120),
});

/** Entrée de lot (§7) : numéro, quantité, péremption, prix d'achat et de vente. Le prix de vente du lot devient le prix du produit. */
export async function stockEntry(actor: Actor, productId: string, quantity: unknown, reason?: string, lotRaw: unknown = {}) {
  assertCan(actor, "pharmacy", "update");
  const q = parse(qty, quantity);
  const lot = parse(lotInput, lotRaw ?? {});
  if (lot.expiryDate && new Date(`${lot.expiryDate}T00:00:00Z`) < today()) throw new ValidationError("Ce lot est déjà périmé : il ne peut pas entrer en stock.", "expiryDate");
  await db.$transaction(async (tx) => {
    const r = await move(tx, { productId, delta: q, type: "ENTRY", reason: reason?.trim() || `Entrée du lot ${lot.lotNumber ?? "sans numéro"}`, userId: actor.userId, lot });
    if (lot.salePrice) await tx.product.update({ where: { id: productId }, data: { price: new Prisma.Decimal(lot.salePrice) } });
    await audit(actor, { action: "STOCK_ENTRY", module: "pharmacy", entityType: "Product", entityId: productId, details: { quantity: q, balance: r.quantityOnHand, lot: lot.lotNumber, expiry: lot.expiryDate, purchasePrice: lot.purchasePrice, salePrice: lot.salePrice } }, tx);
  });
  await expiryAlerts();
}

/** Lots qui périment dans les `days` jours (ou déjà périmés) et ont encore du stock. */
export async function expiringLots(days = 30) {
  const limit = new Date(today().getTime() + days * 86400e3);
  return db.productLot.findMany({ where: { quantityOnHand: { gt: 0 }, expiryDate: { not: null, lte: limit }, product: { active: true } }, include: { product: true }, orderBy: { expiryDate: "asc" } });
}

/** Alerte de péremption sous 30 jours (§7), une seule fois par lot. */
export async function expiryAlerts() {
  for (const l of await expiringLots(30)) {
    const expired = l.expiryDate! < today();
    await notifyPermission("pharmacy", "update", {
      module: "pharmacy", type: "EXPIRY", title: `${expired ? "Lot périmé" : "Péremption proche"} : ${l.product.name}`,
      body: `Lot ${l.lotNumber} — ${l.quantityOnHand} unité(s), ${expired ? "périmé depuis" : "périme le"} ${l.expiryDate!.toISOString().slice(0, 10)}`,
      entityType: "ProductLot", entityId: l.id, link: `/pharmacie/produits/${l.productId}`, dedupeKey: `lot-exp:${l.id}:${expired ? "x" : "30"}`,
    }, db, undefined);
  }
}

/** Valeur du stock au prix d'achat (§6, pour la comptable), par devise ; les lots sans prix d'achat sont comptés à part. */
export async function stockValue(actor: Actor) {
  if (!can(actor, "pharmacy", "view") && !can(actor, "finance", "view")) throw new ForbiddenError();
  const lots = await db.productLot.findMany({ where: { quantityOnHand: { gt: 0 }, product: { active: true } }, include: { product: { select: { currency: true, price: true } } } });
  const by: Record<string, { purchase: Prisma.Decimal; sale: Prisma.Decimal; unpriced: number }> = {};
  for (const l of lots) {
    const c = (by[l.product.currency] ??= { purchase: new Prisma.Decimal(0), sale: new Prisma.Decimal(0), unpriced: 0 });
    if (l.purchasePrice) c.purchase = c.purchase.add(l.purchasePrice.mul(l.quantityOnHand)); else c.unpriced += l.quantityOnHand;
    c.sale = c.sale.add(l.product.price.mul(l.quantityOnHand));
  }
  return by;
}

/** Correction d'inventaire : motif obligatoire, auteur et date conservés. */
export async function adjustStock(actor: Actor, productId: string, delta: unknown, reason: string, lotId?: string) {
  assertCan(actor, "pharmacy", "update");
  const d = parse(z.coerce.number().int("Quantité entière attendue.").refine((v) => v !== 0, "La correction ne peut pas être nulle."), delta);
  if (!reason?.trim()) throw new ValidationError("Le motif de la correction est obligatoire.", "reason");
  await db.$transaction(async (tx) => {
    if (lotId && !(await tx.productLot.findFirst({ where: { id: lotId, productId } }))) throw new ValidationError("Lot introuvable pour ce produit.", "lotId");
    const r = await move(tx, { productId, delta: d, type: "ADJUSTMENT", reason: reason.trim(), userId: actor.userId, lotId: lotId || undefined });
    if (d < 0) await lowStockAlert(tx, productId, r, actor.userId);
    await audit(actor, { action: "STOCK_ADJUST", module: "pharmacy", entityType: "Product", entityId: productId, details: { delta: d, reason } }, tx);
  });
}

// ── Boutique & Consommation : une seule vente pour la boutique, les urgences, l'hospitalisation et les ordonnances ──
export const PAY_MODE = { CASH: "Payé comptant", CREDIT: "Crédit", ACCOUNT: "Au compte du patient", COVERED: "Pris en charge (entreprise)", INVOICE: "À régler à la caisse" } as const;
export type PayMode = keyof typeof PAY_MODE;
export const CHANNEL = { PHARMACIE: "Pharmacie", URGENCES: "Urgences", HOSPITALISATION: "Hospitalisation" } as const;
export type Channel = keyof typeof CHANNEL;
type Prod = Awaited<ReturnType<typeof db.product.findMany>>[number];
type Cover = NonNullable<Awaited<ReturnType<typeof coverageOf>>>;

/** Qui vend ou enregistre une consommation : la pharmacie, et les soignants des Urgences et de l'Hospitalisation. */
export const canSell = (a: Actor) => can(a, "pharmacy", "create") || can(a, "hospitalization", "update");
/** Encaissement immédiat : la personne qui tient la petite caisse pharmacie. */
export const canCashAtPharmacy = (a: Actor) => canUseRegister(a, "PHARMACY");
/** Vente à crédit : la pharmacie (ou la caisse) envoie la demande au circuit d'approbation. */
export const canAskCredit = (a: Actor) => can(a, "pharmacy", "create") || can(a, "credit", "create");

type SellInput = {
  lines: { productId: string; quantity: number }[]; products: Prod[]; mode: PayMode; label: string;
  patientId?: string | null; customerName?: string | null; customerPhone?: string | null;
  channel?: Channel; admissionId?: string | null; visitId?: string | null; prescriptionId?: string | null; requestKey?: string | null;
  methodCode?: string; reference?: string | null; creditReason?: string | null; cover?: Cover | null;
};

/**
 * Une vente = une transaction : vente (référence VTE-…), sortie de stock FEFO, facture ou prestations au compte du patient,
 * paiement dans la petite caisse pharmacie (comptant) ou demande de crédit, historique du patient et journal d'audit.
 * Tout réussit ou rien n'est enregistré.
 */
async function sellTx(tx: Tx, actor: Actor, p: SellInput) {
  const currencies = new Set(p.products.map((x) => x.currency));
  if (currencies.size > 1) throw new ValidationError("Le panier mélange USD et CDF : faites une vente par devise.");
  const currency = [...currencies][0] as Currency;
  const lines = p.lines.map((i) => { const product = p.products.find((x) => x.id === i.productId)!; return { ...i, product, total: product.price.mul(i.quantity) }; });
  const total = lines.reduce((t, l) => t.add(l.total), new Prisma.Decimal(0));
  const onAccount = p.mode === "ACCOUNT" || p.mode === "COVERED";
  if ((onAccount || p.mode === "CREDIT") && !p.patientId) throw new ValidationError("Le crédit et le compte patient demandent un patient enregistré.", "mode");
  const session = p.mode === "CASH" ? await openSessionOf(currency, tx, "PHARMACY") : null;
  if (p.mode === "CASH" && !session) throw new ValidationError(`La petite caisse pharmacie n'est pas ouverte en ${currency} : ouvrez-la avant d'encaisser.`, "mode");
  const y = new Date().getUTCFullYear();
  const sale = await tx.sale.create({ data: {
    number: `VTE-${y}-${String(await nextNumber(`VTE-${y}`, tx)).padStart(5, "0")}`, sellerId: actor.userId, createdById: actor.userId,
    patientId: p.patientId || null, customerName: p.patientId ? null : p.customerName?.trim() || "Nouveau client", customerPhone: p.patientId ? null : p.customerPhone?.trim() || null,
    currency, total, requestKey: p.requestKey || null, paymentMode: p.mode, channel: p.channel ?? "PHARMACIE", admissionId: p.admissionId || null, prescriptionId: p.prescriptionId || null,
    items: { create: lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitPrice: l.product.price, total: l.total })) },
  } });
  for (const l of lines) {
    const charge = onAccount ? await tx.charge.create({ data: {
      patientId: p.patientId!, visitId: p.visitId ?? null, admissionId: p.admissionId ?? null, source: "PRODUCT", sourceId: l.product.id, productId: l.product.id,
      description: l.product.name, quantity: l.quantity, unitPrice: l.product.price, currency: l.product.currency, total: l.total, createdById: actor.userId,
      ...(p.cover ? { companyId: p.cover.companyId, voucherId: p.cover.id } : {}),
    } }) : null;
    const r = await move(tx, { productId: l.productId, delta: -l.quantity, type: onAccount ? "PATIENT_CONSUMPTION" : "SALE", reason: `${p.label} ${sale.number}`, userId: actor.userId, saleId: sale.id, chargeId: charge?.id, patientId: p.patientId || null });
    await lowStockAlert(tx, l.productId, r, actor.userId);
  }
  const invoice = onAccount ? null : await tx.invoice.create({ data: {
    number: `FAC-${y}-${String(await nextNumber(`FAC-${y}`, tx)).padStart(5, "0")}`, type: "DIRECT_SALE", saleId: sale.id, patientId: p.patientId || null,
    currency, subtotal: total, total, status: "ISSUED", issuedAt: new Date(), issuedById: actor.userId, createdById: actor.userId,
  } });
  const payment = invoice && p.mode === "CASH" ? await paymentTx(tx, actor, invoice.id, { amount: total.toString(), currency, methodCode: p.methodCode, reference: p.reference ?? undefined }, { sessionId: session!.id }) : null;
  const credit = invoice && p.mode === "CREDIT" ? await tx.creditRequest.create({ data: { invoiceId: invoice.id, patientId: p.patientId!, amount: total, currency, reason: p.creditReason!.trim(), requestedById: actor.userId, createdById: actor.userId } }) : null;
  if (p.patientId) {
    const what = lines.map((l) => `${l.product.name} × ${l.quantity}`).join(", ");
    const how = p.mode === "COVERED" ? `pris en charge (${p.cover!.company.name}, bon ${p.cover!.voucherNumber})` : p.mode === "ACCOUNT" ? "ajouté au compte du patient" : p.mode === "CASH" ? `payé ${fmtMoney(total, currency)} — reçu ${payment!.number}` : p.mode === "CREDIT" ? `crédit de ${fmtMoney(total, currency)} en attente d'approbation` : `facture ${invoice!.number} à régler à la caisse`;
    await addTimelineEntry(tx, { patientId: p.patientId, type: "DISPENSATION", summary: `${p.label} (${CHANNEL[p.channel ?? "PHARMACIE"]}) : ${what} — ${how} · réf. ${sale.number}`, refType: "Sale", refId: sale.id, actor, visitId: p.visitId ?? null, admissionId: p.admissionId ?? null, department: CHANNEL[p.channel ?? "PHARMACIE"] });
  }
  await audit(actor, { action: "SALE", module: "pharmacy", entityType: "Sale", entityId: sale.id, details: { reference: sale.number, mode: p.mode, channel: p.channel ?? "PHARMACIE", total: total.toString(), currency, invoice: invoice?.number ?? null, payment: payment?.number ?? null, credit: credit?.id ?? null, prescription: p.prescriptionId ?? null } }, tx);
  return { sale, invoice, payment, credit, lines };
}

/** Après la transaction : reçu PDF du paiement, demande de crédit transmise à la Direction. */
async function afterSale(actor: Actor, r: { sale: { number: string }; invoice: { id: string; number: string; currency: Currency } | null; payment: { id: string } | null; credit: { id: string; amount: Prisma.Decimal } | null }, patientName?: string) {
  if (r.payment) await receiptPdf(actor, r.payment.id);
  if (r.credit && r.invoice) await notifyPermission("credit", "validate", { module: "credit", type: "CREDIT_REQUEST", title: `Crédit pharmacie à approuver${patientName ? ` — ${patientName}` : ""}`, body: `${fmtMoney(r.credit.amount, r.invoice.currency)} · vente ${r.sale.number} · facture ${r.invoice.number}`, entityType: "CreditRequest", entityId: r.credit.id, link: "/credits", dedupeKey: `credit:${r.credit.id}` }, db, actor.userId);
}

const isDuplicateKey = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002" && String(e.meta?.target ?? "").includes("requestKey");
const saleByKey = (requestKey: string) => db.sale.findUnique({ where: { requestKey }, include: { invoice: { include: { payments: true, creditRequests: true } } } });
/** Résultat d'une vente déjà enregistrée avec cette clé (double clic, réseau lent) : on la renvoie, rien n'est créé. */
async function existingSale(requestKey: string) {
  const s = await saleByKey(requestKey);
  if (!s) return null;
  return { sale: s, invoice: s.invoice, payment: s.invoice?.payments[0] ?? null, credit: s.invoice?.creditRequests[0] ?? null, lines: [], duplicate: true as const };
}

const checkoutInput = z.object({
  lines: z.array(z.object({ productId: z.string().min(1), quantity: z.coerce.number().int("Quantité entière attendue.").positive("La quantité doit être positive.") })).min(1, "Le panier est vide."),
  client: z.enum(["PATIENT", "NEW"], { message: "Choisissez un patient enregistré ou « Nouveau client »." }),
  patientId: z.string().trim().optional().transform((v) => v || null),
  customerName: opt(120), customerPhone: opt(30),
  mode: z.enum(["CASH", "CREDIT", "ACCOUNT", "INVOICE"], { message: "Choisissez le mode de paiement." }),
  methodCode: z.string().trim().optional().transform((v) => v || undefined), reference: opt(80), creditReason: opt(500),
  channel: z.enum(["PHARMACIE", "URGENCES", "HOSPITALISATION"]).default("PHARMACIE"),
  admissionId: z.string().trim().optional().transform((v) => v || null),
  requestKey: z.string().trim().min(8, "Transaction invalide : rechargez la page.").max(64),
  allergyOverride: z.coerce.boolean().default(false),
});
export type CheckoutInput = z.input<typeof checkoutInput>;

/**
 * Boutique & Consommation : panier → patient enregistré ou « Nouveau client » → mode de paiement → une vente.
 * Comptant : payé et inscrit dans la petite caisse pharmacie. Crédit : envoyé au Directeur général, la caisse ne bouge pas.
 * Compte du patient : prestations facturées avec ses soins (ou au relevé de l'entreprise qui le prend en charge).
 */
export async function checkout(actor: Actor, raw: unknown) {
  if (!canSell(actor)) throw new ForbiddenError();
  const d = parse(checkoutInput, raw);
  const again = await existingSale(d.requestKey);
  if (again) return again;
  if (d.client === "PATIENT" && !d.patientId) throw new ValidationError("Choisissez le patient.", "patientId");
  if (d.client === "NEW" && (d.mode === "CREDIT" || d.mode === "ACCOUNT")) throw new ValidationError("Le crédit et le compte patient demandent un patient enregistré.", "mode");
  if (d.mode === "CASH" && !canCashAtPharmacy(actor)) throw new ForbiddenError("L'encaissement immédiat est fait par la pharmacie, qui tient la petite caisse pharmacie.");
  if (d.mode === "CREDIT" && !canAskCredit(actor)) throw new ForbiddenError("La demande de crédit est faite par la pharmacie ou la caisse.");
  if (d.mode === "CREDIT" && !d.creditReason) throw new ValidationError("Expliquez pourquoi le patient ne peut pas payer maintenant.", "creditReason");
  if (d.mode === "CASH") await paymentMethodOf(d);
  const byProduct = new Map<string, number>();
  for (const l of d.lines) byProduct.set(l.productId, (byProduct.get(l.productId) ?? 0) + l.quantity);
  const products = await db.product.findMany({ where: { id: { in: [...byProduct.keys()] }, active: true } });
  if (products.length !== byProduct.size) throw new ValidationError("Un produit du panier n'est plus disponible.");
  const patientId = d.client === "PATIENT" ? d.patientId : null;
  const patient = patientId ? await db.patient.findUnique({ where: { id: patientId } }) : null;
  if (patientId && !patient) throw new ValidationError("Patient introuvable.", "patientId");
  if (!patient) { const hidden = products.find((x) => !x.shopVisible); if (hidden) throw new ValidationError(`« ${hidden.name} » n'est pas vendu en boutique : il est réservé aux patients.`); }
  if (patient && !d.allergyOverride) {
    const conflicts = await allergyConflicts(patient.id, products.map((x) => x.name));
    if (conflicts.length) throw new ValidationError(allergyMessage(conflicts), "allergyOverride");
  }
  const admission = patient ? (d.admissionId ? await db.admission.findFirst({ where: { id: d.admissionId, patientId: patient.id } }) : await db.admission.findFirst({ where: { patientId: patient.id, status: "ACTIVE" } })) : null;
  if (d.admissionId && !admission) throw new ValidationError("Séjour introuvable pour ce patient.", "admissionId");
  const visit = patient ? await db.visit.findFirst({ where: { patientId: patient.id, status: { in: ["WAITING", "ORIENTED", "IN_CONSULTATION", "ADMITTED"] } }, orderBy: { arrivedAt: "desc" } }) : null;
  const visitId = visit?.id ?? admission?.visitId ?? null;
  let r: Awaited<ReturnType<typeof sellTx>>;
  try {
    r = await db.$transaction(async (tx) => {
      const cover = d.mode === "ACCOUNT" && visitId ? await coverageOf(tx, { visitId }) : null;
      return sellTx(tx, actor, {
        lines: [...byProduct].map(([productId, quantity]) => ({ productId, quantity })), products, mode: cover ? "COVERED" : d.mode,
        label: d.mode === "ACCOUNT" ? "Consommation" : "Vente", patientId, customerName: d.customerName, customerPhone: d.customerPhone,
        channel: d.channel, admissionId: admission?.id ?? null, visitId, requestKey: d.requestKey, methodCode: d.methodCode, reference: d.reference, creditReason: d.creditReason, cover,
      });
    });
  } catch (e) {
    if (isDuplicateKey(e)) { const s = await existingSale(d.requestKey); if (s) return s; }
    throw e;
  }
  await afterSale(actor, r, patient ? displayName(patient) : undefined);
  return { ...r, duplicate: false as const };
}

/** Cas 1 — vente directe (conservé) : facture à régler à la caisse. */
export async function directSale(actor: Actor, itemsRaw: unknown, customerName?: string, patientId?: string, opts: { allergyOverride?: boolean } = {}) {
  assertCan(actor, "pharmacy", "create");
  const items = parse(z.array(z.object({ productId: z.string(), quantity: qty })).min(1, "Le panier est vide."), itemsRaw);
  const r = await checkout(actor, { lines: items, client: patientId ? "PATIENT" : "NEW", patientId, customerName, mode: "INVOICE", requestKey: randomUUID(), allergyOverride: opts.allergyOverride });
  return { sale: r.sale, invoice: r.invoice!, lines: r.lines };
}

// ── Ordonnances → pharmacie (§7) ──
export const PRESCRIPTION_STATUS = { PENDING: "En attente", PARTIAL: "Délivrée en partie", DISPENSED: "Délivrée", CANCELLED: "Annulée" } as const;

/** Date locale (Lubumbashi, UTC+2) AAAA-MM-JJ → instant UTC du début de journée. */
const localDay = (v?: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00+02:00`) : null);
export const RX_FILTERS = { open: "À délivrer", PENDING: "En attente", PARTIAL: "Délivrées en partie", DISPENSED: "Délivrées", CANCELLED: "Annulées", all: "Toutes" } as const;

/**
 * Ordonnances transmises par les médecins (signées) : recherche par nom ou numéro du patient, médecin, date et statut.
 * Le diagnostic n'est pas transmis à la pharmacie.
 */
export async function searchPrescriptions(actor: Actor, f: { q?: string; status?: string; from?: string; to?: string; take?: number } = {}) {
  assertCan(actor, "pharmacy", "view");
  const q = f.q?.trim();
  const status = (f.status && f.status in RX_FILTERS ? f.status : "open") as keyof typeof RX_FILTERS;
  const from = localDay(f.from), to = localDay(f.to);
  let doctors: string[] = [];
  if (q) {
    const words = q.replace(/^dr\.?\s+/i, "").split(/\s+/).filter(Boolean);
    doctors = (await db.employee.findMany({ where: { AND: words.map((w) => ({ OR: [{ lastName: { contains: w, mode: "insensitive" as const } }, { firstName: { contains: w, mode: "insensitive" as const } }] })) }, select: { id: true }, take: 50 })).map((e) => e.id);
  }
  const where: Prisma.PrescriptionWhereInput = {
    AND: [
      { OR: [{ consultationId: null }, { consultation: { status: "SIGNED" } }] },
      status === "open" ? { status: { in: ["PENDING", "PARTIAL"] } } : status === "all" ? {} : { status },
      from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: new Date(to.getTime() + 86400e3) } : {}) } } : {},
      q ? { OR: [
        { patient: { patientNumber: { contains: q.toUpperCase() } } },
        ...q.split(/\s+/).filter(Boolean).map((w) => ({ patient: { OR: [{ lastName: { contains: w, mode: "insensitive" as const } }, { firstName: { contains: w, mode: "insensitive" as const } }, { postName: { contains: w, mode: "insensitive" as const } }] } })),
        ...(doctors.length ? [{ prescriberId: { in: doctors } }] : []),
      ] } : {},
    ],
  };
  const rows = await db.prescription.findMany({
    where, orderBy: { createdAt: status === "open" ? "asc" : "desc" }, take: Math.min(f.take ?? 100, 300),
    include: { items: { include: { product: true } }, patient: { include: { allergies: { where: { removedAt: null } } } } },
  });
  const prescribers = await db.employee.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.prescriberId))] } }, select: { id: true, firstName: true, lastName: true } });
  const dr = Object.fromEntries(prescribers.map((e) => [e.id, `Dr ${e.lastName.toUpperCase()} ${e.firstName}`]));
  const sales = await db.sale.findMany({ where: { prescriptionId: { in: rows.map((r) => r.id) } }, select: { id: true, number: true, prescriptionId: true, paymentMode: true, createdAt: true }, orderBy: { createdAt: "asc" } });
  return rows.map((r) => ({ ...r, prescriberName: dr[r.prescriberId] ?? "—", sales: sales.filter((s) => s.prescriptionId === r.id) }));
}

/** File de la pharmacie : ordonnances signées à délivrer (conservé pour le tableau de bord et les tests). */
export async function prescriptionQueue(actor: Actor, opts: { status?: "open" | "all"; take?: number } = {}) {
  return searchPrescriptions(actor, { status: opts.status ?? "open", take: opts.take });
}

/** Patients pour la Boutique : recherche par nom ou numéro ; sans recherche, les patients présents (passage ou séjour en cours). */
export async function salePatients(actor: Actor, q?: string, take = 12) {
  if (!canSell(actor)) throw new ForbiddenError();
  const term = q?.trim();
  const where: Prisma.PatientWhereInput = term
    ? { archivedAt: null, OR: [{ patientNumber: { contains: term.toUpperCase() } }, { phone: { contains: term.replace(/\s+/g, "") } }, { AND: term.split(/\s+/).map((w) => ({ OR: [{ lastName: { contains: w, mode: "insensitive" as const } }, { firstName: { contains: w, mode: "insensitive" as const } }, { postName: { contains: w, mode: "insensitive" as const } }] })) }] }
    : { archivedAt: null, OR: [{ visits: { some: { status: { in: ["WAITING", "ORIENTED", "IN_CONSULTATION", "ADMITTED"] } } } }, { admissions: { some: { status: "ACTIVE" } } }] };
  const rows = await db.patient.findMany({ where, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take, include: { allergies: { where: { removedAt: null }, select: { substance: true } }, admissions: { where: { status: "ACTIVE" }, select: { id: true, type: true }, take: 1 } } });
  return rows.map((p) => ({ id: p.id, name: displayName(p), number: p.patientNumber, allergies: p.allergies.map((a) => a.substance), admission: p.admissions[0] ?? null }));
}
export type SalePatient = Awaited<ReturnType<typeof salePatients>>[number];

/** Fiche d'une vente : référence, client, produits, paiement, reçu, crédit — pour la traçabilité. */
export async function saleDetail(actor: Actor, id: string) {
  if (!canSell(actor) && !can(actor, "pharmacy", "view") && !can(actor, "billing", "view")) throw new ForbiddenError();
  const s = await db.sale.findUnique({ where: { id }, include: { patient: true, items: { include: { product: true } }, invoice: { include: { payments: { orderBy: { receivedAt: "asc" }, include: { method: true } }, creditRequests: true, debt: true } }, movements: { include: { charge: true } } } });
  if (!s) return null;
  const [seller, receipts, rx] = await Promise.all([
    db.user.findUnique({ where: { id: s.sellerId }, select: { username: true, employee: { select: { firstName: true, lastName: true } } } }),
    s.invoice?.payments.length ? db.document.findMany({ where: { entityType: "Payment", entityId: { in: s.invoice.payments.map((p) => p.id) } }, select: { id: true, entityId: true } }) : [],
    s.prescriptionId ? db.prescription.findUnique({ where: { id: s.prescriptionId }, select: { id: true, createdAt: true, prescriberId: true } }) : null,
  ]);
  return { ...s, sellerName: seller?.employee ? `${seller.employee.firstName} ${seller.employee.lastName}` : seller?.username ?? "—", receiptOf: Object.fromEntries(receipts.map((r) => [r.entityId!, r.id])), prescription: rx };
}

/** Dernières ventes (boutique, consommations, ordonnances), filtrables par référence, client ou patient. */
export async function listSales(actor: Actor, f: { q?: string; take?: number } = {}) {
  if (!canSell(actor) && !can(actor, "pharmacy", "view")) throw new ForbiddenError();
  const q = f.q?.trim();
  return db.sale.findMany({
    where: q ? { OR: [{ number: { contains: q.toUpperCase() } }, { customerName: { contains: q, mode: "insensitive" } }, { patient: { OR: [{ lastName: { contains: q, mode: "insensitive" } }, { firstName: { contains: q, mode: "insensitive" } }, { patientNumber: { contains: q.toUpperCase() } }] } }] } : {},
    orderBy: { createdAt: "desc" }, take: Math.min(f.take ?? 20, 100), include: { patient: true, invoice: { select: { number: true, status: true, total: true, amountPaid: true } }, _count: { select: { items: true } } },
  });
}

/** Journal des mouvements de stock (entrées, ventes, consommations, corrections, annulations). */
export async function stockJournal(actor: Actor, f: { type?: string; q?: string; take?: number } = {}) {
  assertCan(actor, "pharmacy", "view");
  const types = ["ENTRY", "SALE", "PATIENT_CONSUMPTION", "ADJUSTMENT", "REVERSAL"];
  const rows = await db.stockMovement.findMany({
    where: { ...(f.type && types.includes(f.type) ? { type: f.type as MoveType } : {}), ...(f.q?.trim() ? { product: { name: { contains: f.q.trim(), mode: "insensitive" } } } : {}) },
    orderBy: { at: "desc" }, take: Math.min(f.take ?? 50, 200), include: { product: { select: { id: true, name: true, unit: true } }, patient: true, sale: { select: { id: true, number: true, customerName: true } } },
  });
  const users = await db.user.findMany({ where: { id: { in: [...new Set(rows.map((m) => m.userId))] } }, select: { id: true, username: true } });
  const u = Object.fromEntries(users.map((x) => [x.id, x.username]));
  return rows.map((m) => ({ ...m, userName: u[m.userId] ?? "—" }));
}

const dispenseInput = z.object({
  lines: z.array(z.object({ itemId: z.string().min(1), productId: z.string().min(1, "Choisissez le produit délivré."), quantity: qty })).min(1, "Indiquez au moins un médicament à délivrer."),
  allergyOverride: z.coerce.boolean().default(false), pay: z.coerce.boolean().default(false),
  mode: z.enum(["CASH", "CREDIT", "ACCOUNT", "INVOICE"]).optional(), methodCode: z.string().trim().optional().transform((v) => v || undefined), reference: opt(80), creditReason: opt(500),
  requestKey: z.string().trim().max(64).optional().transform((v) => v || undefined),
});

/**
 * Délivrance (totale ou partielle) d'une ordonnance : même vente que la boutique (stock FEFO, historique du patient),
 * payée comptant à la petite caisse pharmacie, à crédit, au compte du patient ou à régler à la caisse.
 * Un patient pris en charge par une entreprise ne paie rien : les produits vont au relevé de l'entreprise.
 */
export async function dispensePrescription(actor: Actor, prescriptionId: string, raw: unknown) {
  assertCan(actor, "pharmacy", "create");
  const d = parse(dispenseInput, raw);
  const mode: Exclude<PayMode, "COVERED"> = d.mode ?? (d.pay ? "CASH" : "INVOICE");
  if (d.requestKey) { const again = await existingSale(d.requestKey); if (again) return { ...again, complete: false, coveredBy: null }; }
  if (mode === "CASH" && !canCashAtPharmacy(actor)) throw new ForbiddenError("Ouvrez ou tenez la petite caisse pharmacie pour encaisser.");
  if (mode === "CREDIT" && !d.creditReason) throw new ValidationError("Expliquez pourquoi le patient ne peut pas payer maintenant.", "creditReason");
  if (mode === "CASH") await paymentMethodOf(d);
  const rx = await db.prescription.findUnique({ where: { id: prescriptionId }, include: { items: true, consultation: { select: { status: true } }, patient: true } });
  if (!rx) throw new ValidationError("Ordonnance introuvable.");
  if (rx.consultation && rx.consultation.status !== "SIGNED") throw new ValidationError("L'ordonnance n'est pas encore signée par le médecin.");
  if (rx.status === "DISPENSED" || rx.status === "CANCELLED") throw new ValidationError(`Cette ordonnance est déjà ${rx.status === "DISPENSED" ? "délivrée" : "annulée"}.`);
  for (const l of d.lines) {
    const it = rx.items.find((i) => i.id === l.itemId);
    if (!it) throw new ValidationError("Ligne d'ordonnance inconnue.");
    if (it.quantity && it.dispensedQty + l.quantity > it.quantity) throw new ValidationError(`« ${it.medication} » : ${it.quantity - it.dispensedQty} unité(s) restent à délivrer.`, "quantity");
  }
  const products = await db.product.findMany({ where: { id: { in: d.lines.map((l) => l.productId) }, active: true } });
  if (products.length !== new Set(d.lines.map((l) => l.productId)).size) throw new ValidationError("Un produit choisi n'est plus disponible.");
  if (!d.allergyOverride) {
    const conflicts = await allergyConflicts(rx.patientId, [...products.map((p) => p.name), ...rx.items.filter((i) => d.lines.some((l) => l.itemId === i.id)).map((i) => i.medication)]);
    if (conflicts.length) throw new ValidationError(allergyMessage(conflicts));
  }
  const byProduct = new Map<string, number>();
  for (const l of d.lines) byProduct.set(l.productId, (byProduct.get(l.productId) ?? 0) + l.quantity);
  let result;
  try {
    result = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Prescription" WHERE id = ${prescriptionId} FOR UPDATE`;
      const fresh = await tx.prescription.findUniqueOrThrow({ where: { id: prescriptionId }, include: { items: true } });
      if (fresh.status === "DISPENSED" || fresh.status === "CANCELLED") throw new ValidationError("Cette ordonnance vient d'être traitée par un autre poste.");
      for (const l of d.lines) { const it = fresh.items.find((i) => i.id === l.itemId)!; if (it.quantity && it.dispensedQty + l.quantity > it.quantity) throw new ValidationError(`« ${it.medication} » : ${it.quantity - it.dispensedQty} unité(s) restent à délivrer.`, "quantity"); }
      // §8 : patient pris en charge par une entreprise (bon sur le passage en cours) : rien à payer, frais portés au relevé
      const visit = await tx.visit.findFirst({ where: { patientId: rx.patientId, status: { in: ["WAITING", "ORIENTED", "IN_CONSULTATION", "ADMITTED"] } }, orderBy: { arrivedAt: "desc" } });
      const admission = await tx.admission.findFirst({ where: { patientId: rx.patientId, status: "ACTIVE" } });
      const cover = visit ? await coverageOf(tx, { visitId: visit.id }) : null;
      const sale = await sellTx(tx, actor, {
        lines: [...byProduct].map(([productId, quantity]) => ({ productId, quantity })), products, mode: cover ? "COVERED" : mode, label: "Ordonnance délivrée",
        patientId: rx.patientId, channel: "PHARMACIE", prescriptionId, requestKey: d.requestKey, visitId: visit?.id ?? admission?.visitId ?? null, admissionId: admission?.id ?? null,
        methodCode: d.methodCode, reference: d.reference, creditReason: d.creditReason, cover,
      });
      for (const l of d.lines) await tx.prescriptionItem.update({ where: { id: l.itemId }, data: { dispensedQty: { increment: l.quantity }, productId: l.productId } });
      const items = await tx.prescriptionItem.findMany({ where: { prescriptionId } });
      const complete = items.every((i) => (i.quantity ? i.dispensedQty >= i.quantity : i.dispensedQty > 0));
      await tx.prescription.update({ where: { id: prescriptionId }, data: { status: complete ? "DISPENSED" : "PARTIAL", dispensedAt: complete ? new Date() : null } });
      await audit(actor, { action: "DISPENSE", module: "pharmacy", entityType: "Prescription", entityId: prescriptionId, details: { sale: sale.sale.number, invoice: sale.invoice?.number ?? null, mode: cover ? "COVERED" : mode, company: cover?.company.code ?? null, complete, allergyOverride: d.allergyOverride } }, tx);
      return { ...sale, complete, coveredBy: cover?.company.name ?? null };
    });
  } catch (e) {
    if (d.requestKey && isDuplicateKey(e)) { const s = await existingSale(d.requestKey); if (s) return { ...s, complete: false, coveredBy: null }; }
    throw e;
  }
  await afterSale(actor, result, displayName(rx.patient));
  return result;
}

export async function cancelPrescription(actor: Actor, prescriptionId: string, reason: string) {
  if (!can(actor, "pharmacy", "update") && !can(actor, "consultations", "update")) throw new ForbiddenError();
  if (!reason?.trim()) throw new ValidationError("Le motif est obligatoire.", "reason");
  const rx = await db.prescription.findUnique({ where: { id: prescriptionId } });
  if (!rx) throw new ValidationError("Ordonnance introuvable.");
  if (rx.status === "DISPENSED" || rx.status === "CANCELLED") throw new ValidationError("Cette ordonnance ne peut plus être annulée.");
  if (!can(actor, "pharmacy", "update") && rx.prescriberId !== actor.employeeId && !actor.isSuperAdmin) throw new ForbiddenError("Seul le prescripteur ou la pharmacie annule une ordonnance.");
  await db.$transaction(async (tx) => {
    await tx.prescription.update({ where: { id: prescriptionId }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: actor.userId, cancelReason: reason.trim() } });
    await addTimelineEntry(tx, { patientId: rx.patientId, type: "PRESCRIPTION", summary: `Ordonnance annulée${rx.status === "PARTIAL" ? " (reste non délivré)" : ""} — ${reason.trim().slice(0, 150)}`, refType: "Prescription", refId: rx.id, actor, department: "Pharmacie" });
    await audit(actor, { action: "CANCEL", module: "pharmacy", entityType: "Prescription", entityId: prescriptionId, details: { reason } }, tx);
  });
}

/**
 * Cas 2 — consommation pendant les soins (conservé) : une vente « au compte du patient » d'un seul produit.
 * Le montant est facturé avec ses autres prestations (ce n'est PAS une vente déjà payée).
 */
export async function consumeForPatient(actor: Actor, raw: { patientId: string; productId: string; quantity: unknown; departmentId?: string; reason?: string; channel?: Channel }) {
  if (!canSell(actor)) throw new ForbiddenError();
  if (!raw.patientId || !(await db.patient.findUnique({ where: { id: raw.patientId }, select: { id: true } }))) throw new ValidationError("Patient introuvable.", "patientId");
  if (!raw.productId) throw new ValidationError("Produit introuvable.", "productId");
  const r = await checkout(actor, { lines: [{ productId: raw.productId, quantity: raw.quantity }], client: "PATIENT", patientId: raw.patientId, mode: "ACCOUNT", channel: raw.channel ?? "PHARMACIE", requestKey: randomUUID(), allergyOverride: true });
  const movement = await db.stockMovement.findFirstOrThrow({ where: { saleId: r.sale.id }, include: { charge: true } });
  return { movement, charge: movement.charge!, sale: r.sale };
}

/** Annulation d'une consommation saisie par erreur : extourne de stock + prestation annulée (si pas encore facturée). */
export async function reverseConsumption(actor: Actor, movementId: string, reason: string) {
  assertCan(actor, "pharmacy", "update");
  if (!reason?.trim()) throw new ValidationError("Le motif est obligatoire.", "reason");
  const m = await db.stockMovement.findUnique({ where: { id: movementId }, include: { charge: true, reversedBy: true } });
  if (!m || m.type !== "PATIENT_CONSUMPTION") throw new ValidationError("Mouvement introuvable.");
  if (m.reversedBy) throw new ValidationError("Ce mouvement a déjà été annulé.");
  if (m.charge?.invoiceId) throw new ValidationError("Déjà facturé : la correction doit passer par la facturation.");
  await db.$transaction(async (tx) => {
    const rev = await move(tx, { productId: m.productId, delta: -m.quantity, type: "REVERSAL", reason: reason.trim(), userId: actor.userId, patientId: m.patientId, reversesId: m.id });
    if (m.patientId) {
      const orig = await tx.patientTimelineEntry.findFirst({ where: { refType: "StockMovement", refId: m.id } });
      await addTimelineEntry(tx, { patientId: m.patientId, type: "CORRECTION", summary: `Délivrance annulée (${Math.abs(m.quantity)} unité${Math.abs(m.quantity) > 1 ? "s" : ""}) — ${reason.trim().slice(0, 150)}`, refType: "StockMovement", refId: rev.movement.id, actor, department: "Pharmacie", correctsId: orig?.id });
    }
    if (m.chargeId) await tx.charge.update({ where: { id: m.chargeId }, data: { status: "CANCELLED", cancelledById: actor.userId, cancelledAt: new Date(), cancelReason: reason.trim() } });
    await audit(actor, { action: "REVERSAL", module: "pharmacy", entityType: "StockMovement", entityId: movementId, details: { reason } }, tx);
  });
}

export async function productDetail(actor: Actor, id: string) {
  assertCan(actor, "pharmacy", "view");
  const p = await db.product.findUnique({ where: { id }, include: { lots: { orderBy: [{ quantityOnHand: "desc" }, { expiryDate: "asc" }] }, movements: { orderBy: { at: "desc" }, take: 100, include: { patient: true, reversedBy: true, lots: { include: { lot: { select: { lotNumber: true } } } } } } } });
  if (!p) return null;
  const users = await db.user.findMany({ where: { id: { in: [...new Set(p.movements.map((m) => m.userId))] } }, select: { id: true, username: true } });
  return { ...p, userName: Object.fromEntries(users.map((u) => [u.id, u.username])) };
}

export async function pharmacyStats() {
  const [products, low, today] = await Promise.all([
    db.product.count({ where: { active: true } }),
    db.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM "Product" WHERE active AND "quantityOnHand" <= "minStockLevel"`,
    db.stockMovement.groupBy({ by: ["type"], where: { at: { gte: new Date(Date.now() - 86400e3) } }, _count: { _all: true } }),
  ]);
  return { products, low: Number(low[0].n), last24h: Object.fromEntries(today.map((t) => [t.type, t._count._all])) };
}
