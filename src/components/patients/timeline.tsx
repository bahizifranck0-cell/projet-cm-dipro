// Cahier du patient (cahier des charges §9) : fil chronologique, du plus récent au plus ancien,
// filtrable par période et par type, regroupable par visite. Entrées déjà filtrées par rôle côté serveur.
import type { TimelineType } from "@prisma/client";
import { Badge, EmptyState } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button-class";
import { fmtDateTime } from "@/lib/labels";
import { TIMELINE_LABEL, type getTimeline } from "@/server/services/timeline";

type Entry = Awaited<ReturnType<typeof getTimeline>>[number];
const TONE: Partial<Record<TimelineType, "blue" | "green" | "amber" | "red" | "gray">> = {
  CONSULTATION: "blue", VITAL_SIGNS: "blue", PRESCRIPTION: "blue", DISPENSATION: "blue", LAB: "blue", TRANSFUSION: "red",
  PAYMENT: "green", INVOICE: "amber", EXIT_AUTHORIZATION: "amber", COVERAGE: "green", CORRECTION: "red", ADMISSION: "amber", DISCHARGE: "gray",
};

function Item({ e }: { e: Entry }) {
  return (
    <li className="relative">
      <span className="absolute top-2 -left-[26px] size-3 rounded-full border-2 border-brand-900 bg-brand-400" aria-hidden />
      <div className="rounded-xl border border-white/15 bg-white/5 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex flex-wrap items-center gap-2"><Badge tone={TONE[e.type] ?? "gray"}>{e.label}</Badge><time className="text-sm font-medium" dateTime={e.at.toISOString()}>{fmtDateTime(e.at)}</time></span>
          {e.department && <span className="text-xs text-muted">{e.department}</span>}
        </div>
        <p className="mt-1.5 text-sm text-ink/95">{e.summary}</p>
        <p className="mt-1 text-xs text-muted">{e.authorName}{e.authorRole ? ` · ${e.authorRole}` : ""}{e.correctsId ? " · corrige une entrée précédente" : ""}</p>
      </div>
    </li>
  );
}

export function PatientTimeline({ entries, types, filters, patientId }: { entries: Entry[]; types: TimelineType[]; filters: { du?: string; au?: string; type?: string; groupe?: string }; patientId?: string }) {
  const grouped = filters.groupe === "visite";
  const groups: { key: string; title: string; items: Entry[] }[] = [];
  if (grouped) {
    const byKey = new Map<string, Entry[]>();
    for (const e of entries) { const k = e.visitId ?? e.admissionId ?? "hors"; if (!byKey.has(k)) byKey.set(k, []); byKey.get(k)!.push(e); }
    for (const [k, items] of byKey) {
      const first = items[items.length - 1];
      groups.push({ key: k, title: k === "hors" ? "Hors passage" : `Passage du ${fmtDateTime(first.at)}`, items });
    }
  }
  return (
    <div className="space-y-4">
      <form className="flex flex-wrap items-end gap-2" role="search" aria-label="Filtrer le cahier">
        <label className="text-sm"><span className="mb-1 block text-muted">Du</span><input type="date" name="du" defaultValue={filters.du} className="field !w-auto" /></label>
        <label className="text-sm"><span className="mb-1 block text-muted">Au</span><input type="date" name="au" defaultValue={filters.au} className="field !w-auto" /></label>
        <label className="text-sm"><span className="mb-1 block text-muted">Type</span>
          <select name="type" defaultValue={filters.type ?? ""} className="field !w-auto"><option value="">Tous</option>{types.map((t) => <option key={t} value={t}>{TIMELINE_LABEL[t]}</option>)}</select></label>
        <label className="inline-flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="groupe" value="visite" defaultChecked={grouped} className="size-4" />Regrouper par visite</label>
        <button className={buttonClass("secondary")}>Afficher</button>
        {patientId && <a href={`/rapports/fichier?type=cahier-patient&format=pdf&patient=${patientId}&du=${filters.du || "2000-01-01"}${filters.au ? `&au=${filters.au}` : ""}`} className={buttonClass("ghost")}>Cahier en PDF</a>}
      </form>
      {entries.length === 0 ? <EmptyState title="Aucune entrée dans le cahier pour ces critères." /> : grouped ? (
        <div className="space-y-5">{groups.map((g) => (
          <section key={g.key} aria-label={g.title}>
            <h3 className="mb-2 text-sm font-semibold text-muted">{g.title}</h3>
            <ol className="relative space-y-3 border-l border-white/20 pl-5">{g.items.map((e) => <Item key={e.id} e={e} />)}</ol>
          </section>))}</div>
      ) : (
        <ol className="relative space-y-3 border-l border-white/20 pl-5" aria-label="Cahier du patient">{entries.map((e) => <Item key={e.id} e={e} />)}</ol>
      )}
    </div>
  );
}
