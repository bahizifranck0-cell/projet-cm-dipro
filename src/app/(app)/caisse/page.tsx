import Link from "next/link";
import { redirect } from "next/navigation";
import type { CashRegister, Currency, InvoiceStatus } from "@prisma/client";
import { ArrowDownCircle, ArrowUpCircle, Banknote, History, ReceiptText, Send, Wallet } from "lucide-react";
import { requireActor } from "@/server/auth/current";
import { can } from "@/server/auth/actor";
import { INVOICE_STATUS, fmtMoney, listInvoices, patientsToInvoice } from "@/server/services/billing";
import * as cash from "@/server/services/cash";
import { displayName } from "@/server/services/patients";
import { todayBounds } from "@/lib/normalize";
import { Alert, Badge, Card, EmptyState, PageHeader, StatCard } from "@/components/ui/card";
import { cashJournal, listCategories, listExpenses } from "@/server/services/finance";
import { listDepartments } from "@/server/services/departments";
import { ExpenseCard } from "@/components/finance/expense-card";
import { ExpenseRequestForm } from "@/components/cash/expense-form";
import { CreateInvoice } from "@/components/billing/billing-forms";
import { CloseSessionButton, ConfirmTransferForm, CorrectOperationButton, OpenSessionButton, OperationButtons } from "@/components/cash/cash-forms";
import { buttonClass } from "@/components/ui/button-class";
import { fmtDateTime } from "@/lib/labels";

// Module Caisse : structure du module Caisse PREMIDIS (session, solde théorique, entrées/sorties, opérations,
// billetage à la clôture, historique, rapport) + factures et encaissements CMDI Pro (onglet « Factures »).
export const metadata = { title: "Caisse" };

// Les rapports de caisse sont centralisés dans Rapports › Caisses (lecture seule) : ici, journal, sessions, factures.
const VIEWS = { operations: "Livre de caisse", depenses: "Dépenses", versements: "Versements", factures: "Factures", historique: "Historique des sessions" } as const;
type View = keyof typeof VIEWS;

