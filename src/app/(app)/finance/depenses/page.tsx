import { requirePage } from "@/server/auth/current";
import { markRead } from "@/server/services/notifications";
import { can } from "@/server/auth/actor";
import { listCategories, listExpenses } from "@/server/services/finance";
import { listDepartments } from "@/server/services/departments";
import { fmtMoney } from "@/server/services/billing";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui/card";
import { ActionButton, SimpleForm } from "@/components/billing/billing-forms";
import * as A from "@/app/(app)/caisse/actions";
import { Field, Input, Select } from "@/components/ui/form";
import { fmtDateTime } from "@/lib/labels";

// §8 : seule la grande caisse enregistre une dépense ; le Directeur général l'approuve ; la grande caisse la paie.
export const metadata = { title: "Dépenses" };
const ST = { DRAFT: "Brouillon", SUBMITTED: "À approuver par le directeur", APPROVED: "Approuvée — à payer", REJECTED: "Refusée", PAID: "Payée", CANCELLED: "Annulée" } as const;
const lastMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };

export default async function Page() {
  const actor = await requirePage("finance", "view");
  await markRead(actor, "all", "finance"); // module sans page de détail : consulter la liste vaut lecture
  const [list, cats, deps] = await Promise.all([listExpenses(actor), listCategories(), listDepartments(true)]);
  const canCreate = can(actor, "expenses", "create"), canApprove = can(actor, "expenses", "validate");
  return (<div className="space-y-5">
    <PageHeader title="Dépenses" subtitle="Enregistrées par la grande caisse, approuvées par le Directeur général, payées par la grande caisse (le solde ne baisse qu'au paiement)" />
    {canCreate && (cats.length ? <Card><h2 className="mb-3 text-lg font-semibold">Nouvelle dépense</h2>
      <SimpleForm action={A.expenseAction} submit="Soumettre au directeur"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2"><Field label="Motif *" name="description"><Input name="description" required /></Field></div>
        <Field label="Catégorie *" name="categoryId"><Select name="categoryId" required defaultValue=""><option value="">Choisir…</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        <Field label="Service" name="departmentId"><Select name="departmentId" defaultValue=""><option value="">Toute la clinique</option>{deps.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
        <Field label="Bénéficiaire *" name="beneficiary"><Input name="beneficiary" required /></Field>
        <Field label="N° de pièce justificative" name="receiptRef"><Input name="receiptRef" /></Field>
        <div className="grid grid-cols-[1fr_90px] gap-2 sm:col-span-2"><Field label="Montant *" name="amount"><Input name="amount" required inputMode="decimal" /></Field><Field label="Devise" name="currency"><Select name="currency" defaultValue="USD"><option>USD</option><option>CDF</option></Select></Field></div>
      </div></SimpleForm></Card>
      : <Alert tone="warning">Créez d&apos;abord des catégories de dépenses (Finance → Paramètres).</Alert>)}
    {canCreate && <Card><h2 className="mb-1 text-lg font-semibold">Salaires du mois</h2>
      <p className="mb-3 text-sm text-muted">Crée la dépense des salaires à partir des bulletins de paie de la période (net à payer), à faire approuver par le directeur.</p>
      <SimpleForm action={A.salaryExpenseAction} submit="Préparer la dépense des salaires"><div className="grid grid-cols-[1fr_90px] gap-2 sm:max-w-sm">
        <Field label="Mois (AAAA-MM) *" name="period"><Input name="period" required defaultValue={lastMonth()} pattern="\d{4}-\d{2}" /></Field>
        <Field label="Devise" name="currency"><Select name="currency" defaultValue="USD"><option>USD</option><option>CDF</option></Select></Field>
      </div></SimpleForm></Card>}
    {list.length === 0 ? <EmptyState title="Aucune dépense." /> : (
      <ul className="space-y-3">{list.map((e) => (
        <li key={e.id} className="glass flex flex-wrap items-center gap-3 rounded-2xl p-4 text-sm">
          <div className="min-w-0 flex-1"><p className="flex flex-wrap items-center gap-2 font-semibold">{e.number} — {e.description}<Badge tone={e.status === "PAID" ? "green" : e.status === "REJECTED" ? "red" : e.status === "APPROVED" ? "blue" : "amber"}>{ST[e.status]}</Badge></p>
            <p className="text-muted">{e.beneficiary ? `${e.beneficiary} · ` : ""}{e.category.name}{e.department ? ` · ${e.department.name}` : ""} · <strong className="text-ink">{fmtMoney(e.amount, e.currency)}</strong>{e.receiptRef ? ` · pièce ${e.receiptRef}` : ""} · {fmtDateTime(e.requestedAt)}</p>
            {e.decisionNote && <p className="text-muted">Note du directeur : {e.decisionNote}</p>}</div>
          {e.status === "SUBMITTED" && canApprove && <div className="flex gap-2"><ActionButton action={A.decideExpenseAction.bind(null, e.id, true)} label="Approuver" variant="primary" /><ActionButton action={A.decideExpenseAction.bind(null, e.id, false)} label="Refuser" variant="ghost" /></div>}
          {e.status === "APPROVED" && canCreate && <ActionButton action={A.payExpenseAction.bind(null, e.id)} label="Payer (grande caisse)" />}
        </li>))}</ul>
    )}
  </div>);
}
