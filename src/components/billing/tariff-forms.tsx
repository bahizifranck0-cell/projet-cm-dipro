"use client";
// Tarifs : un formulaire court (Libellé, Catégorie, Spécialité, Prix = montant + devise) dans une fenêtre,
// et les actions de chaque ligne (Modifier, Retirer / Réactiver, Supprimer).
import { useEffect, useId, useState } from "react";
import { Pencil, Plus, Trash2, Archive, ArchiveRestore } from "lucide-react";
import { useActionToast } from "@/components/ui/toast";
import { tariffAction, tariffDeleteAction, tariffToggleAction } from "@/app/(app)/caisse/actions";
import { Dialog } from "@/components/ui/dialog";
import { Button, SubmitButton } from "@/components/ui/button";
import { ConfirmSubmit } from "@/components/ui/confirm";
import { Field, FormMessage, Input, Select } from "@/components/ui/form";
import type { ActionState } from "@/server/actions/result";

type Opt = { id: string; name: string };
export type TariffRow = { id: string; name: string; category: string; price: string; currency: "USD" | "CDF"; specialtyId: string | null; active: boolean; used: number };

/** Prix : un seul champ — le montant, suivi du choix de la devise. */
function PriceField({ state, price, currency }: { state?: ActionState; price?: string; currency?: string }) {
  const err = state?.field === "price" || state?.field === "currency" ? state.error : undefined;
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-ink/90">Prix *</label>
      <div className="flex">
        <input id={id} name="price" required inputMode="decimal" placeholder="0,00" defaultValue={price} aria-invalid={!!err || undefined}
          aria-describedby={`${id}-aide`} className="field min-w-0 flex-1 rounded-r-none tabular-nums" />
        <Select name="currency" aria-label="Devise" defaultValue={currency ?? "USD"} className="field w-36 shrink-0 rounded-l-none border-l-0">
          <option value="USD">$ — USD</option>
          <option value="CDF">FC — CDF</option>
        </Select>
      </div>
      {err ? <span className="mt-1 block text-sm text-danger" role="alert">{err}</span>
        : <span id={`${id}-aide`} className="mt-1 block text-xs text-muted">Montant et devise : dollar américain ($) ou franc congolais (FC).</span>}
    </div>
  );
}

export function TariffDialog({ t, categories, specialties }: { t?: TariffRow; categories: Record<string, string>; specialties: Opt[] }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionToast(tariffAction.bind(null, t?.id ?? null));
  useEffect(() => { if (state?.ok) setOpen(false); }, [state]);
  return (<>
    {t ? <Button variant="secondary" onClick={() => setOpen(true)} aria-label={`Modifier ${t.name}`}><Pencil className="size-4" />Modifier</Button>
      : <Button onClick={() => setOpen(true)}><Plus className="size-4" />Nouveau tarif</Button>}
    <Dialog open={open} onClose={() => setOpen(false)} title={t ? `Modifier « ${t.name} »` : "Nouveau tarif"}>
      <form action={action} className="space-y-4">
        <Field label="Libellé *" name="name" state={state}><Input name="name" required maxLength={120} defaultValue={t?.name} placeholder="Ex. : Consultation générale" state={state} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Catégorie *" name="category" state={state}>
            <Select name="category" required defaultValue={t?.category ?? ""} state={state}><option value="" disabled>Choisir…</option>{Object.entries(categories).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          </Field>
          <Field label="Spécialité" name="specialtyId" state={state} hint="Pour une consultation propre à une spécialité.">
            <Select name="specialtyId" defaultValue={t?.specialtyId ?? ""} state={state}><option value="">Toutes</option>{specialties.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
          </Field>
        </div>
        <PriceField state={state} price={t?.price} currency={t?.currency} />
        {t && t.used > 0 && <p className="text-xs text-muted">Un nouveau prix s&apos;applique aux prochains actes ; les {t.used} acte{t.used > 1 ? "s" : ""} déjà facturé{t.used > 1 ? "s" : ""} gardent leur prix.</p>}
        <FormMessage state={state} />
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setOpen(false)}>Annuler</Button><SubmitButton>{t ? "Enregistrer" : "Ajouter le tarif"}</SubmitButton></div>
      </form>
    </Dialog>
  </>);
}

export function TariffRowActions({ t, categories, specialties }: { t: TariffRow; categories: Record<string, string>; specialties: Opt[] }) {
  const [, toggle] = useActionToast(tariffToggleAction.bind(null, t.id, !t.active));
  const [, remove] = useActionToast(tariffDeleteAction.bind(null, t.id));
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {t.active && <TariffDialog t={t} categories={categories} specialties={specialties} />}
      <form action={toggle}><SubmitButton variant="ghost" pendingLabel="…" aria-label={`${t.active ? "Retirer" : "Réactiver"} ${t.name}`}>{t.active ? <><Archive className="size-4" />Retirer</> : <><ArchiveRestore className="size-4" />Réactiver</>}</SubmitButton></form>
      {t.used === 0 && (
        <form action={remove}>
          <ConfirmSubmit label={<><Trash2 className="size-4" /><span>Supprimer</span><span className="sr-only"> {t.name}</span></>} title="Supprimer ce tarif ?" confirmLabel="Supprimer" variant="danger"
            message={<>« {t.name} » n&apos;a jamais été facturé : il sera supprimé définitivement. Cette suppression est inscrite au journal d&apos;audit.</>} />
        </form>
      )}
    </div>
  );
}