export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string; statut?: string; vue?: string; devise?: string; caisse?: string; session?: string; sens?: string; moi?: string }> }) {
  const actor = await requireActor();
  const canCash = can(actor, "cash", "view") || can(actor, "finance", "view");
  if (!canCash && !can(actor, "billing", "view")) redirect("/acces-refuse");
  const sp = await searchParams;
  const currency: Currency = sp.devise === "CDF" ? "CDF" : "USD";
  let view: View = !canCash ? "factures" : sp.vue && sp.vue in VIEWS ? (sp.vue as View) : "operations";
  // §8 : les trois caisses. Chacun voit celles qu'il tient ; la direction et la finance les voient toutes (lecture).
  const mine = cash.registersOf(actor);
  const visible: CashRegister[] = mine.length && !can(actor, "finance", "view") && !can(actor, "expenses", "validate") ? mine : [...cash.REGISTERS];
  const register: CashRegister = visible.includes(sp.caisse as CashRegister) ? (sp.caisse as CashRegister) : mine.length ? cash.defaultRegister(actor) : "MAIN";
  const canWrite = can(actor, "cash", "create") && cash.canUseRegister(actor, register);
  const small = cash.isSmall(register);
  if (view === "depenses" && small) view = "operations"; // le bouton DÉPENSES n'existe que dans la grande caisse
  const href = (p: Record<string, string | undefined>) => {
    const q = new URLSearchParams(Object.entries({ caisse: register, vue: view, devise: currency, ...p }).filter(([, v]) => v) as [string, string][]);
    return `/caisse?${q.toString()}`;
  };

  const [session, toInvoice, pending] = await Promise.all([canCash ? cash.currentSession(actor, currency, register) : null, patientsToInvoice(actor), canCash ? cash.listTransfers(actor, { status: "PENDING" }) : []]);
  const label = cash.REGISTER_LABEL[register];

  return (<>
    <PageHeader title={canCash ? label : "Caisse"} subtitle={canCash ? (session ? `Session ${currency} ouverte` : `Aucune session ${currency} ouverte`) : "Factures à régler, encaissements et reçus"}
      actions={canCash && canWrite && (session
        ? <CloseSessionButton register={register} currency={currency} expected={Number(session.expected)} openingFloat={Number(session.openingFloat)} small={small} denominations={cash.DENOMINATIONS[currency]} />
        : <OpenSessionButton register={register} label={label} currency={currency} />)} />

    {canCash && <>
      {visible.length > 1 && <nav aria-label="Caisses" className="scroll-area -mx-1 mb-3 flex gap-2 px-1 pb-1">
        {visible.map((r) => (
          <Link key={r} href={`/caisse?caisse=${r}&devise=${currency}`} aria-current={r === register ? "page" : undefined}
            className={`inline-flex shrink-0 items-center gap-2 rounded-2xl border px-4 py-2 text-sm font-semibold ${r === register ? "border-brand-300 bg-brand-600/60 text-white" : "border-white/15 bg-white/5 text-ink/85 hover:bg-white/10"}`}>
            {cash.REGISTER_LABEL[r]}{r === "MAIN" && pending.length > 0 && <span className="rounded-full bg-warning/30 px-2 text-xs">{pending.length} versement{pending.length > 1 ? "s" : ""}</span>}
          </Link>))}
      </nav>}
      <nav aria-label="Devise de la caisse" className="mb-4 inline-flex rounded-2xl border border-white/15 bg-white/5 p-1 backdrop-blur-md">
        {cash.CURRENCIES.map((c) => (
          <Link key={c} href={href({ devise: c })} aria-current={c === currency ? "page" : undefined}
            className={`min-h-10 rounded-xl px-4 py-2 text-sm font-semibold transition ${c === currency ? "bg-brand-600 text-white shadow-[0_6px_18px_rgba(21,87,214,0.4)]" : "text-ink/80 hover:bg-white/10"}`}>{c}</Link>
        ))}
      </nav>

      {session ? (
        <section aria-label="Session de caisse en cours" className="mb-6 space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="cash-rise" style={{ ["--i" as string]: 0 }}><StatCard label="Fond de caisse" value={fmtMoney(session.openingFloat, currency)} tone="blue" icon={<Wallet className="size-5" />} /></div>
            <div className="cash-rise" style={{ ["--i" as string]: 1 }}><StatCard label="Entrées" value={fmtMoney(session.totalIn, currency)} tone="green" icon={<ArrowDownCircle className="size-5" />} /></div>
            <div className="cash-rise" style={{ ["--i" as string]: 2 }}><StatCard label="Sorties" value={fmtMoney(session.totalOut, currency)} tone="red" icon={<ArrowUpCircle className="size-5" />} /></div>
          </div>
          <div className="cash-rise relative overflow-hidden rounded-3xl border border-white/25 bg-gradient-to-br from-brand-600/55 via-brand-700/45 to-brand-900/60 p-5 shadow-[0_18px_50px_rgba(4,17,46,0.55)] backdrop-blur-xl" style={{ ["--i" as string]: 3 }}>
            <div aria-hidden className="pointer-events-none absolute -top-16 -right-10 size-48 rounded-full bg-brand-300/20 blur-3xl" />
            <p className="text-[11px] font-semibold tracking-wider text-white/75 uppercase">Solde théorique</p>
            <p className="mt-1 text-3xl font-bold tracking-tight tabular-nums text-white sm:text-4xl">{fmtMoney(session.expected, currency)}</p>
            <p className="mt-1 text-xs text-white/80">Session ouverte {fmtDateTime(session.openedAt)} • {session.openedByName}</p>
          </div>
          {canWrite && <div className="cash-rise" style={{ ["--i" as string]: 4 }}><OperationButtons register={register} small={small} currency={currency} categories={cash.CATEGORIES.IN} methods={cash.METHODS} /></div>}
          {small && <p className="text-xs text-muted">Petite caisse : elle encaisse puis verse à la grande caisse ; elle ne paie aucune dépense.</p>}
        </section>
      ) : (
        <div className="cash-rise mb-6"><EmptyState title={`Aucune session ${currency} ouverte`}>
          <p className="mb-3 text-sm text-muted">Ouvrez une session de caisse avec un fond initial pour commencer.</p>
          {canWrite && <OpenSessionButton register={register} label={label} currency={currency} big />}
        </EmptyState></div>
      )}

      <nav aria-label="Vues de la caisse" className="scroll-area -mx-1 mb-4 flex gap-1 px-1 pb-1">
        {(Object.keys(VIEWS) as View[]).filter((v) => v !== "depenses" || !small).map((v) => {
          const Icon = { operations: Wallet, depenses: Banknote, versements: Send, factures: ReceiptText, historique: History }[v];
          return (
            <Link key={v} href={href({ vue: v, q: undefined, statut: undefined })} aria-current={v === view ? "page" : undefined}
              className={`inline-flex shrink-0 items-center gap-2 rounded-xl border px-4 py-2 text-sm font-medium transition ${v === view ? "border-white/40 bg-white/15 text-white" : "border-transparent text-ink/80 hover:bg-white/8"}`}>
              <Icon className="size-4" aria-hidden />{VIEWS[v]}{v === "factures" && toInvoice.length > 0 && <span className="rounded-full bg-warning/25 px-2 text-xs">{toInvoice.length}</span>}
            </Link>
          );
        })}
      </nav>
    </>}

    {view === "operations" && <Operations actor={actor} sessionId={sp.session || session?.id} currency={currency} canFix={canWrite} sens={sp.sens} moi={sp.moi === "1"} href={href} />}
    {view === "depenses" && <Expenses actor={actor} canWrite={canWrite} />}
    {view === "versements" && <Transfers actor={actor} register={register} />}
    {view === "factures" && <Invoices actor={actor} toInvoice={toInvoice} q={sp.q} statut={sp.statut} vue={canCash ? "factures" : undefined} devise={canCash ? currency : undefined} />}
    {view === "historique" && <Sessions actor={actor} register={register} href={href} />}
  </>);
}

