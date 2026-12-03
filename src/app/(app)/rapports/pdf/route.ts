// Zone « Générer et exporter » : un seul PDF consolidé pour les catégories choisies, selon les droits du rôle.
import { getActor } from "@/server/auth/current";
import { ForbiddenError, ValidationError } from "@/server/auth/actor";
import { hubPdf } from "@/server/services/report-hub";
import { hubQuery, parseHub } from "../hub-params";

export async function GET(req: Request) {
  const actor = await getActor();
  if (!actor || actor.mustChangePassword) return new Response("Non authentifié", { status: 401 });
  const url = new URL(req.url);
  const sp: Record<string, string | string[]> = {};
  for (const k of new Set(url.searchParams.keys())) { const v = url.searchParams.getAll(k); sp[k] = v.length > 1 ? v : v[0]; }
  const p = await parseHub(sp);
  try {
    const { pdf, number } = await hubPdf(actor, p.cats, p.f);
    return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${number}.pdf"`, "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof ForbiddenError) return new Response("Accès refusé : ce rapport n'appartient pas à votre service.", { status: 403 });
    if (e instanceof ValidationError) {
      // Retour à la zone d'export avec le message, sans perdre les choix faits.
      const back = `/rapports?${hubQuery(p, { vue: "exporter", apercu: "1", cat: p.cats, patient: p.patientNumber || undefined, entreprise: p.f.companyId, detail: p.f.detail ? "1" : undefined })}`;
      return Response.redirect(new URL(back, url), 303);
    }
    throw e;
  }
}
