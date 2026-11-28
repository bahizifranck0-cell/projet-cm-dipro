import Link from "next/link";
import { Plus } from "lucide-react";
import { requireActor } from "@/server/auth/current";
import { can } from "@/server/auth/actor";
import { expiringLots, expiryAlerts, listProducts, pharmacyStats, prescriptionQueue, PRESCRIPTION_STATUS, stockValue } from "@/server/services/pharmacy";
import { fmtMoney } from "@/server/services/billing";
import { fmtDateTime } from "@/lib/labels";
import { displayName } from "@/server/services/patients";
import { db } from "@/server/db";
import { redirect } from "next/navigation";
import { Alert, Badge, EmptyState, PageHeader, StatCard } from "@/components/ui/card";
import { Tabs } from "@/components/ui/tabs";
import { DataTable } from "@/components/ui/data-table";
import { buttonClass } from "@/components/ui/button-class";
import { CancelPrescription, ConsumeForm, DispenseForm, Shop } from "@/components/pharmacy/pharmacy-forms";

export const metadata = { title: "Pharmacie" };
export default async function Page() {
  const actor = await requireActor();
  const canView = can(actor, "pharmacy", "view"), canConsume = can(actor, "pharmacy", "create") || can(actor, "hospitalization", "update");
  if (!canView && !canConsume) redirect("/acces-refuse");
  const products = await listProducts(actor);
  const stats = canView ? await pharmacyStats() : null;
  if (canView) await expiryAlerts(); // §7 : alerte de péremption sous 30 jours (une fois par lot)
  const [queue, expiring, value] = canView ? await Promise.all([prescriptionQueue(actor), expiringLots(30), stockValue(actor)]) : [[], [], {}];
  const canDispense = can(actor, "pharmacy", "create"), canCash = can(actor, "cash", "create");
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const present = canConsume ? await db.patient.findMany({ where: { visits: { some: { status: { in: ["WAITING", "ORIENTED", "IN_CONSULTATION", "ADMITTED"] } } } }, orderBy: { lastName: "asc" }, take: 300 }) : [];
  const P = products.map((p) => ({ id: p.id, name: p.name, price: p.price.toString(), currency: p.currency, quantityOnHand: p.quantityOnHand, minStockLevel: p.minStockLevel, unit: p.unit, hasPhoto: !!p.photoPath }));
  const stock = (
    <DataTable rows={products} rowKey={(p) => p.id} caption="Stock" empty="Aucun produit."
      columns={[
        { header: "Produit", mobile: "primary", cell: (p) => canView ? <Link href={`/pharmacie/produits/${p.id}`} className="font-semibold hover:underline after:absolute after:inset-0">{p.name}</Link> : <span className="font-semibold">{p.name}</span> },
        { header: "Stock", cell: (p) => <span className="inline-flex items-center gap-2">{p.quantityOnHand} {p.unit}{p.quantityOnHand <= p.minStockLevel && <Badge tone={p.quantityOnHand === 0 ? "red" : "amber"}>{p.quantityOnHand === 0 ? "Rupture" : "Stock bas"}</Badge>}</span> },
        { header: "Seuil", cell: (p) => p.minStockLevel },
        { header: "Prix", cell: (p) => `${p.price.toString()} ${p.currency}` },
      ]} />
  );
  return (<>
    <PageHeader title="Pharmacie" subtitle="Boutique, stock et consommations des patients"
      actions={can(actor, "pharmacy", "create") && <Link href="/pharmacie/produits/nouveau" className={buttonClass()}><Plus className="size-4" />Nouveau produit</Link>} />
    {stats && <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
      <StatCard label="Ordonnances à délivrer" value={queue.length} tone={queue.length ? "amber" : "green"} />
      <StatCard label="En alerte de stock" value={stats.low} tone={stats.low ? "red" : "green"} />
      <StatCard label="Péremption ≤ 30 jours" value={expiring.length} tone={expiring.length ? "red" : "green"} />
      <StatCard label="Sorties (24 h)" value={(stats.last24h.SALE ?? 0) + (stats.last24h.PATIENT_CONSUMPTION ?? 0)} />
      <StatCard label="Valeur du stock (achat)" value={Object.entries(value).map(([c, v]) => fmtMoney(v.purchase, c as "USD")).join(" · ") || "—"} tone="blue" />
    </div>}
    {expiring.length > 0 && <Alert tone="warning"><p className="font-semibold">Lots à surveiller (péremption sous 30 jours)</p>
      <ul className="mt-1 text-sm">{expiring.map((l) => <li key={l.id}><Link href={`/pharmacie/produits/${l.productId}`} className="underline">{l.product.name}</Link> — lot {l.lotNumber}, {l.quantityOnHand} unité(s), {l.expiryDate! < today ? "périmé depuis" : "périme le"} {l.expiryDate!.toISOString().slice(0, 10).split("-").reverse().join("/")}</li>)}</ul></Alert>}
    {products.length === 0 ? <EmptyState title="Aucun produit enregistré." /> : (
      <Tabs tabs={[
        ...(canView ? [{ label: "Ordonnances", count: queue.length || undefined, content: queue.length === 0 ? <EmptyState title="Aucune ordonnance à délivrer." /> : (
          <ul className="space-y-4">{queue.map((rx) => (
            <li key={rx.id} className="glass rounded-2xl p-4">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <Link href={`/patients/${rx.patientId}`} className="font-semibold hover:underline">{displayName(rx.patient)}</Link>
                <span className="text-sm text-muted">{rx.patient.patientNumber} · {rx.prescriberName} · {fmtDateTime(rx.createdAt)}</span>
                <Badge tone={rx.status === "PARTIAL" ? "blue" : "amber"}>{PRESCRIPTION_STATUS[rx.status]}</Badge>
                {rx.patient.allergies.length > 0 && <Badge tone="red">Allergie : {rx.patient.allergies.map((a) => a.substance).join(", ")}</Badge>}
              </div>
              {canDispense ? <DispenseForm id={rx.id} canCash={canCash} allergies={rx.patient.allergies.map((a) => a.substance)}
                products={products.map((p) => ({ id: p.id, name: p.name, stock: p.quantityOnHand }))}
                items={rx.items.map((i) => ({ id: i.id, medication: i.medication, detail: [i.dosage, i.frequency, i.duration, i.instructions].filter(Boolean).join(" · "), quantity: i.quantity, dispensedQty: i.dispensedQty, productId: i.productId }))} />
                : <ul className="text-sm">{rx.items.map((i) => <li key={i.id}>{i.medication} {[i.dosage, i.frequency, i.duration].filter(Boolean).join(" · ")}</li>)}</ul>}
              {can(actor, "pharmacy", "update") && <div className="mt-2 flex justify-end"><CancelPrescription id={rx.id} /></div>}
            </li>))}</ul>) }] : []),
        ...(canView ? [{ label: "Boutique", content: <Shop products={P.filter((p) => products.find((x) => x.id === p.id)!.shopVisible)} canSell={can(actor, "pharmacy", "create")} /> }] : []),
        ...(canConsume ? [{ label: "Consommation patient", content: <div className="glass rounded-2xl p-4"><p className="mb-3 text-sm text-muted">Produit utilisé pour un patient pendant ses soins : sortie de stock et montant ajouté à son compte (facturé avec ses autres prestations).</p>
          <ConsumeForm patients={present.map((p) => ({ id: p.id, name: `${displayName(p)} — ${p.patientNumber}` }))} products={P.filter((p) => p.quantityOnHand > 0).map((p) => ({ id: p.id, name: `${p.name} (${p.quantityOnHand} en stock)` }))} /></div> }] : []),
        { label: "Stock", count: stats?.low || undefined, content: stock },
      ]} />
    )}
  </>);
}
