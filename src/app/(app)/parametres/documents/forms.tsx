"use client";
import { useState } from "react";
import { Archive, ArchiveRestore, Trash2, Upload } from "lucide-react";
import type { DocumentStatus } from "@prisma/client";
import { useActionToast } from "@/components/ui/toast";
import { Field, FormMessage, Input, Select, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/button";
import { importDocumentAction, setStatusAction, updateDocumentAction } from "./actions";

type Opt = { id: string; name: string };
type FolderOpt = { key: string; label: string; subfolders: { key: string; label: string }[] };

function FolderSelect({ folders, defaultValue, state }: { folders: FolderOpt[]; defaultValue?: string; state?: Parameters<typeof Select>[0]["state"] }) {
  return (
    <Select name="folder" defaultValue={defaultValue ?? ""} required state={state}>
      <option value="" disabled>Choisir…</option>
      {folders.map((f) => <optgroup key={f.key} label={f.label}>{f.subfolders.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</optgroup>)}
    </Select>
  );
}

export function ImportForm({ folders, departments, employees, accept, defaultFolder, showPatient }: { folders: FolderOpt[]; departments: Opt[]; employees: Opt[]; accept: string; defaultFolder?: string; showPatient: boolean }) {
  const [state, action] = useActionToast(importDocumentAction, undefined);
  const [name, setName] = useState("");
  return (
    <form action={action} className="space-y-5">
      <Field label="Fichier *" name="fichier" state={state} hint="PDF, JPEG, PNG, WebP, Word (.docx) ou Excel (.xlsx) — 15 Mo maximum. Le format est vérifié d'après le contenu du fichier.">
        <input id="fichier" type="file" name="fichier" required accept={accept} className="field file:mr-3 file:rounded-lg file:border-0 file:bg-white/15 file:px-3 file:py-1.5 file:text-sm file:text-ink"
          onChange={(e) => setName(e.target.files?.[0]?.name.replace(/\.[^.]+$/, "") ?? "")} aria-invalid={state?.field === "fichier" || undefined} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Titre" name="title" state={state} hint="Par défaut : le nom du fichier."><Input name="title" placeholder={name} state={state} /></Field>
        <Field label="Catégorie *" name="folder" state={state} hint="« Non classés » si vous ne savez pas encore."><FolderSelect folders={folders} defaultValue={defaultFolder ?? "autres.non-classes"} state={state} /></Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Département d'origine" name="departmentId" state={state} hint="Par défaut : le vôtre."><Select name="departmentId" defaultValue="" state={state}><option value="">—</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
        {employees.length > 0 && <Field label="Employé concerné" name="employeeId" state={state}><Select name="employeeId" defaultValue="" state={state}><option value="">—</option>{employees.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>}
        {showPatient && <Field label="Patient concerné (n° de dossier)" name="patient" state={state}><Input name="patient" placeholder="ex. CMD-2026-00012" state={state} /></Field>}
      </div>
      <Field label="Description" name="description" state={state}><Textarea name="description" rows={3} state={state} /></Field>
      {state?.field === "doublon" && <p role="alert" className="text-sm text-danger">{state.error}</p>}
      {state?.field === "doublon" && <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="doublon" value="1" className="mt-0.5 size-4" /><span>Enregistrer quand même ce fichier en double</span></label>}
      <FormMessage state={state} />
      <SubmitButton pendingLabel="Envoi…"><Upload className="size-4" />Déposer le document</SubmitButton>
    </form>
  );
}

export function MetaForm({ id, folders, departments, doc }: { id: string; folders: FolderOpt[]; departments: Opt[]; doc: { title: string; description: string | null; folder: string; departmentId: string | null } }) {
  const [state, action] = useActionToast(updateDocumentAction.bind(null, id), undefined);
  return (
    <form action={action} className="space-y-4">
      <Field label="Titre *" name="title" state={state}><Input name="title" defaultValue={doc.title} required state={state} /></Field>
      <Field label="Catégorie (déplacer)" name="folder" state={state}><FolderSelect folders={folders} defaultValue={doc.folder} state={state} /></Field>
      <Field label="Département d'origine" name="departmentId" state={state}><Select name="departmentId" defaultValue={doc.departmentId ?? ""} state={state}><option value="">—</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
      <Field label="Description" name="description" state={state}><Textarea name="description" rows={3} defaultValue={doc.description ?? ""} state={state} /></Field>
      <FormMessage state={state} />
      <SubmitButton>Enregistrer</SubmitButton>
    </form>
  );
}

function StatusButton({ id, to, label, icon, variant }: { id: string; to: DocumentStatus; label: string; icon: React.ReactNode; variant: "secondary" | "danger" | "ghost" }) {
  const [state, action] = useActionToast(setStatusAction.bind(null, id, to), undefined);
  return <form action={action}><SubmitButton variant={variant} pendingLabel="…">{icon}{label}</SubmitButton>{state?.error && <p role="alert" className="mt-1 text-xs text-danger">{state.error}</p>}</form>;
}

export function StatusActions({ id, status, canTrash }: { id: string; status: DocumentStatus; canTrash: boolean }) {
  return (
    <div className="flex flex-wrap gap-2">
      {status === "ACTIVE" && <StatusButton id={id} to="ARCHIVED" label="Archiver" icon={<Archive className="size-4" />} variant="secondary" />}
      {status !== "ACTIVE" && <StatusButton id={id} to="ACTIVE" label="Restaurer" icon={<ArchiveRestore className="size-4" />} variant="secondary" />}
      {canTrash && status !== "TRASHED" && <StatusButton id={id} to="TRASHED" label="Mettre à la corbeille" icon={<Trash2 className="size-4" />} variant="danger" />}
    </div>
  );
}
