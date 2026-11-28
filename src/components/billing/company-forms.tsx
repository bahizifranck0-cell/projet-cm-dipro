"use client";
import { useActionToast } from "@/components/ui/toast";
import { SubmitButton } from "@/components/ui/button";
import { Field, FormMessage, Input, Select } from "@/components/ui/form";
import { companyAction, companyActiveAction, issueStatementAction } from "@/app/(app)/entreprises/actions";

type Init = Partial<Record<"code" | "name" | "contactName" | "phone" | "email" | "address" | "currency" | "notes", string | null>>;
export function CompanyForm({ id, initial = {} }: { id?: string; initial?: Init }) {
  const [state, action] = useActionToast(companyAction.bind(null, id ?? null));
  return (<form action={action} key={!id && state?.ok ? String(Math.random()) : "co"} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
    <Field label="Code *" name="code" state={state}><Input name="code" required defaultValue={initial.code ?? ""} state={state} /></Field>
    <div className="lg:col-span-2"><Field label="Nom de l'entreprise *" name="name" state={state}><Input name="name" required defaultValue={initial.name ?? ""} state={state} /></Field></div>
    <Field label="Devise du relevé" name="currency" state={state}><Select name="currency" defaultValue={initial.currency ?? "USD"} state={state}><option>USD</option><option>CDF</option></Select></Field>
    <Field label="Contact" name="contactName" state={state}><Input name="contactName" defaultValue={initial.contactName ?? ""} state={state} /></Field>
    <Field label="Téléphone" name="phone" state={state}><Input name="phone" defaultValue={initial.phone ?? ""} state={state} /></Field>
    <Field label="E-mail" name="email" state={state}><Input name="email" type="email" defaultValue={initial.email ?? ""} state={state} /></Field>
    <Field label="Adresse" name="address" state={state}><Input name="address" defaultValue={initial.address ?? ""} state={state} /></Field>
    <div className="sm:col-span-2 lg:col-span-4"><Field label="Notes (conditions de la convention)" name="notes" state={state}><Input name="notes" defaultValue={initial.notes ?? ""} state={state} /></Field></div>
    <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center gap-3"><SubmitButton>{id ? "Enregistrer" : "Ajouter l'entreprise"}</SubmitButton><FormMessage state={state} /></div>
  </form>);
}
export function CompanyActive({ id, active }: { id: string; active: boolean }) {
  const [state, action] = useActionToast(companyActiveAction.bind(null, id, !active));
  return <form action={action}><SubmitButton variant={active ? "ghost" : "secondary"}>{active ? "Suspendre la convention" : "Réactiver la convention"}</SubmitButton><FormMessage state={state} /></form>;
}
export function IssueStatement({ id, period }: { id: string; period: string }) {
  const [state, action] = useActionToast(issueStatementAction.bind(null, id));
  return (<form action={action} className="flex flex-wrap items-end gap-2">
    <input type="hidden" name="period" value={period} />
    <SubmitButton>Émettre le relevé de {period}</SubmitButton>
    <FormMessage state={state} />
  </form>);
}
