import { z } from "zod";
import { Prisma, type AllergySeverity, type BloodGroup } from "@prisma/client";
import { db, type Tx } from "../db";
import { assertCan, can, ForbiddenError, ValidationError, type Actor } from "../auth/actor";
import { normalizeName, phoneDigits } from "@/lib/normalize";
import { audit } from "./audit";
import { getSetting } from "./settings";
import { nextNumber } from "./sequences";
import { opt, parse, req } from "./validation";
import { addTimelineEntry } from "./timeline";
import { setCurrentUser } from "../context";

const dateStr = z.string().trim().optional().transform((v, ctx) => {
  if (!v) return undefined;
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || !/^\d{4}-\d{2}-\d{2}$/.test(v)) { ctx.addIssue({ code: "custom", message: "Date de naissance invalide." }); return z.NEVER; }
  if (d > new Date()) { ctx.addIssue({ code: "custom", message: "La date de naissance ne peut pas être dans le futur." }); return z.NEVER; }
  if (d.getUTCFullYear() < 1900) { ctx.addIssue({ code: "custom", message: "Date de naissance invalide." }); return z.NEVER; }
  return d;
});

// Informations administratives uniquement (le secrétariat ne saisit rien de médical ni de financier).
export const patientInput = z.object({
  lastName: req("Le nom", 60),
  postName: opt(60),
  firstName: req("Le prénom", 60),
  sex: z.enum(["F", "M"]).optional().or(z.literal("").transform(() => undefined)),
  birthDate: dateStr,
  phone: opt(30).refine((v) => !v || /^[+\d\s().-]{6,30}$/.test(v), "Numéro de téléphone invalide."),
  address: opt(200),
});
export type PatientInput = z.input<typeof patientInput>;

function searchFields(d: { lastName: string; postName?: string | null; firstName: string; phone?: string | null }) {
  return { searchName: normalizeName(d.lastName, d.postName, d.firstName), phoneDigits: phoneDigits(d.phone) };
}

async function formatNumber(): Promise<string> {
  const [prefix, padding, withYear] = await Promise.all([getSetting("patients.numberPrefix"), getSetting("patients.numberPadding"), getSetting("patients.numberWithYear")]);
  const year = new Date().getUTCFullYear();
  const key = withYear ? `PAT-${year}` : "PAT";
  const n = String(await nextNumber(key)).padStart(padding, "0");
  return withYear ? `${prefix}-${year}-${n}` : `${prefix}-${n}`;
}

export type DuplicateCandidate = { id: string; patientNumber: string; name: string; phone: string | null; birthDate: Date | null; reasons: string[] };

/**
 * Dossiers qui pourraient être la même personne :
 * même téléphone, même nom complet (dans n'importe quel ordre), ou même nom + prénom avec même date de naissance.
 */
export async function findPossibleDuplicates(actor: Actor, raw: PatientInput, excludeId?: string): Promise<DuplicateCandidate[]> {
  assertCan(actor, "patients", "view");
  const d = parse(patientInput, raw);
  const { phoneDigits: ph } = searchFields(d);
  const tokens = normalizeName(d.lastName, d.postName, d.firstName).split(" ").filter((t) => t.length >= 2);
  const ln = normalizeName(d.lastName), fn = normalizeName(d.firstName);

  const or: Prisma.PatientWhereInput[] = [];
  if (ph) or.push({ phoneDigits: ph });
  if (tokens.length) or.push({ AND: tokens.map((t) => ({ searchName: { contains: t } })) });
  if (ln && fn) or.push({ AND: [{ searchName: { contains: ln } }, { searchName: { contains: fn } }] });
  if (!or.length) return [];
  const rows = await db.patient.findMany({ where: { OR: or, ...(excludeId ? { id: { not: excludeId } } : {}) }, take: 10, orderBy: { createdAt: "desc" } });

  return rows.map((p) => {
    const reasons: string[] = [];
    if (ph && p.phoneDigits === ph) reasons.push("même téléphone");
    const words = new Set(p.searchName.split(" "));
    if (tokens.length && tokens.every((t) => words.has(t))) reasons.push("même nom complet");
    else if (words.has(ln) && words.has(fn)) reasons.push("même nom et prénom");
    if (d.birthDate && p.birthDate && p.birthDate.getTime() === d.birthDate.getTime()) reasons.push("même date de naissance");
    return { id: p.id, patientNumber: p.patientNumber, name: displayName(p), phone: p.phone, birthDate: p.birthDate, reasons };
  }).filter((c) => c.reasons.length > 0);
}

/**
 * Crée un dossier. Si des doublons possibles existent, la création est refusée
 * tant que l'utilisateur n'a pas confirmé qu'il s'agit d'une autre personne.
 */
