// Carte d'une demande de dépense : demande, montant, motif, justificatif et décision.
import Link from "next/link";
import type { listExpenses } from "@/server/services/finance";
import { fmtMoney } from "@/server/services/billing";
import { Badge } from "@/components/ui/card";
import { ActionButton, ExpenseDecision } from "@/components/billing/billing-forms";
import * as A from "@/app/(app)/caisse/actions";
import { fmtDateTime } from "@/lib/labels";

export const EXPENSE_STATUS = { DRAFT: "Brouillon", SUBMITTED: "En attente d'approbation", APPROVED: "Approuvée — à payer par la grande caisse", REJECTED: "Refusée", PAID: "Payée", CANCELLED: "Annulée" } as const;
type E = Awaited<ReturnType<typeof listExpenses>>[number];

export function ExpenseCard({ e, decide, pay }: { e: E; decide?: boolean; pay?: boolean }) {
  return (
    <li className="glass rounded-2xl p-4 text-sm">
      <p className="flex flex-wrap items-center gap-2 font-semibold">{e.number} — {e.description}
        <Badge tone={e.status === "PAID" ? "green" : e.status === "REJECTED" ? "red" : e.status === "APPROVED" ? "blue" : "amber"}>{EXPENSE_STATUS[e.status]}</Badge></p>
      <p className="mt-1 text-muted">{e.beneficiary ? `${e.beneficiary} · ` : ""}{e.category.name}{e.department ? ` · ${e.department.name}` : ""} · <strong className="text-ink">{fmtMoney(e.amount, e.currency)}</strong>
        {e.receiptRef ? ` · pièce ${e.receiptRef}` : ""}{e.receiptDocumentId && <> · <Link href={`/fichiers/documents/${e.receiptDocumentId}`} className="text-brand-300 underline" target="_blank">justificatif</Link></>}</p>
      <p className="text-muted">Demandée le {fmtDateTime(e.requestedAt)} par {e.requestedByName}
        {e.decidedAt && <> · {e.status === "REJECTED" ? "refusée" : "approuvée"} le {fmtDateTime(e.decidedAt)} par {e.decidedByName}</>}
        {e.paidAt && <> · payée le {fmtDateTime(e.paidAt)} par {e.paidByName}</>}</p>
      {e.decisionNote && <p className="text-muted">Commentaire de Finance : {e.decisionNote}</p>}
      {e.status === "SUBMITTED" && decide && <div className="mt-3"><ExpenseDecision id={e.id} number={e.number} /></div>}
      {e.status === "APPROVED" && pay && <div className="mt-3"><ActionButton action={A.payExpenseAction.bind(null, e.id)} label="Payer (grande caisse)" variant="primary" /></div>}
    </li>
  );
}
