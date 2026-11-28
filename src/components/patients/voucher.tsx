"use client";
// Bon de prise en charge d'une entreprise sous convention (§8) : la réception enregistre l'entreprise et le numéro du bon.
import { useState } from "react";
import { BadgeCheck } from "lucide-react";
import { useActionToast } from "@/components/ui/toast";
import { Dialog } from "@/components/ui/dialog";
import { Button, SubmitButton } from "@/components/ui/button";
import { Field, FormMessage, Input, Select } from "@/components/ui/form";
import { voucherAction } from "@/app/(app)/patients/actions";

export function VoucherButton({ visitId, patientName, companies }: { visitId: string; patientName: string; companies: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const [state, run] = useActionToast(async (s, fd) => { const r = await voucherAction(visitId, s, fd); if (r?.ok) setOpen(false); return r; });
  return (<>
    <Button variant="secondary" onClick={() => setOpen(true)} aria-label={`Bon de prise en charge pour ${patientName}`}><BadgeCheck className="size-4" />Bon de prise en charge</Button>
    <Dialog open={open} onClose={() => setOpen(false)} title={`Prise en charge — ${patientName}`} size="sm">
      {companies.length === 0 ? <p className="text-sm text-muted">Aucune entreprise sous convention n&apos;est enregistrée (menu « Entreprises »).</p> : (
        <form action={run} className="space-y-3">
          <Field label="Entreprise *" name="companyId" state={state}><Select name="companyId" required defaultValue="" state={state}><option value="">Choisir…</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          <Field label="N° du bon *" name="voucherNumber" state={state}><Input name="voucherNumber" required state={state} /></Field>
          <Field label="Titulaire (si ayant droit)" name="holderName" state={state}><Input name="holderName" state={state} /></Field>
          <Field label="Valable jusqu'au" name="validUntil" state={state}><Input name="validUntil" type="date" state={state} /></Field>
          <p className="text-xs text-muted">Le patient ne paie rien de ce passage : consultation, analyses, soins, nuits et médicaments sont portés au relevé mensuel de l&apos;entreprise.</p>
          <FormMessage state={state} />
          <div className="flex justify-end"><SubmitButton>Enregistrer le bon</SubmitButton></div>
        </form>)}
    </Dialog>
  </>);
}
