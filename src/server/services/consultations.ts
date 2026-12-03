import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "../db";
import { assertCan, can, ForbiddenError, ValidationError, type Actor } from "../auth/actor";
import { createPdf, fields as pdfFields, section, paragraph, table, signature } from "../pdf";
import { audit } from "./audit";
import { chargeFromTariff } from "./charges";
import { documentNumber, storeDocument } from "./documents";
import { notify, notifyPermission, userOfEmployee } from "./notifications";
import { allergyConflicts, allergyMessage, displayName, ageFrom } from "./patients";
import { validateFormData, type FormField } from "./specialties";
import { opt, parse } from "./validation";
import { addTimelineEntry } from "./timeline";
import { getSetting } from "./settings";
import { syncAppointmentFromVisit } from "./appointments";

/** Affectations médicales actives de l'utilisateur (un médecin peut en avoir plusieurs si l'administration le décide). */
export async function myAssignments(actor: Actor) {
  if (!actor.employeeId) return [];
  return db.doctorAssignment.findMany({ where: { employeeId: actor.employeeId, active: true, specialty: { active: true } }, include: { specialty: true, department: true } });
}

/** Patients à recevoir : orientés vers moi, ou vers un service de mes spécialités sans médecin désigné. */
export async function doctorQueue(actor: Actor) {
  assertCan(actor, "consultations", "view");
  const asg = await myAssignments(actor);
  const deptIds = new Set<string>();
  for (const a of asg) {
    if (a.departmentId) deptIds.add(a.departmentId);
    (await db.specialtyDepartment.findMany({ where: { specialtyId: a.specialtyId } })).forEach((d) => deptIds.add(d.departmentId));
  }
  const me = actor.employeeId ?? "__none__";
  return db.visit.findMany({
    where: {
      OR: [
        { status: { in: ["WAITING", "ORIENTED"] }, orientedToDoctorId: me },
        { status: { in: ["WAITING", "ORIENTED"] }, orientedToDoctorId: null, orientedToDepartmentId: { in: [...deptIds] } },
        { status: "IN_CONSULTATION", consultations: { some: { doctorId: me, status: "DRAFT" } } },
      ],
    },
    orderBy: [{ priority: "desc" }, { arrivedAt: "asc" }],
    include: { patient: true, orientedToDepartment: true, consultations: { where: { status: "DRAFT" }, select: { id: true, doctorId: true } },
      appointment: { select: { id: true, number: true, status: true, initialDoctorId: true, doctorId: true } } },
  });
}

export async function startConsultation(actor: Actor, visitId: string, specialtyId: string) {
  assertCan(actor, "consultations", "create");
  if (!actor.employeeId) throw new ForbiddenError("Votre compte n'est pas rattaché à un dossier employé.");
  const asg = (await myAssignments(actor)).find((a) => a.specialtyId === specialtyId);
  if (!asg) throw new ForbiddenError("Vous n'êtes pas affecté à cette spécialité.");
  const visit = await db.visit.findUnique({ where: { id: visitId } });
  if (!visit) throw new ValidationError("Passage introuvable.");
  const existing = await db.consultation.findFirst({ where: { visitId, doctorId: actor.employeeId, status: "DRAFT" } });
  if (existing) return existing;
  if (!["WAITING", "ORIENTED", "IN_CONSULTATION"].includes(visit.status)) throw new ValidationError("Ce passage est clôturé.");
  // §7 : consultation payée d'avance (ou bon de convention, ou patient hospitalisé / urgence) avant ouverture
  const prepaid = await db.charge.findFirst({ where: { visitId, source: "CONSULTATION", sourceId: visitId, status: "ACTIVE", invoice: { status: "PAID" } } });
  const covered = !!visit.coverageVoucherId;
  const exempt = visit.priority || !!(await db.admission.findFirst({ where: { visitId, status: "ACTIVE" } }));
  if (!prepaid && !covered && !exempt && (await getSetting("consultations.prepaymentRequired")))
    throw new ValidationError("Consultation non payée : le patient doit d'abord payer la consultation à la réception (ou présenter un bon de prise en charge).");
  const form = await db.formTemplate.findFirst({ where: { specialtyId, context: "CONSULTATION", active: true }, orderBy: { version: "desc" } });
  const c = await db.$transaction(async (tx) => {
    const c = await tx.consultation.create({ data: { visitId, patientId: visit.patientId, doctorId: actor.employeeId!, specialtyId, formTemplateId: form?.id ?? null } });
    // Le paiement d'avance est rattaché à cette consultation (une consultation suivante devra être payée à son tour)
    if (prepaid) await tx.charge.update({ where: { id: prepaid.id }, data: { sourceId: c.id } });
    await tx.visit.update({ where: { id: visitId }, data: { status: "IN_CONSULTATION" } });
    await syncAppointmentFromVisit(tx, actor.userId, visitId, "IN_CONSULTATION");
    await addTimelineEntry(tx, { patientId: visit.patientId, type: "VISIT", summary: `Pris en charge en consultation — Dr ${actor.displayName}`, refType: "Consultation", refId: c.id, actor, visitId });
    await audit(actor, { action: "CREATE", module: "consultations", entityType: "Consultation", entityId: c.id, details: { patientId: visit.patientId, specialtyId } }, tx);
    return c;
  });
  return c;
}

