import { db } from "../db";
import { listDoctors } from "./reception";

/** Listes de choix pour l'orientation (services actifs et médecins disponibles). */
export async function orientationOptions() {
  const [deps, docs] = await Promise.all([db.department.findMany({ where: { active: true }, orderBy: { name: "asc" } }), listDoctors()]);
  return {
    departments: deps.map((d) => ({ id: d.id, name: d.name })),
    doctors: docs.map((d) => ({ id: d.id, name: `Dr ${d.lastName.toUpperCase()} ${d.firstName}${d.doctorAssignments.length ? ` — ${d.doctorAssignments.map((a) => a.specialty.name).join(", ")}` : ""}` })),
  };
}

/** Consultations payables à la réception : spécialités ayant un tarif de consultation actif (§7, §8). */
export async function consultationTariffs() {
  const t = await db.tariffItem.findMany({ where: { active: true, category: "CONSULTATION" }, include: { specialty: true }, orderBy: { name: "asc" } });
  const general = t.find((x) => !x.specialtyId);
  const specs = await db.specialty.findMany({ where: { active: true }, orderBy: { name: "asc" }, include: { assignments: { where: { active: true }, select: { employeeId: true } } } });
  return specs.map((s) => { const own = t.find((x) => x.specialtyId === s.id) ?? general; return own ? { specialtyId: s.id, name: s.name, price: `${Number(own.price).toLocaleString("fr-FR", { minimumFractionDigits: 2 })} ${own.currency}`, doctorIds: s.assignments.map((a) => a.employeeId) } : null; })
    .filter(Boolean) as { specialtyId: string; name: string; price: string; doctorIds: string[] }[];
}
