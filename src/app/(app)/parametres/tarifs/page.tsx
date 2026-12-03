// Tarifs des services de l'hôpital : Libellé, Catégorie, Spécialité, Prix (montant + devise).
// Rangés dans Paramètres ; appliqués automatiquement aux consultations, examens, séjours et prestations.
import Link from "next/link";
import { Search } from "lucide-react";
import { requirePage } from "@/server/auth/current";
import { can } from "@/server/auth/actor";
import { listTariffs, tariffCounts, TARIFF_CATEGORY } from "@/server/services/billing";
import { listSpecialties } from "@/server/services/specialties";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button-class";
import { TariffDialog, TariffRowActions, type TariffRow } from "@/components/billing/tariff-forms";

export const metadata = { title: "Tarifs" };
const price = (v: string, c: string) => c === "CDF"
  ? `${Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} FC`
  : `${Number(v).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;

export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string; categorie?: string; retires?: string }> }) {
  const actor = await requirePage("billing", "view");
  const sp = await searchParams;
  const retired = sp.retires === "1";
  const [list, counts, specs] = await Promise.all([listTariffs({ q: sp.q, category: sp.categorie, retired }), tariffCounts(), listSpecialties(true)]);
  const specialties = specs.map((s) => ({ id: s.id, name: s.name }));
  const canEdit = can(actor, "billing", "update");
  const rows: TariffRow[] = list.map((t) => ({ id: t.id, name: t.name, category: t.category, price: t.price.toString(), currency: t.currency, specialtyId: t.specialtyId, active: t.active, used: t._count.charges + t._count.labTests }));
  const groups = Object.keys(TARIFF_CATEGORY).map((k) => ({ key: k, label: TARIFF_CATEGORY[k], items: list.filter((t) => t.category === k) })).filter((g) => g.items.length);
  const href = (extra: Record<string, string | undefined>) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries({ q: sp.q, categorie: sp.categorie, retires: sp.retires, ...extra })) if (v) p.set(k, v); const s = p.toString(); return `/parametres/tarifs${s ? `?${s}` : ""}`; };

  return (<div className="space-y-5">
    <PageHeader title="Tarifs" subtitle="Prix des services de l'hôpital, appliqués automatiquement à la facturation. Les médicaments se tarifent dans la Pharmacie."
      actions={can(actor, "billing", "create") && <TariffDialog categories={TARIFF_CATEGORY} specialties={specialties} />} />

    <form role="search" className="glass grid gap-3 rounded-2xl p-4 sm:grid-cols-[1fr_auto_auto] sm:items-end">
      {retired && <input type="hidden" name="retires" value="1" />}
      <label className="block"><span className="mb-1 block text-sm">Rechercher</span><input name="q" defaultValue={sp.q} className="field" placeholder="Libellé ou spécialité" /></label>
      <label className="block"><span className="mb-1 block text-sm">Catégorie</span>
        <select name="categorie" defaultValue={sp.categorie ?? ""} className="field"><option value="">Toutes</option>{Object.entries(TARIFF_CATEGORY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <button className={buttonClass("secondary")}><Search className="size-4" aria-hidden />Afficher</button>
    </form>

    <nav aria-label="État des tarifs" className="flex gap-2">
      <Link href={href({ retires: undefined })} aria-current={!retired ? "page" : undefined} className={`rounded-full px-3 py-1.5 text-sm ${!retired ? "bg-white/15 font-medium" : "hover:bg-white/8"}`}>En vigueur <span className="tabular-nums text-muted">{counts.active}</span></Link>
      <Link href={href({ retires: "1" })} aria-current={retired ? "page" : undefined} className={`rounded-full px-3 py-1.5 text-sm ${retired ? "bg-white/15 font-medium" : "hover:bg-white/8"}`}>Retirés <span className="tabular-nums text-muted">{counts.retired}</span></Link>
    </nav>

    {groups.length === 0 ? <EmptyState title={sp.q || sp.categorie ? "Aucun tarif ne correspond." : retired ? "Aucun tarif retiré." : "Aucun tarif enregistré."}>{!retired && !sp.q && "Ajoutez les prix des consultations, examens, séjours et prestations avec « Nouveau tarif »."}</EmptyState> : (
      groups.map((g) => (
        <Card key={g.key} className="!p-0">
          <h2 className="flex items-center gap-2 border-b border-white/10 px-4 py-3 text-lg font-semibold">{g.label}<Badge>{g.items.length}</Badge></h2>
          {/* Téléphone : une carte par tarif */}
          <ul className="divide-y divide-white/10 sm:hidden">{g.items.map((t) => (
            <li key={t.id} className="space-y-2 px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0"><p className="font-medium">{t.name}</p><p className="text-sm text-muted">{TARIFF_CATEGORY[t.category]} · {t.specialty?.name ?? "Toutes spécialités"}</p></div>
                <p className="shrink-0 font-semibold tabular-nums">{price(t.price.toString(), t.currency)}</p>
              </div>
              {canEdit && <TariffRowActions t={rows.find((r) => r.id === t.id)!} categories={TARIFF_CATEGORY} specialties={specialties} />}
            </li>
          ))}</ul>
          <div className="relative hidden overflow-x-auto sm:block" tabIndex={0} role="region" aria-label={`Tarifs — ${g.label}`}>
            <table className="w-full min-w-[640px] text-sm">
              <thead><tr className="text-left text-muted">
                <th scope="col" className="px-4 py-2 font-medium">Libellé</th>
                <th scope="col" className="px-4 py-2 font-medium">Catégorie</th>
                <th scope="col" className="px-4 py-2 font-medium">Spécialité</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Prix</th>
                {canEdit && <th scope="col" className="px-4 py-2 text-right font-medium"><span className="sr-only">Actions</span></th>}
              </tr></thead>
              <tbody className="divide-y divide-white/10">{g.items.map((t) => {
                const row = rows.find((r) => r.id === t.id)!;
                return (<tr key={t.id} className="hover:bg-white/5">
                  <td className="px-4 py-3 font-medium">{t.name}</td>
                  <td className="px-4 py-3 text-ink/85">{TARIFF_CATEGORY[t.category]}</td>
                  <td className="px-4 py-3 text-ink/85">{t.specialty?.name ?? <span className="text-muted">Toutes</span>}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">{price(t.price.toString(), t.currency)}</td>
                  {canEdit && <td className="px-4 py-2"><TariffRowActions t={row} categories={TARIFF_CATEGORY} specialties={specialties} /></td>}
                </tr>);
              })}</tbody>
            </table>
          </div>
        </Card>
      ))
    )}
    <p className="text-xs text-muted">Un tarif déjà facturé ne peut pas être supprimé : retirez-le, il ne sera plus proposé et les factures existantes restent intactes.</p>
  </div>);
}
