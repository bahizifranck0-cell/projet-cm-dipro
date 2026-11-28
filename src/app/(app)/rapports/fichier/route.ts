// Téléchargement d'un rapport du §11 en PDF ou en CSV (même contenu), selon les droits du rôle.
import { getActor } from "@/server/auth/current";
import { ForbiddenError, ValidationError } from "@/server/auth/actor";
import { reportCsv, reportPdf, REPORTS } from "@/server/services/report-catalog";
import { REGISTERS } from "@/server/services/cash";
import { db } from "@/server/db";
import { parseFilter } from "../filters";

export async function GET(req: Request) {
  const actor = await getActor();
  if (!actor || actor.mustChangePassword) return new Response("Non authentifié", { status: 401 });
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const key = sp.type ?? "";
  if (!REPORTS[key]) return new Response("Rapport inconnu", { status: 404 });
  const f = parseFilter(sp);
  const register = REGISTERS.find((r) => r === sp.caisse);
  let patientId: string | undefined;
  if (sp.patient) patientId = (await db.patient.findFirst({ where: { OR: [{ id: sp.patient }, { patientNumber: sp.patient.trim().toUpperCase() }] }, select: { id: true } }))?.id ?? "introuvable";
  const p = { from: f.from, to: f.to, register, companyId: sp.entreprise || undefined, patientId };
  const name = `${key}-${f.du}-${f.au}`;
  try {
    if (sp.format === "csv") {
      const csv = await reportCsv(actor, key, p);
      return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"`, "Cache-Control": "private, no-store" } });
    }
    const { pdf, number } = await reportPdf(actor, key, p);
    return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${number}.pdf"`, "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof ForbiddenError) return new Response("Accès refusé : ce rapport n'appartient pas à votre service.", { status: 403 });
    if (e instanceof ValidationError) return new Response(e.message, { status: 400 });
    throw e;
  }
}
