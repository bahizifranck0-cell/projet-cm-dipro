import { z } from "zod";
import type { AppointmentStatus, Prisma, VisitStatus } from "@prisma/client";
import { db, type Tx } from "../db";
import { assertCan, can, ForbiddenError, ValidationError, type Actor } from "../auth/actor";
import { createPdf, fields as pdfFields, section, paragraph, fmtDate } from "../pdf";
import { audit } from "./audit";
import { documentNumber, storeDocument } from "./documents";
import { notify, userOfEmployee } from "./notifications";
import { displayName } from "./patients";
import { listDoctors } from "./reception";
import { nextNumber } from "./sequences";
import { opt, parse, req } from "./validation";
import { addTimelineEntry } from "./timeline";
import { todayBounds } from "@/lib/normalize";

// Parcours d'un rendez-vous. L'arrivée (Arrivé / En attente) n'est jamais confondue avec la fin de consultation (Terminé).
export const APPT_STATUS: Record<AppointmentStatus, string> = {
  SCHEDULED: "Programmé", CONFIRMED: "Confirmé", ARRIVED: "Arrivé", WAITING: "En attente", IN_CONSULTATION: "En consultation",
  TRANSFERRED: "Transféré", COMPLETED: "Terminé", CANCELLED: "Annulé", MISSED: "Absent", RESCHEDULED: "Reporté",
};
export const APPT_TONE: Record<AppointmentStatus, "blue" | "green" | "amber" | "red" | "gray"> = {
  SCHEDULED: "blue", CONFIRMED: "blue", ARRIVED: "green", WAITING: "amber", IN_CONSULTATION: "amber",
  TRANSFERRED: "amber", COMPLETED: "green", CANCELLED: "red", MISSED: "red", RESCHEDULED: "gray",
};
/** Avant l'arrivée du patient. */
export const BOOKED: AppointmentStatus[] = ["SCHEDULED", "CONFIRMED"];
/** Patient présent, pas encore reçu par le médecin. */
export const QUEUED: AppointmentStatus[] = ["ARRIVED", "WAITING", "TRANSFERRED"];
/** Patient présent dans le parcours (liste active). */
export const ACTIVE: AppointmentStatus[] = [...QUEUED, "IN_CONSULTATION"];

/** Accueil, secrétariat, direction : tous les rendez-vous. Un médecin : seulement les siens (responsable ou initial). */
export function seesAllAppointments(actor: Actor) { return actor.isSuperAdmin || can(actor, "reception", "view"); }
export function appointmentScope(actor: Actor): Prisma.AppointmentWhereInput {
  if (seesAllAppointments(actor)) return {};
  const me = actor.employeeId ?? "__aucun__";
  return { OR: [{ doctorId: me }, { initialDoctorId: me }] };
}
function assertScope(actor: Actor, a: { doctorId: string; initialDoctorId: string | null }) {
  if (seesAllAppointments(actor)) return;
  if (!actor.employeeId || (a.doctorId !== actor.employeeId && a.initialDoctorId !== actor.employeeId))
    throw new ForbiddenError("Ce rendez-vous concerne un autre médecin.");
}

const when = z.string().trim().min(1, "La date et l'heure sont obligatoires.").transform((v, ctx) => {
  // Saisie locale (Goma, UTC+2) au format AAAA-MM-JJTHH:MM
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  const d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 2, +m[5])) : new Date(NaN);
  if (Number.isNaN(d.getTime())) { ctx.addIssue({ code: "custom", message: "Date ou heure invalide." }); return z.NEVER; }
  if (d.getTime() < Date.now() - 5 * 60e3) { ctx.addIssue({ code: "custom", message: "Le rendez-vous doit être dans le futur." }); return z.NEVER; }
  return d;
});

const createInput = z.object({ patientId: req("Le patient", 40), doctorId: opt(40), specialtyId: opt(40), departmentId: opt(40), scheduledAt: when, reason: req("Le motif", 300), notes: opt(1000), consultationId: opt(40) });

async function apptNumber() { const y = new Date().getUTCFullYear(); return `RDV-${y}-${String(await nextNumber(`RDV-${y}`)).padStart(5, "0")}`; }

