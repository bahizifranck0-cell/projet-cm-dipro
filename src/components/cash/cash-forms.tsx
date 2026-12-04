"use client";
// Fenêtres du module Caisse (transfert PREMIDIS : OpenDialog, CloseDialog « Billetage & Clôture », OpDialog).
import { useMemo, useState } from "react";
import { ArrowDownCircle, Lock, Send, Ticket, Undo2, Unlock } from "lucide-react";
import { useActionToast } from "@/components/ui/toast";
import { Dialog } from "@/components/ui/dialog";
import { Button, SubmitButton } from "@/components/ui/button";
import { Field, FormMessage, Input, Select, Textarea } from "@/components/ui/form";
import { closeSessionAction, confirmTransferAction, correctOperationAction, openSessionAction, operationAction, transferAction } from "@/app/(app)/caisse/session-actions";

const fmt = (v: number, c: string) => `${v.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c}`;

export function OpenSessionButton({ register, label, currency, big }: { register: string; label: string; currency: string; big?: boolean }) {
  const [open, setOpen] = useState(false);
  const [state, run] = useActionToast(async (s, fd) => { const r = await openSessionAction(register, currency, s, fd); if (r?.ok) setOpen(false); return r; });
  return (<>
    <Button onClick={() => setOpen(true)} className={big ? "cash-pop" : ""}><Unlock className="size-4" />{big ? "Ouvrir la caisse" : "Ouvrir"}</Button>
    <Dialog open={open} onClose={() => setOpen(false)} title={`Ouverture — ${label} (${currency})`} size="sm">
      <form action={run} className="space-y-3">
        <Field label={`Fond de caisse (${currency})`} name="openingFloat" state={state} hint="Montant en caisse au début de la session.">
          <Input name="openingFloat" inputMode="decimal" defaultValue="0" autoFocus state={state} />
        </Field>
        <Field label="Notes" name="notes" state={state}><Input name="notes" state={state} /></Field>
        <FormMessage state={state} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Annuler</Button><SubmitButton pendingLabel="Ouverture…"><Unlock className="size-4" />Ouvrir</SubmitButton></div>
      </form>
    </Dialog>
  </>);
}

/** Clôture. Petite caisse : le versement à la grande caisse sort d'abord (par défaut tout sauf le fond), puis on compte ce qui reste. */
export function CloseSessionButton({ register, currency, expected, openingFloat, small, denominations }: { register: string; currency: string; expected: number; openingFloat: number; small: boolean; denominations: number[] }) {
  const [open, setOpen] = useState(false);
  const [counts, setCounts] = useState<Record<number, string>>({});
  const proposed = small ? Math.max(0, Math.round((expected - openingFloat) * 100) / 100) : 0;
  const [transfer, setTransfer] = useState(proposed ? String(proposed) : "");
  const [state, run] = useActionToast(async (s, fd) => { const r = await closeSessionAction(register, currency, s, fd); if (r?.ok) { setOpen(false); setCounts({}); } return r; });
  const total = useMemo(() => denominations.reduce((a, d) => a + d * (Number(counts[d]) || 0), 0), [counts, denominations]);
  const remaining = Math.round((expected - (Number(transfer.replace(",", ".")) || 0)) * 100) / 100;
  const variance = Math.round((total - remaining) * 100) / 100;
  const ok = Math.abs(variance) < 0.01;
  return (<>
    <Button variant="secondary" onClick={() => { setTransfer(proposed ? String(proposed) : ""); setOpen(true); }}><Lock className="size-4" />Clôturer</Button>
    <Dialog open={open} onClose={() => setOpen(false)} title="Billetage & Clôture" size="md">
      <form action={run} className="space-y-4">
        <p className="flex items-center gap-2 text-sm text-muted"><Ticket className="size-4" aria-hidden />Solde attendu : <strong className="text-ink tabular-nums">{fmt(expected, currency)}</strong></p>
        {small && <Field label={`Versé à la grande caisse (${currency})`} name="transfer" state={state} hint={`Reste en caisse après versement : ${fmt(remaining, currency)}. Comptez ce qui reste.`}>
          <Input name="transfer" inputMode="decimal" value={transfer} onChange={(e) => setTransfer(e.target.value)} state={state} />
        </Field>}
        <fieldset className="grid gap-2 sm:grid-cols-2">
          <legend className="sr-only">Nombre de billets et pièces par coupure</legend>
          {denominations.map((d) => (
            <label key={d} className="flex items-center gap-2 rounded-xl border border-white/12 bg-white/5 px-3 py-2">
              <span className="w-20 shrink-0 text-sm font-semibold tabular-nums">{d.toLocaleString("fr-FR")} {currency === "USD" ? "$" : "FC"}</span>
              <input name={`count_${d}`} aria-label={`Nombre de coupures de ${d}`} inputMode="numeric" pattern="[0-9]*" value={counts[d] ?? ""} placeholder="0"
                onChange={(e) => setCounts({ ...counts, [d]: e.target.value.replace(/\D/g, "") })} className="field !py-1.5 min-w-0 flex-1 text-right tabular-nums" />
              <span className="w-24 shrink-0 text-right text-xs text-muted tabular-nums">{fmt(d * (Number(counts[d]) || 0), currency)}</span>
            </label>
          ))}
        </fieldset>
        <Field label={ok ? "Observation" : "Observation (obligatoire en cas d'écart) *"} name="notes" state={state}><Textarea name="notes" rows={2} required={!ok} state={state} /></Field>
        <div className="space-y-1 rounded-2xl border border-white/15 bg-white/6 p-3 text-sm" aria-live="polite">
          <div className="flex justify-between"><span>Compté</span><strong className="tabular-nums">{fmt(total, currency)}</strong></div>
          <div className={`flex justify-between font-semibold ${ok ? "text-success" : "text-danger"}`}><span>Écart</span><span className="tabular-nums">{variance >= 0 ? "+" : ""}{fmt(variance, currency)}</span></div>
        </div>
        <FormMessage state={state} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Annuler</Button><SubmitButton pendingLabel="Clôture…"><Lock className="size-4" />Clôturer</SubmitButton></div>
      </form>
    </Dialog>
  </>);
}

