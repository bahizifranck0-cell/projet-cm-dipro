// Dépôt manuel d'un document dans la bibliothèque : format reconnu d'après le contenu, doublons détectés,
// classement choisi (ou « Non classés » en attendant).
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/server/auth/current";
import { can } from "@/server/auth/actor";
import { ACCEPTED_FORMATS, foldersFor } from "@/server/services/documents";
import { isSubfolder } from "@/server/services/document-folders";
import { listDepartments } from "@/server/services/departments";
import { db } from "@/server/db";
import { Card, PageHeader } from "@/components/ui/card";
import { ImportForm } from "../forms";

export const metadata = { title: "Déposer un document" };

export default async function Page({ searchParams }: { searchParams: Promise<{ dossier?: string }> }) {
  const actor = await requirePage("documents", "create");
  const { dossier } = await searchParams;
  const folders = foldersFor(actor).map((f) => ({ key: f.key, label: f.label, subfolders: f.subfolders.map((s) => ({ key: s.key, label: s.label })) }));
  const [deps, employees] = await Promise.all([
    listDepartments(),
    can(actor, "hr", "view") ? db.employee.findMany({ where: { status: { not: "LEFT" } }, orderBy: { lastName: "asc" }, select: { id: true, firstName: true, lastName: true } }) : Promise.resolve([]),
  ]);
  return (<>
    <Link href="/parametres/documents" className="mb-3 inline-flex items-center gap-1 text-sm text-brand-100 hover:underline"><ArrowLeft className="size-4" aria-hidden />Documents</Link>
    <PageHeader title="Déposer un document" subtitle="Le fichier est enregistré une seule fois, en privé, puis classé dans la catégorie choisie." />
    <Card className="max-w-3xl">
      <ImportForm folders={folders} departments={deps} employees={employees.map((e) => ({ id: e.id, name: `${e.lastName.toUpperCase()} ${e.firstName}` }))}
        accept={ACCEPTED_FORMATS} defaultFolder={dossier && isSubfolder(dossier) && folders.some((f) => f.subfolders.some((s) => s.key === dossier)) ? dossier : undefined} showPatient={can(actor, "patients", "view")} />
    </Card>
  </>);
}
