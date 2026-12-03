// Tableaux de bord (cahier des charges §10). Chaque section n'est calculée que si le rôle a le droit de voir
// les données qu'elle contient ; aucune valeur n'est inventée.
import { Prisma, type CashRegister, type Currency } from "@prisma/client";
import { db } from "../db";
import { can, ForbiddenError, type Actor } from "../auth/actor";
import { todayBounds } from "@/lib/normalize";
import { canUseRegister, REGISTER_LABEL, REGISTERS } from "./cash";
import { fmtMoney, currentRate } from "./billing";
import { BLOOD_GROUP } from "./patients";
import { revenueByService, bedOccupancy } from "./report-catalog";
import { companyBalances } from "./companies";

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
export type Tone = "blue" | "green" | "amber" | "red";
export type DashCard = { label: string; value: string | number; tone?: Tone; href?: string; hint?: string };
export type DashSection = { key: string; title: string; cards: DashCard[]; items?: { text: string; href?: string; tone?: Tone }[] };
const money = (rows: { currency: Currency; v: Prisma.Decimal.Value }[]) => rows.filter((r) => Number(r.v) !== 0).map((r) => fmtMoney(r.v, r.currency)).join(" · ") || "0";

async function registerState(register: CashRegister) {
  const { start } = todayBounds();
  const out: { currency: Currency; balance: Prisma.Decimal; inToday: Prisma.Decimal; toTransfer: Prisma.Decimal; open: boolean }[] = [];
  for (const currency of ["USD", "CDF"] as const) {
    const s = await db.cashSession.findFirst({ where: { register, currency, closedAt: null } });
    const ops = s ? await db.cashOperation.groupBy({ by: ["type"], where: { sessionId: s.id }, _sum: { amount: true } }) : [];
    const sum = (t: "IN" | "OUT") => ops.find((o) => o.type === t)?._sum.amount ?? D(0);
    const today = await db.cashOperation.aggregate({ where: { register, currency, type: "IN", createdAt: { gte: start } }, _sum: { amount: true } });
    const balance = s ? s.openingFloat.add(sum("IN")).sub(sum("OUT")) : D(0);
    out.push({ currency, balance, inToday: today._sum.amount ?? D(0), toTransfer: s ? balance.sub(s.openingFloat) : D(0), open: !!s });
  }
  return out;
}