/** Contrôle de confidentialité : spécialité confidentielle = auteur ou médecin de la même spécialité. */
export async function canViewConsultation(actor: Actor, c: { doctorId: string; specialtyId: string; specialty?: { confidential: boolean } | null }) {
  if (!can(actor, "consultations", "view")) return false;
  const spec = c.specialty ?? (await db.specialty.findUnique({ where: { id: c.specialtyId } }));
  if (!spec?.confidential) return true;
  if (actor.employeeId === c.doctorId) return true;
  return (await myAssignments(actor)).some((a) => a.specialtyId === c.specialtyId);
}

export async function getConsultation(actor: Actor, id: string) {
  const c = await db.consultation.findUnique({
    where: { id },
    include: {
      patient: true, specialty: true, formTemplate: true, visit: true,
      doctor: { select: { id: true, firstName: true, lastName: true } },
      prescriptions: { include: { items: true }, orderBy: { createdAt: "asc" } },
      referrals: { include: { toDepartment: true, toSpecialty: true, toDoctor: { select: { firstName: true, lastName: true } } } },
      appointments: true,
    },
  });
  if (!c) return null;
  if (!(await canViewConsultation(actor, c))) throw new ForbiddenError("Consultation confidentielle : réservée aux médecins de cette spécialité.");
  return c;
}

export async function patientConsultations(actor: Actor, patientId: string) {
  if (!can(actor, "consultations", "view")) return [];
  const list = await db.consultation.findMany({
    where: { patientId, status: { not: "CANCELLED" } }, orderBy: { startedAt: "desc" },
    include: { specialty: true, doctor: { select: { firstName: true, lastName: true } }, prescriptions: { include: { items: true } } },
  });
  const out = [];
  for (const c of list) out.push({ ...c, hidden: !(await canViewConsultation(actor, c)) });
  return out.map((c) => (c.hidden ? { ...c, observations: null, diagnosis: null, treatment: null, formData: null, prescriptions: [] } : c));
}

async function ownDraft(actor: Actor, id: string) {
  const c = await db.consultation.findUnique({ where: { id }, include: { formTemplate: true, specialty: true } });
  if (!c) throw new ValidationError("Consultation introuvable.");
  if (c.doctorId !== actor.employeeId) throw new ForbiddenError("Seul le médecin auteur peut modifier cette consultation.");
  if (c.status !== "DRAFT") throw new ValidationError("Cette consultation est signée : elle ne peut plus être modifiée.");
  return c;
}

const saveInput = z.object({ observations: opt(8000), diagnosis: opt(2000), treatment: opt(4000), patientVisible: z.coerce.boolean().default(false), form: z.record(z.string(), z.unknown()).default({}) });

export async function saveConsultation(actor: Actor, id: string, raw: unknown) {
  assertCan(actor, "consultations", "update");
  const c = await ownDraft(actor, id);
  const d = parse(saveInput, raw);
  const fields = (c.formTemplate?.fields ?? []) as FormField[];
  // Brouillon : pas de contrôle des champs obligatoires (vérifiés à la signature)
  const formData = validateFormData(fields.map((f) => ({ ...f, required: false })), d.form);
  await db.consultation.update({ where: { id }, data: { observations: d.observations ?? null, diagnosis: d.diagnosis ?? null, treatment: d.treatment ?? null, patientVisible: d.patientVisible, formData } });
  await audit(actor, { action: "UPDATE", module: "consultations", entityType: "Consultation", entityId: id });
}

