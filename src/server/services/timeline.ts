// Cahier du patient (cahier des charges §9) : fil chronologique de tout ce qui arrive au patient.
// - Écrit UNIQUEMENT par le serveur, dans la même transaction que l'action (jamais à la main).
// - Jamais modifié ni supprimé (trigger SQL) ; une correction ajoute une entrée qui renvoie à l'ancienne.
// - Chaque rôle ne lit que les types d'entrées autorisés (la caisse voit les paiements, pas les diagnostics).
import type { Prisma, TimelineAudience, TimelineType } from "@prisma/client";
import { db, type Tx } from "../db";
import { can, ForbiddenError, ValidationError, type Actor } from "../auth/actor";

export const TIMELINE_LABEL: Record<TimelineType, string> = {
  PATIENT: "Dossier", APPOINTMENT: "Rendez-vous", VISIT: "Visite", CONSULTATION: "Consultation", VITAL_SIGNS: "Constantes",
  PRESCRIPTION: "Ordonnance", DISPENSATION: "Délivrance", LAB: "Analyse", TRANSFUSION: "Transfusion", ADMISSION: "Admission",
  BED: "Lit", DISCHARGE: "Sortie", INVOICE: "Facture", PAYMENT: "Paiement", EXIT_AUTHORIZATION: "Sortie sans paiement",
  COVERAGE: "Prise en charge", CORRECTION: "Correction",
};

/** Public de chaque type : sert au filtrage par rôle. */
const AUDIENCE: Record<TimelineType, TimelineAudience> = {
  PATIENT: "ADMINISTRATIVE", APPOINTMENT: "ADMINISTRATIVE", VISIT: "ADMINISTRATIVE", ADMISSION: "ADMINISTRATIVE", BED: "ADMINISTRATIVE",
  DISCHARGE: "ADMINISTRATIVE", CONSULTATION: "MEDICAL", VITAL_SIGNS: "MEDICAL", PRESCRIPTION: "MEDICAL", DISPENSATION: "MEDICAL",
  LAB: "MEDICAL", TRANSFUSION: "MEDICAL", CORRECTION: "MEDICAL", INVOICE: "FINANCIAL", PAYMENT: "FINANCIAL",
  EXIT_AUTHORIZATION: "FINANCIAL", COVERAGE: "FINANCIAL",
};

export type TimelineInput = {
  patientId: string;
  type: TimelineType;
  /** Résumé d'une ligne. Pour les types non médicaux : jamais de diagnostic ni de résultat. */
  summary: string;
  refType: string;
  refId: string;
  actor?: Pick<Actor, "userId" | "roleName"> | null;
  department?: string | null;
  visitId?: string | null;
  admissionId?: string | null;
  correctsId?: string | null;
  at?: Date;
  /** Par défaut : public du type. MEDICAL pour une correction médicale, FINANCIAL pour une correction de paiement… */
  audience?: TimelineAudience;
};

/** Ajoute une entrée au cahier. À appeler avec le `tx` de l'action, pour que l'une n'existe pas sans l'autre. */
export async function addTimelineEntry(tx: Tx, e: TimelineInput) {
  const summary = e.summary.trim().slice(0, 300);
  if (!summary) throw new ValidationError("Le résumé du cahier est vide.");
  return tx.patientTimelineEntry.create({ data: {
    patientId: e.patientId, type: e.type, audience: e.audience ?? AUDIENCE[e.type], summary,
    department: e.department ?? null, authorId: e.actor?.userId ?? null, authorRole: e.actor?.roleName ?? null,
    visitId: e.visitId ?? null, admissionId: e.admissionId ?? null, refType: e.refType, refId: e.refId,
    correctsId: e.correctsId ?? null, ...(e.at ? { at: e.at } : {}),
  } });
}

/**
 * Types d'entrées lisibles par l'utilisateur (§6, §9).
 * - Médecin (consultations) : tout le médical + l'administratif.
 * - Laboratoire : analyses et transfusions, jamais les diagnostics.
 * - Pharmacie : ordonnances et délivrances (résumés sans diagnostic).
 * - Caisse, facturation, finance, crédits : le financier.
 * - Réception / patients / hospitalisation : l'administratif.
 * - Le Directeur général et le Super Administrateur lisent tout ; l'administrateur système ne lit pas le médical
 *   (rôle sans permission « consultations »).
 */
