// Banque de sang (cahier des charges §7) : poches par groupe sanguin avec péremption ;
// entrées (réception d'une poche) et sorties (transfusion à un patient, ou poche écartée) tracées.
// La transfusion est inscrite au cahier du patient ; une poche périmée ou incompatible n'est jamais transfusée.
import { z } from "zod";
import type { BloodComponent, BloodGroup } from "@prisma/client";
import { db } from "../db";
import { assertCan, can, ForbiddenError, ValidationError, type Actor } from "../auth/actor";
import { setCurrentUser } from "../context";
import { audit } from "./audit";
import { notifyPermission } from "./notifications";
import { BLOOD_GROUP, displayName } from "./patients";
import { opt, parse, req } from "./validation";
import { addTimelineEntry } from "./timeline";

export const BLOOD_COMPONENT: Record<BloodComponent, string> = { WHOLE_BLOOD: "Sang total", RED_CELLS: "Concentré de globules rouges", PLASMA: "Plasma", PLATELETS: "Plaquettes" };
const GROUPS = Object.keys(BLOOD_GROUP) as [BloodGroup, ...BloodGroup[]];
const abo = (g: BloodGroup) => g.split("_")[0] as "A" | "B" | "AB" | "O";
const rhNeg = (g: BloodGroup) => g.endsWith("_NEG");

/**
 * Compatibilité donneur → receveur.
 * Globules rouges : le receveur n'a pas d'anticorps contre les antigènes du donneur (O− donneur universel) ; Rh− reçoit Rh−.
 * Sang total : même groupe ABO et même Rh. Plasma et plaquettes : règle inverse sur l'ABO (AB donneur universel de plasma).
 */
export function compatible(component: BloodComponent, donor: BloodGroup, recipient: BloodGroup) {
  const d = abo(donor), r = abo(recipient);
  if (component === "WHOLE_BLOOD") return donor === recipient;
  if (component === "RED_CELLS") {
    const aboOk = d === "O" || d === r || r === "AB";
    return aboOk && (!rhNeg(recipient) || rhNeg(donor));
  }
  return d === "AB" || d === r || r === "O"; // plasma, plaquettes
}

const today = () => { const t = new Date(); t.setUTCHours(0, 0, 0, 0); return t; };
const date = (label: string) => z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, `${label} invalide.`).transform((v) => new Date(`${v}T00:00:00Z`));
const unitInput = z.object({
  number: req("Le numéro de la poche", 40), bloodGroup: z.enum(GROUPS, { message: "Groupe sanguin inconnu." }),
  component: z.enum(Object.keys(BLOOD_COMPONENT) as [BloodComponent, ...BloodComponent[]]).default("WHOLE_BLOOD"),
  volumeMl: z.union([z.literal("").transform(() => undefined), z.coerce.number().int().min(10, "Volume invalide.").max(2000, "Volume invalide.")]).optional(),
  collectedAt: z.union([z.literal("").transform(() => undefined), date("Date de prélèvement")]).optional(),
  expiryDate: date("Date de péremption"), source: opt(120),
});

const canRead = (a: Actor) => can(a, "laboratory", "view") || can(a, "hospitalization", "view");

/** Entrée : réception d'une poche. */
export async function receiveUnit(actor: Actor, raw: unknown) {
  assertCan(actor, "laboratory", "create");
  const d = parse(unitInput, raw);
  if (d.expiryDate < today()) throw new ValidationError("Cette poche est déjà périmée : elle ne peut pas entrer en stock.", "expiryDate");
  if (await db.bloodUnit.findUnique({ where: { number: d.number } })) throw new ValidationError("Une poche porte déjà ce numéro.", "number");
  const u = await db.bloodUnit.create({ data: { ...d, source: d.source ?? null, receivedById: actor.userId } });
  await audit(actor, { action: "BLOOD_IN", module: "laboratory", entityType: "BloodUnit", entityId: u.id, details: { summary: `Poche ${u.number} reçue : ${BLOOD_GROUP[u.bloodGroup]}, ${BLOOD_COMPONENT[u.component].toLowerCase()}, péremption ${d.expiryDate.toISOString().slice(0, 10)}` } });
  return u;
}

