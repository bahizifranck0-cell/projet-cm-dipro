import { redirect } from "next/navigation";
import { FileDown, FileSpreadsheet } from "lucide-react";
import { requireActor } from "@/server/auth/current";
import { reportsFor } from "@/server/services/report-catalog";
import { canUseRegister, REGISTER_LABEL, REGISTERS } from "@/server/services/cash";
import { can } from "@/server/auth/actor";
import { db } from "@/server/db";
import { Alert, Card, PageHeader } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button-class";
import { parseFilter } from "../filters";

// §11 : chaque rôle exporte les rapports de son service ; le directeur les exporte tous. PDF ou CSV (Excel).
export const metadata = { title: "Rapports PDF et CSV" };

export default async function Page({ searchParams }: { searchParams: Promise<{ du?: string; au?: string }> }) {
  const actor = await requireActor();
  const list = reportsFor(actor);
  if (!list.length) redirect("/acces-refuse");
  const f = parseFilter(await searchParams);
  const registers = REGISTERS.filter((r) => can(actor, "finance", "view") || canUseRegister(actor, r));
  const companies = list.some((r) => r.needs.includes("company")) ? await db.company.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }) : [];
  return (<>
    <PageHeader title="Rapports PDF et CSV" subtitle="Avec en-tête, période, date de génération et nom de l'auteur ; le CSV s'ouvre dans Excel" />
    <Alert tone="info">Vous voyez les rapports de votre service. Les PDF générés sont aussi archivés dans « Documents ».</Alert>
    <div className="mt-4 grid gap-4 lg:grid-cols-2">{list.map((r) => (
      <Card key={r.key}>
        <h2 className="mb-3 font-semibold">{r.label}</h2>
        <form action="/rapports/fichier" method="get" className="grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="type" value={r.key} />
          <label className="block text-sm"><span className="mb-1 block text-muted">Du</span><input type="date" name="du" defaultValue={f.du} className="field" /></label>
          <label className="block text-sm"><span className="mb-1 block text-muted">Au</span><input type="date" name="au" defaultValue={f.au} className="field" /></label>
          {r.needs.includes("register") && <label className="block text-sm sm:col-span-2"><span className="mb-1 block text-muted">Caisse</span><select name="caisse" className="field" defaultValue={registers.includes("MAIN") ? "MAIN" : registers[0]}>{registers.map((x) => <option key={x} value={x}>{REGISTER_LABEL[x]}</option>)}</select></label>}
          {r.needs.includes("company") && <label className="block text-sm sm:col-span-2"><span className="mb-1 block text-muted">Entreprise *</span><select name="entreprise" required className="field" defaultValue=""><option value="">Choisir…</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
          {r.needs.includes("patient") && <label className="block text-sm sm:col-span-2"><span className="mb-1 block text-muted">N° de dossier du patient *</span><input name="patient" required className="field" placeholder="ex. CMD-2026-00012" /></label>}
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <button name="format" value="pdf" className={buttonClass()}><FileDown className="size-4" />PDF</button>
            <button name="format" value="csv" className={buttonClass("secondary")}><FileSpreadsheet className="size-4" />CSV (Excel)</button>
          </div>
        </form>
      </Card>))}</div>
  </>);
}
