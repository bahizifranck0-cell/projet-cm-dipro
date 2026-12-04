// Bibliothèque documentaire centrale (Paramètres → Documents) : un seul espace pour tous les documents de CMDI Pro,
// classés par nature (dossiers et sous-dossiers), filtrables par département, auteur, période et statut.
import Link from "next/link";
import { redirect } from "next/navigation";
import { BarChart3, CalendarDays, FileImage, FileSpreadsheet, FileText, FolderOpen, Search, Stethoscope, FlaskConical, Upload, Users, Wallet, Archive, Trash2 } from "lucide-react";
import type { DocumentStatus } from "@prisma/client";
import { requireActor } from "@/server/auth/current";
import { can } from "@/server/auth/actor";
import { canManageDocuments, documentAuthors, folderCounts, foldersFor, searchDocuments, countDocuments, FORMAT_LABEL, type DocFilter } from "@/server/services/documents";
import { folderOf, subfolder } from "@/server/services/document-folders";
import { listDepartments } from "@/server/services/departments";
import { displayName } from "@/server/services/patients";
import { EmptyState, PageHeader } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button-class";
import { fmtDateTime } from "@/lib/labels";

export const metadata = { title: "Documents" };
const ICONS: Record<string, typeof Wallet> = { Wallet, Users, FlaskConical, Stethoscope, CalendarDays, BarChart3, FolderOpen };
type SP = { n?: string; dossier?: string; q?: string; service?: string; auteur?: string; du?: string; au?: string; statut?: string };
const day = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);
const size = (n: number) => (n > 1048576 ? `${(n / 1048576).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);
const fileIcon = (mime: string) => (mime.startsWith("image/") ? FileImage : mime.includes("sheet") ? FileSpreadsheet : FileText);
const person = (u: { username: string; employee: { firstName: string; lastName: string } | null } | undefined) => (u ? (u.employee ? `${u.employee.firstName} ${u.employee.lastName.replace(/ \(fictif\)/, "")}` : u.username) : "—");

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const actor = await requireActor();
  const folders = foldersFor(actor);
  if (!folders.length) redirect("/acces-refuse");
  const sp = await searchParams;
  const statut: DocumentStatus = sp.statut === "archives" ? "ARCHIVED" : sp.statut === "corbeille" && canManageDocuments(actor) ? "TRASHED" : "ACTIVE";
  const du = day(sp.du), au = day(sp.au);
  const base: DocFilter = { departmentId: sp.service || undefined, createdById: sp.auteur || undefined, status: statut,
    from: du ? new Date(`${du}T00:00:00+02:00`) : undefined, to: au ? new Date(new Date(`${au}T00:00:00+02:00`).getTime() + 86400e3) : undefined };
  const dossier = sp.dossier && folders.some((f) => f.key === sp.dossier || f.subfolders.some((s) => s.key === sp.dossier)) ? sp.dossier : undefined;
  const filtered = !!(dossier || sp.q || sp.service || sp.auteur || du || au || statut !== "ACTIVE");
  const f: DocFilter = { ...base, folder: dossier, q: sp.q };
  const shown = Math.min(2000, Math.max(150, Number(sp.n) || 150));
  const [counts, docs, total, deps, authors] = await Promise.all([folderCounts(actor, base), filtered ? searchDocuments(actor, f, shown) : Promise.resolve([]), filtered ? countDocuments(actor, f) : Promise.resolve(0), listDepartments(), documentAuthors(actor)]);
  const authorById = new Map(authors.map((a) => [a.id, a]));
  const folderTotal = (k: string) => folders.find((x) => x.key === k)!.subfolders.reduce((a, s) => a + (counts[s.key] ?? 0), 0);
  const keep = (extra: Partial<SP>) => { const q = new URLSearchParams(); for (const [k, v] of Object.entries({ q: sp.q, service: sp.service, auteur: sp.auteur, du, au, statut: sp.statut, ...extra })) if (v) q.set(k, v); return `/parametres/documents?${q}`; };
  const current = dossier ? subfolder(dossier) ?? folders.find((x) => x.key === dossier) : null;
  const top = dossier ? folderOf(dossier) : null;
  const canImport = can(actor, "documents", "create");

  return (<>
    <PageHeader title="Documents" subtitle="Bibliothèque centrale : chaque document est rangé selon sa nature, une seule fois, et retrouvable par département, auteur ou période."
      actions={canImport && <Link href={`/parametres/documents/importer${dossier && subfolder(dossier) ? `?dossier=${dossier}` : ""}`} className={buttonClass()}><Upload className="size-4" />Déposer un document</Link>} />

    <form action="/parametres/documents" role="search" className="glass mb-5 grid gap-3 rounded-2xl p-4 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
      {dossier && <input type="hidden" name="dossier" value={dossier} />}
      {sp.statut && <input type="hidden" name="statut" value={sp.statut} />}
      <label className="block sm:col-span-2"><span className="mb-1 block text-sm">Recherche</span>
        <span className="relative block"><Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input name="q" defaultValue={sp.q} placeholder="Titre, numéro, patient, employé…" className="field !pl-9" /></span></label>
      <label className="block"><span className="mb-1 block text-sm">Département</span><select name="service" defaultValue={sp.service ?? ""} className="field"><option value="">Tous</option>{deps.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      <label className="block"><span className="mb-1 block text-sm">Créé par</span><select name="auteur" defaultValue={sp.auteur ?? ""} className="field"><option value="">Tout le monde</option>{authors.map((a) => <option key={a.id} value={a.id}>{person(a)}</option>)}</select></label>
      <label className="block"><span className="mb-1 block text-sm">Du</span><input type="date" name="du" defaultValue={du} className="field" /></label>
      <label className="block"><span className="mb-1 block text-sm">Au</span><input type="date" name="au" defaultValue={au} className="field" /></label>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-6">
        <button className={buttonClass("secondary")}>Rechercher</button>
        {filtered && <Link href="/parametres/documents" className={buttonClass("ghost")}>Effacer les filtres</Link>}
        <span className="ml-auto flex gap-1 text-sm">
          {([["", "Actifs"], ["archives", "Archivés"], ...(canManageDocuments(actor) ? [["corbeille", "Corbeille"]] : [])] as [string, string][]).map(([k, l]) => (
            <Link key={k} href={keep({ statut: k || undefined, dossier })} aria-current={(sp.statut ?? "") === k ? "page" : undefined} className={`rounded-full border px-3 py-1 ${(sp.statut ?? "") === k ? "border-white/40 bg-white/15" : "border-white/15 hover:bg-white/8"}`}>{l}</Link>
          ))}
        </span>
      </div>
    </form>

    <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
      <nav aria-label="Dossiers" className="glass h-max rounded-2xl p-3 lg:sticky lg:top-4">
        <Link href={keep({ dossier: undefined })} aria-current={!dossier ? "page" : undefined} className={`mb-1 flex items-center justify-between rounded-lg px-2 py-1.5 text-sm font-semibold ${!dossier ? "bg-white/15" : "hover:bg-white/8"}`}>Tous les dossiers<span className="tabular-nums text-muted">{Object.values(counts).reduce((a, b) => a + b, 0)}</span></Link>
        {folders.map((fo) => { const Icon = ICONS[fo.icon] ?? FolderOpen; const open = top?.key === fo.key; return (
          <div key={fo.key}>
            <Link href={keep({ dossier: fo.key })} aria-current={dossier === fo.key ? "page" : undefined} aria-expanded={open}
              className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium ${dossier === fo.key ? "bg-white/15" : "hover:bg-white/8"}`}>
              <Icon className="size-4 shrink-0 text-brand-100" aria-hidden /><span className="flex-1 truncate">{fo.label}</span><span className="tabular-nums text-xs text-muted">{folderTotal(fo.key)}</span>
            </Link>
            {open && <ul className="mb-1 ml-6 border-l border-white/10 pl-2">{fo.subfolders.map((s) => (
              <li key={s.key}><Link href={keep({ dossier: s.key })} aria-current={dossier === s.key ? "page" : undefined} className={`flex items-center justify-between gap-2 rounded-md px-2 py-1 text-sm ${dossier === s.key ? "bg-white/15 font-medium text-white" : "text-ink/85 hover:bg-white/8"}`}>
                <span className="truncate">{s.label}</span><span className={`tabular-nums text-xs ${counts[s.key] ? "text-ink" : "text-muted"}`}>{counts[s.key] ?? 0}</span></Link></li>
            ))}</ul>}
          </div>
        ); })}
      </nav>

      <section aria-labelledby="doc-liste">
        {!filtered ? (<>
          <h2 id="doc-liste" className="mb-3 text-lg font-semibold">Dossiers</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{folders.map((fo) => { const Icon = ICONS[fo.icon] ?? FolderOpen; return (
            <Link key={fo.key} href={keep({ dossier: fo.key })} className="glass group rounded-2xl p-4 transition hover:bg-white/10">
              <div className="flex items-start justify-between gap-3"><span className="rounded-xl border border-white/20 bg-white/10 p-2"><Icon className="size-5 text-brand-100" aria-hidden /></span><span className="text-2xl font-semibold tabular-nums">{folderTotal(fo.key)}</span></div>
              <p className="mt-3 font-semibold">{fo.label}</p><p className="mt-0.5 text-xs text-muted">{fo.description}</p>
              <p className="mt-2 text-xs text-muted">{fo.subfolders.filter((s) => counts[s.key]).map((s) => `${s.label} (${counts[s.key]})`).join(" · ") || "Aucun document pour l'instant"}</p>
            </Link>); })}</div>
        </>) : (<>
          <div className="mb-3 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
            <div>
              {top && current && current !== top && <p className="text-xs text-muted">{top.label}</p>}
              <h2 id="doc-liste" className="text-lg font-semibold">{statut === "ARCHIVED" ? "Archivés — " : statut === "TRASHED" ? "Corbeille — " : ""}{current ? current.label : sp.q ? `Résultats pour « ${sp.q} »` : "Tous les documents"}</h2>
              {current && <p className="text-sm text-muted">{current.description}</p>}
            </div>
            <p className="text-sm text-muted tabular-nums">{total} document(s){total > docs.length ? ` — les ${docs.length} plus récents affichés` : ""}</p>
          </div>
          {docs.length === 0 ? <EmptyState title={statut === "TRASHED" ? "La corbeille est vide." : "Aucun document ne correspond."} /> : (
            <ul className="glass divide-y divide-white/10 rounded-2xl">{docs.map((d) => { const Icon = fileIcon(d.mimeType); const sf = subfolder(d.folder); return (
              <li key={d.id} className="relative flex items-start gap-3 p-3 hover:bg-white/5">
                <span className="mt-0.5 rounded-lg border border-white/15 bg-white/10 p-2"><Icon className="size-4" aria-hidden /></span>
                <div className="min-w-0 flex-1">
                  <Link href={`/parametres/documents/${d.id}`} className="font-medium after:absolute after:inset-0 hover:underline">{d.title}</Link>
                  <p className="mt-0.5 text-xs text-muted">{[d.number + (d.version > 1 ? ` (v${d.version})` : ""), (!dossier || !subfolder(dossier)) && sf ? sf.label : null,
                    d.patient ? displayName(d.patient) : d.employee ? `${d.employee.lastName.toUpperCase()} ${d.employee.firstName}` : null, d.department?.name, `par ${person(authorById.get(d.createdById))}`].filter(Boolean).join(" · ")}</p>
                </div>
                <div className="shrink-0 text-right text-xs text-muted"><p>{fmtDateTime(d.createdAt)}</p><p>{FORMAT_LABEL(d.mimeType)} · {size(d.sizeBytes)}{d.source === "imported" ? " · importé" : ""}</p>
                  {d.status !== "ACTIVE" && <p className="mt-0.5 inline-flex items-center gap-1">{d.status === "ARCHIVED" ? <Archive className="size-3" aria-hidden /> : <Trash2 className="size-3" aria-hidden />}{d.status === "ARCHIVED" ? "Archivé" : "Corbeille"}</p>}</div>
              </li>); })}</ul>
          )}
          {total > docs.length && <div className="mt-3 text-center"><Link href={keep({ dossier, n: String(shown + 150) })} className={buttonClass("secondary")}>Afficher 150 documents de plus</Link></div>}
        </>)}
      </section>
    </div>
  </>);
}
