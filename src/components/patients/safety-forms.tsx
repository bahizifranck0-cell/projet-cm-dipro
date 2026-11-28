"use client";
// Groupe sanguin, allergies et archivage du dossier (cahier des charges §7).
import { useState, type ReactNode } from "react";
import { Archive, ArchiveRestore, Droplet, ShieldAlert, X } from "lucide-react";
import { useActionToast } from "@/components/ui/toast";
import { Dialog } from "@/components/ui/dialog";
import { Button, SubmitButton } from "@/components/ui/button";
import { Field, FormMessage, Input, Select } from "@/components/ui/form";
import * as A from "@/app/(app)/patients/actions";
import type { ActionState } from "@/server/actions/result";

type Act = (s: ActionState, fd: FormData) => Promise<ActionState>;
function DialogForm({ label, title, action, children, submit, variant = "secondary", icon, small }: { label: string; title: string; action: Act; children: ReactNode; submit: string; variant?: "primary" | "secondary" | "danger" | "ghost"; icon?: ReactNode; small?: boolean }) {
  const [open, setOpen] = useState(false);
  const [state, run] = useActionToast(async (s, fd) => { const r = await action(s, fd); if (r?.ok) setOpen(false); return r; });
  return (<>
    <Button variant={variant} onClick={() => setOpen(true)} className={small ? "!min-h-9 !px-3 !py-1 text-xs" : ""}>{icon}{label}</Button>
    <Dialog open={open} onClose={() => setOpen(false)} title={title} size="sm">
      <form action={run} className="space-y-3">{children}<FormMessage state={state} /><div className="flex justify-end"><SubmitButton variant={variant === "danger" ? "danger" : "primary"}>{submit}</SubmitButton></div></form>
    </Dialog>
  </>);
}

const GROUPS: [string, string][] = [["A_POS", "A+"], ["A_NEG", "A−"], ["B_POS", "B+"], ["B_NEG", "B−"], ["AB_POS", "AB+"], ["AB_NEG", "AB−"], ["O_POS", "O+"], ["O_NEG", "O−"]];

export function BloodGroupForm({ patientId, current }: { patientId: string; current: string | null }) {
  return <DialogForm label={current ? "Corriger le groupe" : "Groupe sanguin"} title="Groupe sanguin" action={A.bloodGroupAction.bind(null, patientId)} submit="Enregistrer" icon={<Droplet className="size-4" />} small>
    <Field label="Groupe sanguin *" name="bloodGroup"><Select name="bloodGroup" required defaultValue={current ?? ""}><option value="" disabled>Choisir</option>{GROUPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
    <p className="text-xs text-muted">Toute modification est inscrite dans le cahier du patient.</p>
  </DialogForm>;
}

export function AddAllergyForm({ patientId }: { patientId: string }) {
  return <DialogForm label="Ajouter une allergie" title="Allergie connue" action={A.addAllergyAction.bind(null, patientId)} submit="Enregistrer" icon={<ShieldAlert className="size-4" />} small>
    <Field label="Substance (médicament, aliment…) *" name="substance"><Input name="substance" required /></Field>
    <Field label="Réaction observée" name="reaction"><Input name="reaction" /></Field>
    <Field label="Gravité" name="severity"><Select name="severity" defaultValue="MODERATE"><option value="MILD">Légère</option><option value="MODERATE">Modérée</option><option value="SEVERE">Sévère</option></Select></Field>
  </DialogForm>;
}

export function RemoveAllergyForm({ patientId, allergyId, substance }: { patientId: string; allergyId: string; substance: string }) {
  return <DialogForm label="Écarter" title={`Écarter l'allergie « ${substance} »`} action={A.removeAllergyAction.bind(null, patientId, allergyId)} submit="Écarter" variant="ghost" icon={<X className="size-3.5" aria-hidden />} small>
    <p className="text-sm text-muted">L'allergie reste dans l'historique du dossier ; elle n'est plus affichée comme active.</p>
    <Field label="Motif *" name="reason"><Input name="reason" required placeholder="ex. erreur de saisie, test négatif" /></Field>
  </DialogForm>;
}

export function ArchiveForm({ patientId }: { patientId: string }) {
  return <DialogForm label="Archiver" title="Archiver le dossier" action={A.archivePatientAction.bind(null, patientId)} submit="Archiver" variant="danger" icon={<Archive className="size-4" />}>
    <p className="text-sm text-muted">Le dossier n'est jamais supprimé : il n'apparaît plus dans les recherches courantes et peut être réactivé.</p>
    <Field label="Motif *" name="reason"><Input name="reason" required placeholder="ex. doublon, décès, déménagement" /></Field>
  </DialogForm>;
}

export function RestoreButton({ patientId }: { patientId: string }) {
  const [state, run] = useActionToast(A.restorePatientAction.bind(null, patientId));
  return <form action={run}><SubmitButton variant="secondary" pendingLabel="…"><ArchiveRestore className="size-4" />Réactiver le dossier</SubmitButton>{state?.error && <p className="text-sm text-danger">{state.error}</p>}</form>;
}
