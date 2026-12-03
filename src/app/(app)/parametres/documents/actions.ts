"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import type { DocumentStatus } from "@prisma/client";
import { actionActor } from "@/server/auth/current";
import { ValidationError } from "@/server/auth/actor";
import { runAction, type ActionState } from "@/server/actions/result";
import { importDocument, setDocumentStatus, updateDocumentMeta } from "@/server/services/documents";
import { db } from "@/server/db";

const str = (fd: FormData, k: string) => { const v = fd.get(k); return typeof v === "string" ? v.trim() : ""; };

export async function importDocumentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  let id = "";
  const res = await runAction(async () => {
    const actor = await actionActor();
    const file = fd.get("fichier");
    if (!(file instanceof File) || file.size === 0) throw new ValidationError("Choisissez un fichier.", "fichier");
    const pn = str(fd, "patient");
    let patientId: string | null = null;
    if (pn) {
      patientId = (await db.patient.findFirst({ where: { patientNumber: pn.toUpperCase() }, select: { id: true } }))?.id ?? null;
      if (!patientId) throw new ValidationError("Aucun patient ne porte ce numéro de dossier.", "patient");
    }
    const d = await importDocument(actor, {
      data: Buffer.from(await file.arrayBuffer()), fileName: file.name, title: str(fd, "title"), folder: str(fd, "folder"), description: str(fd, "description"),
      departmentId: str(fd, "departmentId") || null, employeeId: str(fd, "employeeId") || null, patientId, allowDuplicate: fd.get("doublon") === "1",
    });
    id = d.id;
  });
  if (res?.ok) redirect(`/parametres/documents/${id}?importe=1`);
  return res;
}

export async function updateDocumentAction(id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const res = await runAction(async () => {
    await updateDocumentMeta(await actionActor(), id, { title: str(fd, "title"), description: str(fd, "description"), folder: str(fd, "folder"), departmentId: str(fd, "departmentId") || null });
    return "Informations du document enregistrées.";
  });
  revalidatePath(`/parametres/documents/${id}`);
  return res;
}

export async function setStatusAction(id: string, status: DocumentStatus, _: ActionState): Promise<ActionState> {
  const res = await runAction(async () => {
    await setDocumentStatus(await actionActor(), id, status);
    return status === "ARCHIVED" ? "Document archivé." : status === "TRASHED" ? "Document placé dans la corbeille." : "Document restauré.";
  });
  revalidatePath(`/parametres/documents/${id}`);
  return res;
}