const rxItem = z.object({
  medication: z.string().trim().min(1, "Indiquez le médicament.").max(120), dosage: opt(80), frequency: opt(80), duration: opt(80), instructions: opt(300), productId: opt(40),
  quantity: z.union([z.literal("").transform(() => undefined), z.coerce.number().int("Quantité entière attendue.").positive("La quantité doit être positive.").max(10000)]).optional(),
});

/** Ordonnance (§7) : une allergie connue du patient bloque la prescription, sauf confirmation explicite du médecin. */
export async function addPrescription(actor: Actor, consultationId: string, itemsRaw: unknown, notes?: string, opts: { allergyOverride?: boolean } = {}) {
  assertCan(actor, "consultations", "update");
  const c = await ownDraft(actor, consultationId);
  const items = parse(z.array(rxItem).min(1, "Ajoutez au moins un médicament.").max(30), itemsRaw);
  if (!opts.allergyOverride) {
    const conflicts = await allergyConflicts(c.patientId, items.map((i) => i.medication));
    if (conflicts.length) throw new ValidationError(allergyMessage(conflicts));
  }
  const p = await db.prescription.create({ data: { consultationId, patientId: c.patientId, prescriberId: actor.employeeId!, notes: notes?.trim() || null, items: { create: items } } });
  await audit(actor, { action: "CREATE", module: "consultations", entityType: "Prescription", entityId: p.id, details: { items: items.length } });
  return p;
}

export async function removePrescription(actor: Actor, prescriptionId: string) {
  assertCan(actor, "consultations", "update");
  const p = await db.prescription.findUniqueOrThrow({ where: { id: prescriptionId } });
  if (!p.consultationId) throw new ValidationError("Ordonnance introuvable.");
  await ownDraft(actor, p.consultationId);
  await db.prescription.delete({ where: { id: prescriptionId } }); // brouillon non signé : pas encore un document officiel
  await audit(actor, { action: "DELETE", module: "consultations", entityType: "Prescription", entityId: prescriptionId });
}

const referInput = z.object({ toDepartmentId: opt(40), toSpecialtyId: opt(40), toDoctorId: opt(40), reason: opt(500) });

export async function referPatient(actor: Actor, consultationId: string, raw: unknown) {
  assertCan(actor, "consultations", "update");
  const c = await ownDraft(actor, consultationId);
  const d = parse(referInput, raw);
  if (!d.toDepartmentId && !d.toSpecialtyId && !d.toDoctorId) throw new ValidationError("Choisissez un service, une spécialité ou un médecin.", "toDepartmentId");
  const r = await db.referral.create({ data: { patientId: c.patientId, visitId: c.visitId, consultationId, fromUserId: actor.userId, ...d } });
  await audit(actor, { action: "REFER", module: "consultations", entityType: "Referral", entityId: r.id, details: d });
  return r;
}

