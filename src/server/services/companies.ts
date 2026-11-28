// Conventions d'entreprise (cahier des charges §8).
// - Une entreprise partenaire a une convention pour ses employés (et ayants droit).
// - Le patient présente un bon de prise en charge ; la réception enregistre l'entreprise et le numéro du bon : le patient ne paie rien.
// - Les frais du passage (consultation, analyses, soins, nuits, médicaments) sont facturés à l'entreprise : relevé mensuel PDF.
// - La grande caisse enregistre les paiements des entreprises ; le tableau de bord montre ce que chaque entreprise doit encore.
import { z } from "zod";
import { Prisma, type Currency } from "@prisma/client";
import { db, type Tx } from "../db";
import { assertCan, can, ForbiddenError, ValidationError, type Actor } from "../auth/actor";
import { setCurrentUser } from "../context";
import { createPdf, fields as pdfFields, section, table, signature, paragraph } from "../pdf";
import { audit } from "./audit";
import { documentNumber, storeDocument } from "./documents";
import { nextNumber } from "./sequences";
import { displayName } from "./patients";
import { opt, parse, req } from "./validation";
import { addTimelineEntry } from "./timeline";
import { periodBounds } from "./finance";

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const money = (v: Prisma.Decimal, c: string) => `${Number(v).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c}`;

const canManage = (a: Actor) => can(a, "billing", "update") || can(a, "settings", "update");
const canRead = (a: Actor) => can(a, "billing", "view") || can(a, "finance", "view") || can(a, "reception", "view") || can(a, "cash", "view");
/** Le relevé est émis par la facturation ou la grande caisse. */
const canBill = (a: Actor) => can(a, "billing", "update") || can(a, "cash", "update");

// ── Entreprises ──
const companyInput = z.object({ code: req("Le code", 20), name: req("Le nom", 120), contactName: opt(120), phone: opt(40), email: opt(120), address: opt(200), currency: z.enum(["USD", "CDF"]).default("USD"), notes: opt(500) });

export async function listCompanies(actor: Actor, opts: { activeOnly?: boolean } = {}) {
  if (!canRead(actor)) throw new ForbiddenError();
  return db.company.findMany({ where: opts.activeOnly ? { active: true } : {}, orderBy: { name: "asc" } });
}

export async function saveCompany(actor: Actor, raw: unknown, id?: string) {
  if (!canManage(actor)) throw new ForbiddenError("Seule la gestion des tarifs et conventions enregistre une entreprise.");
  setCurrentUser(actor.userId);
  const d = parse(companyInput, raw);
  const code = d.code.toUpperCase();
  const clash = await db.company.findFirst({ where: { code, ...(id ? { NOT: { id } } : {}) } });
  if (clash) throw new ValidationError("Ce code d'entreprise existe déjà.", "code");
  const data = { ...d, code, contactName: d.contactName ?? null, phone: d.phone ?? null, email: d.email ?? null, address: d.address ?? null, notes: d.notes ?? null };
  const c = id ? await db.company.update({ where: { id }, data }) : await db.company.create({ data });
  await audit(actor, { action: id ? "UPDATE" : "CREATE", module: "billing", entityType: "Company", entityId: c.id, details: { code, name: d.name } });
  return c;
}

export async function setCompanyActive(actor: Actor, id: string, active: boolean) {
  if (!canManage(actor)) throw new ForbiddenError();
  setCurrentUser(actor.userId);
  await db.company.update({ where: { id }, data: { active } });
  await audit(actor, { action: active ? "ACTIVATE" : "DEACTIVATE", module: "billing", entityType: "Company", entityId: id });
}

