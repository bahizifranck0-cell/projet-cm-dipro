import Link from "next/link";
import { Baby, Building2, Files, HeartPulse, IdCard, KeyRound, Palette, RotateCcw, ScrollText, Settings, ShieldCheck, Tags, Users } from "lucide-react";
import { requireActor } from "@/server/auth/current";
import { settingsFor } from "@/components/nav";
import { PageHeader } from "@/components/ui/card";

// Un seul point d'entrée pour le compte personnel et les modules d'administration (chacun expliqué en une phrase).
export const metadata = { title: "Paramètres" };
const ICONS = { Baby, Building2, Files, HeartPulse, IdCard, KeyRound, Palette, RotateCcw, ScrollText, Settings, ShieldCheck, Tags, Users } as const;

export default async function Page() {
  const actor = await requireActor();
  const groups = settingsFor(actor);
  return (<div className="space-y-6">
    <PageHeader title="Paramètres" subtitle="Votre compte et les réglages de CMDI Pro" />
    {groups.map((g) => (
      <section key={g.title} aria-labelledby={`g-${g.title}`}>
        <h2 id={`g-${g.title}`} className="mb-2 px-1 text-xs font-semibold tracking-wider text-muted uppercase">{g.title}</h2>
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{g.items.map((i) => {
          const Icon = ICONS[i.icon as keyof typeof ICONS] ?? Settings;
          return (<li key={i.href}>
            <Link href={i.href} className="glass flex h-full items-start gap-3 rounded-2xl p-4 hover:border-white/35 hover:bg-white/10">
              <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-white/20 bg-white/10"><Icon className="size-5" /></span>
              <span className="min-w-0"><span className="block font-semibold">{i.label}</span><span className="mt-1 block text-sm text-muted">{i.description}</span></span>
            </Link>
          </li>);
        })}</ul>
      </section>))}
  </div>);
}