type Actor = Awaited<ReturnType<typeof requireActor>>;

async function Operations({ actor, sessionId, currency, canFix, sens, moi, href }: { actor: Actor; sessionId?: string; currency: Currency; canFix: boolean; sens?: string; moi: boolean; href: (p: Record<string, string | undefined>) => string }) {
  if (!sessionId) return <p className="text-sm text-muted">Les opérations s&apos;affichent ici dès qu&apos;une session {currency} est ouverte. Les sessions passées sont dans « Historique des sessions ».</p>;
  const type = sens === "IN" || sens === "OUT" ? sens : undefined;
  const { session: s, ops } = await cash.sessionLedger(actor, sessionId, { type, mine: moi });
  const chip = (on: boolean) => `rounded-full border px-3 py-1 text-sm ${on ? "border-brand-300 bg-brand-600/50 text-white" : "border-white/20 text-ink/80 hover:bg-white/10"}`;
  const base = { vue: "operations", session: sessionId };
  return (<section aria-labelledby="ops-title">
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <h2 id="ops-title" className="mr-2 px-1 text-xs font-semibold tracking-wider text-muted uppercase">Mouvements — session {s.currency} du {fmtDateTime(s.openedAt)}</h2>
      {s.closedAt && <Badge tone="gray">Clôturée — verrouillée</Badge>}
      <nav aria-label="Filtrer les mouvements" className="flex flex-wrap gap-2">
        <Link href={href({ ...base, sens: undefined, moi: moi ? "1" : undefined })} className={chip(!type)} aria-current={!type ? "true" : undefined}>Tous</Link>
        <Link href={href({ ...base, sens: "IN", moi: moi ? "1" : undefined })} className={chip(type === "IN")} aria-current={type === "IN" ? "true" : undefined}>Entrées</Link>
        <Link href={href({ ...base, sens: "OUT", moi: moi ? "1" : undefined })} className={chip(type === "OUT")} aria-current={type === "OUT" ? "true" : undefined}>Sorties</Link>
        <Link href={href({ ...base, sens: type, moi: moi ? undefined : "1" })} className={chip(moi)} aria-current={moi ? "true" : undefined}>Mes mouvements</Link>
      </nav>
    </div>
    {ops.length === 0 ? <EmptyState title="Aucune opération" /> : <OpList ops={ops} canFix={canFix && !s.closedAt} />}
  </section>);
}