// ── Bons de prise en charge (réception) ──
const voucherInput = z.object({ companyId: req("L'entreprise", 40), voucherNumber: req("Le numéro du bon", 60), holderName: opt(120), validUntil: z.string().trim().optional().transform((v) => v || null).refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Date de validité invalide.") });

/** La réception enregistre le bon sur le passage : le patient ne paie rien de ce passage. */
export async function registerVoucher(actor: Actor, visitId: string, raw: unknown) {
  assertCan(actor, "reception", "create");
  const d = parse(voucherInput, raw);
  return db.$transaction(async (tx) => {
    const v = await tx.visit.findUnique({ where: { id: visitId } });
    if (!v) throw new ValidationError("Passage introuvable.");
    if (v.status === "CLOSED" || v.status === "CANCELLED") throw new ValidationError("Ce passage est terminé.");
    if (v.coverageVoucherId) throw new ValidationError("Un bon de prise en charge est déjà enregistré pour ce passage.");
    const company = await tx.company.findUnique({ where: { id: d.companyId } });
    if (!company?.active) throw new ValidationError("Entreprise inconnue ou convention suspendue.", "companyId");
    const until = d.validUntil ? new Date(`${d.validUntil}T00:00:00Z`) : null;
    if (until && until < new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z")) throw new ValidationError("Ce bon n'est plus valable.", "validUntil");
    const number = d.voucherNumber.toUpperCase();
    if (await tx.coverageVoucher.findUnique({ where: { companyId_voucherNumber: { companyId: company.id, voucherNumber: number } } }))
      throw new ValidationError("Ce bon a déjà été utilisé.", "voucherNumber");
    const voucher = await tx.coverageVoucher.create({ data: { companyId: company.id, voucherNumber: number, patientId: v.patientId, holderName: d.holderName ?? null, validUntil: until, registeredById: actor.userId } });
    await tx.visit.update({ where: { id: visitId }, data: { coverageVoucherId: voucher.id } });
    await applyCoverage(tx, v.patientId); // prestations déjà créées pendant ce passage
    await addTimelineEntry(tx, { patientId: v.patientId, type: "COVERAGE", summary: `Prise en charge : ${company.name} — bon ${number}${d.holderName ? ` (titulaire : ${d.holderName})` : ""}`, refType: "CoverageVoucher", refId: voucher.id, actor, visitId, department: "Réception" });
    await audit(actor, { action: "VOUCHER", module: "reception", entityType: "CoverageVoucher", entityId: voucher.id, details: { company: company.code, voucher: number } }, tx);
    return voucher;
  });
}

/** Entreprise qui prend en charge le passage (visite, ou séjour rattaché à une visite) d'un patient. */
export async function coverageOf(tx: Tx, p: { visitId?: string | null; admissionId?: string | null }) {
  let visitId = p.visitId ?? null;
  if (!visitId && p.admissionId) visitId = (await tx.admission.findUnique({ where: { id: p.admissionId }, select: { visitId: true } }))?.visitId ?? null;
  if (!visitId) return null;
  const v = await tx.visit.findUnique({ where: { id: visitId }, include: { coverageVoucher: { include: { company: true } } } });
  return v?.coverageVoucher && v.coverageVoucher.status === "ACTIVE" ? v.coverageVoucher : null;
}

/**
 * Rattache à l'entreprise les prestations non facturées des passages couverts par un bon.
 * Appelé avant toute facturation du patient et avant le contrôle de sortie : une seule règle pour tous les modules.
 */
export async function applyCoverage(tx: Tx, patientId: string) {
  const open = await tx.charge.findMany({ where: { patientId, status: "ACTIVE", invoiceId: null, companyId: null }, select: { id: true, visitId: true, admissionId: true } });
  for (const c of open) {
    const v = await coverageOf(tx, c);
    if (v) await tx.charge.update({ where: { id: c.id }, data: { companyId: v.companyId, voucherId: v.id } });
  }
}

// ── Relevé mensuel ──
/** Prestations prises en charge d'une période (par date de la prestation), pas encore portées sur un relevé. */
export async function companyStatement(actor: Actor, companyId: string, period: string) {
  if (!canRead(actor)) throw new ForbiddenError();
  const { to } = periodBounds(period);
  const company = await db.company.findUniqueOrThrow({ where: { id: companyId } });
  // les prestations non encore rattachées (passage couvert) le sont d'abord
  const patients = await db.charge.findMany({ where: { status: "ACTIVE", invoiceId: null, companyId: null, visit: { coverageVoucher: { companyId } } }, select: { patientId: true }, distinct: ["patientId"] });
  if (patients.length) await db.$transaction(async (tx) => { for (const p of patients) if (p.patientId) await applyCoverage(tx, p.patientId); });
  const charges = await db.charge.findMany({ where: { companyId, status: "ACTIVE", invoiceId: null, createdAt: { lt: to } }, orderBy: [{ createdAt: "asc" }], include: { patient: true } });
  const vouchers = await db.coverageVoucher.findMany({ where: { id: { in: [...new Set(charges.map((c) => c.voucherId).filter(Boolean) as string[])] } } });
  const vNum = Object.fromEntries(vouchers.map((v) => [v.id, v.voucherNumber]));
  return { company, charges: charges.map((c) => ({ ...c, voucherNumber: c.voucherId ? vNum[c.voucherId] ?? "—" : "—" })) };
}

/** Émet le relevé mensuel : une facture « entreprise » regroupant les prestations prises en charge, et son PDF. */
export async function issueCompanyInvoice(actor: Actor, companyId: string, period: string) {
  if (!canBill(actor)) throw new ForbiddenError("Le relevé est émis par la facturation ou la grande caisse.");
  setCurrentUser(actor.userId);
  const { charges, company } = await companyStatement(actor, companyId, period);
  if (!charges.length) throw new ValidationError(`Aucune prestation prise en charge à facturer pour ${period}.`);
  const currency = company.currency as Currency;
  const inv = await db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Charge" WHERE id IN (${Prisma.join(charges.map((c) => c.id))}) AND "invoiceId" IS NULL AND status = 'ACTIVE' FOR UPDATE`;
    if (locked.length !== charges.length) throw new ValidationError("Des prestations viennent d'être facturées : rechargez la page.");
    const needRate = charges.some((c) => c.currency !== currency);
    const rate = needRate ? (await tx.exchangeRate.findFirst({ orderBy: { effectiveAt: "desc" } }))?.rate ?? null : null;
    if (needRate && !rate) throw new ValidationError("Aucun taux de change enregistré : le directeur doit saisir le taux du jour.");
    const conv = (v: Prisma.Decimal, from: Currency) => from === currency ? v : currency === "CDF" ? v.mul(rate!) : v.div(rate!).toDecimalPlaces(2);
    const y = new Date().getUTCFullYear();
    let total = D(0);
    const created = await tx.invoice.create({ data: { number: `FAC-${y}-${String(await nextNumber(`FAC-${y}`, tx)).padStart(5, "0")}`, type: "COMPANY", companyId, period, currency, subtotal: 0, total: 0, status: "ISSUED", issuedAt: new Date(), issuedById: actor.userId, exchangeRate: rate } });
    for (const c of charges) {
      const amt = conv(c.total, c.currency);
      total = total.add(amt);
      await tx.charge.update({ where: { id: c.id }, data: { invoiceId: created.id, amountInInvoiceCcy: amt } });
    }
    await audit(actor, { action: "INVOICE", module: "billing", entityType: "Invoice", entityId: created.id, details: { company: company.code, period, total: total.toString(), currency, lines: charges.length } }, tx);
    return tx.invoice.update({ where: { id: created.id }, data: { subtotal: total, total } });
  });
  await companyStatementPdf(actor, inv.id);
  return inv;
}

/** Relevé PDF : patients, dates, bons, prestations, montants. */
export async function companyStatementPdf(actor: Actor, invoiceId: string) {
  const inv = await db.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { company: true, charges: { include: { patient: true }, orderBy: { createdAt: "asc" } } } });
  if (!inv.company) throw new ValidationError("Ce n'est pas un relevé d'entreprise.");
  const vouchers = await db.coverageVoucher.findMany({ where: { id: { in: [...new Set(inv.charges.map((c) => c.voucherId).filter(Boolean) as string[])] } } });
  const vNum = Object.fromEntries(vouchers.map((v) => [v.id, v.voucherNumber]));
  const number = await documentNumber("INVOICE");
  const c = inv.company;
  const pdf = await createPdf({ title: "Relevé mensuel — prise en charge", reference: inv.number, date: inv.issuedAt ?? new Date(), subtitle: `${c.name} — ${inv.period}` }, (doc) => {
    pdfFields(doc, [["Entreprise", c.name], ["Code", c.code], ["Contact", [c.contactName, c.phone, c.email].filter(Boolean).join(" · ") || null], ["Période", inv.period], ["Nombre de prestations", String(inv.charges.length)]]);
    section(doc, "Détail");
    table(doc, ["Date", "Patient", "Bon", "Prestation", "Montant"], [62, 120, 70, 170, 73],
      inv.charges.map((x) => [x.createdAt.toLocaleDateString("fr-FR"), x.patient ? `${displayName(x.patient)}\n${x.patient.patientNumber}` : "—", x.voucherId ? vNum[x.voucherId] ?? "—" : "—", x.description, money(x.amountInInvoiceCcy ?? x.total, inv.currency)]), ["left", "left", "left", "left", "right"]);
    section(doc, "Total");
    paragraph(doc, `Total dû : ${money(inv.total, inv.currency)}${inv.exchangeRate ? ` (taux appliqué : 1 USD = ${inv.exchangeRate.toString()} CDF)` : ""}.`);
    signature(doc, "Pour le Centre Médical Dieu est Fidélité", null);
  });
  return storeDocument({ type: "INVOICE", title: `Relevé ${c.name} ${inv.period}`, pdf, number, createdById: actor.userId, entityType: "Invoice", entityId: inv.id });
}