/** Département du rendez-vous : celui choisi, sinon celui de la spécialité, sinon celui de l'affectation ou du dossier du médecin. */
async function departmentFor(doctorId: string, specialtyId?: string, departmentId?: string) {
  if (departmentId) {
    if (!(await db.department.findFirst({ where: { id: departmentId, active: true } }))) throw new ValidationError("Département introuvable ou désactivé.", "departmentId");
    return departmentId;
  }
  if (specialtyId) {
    const sd = await db.specialtyDepartment.findFirst({ where: { specialtyId } });
    if (sd) return sd.departmentId;
  }
  const asg = await db.doctorAssignment.findFirst({ where: { employeeId: doctorId, active: true, departmentId: { not: null }, ...(specialtyId ? { specialtyId } : {}) } });
  if (asg?.departmentId) return asg.departmentId;
  return (await db.employee.findUnique({ where: { id: doctorId }, select: { departmentId: true } }))?.departmentId ?? null;
}

export async function createAppointment(actor: Actor, raw: unknown) {
  assertCan(actor, "appointments", "create");
  const d = parse(createInput, raw);
  if (!(await db.patient.findUnique({ where: { id: d.patientId } }))) throw new ValidationError("Patient introuvable.");
  const doctors = await listDoctors();
  // Le médecin qui crée le rendez-vous en devient le médecin responsable, sauf choix explicite d'un confrère
  const doctorId = d.doctorId ?? (actor.employeeId && doctors.some((x) => x.id === actor.employeeId) ? actor.employeeId : undefined);
  if (!doctorId) throw new ValidationError("Choisissez le médecin responsable.", "doctorId");
  if (!doctors.some((x) => x.id === doctorId)) throw new ValidationError("Médecin indisponible.", "doctorId");
  const clash = await db.appointment.findFirst({ where: { doctorId, scheduledAt: d.scheduledAt, status: { in: BOOKED } } });
  if (clash) throw new ValidationError("Ce médecin a déjà un rendez-vous à cette heure-là.", "scheduledAt");
  const departmentId = await departmentFor(doctorId, d.specialtyId, d.departmentId);
  const number = await apptNumber();
  const a = await db.$transaction(async (tx) => {
    const a = await tx.appointment.create({ data: { ...d, doctorId, initialDoctorId: doctorId, departmentId, number, createdById: actor.userId, events: { create: { status: "SCHEDULED", byUserId: actor.userId, toDoctorId: doctorId } } } });
    await addTimelineEntry(tx, { patientId: d.patientId, type: "APPOINTMENT", summary: `Rendez-vous ${a.number} pris pour le ${fmtDate(d.scheduledAt)} avec ${await doctorLabel(tx, doctorId)}`, refType: "Appointment", refId: a.id, actor });
    await audit(actor, { action: "CREATE", module: "appointments", entityType: "Appointment", entityId: a.id, details: { patientId: d.patientId, doctorId, departmentId, at: d.scheduledAt.toISOString() } }, tx);
    return a;
  });
  const u = await userOfEmployee(doctorId);
  if (u && u !== actor.userId) await notify([u], { module: "appointments", type: "NEW", title: "Nouveau rendez-vous", body: fmtDate(d.scheduledAt), entityType: "Appointment", entityId: a.id, link: `/rendez-vous/${a.id}`, dedupeKey: `appt:${a.id}` });
  await appointmentPdf(actor, a.id);
  return a;
}

const CHANGE_LABEL: Partial<Record<AppointmentStatus, string>> = { CANCELLED: "annulé", MISSED: "patient absent", RESCHEDULED: "reporté", CONFIRMED: "confirmé" };

async function change(actor: Actor, id: string, status: AppointmentStatus, reason?: string, txArg?: Tx) {
  const run = async (tx: Tx) => {
    const a = await tx.appointment.findUnique({ where: { id } });
    if (!a) throw new ValidationError("Rendez-vous introuvable.");
    assertScope(actor, a);
    if (!BOOKED.includes(a.status)) throw new ValidationError("Seul un rendez-vous programmé ou confirmé peut être modifié (le patient est déjà arrivé ou le rendez-vous est clos).");
    if (status === "CONFIRMED" && a.status === "CONFIRMED") throw new ValidationError("Ce rendez-vous est déjà confirmé.");
    await tx.appointment.update({ where: { id }, data: { status, events: { create: { status, reason, byUserId: actor.userId } } } });
    await addTimelineEntry(tx, { patientId: a.patientId, type: "APPOINTMENT", summary: `Rendez-vous ${a.number} ${CHANGE_LABEL[status] ?? APPT_STATUS[status].toLowerCase()}${reason ? ` — ${reason.slice(0, 150)}` : ""}`, refType: "Appointment", refId: id, actor });
    await audit(actor, { action: status, module: "appointments", entityType: "Appointment", entityId: id, details: { reason: reason ?? null } }, tx);
    return a;
  };
  return txArg ? run(txArg) : db.$transaction(run);
}

