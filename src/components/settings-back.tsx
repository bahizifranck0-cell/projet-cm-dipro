"use client";
// Retour vers la page « Paramètres » depuis chacun de ses modules.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft } from "lucide-react";

export function SettingsBack({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const deep = path.split("/").filter(Boolean).length > (path.startsWith("/utilisateurs") ? 1 : 2); // ex. /utilisateurs/123 : le module a son propre retour
  return (<>
    {path !== "/parametres" && !deep && <Link href="/parametres" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft className="size-4" />Paramètres</Link>}
    {children}
  </>);
}
