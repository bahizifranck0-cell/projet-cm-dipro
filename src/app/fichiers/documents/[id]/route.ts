import { getActor } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/actor";
import { readDocumentForStaff } from "@/server/services/documents";

const EXT: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx" };

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getActor();
  if (!actor || actor.mustChangePassword) return new Response("Non authentifié", { status: 401 });
  try {
    const r = await readDocumentForStaff(actor, (await params).id);
    if (!r) return new Response("Introuvable", { status: 404 });
    // Word / Excel : toujours en téléchargement ; PDF et images peuvent s'afficher dans la page.
    const dl = new URL(req.url).searchParams.has("telecharger") || !(r.doc.mimeType === "application/pdf" || r.doc.mimeType.startsWith("image/"));
    return new Response(new Uint8Array(r.data), { headers: {
      "Content-Type": r.doc.mimeType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `${dl ? "attachment" : "inline"}; filename="${r.doc.number}.${EXT[r.doc.mimeType] ?? "bin"}"`,
    } });
  } catch (e) {
    if (e instanceof ForbiddenError) return new Response("Accès refusé", { status: 403 });
    throw e;
  }
}