/** Signature : champs obligatoires vérifiés, consultation verrouillée, tarif appliqué, ordonnances en PDF, suite du passage. */
export async function signConsultation(actor: Actor, id: string, opts: { closeVisit: boolean }) {
  assertCan(actor, "consultations", "validate");
  const c = await ownDraft(actor, id);
  const fields = (c.formTemplate?.fields ?? []) as FormField[];
  validateFormData(fields, (c.formData ?? {}) as Record<string, unknown>);
  if (!c.diagnosis?.trim() && !c.observations?.trim()) throw new ValidationError("Renseignez au moins les observations ou le diagnostic avant de signer.", "diagnosis");

  const referral = await db.referral.findFirst({ where: { consultationId: id }, orderBy: { createdAt: "desc" } });
  const result = await db.$transaction(async (tx) => {
    await tx.consultation.update({ where: { id }, data: { status: "SIGNED", signedAt: new Date() } });
    const already = await tx.charge.findFirst({ where: { source: "CONSULTATION", sourceId: id, status: "ACTIVE" } }); // payée d'avance
    const charge = already ? null : await chargeFromTariff(tx, { patientId: c.patientId, visitId: c.visitId, source: "CONSULTATION", sourceId: id, category: "CONSULTATION", specialtyId: c.specialtyId, createdById: actor.userId, description: `Consultation — ${c.specialty.name}` });
    const visit = await tx.visit.findUniqueOrThrow({ where: { id: c.visitId } });
    // Cahier (§9) : consultation, ordonnances, orientation — dans la même transaction que la signature.
    // Spécialité confidentielle : le diagnostic n'apparaît jamais dans le cahier.
    const dx = c.diagnosis?.trim();
    const base = { patientId: c.patientId, actor, visitId: c.visitId, department: c.specialty.name };
    await addTimelineEntry(tx, { ...base, type: "CONSULTATION", refType: "Consultation", refId: id,
      summary: c.specialty.confidential ? `Consultation ${c.specialty.name} (confidentielle) — Dr ${actor.displayName}` : `Consultation ${c.specialty.name} — Dr ${actor.displayName}${dx ? ` : ${dx}` : ""}` });
    for (const pr of await tx.prescription.findMany({ where: { consultationId: id }, include: { _count: { select: { items: true } } } })) {
      await addTimelineEntry(tx, { ...base, type: "PRESCRIPTION", refType: "Prescription", refId: pr.id, summary: `Ordonnance : ${pr._count.items} médicament${pr._count.items > 1 ? "s" : ""} — Dr ${actor.displayName}` });
      // §7 : notification « nouvelle ordonnance » à la pharmacie, dès la signature
      await notifyPermission("pharmacy", "create", { module: "pharmacy", type: "PRESCRIPTION", title: "Nouvelle ordonnance à délivrer", body: `${pr._count.items} médicament${pr._count.items > 1 ? "s" : ""} — Dr ${actor.displayName}`, entityType: "Prescription", entityId: pr.id, link: "/pharmacie?onglet=ordonnances", dedupeKey: `rx:${pr.id}` }, tx, actor.userId);
    }
    if (visit.status === "IN_CONSULTATION") { // (un passage « ADMITTED » reste ouvert jusqu'à la sortie)
      if (referral) {
        await tx.visit.update({ where: { id: c.visitId }, data: { status: "ORIENTED", orientedToDepartmentId: referral.toDepartmentId, orientedToDoctorId: referral.toDoctorId } });
        // La consultation du rendez-vous est terminée ; la suite (confrère) se poursuit sur le passage
        await syncAppointmentFromVisit(tx, actor.userId, c.visitId, "COMPLETED", "Consultation signée — patient orienté vers un confrère");
        const [dep, doc] = await Promise.all([
          referral.toDepartmentId ? tx.department.findUnique({ where: { id: referral.toDepartmentId }, select: { name: true } }) : null,
          referral.toDoctorId ? tx.employee.findUnique({ where: { id: referral.toDoctorId }, select: { firstName: true, lastName: true } }) : null,
        ]);
        await addTimelineEntry(tx, { ...base, type: "VISIT", refType: "Referral", refId: referral.id, summary: `Orienté vers ${[doc && `Dr ${doc.lastName.toUpperCase()} ${doc.firstName}`, dep?.name].filter(Boolean).join(" — ")} par Dr ${actor.displayName}` });
      } else if (opts.closeVisit) {
        await tx.visit.update({ where: { id: c.visitId }, data: { status: "CLOSED", closedAt: new Date() } });
        await syncAppointmentFromVisit(tx, actor.userId, c.visitId, "COMPLETED", "Consultation signée — fin du passage");
        await addTimelineEntry(tx, { ...base, type: "VISIT", refType: "Visit", refId: c.visitId, summary: "Fin du passage" });
      }
    }
    await audit(actor, { action: "SIGN", module: "consultations", entityType: "Consultation", entityId: id, details: { charged: !!charge || !!already, referral: referral?.id ?? null } }, tx);
    return { charged: !!charge || !!already };
  });
  if (referral?.toDoctorId) {
    const u = await userOfEmployee(referral.toDoctorId);
    if (u) await notify([u], { module: "consultations", type: "REFERRAL", title: "Patient orienté vers vous", body: referral.reason ?? undefined, entityType: "Visit", entityId: c.visitId, link: "/medecin", dedupeKey: `ref:${referral.id}` });
  }
  await generatePrescriptionPdfs(actor, id);
  return result;
}

