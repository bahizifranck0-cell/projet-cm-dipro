import Link from "next/link";
import { redirect } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { requireActor } from "@/server/auth/current";
import { can } from "@/server/auth/actor";
import { directorDashboard } from "@/server/services/dashboard";
import { fmtMoney } from "@/server/services/billing";
import { listDepartments } from "@/server/services/departments";
import { displayName } from "@/server/services/patients";
import { REGISTER_LABEL } from "@/server/services/cash";
import { Card, EmptyState, PageHeader, StatCard } from "@/components/ui/card";
import { MonthBars } from "@/components/ui/month-bars";
import { buttonClass } from "@/components/ui/button-class";
import { parseFilter } from "../rapports/filters";

// §10 : tableau de bord central du directeur général — période et service au choix, comparaison à la période précédente.
export const metadata = { title: "Tableau de bord du directeur" };
const usd = (v: { toString(): string } | number) => fmtMoney(v.toString(), "USD");
const delta = (now: number, before: number) => {
  if (!before && !now) return "= période précédente";
  if (!before) return "nouveau sur la période";
  const p = Math.round(((now - before) / Math.abs(before)) * 100);
  return `${p > 0 ? "▲ +" : p < 0 ? "▼ " : "= "}${p} % vs période précédente`;
};
const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (<section aria-label={title} className="space-y-3"><h2 className="text-lg font-semibold">{title}</h2>{children}</section>);
const Row = ({ items }: { items: { label: string; value: string | number; hint?: string; tone?: "blue" | "green" | "amber" | "red" }[] }) => (
  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{items.map((i) => <div key={i.label}><StatCard label={i.label} value={i.value} tone={i.tone} />{i.hint && <p className="mt-1 px-1 text-xs text-muted">{i.hint}</p>}</div>)}</div>);