/** Sortie vers un patient : groupe du patient connu, poche compatible et non périmée ; inscrite au cahier. */
export async function transfuse(actor: Actor, unitId: string, raw: { patientId: string; note?: string }) {
  if (!can(actor, "laboratory", "update") && !can(actor, "hospitalization", "update")) throw new ForbiddenError();
  setCurrentUser(actor.userId);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "BloodUnit" WHERE id = ${unitId} FOR UPDATE`;
    const u = await tx.bloodUnit.findUnique({ where: { id: unitId } });
    if (!u) throw new ValidationError("Poche introuvable.");
    if (u.status !== "AVAILABLE") throw new ValidationError("Cette poche n'est plus disponible.");
    if (u.expiryDate < today()) throw new ValidationError("Poche périmée : elle ne peut pas être transfusée (écartez-la).");
    const p = await tx.patient.findUnique({ where: { id: raw.patientId } });
    if (!p) throw new ValidationError("Patient introuvable.", "patientId");
    if (!p.bloodGroup) throw new ValidationError("Groupe sanguin du patient inconnu : déterminez-le avant toute transfusion.", "patientId");
    if (!compatible(u.component, u.bloodGroup, p.bloodGroup))
      throw new ValidationError(`Incompatible : poche ${BLOOD_GROUP[u.bloodGroup]} (${BLOOD_COMPONENT[u.component].toLowerCase()}) pour un patient ${BLOOD_GROUP[p.bloodGroup]}.`, "patientId");
    const admission = await tx.admission.findFirst({ where: { patientId: p.id, status: "ACTIVE" } });
    const done = await tx.bloodUnit.update({ where: { id: u.id }, data: { status: "TRANSFUSED", patientId: p.id, admissionId: admission?.id ?? null, transfusedAt: new Date(), transfusedById: actor.userId, outReason: raw.note?.trim() || null } });
    await addTimelineEntry(tx, { patientId: p.id, type: "TRANSFUSION", summary: `Transfusion : poche ${u.number}, ${BLOOD_COMPONENT[u.component].toLowerCase()} ${BLOOD_GROUP[u.bloodGroup]}${u.volumeMl ? `, ${u.volumeMl} ml` : ""}${raw.note?.trim() ? ` — ${raw.note.trim().slice(0, 120)}` : ""}`, refType: "BloodUnit", refId: u.id, actor, admissionId: admission?.id ?? null, visitId: admission?.visitId ?? null, department: "Banque de sang" });
    // Facturation : seulement si l'hôpital a créé un tarif de transfusion (aucun prix inventé) — par sa référence
    // interne « TRANSFUSION » ou, à défaut, une prestation dont le libellé contient « transfusion »
    const tariff = await tx.tariffItem.findFirst({ where: { code: "TRANSFUSION", active: true } })
      ?? await tx.tariffItem.findFirst({ where: { active: true, category: { in: ["MEDICAL_SERVICE", "OTHER"] }, name: { contains: "transfusion", mode: "insensitive" } }, orderBy: { createdAt: "asc" } });
    if (tariff) await tx.charge.create({ data: { patientId: p.id, visitId: admission?.visitId ?? null, admissionId: admission?.id ?? null, source: "SERVICE", sourceId: u.id, tariffItemId: tariff.id, description: `${tariff.name} — poche ${u.number}`, quantity: 1, unitPrice: tariff.price, currency: tariff.currency, total: tariff.price, createdById: actor.userId } });
    await audit(actor, { action: "BLOOD_OUT", module: "laboratory", entityType: "BloodUnit", entityId: u.id, details: { summary: `Poche ${u.number} transfusée à ${displayName(p)} (${p.patientNumber})` } }, tx);
    return done;
  });
}

/** Sortie sans transfusion (périmée, abîmée, résultat de dépistage…) : motif obligatoire. */
export async function discardUnit(actor: Actor, unitId: string, reason: string) {
  assertCan(actor, "laboratory", "update");
  if (!reason?.trim()) throw new ValidationError("Le motif est obligatoire.", "reason");
  const u = await db.bloodUnit.findUnique({ where: { id: unitId } });
  if (!u || u.status !== "AVAILABLE") throw new ValidationError("Cette poche n'est plus disponible.");
  await db.bloodUnit.update({ where: { id: unitId }, data: { status: "DISCARDED", discardedAt: new Date(), discardedById: actor.userId, outReason: reason.trim() } });
  await audit(actor, { action: "BLOOD_DISCARD", module: "laboratory", entityType: "BloodUnit", entityId: unitId, details: { summary: `Poche ${u.number} écartée : ${reason.trim()}` } });
}

/** Stock disponible par groupe et produit ; poches à surveiller (péremption sous 3 jours, ou déjà périmées). */
export async function bloodStock(actor: Actor) {
  if (!canRead(actor)) throw new ForbiddenError();
  const units = await db.bloodUnit.findMany({ where: { status: "AVAILABLE" }, orderBy: [{ expiryDate: "asc" }, { receivedAt: "asc" }] });
  const soon = new Date(today().getTime() + 3 * 86400e3);
  const byGroup = GROUPS.map((g) => ({ group: g, label: BLOOD_GROUP[g], count: units.filter((u) => u.bloodGroup === g && u.expiryDate >= today()).length }));
  const watch = units.filter((u) => u.expiryDate <= soon);
  for (const u of watch) {
    const expired = u.expiryDate < today();
    await notifyPermission("laboratory", "update", { module: "laboratory", type: "BLOOD_EXPIRY", title: `${expired ? "Poche périmée" : "Poche à utiliser vite"} : ${u.number}`, body: `${BLOOD_GROUP[u.bloodGroup]} — ${BLOOD_COMPONENT[u.component]} — ${u.expiryDate.toISOString().slice(0, 10)}`, entityType: "BloodUnit", entityId: u.id, link: "/laboratoire/banque-de-sang", dedupeKey: `blood-exp:${u.id}:${expired ? "x" : "3"}` }, db, undefined);
  }
  return { units, byGroup, watch };
}

export async function bloodHistory(actor: Actor, take = 100) {
  if (!canRead(actor)) throw new ForbiddenError();
  return db.bloodUnit.findMany({ where: { status: { not: "AVAILABLE" } }, orderBy: { updatedAt: "desc" }, take: Math.min(take, 500), include: { patient: true } });
}
