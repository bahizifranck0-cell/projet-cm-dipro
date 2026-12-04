// Tableau de bord unique de l'hôpital (remplace « Tableau de bord » et « Tableau de bord du directeur »).
// Le Super Administrateur et le Directeur général voient tout ; les autres rôles reçoivent le même tableau,
// limité aux blocs et aux chiffres que leurs permissions autorisent. Aucune valeur n'est inventée :
// chaque chiffre vient des modules (réception, hospitalisation, caisse, finance, pharmacie, rendez-vous).
import { Prisma, type CashRegister, type Currency } from "@prisma/client";
import { db } from "../db";
import { can, type Actor } from "../auth/actor";
import { todayBounds } from "@/lib/normalize";
import { currentRate } from "./billing";
import { registersOf } from "./cash";
import { displayName } from "./patients";
import { roleDashboard, type DashCard } from "./dashboard";
import { usd } from "@/components/dashboard/format";

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const DAY = 86400e3;

export const SERVICE_PERIODS = { jour: "Aujourd'hui", semaine: "Semaine", mois: "Mois", annee: "Année" } as const;
export type ServicePeriod = keyof typeof SERVICE_PERIODS;
export const FINANCE_RANGES = { "7j": "7J", "30j": "30J", "90j": "90J", "1a": "1A" } as const;
export type FinanceRange = keyof typeof FINANCE_RANGES;
export const SERVICE_COLORS = ["#2f80f6", "#f7a12b", "#22c07a", "#a66bf0", "#4fd6c8"] as const;

export type StockLevel = "critique" | "faible" | "surveiller" | "ok";
export type ActivityKind = "patient" | "rdv" | "stock" | "caisse" | "admission";

/** Ce que le rôle peut voir sur le tableau de bord. Administrateur et Directeur : tout, à l'identique. */
export function dashboardScope(actor: Actor) {
  const full = actor.isSuperAdmin || (can(actor, "expenses", "validate") && can(actor, "reports", "view") && can(actor, "finance", "view"));
  const registers = registersOf(actor);
  const finance = full || can(actor, "finance", "view");
  const money: "all" | "registers" | null = finance ? "all" : registers.length && can(actor, "cash", "view") ? "registers" : null;
  return {
    full,
    patients: full || can(actor, "patients", "view") || can(actor, "reception", "view"),
    beds: full || can(actor, "hospitalization", "view") || can(actor, "reception", "view"),
    money,
    registers: (money === "registers" ? registers : []) as CashRegister[],
    stock: full || can(actor, "pharmacy", "view"),
    activity: {
      patient: full || can(actor, "patients", "view"),
      rdv: full || can(actor, "appointments", "view"),
      stock: full || can(actor, "pharmacy", "view"),
      caisse: full || finance || can(actor, "billing", "view") || can(actor, "cash", "view"),
      admission: full || can(actor, "hospitalization", "view"),
    } satisfies Record<ActivityKind, boolean>,
  };
}
export type DashboardScope = ReturnType<typeof dashboardScope>;

const toUsd = (rows: { currency: Currency; amount: Prisma.Decimal | null }[], rate: Prisma.Decimal | null) =>
  Number(rows.reduce((a, r) => a.add(!r.amount ? 0 : r.currency === "USD" ? r.amount : rate ? r.amount.div(rate) : 0), D(0)).toDecimalPlaces(2));

/** Entrées et sorties d'argent sur un intervalle, en équivalent USD : paiements et dépenses payées (vue complète)
 *  ou mouvements des seules caisses tenues par la personne (caissiers). */
async function flows(scope: DashboardScope, from: Date, to: Date, rate: Prisma.Decimal | null) {
  if (scope.money === "all") {
    const [p, e] = await Promise.all([
      db.payment.groupBy({ by: ["currency"], where: { receivedAt: { gte: from, lt: to } }, _sum: { amount: true } }),
      db.expense.groupBy({ by: ["currency"], where: { status: "PAID", paidAt: { gte: from, lt: to } }, _sum: { amount: true } }),
    ]);
    return { rev: toUsd(p.map((x) => ({ currency: x.currency, amount: x._sum.amount })), rate), exp: toUsd(e.map((x) => ({ currency: x.currency, amount: x._sum.amount })), rate) };
  }
  if (scope.money === "registers") {
    const ops = await db.cashOperation.groupBy({ by: ["type", "currency"], where: { register: { in: scope.registers }, createdAt: { gte: from, lt: to } }, _sum: { amount: true } });
    const of = (t: "IN" | "OUT") => toUsd(ops.filter((o) => o.type === t).map((x) => ({ currency: x.currency, amount: x._sum.amount })), rate);
    return { rev: of("IN"), exp: of("OUT") };
  }
  return { rev: 0, exp: 0 };
}