export async function generatePrescriptionPdfs(actor: Actor, consultationId: string) {
  const c = await db.consultation.findUniqueOrThrow({ where: { id: consultationId }, include: { patient: true, doctor: true, specialty: true, prescriptions: { include: { items: true } } } });
  for (const p of c.prescriptions) {
    if (await db.document.findFirst({ where: { entityType: "Prescription", entityId: p.id } })) continue;
    const number = await documentNumber("PRESCRIPTION");
    const age = ageFrom(c.patient.birthDate);
    const pdf = await createPdf({ title: "Ordonnance médicale", reference: number, date: c.signedAt ?? new Date(), subtitle: c.specialty.name }, (doc) => {
      pdfFields(doc, [["Patient", displayName(c.patient)], ["N° de dossier", c.patient.patientNumber], ["Âge", age !== null ? `${age} ans` : null], ["Prescripteur", `Dr ${c.doctor.lastName.toUpperCase()} ${c.doctor.firstName}`]]);
      section(doc, "Prescription");
      table(doc, ["Médicament", "Posologie", "Fréquence", "Durée"], [175, 110, 110, 100], p.items.map((i) => [i.medication + (i.instructions ? `\n${i.instructions}` : ""), i.dosage ?? "", i.frequency ?? "", i.duration ?? ""]));
      if (p.notes) { section(doc, "Remarques"); paragraph(doc, p.notes); }
      signature(doc, "Signature et cachet du médecin", `Dr ${c.doctor.lastName.toUpperCase()} ${c.doctor.firstName}`);
    });
    await storeDocument({ type: "PRESCRIPTION", title: `Ordonnance — ${displayName(c.patient)}`, pdf, number, createdById: actor.userId, patientId: c.patientId, entityType: "Prescription", entityId: p.id, visibleToPatient: true });
  }
}

export type ConsultationWithForm = Prisma.ConsultationGetPayload<{ include: { formTemplate: true } }>;

// ── Constantes (§7, §9) ──
const num = (min: number, max: number, label: string) => z.union([z.literal(""), z.null(), z.coerce.number()]).optional().transform((v, ctx) => {
  if (v === "" || v === undefined || v === null) return undefined;
  if (Number.isNaN(v) || v < min || v > max) { ctx.addIssue({ code: "custom", message: `${label} : valeur impossible (${min} à ${max}).` }); return z.NEVER; }
  return v;
});
const vitalsInput = z.object({
  temperature: num(30, 45, "Température"), systolic: num(50, 260, "Tension (systolique)"), diastolic: num(30, 160, "Tension (diastolique)"),
  pulse: num(20, 250, "Pouls"), respiratoryRate: num(5, 80, "Fréquence respiratoire"), spo2: num(40, 100, "Saturation"),
  weightKg: num(0.3, 350, "Poids"), heightCm: num(20, 250, "Taille"), glycemia: num(0.2, 6, "Glycémie"), notes: opt(500),
});
export type VitalsInput = z.input<typeof vitalsInput>;

/** Résumé lisible des constantes : « T 38,2 °C · TA 12/8 · P 88/min · SpO2 97 % · 62 kg ». */
export function vitalsSummary(v: { temperature?: unknown; systolic?: number | null; diastolic?: number | null; pulse?: number | null; respiratoryRate?: number | null; spo2?: number | null; weightKg?: unknown; heightCm?: unknown; glycemia?: unknown }) {
  const f = (x: unknown) => Number(x).toLocaleString("fr-FR", { maximumFractionDigits: 2 });
  return [
    v.temperature != null && `T ${f(v.temperature)} °C`, v.systolic && v.diastolic && `TA ${v.systolic}/${v.diastolic} mmHg`, v.pulse && `P ${v.pulse}/min`,
    v.respiratoryRate && `FR ${v.respiratoryRate}/min`, v.spo2 && `SpO2 ${v.spo2} %`, v.weightKg != null && `${f(v.weightKg)} kg`, v.heightCm != null && `${f(v.heightCm)} cm`,
    v.glycemia != null && `glycémie ${f(v.glycemia)} g/L`,
  ].filter(Boolean).join(" · ");
}

