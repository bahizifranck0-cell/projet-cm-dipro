// Rendez-vous : vues du parcours (programmés, arrivés, en attente, en consultation, terminés, historique),
// regroupés par département puis par médecin. Un médecin ne voit que ses propres rendez-vous.
import Link from "next/link";
import { ClipboardList, FileText } from "lucide-react";
import type { AppointmentStatus } from "@prisma/client";
import { requirePage } from "@/server/auth/current";
import { markRead } from "@/server/services/notifications";
import { can } from "@/server/auth/actor";
import { listAppointments, viewCounts, seesAllAppointments, APPT_STATUS, APPT_TONE, BOOKED, QUEUED, VIEWS, type AppointmentView } from "@/server/services/appointments";
import { listDoctors } from "@/server/services/reception";
import { listDepartments } from "@/server/services/departments";
import { displayName } from "@/server/services/patients";
import { db } from "@/server/db";
import { Alert, Badge, EmptyState, PageHeader } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button-class";
import { AppointmentActions } from "@/components/medical/appointment-dialogs";

export const metadata = { title: "Rendez-vous" };
const TZ = "Africa/Lubumbashi";
const day = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: TZ });
const short = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: TZ });
const hm = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
const localDate = (d = new Date()) => new Date(d.getTime() + 2 * 3600e3).toISOString().slice(0, 10);
const isDate = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
const dr = (e: { firstName: string; lastName: string }) => `Dr ${e.lastName.toUpperCase()} ${e.firstName}`;