export default async function Page({ searchParams }: { searchParams: Promise<{ du?: string; au?: string; service?: string }> }) {
  const actor = await requireActor();
  if (!can(actor, "expenses", "validate") || !can(actor, "reports", "view") || !can(actor, "finance", "view")) redirect("/acces-refuse");
  const sp = await searchParams;
  const f = parseFilter(sp);
  const [d, deps] = await Promise.all([directorDashboard(actor, { from: f.from, to: f.to, departmentId: sp.service || undefined }), listDepartments(true)]);
  const fi = d.finances, ac = d.activity;
  const decisions = d.alerts.expenses.length + d.alerts.credits.length;
  return (<div className="space-y-7">
    <PageHeader title="Tableau de bord du directeur" subtitle={`Montants en équivalent USD${d.rate ? ` (CDF au taux du jour : 1 USD = ${d.rate.toString()} CDF)` : " (aucun taux : montants CDF non convertis)"}`} />
    <form className="glass grid gap-3 rounded-2xl p-4 sm:grid-cols-2 lg:grid-cols-4 lg:items-end" role="search" aria-label="Période et service">
      <label className="block text-sm"><span className="mb-1 block text-muted">Du</span><input type="date" name="du" defaultValue={f.du} className="field" /></label>
      <label className="block text-sm"><span className="mb-1 block text-muted">Au</span><input type="date" name="au" defaultValue={f.au} className="field" /></label>
      <label className="block text-sm"><span className="mb-1 block text-muted">Service (activité)</span><select name="service" defaultValue={sp.service ?? ""} className="field"><option value="">Tous les services</option>{deps.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <button className={buttonClass("secondary")}>Afficher</button>
    </form>

    <Section title={`Décisions en attente (${decisions})`}>
      {decisions === 0 ? <p className="text-sm text-muted">Aucune décision en attente.</p> : (
        <ul className="glass divide-y divide-white/10 rounded-2xl text-sm">
          {d.alerts.expenses.map((e) => <li key={e.id} className="flex flex-wrap items-center gap-2 p-3"><span className="flex-1">Dépense {e.number} — {e.beneficiary ? `${e.beneficiary} : ` : ""}{e.description}</span><strong className="tabular-nums">{fmtMoney(e.amount, e.currency)}</strong><Link href="/finance/depenses" className={buttonClass("secondary")}>Décider</Link></li>)}
          {d.alerts.credits.map((c) => <li key={c.id} className="flex flex-wrap items-center gap-2 p-3"><span className="flex-1">Sortie sans paiement — {displayName(c.patient)} : {c.reason}</span><strong className="tabular-nums">{fmtMoney(c.amount, c.currency)}</strong><Link href="/credits" className={buttonClass("secondary")}>Décider</Link></li>)}
        </ul>)}
    </Section>

    <Section title="Alertes">
      {(() => {
        const list = [
          ...d.alerts.critical.map((r) => ({ k: r.id, t: `Résultat critique ${r.number} — ${displayName(r.patient)}`, href: `/laboratoire/${r.id}` })),
          ...(d.alerts.ruptures ? [{ k: "rupt", t: `${d.alerts.ruptures} produit(s) en rupture de stock`, href: "/pharmacie" }] : []),
          ...(d.alerts.variances ? [{ k: "var", t: `${d.alerts.variances} écart(s) de caisse sur la période`, href: "/caisse?vue=historique" }] : []),
          ...(d.alerts.syncLate ? [{ k: "sync", t: `Synchronisation en retard (depuis le ${d.alerts.syncOldest!.toLocaleString("fr-FR", { timeZone: "Africa/Lubumbashi" })})`, href: "/" }] : []),
        ];
        return list.length === 0 ? <p className="text-sm text-muted">Aucune alerte.</p> : <ul className="space-y-2">{list.map((a) => <li key={a.k}><Link href={a.href} className="flex items-center gap-2 rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm hover:bg-danger/20"><AlertTriangle className="size-4 shrink-0" aria-hidden />{a.t}</Link></li>)}</ul>;
      })()}
    </Section>

    <Section title="Finances">
      <Row items={[
        { label: "Recettes du jour", value: usd(fi.revDay), tone: "green" }, { label: "Recettes 7 jours", value: usd(fi.revWeek), tone: "green" }, { label: "Recettes 30 jours", value: usd(fi.revMonth), tone: "green" },
        { label: "Recettes de la période", value: usd(fi.rev), tone: "green", hint: delta(Number(fi.rev), Number(fi.revPrev)) },
        { label: "Dépenses de la période", value: usd(fi.exp), tone: "red", hint: delta(Number(fi.exp), Number(fi.expPrev)) },
        { label: "Résultat (recettes − dépenses)", value: usd(fi.result), tone: fi.result.gte(0) ? "blue" : "amber", hint: delta(Number(fi.result), Number(fi.resultPrev)) },
        { label: "Impayés des patients", value: fi.unpaid.map((u) => fmtMoney(u.v, u.currency)).join(" · "), tone: "amber" },
        { label: "Créances des entreprises", value: fi.companies.length ? (["USD", "CDF"] as const).map((c) => fmtMoney(fi.companies.reduce((a, x) => a + Number(x.invoicesDue[c] ?? 0) + Number(x.notYetBilled[c] ?? 0), 0), c)).join(" · ") : "—" },
      ]} />
      <div className="grid gap-3 lg:grid-cols-2">
        <Card><h3 className="mb-2 font-semibold">Recettes par service (période)</h3>
          {Object.keys(fi.byService).length === 0 ? <p className="text-sm text-muted">Aucun encaissement.</p> : <ul className="space-y-1 text-sm">{Object.entries(fi.byService).map(([k, v]) => <li key={k} className="flex justify-between gap-2"><span>{k}</span><span className="tabular-nums">{Object.entries(v).map(([c, x]) => fmtMoney(x, c as "USD")).join(" · ")}</span></li>)}</ul>}</Card>
        <Card><h3 className="mb-2 font-semibold">Solde de chaque caisse</h3>
          <ul className="space-y-1 text-sm">{fi.registers.map((r) => <li key={r.register} className="flex justify-between gap-2"><span>{REGISTER_LABEL[r.register]}</span><span className="tabular-nums">{r.rows.filter((x) => x.open).map((x) => fmtMoney(x.balance, x.currency)).join(" · ") || "fermée"}</span></li>)}</ul>
          {fi.variances.length > 0 && <p className="mt-2 text-sm text-[#ffd0d5]">Écarts de caisse sur la période : {Object.entries(fi.variances.reduce((acc, v) => { const k = `${v.register}|${v.currency}`; acc[k] = { n: (acc[k]?.n ?? 0) + 1, sum: (acc[k]?.sum ?? 0) + Number(v.difference ?? 0) }; return acc; }, {} as Record<string, { n: number; sum: number }>)).map(([k, x]) => { const [r, c] = k.split("|"); return `${REGISTER_LABEL[r as "MAIN"]} : ${x.n} clôture${x.n > 1 ? "s" : ""}, net ${x.sum >= 0 ? "+" : ""}${fmtMoney(x.sum, c as "USD")}`; }).join(" ; ")}</p>}</Card>
      </div>
    </Section>

    <Section title="Activité">
      <Row items={[
        { label: "Patients reçus", value: ac.patients.total, hint: `${ac.patients.nouveaux} nouveaux · ${ac.patients.total - ac.patients.nouveaux} anciens · ${delta(ac.patients.total, ac.patientsPrev.total)}` },
        { label: "Présents en ce moment", value: `${ac.present} + ${ac.admitted} hospitalisés`, tone: "blue" },
        { label: "Consultations", value: ac.consultations, hint: delta(ac.consultations, ac.consultationsPrev) },
        { label: "Analyses", value: ac.labs, hint: delta(ac.labs, ac.labsPrev) },
        { label: "Ordonnances", value: ac.prescriptions },
        { label: "Admissions / sorties", value: `${ac.admissions} / ${ac.discharges}` },
        { label: "Occupation des lits (maintenant)", value: `${ac.beds.rateNow} %`, hint: `${ac.beds.occupied} occupés · ${ac.beds.available} libres` },
        { label: "Occupation sur la période", value: `${ac.beds.ratePeriod} %` },
      ]} />
      <Card><h3 className="mb-2 font-semibold">Consultations par médecin</h3>
        {ac.byDoctor.length === 0 ? <p className="text-sm text-muted">Aucune consultation.</p> : <ul className="space-y-1 text-sm">{ac.byDoctor.map((x) => <li key={x.name} className="flex justify-between"><span>{x.name}</span><strong className="tabular-nums">{x.count}</strong></li>)}</ul>}</Card>
    </Section>

    <Section title="Stocks">
      <Row items={[
        { label: "Valeur du stock de médicaments", value: usd(d.stocks.stockValue), tone: "blue" },
        { label: "Ruptures", value: d.stocks.ruptures, tone: d.stocks.ruptures ? "red" : "green" },
        { label: "Lots qui périment (30 jours)", value: d.stocks.expiring, tone: d.stocks.expiring ? "amber" : "green" },
        { label: "Banque de sang (poches)", value: d.stocks.blood.reduce((a, b) => a + b.count, 0), hint: d.stocks.blood.map((b) => `${b.label} ${b.count}`).join(" · ") },
      ]} />
    </Section>

    <Section title="Évolution sur 12 mois">
      {d.evolution.every((m) => !m.revenue && !m.expenses && !m.patients) ? <EmptyState title="Pas encore de données sur 12 mois." /> : (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card><MonthBars title="Recettes (équivalent USD)" format="money" points={d.evolution.map((m) => ({ key: m.key, label: m.label, value: m.revenue }))} /></Card>
          <Card><MonthBars title="Dépenses payées (équivalent USD)" format="money" points={d.evolution.map((m) => ({ key: m.key, label: m.label, value: m.expenses }))} /></Card>
          <Card><MonthBars title="Patients reçus" format="count" points={d.evolution.map((m) => ({ key: m.key, label: m.label, value: m.patients }))} /></Card>
        </div>)}
    </Section>
  </div>);
}
