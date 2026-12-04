// Boutique & Consommation : un seul espace de vente pour la pharmacie, les urgences et l'hospitalisation.
// Ouvert depuis un séjour, il reçoit le patient (et le séjour) : rien n'est à ressaisir.
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireActor } from "@/server/auth/current";
import { canAskCredit, canCashAtPharmacy, canSell, CHANNEL, listProducts, listSales, PAY_MODE, salePatients } from "@/server/services/pharmacy";
import { displayName } from "@/server/services/patients";
import { fmtMoney } from "@/server/services/billing";
import { db } from "@/server/db";
import { fmtDateTime } from "@/lib/labels";
import { Alert, Badge, Card, PageHeader } from "@/components/ui/card";
import { PharmacyNav } from "@/components/pharmacy/pharmacy-nav";
import { Boutique, type BoutiquePatient } from "@/components/pharmacy/boutique";

export const metadata = { title: "Boutique & Consommation" };
const ORIGINS = { pharmacie: "PHARMACIE", urgences: "URGENCES", hospitalisation: "HOSPITALISATION" } as const;

export default async function Page({ searchParams }: { searchParams: Promise<{ patient?: string; admission?: string; origine?: string }> }) {
  const actor = await requireActor();
  if (!canSell(actor)) redirect("/acces-refuse");
  const sp = await searchParams;
  const channel = ORIGINS[(sp.origine ?? "pharmacie").toLowerCase() as keyof typeof ORIGINS] ?? "PHARMACIE";
  const [products, present, sessions, methods, recent] = await Promise.all([
    listProducts(actor),
    salePatients(actor),
    db.cashSession.findMany({ where: { register: "PHARMACY", closedAt: null }, select: { currency: true } }),
    db.paymentMethod.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { code: true, name: true } }),
    listSales(actor, { take: 8 }),
  ]);
  let initial: BoutiquePatient | null = null;
  let admissionId: string | null = null;
  if (sp.patient) {
    const p = await db.patient.findUnique({ where: { id: sp.patient }, include: { allergies: { where: { removedAt: null }, select: { substance: true } }, admissions: { where: { status: "ACTIVE" }, select: { id: true, type: true }, take: 1 } } });
    if (p) {
      initial = { id: p.id, name: displayName(p), number: p.patientNumber, allergies: p.allergies.map((a) => a.substance), admission: p.admissions[0] ?? null };
      admissionId = sp.admission && p.admissions.some((a) => a.id === sp.admission) ? sp.admission : p.admissions[0]?.id ?? null;
    }
  }
  const back = admissionId && channel !== "PHARMACIE" ? { href: `/hospitalisation/${admissionId}`, label: `Retour au séjour (${CHANNEL[channel]})` } : null;
  return (<>
    {back && <Link href={back.href} className="mb-3 inline-flex items-center gap-1 text-sm text-brand-100 hover:underline"><ArrowLeft className="size-4" aria-hidden />{back.label}</Link>}
    <PageHeader title="Pharmacie" subtitle="Boutique & Consommation : vente, consommation des patients et paiement en une seule fois" />
    <PharmacyNav actor={actor} current="boutique" />
    {channel !== "PHARMACIE" && <div className="mb-4"><Alert tone="info" title={`Depuis ${CHANNEL[channel] === "Urgences" ? "les Urgences" : "l'Hospitalisation"}`}>{initial ? <>Patient : <strong>{initial.name}</strong> ({initial.number}). Les produits peuvent être ajoutés à son compte et facturés avec ses soins.</> : "Choisissez le patient, puis ajoutez les produits utilisés."}</Alert></div>}
    {products.length === 0 ? <Alert tone="warning">Aucun produit enregistré.</Alert> : (
      <Boutique channel={channel} admissionId={admissionId} initialPatient={initial} present={present}
        products={products.map((p) => ({ id: p.id, name: p.name, price: p.price.toString(), currency: p.currency, stock: p.quantityOnHand, min: p.minStockLevel, unit: p.unit, hasPhoto: !!p.photoPath, shop: p.shopVisible }))}
        canCash={canCashAtPharmacy(actor)} canCredit={canAskCredit(actor)} cashOpen={[...new Set(sessions.map((s) => s.currency))]} methods={methods} />
    )}
    {recent.length > 0 && (
      <Card className="mt-6">
        <h2 className="mb-3 text-lg font-semibold">Dernières ventes et consommations</h2>
        <ul className="divide-y divide-white/10 text-sm">{recent.map((s) => (
          <li key={s.id} className="relative flex flex-wrap items-center gap-x-3 gap-y-1 py-2 hover:bg-white/5">
            <Link href={`/pharmacie/ventes/${s.id}`} className="font-semibold after:absolute after:inset-0">{s.number}</Link>
            <span className="min-w-0">{s.patient ? `${displayName(s.patient)} (${s.patient.patientNumber})` : s.customerName ?? "Nouveau client"}</span>
            <span className="text-muted">{fmtDateTime(s.createdAt)} · {CHANNEL[s.channel as keyof typeof CHANNEL] ?? s.channel}</span>
            <Badge tone={s.paymentMode === "CASH" ? "green" : s.paymentMode === "CREDIT" ? "amber" : "blue"}>{PAY_MODE[s.paymentMode as keyof typeof PAY_MODE] ?? "Vente"}</Badge>
            <span className="ml-auto font-medium tabular-nums">{fmtMoney(s.total, s.currency)}</span>
          </li>))}</ul>
      </Card>
    )}
  </>);
}
