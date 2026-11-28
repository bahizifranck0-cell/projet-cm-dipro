import Link from "next/link";
import { redirect } from "next/navigation";
import { requireActor } from "@/server/auth/current";
import { can } from "@/server/auth/actor";
import { companyBalances } from "@/server/services/companies";
import { fmtMoney } from "@/server/services/billing";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/card";
import { CompanyForm } from "@/components/billing/company-forms";

// §8 : entreprises partenaires, ce que chacune doit encore (relevés non soldés + prestations pas encore relevées).
export const metadata = { title: "Entreprises sous convention" };
const sum = (r: Record<string, { toString(): string }>) => Object.entries(r).filter(([, v]) => Number(v.toString()) !== 0).map(([c, v]) => fmtMoney(v.toString(), c as "USD")).join(" · ") || "—";

export default async function Page() {
  const actor = await requireActor();
  if (!can(actor, "billing", "view") && !can(actor, "finance", "view")) redirect("/acces-refuse");
  const rows = await companyBalances(actor);
  return (<div className="space-y-5">
    <PageHeader title="Entreprises sous convention" subtitle="Le patient présente un bon : il ne paie rien, les frais sont portés au relevé mensuel de l'entreprise" />
    {(can(actor, "billing", "update") || can(actor, "settings", "update")) && <Card><h2 className="mb-3 text-lg font-semibold">Nouvelle entreprise</h2><CompanyForm /></Card>}
    {rows.length === 0 ? <EmptyState title="Aucune entreprise sous convention." /> : (
      <ul className="space-y-3">{rows.map(({ company: c, invoicesDue, notYetBilled, openInvoices }) => (
        <li key={c.id}><Link href={`/entreprises/${c.id}`} className="glass flex flex-wrap items-center gap-3 rounded-2xl p-4 hover:border-white/35">
          <div className="min-w-0 flex-1"><p className="flex flex-wrap items-center gap-2 font-semibold">{c.name} <span className="text-sm font-normal text-muted">{c.code}</span>{!c.active && <Badge tone="red">Suspendue</Badge>}</p>
            <p className="text-sm text-muted">Relevés à payer : <strong className="text-ink">{sum(invoicesDue)}</strong>{openInvoices ? ` (${openInvoices})` : ""} · pas encore relevé : {sum(notYetBilled)}</p></div>
        </Link></li>))}</ul>)}
  </div>);
}