async function doctorLabel(tx: Tx, employeeId: string) {
  const e = await tx.employee.findUnique({ where: { id: employeeId }, select: { firstName: true, lastName: true } });
  return e ? `Dr ${e.lastName.toUpperCase()} ${e.firstName}` : "le médecin";
}

export async function confirmAppointment(actor: Actor, id: string) { assertCan(actor, "appointments", "update"); return change(actor, id, "CONFIRMED"); }

export async function cancelAppointment(actor: Actor, id: string, reason: string) {
  assertCan(actor, "appointments", "update");
  if (!reason?.trim()) throw new ValidationError("Indiquez le motif de l'annulation.", "reason");
  return change(actor, id, "CANCELLED", reason.trim());
}

export async function markMissed(actor: Actor, id: string) { assertCan(actor, "appointments", "update"); return change(actor, id, "MISSED"); }

/** Report : l'ancien rendez-vous reste dans l'historique, un nouveau est créé et lié (même médecin, médecin initial conservé). */
export async function rescheduleAppointment(actor: Actor, id: string, raw: { scheduledAt: string; reason?: string }) {
  assertCan(actor, "appointments", "update");
  const scheduledAt = parse(when, raw.scheduledAt);
  const number = await apptNumber();
  const a = await db.$transaction(async (tx) => {
    const old = await change(actor, id, "RESCHEDULED", raw.reason?.trim() || "Report", tx);
    const a = await tx.appointment.create({
      data: { number, patientId: old.patientId, doctorId: old.doctorId, initialDoctorId: old.initialDoctorId ?? old.doctorId, specialtyId: old.specialtyId, departmentId: old.departmentId, consultationId: old.consultationId,
        scheduledAt, reason: old.reason, notes: old.notes, createdById: actor.userId, rescheduledFromId: old.id, events: { create: { status: "SCHEDULED", reason: "Report", byUserId: actor.userId } } },
    });
    await addTimelineEntry(tx, { patientId: old.patientId, type: "APPOINTMENT", summary: `Rendez-vous ${a.number} : nouvelle date le ${fmtDate(scheduledAt)} (report de ${old.number})`, refType: "Appointment", refId: a.id, actor });
    await audit(actor, { action: "CREATE", module: "appointments", entityType: "Appointment", entityId: a.id, details: { rescheduledFrom: old.number } }, tx);
    return a;
  });
  await appointmentPdf(actor, a.id);
  return a;
}

const reassignInput = z.object({ doctorId: req("Le médecin", 40), reason: req("Le motif de la réaffectation", 300) });

/**
 * Réaffectation (médecin absent, surcharge…) : le patient passe dans la file du nouveau médecin.
 * Le médecin initial est conservé et chaque changement reste dans l'historique (de → vers, motif, auteur).
 */
