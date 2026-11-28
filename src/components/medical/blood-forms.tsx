"use client";
// Banque de sang : entrée d'une poche, transfusion à un patient, poche écartée.
import { useState } from "react";
import { Droplet, Plus } from "lucide-react";
import { useActionToast } from "@/components/ui/toast";
import { Dialog } from "@/components/ui/dialog";
import { Button, SubmitButton } from "@/components/ui/button";
import { Field, FormMessage, Input, Select } from "@/components/ui/form";
import { discardUnitAction, receiveUnitAction, transfuseAction } from "@/app/(app)/laboratoire/banque-de-sang/actions";

type Opt = { value: string; label: string };
export function ReceiveUnitButton({ groups, components }: { groups: Opt[]; components: Opt[] }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionToast(async (s, fd) => { const r = await receiveUnitAction(s, fd); if (r?.ok) setOpen(false); return r; });
  return (<>
    <Button onClick={() => setOpen(true)}><Plus className="size-4" />Entrée d&apos;une poche</Button>
    <Dialog open={open} onClose={() => setOpen(false)} title="Entrée d'une poche" size="sm">
      <form action={action} className="space-y-3">
        <Field label="N° de la poche *" name="number" state={state}><Input name="number" required autoFocus state={state} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Groupe sanguin *" name="bloodGroup" state={state}><Select name="bloodGroup" required defaultValue="" state={state}><option value="">Choisir…</option>{groups.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}</Select></Field>
          <Field label="Produit" name="component" state={state}><Select name="component" defaultValue="WHOLE_BLOOD" state={state}>{components.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select></Field>
          <Field label="Prélevée le" name="collectedAt" state={state}><Input name="collectedAt" type="date" state={state} /></Field>
          <Field label="Péremption *" name="expiryDate" state={state}><Input name="expiryDate" type="date" required state={state} /></Field>
          <Field label="Volume (ml)" name="volumeMl" state={state}><Input name="volumeMl" type="number" min={10} state={state} /></Field>
          <Field label="Provenance" name="source" state={state}><Input name="source" state={state} /></Field>
        </div>
        <FormMessage state={state} /><div className="flex justify-end"><SubmitButton>Enregistrer</SubmitButton></div>
      </form>
    </Dialog>
  </>);
}

export function UnitActions({ id, number, patients, canDiscard }: { id: string; number: string; patients: Opt[]; canDiscard: boolean }) {
  const [mode, setMode] = useState<null | "out" | "discard">(null);
  const [state, action] = useActionToast(async (s, fd) => { const r = await (mode === "discard" ? discardUnitAction : transfuseAction)(id, s, fd); if (r?.ok) setMode(null); return r; });
  return (<div className="flex gap-2">
    <Button variant="secondary" onClick={() => setMode("out")} aria-label={`Transfuser la poche ${number}`}><Droplet className="size-4" />Transfuser</Button>
    {canDiscard && <Button variant="ghost" onClick={() => setMode("discard")} aria-label={`Écarter la poche ${number}`}>Écarter</Button>}
    <Dialog open={!!mode} onClose={() => setMode(null)} title={mode === "discard" ? `Écarter la poche ${number}` : `Transfusion — poche ${number}`} size="sm">
      <form action={action} className="space-y-3" key={mode ?? "x"}>
        {mode === "out" ? <>
          <Field label="Patient *" name="patientId" state={state} hint="Le groupe sanguin du patient doit être connu ; la compatibilité est vérifiée."><Select name="patientId" required defaultValue="" state={state}><option value="">Choisir…</option>{patients.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</Select></Field>
          <Field label="Remarque" name="note" state={state}><Input name="note" state={state} /></Field>
        </> : <Field label="Motif *" name="reason" state={state}><Input name="reason" required state={state} /></Field>}
        <FormMessage state={state} /><div className="flex justify-end"><SubmitButton variant={mode === "discard" ? "danger" : "primary"}>{mode === "discard" ? "Écarter la poche" : "Enregistrer la transfusion"}</SubmitButton></div>
      </form>
    </Dialog>
  </div>);
}
