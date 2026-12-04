// Ordonnances : transmises par les médecins dès la signature, recherchables (patient, numéro, médecin, date, statut),
// délivrées en tout ou en partie — quantités inscrites dans l'historique du patient et retirées du stock.
import Link from "next/link";
import { requirePage } from "@/server/auth/current";
import { can } from "@/server/auth/actor";
import { canAskCredit, canCashAtPharmacy, listProducts, PRESCRIPTION_STATUS, RX_FILTERS, searchPrescriptions } from "@/server/services/pharmacy";
import { displayName } from "@/server/services/patients";
import { db } from "@/server/db";
import { fmtDateTime } from "@/lib/labels";
import { Badge, EmptyState, PageHeader } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button-class";
import { PharmacyNav } from "@/components/pharmacy/pharmacy-nav";
import { CancelPrescription, DispenseForm } from "@/components/pharmacy/pharmacy-forms";

export const metadata = { title: "Ordonnances" };
const TONE = { PENDING: "amber", PARTIAL: "blue", DISPENSED: "green", CANCELLED: "gray" } as const;

export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string; statut?: string; du?: string; au?: string }> }) {
  const actor = await requirePage("pharmacy", "view");
  const sp = await searchParams;
  const statut = sp.statut && sp.statut in RX_FILTERS ? sp.statut : "open";
  const [rows, open, products, methods] = await Promise.all([
    searchPrescriptions(actor, { q: sp.q, status: statut, from: sp.du, to: sp.au }),
    db.prescription.count({ where: { status: { in: ["PENDING", "PARTIAL"] }, OR: [{ consultationId: null }, { consultation: { status: "SIGNED" } }] } }),
    listProducts(actor),
    db.paymentMethod.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { code: true, name: true } }),
  ]);
  const canDispense = can(actor, "pharmacy", "create");
  const filtered = !!(sp.q || sp.du || sp.au || statut !== "open");
  return (<>
    <PageHeader title="Pharmacie" subtitle="Ordonnances transmises par les médecins" />
    <PharmacyNav actor={actor} current="ordonnances" counts={{ ordonnances: open }} />
    <form role="search" aria-label="Rechercher une ordonnance" className="glass mb-5 grid gap-3 rounded-2xl p-4 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto] lg:items-end">
      <label className="text-sm">Patient, n° de dossier ou médecin<input name="q" type="search" defaultValue={sp.q} className="field mt-1 w-full" placeholder="Ex. : KASONGO, P-2026-0012, Dr MUKENDI" /></label>
      <label className="text-sm">Statut<select name="statut" defaultValue={statut} className="field mt-1 w-full">{Object.entries(RX_FILTERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <label className="text-sm">Du<input name="du" type="date" defaultValue={sp.du} className="field mt-1 w-full" /></label>
      <label className="text-sm">Au<input name="au" type="date" defaultValue={sp.au} className="field mt-1 w-full" /></label>
      <div className="flex gap-2"><button className={buttonClass()}>Rechercher</button>{filtered && <Link href="/pharmacie/ordonnances" className={buttonClass("ghost")}>Effacer</Link>}</div>
    </form>
    <p className="mb-3 text-sm text-muted" aria-live="polite">{rows.length} ordonnance{rows.length > 1 ? "s" : ""}{filtered ? " trouvée" + (rows.length > 1 ? "s" : "") : " à délivrer"}</p>
    {rows.length === 0 ? <EmptyState title={filtered ? "Aucune ordonnance ne correspond à la recherche." : "Aucune ordonnance à délivrer."}>Les ordonnances apparaissent ici dès que le médecin signe la consultation.</EmptyState> : (
      <ul className="space-y-4">{rows.map((rx) => {
        const open = rx.status === "PENDING" || rx.status === "PARTIAL";
        return (<li key={rx.id} className="glass rounded-2xl p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {can(actor, "patients", "view") ? <Link href={`/patients/${rx.patientId}`} className="font-semibold hover:underline">{displayName(rx.patient)}</Link> : <span className="font-semibold">{displayName(rx.patient)}</span>}
            <span className="text-sm text-muted">{rx.patient.patientNumber} · {rx.prescriberName} · {fmtDateTime(rx.createdAt)}</span>
            <Badge tone={TONE[rx.status]}>{PRESCRIPTION_STATUS[rx.status]}</Badge>
            {rx.patient.allergies.length > 0 && <Badge tone="red">Allergie : {rx.patient.allergies.map((a) => a.substance).join(", ")}</Badge>}
          </div>
          {rx.notes && <p className="mb-2 text-sm"><span className="text-muted">Note du médecin :</span> {rx.notes}</p>}
          {open && canDispense ? <DispenseForm id={rx.id} canCash={canCashAtPharmacy(actor)} canCredit={canAskCredit(actor)} methods={methods} allergies={rx.patient.allergies.map((a) => a.substance)}
            products={products.map((p) => ({ id: p.id, name: p.name, stock: p.quantityOnHand }))}
            items={rx.items.map((i) => ({ id: i.id, medication: i.medication, detail: [i.dosage, i.frequency, i.duration, i.instructions].filter(Boolean).join(" · "), quantity: i.quantity, dispensedQty: i.dispensedQty, productId: i.productId }))} />
            : <ul className="space-y-1 text-sm">{rx.items.map((i) => <li key={i.id}><strong>{i.medication}</strong> {[i.dosage, i.frequency, i.duration, i.instructions].filter(Boolean).join(" · ")}{i.quantity ? ` — ${i.dispensedQty}/${i.quantity} délivré(s)` : i.dispensedQty ? ` — ${i.dispensedQty} délivré(s)` : ""}</li>)}</ul>}
          {rx.sales.length > 0 && <p className="mt-2 text-sm text-muted">Délivrances : {rx.sales.map((s, n) => <span key={s.id}>{n > 0 && ", "}<Link href={`/pharmacie/ventes/${s.id}`} className="underline">{s.number}</Link></span>)}</p>}
          {rx.status === "CANCELLED" && rx.cancelReason && <p className="mt-2 text-sm text-muted">Annulée : {rx.cancelReason}</p>}
          {open && can(actor, "pharmacy", "update") && <div className="mt-2 flex justify-end"><CancelPrescription id={rx.id} /></div>}
        </li>);
      })}</ul>
    )}
  </>);
}