export async function reassignAppointment(actor: Actor, id: string, raw: unknown) {
  assertCan(actor, "appointments", "update");
  const d = parse(reassignInput, raw);
  const a = await db.appointment.findUnique({ where: { id }, include: { visit: true } });
  if (!a) throw new ValidationError("Rendez-vous introuvable.");
  assertScope(actor, a);
  if (![...BOOKED, ...QUEUED].includes(a.status)) throw new ValidationError(a.status === "IN_CONSULTATION" ? "La consultation a déjà commencé : utilisez l'orientation vers un confrère depuis la consultation." : "Ce rendez-vous est clos.");
  if (d.doctorId === a.doctorId) throw new ValidationError("Ce médecin est déjà responsable de ce rendez-vous.", "doctorId");
  const doctors = await listDoctors();
  if (!doctors.some((x) => x.id === d.doctorId)) throw new ValidationError("Ce médecin n'est pas disponible.", "doctorId");
  if (BOOKED.includes(a.status) && (await db.appointment.findFirst({ where: { doctorId: d.doctorId, scheduledAt: a.scheduledAt, status: { in: BOOKED } } })))
    throw new ValidationError("Ce médecin a déjà un rendez-vous à cette heure-là.", "doctorId");
  const present = QUEUED.includes(a.status);
  const status: AppointmentStatus = present ? "TRANSFERRED" : a.status;
  const departmentId = await departmentFor(d.doctorId, a.specialtyId ?? undefined) ?? a.departmentId;
  await db.$transaction(async (tx) => {
    await tx.appointment.update({ where: { id }, data: {
      doctorId: d.doctorId, departmentId, status, initialDoctorId: a.initialDoctorId ?? a.doctorId,
      events: { create: { status: "TRANSFERRED", reason: d.reason, byUserId: actor.userId, fromDoctorId: a.doctorId, toDoctorId: d.doctorId } },
    } });
    // Patient déjà arrivé : son passage rejoint la file du nouveau médecin
    if (a.visit && (a.visit.status === "WAITING" || a.visit.status === "ORIENTED"))
      await tx.visit.update({ where: { id: a.visit.id }, data: { orientedToDoctorId: d.doctorId, orientedToDepartmentId: departmentId, status: "ORIENTED" } });
    await addTimelineEntry(tx, { patientId: a.patientId, type: "APPOINTMENT", summary: `Rendez-vous ${a.number} réaffecté : ${await doctorLabel(tx, a.doctorId)} → ${await doctorLabel(tx, d.doctorId)} — ${d.reason.slice(0, 150)}`, refType: "Appointment", refId: id, actor, visitId: a.visitId ?? undefined });
    await audit(actor, { action: "REASSIGN", module: "appointments", entityType: "Appointment", entityId: id, details: { from: a.doctorId, to: d.doctorId, reason: d.reason, statusBefore: a.status } }, tx);
  });
  const u = await userOfEmployee(d.doctorId);
  if (u && u !== actor.userId) await notify([u], { module: "appointments", type: "REASSIGNED", title: present ? "Patient transféré dans votre file" : "Rendez-vous réaffecté", body: `${a.number} — ${d.reason}`, entityType: "Appointment", entityId: id, link: present ? "/medecin" : `/rendez-vous/${id}`, dedupeKey: `appt-reassign:${id}:${d.doctorId}:${Date.now()}` });
}

/** Arrivée enregistrée à l'accueil (appelé par registerArrival, dans sa transaction) : le patient entre dans la file du médecin. */
export async function linkArrival(tx: Tx, actorUserId: string, appointmentId: string, visit: { id: string; status: VisitStatus; arrivedAt: Date }) {
  const waiting = visit.status === "ORIENTED";
  await tx.appointment.update({ where: { id: appointmentId }, data: {
    visitId: visit.id, arrivedAt: visit.arrivedAt, status: waiting ? "WAITING" : "ARRIVED",
    events: { create: [{ status: "ARRIVED", byUserId: actorUserId, at: visit.arrivedAt }, ...(waiting ? [{ status: "WAITING" as const, byUserId: actorUserId, reason: "Dans la file du médecin" }] : [])] },
  } });
}

/**
 * Suit le passage lié : orientation → En attente, prise en charge → En consultation, fin du passage → Terminé,
 * passage annulé → Annulé. Un rendez-vous déjà clos n'est jamais rouvert.
 */
export async function syncAppointmentFromVisit(tx: Tx, actorUserId: string, visitId: string, status: AppointmentStatus, reason?: string) {
  const a = await tx.appointment.findUnique({ where: { visitId } });
  if (!a || a.status === status || !ACTIVE.includes(a.status)) return;
  await tx.appointment.update({ where: { id: a.id }, data: {
    status, ...(status === "COMPLETED" ? { completedAt: new Date() } : {}),
    events: { create: { status, byUserId: actorUserId, reason } },
  } });
}

