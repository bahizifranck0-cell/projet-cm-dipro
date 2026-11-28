import Link from "next/link";
import { BarChart3, Clock } from "lucide-react";
import { requireActor } from "@/server/auth/current";
import { can } from "@/server/auth/actor";
import { navFor } from "@/components/nav";
import { db } from "@/server/db";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button-class";
import { roleDashboard } from "@/server/services/dashboard";

function greeting() {
  const h = Number(new Intl.DateTimeFormat("fr-FR", { hour: "numeric", hour12: false, timeZone: "Africa/Lubumbashi" }).format(new Date()));
  return h >= 18 || h < 4 ? "Bonsoir" : "Bonjour";
}

/** §10 : chaque utilisateur arrive sur le tableau de bord de son service, construit uniquement avec les données de son rôle. */
export default async function Dashboard() {
  const actor = await requireActor();
  const shortcuts = navFor(actor).filter((i) => i.href !== "/" && i.href !== "/notifications");
  const sections = await roleDashboard(actor);
  const director = can(actor, "expenses", "validate") && can(actor, "reports", "view") && can(actor, "finance", "view");
  const pending = can(actor, "expenses", "validate") ? (await db.expense.count({ where: { status: "SUBMITTED" } })) + (can(actor, "credit", "validate") ? await db.creditRequest.count({ where: { status: "PENDING" } }) : 0) : 0;
  return (
    <>
      <PageHeader title={`${greeting()}, ${actor.displayName}`} subtitle={actor.roleName}
        actions={director && <Link href="/direction" className={buttonClass()}><BarChart3 className="size-4" />Tableau de bord du directeur</Link>} />
      {pending > 0 && <Link href="/direction" className="mb-5 flex items-center gap-2 rounded-2xl border border-warning/50 bg-warning/15 p-4 text-sm font-semibold hover:bg-warning/25"><Clock className="size-4" aria-hidden />{pending} décision{pending > 1 ? "s" : ""} en attente (dépenses, sorties sans paiement)</Link>}
      {sections.map((sec) => (
        <section key={sec.key} aria-label={sec.title} className="mb-6">
          <h2 className="mb-2 px-1 text-xs font-semibold tracking-wider text-muted uppercase">{sec.title}</h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{sec.cards.map((c) => {
            const card = <><StatCard label={c.label} value={c.value} tone={c.tone} />{c.hint && <p className="mt-1 px-1 text-xs text-muted">{c.hint}</p>}</>;
            return c.href ? <Link key={c.label} href={c.href} className="block rounded-2xl focus-visible:outline-2">{card}</Link> : <div key={c.label}>{card}</div>;
          })}</div>
          {sec.items && sec.items.length > 0 && <ul className="glass mt-3 divide-y divide-white/10 rounded-2xl text-sm">{sec.items.map((it) => <li key={it.text}>{it.href ? <Link href={it.href} className={`block p-3 hover:bg-white/5 ${it.tone === "red" ? "font-semibold text-[#ffd0d5]" : ""}`}>{it.text}</Link> : <span className="block p-3">{it.text}</span>}</li>)}</ul>}
        </section>
      ))}
      <Card>
        <h2 className="font-semibold">Accès rapides</h2>
        {shortcuts.length ? (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {shortcuts.map((s) => <Link key={s.href} href={s.href} className="rounded-xl border border-white/20 bg-white/6 px-4 py-3 text-sm font-medium hover:border-white/40 hover:bg-white/12">{s.label}</Link>)}
          </div>
        ) : <p className="mt-2 text-sm text-muted">Aucun module n&apos;est encore attribué à votre rôle. Contactez le Super Administrateur.</p>}
      </Card>
    </>
  );
}
