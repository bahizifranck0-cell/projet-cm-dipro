import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { redirect } from "next/navigation";
import { requireActor } from "@/server/auth/current";
import { can } from "@/server/auth/actor";
import { BLOOD_COMPONENT, bloodHistory, bloodStock } from "@/server/services/blood-bank";
import { BLOOD_GROUP, displayName } from "@/server/services/patients";
import { db } from "@/server/db";
import { Alert, Badge, Card, EmptyState, PageHeader, StatCard } from "@/components/ui/card";
import { ReceiveUnitButton, UnitActions } from "@/components/medical/blood-forms";
import { fmtDateTime } from "@/lib/labels";

// §7 : banque de sang — poches par groupe avec péremption, entrées et sorties tracées vers un patient.
export const metadata = { title: "Banque de sang" };
const d = (x: Date) => x.toISOString().slice(0, 10).split("-").reverse().join("/");

export default async function Page() {
  const actor = await requireActor();
  if (!can(actor, "laboratory", "view") && !can(actor, "hospitalization", "view")) redirect("/acces-refuse");
  const [{ units, byGroup, watch }, history] = await Promise.all([bloodStock(actor), bloodHistory(actor, 50)]);
  const canOut = can(actor, "laboratory", "update") || can(actor, "hospitalization", "update");
  const present = canOut ? await db.patient.findMany({ where: { archivedAt: null, OR: [{ admissions: { some: { status: "ACTIVE" } } }, { visits: { some: { status: { in: ["WAITING", "ORIENTED", "IN_CONSULTATION", "ADMITTED"] } } } }] }, orderBy: { lastName: "asc" }, take: 300 }) : [];
  const patients = present.map((p) => ({ value: p.id, label: `${displayName(p)} — ${p.patientNumber} — ${p.bloodGroup ? BLOOD_GROUP[p.bloodGroup] : "groupe inconnu"}` }));
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  return (<div className="space-y-5">
    <Link href="/laboratoire" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft className="size-4" />Laboratoire</Link>
    <PageHeader title="Banque de sang" subtitle="Poches disponibles par groupe ; chaque sortie est tracée vers un patient"
      actions={can(actor, "laboratory", "create") && <ReceiveUnitButton groups={Object.entries(BLOOD_GROUP).map(([value, label]) => ({ value, label }))} components={Object.entries(BLOOD_COMPONENT).map(([value, label]) => ({ value, label }))} />} />
    <section aria-label="Stock par groupe" className="grid grid-cols-4 gap-3 lg:grid-cols-8">
      {byGroup.map((g) => <StatCard key={g.group} label={g.label} value={g.count} tone={g.count === 0 ? "red" : g.count < 2 ? "amber" : "green"} />)}
    </section>
    {watch.length > 0 && <Alert tone="warning"><p className="font-semibold">Poches à surveiller</p>
      <ul className="mt-1 text-sm">{watch.map((u) => <li key={u.id}>{u.number} — {BLOOD_GROUP[u.bloodGroup]}, {BLOOD_COMPONENT[u.component].toLowerCase()} — {u.expiryDate < today ? `périmée depuis le ${d(u.expiryDate)} (à écarter)` : `périme le ${d(u.expiryDate)}`}</li>)}</ul></Alert>}
    <Card>
      <h2 className="mb-3 text-lg font-semibold">Poches disponibles</h2>
      {units.length === 0 ? <EmptyState title="Aucune poche en stock." /> : (
        <ul className="divide-y divide-white/10">{units.map((u) => (
          <li key={u.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
            <span className="min-w-0 flex-1"><span className="font-semibold">{u.number}</span> <Badge tone="red">{BLOOD_GROUP[u.bloodGroup]}</Badge> {BLOOD_COMPONENT[u.component]}{u.volumeMl ? ` · ${u.volumeMl} ml` : ""}
              <span className="block text-muted">Péremption {d(u.expiryDate)}{u.source ? ` · ${u.source}` : ""} · reçue {fmtDateTime(u.receivedAt)}</span></span>
            {u.expiryDate < today && <Badge tone="red">Périmée</Badge>}
            {canOut && <UnitActions id={u.id} number={u.number} patients={patients} canDiscard={can(actor, "laboratory", "update")} />}
          </li>))}</ul>)}
    </Card>
    <Card>
      <h2 className="mb-3 text-lg font-semibold">Sorties</h2>
      {history.length === 0 ? <p className="text-sm text-muted">Aucune sortie.</p> : (
        <ul className="divide-y divide-white/10 text-sm">{history.map((u) => (
          <li key={u.id} className="py-2"><span className="font-semibold">{u.number}</span> {BLOOD_GROUP[u.bloodGroup]} — {u.status === "TRANSFUSED" ? <>transfusée à {u.patient ? <Link href={`/patients/${u.patient.id}`} className="underline">{displayName(u.patient)}</Link> : "—"} le {fmtDateTime(u.transfusedAt)}</> : <>écartée le {fmtDateTime(u.discardedAt)}</>}{u.outReason ? ` — ${u.outReason}` : ""}</li>))}</ul>)}
    </Card>
  </div>);
}
