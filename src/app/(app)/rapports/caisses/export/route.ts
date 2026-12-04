// Export Excel (CSV UTF-8, séparateur « ; ») du journal consolidé des caisses, avec les filtres de la page.
import { getActor } from "@/server/auth/current";
import { can, ForbiddenError } from "@/server/auth/actor";
import { audit } from "@/server/services/audit";
import { cashOverview, categoryLabel, REGISTER_LABEL } from "@/server/services/cash";
import { parseCaisse } from "../params";

const cell = (v: string) => (/[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
export async function GET(req: Request) {
  const actor = await getActor();
  if (!actor || actor.mustChangePassword) return new Response("Non authentifié", { status: 401 });
  if (!can(actor, "reports", "export") && !can(actor, "finance", "export") && !can(actor, "cash", "export")) return new Response("Accès refusé", { status: 403 });
  const url = new URL(req.url);
  const p = parseCaisse(Object.fromEntries(url.searchParams));
  try {
    const { ops } = await cashOverview(actor, { ...p.f, take: 5000 });
    const head = ["Référence", "Date", "Caisse", "Devise", "Sens", "Catégorie", "Montant", "Mode", "Motif", "Utilisateur"];
    const rows = ops.map((o) => [o.number, o.createdAt.toISOString().replace("T", " ").slice(0, 16), REGISTER_LABEL[o.register], o.currency, o.type === "IN" ? "Entrée" : "Sortie", categoryLabel(o.category), (o.type === "IN" ? "" : "-") + o.amount.toFixed(2).replace(".", ","), o.method, o.description ?? "", o.createdByName]);
    await audit(actor, { action: "EXPORT", module: "reports", entityType: "CashJournal", details: { du: p.du, au: p.au, lignes: rows.length } });
    const csv = "﻿" + [head, ...rows].map((r) => r.map((x) => cell(String(x))).join(";")).join("\r\n");
    return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="journal-caisses-${p.du}-${p.au}.csv"`, "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof ForbiddenError) return new Response("Accès refusé", { status: 403 });
    throw e;
  }
}
