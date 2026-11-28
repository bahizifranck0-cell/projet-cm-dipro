"use client";
// Encaissement de la consultation d'avance à la réception (§7 : sans paiement, le médecin ne peut pas l'ouvrir).
import { useState } from "react";
import { Banknote } from "lucide-react";
import { useActionToast } from "@/components/ui/toast";
import { Dialog } from "@/components/ui/dialog";
import { Button, SubmitButton } from "@/components/ui/button";
import { Field, FormMessage, Select } from "@/components/ui/form";
import { prepayConsultationAction } from "@/app/(app)/patients/actions";

type Tariff = { specialtyId: string; name: string; price: string; doctorIds: string[] };

export function PrepayButton({ visitId, patientName, tariffs, doctorId }: { visitId: string; patientName: string; tariffs: Tariff[]; doctorId?: string | null }) {
  const [open, setOpen] = useState(false);
  const [state, run] = useActionToast(async (s, fd) => { const r = await prepayConsultationAction(visitId, s, fd); if (r?.ok) setOpen(false); return r; });
  const list = doctorId && tariffs.some((t) => t.doctorIds.includes(doctorId)) ? tariffs.filter((t) => t.doctorIds.includes(doctorId)) : tariffs;
  return (<>
    <Button onClick={() => setOpen(true)}><Banknote className="size-4" />Encaisser la consultation</Button>
    <Dialog open={open} onClose={() => setOpen(false)} title={`Consultation de ${patientName}`} size="sm">
      {list.length === 0 ? <p className="text-sm text-muted">Aucun tarif de consultation n'est configuré : ajoutez-le dans « Tarifs ».</p> : (
        <form action={run} className="space-y-3">
          <Field label="Consultation *" name="specialtyId" state={state}>
            <Select name="specialtyId" required defaultValue={list[0].specialtyId} state={state}>{list.map((t) => <option key={t.specialtyId} value={t.specialtyId}>{t.name} — {t.price}</option>)}</Select>
          </Field>
          <p className="text-xs text-muted">Paiement en espèces, reçu imprimable. Le montant s'inscrit dans la caisse de la réception et dans le cahier du patient.</p>
          <FormMessage state={state} />
          <div className="flex justify-end"><SubmitButton pendingLabel="Encaissement…"><Banknote className="size-4" />Encaisser</SubmitButton></div>
        </form>)}
    </Dialog>
  </>);
}
