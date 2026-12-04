// Fiche d'un document : aperçu, informations (classement, auteur, personne concernée), gestion et historique.
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, Download, ExternalLink } from "lucide-react";
import { requireActor } from "@/server/auth/current";
import { can, ForbiddenError, ValidationError } from "@/server/auth/actor";
import { canManageDocuments, FORMAT_LABEL, foldersFor, getDocument } from "@/server/services/documents";
import { folderOf, subfolder, STATUS_LABEL } from "@/server/services/document-folders";
import { listDepartments } from "@/server/services/departments";
import { displayName } from "@/server/services/patients";
import { Alert, Card, PageHeader } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button-class";
import { fmtDateTime } from "@/lib/labels";
import { MetaForm, StatusActions } from "../forms";

export const metadata = { title: "Document" };
const ACTION: Record<string, string> = {
  DOCUMENT_VIEW: "Consulté", DOCUMENT_IMPORT: "Déposé", DOCUMENT_UPDATE: "Informations modifiées", DOCUMENT_MOVE: "Déplacé",
  DOCUMENT_ARCHIVE: "Archivé", DOCUMENT_RESTORE: "Restauré", DOCUMENT_TRASH: "Mis à la corbeille", EXPORT: "Généré",
};
type U = { username: string; employee: { firstName: string; lastName: string } | null } | null;
const who = (u: U) => (u ? (u.employee ? `${u.employee.firstName} ${u.employee.lastName.replace(/ \(fictif\)/, "")}` : u.username) : "—");
const size = (n: number) => (n > 1048576 ? `${(n / 1048576).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ importe?: string }> }) {
  const actor = await requireActor();
  const { id } = await params;
  const sp = await searchParams;
  let r: Awaited<ReturnType<typeof getDocument>>;
  try { r = await getDocument(actor, id); } catch (e) {
    if (e instanceof ForbiddenError) redirect("/acces-refuse");
    if (e instanceof ValidationError) notFound();
    throw e;
  }
  const { doc: d, author, editor, history } = r;
  const sf = subfolder(d.folder), top = folderOf(d.folder);
  const manage = canManageDocuments(actor);
  const deps = manage ? await listDepartments() : [];
  const folders = manage ? foldersFor(actor).map((f) => ({ key: f.key, label: f.label, subfolders: f.subfolders.map((s) => ({ key: s.key, label: s.label })) })) : [];
  const file = `/fichiers/documents/${d.id}`;
  const previewable = d.mimeType === "application/pdf" || d.mimeType.startsWith("image/");
  const info: [string, React.ReactNode][] = [
    ["Catégorie", <Link key="c" href={`/parametres/documents?dossier=${d.folder}`} className="underline-offset-4 hover:underline">{top?.label} › {sf?.label ?? d.folder}</Link>],
    ["Numéro", `${d.number}${d.version > 1 ? ` (version ${d.version})` : ""}`],
    ["Statut", STATUS_LABEL[d.status]],
    ["Origine", d.source === "imported" ? `Importé${d.originalName ? ` (${d.originalName})` : ""}` : "Généré par CMDI Pro"],
    ["Département d'origine", d.department?.name ?? "—"],
    ["Créé par", who(author)], ["Créé le", fmtDateTime(d.createdAt)],
    ["Modifié le", d.updatedAt.getTime() - d.createdAt.getTime() > 1000 ? `${fmtDateTime(d.updatedAt)}${editor ? ` par ${who(editor)}` : ""}` : "—"],
    ["Patient concerné", d.patient ? (can(actor, "patients", "view") ? <Link key="p" href={`/patients/${d.patient.id}`} className="underline-offset-4 hover:underline">{displayName(d.patient)} — {d.patient.patientNumber}</Link> : displayName(d.patient)) : "—"],
    ["Employé concerné", d.employee ? `${d.employee.lastName.toUpperCase()} ${d.employee.firstName}` : "—"],
    ["Format", `${FORMAT_LABEL(d.mimeType)} · ${size(d.sizeBytes)}`],
    ["Empreinte (contrôle d'intégrité)", <code key="h" className="break-all text-xs">{d.sha256.slice(0, 24)}…</code>],
  ];
  return (<>
    <Link href={`/parametres/documents?dossier=${d.folder}`} className="mb-3 inline-flex items-center gap-1 text-sm text-brand-100 hover:underline"><ArrowLeft className="size-4" aria-hidden />{sf?.label ?? "Documents"}</Link>
    <PageHeader title={d.title} subtitle={`${top?.label ?? ""} › ${sf?.label ?? ""}`} actions={<>
      <a href={file} target="_blank" rel="noopener" className={buttonClass("secondary")}><ExternalLink className="size-4" />Ouvrir</a>
      <a href={`${file}?telecharger`} className={buttonClass()}><Download className="size-4" />Télécharger</a>
    </>} />
    {sp.importe && <div className="mb-4"><Alert tone="success">Document déposé et classé dans « {sf?.label} ».</Alert></div>}
    {d.status !== "ACTIVE" && <div className="mb-4"><Alert tone="warning">{d.status === "ARCHIVED" ? `Document archivé le ${d.archivedAt ? fmtDateTime(d.archivedAt) : "—"} : il n'apparaît plus dans les listes courantes mais reste consultable.` : "Document dans la corbeille : seuls les gestionnaires le voient. Il peut être restauré."}</Alert></div>}
    <div className="grid gap-5 xl:grid-cols-[1fr_380px]">
      <Card className="min-w-0 !p-2">
        {previewable ? (d.mimeType.startsWith("image/")
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={file} alt={`Aperçu : ${d.title}`} className="mx-auto max-h-[80vh] rounded-xl" />
          : <iframe src={file} title={`Aperçu : ${d.title}`} className="h-[75vh] w-full rounded-xl bg-white" />)
          : <p className="p-8 text-center text-sm text-muted">Aperçu indisponible pour ce format ({FORMAT_LABEL(d.mimeType)}). Utilisez « Télécharger ».</p>}
      </Card>
      <div className="space-y-5">
        <Card>
          <h2 className="mb-3 font-semibold">Informations</h2>
          <dl className="space-y-2 text-sm">{info.map(([k, v]) => <div key={k} className="grid grid-cols-[150px_1fr] gap-2"><dt className="text-muted">{k}</dt><dd className="min-w-0">{v}</dd></div>)}</dl>
          {d.description && <p className="mt-3 border-t border-white/10 pt-3 text-sm">{d.description}</p>}
        </Card>
        {manage && <Card>
          <h2 className="mb-3 font-semibold">Classer et gérer</h2>
          <MetaForm id={d.id} folders={folders} departments={deps} doc={{ title: d.title, description: d.description, folder: d.folder, departmentId: d.departmentId }} />
          <div className="mt-4 border-t border-white/10 pt-4">
            <StatusActions id={d.id} status={d.status} canTrash={d.source === "imported" && can(actor, "documents", "delete")} />
            {d.source !== "imported" && <p className="mt-2 text-xs text-muted">Document officiel produit par CMDI Pro : il peut être archivé, jamais supprimé (conservation obligatoire).</p>}
          </div>
        </Card>}
        <Card>
          <h2 className="mb-3 font-semibold">Historique</h2>
          {history.length === 0 ? <p className="text-sm text-muted">Aucune opération enregistrée.</p> : (
            <ol className="space-y-2 text-sm">{history.map((h) => <li key={String(h.id)} className="flex justify-between gap-3 border-b border-white/8 pb-2"><span><strong className="font-medium">{ACTION[h.action] ?? h.action}</strong> <span className="text-muted">par {who(h.user)}</span></span><span className="shrink-0 text-xs text-muted">{fmtDateTime(h.createdAt)}</span></li>)}</ol>
          )}
        </Card>
      </div>
    </div>
  </>);
}
