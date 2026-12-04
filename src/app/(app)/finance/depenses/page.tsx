import Link from "next/link";
import { requirePage } from "@/server/auth/current";
import { markRead } from "@/server/services/notifications";
import { can } from "@/server/auth/actor";
import { canUseRegister } from "@/server/services/cash";
import { listExpenses } from "@/server/services/finance";
import { EmptyState, PageHeader } from "@/components/ui/card";
import { FinanceNav } from "@/components/finance/finance-nav";
import { EXPENSE_STATUS, ExpenseCard } from "@/components/finance/expense-card";

// Finance approuve ; la grande caisse crée la demande et la paie (le solde ne baisse qu'au paiement).
export const metadata = { title: "Validation des dépenses" };
const FILTERS = { attente: ["SUBMITTED"], approuvees: ["APPROVED"], payees: ["PAID"], refusees: ["REJECTED"], toutes: [] } as const;
const FL = { attente: "En attente", approuvees: "Approuvées (à payer)", payees: "Payées", refusees: "Refusées", toutes: "Toutes" } as const;

export default async function Page({ searchParams }: { searchParams: Promise<{ statut?: string }> }) {
  const actor = await requirePage("finance", "view");
  await markRead(actor, "all", "finance");
  const st = (await searchParams).statut;
  const key = (st && st in FILTERS ? st : "attente") as keyof typeof FILTERS;
  const list = await listExpenses(actor, FILTERS[key].length ? [...FILTERS[key]] : undefined);
  const decide = can(actor, "expenses", "validate"), pay = can(actor, "expenses", "create") && canUseRegister(actor, "MAIN");
  return (<>
    <PageHeader title="Validation des dépenses" subtitle="Les demandes sont créées par la grande caisse ; une dépense approuvée n'est payée qu'à la grande caisse." />
    <FinanceNav current="depenses" />
    <nav aria-label="Statut des dépenses" className="mb-4 flex flex-wrap gap-2">{(Object.keys(FILTERS) as (keyof typeof FILTERS)[]).map((k) => (
      <Link key={k} href={`/finance/depenses?statut=${k}`} aria-current={k === key ? "page" : undefined}
        className={`rounded-full border px-3 py-1 text-sm ${k === key ? "border-brand-300 bg-brand-600/50 text-white" : "border-white/20 text-ink/80 hover:bg-white/10"}`}>{FL[k]}</Link>))}</nav>
    {list.length === 0 ? <EmptyState title={`Aucune dépense « ${key === "toutes" ? "—" : EXPENSE_STATUS[FILTERS[key][0]]} ».`} /> : <ul className="space-y-3">{list.map((e) => <ExpenseCard key={e.id} e={e} decide={decide} pay={pay} />)}</ul>}
  </>);
}