export function readableTypes(actor: Actor): TimelineType[] {
  if (actor.isSuperAdmin) return Object.keys(AUDIENCE) as TimelineType[];
  const out = new Set<TimelineType>();
  const add = (...t: TimelineType[]) => t.forEach((x) => out.add(x));
  const admin = (Object.keys(AUDIENCE) as TimelineType[]).filter((t) => AUDIENCE[t] === "ADMINISTRATIVE");
  if (can(actor, "patients", "view") || can(actor, "reception", "view") || can(actor, "hospitalization", "view") || can(actor, "appointments", "view")) add(...admin);
  if (can(actor, "consultations", "view")) add(...(Object.keys(AUDIENCE) as TimelineType[]).filter((t) => AUDIENCE[t] === "MEDICAL"), ...admin);
  if (can(actor, "laboratory", "view")) add("LAB", "TRANSFUSION");
  if (can(actor, "pharmacy", "view")) add("PRESCRIPTION", "DISPENSATION");
  if (can(actor, "cash", "view") || can(actor, "billing", "view") || can(actor, "finance", "view") || can(actor, "credit", "view"))
    add("INVOICE", "PAYMENT", "EXIT_AUTHORIZATION", "COVERAGE");
  return [...out];
}

/** Publics des corrections lisibles par l'utilisateur (une correction hérite du public de ce qu'elle corrige). */
export function correctionAudiences(actor: Actor): TimelineAudience[] {
  if (actor.isSuperAdmin) return ["MEDICAL", "FINANCIAL", "ADMINISTRATIVE"];
  const out: TimelineAudience[] = [];
  if (can(actor, "consultations", "view")) out.push("MEDICAL");
  if (can(actor, "cash", "view") || can(actor, "billing", "view") || can(actor, "finance", "view") || can(actor, "credit", "view")) out.push("FINANCIAL");
  if (can(actor, "patients", "view") || can(actor, "reception", "view") || can(actor, "hospitalization", "view")) out.push("ADMINISTRATIVE");
  return out;
}

/** Cahier d'un patient, du plus récent au plus ancien, filtré par rôle, période et types. */
export async function getTimeline(actor: Actor, patientId: string, f: { from?: Date; to?: Date; types?: TimelineType[]; take?: number } = {}) {
  const allowed = readableTypes(actor);
  if (allowed.length === 0) throw new ForbiddenError();
  const types = f.types?.length ? f.types.filter((t) => allowed.includes(t)) : allowed;
  // Une correction se lit selon son public : médicale pour le médecin, financière pour la caisse…
  const audiences = correctionAudiences(actor);
  const wantCorrections = !f.types?.length || f.types.includes("CORRECTION");
  const or: Prisma.PatientTimelineEntryWhereInput[] = [{ type: { in: types.filter((t) => t !== "CORRECTION") } }];
  if (wantCorrections && audiences.length) or.push({ type: "CORRECTION", audience: { in: audiences } });
  const where: Prisma.PatientTimelineEntryWhereInput = { patientId, OR: or, at: { gte: f.from, lt: f.to } };
  const entries = await db.patientTimelineEntry.findMany({ where, orderBy: [{ at: "desc" }, { createdAt: "desc" }], take: Math.min(f.take ?? 500, 2000) });
  const authors = await db.user.findMany({ where: { id: { in: [...new Set(entries.map((e) => e.authorId).filter(Boolean) as string[])] } }, select: { id: true, username: true, employee: { select: { firstName: true, lastName: true } } } });
  const name = Object.fromEntries(authors.map((u) => [u.id, u.employee ? `${u.employee.firstName} ${u.employee.lastName}` : u.username]));
  return entries.map((e) => ({ ...e, label: TIMELINE_LABEL[e.type], authorName: e.authorId ? name[e.authorId] ?? "—" : "Système" }));
}
