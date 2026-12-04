// Module RAPPORTS (refonte) : une seule source de données pour l'écran analytique ET pour le PDF.
// Chaque catégorie renvoie des indicateurs (comparés à la période précédente de même durée), des séries pour
// les graphiques (courbes, histogrammes comparatifs, camemberts) et des tableaux détaillés.
// Toutes les valeurs sont calculées à partir des tables de CMDI Pro : rien n'est inventé ; ce qui n'existe pas
// dans le système (par ex. le pointage des présences) est signalé comme tel.
import { APPT_STATUS } from "./appointments";
import { reportFolder } from "./document-folders";
import { Prisma, type CashRegister, type Currency } from "@prisma/client";
import { db } from "../db";
import { can, ForbiddenError, ValidationError, type Actor } from "../auth/actor";
import { currentRate } from "./billing";
import { canUseRegister, REGISTER_LABEL, REGISTERS } from "./cash";
import { BLOOD_GROUP } from "./patients";
import { barChart, createPdf, kpiGrid, lineChart, paragraph, pieChart, section, table } from "../pdf";
import { audit } from "./audit";
import { documentNumber, storeDocument } from "./documents";
import { activity, bedOccupancy, cashBook, companyReport, financial, laboratory, occupancy, patientBook, pharmacy, revenueByService, type Table } from "./report-catalog";

