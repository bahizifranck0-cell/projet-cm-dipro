// Fiche d'une vente : référence, client, produits, paiement (reçu), crédit, mouvements de stock — traçabilité complète.
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, FileText, ShoppingCart } from "lucide-react";
import { requireActor } from "@/server/auth/current";
import { can, ForbiddenError } from "@/server/auth/actor";
import { CHANNEL, PAY_MODE, saleDetail } from "@/server/services/pharmacy";
import { displayName } from "@/server/services/patients";
import { fmtMoney, INVOICE_STATUS } from "@/server/services/billing";
import { fmtDateTime } from "@/lib/labels";
import { Alert, Badge, Card, PageHeader } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button-class";

export const metadata = { title: "Vente" };
const CREDIT = { PENDING: "En attente d'approbation", APPROVED: "Approuvé — dette enregistrée", REJECTED: "Refusé — à régler à la caisse", CANCELLED: "Annulé" } as const;

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string }> }) {
  const actor = await requireActor();
  const { id } = await params;
  let s: Awaited<ReturnType<typeof saleDetail>>;
  try { s = await saleDetail(actor, id); } catch (e) { if (e instanceof ForbiddenError) redirect("/acces-refuse"); throw e; }
  if (!s) notFound();
  const ok = (await searchParams).ok === "1";
  const inv = s.invoice;
  const credit = inv?.creditRequests[0];
  const remaining = inv ? inv.total.sub(inv.amountPaid) : null;
  const channel = CHANNEL[s.channel as keyof typeof CHANNEL] ?? s.channel;
  const mode = PAY_MODE[s.paymentMode as keyof typeof PAY_MODE] ?? (inv ? "Facture" : "Consommation");
  const again = `/pharmacie/boutique${s.patientId ? `?patient=${s.patientId}${s.admissionId ? `&admission=${s.admissionId}` : ""}&origine=${s.channel.toLowerCase()}` : ""}`;
  return (<>
    <Link href="/pharmacie/boutique" className="mb-3 inline-flex items-center gap-1 text-sm text-brand-100 hover:underline"><ArrowLeft className="size-4" aria-hidden />Boutique & Consommation</Link>
    <PageHeader title={`Vente ${s.number}`} subtitle={`${fmtDateTime(s.createdAt)} · ${channel} · par ${s.sellerName}`}
      actions={<div className="flex flex-wrap gap-2">
        <Link href={again} className={buttonClass()}><ShoppingCart className="size-4" aria-hidden />Nouvelle vente</Link>
        {s.patientId && can(actor, "patients", "view") && <Link href={`/patients/${s.patientId}`} className={buttonClass("secondary")}>Dossier du patient</Link>}
        {s.admissionId && can(actor, "hospitalization", "view") && <Link href={`/hospitalisation/${s.admissionId}`} className={buttonClass("secondary")}>Séjour</Link>}
      </div>} />
    {ok && <div className="mb-4"><Alert tone="success" title="Vente enregistrée">
      {s.paymentMode === "CASH" ? "Payée et inscrite dans la petite caisse pharmacie. Le reçu est prêt à imprimer."
        : s.paymentMode === "CREDIT" ? "Demande de crédit envoyée au Directeur général. La caisse ne change pas tant que l'argent n'est pas reçu."
        : s.paymentMode === "ACCOUNT" ? "Ajoutée au compte du patient : elle sera facturée avec ses autres soins."
        : s.paymentMode === "COVERED" ? "Prise en charge par l'entreprise : portée sur son relevé mensuel."
        : `Facture ${inv?.number ?? ""} transmise à la caisse.`} Stock et historique du patient sont à jour.</Alert></div>}

    <div className="grid gap-5 xl:grid-cols-[3fr_2fr]">
      <Card className="min-w-0">
        <h2 className="mb-3 text-lg font-semibold">Produits</h2>
        <div tabIndex={0} role="region" aria-label="Produits de la vente" className="relative overflow-x-auto">
          <table className="w-full min-w-[420px] text-sm">
            <thead><tr className="text-left text-muted"><th className="py-2 font-medium">Produit</th><th className="py-2 text-right font-medium">Quantité</th><th className="py-2 text-right font-medium">Prix unitaire</th><th className="py-2 text-right font-medium">Sous-total</th></tr></thead>
            <tbody className="divide-y divide-white/10">{s.items.map((i) => (
              <tr key={i.id}><td className="py-2">{i.product.name}</td><td className="py-2 text-right tabular-nums">{i.quantity}</td><td className="py-2 text-right tabular-nums">{fmtMoney(i.unitPrice, s.currency)}</td><td className="py-2 text-right tabular-nums">{fmtMoney(i.total, s.currency)}</td></tr>))}</tbody>
            <tfoot><tr className="font-semibold"><td className="pt-3" colSpan={3}>Total</td><td className="pt-3 text-right tabular-nums">{fmtMoney(s.total, s.currency)}</td></tr></tfoot>
          </table>
        </div>
      </Card>
      <Card className="min-w-0">
        <h2 className="mb-3 flex flex-wrap items-center gap-2 text-lg font-semibold">Paiement <Badge tone={s.paymentMode === "CASH" ? "green" : s.paymentMode === "CREDIT" ? "amber" : "blue"}>{mode}</Badge></h2>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="text-muted">Référence</dt><dd className="font-medium">{s.number}</dd></div>
          <div><dt className="text-muted">Client</dt><dd className="font-medium">{s.patient ? `${displayName(s.patient)} (${s.patient.patientNumber})` : s.customerName ?? "Nouveau client"}{s.customerPhone && ` · ${s.customerPhone}`}</dd></div>
          <div><dt className="text-muted">Origine</dt><dd>{channel}{s.prescription && " · ordonnance"}</dd></div>
          <div><dt className="text-muted">Vendeur</dt><dd>{s.sellerName}</dd></div>
          {inv && <div><dt className="text-muted">Facture</dt><dd>{can(actor, "billing", "view") || can(actor, "cash", "view") ? <Link href={`/caisse/factures/${inv.id}`} className="underline">{inv.number}</Link> : inv.number} · {INVOICE_STATUS[inv.status]}</dd></div>}
          {remaining && <div><dt className="text-muted">Reste à payer</dt><dd className="font-semibold">{fmtMoney(remaining, inv!.currency)}</dd></div>}
          {credit && <div className="sm:col-span-2"><dt className="text-muted">Crédit</dt><dd>{CREDIT[credit.status]}{inv?.debt && ` · dette ${inv.debt.status === "SETTLED" ? "soldée" : "en cours"}`} — <span className="text-muted">{credit.reason}</span></dd></div>}
        </dl>
        {inv && inv.payments.length > 0 && <ul className="mt-4 space-y-2 text-sm">{inv.payments.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/15 p-2.5">
            <span>Reçu <strong>{p.number}</strong> · {fmtMoney(p.amount, p.currency)} · {p.method.name}{p.reference && ` (réf. ${p.reference})`} · {fmtDateTime(p.receivedAt)}</span>
            {s.receiptOf[p.id] && <a href={`/fichiers/documents/${s.receiptOf[p.id]}`} target="_blank" className={buttonClass("secondary", "!min-h-9")}><FileText className="size-4" aria-hidden />Imprimer le reçu</a>}
          </li>))}</ul>}
      </Card>
    </div>
  </>);
}