async function distinctPatients(from: Date, to: Date) {
  return (await db.visit.findMany({ where: { arrivedAt: { gte: from, lt: to }, status: { not: "CANCELLED" } }, select: { patientId: true }, distinct: ["patientId"] })).length;
}
/** Urgences : arrivées signalées urgentes à l'accueil + admissions aux urgences sans arrivée urgente déjà comptée. */
async function emergencies(from: Date, to: Date) {
  const [v, a] = await Promise.all([
    db.visit.count({ where: { priority: true, arrivedAt: { gte: from, lt: to }, status: { not: "CANCELLED" } } }),
    db.admission.count({ where: { type: "EMERGENCY", admittedAt: { gte: from, lt: to }, status: { not: "CANCELLED" }, OR: [{ visitId: null }, { visit: { priority: false } }] } }),
  ]);
  return v + a;
}

export function stockLevel(qty: number, min: number): StockLevel {
  if (qty <= 0 || (min > 0 && qty <= min / 2)) return "critique";
  if (qty <= min) return "faible";
  if (qty <= min * 1.5) return "surveiller";
  return "ok";
}

function servicePeriodBounds(p: ServicePeriod, start: Date, end: Date) {
  const days = { jour: 1, semaine: 7, mois: 30, annee: 365 }[p];
  return { from: new Date(end.getTime() - days * DAY), to: end, start };
}

function financeBuckets(r: FinanceRange, start: Date) {
  const end = new Date(start.getTime() + DAY);
  const fmt = (d: Date, o: Intl.DateTimeFormatOptions) => new Date(d.getTime() + 2 * 3600e3).toLocaleDateString("fr-FR", { ...o, timeZone: "UTC" }).replace(".", "");
  const out: { label: string; from: Date; to: Date }[] = [];
  if (r === "1a") {
    const local = new Date(start.getTime() + 2 * 3600e3);
    for (let i = 11; i >= 0; i--) {
      const y = local.getUTCFullYear(), m = local.getUTCMonth() - i;
      const from = new Date(Date.UTC(y, m, 1) - 2 * 3600e3), to = i === 0 ? end : new Date(Date.UTC(y, m + 1, 1) - 2 * 3600e3);
      out.push({ label: fmt(new Date(Date.UTC(y, m, 15)), { month: "short" }), from, to });
    }
  } else if (r === "90j") {
    for (let i = 12; i >= 0; i--) { const to = new Date(end.getTime() - i * 7 * DAY); out.push({ label: fmt(new Date(to.getTime() - 7 * DAY), { day: "numeric", month: "short" }), from: new Date(to.getTime() - 7 * DAY), to }); }
  } else {
    const n = r === "7j" ? 7 : 30;
    for (let i = n - 1; i >= 0; i--) { const from = new Date(start.getTime() - i * DAY); out.push({ label: fmt(from, { day: "numeric", month: "short" }), from, to: new Date(from.getTime() + DAY) }); }
  }
  return out;
}

const STOCK_EXTRA_LABEL = /^Lits /;

