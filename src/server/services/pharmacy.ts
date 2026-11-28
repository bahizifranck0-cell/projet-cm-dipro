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
import { recordPayment } from "./billing";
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

/** Cas 1 — vente directe : stock diminué, facture émise ; le paiement est enregistré à la caisse quand il est reçu. */
export async function directSale(actor: Actor, itemsRaw: unknown, customerName?: string, patientId?: string, opts: { allergyOverride?: boolean } = {}) {
  assertCan(actor, "pharmacy", "create");
  const items = parse(z.array(z.object({ productId: z.string(), quantity: qty })).min(1, "Le panier est vide."), itemsRaw);
  const products = await db.product.findMany({ where: { id: { in: items.map((i) => i.productId) }, active: true } });
  if (products.length !== new Set(items.map((i) => i.productId)).size) throw new ValidationError("Un produit du panier n'est plus disponible.");
  if (patientId && !opts.allergyOverride) {
    const conflicts = await allergyConflicts(patientId, products.map((p) => p.name));
    if (conflicts.length) throw new ValidationError(allergyMessage(conflicts));
  }
  return db.$transaction((tx) => saleTx(tx, actor, items, products, customerName, patientId));
}

async function saleTx(tx: Tx, actor: Actor, items: { productId: string; quantity: number }[], products: Awaited<ReturnType<typeof db.product.findMany>>, customerName?: string, patientId?: string, label = "Vente à la pharmacie") {
  const currencies = new Set(products.map((p) => p.currency));
  if (currencies.size > 1) throw new ValidationError("Le panier mélange USD et CDF : faites une vente par devise.");
  const currency = [...currencies][0] as Currency;
  const y = new Date().getUTCFullYear();
  {
    const lines = items.map((i) => { const p = products.find((x) => x.id === i.productId)!; return { ...i, product: p, total: p.price.mul(i.quantity) }; });
    const total = lines.reduce((s, l) => s.add(l.total), new Prisma.Decimal(0));
    const sale = await tx.sale.create({ data: {
      number: `VTE-${y}-${String(await nextNumber(`VTE-${y}`, tx)).padStart(5, "0")}`, sellerId: actor.userId, customerName: customerName?.trim() || null, patientId: patientId || null, currency, total,
      items: { create: lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitPrice: l.product.price, total: l.total })) },
    } });
    for (const l of lines) {
      const r = await move(tx, { productId: l.productId, delta: -l.quantity, type: "SALE", userId: actor.userId, saleId: sale.id, patientId: patientId || null });
      await lowStockAlert(tx, l.productId, r, actor.userId);
    }
    const invoice = await tx.invoice.create({ data: {
      number: `FAC-${y}-${String(await nextNumber(`FAC-${y}`, tx)).padStart(5, "0")}`, type: "DIRECT_SALE", saleId: sale.id, patientId: patientId || null,
      currency, subtotal: total, total, status: "ISSUED", issuedAt: new Date(), issuedById: actor.userId,
    } });
    if (patientId) await addTimelineEntry(tx, { patientId, type: "DISPENSATION", summary: `${label} : ${lines.map((l) => `${l.product.name} × ${l.quantity}`).join(", ")} — facture ${invoice.number}`, refType: "Sale", refId: sale.id, actor, department: "Pharmacie" });
    await audit(actor, { action: "SALE", module: "pharmacy", entityType: "Sale", entityId: sale.id, details: { total: total.toString(), currency, invoice: invoice.number } }, tx);
    return { sale, invoice, lines };
  }
}

// ── Ordonnances → pharmacie (§7) ──
export const PRESCRIPTION_STATUS = { PENDING: "En attente", PARTIAL: "Délivrée en partie", DISPENSED: "Délivrée", CANCELLED: "Annulée" } as const;