/** Ce que chaque entreprise doit encore : relevés non soldés + prestations prises en charge pas encore portées sur un relevé. */
export async function companyBalances(actor: Actor) {
  if (!canRead(actor)) throw new ForbiddenError();
  const [companies, invoices, pending] = await Promise.all([
    db.company.findMany({ orderBy: { name: "asc" } }),
    db.invoice.findMany({ where: { type: "COMPANY", status: { in: ["ISSUED", "PARTIALLY_PAID"] } } }),
    db.charge.groupBy({ by: ["companyId", "currency"], where: { companyId: { not: null }, invoiceId: null, status: "ACTIVE" }, _sum: { total: true }, _count: true }),
  ]);
  return companies.map((c) => {
    const inv = invoices.filter((i) => i.companyId === c.id);
    const due: Record<string, Prisma.Decimal> = {};
    for (const i of inv) due[i.currency] = (due[i.currency] ?? D(0)).add(i.total.sub(i.amountPaid));
    const notBilled: Record<string, Prisma.Decimal> = {};
    for (const p of pending.filter((x) => x.companyId === c.id)) notBilled[p.currency] = p._sum.total ?? D(0);
    return { company: c, invoicesDue: due, notYetBilled: notBilled, openInvoices: inv.length };
  });
}

export async function companyDetail(actor: Actor, id: string) {
  if (!canRead(actor)) throw new ForbiddenError();
  return db.company.findUnique({ where: { id }, include: {
    vouchers: { orderBy: { registeredAt: "desc" }, take: 100, include: { patient: true } },
    invoices: { orderBy: { issuedAt: "desc" }, take: 60 },
  } });
}
