import Link from "next/link";
import { requirePage } from "@/server/auth/current";
import { can } from "@/server/auth/actor";
import { fmtMoney, listCredits, listDebts } from "@/server/services/billing";
import { displayName } from "@/server/services/patients";
import { Card, EmptyState, PageHeader, StatCard } from "@/components/ui/card";
import { CreditDecision } from "@/components/billing/billing-forms";
import { FinanceNav } from "@/components/finance/finance-nav";
import { buttonClass } from "@/components/ui/button-class";
import { fmtDateTime } from "@/lib/labels";

export const metadata = { title: "Validation des crédits et dettes" };
export default async function Page() {
  const actor = await requirePage("finance", "view");
  const [pending, debts] = await Promise.all([can(actor, "credit", "view") ? listCredits(actor, "PENDING") : [], listDebts(actor, true)]);
  const now = Date.now();
  const overdue = debts.filter((d) => d.dueDate && d.dueDate.getTime() < now);
  const owed = (cur: "USD" | "CDF") => debts.filter((d) => d.currency === cur).reduce((a, d) => a + Number(d.invoice.total.sub(d.invoice.amountPaid)), 0);
  return (<>
    <PageHeader title="Validation des crédits et dettes" subtitle="Un crédit n'est pas une recette : seuls les remboursements réellement reçus alimentent la caisse." actions={<Link href="/credits" className={buttonClass("secondary")}>Suivi Crédits & Dettes</Link>} />
    <FinanceNav current="credits" />
    <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard label="Demandes en attente" value={String(pending.length)} tone="amber" />
      <StatCard label="Dettes ouvertes" value={String(debts.length)} />
      <StatCard label="Échéances dépassées" value={String(overdue.length)} tone="red" />
      <StatCard label="Reste dû" value={`${fmtMoney(owed("USD"), "USD")} · ${fmtMoney(owed("CDF"), "CDF")}`} />
    </div>
    {pending.length === 0 ? <EmptyState title="Aucune demande de crédit en attente." /> : <ul className="space-y-3">{pending.map((c) => (
      <li key={c.id}><Card>
        <p className="font-semibold"><Link href={`/patients/${c.patientId}`} className="hover:underline">{displayName(c.patient)}</Link> — {fmtMoney(c.amount, c.currency)}</p>
        <p className="text-sm text-muted">Facture <Link href={`/caisse/factures/${c.invoiceId}`} className="hover:underline">{c.invoice.number}</Link> · demandé le {fmtDateTime(c.requestedAt)}</p>
        <p className="mt-2 text-sm">Motif : {c.reason}</p>
        {can(actor, "credit", "validate") ? <div className="mt-3"><CreditDecision id={c.id} /></div> : <p className="mt-2 text-xs text-muted">Décision réservée au Directeur général.</p>}
      </Card></li>))}</ul>}
  </>);
}
