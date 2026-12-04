// Stock : produits (quantité, seuil, prix), alertes, péremptions, valeur, et journal de chaque mouvement
// (entrée, vente, consommation, correction, annulation) relié à sa vente, au patient et à l'utilisateur.
import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePage } from "@/server/auth/current";
import { can } from "@/server/auth/actor";
import { expiringLots, expiryAlerts, listProducts, pharmacyStats, stockJournal, stockValue } from "@/server/services/pharmacy";
import { fmtMoney } from "@/server/services/billing";
import { displayName } from "@/server/services/patients";
import { fmtDateTime } from "@/lib/labels";
import { Alert, Badge, Card, EmptyState, PageHeader, StatCard } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { buttonClass } from "@/components/ui/button-class";
import { PharmacyNav } from "@/components/pharmacy/pharmacy-nav";

export const metadata = { title: "Stock de la pharmacie" };
const TYPE = { ENTRY: "Entrée", SALE: "Vente", PATIENT_CONSUMPTION: "Consommation patient", ADJUSTMENT: "Correction", REVERSAL: "Annulation" } as const;

export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string; alerte?: string; mouvement?: string }> }) {
  const actor = await requirePage("pharmacy", "view");
  const sp = await searchParams;
  await expiryAlerts(); // §7 : alerte de péremption sous 30 jours (une fois par lot)
  const [products, stats, expiring, value, journal] = await Promise.all([
    listProducts(actor, { q: sp.q, low: sp.alerte === "1" }), pharmacyStats(), expiringLots(30), stockValue(actor), stockJournal(actor, { type: sp.mouvement, take: 40 }),
  ]);
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  return (<>
    <PageHeader title="Pharmacie" subtitle="Stock, lots, péremptions et mouvements"
      actions={can(actor, "pharmacy", "create") && <Link href="/pharmacie/produits/nouveau" className={buttonClass()}><Plus className="size-4" />Nouveau produit</Link>} />
    <PharmacyNav actor={actor} current="stock" counts={{ stock: stats.low }} />
    <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard label="Produits actifs" value={stats.products} />
      <StatCard label="En alerte de stock" value={stats.low} tone={stats.low ? "red" : "green"} />
      <StatCard label="Péremption ≤ 30 jours" value={expiring.length} tone={expiring.length ? "red" : "green"} />
      <StatCard label="Valeur du stock (achat)" value={Object.entries(value).map(([c, v]) => fmtMoney(v.purchase, c)).join(" · ") || "—"} tone="blue" />
    </div>
    {expiring.length > 0 && <div className="mb-5"><Alert tone="warning" title="Lots à surveiller (péremption sous 30 jours)">
      <ul className="mt-1">{expiring.map((l) => <li key={l.id}><Link href={`/pharmacie/produits/${l.productId}`} className="underline">{l.product.name}</Link> — lot {l.lotNumber}, {l.quantityOnHand} unité(s), {l.expiryDate! < today ? "périmé depuis" : "périme le"} {l.expiryDate!.toISOString().slice(0, 10).split("-").reverse().join("/")}</li>)}</ul></Alert></div>}

    <form role="search" aria-label="Rechercher un produit en stock" className="mb-4 flex flex-wrap items-end gap-2">
      <label className="min-w-0 flex-1 text-sm">Produit<input name="q" type="search" defaultValue={sp.q} className="field mt-1 w-full" placeholder="Nom ou code" /></label>
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="alerte" value="1" defaultChecked={sp.alerte === "1"} className="size-4" />Seulement en alerte</label>
      <button className={buttonClass("secondary")}>Filtrer</button>
    </form>
    {products.length === 0 ? <EmptyState title="Aucun produit." /> : (
      <DataTable rows={products} rowKey={(p) => p.id} caption="Stock"
        columns={[
          { header: "Produit", mobile: "primary", cell: (p) => <Link href={`/pharmacie/produits/${p.id}`} className="font-semibold hover:underline after:absolute after:inset-0">{p.name}</Link> },
          { header: "Stock", cell: (p) => <span className="inline-flex items-center gap-2">{p.quantityOnHand} {p.unit}{p.quantityOnHand <= p.minStockLevel && <Badge tone={p.quantityOnHand === 0 ? "red" : "amber"}>{p.quantityOnHand === 0 ? "Rupture" : "Stock bas"}</Badge>}</span> },
          { header: "Seuil", cell: (p) => p.minStockLevel },
          { header: "Prix", cell: (p) => fmtMoney(p.price, p.currency) },
          { header: "Boutique", cell: (p) => (p.shopVisible ? "Oui" : "Soins seulement") },
        ]} />
    )}

    <Card className="mt-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Mouvements de stock</h2>
        <nav aria-label="Type de mouvement" className="flex flex-wrap gap-1 text-sm">
          {[["", "Tous"], ...Object.entries(TYPE)].map(([k, v]) => <Link key={k} href={`/pharmacie/stock?${new URLSearchParams({ ...(sp.q ? { q: sp.q } : {}), ...(k ? { mouvement: k } : {}) })}`} aria-current={(sp.mouvement ?? "") === k ? "page" : undefined}
            className={`rounded-lg px-2.5 py-1 ${(sp.mouvement ?? "") === k ? "bg-white/15" : "hover:bg-white/8"}`}>{v}</Link>)}
        </nav>
      </div>
      {journal.length === 0 ? <p className="text-sm text-muted">Aucun mouvement.</p> : (
        <ul className="divide-y divide-white/10 text-sm">{journal.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <span className="text-muted">{fmtDateTime(m.at)}</span>
            <Badge tone={m.quantity > 0 ? "green" : m.type === "ADJUSTMENT" ? "amber" : "blue"}>{TYPE[m.type]}</Badge>
            <Link href={`/pharmacie/produits/${m.product.id}`} className="font-medium hover:underline">{m.product.name}</Link>
            <span className="tabular-nums">{m.quantity > 0 ? `+${m.quantity}` : m.quantity} → {m.balanceAfter}</span>
            {m.patient && <span>{displayName(m.patient)}</span>}
            {m.sale && <Link href={`/pharmacie/ventes/${m.sale.id}`} className="underline">{m.sale.number}</Link>}
            <span className="ml-auto text-muted">{m.userName}</span>
          </li>))}</ul>
      )}
    </Card>
  </>);
}