export async function createPatient(actor: Actor, raw: PatientInput, opts: { confirmedNotDuplicate?: boolean } = {}) {
  assertCan(actor, "patients", "create");
  const d = parse(patientInput, raw);
  const dups = await findPossibleDuplicates(actor, raw);
  if (dups.length && !opts.confirmedNotDuplicate) return { created: false as const, duplicates: dups };

  const patientNumber = await formatNumber();
  const patient = await db.$transaction(async (tx) => {
    const p = await tx.patient.create({ data: { ...d, ...searchFields(d), patientNumber, createdById: actor.userId } });
    await addTimelineEntry(tx, { patientId: p.id, type: "PATIENT", summary: `Dossier créé (${p.patientNumber})`, refType: "Patient", refId: p.id, actor, department: "Réception" });
    await audit(actor, {
      action: "CREATE", module: "patients", entityType: "Patient", entityId: p.id,
      details: { patientNumber: p.patientNumber, duplicatesOverridden: dups.map((x) => x.patientNumber) },
    }, tx);
    return p;
  });
  return { created: true as const, patient };
}

export async function updatePatient(actor: Actor, id: string, raw: PatientInput) {
  assertCan(actor, "patients", "update");
  const d = parse(patientInput, raw);
  const before = await db.patient.findUnique({ where: { id } });
  if (!before) throw new ValidationError("Dossier introuvable.");
  return db.$transaction(async (tx) => {
    const after = await tx.patient.update({ where: { id }, data: { // un champ vidé dans le formulaire est effacé
      lastName: d.lastName, firstName: d.firstName, postName: d.postName ?? null, sex: d.sex ?? null,
      birthDate: d.birthDate ?? null, phone: d.phone ?? null, address: d.address ?? null, ...searchFields(d) } });
    const keys = ["lastName", "postName", "firstName", "sex", "birthDate", "phone", "address"] as const;
    const changes = Object.fromEntries(keys.filter((k) => String(before[k] ?? "") !== String(after[k] ?? "")).map((k) => [k, { before: before[k] ?? null, after: after[k] ?? null }]));
    if (Object.keys(changes).length) {
      await audit(actor, { action: "UPDATE", module: "patients", entityType: "Patient", entityId: id, details: JSON.parse(JSON.stringify(changes)) }, tx);
      await addTimelineEntry(tx, { patientId: id, type: "PATIENT", summary: `Dossier modifié : ${Object.keys(changes).map((k) => FIELD_LABEL[k] ?? k).join(", ")}`, refType: "Patient", refId: id, actor });
    }
    return after;
  });
}

/** Recherche par numéro de dossier, téléphone ou nom (mots dans n'importe quel ordre, sans accents). */
export async function searchPatients(actor: Actor, q: string, take = 30, opts: { includeArchived?: boolean } = {}) {
  assertCan(actor, "patients", "view");
  const term = q.trim();
  const active: Prisma.PatientWhereInput = opts.includeArchived ? {} : { archivedAt: null };
  if (!term) return db.patient.findMany({ where: active, orderBy: { createdAt: "desc" }, take, include: openVisitInclude });
  const or: Prisma.PatientWhereInput[] = [{ patientNumber: { equals: term.toUpperCase() } }, { patientNumber: { contains: term.toUpperCase() } }];
  const ph = term.replace(/\D/g, "");
  if (ph.length >= 4) or.push({ phoneDigits: { contains: ph.length >= 9 ? ph.slice(-9) : ph } });
  const tokens = normalizeName(term).split(" ").filter(Boolean);
  if (tokens.length) or.push({ AND: tokens.map((t) => ({ searchName: { contains: t } })) });
  return db.patient.findMany({ where: { OR: or, ...active }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take, include: openVisitInclude });
}

const OPEN = ["WAITING", "ORIENTED", "IN_CONSULTATION", "ADMITTED"] as const;
const openVisitInclude = { visits: { where: { status: { in: [...OPEN] } }, take: 1 } } satisfies Prisma.PatientInclude;

export async function getPatientRecord(actor: Actor, id: string) {
  assertCan(actor, "patients", "view");
  const patient = await db.patient.findUnique({
    where: { id },
    include: {
      visits: { orderBy: { arrivedAt: "desc" }, take: 50, include: { orientedToDepartment: true, orientedToDoctor: { select: { firstName: true, lastName: true } } } },
    },
  });
  if (!patient) return null;
  const creator = patient.createdById ? await db.user.findUnique({ where: { id: patient.createdById }, select: { username: true } }) : null;
  return { patient, creator: creator?.username ?? null };
}

export function displayName(p: { lastName: string; postName?: string | null; firstName: string }) {
  return [p.lastName.toUpperCase(), p.postName?.toUpperCase(), p.firstName].filter(Boolean).join(" ");
}

