// Module RAPPORTS : un seul module, un tableau de bord analytique par catégorie (onglets), des filtres communs
// (période, département) et une seule zone « Générer et exporter » qui produit un PDF consolidé.
// Toutes les valeurs viennent des données de CMDI Pro (voir report-hub.ts) ; rien n'est inventé.
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Eye, FileDown, Info } from "lucide-react";
import { requireActor } from "@/server/auth/current";
import { can, ForbiddenError, ValidationError } from "@/server/auth/actor";
import { buildSections, categoriesFor, periodLabel, previous, type Kpi, type Section } from "@/server/services/report-hub";
import type { Table } from "@/server/services/report-catalog";
import { listDepartments } from "@/server/services/departments";
import { db } from "@/server/db";
import { Alert, PageHeader } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button-class";
import { ReportChart } from "@/components/ui/report-charts";
import { hubQuery, parseHub, type HubSearch } from "./hub-params";

export const metadata = { title: "Rapports" };
const EXPORT = "exporter";

function KpiCard({ k }: { k: Kpi }) {
  const Icon = k.trend === "up" ? ArrowUpRight : k.trend === "down" ? ArrowDownRight : ArrowRight;
  return (
    <div className="glass rounded-2xl p-4">
      <p className="text-sm text-muted">{k.label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{k.value}</p>
      {k.delta && <p className="mt-1 flex items-center gap-1 text-xs text-ink/85"><Icon className="size-3.5 shrink-0" aria-hidden />{k.delta}</p>}
      {k.hint && <p className="mt-0.5 text-xs text-muted">{k.hint}</p>}
    </div>
  );
}

function DataTable({ t, limit }: { t: Table; limit?: number }) {
  const rows = limit ? t.rows.slice(0, limit) : t.rows;
  return (
    <div className="glass min-w-0 rounded-2xl p-4">
      {t.title && <h3 className="mb-3 text-sm font-semibold">{t.title}</h3>}
      {!t.rows.length ? <p className="text-sm text-muted">Aucune donnée sur la période.</p> : (
        <div className="scroll-area" tabIndex={0} role="region" aria-label={t.title ?? "Tableau"}>
          <table className="w-full min-w-[480px] text-left text-sm">
            <thead><tr>{t.columns.map((c, i) => <th key={c} className={`border-b border-white/15 py-2 pr-3 font-medium text-muted ${t.align?.[i] === "right" ? "text-right" : ""}`}>{c}</th>)}</tr></thead>
            <tbody>{rows.map((r, j) => <tr key={j} className="border-b border-white/8">{r.map((c, i) => <td key={i} className={`py-1.5 pr-3 align-top ${t.align?.[i] === "right" ? "text-right tabular-nums" : ""}`}>{c}</td>)}</tr>)}</tbody>
          </table>
          {limit && t.rows.length > limit && <p className="mt-2 text-xs text-muted">… et {t.rows.length - limit} ligne(s) de plus dans le PDF.</p>}
        </div>
      )}
    </div>
  );
}

function SectionView({ s, compact }: { s: Section; compact?: boolean }) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4">{s.kpis.map((k) => <KpiCard key={k.label} k={k} />)}</div>
      {s.charts.length > 0 && <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 [&>*]:min-w-0">{s.charts.map((c) => <ReportChart key={c.title} chart={c} />)}</div>}
      {s.tables.length > 0 && (compact
        ? <div className="grid min-w-0 grid-cols-1 gap-4">{s.tables.map((t, i) => <DataTable key={`${t.title}${i}`} t={t} limit={8} />)}</div>
        : <details className="group" open={s.charts.length === 0}><summary className="cursor-pointer text-sm font-semibold text-brand-100">Tableaux détaillés ({s.tables.length})</summary>
          <div className="mt-3 grid min-w-0 grid-cols-1 gap-4">{s.tables.map((t, i) => <DataTable key={`${t.title}${i}`} t={t} />)}</div></details>)}
      {s.notes.map((n) => <Alert key={n} tone="info">{n}</Alert>)}
    </div>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<HubSearch> }) {
  const actor = await requireActor();
  const cats = categoriesFor(actor);
  const tabs = cats.filter((c) => c.key !== "cahier");
  if (!tabs.length) redirect("/acces-refuse");
  const sp = await searchParams;
  const p = await parseHub(sp);
  const vue = p.vue === EXPORT ? EXPORT : tabs.some((t) => t.key === p.vue) ? p.vue : tabs[0].key;
  const deps = await listDepartments();
  const P = previous(p.f);
  const href = (v: string) => `/rapports?${hubQuery(p, { vue: v })}`;
  const today = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
  const minus = (d: number) => new Date(Date.now() + 2 * 3600e3 - d * 86400e3).toISOString().slice(0, 10);
  const presets = [
    { label: "Ce mois", du: `${today.slice(0, 7)}-01`, au: today },
    { label: "30 derniers jours", du: minus(29), au: today },
    { label: "3 derniers mois", du: minus(89), au: today },
    { label: "Cette année", du: `${today.slice(0, 4)}-01-01`, au: today },
  ];

  let body: React.ReactNode;
  if (vue === EXPORT) {
    const chosen = p.cats.length ? p.cats : tabs.map((t) => t.key);
    const canCompany = cats.some((c) => c.key === "entreprises");
    const companies = canCompany ? await db.company.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }) : [];
    let preview: React.ReactNode = null;
    if (p.preview) {
      try {
        if (!p.cats.length) throw new ValidationError("Choisissez au moins une catégorie de rapport.", "cat");
        const { sections } = await buildSections(actor, p.cats, p.f);
        preview = (
          <div className="mt-6 space-y-8" id="apercu">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div><h2 className="text-lg font-semibold">Aperçu du PDF</h2><p className="text-sm text-muted">{sections.length} catégorie(s) · {periodLabel(p.f)} — le PDF reprend ces indicateurs, ces graphiques et tous les tableaux.</p></div>
              <a href={`/rapports/pdf?${hubQuery(p, { cat: p.cats, patient: p.patientNumber || undefined, entreprise: p.f.companyId, detail: p.f.detail ? "1" : undefined })}`} className={buttonClass()}><FileDown className="size-4" />Générer et télécharger le PDF</a>
            </div>
            {sections.map((s, i) => <section key={s.key} aria-labelledby={`ap-${s.key}`} className="space-y-3"><h3 id={`ap-${s.key}`} className="text-base font-semibold">{sections.length > 1 ? `${i + 1}. ` : ""}{s.title}</h3><SectionView s={s} compact /></section>)}
          </div>
        );
      } catch (e) {
        if (!(e instanceof ValidationError || e instanceof ForbiddenError)) throw e;
        preview = <div className="mt-4"><Alert tone="danger">{e.message}</Alert></div>;
      }
    }
    body = (<>
      <form action="/rapports" method="get" className="glass space-y-5 rounded-2xl p-5">
        <input type="hidden" name="vue" value={EXPORT} /><input type="hidden" name="apercu" value="1" />
        <div>
          <h2 className="text-lg font-semibold">Générer et exporter les rapports</h2>
          <p className="mt-1 text-sm text-muted">Choisissez la période, le département et les catégories : un seul PDF A4 les réunit (logo officiel, indicateurs, graphiques, tableaux détaillés, pagination). Il est aussi archivé dans « Documents ».</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block"><span className="mb-1 block text-sm">Du</span><input type="date" name="du" defaultValue={p.du} className="field" required /></label>
          <label className="block"><span className="mb-1 block text-sm">Au</span><input type="date" name="au" defaultValue={p.au} className="field" required /></label>
          <label className="block"><span className="mb-1 block text-sm">Département</span><select name="service" defaultValue={p.departmentId ?? ""} className="field"><option value="">Tous les départements</option>{deps.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        </div>
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">Catégories à inclure</legend>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {cats.map((c) => (
              <label key={c.key} className="flex cursor-pointer gap-3 rounded-xl border border-white/15 p-3 hover:bg-white/5 has-[:checked]:border-brand-300/60 has-[:checked]:bg-brand-500/10">
                <input type="checkbox" name="cat" value={c.key} defaultChecked={chosen.includes(c.key)} className="mt-1 size-4 shrink-0 accent-[#338ced]" />
                <span><span className="block text-sm font-medium">{c.label}</span><span className="block text-xs text-muted">{c.description}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          {cats.some((c) => c.key === "cahier") && <label className="block"><span className="mb-1 block text-sm">N° de dossier du patient <span className="text-muted">(pour « Cahier d&apos;un patient »)</span></span><input name="patient" defaultValue={p.patientNumber} className="field" placeholder="ex. CMD-2026-00012" /></label>}
          {canCompany && <label className="block"><span className="mb-1 block text-sm">Relevé détaillé d&apos;une entreprise <span className="text-muted">(facultatif)</span></span><select name="entreprise" defaultValue={p.f.companyId ?? ""} className="field"><option value="">Aucun</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
        </div>
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" name="detail" value="1" defaultChecked={p.f.detail} className="mt-0.5 size-4 accent-[#338ced]" /><span>Inclure le détail ligne par ligne (livres de caisse) <span className="block text-xs text-muted">Sinon le PDF reste une synthèse : indicateurs, graphiques et tableaux récapitulatifs.</span></span></label>
        <div className="flex flex-wrap gap-2">
          <button className={buttonClass("secondary")}><Eye className="size-4" />Aperçu</button>
          <button formAction="/rapports/pdf" className={buttonClass()}><FileDown className="size-4" />Générer le PDF</button>
        </div>
      </form>
      {preview}
    </>);
  } else {
    const { sections } = await buildSections(actor, [vue], p.f);
    const s = sections[0];
    body = (<>
      <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div><h2 className="text-lg font-semibold">{s.title}</h2><p className="text-sm text-muted">{s.description}</p></div>
        <Link href={`/rapports?${hubQuery(p, { vue: EXPORT, cat: vue })}`} className="text-sm font-medium text-brand-100 underline-offset-4 hover:underline">Exporter cette catégorie en PDF</Link>
      </div>
      <SectionView s={s} />
    </>);
  }

  return (<>
    <PageHeader title="Rapports" subtitle="Tableau de bord analytique calculé sur les données réelles de CMDI Pro"
      actions={<>{(can(actor, "cash", "view") || can(actor, "finance", "view")) && <Link href="/rapports/caisses" className={buttonClass("secondary")}>Caisses : journal consolidé & export Excel</Link>}<Link href={href(EXPORT)} className={buttonClass()}><FileDown className="size-4" />Générer et exporter</Link></>} />
    {vue !== EXPORT && <form action="/rapports" method="get" className="glass mb-4 grid gap-3 rounded-2xl p-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.4fr_auto] lg:items-end">
      <input type="hidden" name="vue" value={vue} />
      <label className="block"><span className="mb-1 block text-sm">Du</span><input type="date" name="du" defaultValue={p.du} className="field" /></label>
      <label className="block"><span className="mb-1 block text-sm">Au</span><input type="date" name="au" defaultValue={p.au} className="field" /></label>
      <label className="block"><span className="mb-1 block text-sm">Département</span><select name="service" defaultValue={p.departmentId ?? ""} className="field"><option value="">Tous les départements</option>{deps.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      <button className={buttonClass("secondary")}>Appliquer</button>
      <div className="flex flex-wrap items-center gap-2 text-xs sm:col-span-2 lg:col-span-4">
        <span className="text-muted">Période rapide :</span>
        {presets.map((x) => <Link key={x.label} href={`/rapports?${hubQuery({ du: x.du, au: x.au, departmentId: p.departmentId }, { vue })}`} className={`rounded-full border px-3 py-1 ${x.du === p.du && x.au === p.au ? "border-white/40 bg-white/15" : "border-white/15 hover:bg-white/8"}`}>{x.label}</Link>)}
        <span className="ml-auto flex items-center gap-1 text-muted"><Info className="size-3.5" aria-hidden />Comparaison avec {periodLabel({ ...p.f, ...P }).toLowerCase()}</span>
      </div>
    </form>}
    <nav aria-label="Catégories de rapports" className="scroll-area -mx-1 mb-5 flex gap-1 px-1 pb-1">
      {tabs.map((t) => <Link key={t.key} href={href(t.key)} aria-current={vue === t.key ? "page" : undefined} className={`shrink-0 rounded-xl border px-4 py-2 text-sm font-medium transition ${vue === t.key ? "border-white/40 bg-white/15 text-white" : "border-transparent text-ink/80 hover:bg-white/8"}`}>{t.label}</Link>)}
      <Link href={href(EXPORT)} aria-current={vue === EXPORT ? "page" : undefined} className={`shrink-0 rounded-xl border px-4 py-2 text-sm font-semibold transition ${vue === EXPORT ? "border-brand-300/70 bg-brand-500/25 text-white" : "border-brand-300/40 text-brand-100 hover:bg-brand-500/15"}`}>Générer et exporter</Link>
    </nav>
    {body}
  </>);
}
