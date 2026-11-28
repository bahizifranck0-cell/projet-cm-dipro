"use client";
// Constantes (consultation ou hospitalisation) et complément signé d'une consultation clôturée (§7).
import { Activity, PenLine } from "lucide-react";
import { useActionToast } from "@/components/ui/toast";
import { SubmitButton } from "@/components/ui/button";
import { Field, FormMessage, Input, Textarea } from "@/components/ui/form";
import { addendumAction, vitalsAction } from "@/app/(app)/consultations/actions";

const FIELDS: [string, string, string][] = [
  ["temperature", "Température (°C)", "38.2"], ["systolic", "Tension systolique (mmHg)", "120"], ["diastolic", "Tension diastolique (mmHg)", "80"],
  ["pulse", "Pouls (/min)", "80"], ["respiratoryRate", "Fréquence respiratoire (/min)", "18"], ["spo2", "Saturation SpO2 (%)", "98"],
  ["weightKg", "Poids (kg)", "62"], ["heightCm", "Taille (cm)", "165"], ["glycemia", "Glycémie (g/L)", "0.95"],
];

export function VitalsForm({ target }: { target: { consultationId?: string; admissionId?: string } }) {
  const [state, run] = useActionToast(vitalsAction.bind(null, target));
  return (
    <form action={run} key={state?.ok ? String(Math.random()) : "vitals"} className="space-y-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {FIELDS.map(([name, label, ph]) => <Field key={name} label={label} name={name} state={state}><Input name={name} inputMode="decimal" placeholder={ph} state={state} /></Field>)}
      </div>
      <Field label="Remarque" name="notes" state={state}><Input name="notes" state={state} /></Field>
      <FormMessage state={state} />
      <SubmitButton variant="secondary" pendingLabel="Enregistrement…"><Activity className="size-4" />Enregistrer les constantes</SubmitButton>
    </form>
  );
}

export function AddendumForm({ consultationId }: { consultationId: string }) {
  const [state, run] = useActionToast(addendumAction.bind(null, consultationId));
  return (
    <form action={run} key={state?.ok ? String(Math.random()) : "addendum"} className="space-y-3">
      <Field label="Complément *" name="content" state={state} hint="Daté et signé à votre nom ; il ne pourra plus être modifié.">
        <Textarea name="content" rows={3} required state={state} />
      </Field>
      <FormMessage state={state} />
      <SubmitButton variant="secondary" pendingLabel="Signature…"><PenLine className="size-4" />Signer le complément</SubmitButton>
    </form>
  );
}
