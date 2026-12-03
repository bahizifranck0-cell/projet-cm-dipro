// Suivi d'un rendez-vous : parcours horodaté (arrivée, file, consultation, fin), réaffectations (médecin initial
// conservé), et dossier médical lié — consultations, diagnostics, ordonnances, examens, documents.
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, FileText } from "lucide-react";
import { requirePage } from "@/server/auth/current";
import { can, ForbiddenError } from "@/server/auth/actor";
import { getAppointment, seesAllAppointments, APPT_STATUS, APPT_TONE, BOOKED, QUEUED } from "@/server/services/appointments";
import { listDoctors, VISIT_STATUS_LABEL } from "@/server/services/reception";
import { LAB_STATUS } from "@/server/services/laboratory";
import { displayName } from "@/server/services/patients";
import { fmtDateTime } from "@/lib/labels";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button-class";
import { AppointmentActions } from "@/components/medical/appointment-dialogs";

export const metadata = { title: "Suivi du rendez-vous" };
const dr = (e: { firstName: string; lastName: string } | null | undefined) => (e ? `Dr ${e.lastName.toUpperCase()} ${e.firstName}` : "—");

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePage("appointments", "view");
  const { id } = await params;
  let data: Awaited<ReturnType<typeof getAppointment>>;
  try { data = await getAppointment(actor, id); } catch (e) { if (e instanceof ForbiddenError) redirect("/acces-refuse"); throw e; }
  if (!data) notFound();
  const { appointment: a, medical, documents, doctorName, userName } = data;
  const name = displayName(a.patient);
  const booked = BOOKED.includes(a.status);
  const canEdit = can(actor, "appointments", "update");
  const canReassign = canEdit && [...BOOKED, ...QUEUED].includes(a.status);
  const doctors = (canEdit ? await listDoctors() : []).map((d) => ({ id: d.id, name: dr(d) }));
  const today = new Date(new Date(`${new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10)}T00:00:00+02:00`).getTime() + 86400e3);

  return (<>
    <Link href="/rendez-vous" className="mb-3 inline-flex items-center gap-1 text-sm text-brand-100 hover:underline"><ArrowLeft className="size-4" aria-hidden />Rendez-vous</Link>
    <PageHeader title={`Rendez-vous ${a.number}`} subtitle={`${name} · ${fmtDateTime(a.scheduledAt)}`}
      actions={<div className="flex flex-wrap gap-2">
        <Link href={`/patients/${a.patientId}`} className={buttonClass("secondary")}>Ouvrir le dossier du patient</Link>
        {(booked || canReassign) && (canEdit || can(actor, "reception", "create")) && <AppointmentActions id={a.id} label={`le rendez-vous de ${name}`} patientId={a.patientId} booked={booked} scheduled={a.status === "SCHEDULED"}
          canEdit={canEdit} canArrive={can(actor, "reception", "create") && a.scheduledAt < today} canReassign={canReassign} doctors={doctors} currentDoctorId={a.doctorId} />}
      </div>} />

    <div className="grid gap-5 xl:grid-cols-[1fr_1fr]">
      <Card>
        <h2 className="mb-3 flex flex-wrap items-center gap-2 text-lg font-semibold">Informations <Badge tone={APPT_TONE[a.status]}>{APPT_STATUS[a.status]}</Badge></h2>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="text-muted">Patient</dt><dd className="font-medium">{name} <span className="text-muted">({a.patient.patientNumber})</span></dd></div>
          <div><dt className="text-muted">Date prévue</dt><dd className="font-medium">{fmtDateTime(a.scheduledAt)}</dd></div>
          <div><dt className="text-muted">Médecin responsable</dt><dd className="font-medium">{dr(a.doctor)}</dd></div>
          <div><dt className="text-muted">Médecin initial</dt><dd className="font-medium">{dr(a.initialDoctor ?? a.doctor)}</dd></div>
          <div><dt className="text-muted">Département</dt><dd className="font-medium">{a.department?.name ?? "—"}</dd></div>
          <div><dt className="text-muted">Spécialité</dt><dd className="font-medium">{a.specialty?.name ?? "—"}</dd></div>
          <div className="sm:col-span-2"><dt className="text-muted">Motif</dt><dd className="font-medium">{a.reason}</dd></div>
          {a.notes && <div className="sm:col-span-2"><dt className="text-muted">Informations complémentaires</dt><dd>{a.notes}</dd></div>}
          <div><dt className="text-muted">Arrivée</dt><dd className="font-medium">{fmtDateTime(a.arrivedAt)}</dd></div>
          <div><dt className="text-muted">Fin de consultation</dt><dd className="font-medium">{fmtDateTime(a.completedAt)}</dd></div>
          <div><dt className="text-muted">Créé par</dt><dd>{userName(a.createdById)} · {fmtDateTime(a.createdAt)}</dd></div>
          {a.visit && <div><dt className="text-muted">Passage</dt><dd>{VISIT_STATUS_LABEL[a.visit.status]}{a.visit.priority && " (urgence)"}</dd></div>}
          {a.rescheduledFrom && <div><dt className="text-muted">Report de</dt><dd><Link href={`/rendez-vous/${a.rescheduledFrom.id}`} className="underline">{a.rescheduledFrom.number}</Link></dd></div>}
          {a.rescheduledTo && <div><dt className="text-muted">Reporté au</dt><dd><Link href={`/rendez-vous/${a.rescheduledTo.id}`} className="underline">{a.rescheduledTo.number}</Link></dd></div>}
        </dl>
      </Card>

      <Card>
        <h2 className="mb-3 text-lg font-semibold">Historique du parcours</h2>
        <ol className="relative space-y-3 border-l border-white/20 pl-5">{a.events.map((e) => (
          <li key={e.id} className="text-sm">
            <span className="absolute -left-[5px] mt-1.5 size-2.5 rounded-full bg-brand-300" aria-hidden />
            <p className="font-medium">{e.fromDoctorId ? `Réaffecté : ${doctorName(e.fromDoctorId) ?? "—"} → ${doctorName(e.toDoctorId) ?? "—"}` : APPT_STATUS[e.status]}</p>
            <p className="text-muted">{fmtDateTime(e.at)} · {userName(e.byUserId)}{e.reason && ` · ${e.reason}`}</p>
          </li>
        ))}</ol>
      </Card>
    </div>

    {medical !== null && (
      <Card className="mt-5">
        <h2 className="mb-3 text-lg font-semibold">Dossier médical lié</h2>
        {!a.visitId ? <EmptyState title="Le patient n'est pas encore arrivé.">Les consultations, diagnostics, ordonnances et examens apparaîtront ici après l'arrivée.</EmptyState>
          : medical.length === 0 ? <EmptyState title="Pas encore de consultation sur ce passage." /> : (
          <ul className="space-y-3">{medical.map((c) => (
            <li key={c.id} className="relative rounded-xl border border-white/15 p-3 text-sm hover:bg-white/8">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                <Link href={`/consultations/${c.id}`} className="after:absolute after:inset-0 after:rounded-[inherit]">Consultation {c.specialty.name}</Link>
                <Badge tone={c.status === "SIGNED" ? "green" : c.status === "DRAFT" ? "amber" : "gray"}>{c.status === "SIGNED" ? "Signée" : c.status === "DRAFT" ? "En cours" : "Annulée"}</Badge>
              </p>
              <p className="text-muted">{dr(c.doctor)} · {fmtDateTime(c.startedAt)}{c.signedAt && ` → ${fmtDateTime(c.signedAt)}`}</p>
              {!c.specialty.confidential && c.diagnosis && <p className="mt-1"><span className="text-muted">Diagnostic : </span>{c.diagnosis}</p>}
              <p className="mt-1 text-muted">{c.prescriptions.length} ordonnance{c.prescriptions.length > 1 ? "s" : ""}{c.labRequests.length > 0 && ` · examens : ${c.labRequests.map((l) => `${l.number} (${LAB_STATUS[l.status].toLowerCase()})`).join(", ")}`}</p>
            </li>
          ))}</ul>
        )}
      </Card>
    )}

    <Card className="mt-5">
      <h2 className="mb-3 text-lg font-semibold">Documents</h2>
      {documents.length === 0 ? <p className="text-sm text-muted">Aucun document.</p> : (
        <ul className="space-y-2 text-sm">{documents.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/15 p-3">
            <span><FileText className="mr-1 inline size-4 text-brand-100" aria-hidden />{d.title} <span className="text-muted">({d.number})</span></span>
            <span className="flex gap-2">
              <a href={`/fichiers/documents/${d.id}`} target="_blank" className={buttonClass("secondary")} aria-label={`Ouvrir ${d.title}`}>Ouvrir</a>
              {can(actor, "documents", "view") && <Link href={`/parametres/documents/${d.id}`} className={buttonClass("ghost")} aria-label={`Fiche documentaire de ${d.title}`}>Bibliothèque</Link>}
            </span>
          </li>
        ))}</ul>
      )}
      {!seesAllAppointments(actor) && <p className="mt-3 text-xs text-muted">Vous voyez ce rendez-vous parce que vous en êtes le médecin responsable ou le médecin initial.</p>}
    </Card>
  </>);
}
