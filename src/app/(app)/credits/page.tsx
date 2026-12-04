import Link from "next/link";
import { requireActor } from "@/server/auth/current";
import { markRead } from "@/server/services/notifications";
import { can } from "@/server/auth/actor";
import { redirect } from "next/navigation";
import { fmtMoney, listCredits, listDebts } from "@/server/services/billing";
import { displayName } from "@/server/services/patients";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/card";
import { Tabs } from "@/components/ui/tabs";
import { CreditDecision } from "@/components/billing/billing-forms";
import { fmtDateTime } from "@/lib/labels";

export const metadata = { title: "Crédits et dettes" };
export default async function Page() {
  const actor = await requireActor();
  await markRead(actor, "all", "credit"); // module sans page de détail : consulter la liste vaut lecture
  if (!can(actor, "credit", "view") && !can(actor, "finance", "view")) redirect("/acces-refuse");
  const [pending, history, debts] = await Promise.all([
    can(actor, "credit", "view") ? listCredits(actor, "PENDING") : [], can(actor, "credit", "view") ? listCredits(actor) : [], listDebts(actor, false),
  ]);
  const decide = can(actor, "credit", "validate");
  const now = Date.now();
  const open = debts.filter((d) => d.status !== "SETTLED").sort((a, b) => (a.dueDate?.getTime() ?? 0) - (b.dueDate?.getTime() ?? 0));
  // Remboursements = paiements reçus après l'approbation de la dette (seuls ceux-ci alimentent la caisse).
  const repayments = debts.flatMap((d) => d.invoice.payments.filter((p) => p.receivedAt >= d.createdAt && !p.reversalOfId && p.amount.gt(0)).map((p) => ({ p, d }))).sort((a, b) => b.p.receivedAt.getTime() - a.p.receivedAt.getTime());
  return (<>
    <PageHeader title="Crédits et dettes" subtitle="Les demandes vont à Finance pour approbation. Un crédit n'est pas une recette : seuls les remboursements reçus alimentent la caisse." />
    <Tabs tabs={[
      { label: "Demandes en attente", count: pending.length, content: pending.length === 0 ? <EmptyState title="Aucune demande en attente." /> : (
        <ul className="space-y-3">{pending.map((c) => (
          <li key={c.id}><Card>
            <p className="font-semibold"><Link href={`/patients/${c.patientId}`} className="hover:underline">{displayName(c.patient)}</Link> — {fmtMoney(c.amount, c.currency)}</p>
            <p className="text-sm text-muted">Facture <Link href={`/caisse/factures/${c.invoiceId}`} className="hover:underline">{c.invoice.number}</Link> · demandé le {fmtDateTime(c.requestedAt)}</p>
            <p className="mt-2 text-sm">Motif : {c.reason}</p>
            {decide ? <div className="mt-3"><CreditDecision id={c.id} /></div> : <p className="mt-2 text-xs text-muted">Décision réservée au Directeur général.</p>}
          </Card></li>))}</ul>) },
      { label: "Crédits et dettes approuvés", count: open.length, content: debts.length === 0 ? <EmptyState title="Aucune dette." /> : (
        <ul className="space-y-3">{debts.map((d) => { const rest = d.invoice.total.sub(d.invoice.amountPaid); return (
          <li key={d.id} className="glass rounded-2xl p-4 text-sm">
            <p className="flex flex-wrap items-center gap-2 font-semibold"><Link href={`/patients/${d.patientId}`} className="hover:underline">{displayName(d.patient)}</Link>
              <Badge tone={d.status === "SETTLED" ? "green" : d.status === "PARTIALLY_PAID" ? "amber" : "red"}>{d.status === "SETTLED" ? "Soldée" : d.status === "PARTIALLY_PAID" ? "Remboursée en partie" : "Ouverte"}</Badge></p>
            <p className="text-muted">Facture <Link href={`/caisse/factures/${d.invoiceId}`} className="hover:underline">{d.invoice.number}</Link> · total {fmtMoney(d.invoice.total, d.currency)} · payé {fmtMoney(d.invoice.amountPaid, d.currency)} · <strong className="text-ink">reste {fmtMoney(rest, d.currency)}</strong></p>
            <p className="text-muted">Montant autorisé {fmtMoney(d.originalAmount, d.currency)} le {fmtDateTime(d.createdAt)} · motif : {d.creditRequest.reason}</p>
            {d.invoice.payments.length > 0 && <p className="text-muted">Paiements : {d.invoice.payments.map((p) => `${p.number} (${fmtMoney(p.amount, p.currency)})`).join(", ")}</p>}
          </li>); })}</ul>) },
      { label: "Remboursements", count: repayments.length, content: repayments.length === 0 ? <EmptyState title="Aucun remboursement reçu." /> : (
        <ul className="space-y-2 text-sm">{repayments.map(({ p, d }) => (
          <li key={p.id} className="glass rounded-2xl p-3"><p className="font-medium">{p.number} — {fmtMoney(p.amount, p.currency)} · <Link href={`/patients/${d.patientId}`} className="hover:underline">{displayName(d.patient)}</Link></p>
            <p className="text-muted">Reçu le {fmtDateTime(p.receivedAt)} · facture <Link href={`/caisse/factures/${d.invoiceId}`} className="hover:underline">{d.invoice.number}</Link> · reste dû {fmtMoney(d.invoice.total.sub(d.invoice.amountPaid), d.currency)}</p></li>))}</ul>) },
      { label: "Échéances et impayés", count: open.filter((d) => d.dueDate && d.dueDate.getTime() < now).length, content: open.length === 0 ? <EmptyState title="Aucune dette ouverte." /> : (
        <ul className="space-y-2 text-sm">{open.map((d) => { const late = !!d.dueDate && d.dueDate.getTime() < now; const days = d.dueDate ? Math.round((now - d.dueDate.getTime()) / 86_400_000) : 0; return (
          <li key={d.id} className="glass rounded-2xl p-3"><p className="flex flex-wrap items-center gap-2 font-medium"><Link href={`/patients/${d.patientId}`} className="hover:underline">{displayName(d.patient)}</Link> — reste {fmtMoney(d.invoice.total.sub(d.invoice.amountPaid), d.currency)}
            <Badge tone={late ? "red" : "amber"}>{!d.dueDate ? "Sans échéance" : late ? `Impayé — en retard de ${days} j` : `Échéance le ${d.dueDate.toLocaleDateString("fr-FR")}`}</Badge></p>
            <p className="text-muted">Facture <Link href={`/caisse/factures/${d.invoiceId}`} className="hover:underline">{d.invoice.number}</Link> · approuvé le {fmtDateTime(d.createdAt)}</p></li>); })}</ul>) },
      ...(history.length ? [{ label: "Historique", content: <ul className="space-y-2 text-sm">{history.filter((c) => c.status !== "PENDING").map((c) => <li key={c.id} className="rounded-xl border border-white/15 p-3">{displayName(c.patient)} — {fmtMoney(c.amount, c.currency)} — <Badge tone={c.status === "APPROVED" ? "green" : "red"}>{c.status === "APPROVED" ? "Approuvé" : "Refusé"}</Badge> {c.decidedAt && `le ${fmtDateTime(c.decidedAt)}`}{c.decisionNote && ` · ${c.decisionNote}`}</li>)}</ul> }] : []),
    ]} />
  </>);
}