type SP = { vue?: string; date?: string; du?: string; au?: string; medecin?: string; dep?: string; q?: string; statut?: string };

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const actor = await requirePage("appointments", "view");
  await markRead(actor, "all", "appointments");
  const sp = await searchParams;
  const all = seesAllAppointments(actor);
  const vue: AppointmentView = VIEWS.some((v) => v.key === sp.vue) ? sp.vue as AppointmentView : "programmes";
  const date = isDate(sp.date) ? sp.date! : localDate();
  const dayFrom = new Date(`${date}T00:00:00+02:00`), dayTo = new Date(dayFrom.getTime() + 86400e3);
  // Historique : période libre (30 derniers jours par défaut) ; autres vues : la journée choisie
  const du = isDate(sp.du) ? sp.du! : localDate(new Date(Date.now() - 30 * 86400e3)), au = isDate(sp.au) ? sp.au! : localDate();
  const range = vue === "historique" ? { from: new Date(`${du}T00:00:00+02:00`), to: new Date(new Date(`${au}T00:00:00+02:00`).getTime() + 86400e3) }
    : sp.q ? {} : { from: dayFrom, to: dayTo };
  const doctorId = all ? sp.medecin || undefined : undefined;
  const departmentId = sp.dep || undefined;
  const status = vue === "historique" && sp.statut && sp.statut in APPT_STATUS ? sp.statut as AppointmentStatus : undefined;
  const [list, counts, doctors, departments] = await Promise.all([
    listAppointments(actor, { view: vue, ...range, doctorId, departmentId, status, q: sp.q || undefined }),
    viewCounts(actor, { from: dayFrom, to: dayTo, doctorId, departmentId }),
    listDoctors(),
    listDepartments(true),
  ]);
  const docs = await db.document.findMany({ where: { entityType: "Appointment", entityId: { in: list.map((a) => a.id) } }, orderBy: { version: "desc" }, select: { id: true, entityId: true } });
  const canEdit = can(actor, "appointments", "update");
  const canArrive = can(actor, "reception", "create");
  const doctorOpts = doctors.map((d) => ({ id: d.id, name: dr(d) }));
  const endOfToday = new Date(new Date(`${localDate()}T00:00:00+02:00`).getTime() + 86400e3);
  const keep = (extra: Partial<SP>) => {
    const p = new URLSearchParams();
    const merged: SP = { vue, date: sp.date, du: sp.du, au: sp.au, medecin: sp.medecin, dep: sp.dep, q: sp.q, statut: sp.statut, ...extra };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    return `/rendez-vous?${p}`;
  };

  // Regroupement : département, puis médecin responsable
  const groups = new Map<string, { title: string; doctors: Map<string, { title: string; items: typeof list }> }>();
  for (const a of list) {
    const gk = a.department?.id ?? "-";
    const g = groups.get(gk) ?? { title: a.department?.name ?? "Sans département", doctors: new Map() };
    const d = g.doctors.get(a.doctor.id) ?? { title: dr(a.doctor), items: [] as typeof list };
    d.items.push(a); g.doctors.set(a.doctor.id, d); groups.set(gk, g);
  }
  const sorted = [...groups.values()].sort((a, b) => a.title.localeCompare(b.title, "fr"));
  const viewLabel = (v: (typeof VIEWS)[number]) => (!all && v.doctorLabel) || v.label;

  return (
    <>
      <PageHeader title="Rendez-vous" subtitle={all ? "Tous les médecins — par département et par médecin" : `Vos rendez-vous et vos patients — Dr ${actor.displayName}`} />
      {!all && !actor.employeeId && <div className="mb-4"><Alert tone="warning" title="Compte non rattaché">Votre compte n'est lié à aucun dossier employé : aucun rendez-vous ne peut vous être attribué.</Alert></div>}

      <nav aria-label="Vues des rendez-vous" className="mb-4 flex gap-1 overflow-x-auto rounded-2xl lg:flex-wrap border border-white/15 bg-white/5 p-1" tabIndex={0}>
        {VIEWS.map((v) => (
          <Link key={v.key} href={keep({ vue: v.key, statut: undefined })} aria-current={vue === v.key ? "page" : undefined}
            className={`flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium ${vue === v.key ? "bg-white/15 text-white" : "text-ink/85 hover:bg-white/8"}`}>
            {viewLabel(v)}{counts[v.key] !== undefined && <span className="rounded-full bg-white/10 px-2 text-xs tabular-nums">{counts[v.key]}</span>}
          </Link>
        ))}
      </nav>

      <form role="search" className="glass mb-5 grid gap-3 rounded-2xl p-4 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
        <input type="hidden" name="vue" value={vue} />
        {vue === "historique" ? (<>
          <label className="block"><span className="mb-1 block text-sm">Du</span><input type="date" name="du" defaultValue={du} className="field" /></label>
          <label className="block"><span className="mb-1 block text-sm">Au</span><input type="date" name="au" defaultValue={au} className="field" /></label>
        </>) : vue === "attente" || vue === "en-cours" ? null : (
          <label className="block"><span className="mb-1 block text-sm">Date</span><input type="date" name="date" defaultValue={date} className="field" /></label>
        )}
        <label className="block"><span className="mb-1 block text-sm">Département</span><select name="dep" defaultValue={sp.dep ?? ""} className="field"><option value="">Tous</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        {all && <label className="block"><span className="mb-1 block text-sm">Médecin</span><select name="medecin" defaultValue={sp.medecin ?? ""} className="field"><option value="">Tous</option>{doctorOpts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}
        {vue === "historique" && <label className="block"><span className="mb-1 block text-sm">Statut</span><select name="statut" defaultValue={sp.statut ?? ""} className="field"><option value="">Tous</option>{Object.entries(APPT_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>}
        <label className="block"><span className="mb-1 block text-sm">Patient ou n° de RDV</span><input name="q" defaultValue={sp.q} className="field" placeholder="Nom, dossier, RDV-…" /></label>
        <button className={buttonClass("secondary")}>Afficher</button>
      </form>

      <p className="mb-3 text-sm text-muted">
        {vue === "historique" ? `Du ${short.format(range.from!)} au ${short.format(new Date(range.to!.getTime() - 1))}` : vue === "attente" ? "Patients arrivés, dans la file d'attente du médecin" : vue === "en-cours" ? "Consultations commencées, pas encore terminées" : sp.q ? `Recherche « ${sp.q} »` : day.format(dayFrom)}
        {" · "}{list.length} rendez-vous{list.length >= 300 && " (300 premiers)"}
      </p>

      {list.length === 0 ? <EmptyState title="Aucun rendez-vous dans cette vue.">Les rendez-vous se créent depuis la consultation ou le dossier du patient.</EmptyState> : (
        <div className="space-y-6">{sorted.map((g) => (
          <section key={g.title} aria-label={g.title}>
            <h2 className="mb-2 text-lg font-semibold">{g.title}</h2>
            <div className="space-y-4">{[...g.doctors.values()].sort((a, b) => a.title.localeCompare(b.title, "fr")).map((d) => (
              <div key={d.title}>
                <h3 className="mb-2 text-sm font-semibold text-muted">{d.title} · {d.items.length}</h3>
                <ul className="space-y-3">{d.items.map((a) => {
                  const name = displayName(a.patient); const doc = docs.find((x) => x.entityId === a.id);
                  const booked = BOOKED.includes(a.status);
                  const label = `le rendez-vous de ${name}`;
                  const canReassign = canEdit && [...BOOKED, ...QUEUED].includes(a.status);
                  const time = vue === "arrives" && a.arrivedAt ? a.arrivedAt : vue === "terminees" && a.completedAt ? a.completedAt : a.scheduledAt;
                  return (
                    <li key={a.id} className="glass relative flex min-w-0 cursor-pointer flex-col gap-3 rounded-2xl p-4 transition hover:border-white/35 hover:bg-white/10 focus-within:ring-2 focus-within:ring-brand-300">
                      <div className="flex min-w-0 items-start gap-4">
                      <div className="w-24 shrink-0">
                        <p className="text-xl font-semibold tabular-nums">{hm.format(time)}</p>
                        <p className="text-xs text-muted">{vue === "arrives" ? "arrivé" : vue === "terminees" ? "terminé" : "prévu"}{(vue === "historique" || sp.q || vue === "attente" || vue === "en-cours") && ` · ${short.format(time)}`}</p>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-2">
                          <Link href={`/patients/${a.patientId}`} className="font-semibold after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none">{name}</Link>
                          <Badge tone={APPT_TONE[a.status]}>{APPT_STATUS[a.status]}</Badge>
                          {a.initialDoctor && a.initialDoctor.id !== a.doctor.id && <Badge tone="gray">Initialement {dr(a.initialDoctor)}</Badge>}
                        </p>
                        <p className="truncate text-sm text-muted">{a.patient.patientNumber} · {a.number}{a.specialty && ` · ${a.specialty.name}`} · {a.reason}</p>
                        {vue !== "programmes" && booked && a.scheduledAt < endOfToday && <p className="text-xs text-amber-200">Arrivée pas encore enregistrée</p>}
                      </div>
                      </div>
                      <div className="relative z-10 flex flex-wrap gap-2 sm:pl-28">
                        <Link href={`/rendez-vous/${a.id}`} className={buttonClass("secondary")} aria-label={`Suivi du rendez-vous ${a.number}`}><ClipboardList className="size-4" />Suivi</Link>
                        {doc && <a href={`/fichiers/documents/${doc.id}`} target="_blank" className={buttonClass("secondary")} aria-label={`Imprimer le rendez-vous ${a.number}`}><FileText className="size-4" />Imprimer</a>}
                        {(booked || canReassign) && (canEdit || canArrive) && (
                          <AppointmentActions id={a.id} label={label} patientId={a.patientId} booked={booked} scheduled={a.status === "SCHEDULED"}
                            canEdit={canEdit} canArrive={canArrive && a.scheduledAt < endOfToday} canReassign={canReassign} doctors={doctorOpts} currentDoctorId={a.doctor.id} />
                        )}
                      </div>
                    </li>
                  );
                })}</ul>
              </div>
            ))}</div>
          </section>
        ))}</div>
      )}
    </>
  );
}