/** Réorientation à l'accueil d'un patient venu sur rendez-vous : elle vaut réaffectation (tracée). */
export async function followVisitReorientation(tx: Tx, actorUserId: string, visitId: string, doctorId: string | null | undefined, departmentId: string | null | undefined) {
  const a = await tx.appointment.findUnique({ where: { visitId } });
  if (!a || !QUEUED.includes(a.status)) return;
  if (doctorId && doctorId !== a.doctorId) {
    await tx.appointment.update({ where: { id: a.id }, data: {
      doctorId, departmentId: departmentId ?? a.departmentId, status: "TRANSFERRED", initialDoctorId: a.initialDoctorId ?? a.doctorId,
      events: { create: { status: "TRANSFERRED", byUserId: actorUserId, fromDoctorId: a.doctorId, toDoctorId: doctorId, reason: "Réorienté à l'accueil" } },
    } });
  } else if (a.status === "ARRIVED") {
    await tx.appointment.update({ where: { id: a.id }, data: { status: "WAITING", events: { create: { status: "WAITING", byUserId: actorUserId } } } });
  }
}

export type AppointmentView = "programmes" | "arrives" | "attente" | "en-cours" | "terminees" | "historique";
export const VIEWS: { key: AppointmentView; label: string; doctorLabel?: string }[] = [
  { key: "programmes", label: "Rendez-vous programmés", doctorLabel: "Mes rendez-vous" },
  { key: "arrives", label: "Patients arrivés" },
  { key: "attente", label: "En attente" },
  { key: "en-cours", label: "Consultations en cours" },
  { key: "terminees", label: "Consultations terminées" },
  { key: "historique", label: "Historique" },
];

export type ListFilter = { from?: Date; to?: Date; doctorId?: string; departmentId?: string; status?: AppointmentStatus; patientId?: string; q?: string; view?: AppointmentView };

/** Conditions propres à chaque vue (la période s'applique à la date utile : prévue, d'arrivée ou de fin). */
function viewWhere(f: ListFilter): Prisma.AppointmentWhereInput {
  const range = f.from || f.to ? { gte: f.from, lt: f.to } : undefined;
  switch (f.view) {
    case "programmes": return { status: { in: BOOKED }, scheduledAt: range };
    case "arrives": return { arrivedAt: range ?? { not: null } };
    case "attente": return { status: { in: QUEUED } };
    case "en-cours": return { status: "IN_CONSULTATION" };
    case "terminees": return { status: "COMPLETED", completedAt: range };
    default: return { scheduledAt: range };
  }
}

const apptInclude = {
  patient: true,
  doctor: { select: { id: true, firstName: true, lastName: true } },
  initialDoctor: { select: { id: true, firstName: true, lastName: true } },
  department: { select: { id: true, name: true } },
  specialty: true,
} satisfies Prisma.AppointmentInclude;

export async function listAppointments(actor: Actor, f: ListFilter) {
  assertCan(actor, "appointments", "view");
  const q = f.q?.trim();
  return db.appointment.findMany({
    where: {
      AND: [
        appointmentScope(actor), viewWhere(f),
        { doctorId: f.doctorId, departmentId: f.departmentId, status: f.status, patientId: f.patientId },
        q ? { OR: [{ number: { contains: q.toUpperCase() } }, { patient: { searchName: { contains: q.toLowerCase() } } }, { patient: { patientNumber: { contains: q.toUpperCase() } } }] } : {},
      ],
    },
    orderBy: f.view === "historique" ? { scheduledAt: "desc" } : f.view === "arrives" || f.view === "attente" ? { arrivedAt: "asc" } : { scheduledAt: "asc" },
    take: 300,
    include: apptInclude,
  });
}

/** Compteurs des onglets (mêmes règles de visibilité que les listes). */
export async function viewCounts(actor: Actor, f: Omit<ListFilter, "view" | "status">) {
  assertCan(actor, "appointments", "view");
  const base = { AND: [appointmentScope(actor), { doctorId: f.doctorId, departmentId: f.departmentId }] };
  const n = (view: AppointmentView) => db.appointment.count({ where: { AND: [base, viewWhere({ ...f, view })] } });
  const [programmes, arrives, attente, enCours, terminees] = await Promise.all([n("programmes"), n("arrives"), n("attente"), n("en-cours"), n("terminees")]);
  return { programmes, arrives, attente, "en-cours": enCours, terminees } as Partial<Record<AppointmentView, number>>;
}

