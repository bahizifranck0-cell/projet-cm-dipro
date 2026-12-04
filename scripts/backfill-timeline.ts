// Rattrapage du cahier du patient (§9) pour les données enregistrées AVANT l'étape 2 :
// recrée les entrées à partir des enregistrements existants, à leur date d'origine.
// Une seule fois par base (marqueur « cahier.retroactif.v1 ») ; ensuite, chaque module écrit le cahier lui-même.
import type { Prisma, TimelineType } from "@prisma/client";
import { db } from "../src/server/db";

const MARK = "cahier.retroactif.v1";
const money = (v: Prisma.Decimal, c: string) => `${Number(v).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c}`;

export async function backfillTimeline(log: (m: string) => void = console.log) {
  if (await db.setting.findUnique({ where: { key: MARK } })) { log("Cahier : rattrapage déjà fait."); return; }
  const rows: Prisma.PatientTimelineEntryCreateManyInput[] = [];
  const add = (patientId: string, type: TimelineType, at: Date, summary: string, refType: string, refId: string, extra: Partial<Prisma.PatientTimelineEntryCreateManyInput> = {}) =>
    rows.push({ patientId, type, audience: ["INVOICE", "PAYMENT", "EXIT_AUTHORIZATION", "COVERAGE"].includes(type) ? "FINANCIAL" : ["PATIENT", "APPOINTMENT", "VISIT", "ADMISSION", "BED", "DISCHARGE"].includes(type) ? "ADMINISTRATIVE" : "MEDICAL", at, summary: summary.slice(0, 300), refType, refId, ...extra });
  // Clé anti-doublon : type + objet d'origine ; pour le laboratoire, aussi le début du résumé
  // (une même demande a deux entrées : « Analyses demandées » puis « Résultats validés »).
  const key = (e: { type: string; refId: string; summary: string }) => e.type === "LAB" ? `LAB:${e.refId}:${e.summary.slice(0, 18)}` : `${e.type}:${e.refId}`;
  const existing = await db.patientTimelineEntry.findMany({ select: { refId: true, type: true, summary: true, visitId: true } });
  const already = new Set(existing.map(key));
  const coveredVisits = new Set(existing.map((e) => e.visitId).filter(Boolean)); // passage déjà raconté par les modules

  for (const p of await db.patient.findMany()) add(p.id, "PATIENT", p.createdAt, `Dossier créé (${p.patientNumber})`, "Patient", p.id, { authorId: p.createdById });
  for (const v of await db.visit.findMany()) add(v.patientId, "VISIT", v.arrivedAt, `Arrivée${v.priority ? " (urgence)" : ""}${v.reason ? ` — ${v.reason}` : ""}`, "Visit", v.id, { visitId: v.id, authorId: v.registeredById });
  for (const a of await db.appointment.findMany()) add(a.patientId, "APPOINTMENT", a.createdAt, `Rendez-vous ${a.number} pris (${a.status === "SCHEDULED" ? "prévu" : a.status.toLowerCase()})`, "Appointment", a.id, { authorId: a.createdById });
  for (const c of await db.consultation.findMany({ where: { status: "SIGNED" }, include: { specialty: true, doctor: true, prescriptions: { include: { _count: { select: { items: true } } } } } })) {
    const dr = `Dr ${c.doctor.lastName.toUpperCase()} ${c.doctor.firstName}`;
    add(c.patientId, "CONSULTATION", c.signedAt ?? c.startedAt, c.specialty.confidential ? `Consultation ${c.specialty.name} (confidentielle) — ${dr}` : `Consultation ${c.specialty.name} — ${dr}${c.diagnosis ? ` : ${c.diagnosis}` : ""}`, "Consultation", c.id, { visitId: c.visitId, department: c.specialty.name });
    for (const pr of c.prescriptions) add(c.patientId, "PRESCRIPTION", pr.createdAt, `Ordonnance : ${pr._count.items} médicament${pr._count.items > 1 ? "s" : ""} — ${dr}`, "Prescription", pr.id, { visitId: c.visitId });
  }
  for (const r of await db.labRequest.findMany({ include: { items: { include: { labTest: true } } } })) {
    add(r.patientId, "LAB", r.requestedAt, `Analyses demandées (${r.number}) : ${r.items.map((i) => i.labTest.name).join(", ")}`, "LabRequest", r.id, { visitId: r.visitId, department: "Laboratoire" });
    if (r.status === "VALIDATED" && r.validatedAt) add(r.patientId, "LAB", r.validatedAt, `Résultats validés (${r.number}) — ${r.items.map((i) => `${i.labTest.name} : ${i.resultValue ?? "—"}`).join(" ; ")}`, "LabRequest", r.id, { visitId: r.visitId, department: "Laboratoire" });
  }
  for (const a of await db.admission.findMany()) {
    add(a.patientId, "ADMISSION", a.admittedAt, `Admission (${a.type === "EMERGENCY" ? "urgence" : a.type === "MATERNITY" ? "maternité" : "hospitalisation"})${a.reason ? ` — ${a.reason}` : ""}`, "Admission", a.id, { visitId: a.visitId, admissionId: a.id, authorId: a.admittedById });
    if (a.dischargedAt) add(a.patientId, "DISCHARGE", a.dischargedAt, "Sortie", "Admission", a.id, { visitId: a.visitId, admissionId: a.id, authorId: a.dischargedById });
  }
  for (const i of await db.invoice.findMany({ where: { patientId: { not: null }, issuedAt: { not: null } } })) add(i.patientId!, "INVOICE", i.issuedAt!, `Facture ${i.number} : ${money(i.total, i.currency)}`, "Invoice", i.id, { authorId: i.issuedById, department: "Caisse" });
  for (const p of await db.payment.findMany({ include: { invoice: true } })) if (p.invoice.patientId)
    add(p.invoice.patientId, p.amount.isNegative() ? "CORRECTION" : "PAYMENT", p.receivedAt, p.amount.isNegative() ? `Paiement extourné (${p.number})` : `Paiement de ${money(p.amount, p.currency)} — reçu ${p.number}, facture ${p.invoice.number}`, "Payment", p.id, { authorId: p.cashierId, department: "Caisse", ...(p.amount.isNegative() ? { audience: "FINANCIAL" as const } : {}) });
  for (const c of await db.creditRequest.findMany({ where: { status: "APPROVED" } })) add(c.patientId, "EXIT_AUTHORIZATION", c.decidedAt ?? c.requestedAt, `Sortie sans paiement autorisée par le Directeur général (${money(c.amount, c.currency)})`, "CreditRequest", c.id, { authorId: c.decidedById, department: "Direction" });
  for (const m of await db.stockMovement.findMany({ where: { type: "PATIENT_CONSUMPTION", patientId: { not: null }, saleId: null }, include: { product: true } }))
    add(m.patientId!, "DISPENSATION", m.createdAt, `Délivré : ${m.product.name} × ${Math.abs(m.quantity)}`, "StockMovement", m.id, { department: "Pharmacie" });

  const fresh = rows.filter((r) => !already.has(key(r)) && !(r.type === "VISIT" && coveredVisits.has(r.refId)));
  for (let i = 0; i < fresh.length; i += 500) await db.patientTimelineEntry.createMany({ data: fresh.slice(i, i + 500) });
  await db.setting.create({ data: { key: MARK, value: { at: new Date().toISOString(), entries: fresh.length } } });
  log(`Cahier : ${fresh.length} entrées rattrapées.`);
}

if (process.argv[1]?.endsWith("backfill-timeline.ts")) {
  backfillTimeline().then(() => db.$disconnect(), async (e) => { console.error("Erreur :", e.message); await db.$disconnect(); process.exit(1); });
}
