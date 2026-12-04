import Link from "next/link";
import { requirePage } from "@/server/auth/current";
import { can } from "@/server/auth/actor";
import { listExpenses } from "@/server/services/finance";
import { fmtMoney, listCredits } from "@/server/services/billing";
import { displayName } from "@/server/services/patients";
import { db } from "@/server/db";
import { Badge, EmptyState, PageHeader } from "@/components/ui/card";
import { FinanceNav } from "@/components/finance/finance-nav";
import { fmtDateTime } from "@/lib/labels";

export const metadata = { title: "Historique des décisions" };
export default async function Page() {
  const actor = await requirePage("finance", "view");
  const [expenses, credits] = await Promise.all([listExpenses(actor, ["APPROVED", "REJECTED", "PAID"], 300), can(actor, "credit", "view") ? listCredits(actor) : []]);
  const ids = [...new Set(credits.map((c) => c.decidedById).filter(Boolean) as string[])];
  const users = await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true, employee: { select: { firstName: true, lastName: true } } } });
  const who = Object.fromEntries(users.map((u) => [u.id, u.employee ? `${u.employee.firstName} ${u.employee.lastName}` : u.username]));
  const rows = [
    ...expenses.filter((e) => e.decidedAt).map((e) => ({ id: e.id, at: e.decidedAt!, kind: "Dépense", ok: e.status !== "REJECTED", label: `${e.number} — ${e.description}`, amount: fmtMoney(e.amount, e.currency), by: e.decidedByName, note: e.decisionNote, extra: e.status === "PAID" ? "payée" : e.status === "APPROVED" ? "à payer" : null, href: "/finance/depenses?statut=toutes" })),
    ...credits.filter((c) => c.decidedAt).map((c) => ({ id: c.id, at: c.decidedAt!, kind: "Crédit", ok: c.status === "APPROVED", label: `${displayName(c.patient)} — facture ${c.invoice.number}`, amount: fmtMoney(c.amount, c.currency), by: c.decidedById ? who[c.decidedById] ?? "—" : "—", note: c.decisionNote, extra: null, href: `/caisse/factures/${c.invoiceId}` })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  return (<>
    <PageHeader title="Historique des décisions" subtitle="Toutes les approbations et tous les refus de Finance, avec leur auteur et leur commentaire." />
    <FinanceNav current="historique" />
    {rows.length === 0 ? <EmptyState title="Aucune décision pour le moment." /> : <ul className="space-y-2">{rows.map((r) => (
      <li key={r.id} className="glass rounded-2xl p-3 text-sm">
        <p className="flex flex-wrap items-center gap-2 font-medium"><Badge tone="gray">{r.kind}</Badge><Link href={r.href} className="hover:underline">{r.label}</Link> — {r.amount}
          <Badge tone={r.ok ? "green" : "red"}>{r.ok ? "Approuvé" : "Refusé"}</Badge>{r.extra && <span className="text-xs text-muted">({r.extra})</span>}</p>
        <p className="text-muted">{fmtDateTime(r.at)} par {r.by}{r.note ? ` · « ${r.note} »` : ""}</p>
      </li>))}</ul>}
  </>);
}