/** Fiche de suivi : parcours, réaffectations, passage et dossier médical lié (le volet médical exige « Consultations — Voir »). */
export async function getAppointment(actor: Actor, id: string) {
  assertCan(actor, "appointments", "view");
  const a = await db.appointment.findUnique({
    where: { id },
    include: {
      ...apptInclude,
      events: { orderBy: { at: "asc" } },
      rescheduledFrom: { select: { id: true, number: true } }, rescheduledTo: { select: { id: true, number: true } },
      visit: { select: { id: true, status: true, arrivedAt: true, closedAt: true, priority: true } },
    },
  });
  if (!a) return null;
  assertScope(actor, a);
  const ids = [...new Set(a.events.flatMap((e) => [e.fromDoctorId, e.toDoctorId]).filter((x): x is string => !!x))];
  const userIds = [...new Set([a.createdById, ...a.events.map((e) => e.byUserId)])];
  const [doctors, users] = await Promise.all([
    db.employee.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } }),
    db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, username: true, employee: { select: { firstName: true, lastName: true } } } }),
  ]);
  const medical = a.visitId && can(actor, "consultations", "view")
    ? await db.consultation.findMany({
      where: { visitId: a.visitId },
      orderBy: { startedAt: "asc" },
      include: {
        doctor: { select: { firstName: true, lastName: true } }, specialty: { select: { name: true, confidential: true } },
        prescriptions: { select: { id: true, _count: { select: { items: true } } } },
        labRequests: { select: { id: true, number: true, status: true } },
      },
    })
    : null;
  const docIds = [a.id, ...(medical ?? []).flatMap((c) => [...c.prescriptions.map((p) => p.id), ...c.labRequests.map((l) => l.id)])];
  const documents = await db.document.findMany({ where: { entityId: { in: docIds }, status: { not: "TRASHED" } }, orderBy: { createdAt: "asc" }, select: { id: true, title: true, number: true, type: true, folder: true, createdAt: true } });
  const doctorName = (eid: string | null) => { const e = doctors.find((x) => x.id === eid); return e ? `Dr ${e.lastName.toUpperCase()} ${e.firstName}` : null; };
  const userName = (uid: string) => { const u = users.find((x) => x.id === uid); return u ? (u.employee ? `${u.employee.firstName} ${u.employee.lastName}` : u.username) : "—"; };
  return { appointment: a, medical, documents, doctorName, userName };
}

/** Rendez-vous du jour encore attendus pour un patient (pour « Enregistrer l'arrivée » depuis le dossier). */
export async function expectedToday(patientId: string) {
  const { start, end } = todayBounds();
  return db.appointment.findMany({
    where: { patientId, status: { in: BOOKED }, scheduledAt: { gte: new Date(start.getTime() - 86400e3), lt: new Date(end.getTime() + 86400e3) } },
    orderBy: { scheduledAt: "asc" }, include: { doctor: { select: { firstName: true, lastName: true } } },
  });
}

export async function appointmentPdf(actor: Actor, id: string) {
  const a = await db.appointment.findUniqueOrThrow({ where: { id }, include: { patient: true, doctor: true, specialty: true, department: true } });
  const number = await documentNumber("APPOINTMENT");
  const pdf = await createPdf({ title: "Rendez-vous", reference: a.number, date: new Date() }, (doc) => {
    pdfFields(doc, [["Patient", displayName(a.patient)], ["N° de dossier", a.patient.patientNumber],
      ["Date et heure", fmtDate(a.scheduledAt)], ["Médecin", `Dr ${a.doctor.lastName.toUpperCase()} ${a.doctor.firstName}`],
      ["Département", a.department?.name], ["Spécialité", a.specialty?.name], ["Référence", a.number]]);
    section(doc, "Motif"); paragraph(doc, a.reason);
    if (a.notes) { section(doc, "Informations complémentaires"); paragraph(doc, a.notes); }
    section(doc, "À présenter à l'accueil"); paragraph(doc, "Merci de vous présenter à l'accueil avec ce document quelques minutes avant l'heure prévue.");
  });
  return storeDocument({ type: "APPOINTMENT", title: `Rendez-vous ${a.number}`, pdf, number, createdById: actor.userId, patientId: a.patientId, entityType: "Appointment", entityId: a.id, visibleToPatient: true, departmentId: a.departmentId });
}
