import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, FileText } from "lucide-react";
import { requireActor } from "@/server/auth/current";
import { can } from "@/server/auth/actor";
import { companyDetail, companyStatement } from "@/server/services/companies";
import { fmtMoney, INVOICE_STATUS } from "@/server/services/billing";
import { displayName } from "@/server/services/patients";
import { db } from "@/server/db";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button-class";
import { CompanyActive, CompanyForm, IssueStatement } from "@/components/billing/company-forms";
import { fmtDateTime } from "@/lib/labels";

export const metadata = { title: "Entreprise" };
const monthOf = (d: Date) => new Date(d.getTime() + 2 * 3600e3).toISOString().slice(0, 7);

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ mois?: string }> }) {
  const actor = await requireActor();
  if (!can(actor, "billing", "view") && !can(actor, "finance", "view")) redirect("/acces-refuse");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const c = await companyDetail(actor, id);
  if (!c) notFound();
  const now = new Date(); const prev = new Date(now.getFullYear(), now.getMonth() - 1, 15);
  const period = sp.mois && /^\d{4}-\d{2}$/.test(sp.mois) ? sp.mois : monthOf(now);
  const st = await companyStatement(actor, id, period);
  const docs = await db.document.findMany({ where: { entityType: "Invoice", entityId: { in: c.invoices.map((i) => i.id) } }, orderBy: { version: "desc" } });
  const total = st.charges.reduce((a, x) => { a[x.currency] = (a[x.currency] ?? 0) + Number(x.total); return a; }, {} as Record<string, number>);
  const manage = can(actor, "billing", "update") || can(actor, "settings", "update");
  const bill = can(actor, "billing", "update") || can(actor, "cash", "update");
  return (<div className="space-y-5">
    <Link href="/entreprises" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft className="size-4" />Entreprises</Link>
    <PageHeader title={c.name} subtitle={`${c.code}${c.contactName ? ` · ${c.contactName}` : ""}${c.phone ? ` · ${c.phone}` : ""}`} actions={!c.active && <Badge tone="red">Convention suspendue</Badge>} />
    <Card>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="mr-2 text-lg font-semibold">Prestations prises en charge à relever</h2>
        {[monthOf(prev), monthOf(now)].map((m) => <Link key={m} href={`/entreprises/${id}?mois=${m}`} aria-current={m === period ? "page" : undefined} className={`rounded-full border px-3 py-1 text-sm ${m === period ? "border-brand-300 bg-brand-600/50 text-white" : "border-white/20 text-ink/80 hover:bg-white/10"}`}>jusqu&apos;à fin {m}</Link>)}
      </div>
      {st.charges.length === 0 ? <p className="text-sm text-muted">Aucune prestation à relever pour cette période.</p> : (<>
        <ul className="divide-y divide-white/10 text-sm">{st.charges.map((x) => (
          <li key={x.id} className="flex flex-wrap gap-x-4 gap-y-1 py-2"><span className="w-24 text-muted">{x.createdAt.toLocaleDateString("fr-FR")}</span><span className="min-w-0 flex-1">{x.patient ? displayName(x.patient) : "—"} · bon {x.voucherNumber} · {x.description}</span><span className="font-semibold tabular-nums">{fmtMoney(x.total, x.currency)}</span></li>))}</ul>
        <p className="mt-3 text-sm">Total : <strong>{Object.entries(total).map(([cur, v]) => fmtMoney(v, cur as "USD")).join(" · ")}</strong> (relevé en {c.currency})</p>
        {bill && <div className="mt-3"><IssueStatement id={id} period={period} /></div>}
      </>)}
    </Card>
    <Card>
      <h2 className="mb-3 text-lg font-semibold">Relevés émis</h2>
      {c.invoices.length === 0 ? <EmptyState title="Aucun relevé." /> : (
        <ul className="divide-y divide-white/10 text-sm">{c.invoices.map((i) => {
          const d = docs.find((x) => x.entityId === i.id);
          return (<li key={i.id} className="flex flex-wrap items-center gap-3 py-2">
            <Link href={`/caisse/factures/${i.id}`} className="font-semibold hover:underline">{i.number}</Link><span className="text-muted">{i.period} · émis {fmtDateTime(i.issuedAt)}</span>
            <Badge tone={i.status === "PAID" ? "green" : i.status === "CANCELLED" ? "red" : "amber"}>{INVOICE_STATUS[i.status]}</Badge>
            <span className="ml-auto tabular-nums">{fmtMoney(i.total, i.currency)} · reste {fmtMoney(i.total.sub(i.amountPaid), i.currency)}</span>
            {d && <a href={`/fichiers/documents/${d.id}`} target="_blank" className={buttonClass("secondary")}><FileText className="size-4" />Relevé PDF</a>}
          </li>);
        })}</ul>)}
    </Card>
    <Card>
      <h2 className="mb-3 text-lg font-semibold">Bons de prise en charge</h2>
      {c.vouchers.length === 0 ? <p className="text-sm text-muted">Aucun bon enregistré.</p> : (
        <ul className="divide-y divide-white/10 text-sm">{c.vouchers.map((v) => <li key={v.id} className="py-2"><strong>{v.voucherNumber}</strong> — <Link href={`/patients/${v.patientId}`} className="underline">{displayName(v.patient)}</Link>{v.holderName ? ` (titulaire : ${v.holderName})` : ""} · {fmtDateTime(v.registeredAt)}</li>)}</ul>)}
    </Card>
    {manage && <Card><h2 className="mb-3 text-lg font-semibold">Fiche de l&apos;entreprise</h2>
      <CompanyForm id={c.id} initial={{ code: c.code, name: c.name, contactName: c.contactName, phone: c.phone, email: c.email, address: c.address, currency: c.currency, notes: c.notes }} />
      <div className="mt-4 border-t border-white/10 pt-4"><CompanyActive id={c.id} active={c.active} /></div></Card>}
  </div>);
}