/** Entrée saisie à la main (aucune sortie à la main, §8) ; versement en cours de journée pour une petite caisse. */
export function OperationButtons({ register, small, currency, categories, methods }: { register: string; small: boolean; currency: string; categories: Record<string, string>; methods: Record<string, string> }) {
  const [kind, setKind] = useState<"IN" | "TRANSFER" | null>(null);
  const [state, run] = useActionToast(async (s, fd) => { const r = await (kind === "TRANSFER" ? transferAction : operationAction)(register, currency, s, fd); if (r?.ok) setKind(null); return r; });
  return (<>
    <div className={`grid gap-2 ${small ? "grid-cols-2" : "grid-cols-1 sm:max-w-xs"}`}>
      <button type="button" onClick={() => setKind("IN")} className="cash-lift inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-emerald-300/40 bg-emerald-500/25 px-4 font-semibold text-white shadow-[0_8px_24px_rgba(16,185,129,0.25)] backdrop-blur-md hover:bg-emerald-500/40">
        <ArrowDownCircle className="size-5" aria-hidden />Entrée
      </button>
      {small && <button type="button" onClick={() => setKind("TRANSFER")} className="cash-lift inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-sky-300/40 bg-sky-500/25 px-4 font-semibold text-white backdrop-blur-md hover:bg-sky-500/40">
        <Send className="size-5" aria-hidden />Verser à la grande caisse
      </button>}
    </div>
    <Dialog open={kind !== null} onClose={() => setKind(null)} title={kind === "TRANSFER" ? "Versement à la grande caisse" : "Entrée caisse"} size="sm">
      {kind && <form action={run} key={kind} className="space-y-3">
        <Field label={`Montant (${currency}) *`} name="amount" state={state}><Input name="amount" required inputMode="decimal" autoFocus state={state} /></Field>
        {kind === "IN" ? <>
          <Field label="Catégorie" name="category" state={state} hint="Un apport de fonds n'est pas compté comme une recette.">
            <Select name="category" defaultValue={Object.keys(categories)[0]} state={state}>{Object.entries(categories).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          </Field>
          <Field label="Méthode" name="method" state={state}>
            <Select name="method" defaultValue="cash" state={state}>{Object.entries(methods).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          </Field>
          <Field label="Description" name="description" state={state}><Input name="description" state={state} /></Field>
        </> : <Field label="Note" name="note" state={state} hint="La comptable confirmera la réception de l'argent."><Input name="note" state={state} /></Field>}
        <FormMessage state={state} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setKind(null)}>Annuler</Button><SubmitButton pendingLabel="Enregistrement…">{kind === "TRANSFER" ? "Envoyer le versement" : "Enregistrer"}</SubmitButton></div>
      </form>}
    </Dialog>
  </>);
}

export function ConfirmTransferForm({ id, number, amount, currency }: { id: string; number: string; amount: string; currency: string }) {
  const [state, run] = useActionToast(confirmTransferAction.bind(null, id));
  return (
    <form action={run} className="flex flex-wrap items-end gap-2">
      <Field label={`Reçu (${currency})`} name="received" state={state}><Input name="received" inputMode="decimal" defaultValue={amount} aria-label={`Montant reçu pour ${number}`} className="!w-32" state={state} /></Field>
      <SubmitButton pendingLabel="Confirmation…">Confirmer la réception</SubmitButton>
      <FormMessage state={state} />
    </form>
  );
}

export function CorrectOperationButton({ id, number }: { id: string; number: string }) {
  const [open, setOpen] = useState(false);
  const [state, run] = useActionToast(async (s, fd) => { const r = await correctOperationAction(id, s, fd); if (r?.ok) setOpen(false); return r; });
  return (<>
    <Button variant="ghost" onClick={() => setOpen(true)} aria-label={`Corriger ${number}`}><Undo2 className="size-4" />Corriger</Button>
    <Dialog open={open} onClose={() => setOpen(false)} title={`Corriger ${number}`} size="sm">
      <form action={run} className="space-y-3">
        <p className="text-sm text-muted">Une opération n&apos;est jamais supprimée : un mouvement inverse du même montant est enregistré et lié à l&apos;original.</p>
        <Field label="Motif *" name="reason" state={state}><Input name="reason" required autoFocus state={state} /></Field>
        <FormMessage state={state} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Annuler</Button><SubmitButton variant="danger" pendingLabel="Enregistrement…">Enregistrer le mouvement inverse</SubmitButton></div>
      </form>
    </Dialog>
  </>);
}
