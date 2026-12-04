// Filtres de Rapports › Caisses, communs à la page et à l'export : période, caisse, devise, utilisateur, catégorie.
import type { CashRegister, Currency } from "@prisma/client";
import { REGISTERS } from "@/server/services/cash";
import { parseFilter } from "../filters";

export type CaisseSearch = { du?: string; au?: string; caisse?: string; devise?: string; utilisateur?: string; categorie?: string; periode?: string };
export function parseCaisse(sp: CaisseSearch) {
  const today = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
  // Raccourcis : rapport journalier (aujourd'hui) ou mensuel (mois en cours).
  const pre = sp.periode === "jour" ? { du: today, au: today } : sp.periode === "mois" ? { du: `${today.slice(0, 7)}-01`, au: today } : { du: sp.du, au: sp.au };
  const base = parseFilter(pre);
  const register = REGISTERS.includes(sp.caisse as CashRegister) ? (sp.caisse as CashRegister) : undefined;
  const currency = sp.devise === "USD" || sp.devise === "CDF" ? (sp.devise as Currency) : undefined;
  return { du: base.du, au: base.au, f: { from: base.from, to: base.to, register, currency, createdById: sp.utilisateur || undefined, category: sp.categorie || undefined } };
}
export function caisseQuery(p: ReturnType<typeof parseCaisse>) {
  const q = new URLSearchParams({ du: p.du, au: p.au });
  if (p.f.register) q.set("caisse", p.f.register);
  if (p.f.currency) q.set("devise", p.f.currency);
  if (p.f.createdById) q.set("utilisateur", p.f.createdById);
  if (p.f.category) q.set("categorie", p.f.category);
  return q.toString();
}
