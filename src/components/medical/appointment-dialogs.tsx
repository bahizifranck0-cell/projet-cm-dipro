"use client";
import { useEffect, useState } from "react";
import { CalendarPlus, CalendarClock, CheckCircle2, LogIn, UserRoundCog, UserX, XCircle } from "lucide-react";
import { useActionToast } from "@/components/ui/toast";
import { appointmentArrivalAction, cancelAppointmentAction, confirmAppointmentAction, createAppointmentAction, missedAction, reassignAppointmentAction, rescheduleAction } from "@/app/(app)/consultations/actions";
import { Dialog } from "@/components/ui/dialog";
import { Button, SubmitButton } from "@/components/ui/button";
import { Field, FormMessage, Input, Select, Textarea } from "@/components/ui/form";

type Opt = { id: string; name: string };
const local = (d = new Date(Date.now() + 86400e3)) => new Date(d.getTime() + 2 * 3600e3).toISOString().slice(0, 16);

export function NewAppointment({ patientId, patientName, doctors, specialties, defaultDoctorId, consultationId }:
  { patientId: string; patientName: string; doctors: Opt[]; specialties: Opt[]; defaultDoctorId?: string | null; consultationId?: string }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionToast(createAppointmentAction);
  useEffect(() => { if (state?.ok) setOpen(false); }, [state]);
  return (<>
    <Button variant="secondary" onClick={() => setOpen(true)}><CalendarPlus className="size-4" />Nouveau rendez-vous</Button>
    <Dialog open={open} onClose={() => setOpen(false)} title={`Rendez-vous — ${patientName}`}>
      <form action={action} className="space-y-4">
        <input type="hidden" name="patientId" value={patientId} />{consultationId && <input type="hidden" name="consultationId" value={consultationId} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Médecin *" name="doctorId" state={state}><Select name="doctorId" required defaultValue={defaultDoctorId ?? ""} state={state}><option value="">Choisir…</option>{doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
          <Field label="Spécialité" name="specialtyId" state={state}><Select name="specialtyId" defaultValue="" state={state}><option value="">—</option>{specialties.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
        </div>
        <Field label="Date et heure *" name="scheduledAt" state={state}><Input name="scheduledAt" type="datetime-local" required defaultValue={local()} state={state} /></Field>
        <Field label="Motif *" name="reason" state={state}><Input name="reason" required state={state} /></Field>
        <Field label="Informations complémentaires" name="notes" state={state}><Textarea name="notes" state={state} /></Field>
        <FormMessage state={state} />
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setOpen(false)}>Annuler</Button><SubmitButton>Enregistrer</SubmitButton></div>
      </form>
    </Dialog>
  </>);
}

type ActionsProps = {
  id: string; label: string; patientId: string; booked: boolean; scheduled: boolean;
  canEdit: boolean; canArrive: boolean; canReassign: boolean; doctors: Opt[]; currentDoctorId: string;
};

/**
 * Boutons d'un rendez-vous. Ils sont posés au-dessus du lien qui couvre la carte (relative z-10) :
 * chacun n'exécute que sa propre action, le reste de la carte ouvre le dossier du patient.
 */
export function AppointmentActions({ id, label, patientId, booked, scheduled, canEdit, canArrive, canReassign, doctors, currentDoctorId }: ActionsProps) {
  const [mode, setMode] = useState<null | "move" | "cancel" | "reassign">(null);
  const [mState, move] = useActionToast(rescheduleAction.bind(null, id));
  const [cState, cancel] = useActionToast(cancelAppointmentAction.bind(null, id));
  const [rState, reassign] = useActionToast(reassignAppointmentAction.bind(null, id));
  const [, missed] = useActionToast(missedAction.bind(null, id));
  const [, confirm] = useActionToast(confirmAppointmentAction.bind(null, id));
  const [, arrive] = useActionToast(appointmentArrivalAction.bind(null, id, patientId));
  useEffect(() => { if (mState?.ok || cState?.ok || rState?.ok) setMode(null); }, [mState, cState, rState]);
  const others = doctors.filter((d) => d.id !== currentDoctorId);
  return (<div className="relative z-10 flex flex-wrap gap-2 [&>form]:contents">
    {booked && canArrive && <form action={arrive}><SubmitButton pendingLabel="Enregistrement…" aria-label={`Enregistrer l'arrivée — ${label}`}><LogIn className="size-4" />Enregistrer l'arrivée</SubmitButton></form>}
    {booked && scheduled && canEdit && <form action={confirm}><SubmitButton variant="secondary" pendingLabel="…" aria-label={`Confirmer ${label}`}><CheckCircle2 className="size-4" />Confirmer</SubmitButton></form>}
    {canReassign && <Button variant="secondary" onClick={() => setMode("reassign")} aria-label={`Réaffecter ${label}`}><UserRoundCog className="size-4" />Réaffecter</Button>}
    {booked && canEdit && <>
      <Button variant="secondary" onClick={() => setMode("move")} aria-label={`Reporter ${label}`}><CalendarClock className="size-4" />Reporter</Button>
      <Button variant="ghost" onClick={() => setMode("cancel")} aria-label={`Annuler ${label}`}><XCircle className="size-4" />Annuler</Button>
      <form action={missed}><SubmitButton variant="ghost" pendingLabel="…" aria-label={`Marquer absent — ${label}`}><UserX className="size-4" />Absent</SubmitButton></form>
    </>}
    <Dialog open={mode === "reassign"} onClose={() => setMode(null)} title="Réaffecter le rendez-vous" size="sm">
      <form action={reassign} className="space-y-4">
        <p className="text-sm text-muted">Le médecin initial reste enregistré et la réaffectation figure dans l'historique. Si le patient est déjà arrivé, il passe dans la file du nouveau médecin.</p>
        <Field label="Nouveau médecin *" name="doctorId" state={rState}><Select name="doctorId" required defaultValue="" state={rState}><option value="">Choisir…</option>{others.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
        <Field label="Motif *" name="reason" state={rState}><Input name="reason" required placeholder="Ex. : médecin absent aujourd'hui" state={rState} /></Field>
        <FormMessage state={rState} /><div className="flex justify-end"><SubmitButton>Réaffecter</SubmitButton></div>
      </form>
    </Dialog>
    <Dialog open={mode === "move"} onClose={() => setMode(null)} title="Reporter le rendez-vous" size="sm">
      <form action={move} className="space-y-4">
        <Field label="Nouvelle date et heure *" name="scheduledAt" state={mState}><Input name="scheduledAt" type="datetime-local" required defaultValue={local()} state={mState} /></Field>
        <Field label="Motif du report" name="reason" state={mState}><Input name="reason" state={mState} /></Field>
        <FormMessage state={mState} /><div className="flex justify-end"><SubmitButton>Reporter</SubmitButton></div>
      </form>
    </Dialog>
    <Dialog open={mode === "cancel"} onClose={() => setMode(null)} title="Annuler le rendez-vous" size="sm">
      <form action={cancel} className="space-y-4">
        <Field label="Motif *" name="reason" state={cState}><Input name="reason" required state={cState} /></Field>
        <FormMessage state={cState} /><div className="flex justify-end"><SubmitButton variant="danger">Annuler le rendez-vous</SubmitButton></div>
      </form>
    </Dialog>
  </div>);
}