/** File de la pharmacie : ordonnances signées à délivrer (le diagnostic n'est pas transmis). */
export async function prescriptionQueue(actor: Actor, opts: { status?: "open" | "all"; take?: number } = {}) {
  assertCan(actor, "pharmacy", "view");
  const rows = await db.prescription.findMany({
    where: { ...(opts.status === "all" ? {} : { status: { in: ["PENDING", "PARTIAL"] } }), OR: [{ consultationId: null }, { consultation: { status: "SIGNED" } }] },
    orderBy: { createdAt: opts.status === "all" ? "desc" : "asc" }, take: Math.min(opts.take ?? 100, 300),
    include: { items: { include: { product: true } }, patient: { include: { allergies: { where: { removedAt: null } } } } },
  });
  const prescribers = await db.employee.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.prescriberId))] } }, select: { id: true, firstName: true, lastName: true } });
  const dr = Object.fromEntries(prescribers.map((e) => [e.id, `Dr ${e.lastName.toUpperCase()} ${e.firstName}`]));
  return rows.map((r) => ({ ...r, prescriberName: dr[r.prescriberId] ?? "—" }));
}

const dispenseInput = z.object({
  lines: z.array(z.object({ itemId: z.string().min(1), productId: z.string().min(1, "Choisissez le produit délivré."), quantity: qty })).min(1, "Indiquez au moins un médicament à délivrer."),
  allergyOverride: z.coerce.boolean().default(false), pay: z.coerce.boolean().default(false),
});

/**
 * Délivrance (totale ou partielle) d'une ordonnance : sortie de stock FEFO, facture de vente à la pharmacie,
 * encaissement immédiat à la petite caisse pharmacie si demandé (§8 : les médicaments se paient à la délivrance).
 */
export async function dispensePrescription(actor: Actor, prescriptionId: string, raw: unknown) {
  assertCan(actor, "pharmacy", "create");
  const d = parse(dispenseInput, raw);
  const rx = await db.prescription.findUnique({ where: { id: prescriptionId }, include: { items: true, consultation: { select: { status: true } } } });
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
  const result = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Prescription" WHERE id = ${prescriptionId} FOR UPDATE`;
    // §8 : patient pris en charge par une entreprise (bon sur le passage en cours) : rien à payer, frais portés au relevé
    const visit = await tx.visit.findFirst({ where: { patientId: rx.patientId, status: { in: ["WAITING", "ORIENTED", "IN_CONSULTATION", "ADMITTED"] } }, orderBy: { arrivedAt: "desc" } });
    const cover = visit ? await coverageOf(tx, { visitId: visit.id }) : null;
    const sale = cover ? await coveredDispense(tx, actor, [...byProduct], products, rx.patientId, visit!.id, cover) : await saleTx(tx, actor, [...byProduct].map(([productId, quantity]) => ({ productId, quantity })), products, undefined, rx.patientId, "Ordonnance délivrée");
    for (const l of d.lines) await tx.prescriptionItem.update({ where: { id: l.itemId }, data: { dispensedQty: { increment: l.quantity }, productId: l.productId } });
    const items = await tx.prescriptionItem.findMany({ where: { prescriptionId } });
    const complete = items.every((i) => (i.quantity ? i.dispensedQty >= i.quantity : i.dispensedQty > 0));
    await tx.prescription.update({ where: { id: prescriptionId }, data: { status: complete ? "DISPENSED" : "PARTIAL", dispensedAt: complete ? new Date() : null } });
    await audit(actor, { action: "DISPENSE", module: "pharmacy", entityType: "Prescription", entityId: prescriptionId, details: { sale: sale.sale?.number ?? null, invoice: sale.invoice?.number ?? null, company: cover?.company.code ?? null, complete, allergyOverride: d.allergyOverride } }, tx);
    return { ...sale, complete, coveredBy: cover?.company.name ?? null };
  });
  const payment = d.pay && result.invoice ? await recordPayment(actor, result.invoice.id, { amount: result.invoice.total.toString(), currency: result.invoice.currency }) : null;
  return { ...result, payment };
}

