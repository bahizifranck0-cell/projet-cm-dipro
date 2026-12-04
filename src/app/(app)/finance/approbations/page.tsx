import Link from "next/link";
import { requirePage } from "@/server/auth/current";
import { can } from "@/server/auth/actor";
import { listExpenses } from "@/server/services/finance";
import { fmtMoney, listCredits } from "@/server/services/billing";
import { displayName } from "@/server/services/patients";
import { Card, EmptyState, PageHeader } from "@/components/ui/card";
import { CreditDecision } from "@/components/billing/billing-forms";
import { FinanceNav } from "@/components/finance/finance-nav";
import { ExpenseCard } from "@/components/finance/expense-card";
import { fmtDateTime } from "@/lib/labels";

export const metadata = { title: "Approbations en attente" };
export default async function Page() {
  const actor = await requirePage("finance", "view");
  const [expenses, credits] = await Promise.all([listExpenses(actor, "SUBMITTED"), can(actor, "credit", "view") ? listCredits(actor, "PENDING") : []]);
  const decideE = can(actor, "expenses", "validate"), decideC = can(actor, "credit", "validate");
  return (<>
    <PageHeader title="Approbations en attente" subtitle="Le Directeur examine chaque demande (montant, motif, justificatif) puis approuve ou refuse avec un commentaire." />
    <FinanceNav current="approbations" pending={expenses.length + credits.length} />
    <section aria-labelledby="ap-dep" className="mb-6">
      <h2 id="ap-dep" className="mb-2 text-lg font-semibold">Dépenses à approuver ({expenses.length})</h2>
      {expenses.length === 0 ? <EmptyState title="Aucune dépense en attente." /> : <ul className="space-y-3">{expenses.map((e) => <ExpenseCard key={e.id} e={e} decide={decideE} />)}</ul>}
    </section>
    <section aria-labelledby="ap-cre">
      <h2 id="ap-cre" className="mb-2 text-lg font-semibold">Crédits et dettes à approuver ({credits.length})</h2>
      {credits.length === 0 ? <EmptyState title="Aucune demande de crédit en attente." /> : <ul className="space-y-3">{credits.map((c) => (
        <li key={c.id}><Card>
          <p className="font-semibold"><Link href={`/patients/${c.patientId}`} className="hover:underline">{displayName(c.patient)}</Link> — {fmtMoney(c.amount, c.currency)}</p>
          <p className="text-sm text-muted">Facture <Link href={`/caisse/factures/${c.invoiceId}`} className="hover:underline">{c.invoice.number}</Link> · demandé le {fmtDateTime(c.requestedAt)}</p>
          <p className="mt-2 text-sm">Motif : {c.reason}</p>
          {decideC ? <div className="mt-3"><CreditDecision id={c.id} /></div> : <p className="mt-2 text-xs text-muted">Décision réservée au Directeur général.</p>}
        </Card></li>))}</ul>}
    </section>
  </>);
}