/** Grande caisse uniquement : demande de dépense (soumise à Finance) et paiement des dépenses approuvées. */
async function Expenses({ actor, canWrite }: { actor: Actor; canWrite: boolean }) {
  const [list, cats, deps] = await Promise.all([listExpenses(actor, ["SUBMITTED", "APPROVED", "PAID", "REJECTED"], 100), listCategories(), listDepartments(true)]);
  const create = canWrite && can(actor, "expenses", "create");
  const toPay = list.filter((e) => e.status === "APPROVED"), others = list.filter((e) => e.status !== "APPROVED");
  return (<section aria-labelledby="dep-title" className="space-y-4">
    <h2 id="dep-title" className="px-1 text-xs font-semibold tracking-wider text-muted uppercase">Dépenses de la grande caisse</h2>
    {create && (cats.length ? <ExpenseRequestForm categories={cats.map((c) => ({ id: c.id, name: c.name }))} departments={deps.map((d) => ({ id: d.id, name: d.name }))} />
      : <Alert tone="warning">Créez d&apos;abord des catégories de dépenses (Finance → Paramètres financiers).</Alert>)}
    <p className="text-xs text-muted">Circuit : la caisse soumet → Finance approuve → la grande caisse paie. Seul le paiement diminue le solde.</p>
    <div><h3 className="mb-2 font-semibold">Approuvées — à payer ({toPay.length})</h3>
      {toPay.length === 0 ? <EmptyState title="Aucune dépense approuvée à payer." /> : <ul className="space-y-3">{toPay.map((e) => <ExpenseCard key={e.id} e={e} pay={create} />)}</ul>}</div>
    <div><h3 className="mb-2 font-semibold">Demandes récentes</h3>
      {others.length === 0 ? <EmptyState title="Aucune demande." /> : <ul className="space-y-3">{others.map((e) => <ExpenseCard key={e.id} e={e} />)}</ul>}</div>
  </section>);
}