/** Sections du tableau de bord de la personne connectée, dans l'ordre de ses services. */
export async function roleDashboard(actor: Actor): Promise<DashSection[]> {
  const { start, end } = todayBounds();
  const sections: DashSection[] = [];

  if (can(actor, "reception", "view")) {
    const [appts, waiting, newPatients, beds] = await Promise.all([
      db.appointment.groupBy({ by: ["status"], where: { scheduledAt: { gte: start, lt: end } }, _count: { _all: true } }),
      db.visit.count({ where: { status: { in: ["WAITING", "ORIENTED"] } } }),
      db.patient.count({ where: { createdAt: { gte: start } } }),
      db.bed.groupBy({ by: ["status"], _count: { _all: true } }),
    ]);
    const a = (s: string) => appts.find((x) => x.status === s)?._count._all ?? 0;
    const b = (s: string) => beds.find((x) => x.status === s)?._count._all ?? 0;
    const cards: DashCard[] = [
      { label: "Rendez-vous du jour", value: appts.reduce((x, y) => x + y._count._all, 0), href: "/rendez-vous", hint: `${a("SCHEDULED") + a("CONFIRMED")} attendus · ${a("WAITING") + a("ARRIVED") + a("TRANSFERRED") + a("IN_CONSULTATION")} présents · ${a("COMPLETED")} terminés · ${a("MISSED")} absents` },
      { label: "En salle d'attente", value: waiting, tone: "amber", href: "/reception" },
      { label: "Nouveaux patients aujourd'hui", value: newPatients, tone: "blue", href: "/patients" },
      { label: "Lits libres / occupés", value: `${b("AVAILABLE")} / ${b("OCCUPIED")}`, tone: "green", href: "/hospitalisation" },
    ];
    if (canUseRegister(actor, "RECEPTION")) {
      const r = await registerState("RECEPTION");
      cards.push({ label: "Petite caisse réception : encaissé aujourd'hui", value: money(r.map((x) => ({ currency: x.currency, v: x.inToday }))), tone: "green", href: "/caisse?caisse=RECEPTION" },
        { label: "Solde / à verser", value: `${money(r.map((x) => ({ currency: x.currency, v: x.balance })))} / ${money(r.map((x) => ({ currency: x.currency, v: x.toTransfer })))}`, href: "/caisse?caisse=RECEPTION" });
    }
    sections.push({ key: "reception", title: "Réception", cards });
  }

  if (can(actor, "consultations", "create") && actor.employeeId) {
    const me = actor.employeeId;
    const [appts, drafts, results, hosp, rx] = await Promise.all([
      db.appointment.count({ where: { doctorId: me, scheduledAt: { gte: start, lt: end }, status: { notIn: ["CANCELLED", "MISSED", "RESCHEDULED"] } } }),
      db.consultation.count({ where: { doctorId: me, status: "DRAFT" } }),
      db.labRequest.findMany({ where: { consultation: { doctorId: me }, OR: [{ status: "VALIDATED", validatedAt: { gte: new Date(Date.now() - 7 * 86400e3) } }, { critical: true, status: { not: "CANCELLED" }, requestedAt: { gte: new Date(Date.now() - 7 * 86400e3) } }] }, orderBy: [{ critical: "desc" }, { validatedAt: "desc" }], take: 8, include: { patient: true } }),
      db.admission.count({ where: { status: "ACTIVE", decidedByDoctorId: me } }),
      db.prescription.count({ where: { prescriberId: me, createdAt: { gte: start } } }),
    ]);
    sections.push({ key: "medecin", title: "Mon activité", cards: [
      { label: "Mes rendez-vous du jour", value: appts, href: "/rendez-vous" },
      { label: "Consultations à terminer", value: drafts, tone: drafts ? "amber" : "green", href: "/medecin" },
      { label: "Résultats reçus (7 jours)", value: results.length, tone: results.some((r) => r.critical) ? "red" : "blue", href: "/medecin" },
      { label: "Mes patients hospitalisés", value: hosp, href: "/hospitalisation" },
      { label: "Ordonnances écrites aujourd'hui", value: rx },
    ], items: results.map((r) => ({ text: `${r.critical ? "CRITIQUE — " : ""}${r.number} · ${r.patient.lastName.toUpperCase()} ${r.patient.firstName}`, href: `/laboratoire/${r.id}`, tone: r.critical ? "red" : undefined })) });
  }

  if (can(actor, "laboratory", "update")) { // personnel du laboratoire (le médecin lit les résultats, pas ce tableau)
    const [pending, done, critical, units] = await Promise.all([
      db.labRequest.count({ where: { status: { in: ["REQUESTED", "SAMPLED", "IN_PROGRESS", "AWAITING_VALIDATION"] } } }),
      db.labRequest.count({ where: { status: "VALIDATED", validatedAt: { gte: start } } }),
      db.labRequest.count({ where: { critical: true, requestedAt: { gte: new Date(Date.now() - 7 * 86400e3) } } }),
      db.bloodUnit.findMany({ where: { status: "AVAILABLE" }, select: { bloodGroup: true, expiryDate: true } }),
    ]);
    const soon = new Date(Date.now() + 3 * 86400e3);
    sections.push({ key: "labo", title: "Laboratoire", cards: [
      { label: "Analyses en attente", value: pending, tone: "amber", href: "/laboratoire" },
      { label: "Réalisées aujourd'hui", value: done, tone: "green", href: "/laboratoire" },
      { label: "Résultats critiques (7 jours)", value: critical, tone: critical ? "red" : "green", href: "/laboratoire" },
      { label: "Poches de sang disponibles", value: units.length, href: "/laboratoire/banque-de-sang", hint: Object.entries(BLOOD_GROUP).map(([g, l]) => `${l} ${units.filter((u) => u.bloodGroup === g).length}`).join(" · ") },
      { label: "Poches qui périment (3 jours)", value: units.filter((u) => u.expiryDate <= soon).length, tone: "amber", href: "/laboratoire/banque-de-sang" },
    ] });
  }

  if (can(actor, "pharmacy", "create")) { // personnel de la pharmacie
    const limit = new Date(Date.now() + 30 * 86400e3);
    const [rx, low, expiring, sales] = await Promise.all([
      db.prescription.count({ where: { status: { in: ["PENDING", "PARTIAL"] }, OR: [{ consultationId: null }, { consultation: { status: "SIGNED" } }] } }),
      db.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM "Product" WHERE active AND "quantityOnHand" <= "minStockLevel"`,
      db.productLot.count({ where: { quantityOnHand: { gt: 0 }, expiryDate: { not: null, lte: limit } } }),
      db.sale.groupBy({ by: ["currency"], where: { createdAt: { gte: start } }, _sum: { total: true } }),
    ]);
    const cards: DashCard[] = [
      { label: "Ordonnances à délivrer", value: rx, tone: rx ? "amber" : "green", href: "/pharmacie" },
      { label: "Produits en stock bas", value: Number(low[0].n), tone: Number(low[0].n) ? "red" : "green", href: "/pharmacie" },
      { label: "Lots qui périment (30 jours)", value: expiring, tone: expiring ? "amber" : "green", href: "/pharmacie" },
      { label: "Ventes du jour", value: money(sales.map((s) => ({ currency: s.currency, v: s._sum.total ?? 0 }))), tone: "green" },
    ];
    if (canUseRegister(actor, "PHARMACY")) {
      const r = await registerState("PHARMACY");
      cards.push({ label: "Petite caisse pharmacie : solde / à verser", value: `${money(r.map((x) => ({ currency: x.currency, v: x.balance })))} / ${money(r.map((x) => ({ currency: x.currency, v: x.toTransfer })))}`, href: "/caisse?caisse=PHARMACY" });
    }
    sections.push({ key: "pharmacie", title: "Pharmacie", cards });
  }

  if (canUseRegister(actor, "MAIN") || (can(actor, "finance", "view") && !can(actor, "expenses", "validate"))) {
    const main = await db.cashSession.findMany({ where: { register: "MAIN", closedAt: null } });
    const byMethod = await db.cashOperation.groupBy({ by: ["currency", "method"], where: { register: "MAIN", type: "IN", createdAt: { gte: start } }, _sum: { amount: true } });
    const [transfers, expPending, expPaid, unpaid, companies, stock] = await Promise.all([
      db.cashTransfer.findMany({ where: { confirmedAt: { gte: start } } }),
      db.expense.count({ where: { status: { in: ["SUBMITTED", "APPROVED"] } } }),
      db.expense.groupBy({ by: ["currency"], where: { status: "PAID", paidAt: { gte: start } }, _sum: { amount: true } }),
      db.invoice.findMany({ where: { type: { not: "COMPANY" }, status: { in: ["ISSUED", "PARTIALLY_PAID"] } }, select: { total: true, amountPaid: true, currency: true } }),
      companyBalances(actor).catch(() => []),
      db.productLot.findMany({ where: { quantityOnHand: { gt: 0 }, purchasePrice: { not: null } }, include: { product: { select: { currency: true } } } }),
    ]);
    const r = await registerState("MAIN");
    const sumBy = <T,>(rows: T[], cur: (x: T) => Currency, v: (x: T) => Prisma.Decimal) => (["USD", "CDF"] as const).map((c) => ({ currency: c, v: rows.filter((x) => cur(x) === c).reduce((a, x) => a.add(v(x)), D(0)) }));
    sections.push({ key: "grande-caisse", title: "Grande caisse et comptabilité", cards: [
      { label: "Solde d'ouverture", value: money(main.map((s) => ({ currency: s.currency, v: s.openingFloat }))), href: "/caisse?caisse=MAIN" },
      { label: "Entrées du jour", value: money(sumBy(byMethod, (x) => x.currency, (x) => x._sum.amount ?? D(0))), tone: "green", hint: byMethod.map((x) => `${x.method === "cash" ? "espèces" : x.method === "mobile" ? "mobile money" : "virement"} ${fmtMoney(x._sum.amount ?? 0, x.currency)}`).join(" · ") || undefined },
      { label: "Versements reçus aujourd'hui", value: money(sumBy(transfers, (x) => x.currency, (x) => x.receivedAmount ?? D(0))), href: "/caisse?caisse=MAIN&vue=versements" },
      { label: "Dépenses en attente / payées aujourd'hui", value: `${expPending} / ${money(expPaid.map((x) => ({ currency: x.currency, v: x._sum.amount ?? 0 })))}`, tone: expPending ? "amber" : undefined, href: "/finance/depenses" },
      { label: "Solde actuel", value: money(r.map((x) => ({ currency: x.currency, v: x.balance }))), tone: "blue", href: "/caisse?caisse=MAIN" },
      { label: "Impayés des patients", value: money(sumBy(unpaid, (x) => x.currency, (x) => x.total.sub(x.amountPaid))), tone: "amber", href: "/caisse?vue=factures" },
      { label: "Créances des entreprises", value: money((["USD", "CDF"] as const).map((c) => ({ currency: c, v: companies.reduce((a, x) => a.add(x.invoicesDue[c] ?? 0).add(x.notYetBilled[c] ?? 0), D(0)) }))), href: "/entreprises" },
      { label: "Valeur du stock (achat)", value: money(sumBy(stock, (x) => x.product.currency, (x) => x.purchasePrice!.mul(x.quantityOnHand))), href: "/pharmacie" },
    ] });
  }

  if (actor.isSuperAdmin) {
    const [users, outbox, oldest, conflicts, backup] = await Promise.all([
      db.user.count({ where: { status: "ACTIVE" } }),
      db.syncOutbox.count({ where: { sentAt: null } }),
      db.syncOutbox.findFirst({ where: { sentAt: null }, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
      db.syncConflict.count({ where: { resolvedAt: null } }),
      db.setting.findUnique({ where: { key: "backup.last" } }),
    ]);
    const lastBackup = (backup?.value as { at?: string } | null)?.at;
    sections.push({ key: "admin", title: "Administration du système", cards: [
      { label: "Comptes actifs", value: users, href: "/utilisateurs" },
      { label: "Modifications à synchroniser", value: outbox, tone: outbox ? "amber" : "green", hint: oldest ? `la plus ancienne : ${oldest.createdAt.toLocaleString("fr-FR", { timeZone: "Africa/Lubumbashi" })}` : "rien en attente" },
      { label: "Dernière sauvegarde", value: lastBackup ? new Date(lastBackup).toLocaleString("fr-FR", { timeZone: "Africa/Lubumbashi" }) : "aucune enregistrée", tone: lastBackup ? "green" : "amber" },
      { label: "Conflits à vérifier", value: conflicts, tone: conflicts ? "red" : "green" },
    ] });
  }
  return sections;
}

// ── Tableau de bord du directeur général ──
export type DgFilter = { from: Date; to: Date; departmentId?: string };
const prev = (f: DgFilter) => { const len = f.to.getTime() - f.from.getTime(); return { from: new Date(f.from.getTime() - len), to: f.from }; };
async function usdTotal(rows: { currency: Currency; amount: Prisma.Decimal }[], rate: Prisma.Decimal | null) {
  return rows.reduce((a, r) => a.add(r.currency === "USD" ? r.amount : rate ? r.amount.div(rate) : D(0)), D(0)).toDecimalPlaces(2);
}

export async function directorDashboard(actor: Actor, f: DgFilter) {
  if (!can(actor, "expenses", "validate") || !can(actor, "reports", "view") || !can(actor, "finance", "view")) throw new ForbiddenError();
  const rate = await currentRate();
  const P = prev(f);
  const { start } = todayBounds();
  const week = new Date(start.getTime() - 6 * 86400e3), month = new Date(start.getTime() - 29 * 86400e3);
  const payIn = async (from: Date, to: Date) => usdTotal((await db.payment.groupBy({ by: ["currency"], where: { receivedAt: { gte: from, lt: to } }, _sum: { amount: true } })).map((x) => ({ currency: x.currency, amount: x._sum.amount ?? D(0) })), rate);
  const expOut = async (from: Date, to: Date) => usdTotal((await db.expense.groupBy({ by: ["currency"], where: { status: "PAID", paidAt: { gte: from, lt: to } }, _sum: { amount: true } })).map((x) => ({ currency: x.currency, amount: x._sum.amount ?? D(0) })), rate);
  const now = new Date();
  const [revDay, revWeek, revMonth, rev, revPrev, exp, expPrev] = await Promise.all([payIn(start, now), payIn(week, now), payIn(month, now), payIn(f.from, f.to), payIn(P.from, P.to), expOut(f.from, f.to), expOut(P.from, P.to)]);
  const byService = await revenueByService(f.from, f.to);
  const registers = await Promise.all(REGISTERS.map(async (r) => ({ register: r, label: REGISTER_LABEL[r], ...(await registerState(r).then((x) => ({ rows: x }))) })));
  const unpaid = await db.invoice.findMany({ where: { type: { not: "COMPANY" }, status: { in: ["ISSUED", "PARTIALLY_PAID"] } }, select: { total: true, amountPaid: true, currency: true } });
  const companies = await companyBalances(actor);
  const variances = await db.cashSession.findMany({ where: { closedAt: { gte: f.from, lt: f.to }, NOT: { difference: 0 } }, select: { difference: true, currency: true, register: true } });

  // Activité (filtrable par service : passages orientés vers ce service)
  const vWhere = (from: Date, to: Date): Prisma.VisitWhereInput => ({ arrivedAt: { gte: from, lt: to }, status: { not: "CANCELLED" }, orientedToDepartmentId: f.departmentId });
  const patientsIn = async (from: Date, to: Date) => {
    const v = await db.visit.findMany({ where: vWhere(from, to), select: { patientId: true, patient: { select: { createdAt: true } } }, distinct: ["patientId"] });
    return { total: v.length, nouveaux: v.filter((x) => x.patient.createdAt >= from).length };
  };
  const [pts, ptsPrev, present, admitted, cons, consPrev, byDoctor, labs, labsPrev, rx, adm, dis, beds] = await Promise.all([
    patientsIn(f.from, f.to), patientsIn(P.from, P.to),
    db.visit.count({ where: { status: { in: ["WAITING", "ORIENTED", "IN_CONSULTATION"] } } }),
    db.admission.count({ where: { status: "ACTIVE" } }),
    db.consultation.count({ where: { startedAt: { gte: f.from, lt: f.to }, status: { not: "CANCELLED" }, ...(f.departmentId ? { specialty: { departments: { some: { departmentId: f.departmentId } } } } : {}) } }),
    db.consultation.count({ where: { startedAt: { gte: P.from, lt: P.to }, status: { not: "CANCELLED" }, ...(f.departmentId ? { specialty: { departments: { some: { departmentId: f.departmentId } } } } : {}) } }),
    db.consultation.groupBy({ by: ["doctorId"], where: { startedAt: { gte: f.from, lt: f.to }, status: { not: "CANCELLED" } }, _count: { _all: true } }),
    db.labRequestItem.count({ where: { labRequest: { requestedAt: { gte: f.from, lt: f.to }, status: { not: "CANCELLED" } } } }),
    db.labRequestItem.count({ where: { labRequest: { requestedAt: { gte: P.from, lt: P.to }, status: { not: "CANCELLED" } } } }),
    db.prescription.count({ where: { createdAt: { gte: f.from, lt: f.to }, status: { not: "CANCELLED" } } }),
    db.admission.count({ where: { admittedAt: { gte: f.from, lt: f.to } } }),
    db.admission.count({ where: { dischargedAt: { gte: f.from, lt: f.to } } }),
    db.bed.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);
  const doctors = await db.employee.findMany({ where: { id: { in: byDoctor.map((x) => x.doctorId) } }, select: { id: true, firstName: true, lastName: true } });
  const bedN = (s: string) => beds.find((b) => b.status === s)?._count._all ?? 0;
  const occupancy = await bedOccupancy(f.from, f.to);
  const occN = occupancy.reduce((a, r) => a + r.nights, 0), occCap = occupancy.reduce((a, r) => a + r.capacity, 0);

  // Stocks
  const limit = new Date(Date.now() + 30 * 86400e3);
  const [lots, ruptures, expiring, blood] = await Promise.all([
    db.productLot.findMany({ where: { quantityOnHand: { gt: 0 }, purchasePrice: { not: null }, product: { active: true } }, include: { product: { select: { currency: true } } } }),
    db.product.count({ where: { active: true, quantityOnHand: 0 } }),
    db.productLot.count({ where: { quantityOnHand: { gt: 0 }, expiryDate: { not: null, lte: limit } } }),
    db.bloodUnit.groupBy({ by: ["bloodGroup"], where: { status: "AVAILABLE", expiryDate: { gte: start } }, _count: { _all: true } }),
  ]);
  const stockValue = await usdTotal(lots.map((l) => ({ currency: l.product.currency, amount: l.purchasePrice!.mul(l.quantityOnHand) })), rate);

  // Alertes + décisions en attente
  const [critical, expenses, credits, outbox] = await Promise.all([
    db.labRequest.findMany({ where: { critical: true, requestedAt: { gte: new Date(Date.now() - 7 * 86400e3) } }, orderBy: { requestedAt: "desc" }, take: 10, include: { patient: true } }),
    db.expense.findMany({ where: { status: "SUBMITTED" }, orderBy: { requestedAt: "asc" }, take: 20 }),
    db.creditRequest.findMany({ where: { status: "PENDING" }, orderBy: { requestedAt: "asc" }, take: 20, include: { patient: true } }),
    db.syncOutbox.findFirst({ where: { sentAt: null }, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
  ]);
  const syncLate = !!outbox && Date.now() - outbox.createdAt.getTime() > 24 * 3600e3;

  // Évolution sur 12 mois (recettes et dépenses en équivalent USD, patients distincts)
  const months: { key: string; label: string; from: Date; to: Date }[] = [];
  const base = new Date(Date.now() + 2 * 3600e3);
  for (let i = 11; i >= 0; i--) {
    const y = base.getUTCFullYear(), mo = base.getUTCMonth() - i;
    const from = new Date(Date.UTC(y, mo, 1) - 2 * 3600e3), to = new Date(Date.UTC(y, mo + 1, 1) - 2 * 3600e3);
    const k = new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 7);
    months.push({ key: k, label: new Date(Date.UTC(y, mo, 15)).toLocaleDateString("fr-FR", { month: "short", year: "2-digit", timeZone: "UTC" }), from, to });
  }
  const evolution = await Promise.all(months.map(async (m) => ({ ...m, revenue: Number(await payIn(m.from, m.to)), expenses: Number(await expOut(m.from, m.to)), patients: (await db.visit.findMany({ where: { arrivedAt: { gte: m.from, lt: m.to }, status: { not: "CANCELLED" } }, select: { patientId: true }, distinct: ["patientId"] })).length })));

  return {
    rate,
    finances: { revDay, revWeek, revMonth, rev, revPrev, exp, expPrev, result: rev.sub(exp), resultPrev: revPrev.sub(expPrev), byService, registers,
      unpaid: (["USD", "CDF"] as const).map((c) => ({ currency: c, v: unpaid.filter((x) => x.currency === c).reduce((a, x) => a.add(x.total.sub(x.amountPaid)), D(0)) })),
      companies, variances },
    activity: { patients: pts, patientsPrev: ptsPrev, present, admitted, consultations: cons, consultationsPrev: consPrev, labs, labsPrev, prescriptions: rx, admissions: adm, discharges: dis,
      byDoctor: byDoctor.map((x) => { const d = doctors.find((e) => e.id === x.doctorId); return { name: d ? `Dr ${d.lastName.toUpperCase()} ${d.firstName}` : "—", count: x._count._all }; }).sort((a, b) => b.count - a.count),
      beds: { available: bedN("AVAILABLE"), occupied: bedN("OCCUPIED"), rateNow: bedN("AVAILABLE") + bedN("OCCUPIED") ? Math.round((bedN("OCCUPIED") / (bedN("AVAILABLE") + bedN("OCCUPIED"))) * 100) : 0, ratePeriod: occCap ? Math.round((occN / occCap) * 100) : 0 } },
    stocks: { stockValue, ruptures, expiring, blood: Object.entries(BLOOD_GROUP).map(([g, l]) => ({ label: l, count: blood.find((b) => b.bloodGroup === g)?._count._all ?? 0 })) },
    alerts: { critical, ruptures, variances: variances.length, expenses, credits, syncLate, syncOldest: outbox?.createdAt ?? null },
    evolution,
  };
}
