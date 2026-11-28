// Rapports du cahier des charges (§11) : PDF générés par le serveur (donc aussi hors ligne en production) avec en-tête,
// période, date de génération et nom de l'auteur ; les mêmes données en CSV pour Excel.
// Chaque rôle n'exporte que les rapports de son service ; le directeur les exporte tous.
import { Prisma, type CashRegister, type Currency } from "@prisma/client";
import { db } from "../db";
import { can, ForbiddenError, ValidationError, type Actor } from "../auth/actor";
import { createPdf, paragraph, section, table } from "../pdf";
import { audit } from "./audit";
import { documentNumber, storeDocument } from "./documents";
import { fmtMoney } from "./billing";
import { canUseRegister, categoryLabel, REGISTER_LABEL, REGISTERS } from "./cash";
import { BLOOD_GROUP, displayName } from "./patients";
import { buildReport, LABELS } from "./reports";
import { companyStatement } from "./companies";
import { getTimeline, TIMELINE_LABEL } from "./timeline";
import { nightsBetween } from "./hospitalization";
import { BLOOD_COMPONENT } from "./blood-bank";
import { FLAG_LABEL } from "./laboratory";

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const day = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Africa/Lubumbashi" });
const dt = (d: Date | null | undefined) => (d ? d.toLocaleString("fr-FR", { timeZone: "Africa/Lubumbashi", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const m = (v: Prisma.Decimal.Value, c: string) => fmtMoney(v, c as Currency);

export type Table = { title?: string; columns: string[]; rows: string[][]; widths?: number[]; align?: ("left" | "right")[] };
export type Report = { title: string; subtitle: string; tables: Table[]; notes?: string[] };
export type Params = { from: Date; to: Date; register?: CashRegister; companyId?: string; patientId?: string };

type Def = { label: string; needs?: ("register" | "company" | "patient")[]; allowed: (a: Actor) => boolean; build: (a: Actor, p: Params) => Promise<Report> };

const period = (p: Params) => `Du ${day(p.from)} au ${day(new Date(p.to.getTime() - 1))}`;
const W = (n: number) => Array(n).fill(Math.floor(495 / n));

// ── 1. Rapport de caisse journalier (clôture), pour chaque caisse ──
async function cashDay(_a: Actor, p: Params): Promise<Report> {
  const register = p.register ?? "MAIN";
  const sessions = await db.cashSession.findMany({ where: { register, openedAt: { gte: p.from, lt: p.to } }, orderBy: { openedAt: "asc" }, include: { operations: true } });
  const tables: Table[] = [];
  for (const s of sessions) {
    const byCat = new Map<string, { type: string; method: string; amount: Prisma.Decimal; n: number }>();
    for (const o of s.operations) {
      const k = `${o.type}:${o.category}:${o.method}`;
      const cur = byCat.get(k) ?? { type: o.type, method: o.method, amount: D(0), n: 0 };
      cur.amount = cur.amount.add(o.amount); cur.n++; byCat.set(k, cur);
    }
    tables.push({ title: `Session ${s.currency} — ouverte ${dt(s.openedAt)}${s.closedAt ? `, clôturée ${dt(s.closedAt)}` : " (encore ouverte)"}`, columns: ["Mouvement", "Catégorie", "Mode", "Nombre", "Montant"], widths: [70, 170, 85, 60, 110], align: ["left", "left", "left", "right", "right"],
      rows: [...[...byCat.entries()].map(([k, v]) => [v.type === "IN" ? "Entrée" : "Sortie", categoryLabel(k.split(":")[1]), v.method === "cash" ? "Espèces" : v.method === "mobile" ? "Mobile money" : "Virement", String(v.n), m(v.amount, s.currency)]),
        ["", "Fond d'ouverture", "", "", m(s.openingFloat, s.currency)], ["", "Solde attendu", "", "", s.expectedAmount ? m(s.expectedAmount, s.currency) : "—"], ["", "Compté", "", "", s.countedAmount ? m(s.countedAmount, s.currency) : "—"], ["", "Écart", "", "", s.difference ? m(s.difference, s.currency) : "—"]] });
  }
  const transfers = await db.cashTransfer.findMany({ where: { sentAt: { gte: p.from, lt: p.to }, ...(register === "MAIN" ? {} : { fromRegister: register }) }, orderBy: { sentAt: "asc" } });
  if (transfers.length) tables.push({ title: register === "MAIN" ? "Versements des petites caisses" : "Versements à la grande caisse", columns: ["N°", "De", "Annoncé", "Reçu", "Écart"], align: ["left", "left", "right", "right", "right"], widths: [90, 155, 85, 85, 80],
    rows: transfers.map((t) => [t.number, REGISTER_LABEL[t.fromRegister], m(t.amount, t.currency), t.receivedAmount ? m(t.receivedAmount, t.currency) : "à confirmer", t.difference ? m(t.difference, t.currency) : "—"]) });
  return { title: `Rapport de caisse — ${REGISTER_LABEL[register]}`, subtitle: period(p), tables, notes: sessions.length ? [] : ["Aucune session de caisse sur la période."] };
}

// ── 2. Livre de caisse sur une période (grande caisse) ──
async function cashBook(_a: Actor, p: Params): Promise<Report> {
  const register = p.register ?? "MAIN";
  const ops = await db.cashOperation.findMany({ where: { register, createdAt: { gte: p.from, lt: p.to } }, orderBy: { createdAt: "asc" } });
  const tables: Table[] = [];
  for (const c of ["USD", "CDF"] as const) {
    const list = ops.filter((o) => o.currency === c);
    if (!list.length) continue;
    const before = await db.cashOperation.groupBy({ by: ["type"], where: { register, currency: c, createdAt: { lt: p.from } }, _sum: { amount: true } });
    let bal = (before.find((b) => b.type === "IN")?._sum.amount ?? D(0)).sub(before.find((b) => b.type === "OUT")?._sum.amount ?? D(0));
    const rows = [["", "Report (mouvements antérieurs)", "", "", m(bal, c)]];
    for (const o of list) { bal = o.type === "IN" ? bal.add(o.amount) : bal.sub(o.amount); rows.push([dt(o.createdAt), `${o.number} — ${o.description ?? categoryLabel(o.category)}`.slice(0, 90), o.type === "IN" ? m(o.amount, c) : "", o.type === "OUT" ? m(o.amount, c) : "", m(bal, c)]); }
    tables.push({ title: `Livre de caisse ${c}`, columns: ["Date", "Libellé", "Entrée", "Sortie", "Solde"], widths: [80, 195, 75, 75, 70], align: ["left", "left", "right", "right", "right"], rows });
  }
  return { title: `Livre de caisse — ${REGISTER_LABEL[register]}`, subtitle: period(p), tables, notes: tables.length ? ["Solde = report + entrées − sorties (hors fonds de caisse d'ouverture)."] : ["Aucun mouvement sur la période."] };
}

// ── 3. Rapport financier mensuel : recettes par service, dépenses par catégorie, résultat ──
const SOURCE: Record<string, string> = { CONSULTATION: "Consultations", LAB: "Laboratoire", PRODUCT: "Pharmacie (soins)", HOSPITALIZATION: "Hospitalisation", SERVICE: "Soins et actes", SALE: "Pharmacie" };
export async function revenueByService(from: Date, to: Date) {
  // Chaque paiement est réparti entre les services de sa facture, au prorata des lignes.
  const pays = await db.payment.findMany({ where: { receivedAt: { gte: from, lt: to } }, include: { invoice: { include: { charges: { where: { status: "ACTIVE" } }, sale: true } } } });
  const out: Record<string, Record<string, Prisma.Decimal>> = {};
  const add = (svc: string, c: string, v: Prisma.Decimal) => { out[svc] ??= {}; out[svc][c] = (out[svc][c] ?? D(0)).add(v); };
  for (const p of pays) {
    if (p.invoice.sale || !p.invoice.charges.length) { add(p.invoice.sale ? "Pharmacie" : "Autres", p.currency, p.amount); continue; }
    const tot = p.invoice.charges.reduce((a, c) => a.add(c.amountInInvoiceCcy ?? c.total), D(0));
    for (const c of p.invoice.charges) add(SOURCE[c.source] ?? c.source, p.currency, tot.isZero() ? D(0) : p.amount.mul(c.amountInInvoiceCcy ?? c.total).div(tot).toDecimalPlaces(2));
  }
  return out;
}
async function financial(_a: Actor, p: Params): Promise<Report> {
  const rev = await revenueByService(p.from, p.to);
  const exp = await db.expense.findMany({ where: { status: "PAID", paidAt: { gte: p.from, lt: p.to } }, include: { category: true } });
  const byCat: Record<string, Record<string, Prisma.Decimal>> = {};
  for (const e of exp) { byCat[e.category.name] ??= {}; byCat[e.category.name][e.currency] = (byCat[e.category.name][e.currency] ?? D(0)).add(e.amount); }
  const tot = (r: Record<string, Record<string, Prisma.Decimal>>, c: string) => Object.values(r).reduce((a, x) => a.add(x[c] ?? 0), D(0));
  return { title: "Rapport financier", subtitle: period(p), tables: [
    { title: "Recettes par service (encaissements)", columns: ["Service", "USD", "CDF"], widths: [255, 120, 120], align: ["left", "right", "right"], rows: [...Object.entries(rev).map(([k, v]) => [k, m(v.USD ?? 0, "USD"), m(v.CDF ?? 0, "CDF")]), ["Total", m(tot(rev, "USD"), "USD"), m(tot(rev, "CDF"), "CDF")]] },
    { title: "Dépenses payées par catégorie", columns: ["Catégorie", "USD", "CDF"], widths: [255, 120, 120], align: ["left", "right", "right"], rows: [...Object.entries(byCat).map(([k, v]) => [k, m(v.USD ?? 0, "USD"), m(v.CDF ?? 0, "CDF")]), ["Total", m(tot(byCat, "USD"), "USD"), m(tot(byCat, "CDF"), "CDF")]] },
    { title: "Résultat (recettes − dépenses)", columns: ["Devise", "Recettes", "Dépenses", "Résultat"], widths: [90, 135, 135, 135], align: ["left", "right", "right", "right"], rows: (["USD", "CDF"] as const).map((c) => [c, m(tot(rev, c), c), m(tot(byCat, c), c), m(tot(rev, c).sub(tot(byCat, c)), c)]) },
  ], notes: ["Les apports de fonds et les versements entre caisses ne sont ni des recettes ni des dépenses."] };
}

// ── 4. Rapport d'activité ──
async function activity(a: Actor, p: Params): Promise<Report> {
  const r = await buildReport(a, { from: p.from, to: p.to });
  const old = await db.visit.findMany({ where: { arrivedAt: { gte: p.from, lt: p.to }, status: { not: "CANCELLED" } }, select: { patientId: true, patient: { select: { createdAt: true } } }, distinct: ["patientId"] });
  const known = old.filter((v) => v.patient.createdAt < p.from).length;
  const [prescriptions, labs] = await Promise.all([db.prescription.count({ where: { createdAt: { gte: p.from, lt: p.to }, status: { not: "CANCELLED" } } }), db.labRequestItem.count({ where: { labRequest: { requestedAt: { gte: p.from, lt: p.to }, status: { not: "CANCELLED" } } } })]);
  const discharges = await db.admission.count({ where: { dischargedAt: { gte: p.from, lt: p.to } } });
  return { title: "Rapport d'activité", subtitle: period(p), tables: [
    { title: "Patients et passages", columns: ["Indicateur", "Valeur"], widths: [345, 150], align: ["left", "right"], rows: [["Patients reçus (différents)", String(old.length)], ["dont nouveaux dossiers", String(r.medical.newPatients)], ["dont anciens patients", String(known)], ["Passages", String(r.medical.visits)], ["Consultations", String(r.medical.consultations)], ["Ordonnances", String(prescriptions)], ["Analyses demandées", String(labs)], ...Object.entries(r.medical.admissions).map(([k, v]) => [`Admissions — ${LABELS.ADM[k] ?? k}`, String(v)]), ["Sorties", String(discharges)], ["Accouchements", String(r.medical.deliveries)]] },
    { title: "Consultations par médecin", columns: ["Médecin", "Consultations"], widths: [345, 150], align: ["left", "right"], rows: r.medical.byDoctor.map((x) => [x.name, String(x.count)]) },
    { title: "Consultations par spécialité", columns: ["Spécialité", "Consultations"], widths: [345, 150], align: ["left", "right"], rows: r.medical.bySpecialty.map((x) => [x.name, String(x.count)]) },
  ] };
}

// ── 5. Rapport de pharmacie : état et valeur du stock, mouvements, péremptions ──
async function pharmacy(_a: Actor, p: Params): Promise<Report> {
  const products = await db.product.findMany({ where: { active: true }, orderBy: { name: "asc" }, include: { lots: { where: { quantityOnHand: { gt: 0 } } } } });
  const mv = await db.stockMovement.groupBy({ by: ["type"], where: { at: { gte: p.from, lt: p.to } }, _count: { _all: true }, _sum: { quantity: true } });
  const limit = new Date(Date.now() + 30 * 86400e3);
  const exp = products.flatMap((x) => x.lots.filter((l) => l.expiryDate && l.expiryDate <= limit).map((l) => ({ x, l })));
  return { title: "Rapport de pharmacie", subtitle: period(p), tables: [
    { title: "État et valeur du stock", columns: ["Produit", "Stock", "Seuil", "Valeur (achat)", "Valeur (vente)"], widths: [175, 60, 55, 105, 100], align: ["left", "right", "right", "right", "right"],
      rows: products.map((x) => { const buy = x.lots.reduce((a, l) => a.add((l.purchasePrice ?? D(0)).mul(l.quantityOnHand)), D(0)); return [x.name, `${x.quantityOnHand}${x.quantityOnHand <= x.minStockLevel ? " ⚠" : ""}`, String(x.minStockLevel), m(buy, x.currency), m(x.price.mul(x.quantityOnHand), x.currency)]; }) },
    { title: "Mouvements de la période", columns: ["Type", "Nombre", "Unités"], widths: [255, 120, 120], align: ["left", "right", "right"], rows: mv.map((x) => [LABELS.MV[x.type] ?? x.type, String(x._count._all), String(Math.abs(x._sum.quantity ?? 0))]) },
    { title: "Péremptions (lots périmés ou qui périment sous 30 jours)", columns: ["Produit", "Lot", "Quantité", "Péremption"], widths: [190, 110, 85, 110], align: ["left", "left", "right", "left"], rows: exp.map(({ x, l }) => [x.name, l.lotNumber, String(l.quantityOnHand), day(l.expiryDate!)]) },
  ] };
}

// ── 6. Rapport de laboratoire : analyses par catégorie, résultats critiques ──
async function laboratory(_a: Actor, p: Params): Promise<Report> {
  const items = await db.labRequestItem.findMany({ where: { labRequest: { requestedAt: { gte: p.from, lt: p.to }, status: { not: "CANCELLED" } } }, include: { labTest: true, labRequest: { include: { patient: true } } } });
  const byCat = new Map<string, { n: number; abnormal: number; critical: number }>();
  for (const i of items) { const k = i.labTest.category ?? "Sans catégorie"; const c = byCat.get(k) ?? { n: 0, abnormal: 0, critical: 0 }; c.n++; if (i.interpretation === "ABNORMAL") c.abnormal++; if (i.interpretation === "CRITICAL") c.critical++; byCat.set(k, c); }
  const crit = items.filter((i) => i.interpretation === "CRITICAL");
  const blood = await db.bloodUnit.findMany({ where: { OR: [{ receivedAt: { gte: p.from, lt: p.to } }, { transfusedAt: { gte: p.from, lt: p.to } }, { discardedAt: { gte: p.from, lt: p.to } }] } });
  return { title: "Rapport de laboratoire", subtitle: period(p), tables: [
    { title: "Analyses par catégorie", columns: ["Catégorie", "Analyses", "Anormales", "Critiques"], widths: [195, 100, 100, 100], align: ["left", "right", "right", "right"], rows: [...byCat.entries()].map(([k, v]) => [k, String(v.n), String(v.abnormal), String(v.critical)]) },
    { title: "Résultats critiques", columns: ["Date", "Demande", "Patient", "Analyse", "Résultat"], widths: [70, 85, 120, 120, 100], align: ["left", "left", "left", "left", "left"], rows: crit.map((i) => [day(i.enteredAt ?? i.labRequest.requestedAt), i.labRequest.number, displayName(i.labRequest.patient), i.labTest.name, `${i.resultValue ?? ""} ${FLAG_LABEL[i.flag as keyof typeof FLAG_LABEL] ?? ""}`]) },
    { title: "Banque de sang (mouvements)", columns: ["Poche", "Groupe", "Produit", "Mouvement"], widths: [110, 70, 165, 150], align: ["left", "left", "left", "left"], rows: blood.map((b) => [b.number, BLOOD_GROUP[b.bloodGroup], BLOOD_COMPONENT[b.component], b.status === "TRANSFUSED" ? `Transfusée ${dt(b.transfusedAt)}` : b.status === "DISCARDED" ? `Écartée ${dt(b.discardedAt)}` : `Reçue ${dt(b.receivedAt)}`]) },
  ] };
}

// ── 7. Rapport d'occupation des lits ──
export async function bedOccupancy(from: Date, to: Date) {
  const rooms = await db.room.findMany({ where: { active: true }, orderBy: { code: "asc" }, include: { beds: { include: { assignments: { where: { startAt: { lt: to }, OR: [{ endAt: null }, { endAt: { gt: from } }] } } } } } });
  const span = Math.max(1, nightsBetween(from, to));
  return rooms.map((r) => {
    const beds = r.beds.filter((b) => b.status !== "OUT_OF_SERVICE").length;
    const nights = r.beds.reduce((a, b) => a + b.assignments.reduce((x, s) => x + nightsBetween(s.startAt < from ? from : s.startAt, !s.endAt || s.endAt > to ? (to > new Date() ? new Date() : to) : s.endAt), 0), 0);
    return { room: r, beds, nights, capacity: beds * span, rate: beds ? Math.min(100, Math.round((nights / (beds * span)) * 100)) : 0 };
  });
}
async function occupancy(_a: Actor, p: Params): Promise<Report> {
  const rows = await bedOccupancy(p.from, p.to);
  const [adm, dis] = await Promise.all([db.admission.count({ where: { admittedAt: { gte: p.from, lt: p.to } } }), db.admission.count({ where: { dischargedAt: { gte: p.from, lt: p.to } } })]);
  const n = rows.reduce((a, r) => a + r.nights, 0), cap = rows.reduce((a, r) => a + r.capacity, 0);
  return { title: "Rapport d'occupation des lits", subtitle: period(p), tables: [
    { title: "Par chambre", columns: ["Chambre", "Lits", "Nuits occupées", "Capacité", "Taux"], widths: [175, 60, 100, 80, 80], align: ["left", "right", "right", "right", "right"], rows: [...rows.map((r) => [`${r.room.code} — ${r.room.name}`, String(r.beds), String(r.nights), String(r.capacity), `${r.rate} %`]), ["Total", String(rows.reduce((a, r) => a + r.beds, 0)), String(n), String(cap), `${cap ? Math.round((n / cap) * 100) : 0} %`]] },
    { title: "Mouvements", columns: ["Indicateur", "Valeur"], widths: [345, 150], align: ["left", "right"], rows: [["Admissions", String(adm)], ["Sorties", String(dis)]] },
  ] };
}

// ── 8. Relevé mensuel par entreprise sous convention ──
async function companyReport(a: Actor, p: Params): Promise<Report> {
  if (!p.companyId) throw new ValidationError("Choisissez l'entreprise.", "entreprise");
  const per = new Date(p.to.getTime() - 1 + 2 * 3600e3).toISOString().slice(0, 7);
  const { company, charges } = await companyStatement(a, p.companyId, per);
  const invs = await db.invoice.findMany({ where: { companyId: company.id, issuedAt: { gte: p.from, lt: p.to } }, include: { charges: { include: { patient: true } } } });
  const billed = invs.flatMap((i) => i.charges.map((c) => ({ c, inv: i.number })));
  return { title: `Relevé — ${company.name}`, subtitle: period(p), tables: [
    { title: "Prestations relevées sur la période", columns: ["Date", "Patient", "Prestation", "Relevé", "Montant"], widths: [65, 120, 160, 75, 75], align: ["left", "left", "left", "left", "right"], rows: billed.map(({ c, inv }) => [day(c.createdAt), c.patient ? displayName(c.patient) : "—", c.description, inv, m(c.total, c.currency)]) },
    { title: "Prestations prises en charge, pas encore relevées", columns: ["Date", "Patient", "Bon", "Prestation", "Montant"], widths: [65, 120, 75, 160, 75], align: ["left", "left", "left", "left", "right"], rows: charges.map((c) => [day(c.createdAt), c.patient ? displayName(c.patient) : "—", c.voucherNumber, c.description, m(c.total, c.currency)]) },
    { title: "Relevés émis", columns: ["N°", "Période", "Total", "Payé", "Reste"], widths: [100, 75, 105, 105, 110], align: ["left", "left", "right", "right", "right"], rows: invs.map((i) => [i.number, i.period ?? "", m(i.total, i.currency), m(i.amountPaid, i.currency), m(i.total.sub(i.amountPaid), i.currency)]) },
  ] };
}

// ── 9. Cahier d'un patient sur une période (filtré selon le rôle) ──
async function patientBook(a: Actor, p: Params): Promise<Report> {
  if (!p.patientId) throw new ValidationError("Choisissez le patient.", "patient");
  const pt = await db.patient.findUnique({ where: { id: p.patientId } });
  if (!pt) throw new ValidationError("Patient introuvable.", "patient");
  const entries = await getTimeline(a, pt.id, { from: p.from, to: p.to, take: 2000 });
  return { title: `Cahier du patient — ${displayName(pt)}`, subtitle: `${pt.patientNumber} · ${period(p)}`, tables: [
    { columns: ["Date", "Type", "Résumé", "Auteur"], widths: [80, 75, 245, 95], align: ["left", "left", "left", "left"], rows: [...entries].reverse().map((e) => [dt(e.at), TIMELINE_LABEL[e.type], e.summary, e.authorName ?? "—"]) },
  ], notes: ["Seules les entrées que votre rôle peut lire figurent dans ce document."] };
}

const finance = (a: Actor) => can(a, "finance", "view");
export const REPORTS: Record<string, Def> = {
  "caisse-jour": { label: "Rapport de caisse journalier (clôture)", needs: ["register"], allowed: (a) => finance(a) || REGISTERS.some((r) => canUseRegister(a, r)), build: cashDay },
  "livre-caisse": { label: "Livre de caisse sur une période", needs: ["register"], allowed: (a) => finance(a) || canUseRegister(a, "MAIN"), build: cashBook },
  financier: { label: "Rapport financier : recettes par service, dépenses, résultat", allowed: finance, build: financial },
  activite: { label: "Rapport d'activité", allowed: (a) => can(a, "reports", "view"), build: activity },
  pharmacie: { label: "Rapport de pharmacie : stock, mouvements, péremptions", allowed: (a) => can(a, "pharmacy", "view") || finance(a), build: pharmacy },
  laboratoire: { label: "Rapport de laboratoire : analyses, résultats critiques, banque de sang", allowed: (a) => can(a, "laboratory", "view"), build: laboratory },
  occupation: { label: "Rapport d'occupation des lits", allowed: (a) => can(a, "hospitalization", "view"), build: occupancy },
  entreprise: { label: "Relevé mensuel par entreprise sous convention", needs: ["company"], allowed: (a) => can(a, "billing", "update") || can(a, "cash", "update") || finance(a), build: companyReport },
  "cahier-patient": { label: "Cahier d'un patient sur une période", needs: ["patient"], allowed: (a) => can(a, "patients", "view"), build: patientBook },
};
export const reportsFor = (a: Actor) => Object.entries(REPORTS).filter(([, d]) => d.allowed(a)).map(([key, d]) => ({ key, label: d.label, needs: d.needs ?? [] }));

export async function runReport(actor: Actor, key: string, p: Params) {
  const def = REPORTS[key];
  if (!def) throw new ValidationError("Rapport inconnu.");
  if (!def.allowed(actor)) throw new ForbiddenError("Ce rapport n'appartient pas à votre service.");
  if (def.needs?.includes("register") && p.register && !(can(actor, "finance", "view") || canUseRegister(actor, p.register))) throw new ForbiddenError("Vous ne tenez pas cette caisse.");
  return def.build(actor, p);
}

/** PDF : en-tête CMD Pro, période, date de génération et auteur ; archivé dans les documents. */
export async function reportPdf(actor: Actor, key: string, p: Params) {
  const r = await runReport(actor, key, p);
  const number = await documentNumber("REPORT");
  const pdf = await createPdf({ title: r.title, reference: number, date: new Date(), subtitle: `${r.subtitle} — généré le ${dt(new Date())} par ${actor.displayName}` }, (doc) => {
    for (const t of r.tables) {
      if (t.title) section(doc, t.title);
      if (!t.rows.length) { paragraph(doc, "Aucune donnée."); continue; }
      table(doc, t.columns, t.widths ?? W(t.columns.length), t.rows, t.align ?? []);
    }
    for (const n of r.notes ?? []) paragraph(doc, n);
  });
  const d = await storeDocument({ type: "REPORT", title: `${r.title} — ${r.subtitle}`.slice(0, 200), pdf, number, createdById: actor.userId, patientId: p.patientId ?? null });
  await audit(actor, { action: "EXPORT", module: "reports", entityType: "Document", entityId: d.id, details: { report: key, format: "pdf" } });
  return { pdf, number };
}

/** CSV pour Excel (séparateur « ; », UTF-8 avec BOM) : un bloc par tableau. */
export async function reportCsv(actor: Actor, key: string, p: Params) {
  const r = await runReport(actor, key, p);
  const q = (v: string) => (/[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [q(r.title), q(r.subtitle), q(`Généré le ${dt(new Date())} par ${actor.displayName}`), ""];
  for (const t of r.tables) { if (t.title) lines.push(q(t.title)); lines.push(t.columns.map(q).join(";")); for (const row of t.rows) lines.push(row.map((c) => q(c.replace(/\n/g, " "))).join(";")); lines.push(""); }
  await audit(actor, { action: "EXPORT", module: "reports", entityType: "Report", entityId: key, details: { report: key, format: "csv" } });
  return "﻿" + lines.join("\r\n");
}