export function ageFrom(birth: Date | null, now = new Date()) {
  if (!birth) return null;
  let a = now.getUTCFullYear() - birth.getUTCFullYear();
  const m = now.getUTCMonth() - birth.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < birth.getUTCDate())) a--;
  return a;
}

const FIELD_LABEL: Record<string, string> = { lastName: "nom", postName: "post-nom", firstName: "prénom", sex: "sexe", birthDate: "date de naissance", phone: "téléphone", address: "adresse" };

// ── Groupe sanguin, allergies, archivage (§7) ──

export const BLOOD_GROUP: Record<BloodGroup, string> = { A_POS: "A+", A_NEG: "A−", B_POS: "B+", B_NEG: "B−", AB_POS: "AB+", AB_NEG: "AB−", O_POS: "O+", O_NEG: "O−" };
export const ALLERGY_SEVERITY: Record<AllergySeverity, string> = { MILD: "légère", MODERATE: "modérée", SEVERE: "sévère" };

/** Groupe sanguin et allergies : saisis à l'accueil (déclaration), par le médecin ou par le laboratoire. */
function assertCanEditSafety(actor: Actor) {
  if (!(can(actor, "patients", "update") || can(actor, "consultations", "create") || can(actor, "laboratory", "update"))) throw new ForbiddenError();
  setCurrentUser(actor.userId);
}

export async function setBloodGroup(actor: Actor, patientId: string, raw: string) {
  assertCanEditSafety(actor);
  const group = parse(z.enum(Object.keys(BLOOD_GROUP) as [BloodGroup, ...BloodGroup[]], { message: "Groupe sanguin inconnu." }), raw);
  return db.$transaction(async (tx) => {
    const before = await tx.patient.findUniqueOrThrow({ where: { id: patientId } });
    if (before.bloodGroup === group) return before;
    const p = await tx.patient.update({ where: { id: patientId }, data: { bloodGroup: group } });
    await addTimelineEntry(tx, { patientId, type: "PATIENT", summary: before.bloodGroup ? `Groupe sanguin corrigé : ${BLOOD_GROUP[before.bloodGroup]} → ${BLOOD_GROUP[group]}` : `Groupe sanguin : ${BLOOD_GROUP[group]}`, refType: "Patient", refId: patientId, actor });
    await audit(actor, { action: "BLOOD_GROUP", module: "patients", entityType: "Patient", entityId: patientId, details: { before: before.bloodGroup, after: group } }, tx);
    return p;
  });
}

const allergyInput = z.object({ substance: req("La substance", 120), reaction: opt(300), severity: z.enum(["MILD", "MODERATE", "SEVERE"]).default("MODERATE") });

export async function addAllergy(actor: Actor, patientId: string, raw: unknown) {
  assertCanEditSafety(actor);
  const d = parse(allergyInput, raw);
  return db.$transaction(async (tx) => {
    const dup = await tx.patientAllergy.findFirst({ where: { patientId, removedAt: null, substance: { equals: d.substance, mode: "insensitive" } } });
    if (dup) throw new ValidationError("Cette allergie est déjà enregistrée.", "substance");
    const a = await tx.patientAllergy.create({ data: { patientId, substance: d.substance, reaction: d.reaction ?? null, severity: d.severity } });
    await addTimelineEntry(tx, { patientId, type: "PATIENT", summary: `Allergie signalée : ${d.substance} (${ALLERGY_SEVERITY[d.severity]})`, refType: "PatientAllergy", refId: a.id, actor });
    await audit(actor, { action: "ALLERGY_ADD", module: "patients", entityType: "PatientAllergy", entityId: a.id }, tx);
    return a;
  });
}

/** Une allergie n'est jamais supprimée : elle est écartée, avec un motif. */
export async function removeAllergy(actor: Actor, allergyId: string, reason: string) {
  assertCanEditSafety(actor);
  if (!reason?.trim()) throw new ValidationError("Le motif est obligatoire.", "reason");
  return db.$transaction(async (tx) => {
    const a = await tx.patientAllergy.findUnique({ where: { id: allergyId } });
    if (!a || a.removedAt) throw new ValidationError("Allergie introuvable.");
    await tx.patientAllergy.update({ where: { id: allergyId }, data: { removedAt: new Date(), removedById: actor.userId, removalReason: reason.trim() } });
    await addTimelineEntry(tx, { patientId: a.patientId, type: "PATIENT", summary: `Allergie écartée : ${a.substance} — ${reason.trim()}`, refType: "PatientAllergy", refId: a.id, actor });
    await audit(actor, { action: "ALLERGY_REMOVE", module: "patients", entityType: "PatientAllergy", entityId: a.id, details: { reason } }, tx);
  });
}

