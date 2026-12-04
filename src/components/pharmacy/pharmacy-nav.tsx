// Pharmacie : trois espaces — Ordonnances, Boutique & Consommation, Stock.
import Link from "next/link";
import { ClipboardList, Package, ShoppingCart } from "lucide-react";
import type { Actor } from "@/server/auth/actor";
import { can } from "@/server/auth/actor";
import { canSell } from "@/server/services/pharmacy";

export type Space = "ordonnances" | "boutique" | "stock";
export function pharmacySpaces(actor: Actor) {
  return [
    ...(can(actor, "pharmacy", "view") ? [{ key: "ordonnances" as const, href: "/pharmacie/ordonnances", label: "Ordonnances", Icon: ClipboardList }] : []),
    ...(canSell(actor) ? [{ key: "boutique" as const, href: "/pharmacie/boutique", label: "Boutique & Consommation", Icon: ShoppingCart }] : []),
    ...(can(actor, "pharmacy", "view") ? [{ key: "stock" as const, href: "/pharmacie/stock", label: "Stock", Icon: Package }] : []),
  ];
}

export function PharmacyNav({ actor, current, counts = {} }: { actor: Actor; current: Space; counts?: Partial<Record<Space, number>> }) {
  return (
    <nav aria-label="Espaces de la pharmacie" tabIndex={0} className="mb-5 flex gap-1 overflow-x-auto rounded-2xl border border-white/15 bg-white/5 p-1">
      {pharmacySpaces(actor).map(({ key, href, label, Icon }) => (
        <Link key={key} href={href} aria-current={current === key ? "page" : undefined}
          className={`flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium ${current === key ? "bg-white/15 text-white" : "text-ink/85 hover:bg-white/8"}`}>
          <Icon className="size-4" aria-hidden />{label}{counts[key] ? <span className="rounded-full bg-white/10 px-2 text-xs tabular-nums">{counts[key]}</span> : null}
        </Link>
      ))}
    </nav>
  );
}