function OpList({ ops, canFix }: { ops: Awaited<ReturnType<typeof cash.sessionLedger>>["ops"]; canFix: boolean }) {
  return (
    <ul className="glass divide-y divide-white/10 overflow-hidden rounded-3xl">
      {ops.map((o, i) => (
        <li key={o.id} className="cash-rise flex items-center gap-3 px-4 py-3" style={{ ["--i" as string]: Math.min(i, 8) }}>
          <span aria-hidden className={`flex size-10 shrink-0 items-center justify-center rounded-2xl border ${o.type === "IN" ? "border-emerald-300/30 bg-emerald-500/20 text-[#b7f5d3]" : "border-rose-300/30 bg-rose-500/20 text-[#ffc9c4]"}`}>
            {o.type === "IN" ? <ArrowDownCircle className="size-5" /> : <ArrowUpCircle className="size-5" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{o.description || cash.categoryLabel(o.category)}</p>
            <p className="text-xs text-muted">{o.number} • {fmtDateTime(o.createdAt)} • {cash.METHODS[o.method] ?? o.method} • {cash.categoryLabel(o.category)} • {o.createdByName}</p>
            <p className="text-xs text-muted tabular-nums">Solde avant {fmtMoney(o.before, o.currency)} → après {fmtMoney(o.after, o.currency)}</p>
          </div>
          <p className={`shrink-0 font-semibold tabular-nums ${o.type === "IN" ? "text-[#b7f5d3]" : "text-[#ffc9c4]"}`}><span className="sr-only">{o.type === "IN" ? "Entrée de " : "Sortie de "}</span>{o.type === "IN" ? "+" : "−"}{fmtMoney(o.amount, o.currency)}</p>
          {o.correction ? <Badge tone="gray">Corrigée ({o.correction.number})</Badge> : canFix && o.type === "IN" && cash.CATEGORIES.IN[o.category] && <CorrectOperationButton id={o.id} number={o.number} />}
        </li>
      ))}
    </ul>
  );
}

async function Transfers({ actor, register }: { actor: Actor; register: CashRegister }) {
  const ts = await cash.listTransfers(actor, register === "MAIN" ? {} : { register });
  const canConfirm = register === "MAIN" && cash.canUseRegister(actor, "MAIN");
  if (ts.length === 0) return <EmptyState title={register === "MAIN" ? "Aucun versement reçu des petites caisses." : "Aucun versement envoyé par cette caisse."} />;
  return (
    <ul className="space-y-3">{ts.map((t) => (
      <li key={t.id} className="glass rounded-3xl p-4">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-semibold">{t.number} — {cash.REGISTER_LABEL[t.fromRegister]} : {fmtMoney(t.amount, t.currency)}</p>
          {t.status === "PENDING" ? <Badge tone="amber">À confirmer</Badge> : t.difference && !t.difference.isZero() ? <Badge tone="red">Reçu {fmtMoney(t.receivedAmount ?? 0, t.currency)} (écart {fmtMoney(t.difference, t.currency)})</Badge> : <Badge tone="green">Reçu</Badge>}
        </div>
        <p className="mt-1 text-sm text-muted">Envoyé {fmtDateTime(t.sentAt)} par {t.sentByName}{t.confirmedAt && <> • reçu {fmtDateTime(t.confirmedAt)} par {t.confirmedByName}</>}{t.note && <> • {t.note}</>}</p>
        {t.status === "PENDING" && canConfirm && <div className="mt-3"><ConfirmTransferForm id={t.id} number={t.number} amount={t.amount.toString()} currency={t.currency} /></div>}
      </li>))}</ul>
  );
}

async function Sessions({ actor, register, href }: { actor: Actor; register: CashRegister; href: (p: Record<string, string | undefined>) => string }) {
  const ss = await cash.listSessions(actor, 50, register);
  if (ss.length === 0) return <EmptyState title="Aucune session de caisse pour le moment." />;
  return (
    <ul className="space-y-3">{ss.map((s, i) => {
      const diff = s.difference ? Number(s.difference) : 0;
      return (
        <li key={s.id} className="glass cash-rise rounded-3xl p-4" style={{ ["--i" as string]: Math.min(i, 8) }}>
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold">Session {s.currency} — {fmtDateTime(s.openedAt)}</p>
            {s.closedAt ? <Badge tone={Math.abs(diff) < 0.01 ? "green" : "red"}>{Math.abs(diff) < 0.01 ? "Clôturée sans écart" : `Écart ${diff > 0 ? "+" : ""}${fmtMoney(diff, s.currency)}`}</Badge> : <Badge tone="blue">Ouverte</Badge>}
            <Link href={href({ vue: "operations", session: s.id, devise: s.currency })} className="text-xs text-brand-300 underline">{s._count.operations} mouvement{s._count.operations > 1 ? "s" : ""} — voir le détail</Link>
          </div>
          <p className="mt-1 text-sm text-muted">Ouverte par {s.openedByName}{s.closedAt && <> • clôturée {fmtDateTime(s.closedAt)} par {s.closedByName}</>}</p>
          {s.closedAt && (
            <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-5">
              {[["Fond", s.openingFloat], ["Entrées", s.totalIn], ["Sorties", s.totalOut], ["Attendu", s.expectedAmount], ["Compté", s.countedAmount]].map(([l, v]) => (
                <div key={String(l)} className="rounded-xl border border-white/10 bg-white/5 px-3 py-2"><dt className="text-xs text-muted">{String(l)}</dt><dd className="font-semibold tabular-nums">{fmtMoney(String(v ?? 0), s.currency)}</dd></div>
              ))}
            </dl>
          )}
          {Array.isArray(s.denominations) && s.denominations.length > 0 && (
            <details className="mt-2 text-sm"><summary className="cursor-pointer text-brand-300">Billetage</summary>
              <ul className="mt-2 grid grid-cols-2 gap-1 sm:grid-cols-4">{(s.denominations as { denomination: number; count: number }[]).map((d) => (
                <li key={d.denomination} className="tabular-nums">{d.denomination.toLocaleString("fr-FR")} × {d.count} = {fmtMoney(d.denomination * d.count, s.currency)}</li>))}</ul>
            </details>
          )}
          {s.notes && <p className="mt-2 text-sm text-ink/85">Observation : {s.notes}</p>}
        </li>);
    })}</ul>
  );
}

async function Invoices({ actor, toInvoice, q, statut, vue, devise }: { actor: Actor; toInvoice: Awaited<ReturnType<typeof patientsToInvoice>>; q?: string; statut?: string; vue?: string; devise?: string }) {
  const { start, end } = todayBounds();
  const [invoices, today] = await Promise.all([
    listInvoices(actor, { status: (statut as InvoiceStatus) || "open", q }),
    can(actor, "cash", "view") ? cashJournal(actor, start, end, can(actor, "finance", "view") ? undefined : actor.userId) : null,
  ]);
  return (<>
    {today && <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard label="Encaissé aujourd'hui (USD)" value={fmtMoney(today.totals.USD ?? 0, "USD")} tone="green" />
      <StatCard label="Encaissé aujourd'hui (CDF)" value={fmtMoney(today.totals.CDF ?? 0, "CDF")} tone="green" />
      <StatCard label="Paiements aujourd'hui" value={today.payments.length} />
      <StatCard label="Patients à facturer" value={toInvoice.length} tone="amber" />
    </div>}
    {toInvoice.length > 0 && <Card className="mb-5">
      <h2 className="mb-3 text-lg font-semibold">Prestations à facturer</h2>
      <ul className="divide-y divide-white/10">{toInvoice.map((p) => (
        <li key={p.id} className="flex flex-wrap items-center gap-3 py-3">
          <span className="min-w-0 flex-1"><Link href={`/patients/${p.id}`} className="font-semibold hover:underline">{displayName(p)}</Link><span className="block text-sm text-muted">{p.patientNumber} · {p.lines} prestation{p.lines > 1 ? "s" : ""} non facturée{p.lines > 1 ? "s" : ""}</span></span>
          <CreateInvoice patientId={p.id} />
        </li>))}</ul>
    </Card>}
    <form className="mb-4 flex flex-wrap gap-2" role="search">
      {vue && <input type="hidden" name="vue" value={vue} />}{devise && <input type="hidden" name="devise" value={devise} />}
      <input name="q" defaultValue={q} placeholder="N° de facture, patient, dossier" className="field max-w-sm" aria-label="Rechercher une facture" />
      <select name="statut" defaultValue={statut ?? ""} className="field !w-auto" aria-label="Statut"><option value="">À régler</option>{Object.entries(INVOICE_STATUS).filter(([k]) => k !== "DRAFT").map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <button className={buttonClass("secondary")}>Afficher</button>
    </form>
    {invoices.length === 0 ? <EmptyState title="Aucune facture." /> : (
      <ul className="space-y-3">{invoices.map((i) => (
        <li key={i.id}><Link href={`/caisse/factures/${i.id}`} className="glass flex flex-wrap items-center gap-3 rounded-2xl p-4 hover:border-white/35">
          <div className="min-w-0 flex-1"><p className="flex flex-wrap items-center gap-2 font-semibold">{i.number} — {i.patient ? displayName(i.patient) : i.sale?.customerName ?? "Vente pharmacie"}
            <Badge tone={i.status === "PAID" ? "green" : i.status === "CANCELLED" ? "red" : "amber"}>{INVOICE_STATUS[i.status]}</Badge>
            {i.creditRequests.some((c) => c.status === "PENDING") && <Badge tone="blue">Crédit demandé</Badge>}{i.creditRequests.some((c) => c.status === "APPROVED") && <Badge tone="blue">Crédit approuvé</Badge>}</p>
            <p className="text-sm text-muted">{fmtDateTime(i.issuedAt)} · total {fmtMoney(i.total, i.currency)} · reste {fmtMoney(i.total.sub(i.amountPaid), i.currency)}</p></div>
        </Link></li>))}</ul>
    )}
  </>);
}