/** Archivage (jamais de suppression) : le dossier n'apparaît plus dans les recherches courantes. */
export async function archivePatient(actor: Actor, patientId: string, reason: string) {
  assertCan(actor, "patients", "update");
  if (!reason?.trim()) throw new ValidationError("Le motif de l'archivage est obligatoire.", "reason");
  return db.$transaction(async (tx) => {
    const p = await tx.patient.findUniqueOrThrow({ where: { id: patientId } });
    if (p.archivedAt) throw new ValidationError("Ce dossier est déjà archivé.");
    if (await tx.visit.count({ where: { patientId, status: { in: [...OPEN] } } })) throw new ValidationError("Ce patient a une visite ou un séjour en cours : impossible de l'archiver.");
    await tx.patient.update({ where: { id: patientId }, data: { archivedAt: new Date(), archivedById: actor.userId, archiveReason: reason.trim() } });
    await addTimelineEntry(tx, { patientId, type: "PATIENT", summary: `Dossier archivé — ${reason.trim()}`, refType: "Patient", refId: patientId, actor });
    await audit(actor, { action: "ARCHIVE", module: "patients", entityType: "Patient", entityId: patientId, details: { reason } }, tx);
  });
}

export async function restorePatient(actor: Actor, patientId: string) {
  assertCan(actor, "patients", "update");
  return db.$transaction(async (tx) => {
    const p = await tx.patient.findUniqueOrThrow({ where: { id: patientId } });
    if (!p.archivedAt) throw new ValidationError("Ce dossier n'est pas archivé.");
    await tx.patient.update({ where: { id: patientId }, data: { archivedAt: null, archivedById: null, archiveReason: null } });
    await addTimelineEntry(tx, { patientId, type: "PATIENT", summary: "Dossier réactivé", refType: "Patient", refId: patientId, actor });
    await audit(actor, { action: "RESTORE", module: "patients", entityType: "Patient", entityId: patientId }, tx);
  });
}

/**
 * Résumé en haut du cahier (§9) : identité, âge, groupe sanguin, allergies, dernière visite, solde à payer.
 * Le solde ne s'affiche qu'aux personnes qui voient la facturation.
 */
export async function patientSummary(actor: Actor, patientId: string) {
  assertCan(actor, "patients", "view");
  const p = await db.patient.findUniqueOrThrow({ where: { id: patientId }, include: { allergies: { where: { removedAt: null }, orderBy: { createdAt: "asc" } } } });
  const lastVisit = await db.visit.findFirst({ where: { patientId }, orderBy: { arrivedAt: "desc" }, select: { arrivedAt: true, status: true } });
  let balance: { currency: string; amount: Prisma.Decimal }[] | null = null;
  if (can(actor, "billing", "view") || can(actor, "cash", "view") || can(actor, "finance", "view")) {
    const inv = await db.invoice.findMany({ where: { patientId, status: { in: ["ISSUED", "PARTIALLY_PAID"] } }, select: { total: true, amountPaid: true, currency: true } });
    const by: Record<string, Prisma.Decimal> = {};
    for (const i of inv) by[i.currency] = (by[i.currency] ?? new Prisma.Decimal(0)).add(i.total.sub(i.amountPaid));
    balance = Object.entries(by).map(([currency, amount]) => ({ currency, amount }));
  }
  return { patient: p, age: ageFrom(p.birthDate), bloodGroup: p.bloodGroup ? BLOOD_GROUP[p.bloodGroup] : null, allergies: p.allergies, lastVisit, balance };
}

/**
 * Allergies du patient qui correspondent à un médicament (§7, étape 5) : comparaison sans accents ni casse,
 * dans les deux sens (« Pénicilline » ↔ « Amoxicilline (pénicilline) », « Aspirine » ↔ « aspirine 500 mg »).
 */
export async function allergyConflicts(patientId: string, medications: string[], tx: Tx = db) {
  const allergies = await tx.patientAllergy.findMany({ where: { patientId, removedAt: null } });
  const out: { substance: string; severity: string; medication: string }[] = [];
  for (const m of medications) {
    const mm = normalizeName(m);
    for (const a of allergies) {
      const s = normalizeName(a.substance);
      const w = mm.split(" ")[0];
      if (s.length >= 3 && (mm.includes(s) || (w.length >= 4 && s.includes(w)))) out.push({ substance: a.substance, severity: ALLERGY_SEVERITY[a.severity], medication: m });
    }
  }
  return out;
}
export const allergyMessage = (c: { substance: string; severity: string; medication: string }[]) =>
  `Allergie signalée : ${[...new Set(c.map((x) => `${x.medication} ↔ ${x.substance} (${x.severity})`))].join(" ; ")}. Confirmez pour continuer malgré l'allergie.`;
