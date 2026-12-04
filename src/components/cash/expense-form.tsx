"use client";
// Grande caisse : demande de dépense (catégorie, motif, montant, devise, bénéficiaire, justificatif) envoyée à Finance.
import { useState } from "react";
import { Banknote } from "lucide-react";
import { Button, SubmitButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, FormMessage, Input, Select } from "@/components/ui/form";
import { useActionToast } from "@/components/ui/toast";
import { expenseAction, salaryExpenseAction } from "@/app/(app)/caisse/actions";

type Opt = { id: string; name: string };
const lastMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };

export function ExpenseRequestForm({ categories, departments }: { categories: Opt[]; departments: Opt[] }) {
  const [open, setOpen] = useState(false);
  const [state, run] = useActionToast(async (s, fd) => { const r = await expenseAction(s, fd); if (r?.ok) setOpen(false); return r; });
  const [sState, sRun] = useActionToast(salaryExpenseAction);
  return (<div className="flex flex-wrap gap-2">
    <Button variant="primary" onClick={() => setOpen(true)}><Banknote className="size-4" />DÉPENSES — Nouvelle demande</Button>
    <Dialog open={open} onClose={() => setOpen(false)} title="Demande de dépense" size="md">
      <form action={run} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Catégorie *" name="categoryId" state={state}><Select name="categoryId" required defaultValue=""><option value="">Choisir…</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          <Field label="Service" name="departmentId"><Select name="departmentId" defaultValue=""><option value="">Toute la clinique</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
          <div className="sm:col-span-2"><Field label="Motif *" name="description" state={state}><Input name="description" required state={state} /></Field></div>
          <Field label="Montant *" name="amount" state={state}><Input name="amount" required inputMode="decimal" state={state} /></Field>
          <Field label="Devise" name="currency"><Select name="currency" defaultValue="USD"><option>USD</option><option>CDF</option></Select></Field>
          <Field label="Bénéficiaire *" name="beneficiary" state={state}><Input name="beneficiary" required state={state} /></Field>
          <Field label="N° de pièce justificative" name="receiptRef"><Input name="receiptRef" /></Field>
          <div className="sm:col-span-2"><Field label="Justificatif (PDF ou image)" name="justificatif" state={state}><input type="file" name="justificatif" accept=".pdf,.jpg,.jpeg,.png,.webp" className="field" /></Field></div>
        </div>
        <p className="text-xs text-muted">La demande part à Finance pour approbation. Le solde ne baisse qu&apos;au paiement par la grande caisse.</p>
        <FormMessage state={state} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Annuler</Button><SubmitButton>Soumettre à Finance</SubmitButton></div>
      </form>
    </Dialog>
    <form action={sRun} className="flex flex-wrap items-end gap-2">
      <label className="block"><span className="mb-1 block text-xs text-muted">Salaires du mois</span><input name="period" defaultValue={lastMonth()} pattern="\d{4}-\d{2}" required aria-label="Mois des salaires (AAAA-MM)" className="field !w-32" /></label>
      <select name="currency" defaultValue="USD" aria-label="Devise des salaires" className="field !w-24"><option>USD</option><option>CDF</option></select>
      <SubmitButton variant="secondary">Préparer la dépense des salaires</SubmitButton>
      {sState?.error && <p className="w-full text-sm text-danger" role="alert">{sState.error}</p>}
    </form>
  </div>);
}