/** Constantes prises en consultation (médecin) ou en hospitalisation (soignants). */
export async function recordVitals(actor: Actor, target: { consultationId?: string; admissionId?: string }, raw: VitalsInput) {
  const d = parse(vitalsInput, raw);
  const { notes, ...measures } = d;
  if (Object.values(measures).every((v) => v === undefined)) throw new ValidationError("Saisissez au moins une constante.");
  if ((d.systolic === undefined) !== (d.diastolic === undefined)) throw new ValidationError("La tension se saisit en deux valeurs (systolique et diastolique).", "systolic");
  let patientId: string, visitId: string | null = null, admissionId: string | null = null, consultationId: string | null = null;
  if (target.consultationId) {
    assertCan(actor, "consultations", "update");
    const c = await db.consultation.findUniqueOrThrow({ where: { id: target.consultationId } });
    if (c.doctorId !== actor.employeeId) throw new ForbiddenError("Seul le médecin de la consultation saisit ses constantes.");
    ({ patientId, visitId } = c); consultationId = c.id;
  } else if (target.admissionId) {
    assertCan(actor, "hospitalization", "update");
    const a = await db.admission.findUniqueOrThrow({ where: { id: target.admissionId } });
    if (a.status !== "ACTIVE") throw new ValidationError("Cette admission est terminée.");
    ({ patientId, visitId } = a); admissionId = a.id;
  } else throw new ValidationError("Consultation ou admission requise.");
  return db.$transaction(async (tx) => {
    const v = await tx.vitalSigns.create({ data: { patientId, visitId, consultationId, admissionId, ...measures, notes: notes ?? null, recordedById: actor.userId } });
    await addTimelineEntry(tx, { patientId, type: "VITAL_SIGNS", summary: `Constantes : ${vitalsSummary(v)}`, refType: "VitalSigns", refId: v.id, actor, visitId, admissionId });
    await audit(actor, { action: "VITALS", module: consultationId ? "consultations" : "hospitalization", entityType: "VitalSigns", entityId: v.id }, tx);
    return v;
  });
}

export async function vitalsOf(actor: Actor, f: { consultationId?: string; admissionId?: string; patientId?: string }) {
  if (!can(actor, "consultations", "view") && !can(actor, "hospitalization", "view")) throw new ForbiddenError();
  return db.vitalSigns.findMany({ where: { consultationId: f.consultationId, admissionId: f.admissionId, patientId: f.patientId }, orderBy: { recordedAt: "desc" }, take: 100 });
}

// ── Complément après clôture (§7) ──
/** Une consultation signée ne se modifie plus : le médecin ajoute un complément daté et signé. */
export async function addAddendum(actor: Actor, consultationId: string, content: string) {
  assertCan(actor, "consultations", "update");
  if (!actor.employeeId) throw new ForbiddenError("Votre compte n'est pas rattaché à un dossier employé.");
  const text = content?.trim();
  if (!text) throw new ValidationError("Le complément est vide.", "content");
  const c = await db.consultation.findUniqueOrThrow({ where: { id: consultationId }, include: { specialty: true } });
  if (c.status !== "SIGNED") throw new ValidationError("La consultation n'est pas encore signée : modifiez-la directement.");
  if (c.doctorId !== actor.employeeId && !(await myAssignments(actor)).some((a) => a.specialtyId === c.specialtyId))
    throw new ForbiddenError("Seul un médecin de cette spécialité peut compléter la consultation.");
  return db.$transaction(async (tx) => {
    const a = await tx.consultationAddendum.create({ data: { consultationId, content: text.slice(0, 5000), authorId: actor.employeeId! } });
    const orig = await tx.patientTimelineEntry.findFirst({ where: { refType: "Consultation", refId: consultationId, type: "CONSULTATION" } });
    await addTimelineEntry(tx, { patientId: c.patientId, type: "CORRECTION", audience: "MEDICAL", correctsId: orig?.id, refType: "ConsultationAddendum", refId: a.id, actor, visitId: c.visitId, department: c.specialty.name,
      summary: c.specialty.confidential ? `Complément à une consultation ${c.specialty.name} (confidentielle) — Dr ${actor.displayName}` : `Complément à la consultation — Dr ${actor.displayName} : ${text.replace(/\s+/g, " ").slice(0, 180)}` });
    await audit(actor, { action: "ADDENDUM", module: "consultations", entityType: "Consultation", entityId: consultationId }, tx);
    return a;
  });
}
