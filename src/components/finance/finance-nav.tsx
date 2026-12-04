// Finance = centre de supervision du Directeur : il approuve ; la caisse exécute ; les rapports centralisent.
import Link from "next/link";
import { CheckCheck, ClipboardCheck, HandCoins, History, LayoutDashboard, Settings } from "lucide-react";

export type FinanceSpace = "tableau" | "approbations" | "depenses" | "credits" | "historique" | "parametres";
const SPACES = [
  { key: "tableau", href: "/finance", label: "Tableau de bord financier", Icon: LayoutDashboard },
  { key: "approbations", href: "/finance/approbations", label: "Approbations en attente", Icon: ClipboardCheck },
  { key: "depenses", href: "/finance/depenses", label: "Validation des dépenses", Icon: CheckCheck },
  { key: "credits", href: "/finance/credits", label: "Validation des crédits et dettes", Icon: HandCoins },
  { key: "historique", href: "/finance/historique", label: "Historique des décisions", Icon: History },
  { key: "parametres", href: "/finance/parametres", label: "Paramètres financiers", Icon: Settings },
] as const;

export function FinanceNav({ current, pending }: { current: FinanceSpace; pending?: number }) {
  return (
    <nav aria-label="Sous-modules Finance" tabIndex={0} className="mb-5 flex gap-1 overflow-x-auto rounded-2xl border border-white/15 bg-white/5 p-1">
      {SPACES.map(({ key, href, label, Icon }) => (
        <Link key={key} href={href} aria-current={current === key ? "page" : undefined}
          className={`flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium ${current === key ? "bg-white/15 text-white" : "text-ink/85 hover:bg-white/8"}`}>
          <Icon className="size-4" aria-hidden />{label}{key === "approbations" && pending ? <span className="rounded-full bg-amber-400/25 px-2 text-xs tabular-nums">{pending}</span> : null}
        </Link>
      ))}
    </nav>
  );
}