/** Délivrance prise en charge : sortie de stock FEFO + prestation au nom de l'entreprise (relevé mensuel), sans facture patient. */
async function coveredDispense(tx: Tx, actor: Actor, lines: [string, number][], products: Awaited<ReturnType<typeof db.product.findMany>>, patientId: string, visitId: string, cover: NonNullable<Awaited<ReturnType<typeof coverageOf>>>) {
  for (const [productId, quantity] of lines) {
    const p = products.find((x) => x.id === productId)!;
    const charge = await tx.charge.create({ data: { patientId, visitId, source: "PRODUCT", sourceId: p.id, productId: p.id, description: p.name, quantity, unitPrice: p.price, currency: p.currency, total: p.price.mul(quantity), companyId: cover.companyId, voucherId: cover.id, createdById: actor.userId } });
    const r = await move(tx, { productId: p.id, delta: -quantity, type: "PATIENT_CONSUMPTION", reason: `Ordonnance — prise en charge ${cover.company.name}`, userId: actor.userId, patientId, chargeId: charge.id });
    await lowStockAlert(tx, p.id, r, actor.userId);
  }
  await addTimelineEntry(tx, { patientId, type: "DISPENSATION", summary: `Ordonnance délivrée (prise en charge ${cover.company.name}, bon ${cover.voucherNumber}) : ${lines.map(([id, q]) => `${products.find((x) => x.id === id)!.name} × ${q}`).join(", ")}`, refType: "Prescription", refId: visitId, actor, visitId, department: "Pharmacie" });
  return { sale: null, invoice: null, lines: [] };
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
 * Cas 2 — consommation pendant les soins : sortie de stock + montant ajouté au compte du patient
 * (facturé avec ses autres prestations, ce n'est PAS une vente déjà payée).
 */
export async function consumeForPatient(actor: Actor, raw: { patientId: string; productId: string; quantity: unknown; departmentId?: string; reason?: string }) {
  if (!can(actor, "pharmacy", "create") && !can(actor, "hospitalization", "update")) throw new ForbiddenError();
  const q = parse(qty, raw.quantity);
  const patient = await db.patient.findUnique({ where: { id: raw.patientId } });
  if (!patient) throw new ValidationError("Patient introuvable.", "patientId");
  const product = await db.product.findUnique({ where: { id: raw.productId } });
  if (!product?.active) throw new ValidationError("Produit introuvable.", "productId");
  const [visit, admission] = await Promise.all([
    db.visit.findFirst({ where: { patientId: patient.id, status: { in: ["WAITING", "ORIENTED", "IN_CONSULTATION", "ADMITTED"] } } }),
    db.admission.findFirst({ where: { patientId: patient.id, status: "ACTIVE" } }),
  ]);
  return db.$transaction(async (tx) => {
    const total = product.price.mul(q);
    const charge = await tx.charge.create({ data: {
      patientId: patient.id, visitId: visit?.id ?? admission?.visitId ?? null, admissionId: admission?.id ?? null, source: "PRODUCT", sourceId: product.id, productId: product.id,
      departmentId: raw.departmentId || null, description: product.name, quantity: q, unitPrice: product.price, currency: product.currency, total, createdById: actor.userId,
    } });
    const r = await move(tx, { productId: product.id, delta: -q, type: "PATIENT_CONSUMPTION", reason: raw.reason?.trim() || null, userId: actor.userId, patientId: patient.id, chargeId: charge.id, departmentId: raw.departmentId || null });
    await lowStockAlert(tx, product.id, r, actor.userId);
    await addTimelineEntry(tx, { patientId: patient.id, type: "DISPENSATION", summary: `Délivré : ${product.name} × ${q}${raw.reason?.trim() ? ` — ${raw.reason.trim().slice(0, 120)}` : ""}`, refType: "StockMovement", refId: r.movement.id, actor, visitId: visit?.id ?? admission?.visitId ?? null, admissionId: admission?.id ?? null, department: "Pharmacie" });
    await audit(actor, { action: "CONSUME", module: "pharmacy", entityType: "StockMovement", entityId: r.movement.id, details: { patientId: patient.id, product: product.name, quantity: q, total: total.toString() } }, tx);
    return { movement: r.movement, charge };
  });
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
