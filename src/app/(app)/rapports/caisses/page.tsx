// Rapports › Caisses : centralise les informations financières des trois caisses (lecture seule, aucune transaction).
// Recettes encaissées, dépenses payées, versements internes (jamais comptés comme recettes), soldes,
// factures émises / payées, crédits et remboursements, journal consolidé, avec export Excel (CSV) et PDF.
import Link from "next/link";
import { redirect } from "next/navigation";
import { FileDown, FileSpreadsheet } from "lucide-react";
import { requireActor } from "@/server/auth/current";
import { can } from "@/server/auth/actor";
import * as cash from "@/server/services/cash";
import { fmtMoney } from "@/server/services/billing";
import { db } from "@/server/db";
import { Badge, Card, EmptyState, PageHeader, StatCard } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button-class";
import { fmtDateTime } from "@/lib/labels";
import { caisseQuery, parseCaisse, type CaisseSearch } from "./params";

export const metadata = { title: "Rapports des caisses" };
export default async function Page({ searchParams }: { searchParams: Promise<CaisseSearch> }) {
  const actor = await requireActor();
  if (!can(actor, "cash", "view") && !can(actor, "finance", "view")) redirect("/acces-refuse");
  const p = parseCaisse(await searchParams);
  const { f } = p;
  const range = { gte: f.from, lt: f.to };
  const [ov, users, invoices, paid, credits, repaid] = await Promise.all([
    cash.cashOverview(actor, { ...f, take: 300 }),
    db.cashOperation.findMany({ distinct: ["createdById"], select: { createdById: true } }).then((x) => db.user.findMany({ where: { id: { in: x.map((y) => y.createdById) } }, orderBy: { username: "asc" }, select: { id: true, username: true, employee: { select: { firstName: true, lastName: true } } } })),
    db.invoice.groupBy({ by: ["currency"], where: { issuedAt: range, status: { not: "CANCELLED" }, currency: f.currency }, _sum: { total: true }, _count: true }),
    db.payment.groupBy({ by: ["currency"], where: { receivedAt: range, reversalOfId: null, currency: f.currency }, _sum: { amount: true }, _count: true }),
    db.debt.groupBy({ by: ["currency"], where: { createdAt: range, currency: f.currency }, _sum: { originalAmount: true }, _count: true }),
    db.cashOperation.groupBy({ by: ["currency"], where: { category: "dette", type: "IN", createdAt: range, currency: f.currency, register: f.register }, _sum: { amount: true } }),
  ]);
  const cur = cash.CURRENCIES.filter((c) => !f.currency || c === f.currency);
  const cats = Object.entries({ ...cash.CATEGORIES.IN, ...cash.AUTO_CATEGORIES });
  const q = caisseQuery(p);
  return (<>
    <PageHeader title="Rapports des caisses" subtitle={`Du ${p.du} au ${p.au} — lecture seule : aucune transaction ne se crée ici.`} actions={<>
      <a href={`/rapports/caisses/export?${q}`} className={buttonClass("secondary")}><FileSpreadsheet className="size-4" aria-hidden />Exporter (Excel)</a>
      <Link href={`/rapports?du=${p.du}&au=${p.au}&vue=exporter&apercu=1&cat=finances&cat=caisses`} className={buttonClass("ghost")}><FileDown className="size-4" aria-hidden />PDF</Link></>} />
    <nav aria-label="Période rapide" className="mb-3 flex flex-wrap gap-2">
      <Link href="/rapports/caisses?periode=jour" className={buttonClass("ghost")}>Rapport journalier</Link>
      <Link href="/rapports/caisses?periode=mois" className={buttonClass("ghost")}>Rapport mensuel</Link>
      <Link href="/rapports" className={buttonClass("ghost")}>Tous les rapports</Link>
    </nav>
    <form className="glass mb-5 grid gap-3 rounded-2xl p-4 sm:grid-cols-3 lg:grid-cols-6 [&>*]:min-w-0" aria-label="Filtres">
      <label className="text-sm">Du<input type="date" name="du" defaultValue={p.du} className="field mt-1" /></label>
      <label className="text-sm">Au<input type="date" name="au" defaultValue={p.au} className="field mt-1" /></label>
      <label className="text-sm">Caisse<select name="caisse" defaultValue={f.register ?? ""} className="field mt-1"><option value="">Les trois caisses</option>{cash.REGISTERS.map((r) => <option key={r} value={r}>{cash.REGISTER_LABEL[r]}</option>)}</select></label>
      <label className="text-sm">Devise<select name="devise" defaultValue={f.currency ?? ""} className="field mt-1"><option value="">USD et CDF</option><option>USD</option><option>CDF</option></select></label>
      <label className="text-sm">Utilisateur<select name="utilisateur" defaultValue={f.createdById ?? ""} className="field mt-1"><option value="">Tous</option>{users.map((u) => <option key={u.id} value={u.id}>{u.employee ? `${u.employee.firstName} ${u.employee.lastName}` : u.username}</option>)}</select></label>
      <label className="text-sm">Catégorie<select name="categorie" defaultValue={f.category ?? ""} className="field mt-1"><option value="">Toutes</option>{cats.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <div className="sm:col-span-3 lg:col-span-6"><button className={buttonClass("secondary")}>Appliquer les filtres</button></div>
    </form>

    <section aria-labelledby="r-soldes" className="mb-6">
      <h2 id="r-soldes" className="mb-2 text-lg font-semibold">Par caisse</h2>
      <div className="grid gap-3 lg:grid-cols-3 [&>*]:min-w-0">{cash.REGISTERS.filter((r) => !f.register || r === f.register).map((r) => (
        <Card key={r}><h3 className="mb-2 font-semibold">{cash.REGISTER_LABEL[r]}</h3>
          <div className="space-y-1 text-sm">{ov.totals.filter((t) => t.register === r).map((t) => {
            const bal = ov.balances.find((b) => b.register === r && b.currency === t.currency);
            return (<div key={t.currency} className="rounded-xl border border-white/10 p-2">
              <p className="mb-1 text-xs font-semibold text-muted">{t.currency}</p>
              <dl className="space-y-1">
              <div className="flex justify-between"><dt>Recettes encaissées</dt><dd className="tabular-nums">{fmtMoney(t.recettes, t.currency)}</dd></div>
              <div className="flex justify-between"><dt>Dépenses payées</dt><dd className="tabular-nums">{fmtMoney(t.depenses, t.currency)}</dd></div>
              {r !== "MAIN" ? <div className="flex justify-between"><dt>Versé à la grande caisse</dt><dd className="tabular-nums">{fmtMoney(t.versementsEnvoyes, t.currency)}</dd></div>
                : <div className="flex justify-between"><dt>Versements reçus</dt><dd className="tabular-nums">{fmtMoney(t.versementsRecus, t.currency)}</dd></div>}
              <div className="flex justify-between font-semibold"><dt>Solde actuel</dt><dd className="tabular-nums">{bal ? fmtMoney(bal.balance, t.currency) : "session fermée"}</dd></div>
              </dl>
            </div>);
          })}</div></Card>))}</div>
      <p className="mt-2 text-xs text-muted">Les versements entre caisses sont des mouvements internes : ils ne sont jamais comptés comme recettes. Une dépense approuvée mais non payée ne diminue aucun solde.</p>
    </section>

    <section aria-labelledby="r-fact" className="mb-6">
      <h2 id="r-fact" className="mb-2 text-lg font-semibold">Factures, crédits et remboursements</h2>
      {cur.map((c) => { const inv = invoices.find((x) => x.currency === c), pay = paid.find((x) => x.currency === c), cr = credits.find((x) => x.currency === c); return (
        <div key={c} className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label={`Factures émises (${c})`} value={fmtMoney(inv?._sum.total ?? 0, c)} hint={`${inv?._count ?? 0} facture(s)`} />
          <StatCard label={`Paiements reçus (${c})`} value={fmtMoney(pay?._sum.amount ?? 0, c)} tone="green" hint={`${pay?._count ?? 0} reçu(s)`} />
          <StatCard label={`Crédits accordés (${c})`} value={fmtMoney(cr?._sum.originalAmount ?? 0, c)} tone="amber" hint="engagements, pas des recettes" />
          <StatCard label={`Remboursements de dettes (${c})`} value={fmtMoney(repaid.find((x) => x.currency === c)?._sum.amount ?? 0, c)} tone="blue" />
        </div>); })}
    </section>

    <section aria-labelledby="r-journal" className="mb-6">
      <h2 id="r-journal" className="mb-2 text-lg font-semibold">Journal consolidé ({ov.ops.length}{ov.ops.length >= 300 ? "+, export pour la totalité" : ""})</h2>
      {ov.ops.length === 0 ? <EmptyState title="Aucun mouvement sur la période." /> : (
        <div className="glass scroll-area relative rounded-2xl p-3" tabIndex={0} role="region" aria-label="Journal consolidé des caisses">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead><tr className="text-muted">{["Référence", "Date", "Caisse", "Catégorie", "Motif", "Utilisateur", "Montant"].map((h) => <th key={h} className="border-b border-white/15 py-2 pr-3 font-medium">{h}</th>)}</tr></thead>
            <tbody>{ov.ops.map((o) => (
              <tr key={o.id} className="border-b border-white/8"><td className="py-1.5 pr-3">{o.number}</td><td className="pr-3">{fmtDateTime(o.createdAt)}</td><td className="pr-3">{cash.REGISTER_LABEL[o.register]}</td>
                <td className="pr-3">{cash.categoryLabel(o.category)}{cash.INTERNAL_CATEGORIES.includes(o.category) && <> <Badge tone="gray">interne</Badge></>}</td><td className="pr-3">{o.description ?? "—"}</td><td className="pr-3">{o.createdByName}</td>
                <td className={`text-right tabular-nums ${o.type === "IN" ? "text-success" : "text-[#ffd0d5]"}`}>{o.type === "IN" ? "+" : "−"}{fmtMoney(o.amount, o.currency)}</td></tr>))}</tbody>
          </table>
        </div>)}
    </section>

    <section aria-labelledby="r-vers">
      <h2 id="r-vers" className="mb-2 text-lg font-semibold">Versements entre caisses ({ov.transfers.length})</h2>
      {ov.transfers.length === 0 ? <EmptyState title="Aucun versement sur la période." /> : <ul className="space-y-2 text-sm">{ov.transfers.map((t) => (
        <li key={t.id} className="glass rounded-2xl p-3">{t.number} — {cash.REGISTER_LABEL[t.fromRegister]} → Grande caisse : {fmtMoney(t.amount, t.currency)} · {fmtDateTime(t.sentAt)} <Badge tone={t.status === "PENDING" ? "amber" : "green"}>{t.status === "PENDING" ? "À confirmer" : "Reçu"}</Badge></li>))}</ul>}
    </section>
  </>);
}