export type Kpi = { label: string; value: string; delta?: string; trend?: "up" | "down" | "flat"; hint?: string };
export type Point = { label: string; value: number };
export type Series = { name: string; points: Point[] };
export type Chart = { kind: "line" | "bar" | "pie"; title: string; unit: "money" | "count" | "percent"; series: Series[]; empty?: string };
export type Section = { key: string; title: string; description: string; kpis: Kpi[]; charts: Chart[]; tables: Table[]; notes: string[] };
export type HubFilter = { from: Date; to: Date; departmentId?: string; register?: CashRegister; companyId?: string; patientId?: string; detail?: boolean };

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const TZ = 2 * 3600e3;
const nf = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 0 });
const usd = (n: number) => `${n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
const pct = (n: number) => `${Math.round(n)} %`;

/** Période précédente de même durée (pour les comparaisons). */
export const previous = (f: HubFilter) => { const len = f.to.getTime() - f.from.getTime(); return { from: new Date(f.from.getTime() - len), to: f.from }; };
function compare(now: number, before: number): Pick<Kpi, "delta" | "trend"> {
  if (!before && !now) return { delta: "= période précédente", trend: "flat" };
  if (!before) return { delta: "nouveau sur la période", trend: "up" };
  const p = Math.round(((now - before) / Math.abs(before)) * 100);
  const trend = p > 0 ? "up" : p < 0 ? "down" : "flat";
  // Au-delà de ×10, un pourcentage devient illisible (« +29581 % ») : on donne le multiple.
  if (before > 0 && now / before >= 10) return { delta: `× ${Math.round(now / before).toLocaleString("fr-FR")} vs période précédente`, trend };
  return { delta: `${p > 0 ? "+" : ""}${p} % vs période précédente`, trend };
}
const kpi = (label: string, now: number, before: number | null, fmt: (n: number) => string, hint?: string): Kpi => ({ label, value: fmt(now), ...(before === null ? {} : compare(now, before)), hint });

/** Découpage de la période pour les courbes : par jour (≤ 45 j), par semaine (≤ 6 mois), sinon par mois. */
export function buckets(from: Date, to: Date) {
  const days = (to.getTime() - from.getTime()) / 86400e3;
  const step = days <= 45 ? "day" : days <= 190 ? "week" : "month";
  const out: { key: string; label: string; from: Date; to: Date }[] = [];
  let cur = new Date(from);
  while (cur < to && out.length < 400) {
    const local = new Date(cur.getTime() + TZ);
    let next: Date;
    if (step === "day") next = new Date(cur.getTime() + 86400e3);
    else if (step === "week") next = new Date(cur.getTime() + 7 * 86400e3);
    else next = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1) - TZ);
    const label = step === "month" ? local.toLocaleDateString("fr-FR", { month: "short", year: "2-digit", timeZone: "UTC" }) : local.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", timeZone: "UTC" });
    out.push({ key: String(out.length), label, from: cur, to: next < to ? next : to });
    cur = next;
  }
  return out;
}
const series = (name: string, bs: ReturnType<typeof buckets>, dates: { at: Date; v?: number }[]): Series =>
  ({ name, points: bs.map((b) => ({ label: b.label, value: dates.filter((d) => d.at >= b.from && d.at < b.to).reduce((a, d) => a + (d.v ?? 1), 0) })) });
/** Camembert : 6 parts au plus (palette validée), le reste regroupé dans « Autres ». */
function pie(title: string, unit: Chart["unit"], rows: { label: string; value: number }[], empty: string): Chart {
  const sorted = rows.filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
  const head = sorted.slice(0, 5), rest = sorted.slice(5).reduce((a, r) => a + r.value, 0);
  const points = sorted.length > 6 ? [...head, { label: "Autres", value: rest }] : sorted;
  return { kind: "pie", title, unit, series: [{ name: title, points }], empty: points.length ? undefined : empty };
}
/** Histogramme comparatif : période choisie vs période précédente, par catégorie. */
const compareBars = (title: string, unit: Chart["unit"], rows: { label: string; now: number; before: number }[], empty: string): Chart => {
  const top = rows.filter((r) => r.now || r.before).sort((a, b) => b.now - a.now).slice(0, 8);
  return { kind: "bar", title, unit, series: [{ name: "Période choisie", points: top.map((r) => ({ label: r.label, value: r.now })) }, { name: "Période précédente", points: top.map((r) => ({ label: r.label, value: r.before })) }], empty: top.length ? undefined : empty };
};
const toUsd = (v: Prisma.Decimal | number, c: Currency, rate: Prisma.Decimal | null) => (c === "USD" ? Number(v) : rate ? Number(v) / Number(rate) : 0);

// ───────────────────────────── Catégories ─────────────────────────────
type Ctx = { f: HubFilter; P: { from: Date; to: Date }; rate: Prisma.Decimal | null; bs: ReturnType<typeof buckets>; deptName: string | null };
type Def = { label: string; description: string; allowed: (a: Actor) => boolean; needs?: "patient"; build: (a: Actor, c: Ctx) => Promise<Section> };
const fin = (a: Actor) => can(a, "finance", "view");
const range = (r: { from: Date; to: Date }) => ({ gte: r.from, lt: r.to });

async function payTotals(r: { from: Date; to: Date }, rate: Prisma.Decimal | null) {
  const g = await db.payment.groupBy({ by: ["currency"], where: { receivedAt: range(r) }, _sum: { amount: true } });
  return g.reduce((a, x) => a + toUsd(x._sum.amount ?? 0, x.currency, rate), 0);
}
async function expTotals(r: { from: Date; to: Date }, rate: Prisma.Decimal | null, departmentId?: string) {
  const g = await db.expense.groupBy({ by: ["currency"], where: { status: "PAID", paidAt: range(r), departmentId }, _sum: { amount: true } });
  return g.reduce((a, x) => a + toUsd(x._sum.amount ?? 0, x.currency, rate), 0);
}
const visitWhere = (r: { from: Date; to: Date }, departmentId?: string): Prisma.VisitWhereInput => ({ arrivedAt: range(r), status: { not: "CANCELLED" }, orientedToDepartmentId: departmentId });
const consWhere = (r: { from: Date; to: Date }, departmentId?: string): Prisma.ConsultationWhereInput => ({ startedAt: range(r), status: { not: "CANCELLED" }, ...(departmentId ? { specialty: { departments: { some: { departmentId } } } } : {}) });

// Patient venu au rendez-vous (arrivée enregistrée), quelle que soit la suite du parcours
const CAME: string[] = ["ARRIVED", "WAITING", "IN_CONSULTATION", "TRANSFERRED", "COMPLETED"];

const CATEGORIES: Record<string, Def> = {
  general: {
    label: "Vue générale", description: "Les chiffres clés de l'hôpital sur la période, comparés à la période précédente.",
    allowed: (a) => can(a, "reports", "view"),
    async build(a, { f, P, rate, bs }) {
      const [vNow, vBefore, cNow, cBefore, lNow, lBefore, rxNow, rxBefore, admNow, admBefore] = await Promise.all([
        db.visit.findMany({ where: visitWhere(f, f.departmentId), select: { arrivedAt: true, patientId: true } }),
        db.visit.count({ where: visitWhere(P, f.departmentId) }),
        db.consultation.count({ where: consWhere(f, f.departmentId) }), db.consultation.count({ where: consWhere(P, f.departmentId) }),
        db.labRequestItem.count({ where: { labRequest: { requestedAt: range(f), status: { not: "CANCELLED" } } } }), db.labRequestItem.count({ where: { labRequest: { requestedAt: range(P), status: { not: "CANCELLED" } } } }),
        db.prescription.count({ where: { createdAt: range(f), status: { not: "CANCELLED" } } }), db.prescription.count({ where: { createdAt: range(P), status: { not: "CANCELLED" } } }),
        db.admission.count({ where: { admittedAt: range(f) } }), db.admission.count({ where: { admittedAt: range(P) } }),
      ]);
      const occ = await bedOccupancy(f.from, f.to);
      const cap = occ.reduce((x, r) => x + r.capacity, 0), nights = occ.reduce((x, r) => x + r.nights, 0);
      const kpis: Kpi[] = [kpi("Passages", vNow.length, vBefore, nf, `${new Set(vNow.map((v) => v.patientId)).size} patients différents`), kpi("Consultations", cNow, cBefore, nf), kpi("Analyses", lNow, lBefore, nf), kpi("Taux d'occupation des lits", cap ? (nights / cap) * 100 : 0, null, pct)];
      const charts: Chart[] = [];
      if (fin(a)) {
        const [rev, revB, exp, expB, pays, exps] = await Promise.all([payTotals(f, rate), payTotals(P, rate), expTotals(f, rate), expTotals(P, rate),
          db.payment.findMany({ where: { receivedAt: range(f) }, select: { receivedAt: true, amount: true, currency: true } }),
          db.expense.findMany({ where: { status: "PAID", paidAt: range(f) }, select: { paidAt: true, amount: true, currency: true } })]);
        kpis.unshift(kpi("Recettes (équiv. USD)", rev, revB, usd), kpi("Dépenses payées", exp, expB, usd), kpi("Résultat", rev - exp, revB - expB, usd));
        charts.push({ kind: "line", title: "Recettes et dépenses (équivalent USD)", unit: "money", series: [series("Recettes", bs, pays.map((p) => ({ at: p.receivedAt, v: toUsd(p.amount, p.currency, rate) }))), series("Dépenses", bs, exps.map((e) => ({ at: e.paidAt!, v: toUsd(e.amount, e.currency, rate) })))] });
        const svc = await revenueByService(f.from, f.to);
        charts.push(pie("Recettes par service", "money", Object.entries(svc).map(([k, v]) => ({ label: k, value: toUsd(v.USD ?? 0, "USD", rate) + toUsd(v.CDF ?? 0, "CDF", rate) })), "Aucun encaissement sur la période."));
      } else charts.push({ kind: "line", title: "Passages", unit: "count", series: [series("Passages", bs, vNow.map((v) => ({ at: v.arrivedAt })))] });
      charts.push(compareBars("Activité : période choisie et période précédente", "count", [{ label: "Passages", now: vNow.length, before: vBefore }, { label: "Consultations", now: cNow, before: cBefore }, { label: "Analyses", now: lNow, before: lBefore }, { label: "Ordonnances", now: rxNow, before: rxBefore }, { label: "Admissions", now: admNow, before: admBefore }], "Aucune activité sur les deux périodes."));
      return { key: "general", title: "Vue générale", description: this.description, kpis, charts, tables: [], notes: [] };
    },
  },
  finances: {
    label: "Finances", description: "Recettes par service, dépenses par catégorie, résultat, impayés et créances.",
    allowed: fin,
    async build(_a, { f, P, rate, bs }) {
      const [rev, revB, exp, expB, pays, expRows, expRowsB, unpaid, companies] = await Promise.all([
        payTotals(f, rate), payTotals(P, rate), expTotals(f, rate, f.departmentId), expTotals(P, rate, f.departmentId),
        db.payment.findMany({ where: { receivedAt: range(f) }, select: { receivedAt: true, amount: true, currency: true } }),
        db.expense.findMany({ where: { status: "PAID", paidAt: range(f), departmentId: f.departmentId }, include: { category: true } }),
        db.expense.findMany({ where: { status: "PAID", paidAt: range(P), departmentId: f.departmentId }, include: { category: true } }),
        db.invoice.findMany({ where: { type: { not: "COMPANY" }, status: { in: ["ISSUED", "PARTIALLY_PAID"] } }, select: { total: true, amountPaid: true, currency: true } }),
        db.invoice.findMany({ where: { type: "COMPANY", status: { in: ["ISSUED", "PARTIALLY_PAID"] } }, select: { total: true, amountPaid: true, currency: true } }),
      ]);
      const due = (rows: { total: Prisma.Decimal; amountPaid: Prisma.Decimal; currency: Currency }[]) => rows.reduce((x, i) => x + toUsd(i.total.sub(i.amountPaid), i.currency, rate), 0);
      const cats = [...new Set([...expRows, ...expRowsB].map((e) => e.category.name))];
      const sumCat = (rows: typeof expRows, c: string) => rows.filter((e) => e.category.name === c).reduce((x, e) => x + toUsd(e.amount, e.currency, rate), 0);
      const svc = await revenueByService(f.from, f.to);
      const t = await financial(_a, { from: f.from, to: f.to });
      return { key: "finances", title: "Rapport financier", description: this.description,
        kpis: [kpi("Recettes (équiv. USD)", rev, revB, usd), kpi("Dépenses payées", exp, expB, usd), kpi("Résultat", rev - exp, revB - expB, usd), kpi("Impayés des patients", due(unpaid), null, usd), kpi("Créances des entreprises", due(companies), null, usd)],
        charts: [
          { kind: "line", title: "Recettes par période (équivalent USD)", unit: "money", series: [series("Recettes", bs, pays.map((p) => ({ at: p.receivedAt, v: toUsd(p.amount, p.currency, rate) })))] },
          pie("Recettes par service", "money", Object.entries(svc).map(([k, v]) => ({ label: k, value: toUsd(v.USD ?? 0, "USD", rate) + toUsd(v.CDF ?? 0, "CDF", rate) })), "Aucun encaissement sur la période."),
          compareBars("Dépenses par catégorie (équivalent USD)", "money", cats.map((c) => ({ label: c, now: sumCat(expRows, c), before: sumCat(expRowsB, c) })), "Aucune dépense payée sur les deux périodes."),
        ],
        tables: t.tables, notes: [...(t.notes ?? []), ...(rate ? [`Montants en CDF convertis au taux du jour : 1 USD = ${rate.toString()} CDF.`] : ["Aucun taux de change : les montants en CDF ne sont pas convertis."])] };
    },
  },
  caisses: {
    label: "Caisses", description: "Entrées de chaque caisse, modes de paiement, versements à la grande caisse et écarts de clôture.",
    allowed: (a) => fin(a) || REGISTERS.some((r) => canUseRegister(a, r)),
    async build(a, { f, P, rate, bs }) {
      const regs = REGISTERS.filter((r) => fin(a) || canUseRegister(a, r));
      const [ops, opsB, transfers, sessions] = await Promise.all([
        db.cashOperation.findMany({ where: { createdAt: range(f), type: "IN", register: { in: regs } }, select: { createdAt: true, register: true, amount: true, currency: true, method: true, category: true } }),
        db.cashOperation.findMany({ where: { createdAt: range(P), type: "IN", register: { in: regs } }, select: { register: true, amount: true, currency: true } }),
        db.cashTransfer.findMany({ where: { sentAt: range(f), ...(regs.includes("MAIN") ? {} : { fromRegister: { in: regs } }) } }),
        db.cashSession.findMany({ where: { closedAt: range(f), register: { in: regs } }, select: { register: true, currency: true, difference: true } }),
      ]);
      const realIn = (o: { category?: string }) => o.category !== "versement_recu"; // un versement reçu n'est pas une nouvelle recette
      const byReg = (rows: typeof ops | typeof opsB, r: CashRegister) => rows.filter((o) => o.register === r && realIn(o as { category?: string })).reduce((x, o) => x + toUsd(o.amount, o.currency, rate), 0);
      const method = (m: string) => (m === "cash" ? "Espèces" : m === "mobile" ? "Mobile money" : "Virement");
      const variances = sessions.filter((s) => s.difference && !s.difference.isZero());
      return { key: "caisses", title: "Rapport des caisses", description: this.description,
        kpis: [...regs.map((r) => kpi(`Encaissé — ${REGISTER_LABEL[r]}`, byReg(ops, r), byReg(opsB, r), usd)),
          kpi("Versements à la grande caisse", transfers.reduce((x, t) => x + toUsd(t.amount, t.currency, rate), 0), null, usd, `${transfers.filter((t) => t.status === "PENDING").length} à confirmer`),
          kpi("Clôtures avec écart", variances.length, null, nf, `sur ${sessions.length} clôture(s)`)],
        charts: [
          { kind: "line", title: "Encaissements par caisse (équivalent USD)", unit: "money", series: regs.map((r) => series(REGISTER_LABEL[r], bs, ops.filter((o) => o.register === r && realIn(o)).map((o) => ({ at: o.createdAt, v: toUsd(o.amount, o.currency, rate) })))) },
          pie("Modes de paiement", "money", ["cash", "mobile", "transfer"].map((m) => ({ label: method(m), value: ops.filter((o) => o.method === m && realIn(o)).reduce((x, o) => x + toUsd(o.amount, o.currency, rate), 0) })), "Aucun encaissement sur la période."),
          compareBars("Encaissements par caisse : période choisie et précédente", "money", regs.map((r) => ({ label: REGISTER_LABEL[r], now: byReg(ops, r), before: byReg(opsB, r) })), "Aucun encaissement sur les deux périodes."),
        ],
        tables: [
          { title: "Écarts de clôture (caisse compté − caisse attendu)", columns: ["Caisse", "Devise", "Clôtures", "Avec écart", "Écart cumulé", "Plus grand écart"], widths: [125, 60, 70, 70, 85, 85], align: ["left", "left", "right", "right", "right", "right"],
            rows: [...new Set(sessions.map((x) => `${x.register}|${x.currency}`))].map((k) => {
              const [r, c] = k.split("|"); const l = sessions.filter((x) => x.register === r && x.currency === c); const v = l.filter((x) => x.difference && !x.difference.isZero());
              const amt = (n: number) => n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
              return [REGISTER_LABEL[r as CashRegister], c, String(l.length), String(v.length), amt(v.reduce((x, y) => x + Number(y.difference), 0)), amt(v.reduce((x, y) => Math.max(x, Math.abs(Number(y.difference))), 0))];
            }) },
          ...(f.detail ? (await Promise.all(regs.map(async (r) => (await cashBook(a, { from: f.from, to: f.to, register: r })).tables.map((t) => ({ ...t, title: `${t.title ?? "Livre de caisse"} — ${REGISTER_LABEL[r]}` }))))).flat() : []),
        ], notes: ["Un versement reçu d'une petite caisse n'est pas compté deux fois comme recette.", ...(f.detail ? [] : ["Le livre de caisse ligne par ligne s'ajoute en cochant « Inclure le détail ligne par ligne »."])] };
    },
  },
  activite: {
    label: "Activité médicale", description: "Patients reçus (nouveaux et anciens), passages, consultations par médecin et par spécialité.",
    allowed: (a) => can(a, "reports", "view"),
    async build(a, { f, P, bs }) {
      const [visits, cons, consB, urg] = await Promise.all([
        db.visit.findMany({ where: visitWhere(f, f.departmentId), select: { arrivedAt: true, patientId: true, patient: { select: { createdAt: true } } } }),
        db.consultation.findMany({ where: consWhere(f, f.departmentId), select: { doctorId: true, specialty: { select: { name: true } } } }),
        db.consultation.findMany({ where: consWhere(P, f.departmentId), select: { doctorId: true } }),
        db.visit.count({ where: { ...visitWhere(f, f.departmentId), priority: true } }),
      ]);
      const vB = await db.visit.count({ where: visitWhere(P, f.departmentId) });
      const pts = new Map(visits.map((v) => [v.patientId, v.patient.createdAt]));
      const nouveaux = [...pts.values()].filter((c) => c >= f.from).length;
      const docs = await db.employee.findMany({ where: { id: { in: [...new Set([...cons, ...consB].map((c) => c.doctorId))] } }, select: { id: true, firstName: true, lastName: true } });
      const dr = (id: string) => { const d = docs.find((e) => e.id === id); return d ? `Dr ${d.lastName.replace(/ \(fictif\)/, "").toUpperCase()}` : "—"; };
      const t = await activity(a, { from: f.from, to: f.to });
      return { key: "activite", title: "Rapport d'activité médicale", description: this.description,
        kpis: [kpi("Patients reçus", pts.size, null, nf, `${nouveaux} nouveaux · ${pts.size - nouveaux} anciens`), kpi("Passages", visits.length, vB, nf), kpi("Consultations", cons.length, consB.length, nf), kpi("Urgences signalées", urg, null, nf)],
        charts: [
          { kind: "line", title: "Passages par période", unit: "count", series: [series("Passages", bs, visits.map((v) => ({ at: v.arrivedAt })))] },
          compareBars("Consultations par médecin", "count", [...new Set([...cons, ...consB].map((c) => c.doctorId))].map((id) => ({ label: dr(id), now: cons.filter((c) => c.doctorId === id).length, before: consB.filter((c) => c.doctorId === id).length })), "Aucune consultation sur les deux périodes."),
          pie("Consultations par spécialité", "count", [...new Set(cons.map((c) => c.specialty.name))].map((n) => ({ label: n, value: cons.filter((c) => c.specialty.name === n).length })), "Aucune consultation sur la période."),
        ], tables: t.tables, notes: [] };
    },
  },
  rendezvous: {
    label: "Rendez-vous", description: "Rendez-vous par statut, par médecin et par période ; taux de présence, consultations terminées.",
    allowed: (a) => can(a, "appointments", "view") || can(a, "reports", "view"),
    async build(_a, { f, P, bs }) {
      const where = (r: { from: Date; to: Date }): Prisma.AppointmentWhereInput => ({ scheduledAt: range(r), departmentId: f.departmentId });
      const [list, before] = await Promise.all([db.appointment.findMany({ where: where(f), select: { scheduledAt: true, status: true, doctorId: true } }), db.appointment.count({ where: where(P) })]);
      const n = (s: string) => list.filter((x) => x.status === s).length;
      const came = (l: typeof list) => l.filter((x) => CAME.includes(x.status)).length;
      const past = came(list) + n("MISSED");
      const docs = await db.employee.findMany({ where: { id: { in: [...new Set(list.map((x) => x.doctorId))] } }, select: { id: true, firstName: true, lastName: true } });
      const dr = (id: string) => { const d = docs.find((e) => e.id === id); return d ? `Dr ${d.lastName.replace(/ \(fictif\)/, "").toUpperCase()} ${d.firstName}` : "—"; };
      return { key: "rendezvous", title: "Rapport des rendez-vous", description: this.description,
        kpis: [kpi("Rendez-vous", list.length, before, nf), kpi("Patients venus", came(list), null, nf), kpi("Consultations terminées", n("COMPLETED"), null, nf), kpi("Absents", n("MISSED"), null, nf), kpi("Taux de présence", past ? (came(list) / past) * 100 : 0, null, pct, "parmi les rendez-vous passés")],
        charts: [
          pie("Rendez-vous par statut", "count", (Object.keys(APPT_STATUS) as (keyof typeof APPT_STATUS)[]).map((s) => ({ label: APPT_STATUS[s], value: n(s) })), "Aucun rendez-vous sur la période."),
          { kind: "line", title: "Rendez-vous par période", unit: "count", series: [series("Rendez-vous", bs, list.map((x) => ({ at: x.scheduledAt })))] },
        ],
        tables: [{ title: "Par médecin", columns: ["Médecin", "Total", "Venus", "Terminés", "Absents", "Annulés"], widths: [155, 64, 64, 64, 64, 64], align: ["left", "right", "right", "right", "right", "right"],
          rows: [...new Set(list.map((x) => x.doctorId))].map((id) => { const l = list.filter((x) => x.doctorId === id); return [dr(id), String(l.length), String(came(l)), String(l.filter((x) => x.status === "COMPLETED").length), String(l.filter((x) => x.status === "MISSED").length), String(l.filter((x) => x.status === "CANCELLED").length)]; }) }],
        notes: [] };
    },
  },
  laboratoire: {
    label: "Laboratoire et banque de sang", description: "Analyses par catégorie, résultats normaux / anormaux / critiques, délai de rendu, poches de sang.",
    allowed: (a) => can(a, "laboratory", "view"),
    async build(a, { f, P, bs }) {
      const items = await db.labRequestItem.findMany({ where: { labRequest: { requestedAt: range(f), status: { not: "CANCELLED" } } }, select: { interpretation: true, labTest: { select: { category: true } }, labRequest: { select: { requestedAt: true, validatedAt: true } } } });
      const itemsB = await db.labRequestItem.findMany({ where: { labRequest: { requestedAt: range(P), status: { not: "CANCELLED" } } }, select: { labTest: { select: { category: true } } } });
      const done = items.filter((i) => i.labRequest.validatedAt);
      const hours = done.length ? done.reduce((x, i) => x + (i.labRequest.validatedAt!.getTime() - i.labRequest.requestedAt.getTime()) / 3600e3, 0) / done.length : 0;
      const units = await db.bloodUnit.findMany({ where: { status: "AVAILABLE" }, select: { bloodGroup: true } });
      const cats = [...new Set([...items, ...itemsB].map((i) => i.labTest.category ?? "Sans catégorie"))];
      const t = await laboratory(a, { from: f.from, to: f.to });
      return { key: "laboratoire", title: "Rapport du laboratoire", description: this.description,
        kpis: [kpi("Analyses", items.length, itemsB.length, nf), kpi("Résultats critiques", items.filter((i) => i.interpretation === "CRITICAL").length, null, nf), kpi("Résultats anormaux", items.length ? (items.filter((i) => i.interpretation === "ABNORMAL").length / items.length) * 100 : 0, null, pct), kpi("Délai moyen de rendu (demande à validation)", hours, null, (n) => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} h`), kpi("Poches de sang disponibles", units.length, null, nf)],
        charts: [
          compareBars("Analyses par catégorie", "count", cats.map((c) => ({ label: c, now: items.filter((i) => (i.labTest.category ?? "Sans catégorie") === c).length, before: itemsB.filter((i) => (i.labTest.category ?? "Sans catégorie") === c).length })), "Aucune analyse sur les deux périodes."),
          pie("Interprétation des résultats", "count", [{ label: "Normal", value: items.filter((i) => i.interpretation === "NORMAL").length }, { label: "Anormal", value: items.filter((i) => i.interpretation === "ABNORMAL").length }, { label: "Critique", value: items.filter((i) => i.interpretation === "CRITICAL").length }], "Aucun résultat interprété."),
          { kind: "line", title: "Analyses demandées par période", unit: "count", series: [series("Analyses", bs, items.map((i) => ({ at: i.labRequest.requestedAt })))] },
          { kind: "bar", title: "Poches de sang disponibles par groupe", unit: "count", series: [{ name: "Poches", points: Object.entries(BLOOD_GROUP).map(([g, l]) => ({ label: l, value: units.filter((u) => u.bloodGroup === g).length })) }], empty: units.length ? undefined : "Aucune poche disponible." },
        ], tables: t.tables, notes: [] };
    },
  },
  pharmacie: {
    label: "Pharmacie", description: "Ventes, produits les plus délivrés, état et valeur du stock, péremptions.",
    allowed: (a) => can(a, "pharmacy", "view") || fin(a),
    async build(a, { f, P, rate, bs }) {
      const [sales, salesB, items, products] = await Promise.all([
        db.sale.findMany({ where: { createdAt: range(f) }, select: { createdAt: true, total: true, currency: true } }),
        db.sale.findMany({ where: { createdAt: range(P) }, select: { total: true, currency: true } }),
        db.stockMovement.groupBy({ by: ["productId"], where: { at: range(f), type: { in: ["SALE", "PATIENT_CONSUMPTION"] } }, _sum: { quantity: true } }),
        db.product.findMany({ where: { active: true }, select: { id: true, name: true, quantityOnHand: true, minStockLevel: true } }),
      ]);
      const sum = (rows: { total: Prisma.Decimal; currency: Currency }[]) => rows.reduce((x, s) => x + toUsd(s.total, s.currency, rate), 0);
      const top = items.map((i) => ({ label: products.find((p) => p.id === i.productId)?.name ?? "—", value: Math.abs(i._sum.quantity ?? 0) })).sort((x, y) => y.value - x.value).slice(0, 8);
      const rx = await db.prescription.count({ where: { dispensedAt: range(f) } });
      const t = await pharmacy(a, { from: f.from, to: f.to });
      return { key: "pharmacie", title: "Rapport de la pharmacie", description: this.description,
        kpis: [kpi("Ventes (équiv. USD)", sum(sales), sum(salesB), usd), kpi("Ordonnances délivrées", rx, null, nf), kpi("Ruptures", products.filter((p) => p.quantityOnHand === 0).length, null, nf), kpi("Produits en stock bas", products.filter((p) => p.quantityOnHand > 0 && p.quantityOnHand <= p.minStockLevel).length, null, nf)],
        charts: [
          { kind: "line", title: "Ventes de la pharmacie (équivalent USD)", unit: "money", series: [series("Ventes", bs, sales.map((s) => ({ at: s.createdAt, v: toUsd(s.total, s.currency, rate) })))] },
          { kind: "bar", title: "Produits les plus délivrés (unités)", unit: "count", series: [{ name: "Unités", points: top }], empty: top.length ? undefined : "Aucune sortie de stock sur la période." },
          pie("État du stock", "count", [{ label: "Stock suffisant", value: products.filter((p) => p.quantityOnHand > p.minStockLevel).length }, { label: "Stock bas", value: products.filter((p) => p.quantityOnHand > 0 && p.quantityOnHand <= p.minStockLevel).length }, { label: "Rupture", value: products.filter((p) => p.quantityOnHand === 0).length }], "Aucun produit."),
        ], tables: t.tables, notes: [] };
    },
  },
  hospitalisation: {
    label: "Hospitalisation et lits", description: "Admissions par type, sorties, durée moyenne de séjour, occupation des lits par chambre.",
    allowed: (a) => can(a, "hospitalization", "view"),
    async build(a, { f, P, bs }) {
      const [adm, admB, dis, births] = await Promise.all([
        db.admission.findMany({ where: { admittedAt: range(f) }, select: { admittedAt: true, type: true } }), db.admission.count({ where: { admittedAt: range(P) } }),
        db.admission.findMany({ where: { dischargedAt: range(f) }, select: { admittedAt: true, dischargedAt: true } }),
        db.maternityRecord.count({ where: { context: "MATERNITY_DELIVERY", recordedAt: range(f) } }),
      ]);
      const occ = await bedOccupancy(f.from, f.to);
      const cap = occ.reduce((x, r) => x + r.capacity, 0), nights = occ.reduce((x, r) => x + r.nights, 0);
      const los = dis.length ? dis.reduce((x, d) => x + (d.dischargedAt!.getTime() - d.admittedAt.getTime()) / 86400e3, 0) / dis.length : 0;
      const TYPE: Record<string, string> = { EMERGENCY: "Urgences", HOSPITALIZATION: "Hospitalisation", MATERNITY: "Maternité" };
      const t = await occupancy(a, { from: f.from, to: f.to });
      return { key: "hospitalisation", title: "Rapport d'hospitalisation et d'occupation des lits", description: this.description,
        kpis: [kpi("Admissions", adm.length, admB, nf), kpi("Sorties", dis.length, null, nf), kpi("Durée moyenne de séjour", los, null, (n) => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} j`), kpi("Taux d'occupation", cap ? (nights / cap) * 100 : 0, null, pct, `${nights} nuits occupées`), kpi("Accouchements enregistrés", births, null, nf)],
        charts: [
          { kind: "bar", title: "Occupation par chambre (%)", unit: "percent", series: [{ name: "Occupation", points: occ.map((r) => ({ label: r.room.code, value: r.rate })) }], empty: occ.length ? undefined : "Aucune chambre." },
          pie("Admissions par type", "count", Object.keys(TYPE).map((k) => ({ label: TYPE[k], value: adm.filter((x) => x.type === k).length })), "Aucune admission sur la période."),
          { kind: "line", title: "Admissions par période", unit: "count", series: [series("Admissions", bs, adm.map((x) => ({ at: x.admittedAt })))] },
        ], tables: t.tables, notes: [] };
    },
  },
  personnel: {
    label: "Ressources humaines", description: "Effectifs par département et par statut, congés, masse salariale des bulletins de paie.",
    allowed: (a) => can(a, "hr", "view"),
    async build(_a, { f }) {
      const [emps, leaves, slips, deps] = await Promise.all([
        db.employee.findMany({ where: f.departmentId ? { departmentId: f.departmentId } : {}, select: { status: true, departmentId: true, position: true } }),
        db.leaveRequest.findMany({ where: { startDate: { lt: f.to }, endDate: { gte: f.from }, ...(f.departmentId ? { employee: { departmentId: f.departmentId } } : {}) }, select: { type: true, status: true, startDate: true, endDate: true } }),
        db.payslip.findMany({ where: { period: { gte: new Date(f.from.getTime() + TZ).toISOString().slice(0, 7), lte: new Date(f.to.getTime() - 1 + TZ).toISOString().slice(0, 7) } }, orderBy: { version: "desc" }, select: { employeeId: true, period: true, netPayable: true, currency: true } }),
        db.department.findMany({ select: { id: true, name: true } }),
      ]);
      const latest = [...new Map(slips.map((s) => [`${s.employeeId}:${s.period}`, s])).values()];
      const masse = latest.filter((s) => s.currency === "USD").reduce((x, s) => x + Number(s.netPayable), 0);
      const days = leaves.filter((l) => l.status === "APPROVED").reduce((x, l) => x + Math.round((l.endDate.getTime() - l.startDate.getTime()) / 86400e3) + 1, 0);
      const ST: Record<string, string> = { ACTIVE: "Actifs", SUSPENDED: "Suspendus", LEFT: "Partis" };
      const depName = (id: string | null) => deps.find((d) => d.id === id)?.name ?? "Sans département";
      const active = emps.filter((e) => e.status === "ACTIVE");
      return { key: "personnel", title: "Rapport des ressources humaines", description: this.description,
        kpis: [kpi("Effectif actif", active.length, null, nf), kpi("Congés demandés", leaves.length, null, nf, `${leaves.filter((l) => l.status === "PENDING").length} en attente`), kpi("Jours de congé accordés", days, null, nf), kpi("Masse salariale nette (USD)", masse, null, usd, "bulletins de paie de la période")],
        charts: [
          { kind: "bar", title: "Effectif actif par département", unit: "count", series: [{ name: "Employés", points: [...new Set(active.map((e) => e.departmentId))].map((d) => ({ label: depName(d), value: active.filter((e) => e.departmentId === d).length })).sort((x, y) => y.value - x.value).slice(0, 8) }], empty: active.length ? undefined : "Aucun employé actif." },
          pie("Personnel par statut", "count", Object.keys(ST).map((s) => ({ label: ST[s], value: emps.filter((e) => e.status === s).length })), "Aucun employé."),
          pie("Congés par type", "count", [...new Set(leaves.map((l) => l.type))].map((t) => ({ label: t, value: leaves.filter((l) => l.type === t).length })), "Aucun congé sur la période."),
        ],
        tables: [{ title: "Effectif par département", columns: ["Département", "Actifs", "Suspendus", "Partis"], widths: [225, 90, 90, 90], align: ["left", "right", "right", "right"],
          rows: [...new Set(emps.map((e) => e.departmentId))].map((d) => [depName(d), ...["ACTIVE", "SUSPENDED", "LEFT"].map((s) => String(emps.filter((e) => e.departmentId === d && e.status === s).length))]) }],
        notes: ["Présences, retards et absences : CMDI Pro n'enregistre pas encore le pointage du personnel ; ces indicateurs ne peuvent donc pas être calculés. Seuls les congés sont suivis."] };
    },
  },
  departements: {
    label: "Départements", description: "Consultations, passages, analyses, prestations facturées, dépenses et effectif de chaque département (ou d'un seul, choisi dans le filtre).",
    allowed: (a) => can(a, "reports", "view"),
    async build(a, { f, rate, deptName }) {
      const deps = await db.department.findMany({ where: { active: true, ...(f.departmentId ? { id: f.departmentId } : {}) }, orderBy: { name: "asc" }, select: { id: true, name: true } });
      const rows = await Promise.all(deps.map(async (d) => {
        const viaSpecialty = { consultations: { some: { specialty: { departments: { some: { departmentId: d.id } } } } } };
        const [cons, visits, labs, charges, exps, staff] = await Promise.all([
          db.consultation.count({ where: consWhere(f, d.id) }),
          db.visit.count({ where: { arrivedAt: range(f), status: { not: "CANCELLED" }, OR: [{ orientedToDepartmentId: d.id }, viaSpecialty] } }),
          db.labRequestItem.count({ where: { labRequest: { requestedAt: range(f), status: { not: "CANCELLED" }, OR: [{ departmentId: d.id }, { consultation: { specialty: { departments: { some: { departmentId: d.id } } } } }] } } }),
          db.charge.findMany({ where: { status: "ACTIVE", createdAt: range(f), OR: [{ departmentId: d.id }, { departmentId: null, visit: viaSpecialty }] }, select: { total: true, currency: true } }),
          fin(a) ? expTotals(f, rate, d.id) : Promise.resolve(0),
          db.employee.count({ where: { departmentId: d.id, status: "ACTIVE" } }),
        ]);
        return { name: d.name, cons, visits, labs, billed: charges.reduce((x, c) => x + toUsd(c.total, c.currency, rate), 0), exps, staff };
      }));
      const one = f.departmentId ? rows[0] : null;
      const sum = (k: "cons" | "visits" | "labs" | "billed") => rows.reduce((x, r) => x + r[k], 0);
      const top = (k: "cons" | "billed") => rows.map((r) => ({ label: r.name, value: r[k] })).filter((p) => p.value).sort((x, y) => y.value - x.value).slice(0, 8);
      return { key: "departements", title: deptName ? `Rapport du département — ${deptName}` : "Rapport par département", description: this.description,
        kpis: one ? [kpi("Consultations", one.cons, null, nf), kpi("Passages", one.visits, null, nf), kpi("Analyses", one.labs, null, nf), kpi("Prestations facturées (équiv. USD)", one.billed, null, usd), ...(fin(a) ? [kpi("Dépenses payées", one.exps, null, usd)] : []), kpi("Effectif actif", one.staff, null, nf)]
          : [kpi("Départements actifs", rows.length, null, nf), kpi("Consultations rattachées", sum("cons"), null, nf), kpi("Prestations rattachées (équiv. USD)", sum("billed"), null, usd)],
        charts: [
          { kind: "bar", title: "Consultations par département", unit: "count", series: [{ name: "Consultations", points: top("cons") }], empty: top("cons").length ? undefined : "Aucune consultation rattachée à un département sur la période." },
          { kind: "bar", title: "Prestations facturées par département (équiv. USD)", unit: "money", series: [{ name: "Prestations", points: top("billed") }], empty: top("billed").length ? undefined : "Aucune prestation rattachée à un département sur la période." },
        ],
        tables: [{ title: "Indicateurs par département", columns: ["Département", "Consult.", "Passages", "Analyses", "Prestations (USD)", ...(fin(a) ? ["Dépenses (USD)"] : []), "Effectif"], widths: fin(a) ? [130, 55, 55, 55, 80, 70, 50] : [150, 60, 60, 60, 105, 60], align: ["left", "right", "right", "right", "right", "right", "right"],
          rows: rows.map((r) => [r.name, String(r.cons), String(r.visits), String(r.labs), r.billed.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), ...(fin(a) ? [r.exps.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })] : []), String(r.staff)]) }],
        notes: ["Rattachement à un département : par la spécialité de la consultation (Paramètres → Spécialités médicales), l'orientation faite à la réception ou le département saisi sur la prestation. Une spécialité partagée par plusieurs départements compte pour chacun."] };
    },
  },
  entreprises: {
    label: "Entreprises sous convention", description: "Bons de prise en charge, prestations couvertes et sommes dues par chaque entreprise.",
    allowed: (a) => can(a, "billing", "update") || can(a, "cash", "update") || fin(a),
    async build(a, { f, P, rate }) {
      const [companies, vouchers, vouchersB, charges, invoices] = await Promise.all([
        db.company.findMany({ select: { id: true, name: true } }),
        db.coverageVoucher.findMany({ where: { registeredAt: range(f) }, select: { companyId: true } }),
        db.coverageVoucher.findMany({ where: { registeredAt: range(P) }, select: { companyId: true } }),
        db.charge.findMany({ where: { companyId: { not: null }, status: "ACTIVE", createdAt: range(f) }, select: { companyId: true, total: true, currency: true } }),
        db.invoice.findMany({ where: { type: "COMPANY", status: { in: ["ISSUED", "PARTIALLY_PAID"] } }, select: { companyId: true, total: true, amountPaid: true, currency: true } }),
      ]);
      const covered = (id: string) => charges.filter((c) => c.companyId === id).reduce((x, c) => x + toUsd(c.total, c.currency, rate), 0);
      const due = (id: string) => invoices.filter((i) => i.companyId === id).reduce((x, i) => x + toUsd(i.total.sub(i.amountPaid), i.currency, rate), 0);
      const t = f.companyId ? await companyReport(a, { from: f.from, to: f.to, companyId: f.companyId }) : null;
      return { key: "entreprises", title: "Rapport des entreprises sous convention", description: this.description,
        kpis: [kpi("Bons enregistrés", vouchers.length, vouchersB.length, nf), kpi("Prestations prises en charge", charges.reduce((x, c) => x + toUsd(c.total, c.currency, rate), 0), null, usd), kpi("Reste dû par les entreprises", companies.reduce((x, c) => x + due(c.id), 0), null, usd)],
        charts: [
          pie("Sommes dues par entreprise", "money", companies.map((c) => ({ label: c.name, value: due(c.id) })), "Aucune somme due."),
          compareBars("Bons de prise en charge par entreprise", "count", companies.map((c) => ({ label: c.name, now: vouchers.filter((v) => v.companyId === c.id).length, before: vouchersB.filter((v) => v.companyId === c.id).length })), "Aucun bon sur les deux périodes."),
        ],
        tables: [{ title: "Par entreprise", columns: ["Entreprise", "Bons", "Pris en charge (USD)", "Reste dû (USD)"], widths: [205, 70, 110, 110], align: ["left", "right", "right", "right"], rows: companies.map((c) => [c.name, String(vouchers.filter((v) => v.companyId === c.id).length), covered(c.id).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), due(c.id).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })]) }, ...(t?.tables ?? [])],
        notes: [] };
    },
  },
  cahier: {
    label: "Cahier d'un patient", description: "Toutes les entrées du cahier d'un patient sur la période (selon ce que votre rôle peut lire).",
    allowed: (a) => can(a, "patients", "view"), needs: "patient",
    async build(a, { f }) {
      if (!f.patientId) throw new ValidationError("Pour le cahier d'un patient, indiquez son numéro de dossier.", "patient");
      if (f.patientId === "introuvable") throw new ValidationError("Aucun patient ne porte ce numéro de dossier.", "patient");
      const r = await patientBook(a, { from: f.from, to: f.to, patientId: f.patientId });
      return { key: "cahier", title: r.title, description: r.subtitle, kpis: [kpi("Entrées du cahier", r.tables[0]?.rows.length ?? 0, null, nf)], charts: [], tables: r.tables, notes: r.notes ?? [] };
    },
  },
};

export const CATEGORY_ORDER = ["general", "finances", "caisses", "activite", "rendezvous", "laboratoire", "pharmacie", "hospitalisation", "personnel", "departements", "entreprises", "cahier"] as const;
/** Catégories visibles par la personne (selon les droits de son rôle). */
export const categoriesFor = (a: Actor) => CATEGORY_ORDER.filter((k) => CATEGORIES[k].allowed(a)).map((k) => ({ key: k, label: CATEGORIES[k].label, description: CATEGORIES[k].description, needs: CATEGORIES[k].needs }));

export async function buildSections(actor: Actor, keys: string[], f: HubFilter) {
  const allowed = categoriesFor(actor).map((c) => c.key as string);
  const wanted = keys.filter((k) => CATEGORIES[k]);
  if (wanted.some((k) => !allowed.includes(k))) throw new ForbiddenError("Ce rapport n'appartient pas à votre service.");
  const rate = await currentRate();
  const deptName = f.departmentId ? (await db.department.findUnique({ where: { id: f.departmentId }, select: { name: true } }))?.name ?? null : null;
  const ctx: Ctx = { f, P: previous(f), rate, bs: buckets(f.from, f.to), deptName };
  const out: Section[] = [];
  for (const k of wanted) out.push(await CATEGORIES[k].build(actor, ctx));
  return { sections: out, deptName };
}
void D;

export const unitFmt = (u: Chart["unit"]) => (u === "money" ? usd : u === "percent" ? pct : nf);
const day = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Africa/Lubumbashi" });
export const periodLabel = (f: HubFilter) => `Du ${day(f.from)} au ${day(new Date(f.to.getTime() - 1))}`;

/** Un seul PDF A4 qui réunit les catégories choisies : indicateurs, graphiques et tableaux détaillés. */
export async function hubPdf(actor: Actor, keys: string[], f: HubFilter) {
  if (!keys.length) throw new ValidationError("Choisissez au moins une catégorie de rapport.", "categories");
  const { sections, deptName } = await buildSections(actor, keys, f);
  const number = await documentNumber("REPORT");
  const title = sections.length === 1 ? sections[0].title : "Rapport consolidé";
  const P = previous(f);
  const subtitle = [periodLabel(f), deptName ? `Département : ${deptName}` : "Tous les départements", `Comparaison : ${periodLabel({ ...f, ...P })}`].join(" · ");
  const now = new Date();
  const pdf = await createPdf({ title, reference: number, date: now, subtitle: `${subtitle}\nGénéré le ${now.toLocaleString("fr-FR", { timeZone: "Africa/Lubumbashi", dateStyle: "long", timeStyle: "short" })} par ${actor.displayName}` }, (doc) => {
    if (sections.length > 1) {
      section(doc, "Contenu du rapport");
      sections.forEach((s, i) => paragraph(doc, `${i + 1}. ${s.title} — ${s.description}`));
    }
    sections.forEach((s, i) => {
      if (i > 0 || sections.length > 1) doc.addPage();
      if (sections.length > 1) doc.fillColor("#0f3fa3").font("Helvetica-Bold").fontSize(14).text(`${i + 1}. ${s.title}`, 50, doc.y);
      doc.fillColor("#555555").font("Helvetica").fontSize(9).text(s.description, 50, doc.y, { width: 495 });
      doc.moveDown(0.6);
      if (s.kpis.length) kpiGrid(doc, s.kpis);
      for (const c of s.charts) {
        const pts = c.series.flatMap((x) => x.points);
        if (c.empty || !pts.length || pts.every((p) => !p.value)) { section(doc, c.title); paragraph(doc, c.empty ?? "Aucune donnée sur la période."); continue; }
        if (c.kind === "pie") pieChart(doc, c.title, c.series[0].points, unitFmt(c.unit));
        else if (c.kind === "line") lineChart(doc, c.title, c.series);
        else barChart(doc, c.title, c.series, unitFmt(c.unit));
      }
      for (const t of s.tables) {
        section(doc, t.title ?? "Détail");
        if (!t.rows.length) { paragraph(doc, "Aucune donnée."); continue; }
        table(doc, t.columns, t.widths ?? Array(t.columns.length).fill(Math.floor(495 / t.columns.length)), t.rows, t.align ?? []);
      }
      for (const n of s.notes) paragraph(doc, `Note : ${n}`);
    });
  });
  const d = await storeDocument({ type: "REPORT", folder: reportFolder(keys), departmentId: f.departmentId ?? null, title: `${title} — ${periodLabel(f)}`.slice(0, 200), pdf, number, createdById: actor.userId, patientId: f.patientId ?? null });
  await audit(actor, { action: "EXPORT", module: "reports", entityType: "Document", entityId: d.id, details: { categories: keys, departmentId: f.departmentId ?? null, format: "pdf" } });
  return { pdf, number };
}