export async function hospitalDashboard(actor: Actor, opts: { services?: ServicePeriod; finance?: FinanceRange } = {}) {
  const scope = dashboardScope(actor);
  const servicesPeriod: ServicePeriod = opts.services && opts.services in SERVICE_PERIODS ? opts.services : "jour";
  const financeRange: FinanceRange = opts.finance && opts.finance in FINANCE_RANGES ? opts.finance : "30j";
  const { start, end } = todayBounds();
  const yStart = new Date(start.getTime() - DAY);
  const rate = scope.money ? await currentRate() : null;

  // ── Indicateurs du jour ──
  const [patientsToday, patientsYesterday, bedRows, urgToday, urgYesterday, moneyToday, moneyYesterday] = await Promise.all([
    scope.patients ? distinctPatients(start, end) : 0,
    scope.patients ? distinctPatients(yStart, start) : 0,
    scope.beds ? db.bed.groupBy({ by: ["status"], _count: { _all: true } }) : [],
    scope.beds ? emergencies(start, end) : 0,
    scope.beds ? emergencies(yStart, start) : 0,
    flows(scope, start, end, rate),
    flows(scope, yStart, start, rate),
  ]);
  const bedN = (s: string) => bedRows.find((b) => b.status === s)?._count._all ?? 0;
  // Mini-courbes des cartes : les 7 derniers jours (le dernier point = aujourd'hui)
  const days = Array.from({ length: 7 }, (_, i) => { const from = new Date(start.getTime() - (6 - i) * DAY); return { from, to: new Date(from.getTime() + DAY) }; });
  const [sparkPatients, sparkUrg, sparkRev] = await Promise.all([
    scope.patients ? Promise.all(days.map((d) => distinctPatients(d.from, d.to))) : [],
    scope.beds ? Promise.all(days.map((d) => emergencies(d.from, d.to))) : [],
    scope.money ? Promise.all(days.map(async (d) => (await flows(scope, d.from, d.to, rate)).rev)) : [],
  ]);
  const kpis = {
    patients: scope.patients ? { value: patientsToday, previous: patientsYesterday, spark: sparkPatients } : null,
    beds: scope.beds ? { occupied: bedN("OCCUPIED"), total: bedN("OCCUPIED") + bedN("AVAILABLE") } : null,
    emergencies: scope.beds ? { value: urgToday, previous: urgYesterday, spark: sparkUrg } : null,
    revenue: scope.money ? { value: moneyToday.rev, previous: moneyYesterday.rev, scope: scope.money, spark: sparkRev } : null,
  };

  // ── Répartition par service (arrivées orientées vers chaque département) ──
  let services: null | { period: ServicePeriod; total: number; rows: { name: string; count: number; pct: number; color: string }[] } = null;
  if (scope.patients) {
    const { from, to } = servicePeriodBounds(servicesPeriod, start, end);
    const g = await db.visit.groupBy({ by: ["orientedToDepartmentId"], where: { arrivedAt: { gte: from, lt: to }, status: { not: "CANCELLED" } }, _count: { _all: true } });
    const deps = await db.department.findMany({ where: { id: { in: g.map((x) => x.orientedToDepartmentId).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
    const named = g.filter((x) => x.orientedToDepartmentId).map((x) => ({ name: deps.find((d) => d.id === x.orientedToDepartmentId)?.name ?? "—", count: x._count._all })).sort((a, b) => b.count - a.count);
    const top = named.slice(0, 4);
    const others = named.slice(4).reduce((a, x) => a + x.count, 0) + (g.find((x) => !x.orientedToDepartmentId)?._count._all ?? 0);
    const list = others ? [...top, { name: "Autres", count: others }] : top;
    const total = list.reduce((a, x) => a + x.count, 0);
    services = { period: servicesPeriod, total, rows: list.map((x, i) => ({ ...x, pct: total ? Math.round((x.count / total) * 1000) / 10 : 0, color: x.name === "Autres" ? SERVICE_COLORS[4] : SERVICE_COLORS[i] })) };
  }

  // ── Alertes de stock (produits les plus proches de la rupture, au regard de leur seuil minimum) ──
  let stock: null | { rows: { id: string; name: string; unit: string; quantity: number; min: number; level: StockLevel }[]; alerts: number } = null;
  if (scope.stock) {
    const products = await db.product.findMany({ where: { active: true }, select: { id: true, name: true, unit: true, quantityOnHand: true, minStockLevel: true } });
    const ratio = (p: { quantityOnHand: number; minStockLevel: number }) => p.minStockLevel > 0 ? p.quantityOnHand / p.minStockLevel : p.quantityOnHand > 0 ? 1e6 + p.quantityOnHand : 0;
    const sorted = products.sort((a, b) => ratio(a) - ratio(b) || a.quantityOnHand - b.quantityOnHand || a.name.localeCompare(b.name));
    const rows = sorted.map((p) => ({ id: p.id, name: p.name, unit: p.unit, quantity: p.quantityOnHand, min: p.minStockLevel, level: stockLevel(p.quantityOnHand, p.minStockLevel) }));
    stock = { rows: rows.slice(0, 5), alerts: rows.filter((r) => r.level === "critique" || r.level === "faible").length };
  }

  // ── Analyse financière ──
  let finance: null | { range: FinanceRange; scope: "all" | "registers"; points: { label: string; rev: number; exp: number; bal: number }[]; totals: { rev: number; exp: number; bal: number; revPrev: number; expPrev: number }; rateMissing: boolean } = null;
  if (scope.money) {
    const buckets = financeBuckets(financeRange, start);
    const vals = await Promise.all(buckets.map((b) => flows(scope, b.from, b.to, rate)));
    let run = 0;
    const points = buckets.map((b, i) => { run += vals[i].rev - vals[i].exp; return { label: b.label, rev: vals[i].rev, exp: vals[i].exp, bal: Math.round(run * 100) / 100 }; });
    const from = buckets[0].from, to = buckets[buckets.length - 1].to;
    const prev = await flows(scope, new Date(from.getTime() - (to.getTime() - from.getTime())), from, rate);
    const rev = vals.reduce((a, v) => a + v.rev, 0), exp = vals.reduce((a, v) => a + v.exp, 0);
    const r2 = (n: number) => Math.round(n * 100) / 100;
    finance = { range: financeRange, scope: scope.money, points, totals: { rev: r2(rev), exp: r2(exp), bal: r2(rev - exp), revPrev: prev.rev, expPrev: prev.exp }, rateMissing: !rate };
  }

  // ── Activité récente ──
  const a = scope.activity;
  const regs = scope.full || scope.money === "all" ? undefined : scope.registers;
  const [newPatients, confirmed, stockOut, payments, admissions] = await Promise.all([
    a.patient ? db.patient.findMany({ orderBy: { createdAt: "desc" }, take: 5, select: { id: true, lastName: true, postName: true, firstName: true, createdAt: true } }) : [],
    a.rdv ? db.appointmentEvent.findMany({ where: { status: "CONFIRMED" }, orderBy: { at: "desc" }, take: 5, include: { appointment: { select: { id: true, department: { select: { name: true } }, specialty: { select: { name: true } }, patient: { select: { lastName: true, postName: true, firstName: true } } } } } }) : [],
    a.stock ? db.stockMovement.findMany({ where: { quantity: { lt: 0 } }, orderBy: { at: "desc" }, take: 5, include: { product: { select: { id: true, name: true } } } }) : [],
    a.caisse ? db.payment.findMany({ where: { amount: { gt: 0 }, ...(regs ? { cashSession: { register: { in: regs } } } : {}) }, orderBy: { receivedAt: "desc" }, take: 5, include: { invoice: { select: { id: true, patient: { select: { lastName: true, postName: true, firstName: true } } } } } }) : [],
    a.admission ? db.admission.findMany({ where: { status: { not: "CANCELLED" } }, orderBy: { admittedAt: "desc" }, take: 5, include: { patient: { select: { lastName: true, postName: true, firstName: true } } } }) : [],
  ]);
  const money = (v: Prisma.Decimal, c: Currency) => c === "USD" ? usd(Number(v)) : `${Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 0 })} FC`;
  const activity = [
    ...newPatients.map((p) => ({ id: `p${p.id}`, kind: "patient" as const, title: "Nouveau patient enregistré", subtitle: displayName(p), at: p.createdAt, href: `/patients/${p.id}` })),
    ...confirmed.map((e) => ({ id: `r${e.id}`, kind: "rdv" as const, title: "Rendez-vous confirmé", subtitle: e.appointment.department?.name ? `Service ${e.appointment.department.name}` : e.appointment.specialty?.name ?? displayName(e.appointment.patient), at: e.at, href: `/rendez-vous/${e.appointment.id}` })),
    ...stockOut.map((m) => ({ id: `s${m.id}`, kind: "stock" as const, title: "Sortie de stock", subtitle: m.product.name, at: m.at, href: `/pharmacie/produits/${m.product.id}` })),
    ...payments.map((p) => ({ id: `c${p.id}`, kind: "caisse" as const, title: `Paiement reçu : ${money(p.amount, p.currency)}`, subtitle: p.invoice.patient ? `Patient ${displayName(p.invoice.patient)}` : `Reçu ${p.number}`, at: p.receivedAt, href: `/caisse/factures/${p.invoice.id}` })),
    ...admissions.map((x) => ({ id: `a${x.id}`, kind: "admission" as const, title: x.type === "EMERGENCY" ? "Patient admis aux urgences" : "Patient admis", subtitle: displayName(x.patient), at: x.admittedAt, href: `/hospitalisation/${x.id}` })),
  ].sort((x, y) => y.at.getTime() - x.at.getTime()).slice(0, 5);

  // ── Rôles sans vue complète : indicateurs de leur service, présentés dans les mêmes cartes ──
  const extras: { key: string; title: string; cards: DashCard[] }[] = scope.full ? [] :
    (await roleDashboard(actor)).map((s) => ({ key: s.key, title: s.title, cards: s.cards.filter((c) => !(kpis.beds && STOCK_EXTRA_LABEL.test(c.label))) })).filter((s) => s.cards.length > 0);

  return { scope: { full: scope.full, money: scope.money }, kpis, services, stock, finance, activity, extras, servicesPeriod, financeRange };
}
export type HospitalDashboard = Awaited<ReturnType<typeof hospitalDashboard>>;
