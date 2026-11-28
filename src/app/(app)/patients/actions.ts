"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { actionActor } from "@/server/auth/current";
import * as patients from "@/server/services/patients";
import * as reception from "@/server/services/reception";
import * as companies from "@/server/services/companies";
import { runAction, str, type ActionState } from "@/server/actions/result";

const fields = (fd: FormData) => ({
  lastName: str(fd, "lastName"), postName: str(fd, "postName"), firstName: str(fd, "firstName"), sex: str(fd, "sex"),
  birthDate: str(fd, "birthDate"), phone: str(fd, "phone"), address: str(fd, "address"),
}) as patients.PatientInput;

export type CreatePatientState = (ActionState & { duplicates?: { id: string; patientNumber: string; name: string; phone: string | null; reasons: string[] }[] }) | undefined;

export async function createPatientAction(_: CreatePatientState, fd: FormData): Promise<CreatePatientState> {
  let id = "";
  let duplicates: NonNullable<CreatePatientState>["duplicates"];
  const res = await runAction(async () => {
    const r = await patients.createPatient(await actionActor(), fields(fd), { confirmedNotDuplicate: fd.get("confirmNotDuplicate") === "1" });
    if (!r.created) { duplicates = r.duplicates.map(({ birthDate: _b, ...d }) => d); return; }
    id = r.patient.id;
  });
  if (res?.ok && id) redirect(`/patients/${id}?cree=1`);
  if (duplicates) return { duplicates };
  return res;
}

export async function updatePatientAction(id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const res = await runAction(async () => { await patients.updatePatient(await actionActor(), id, fields(fd)); });
  if (res?.ok) redirect(`/patients/${id}?modifie=1`);
  return res;
}

export async function registerArrivalAction(patientId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const res = await runAction(async () => {
    await reception.registerArrival(await actionActor(), patientId, {
      reason: str(fd, "reason"), priority: fd.get("priority") === "on", departmentId: str(fd, "departmentId"), doctorId: str(fd, "doctorId"), appointmentId: str(fd, "appointmentId"),
    });
    revalidatePath("/reception");
  });
  // Le bouton disparaît une fois le passage ouvert : la confirmation est affichée par la page.
  if (res?.ok) redirect(`/patients/${patientId}?arrivee=1`);
  return res;
}

export async function orientVisitAction(visitId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    await reception.orientVisit(await actionActor(), visitId, { departmentId: str(fd, "departmentId"), doctorId: str(fd, "doctorId") });
    revalidatePath("/reception");
    return "Orientation enregistrée.";
  });
}

export async function cancelVisitAction(visitId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    await reception.cancelVisit(await actionActor(), visitId, str(fd, "reason") ?? "");
    revalidatePath("/reception");
    return "Passage annulé.";
  });
}

import * as portal from "@/server/services/portal";
export async function portalAccountAction(patientId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => { await portal.createPatientAccount(await actionActor(), patientId, str(fd, "username") ?? "", str(fd, "password") ?? ""); revalidatePath(`/patients/${patientId}`); return "Compte du portail créé. Remettez l'identifiant et le mot de passe provisoire au patient."; });
}
export async function portalStatusAction(patientId: string, status: "ACTIVE" | "DISABLED", _: ActionState): Promise<ActionState> {
  return runAction(async () => { await portal.setPatientAccountStatus(await actionActor(), patientId, status); revalidatePath(`/patients/${patientId}`); return status === "DISABLED" ? "Accès au portail désactivé." : "Accès au portail réactivé."; });
}
export async function portalResetAction(patientId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => { await portal.resetPatientPassword(await actionActor(), patientId, str(fd, "password") ?? ""); return "Mot de passe provisoire enregistré."; });
}

// ── Groupe sanguin, allergies, archivage (§7) ──
const refreshPatient = (id: string) => revalidatePath(`/patients/${id}`);
export async function bloodGroupAction(patientId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => { await patients.setBloodGroup(await actionActor(), patientId, str(fd, "bloodGroup") ?? ""); refreshPatient(patientId); return "Groupe sanguin enregistré."; });
}
export async function addAllergyAction(patientId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => { await patients.addAllergy(await actionActor(), patientId, { substance: str(fd, "substance"), reaction: str(fd, "reaction"), severity: str(fd, "severity") || undefined }); refreshPatient(patientId); return "Allergie enregistrée."; });
}
export async function removeAllergyAction(patientId: string, allergyId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => { await patients.removeAllergy(await actionActor(), allergyId, str(fd, "reason") ?? ""); refreshPatient(patientId); return "Allergie écartée (gardée dans l'historique)."; });
}
export async function archivePatientAction(patientId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => { await patients.archivePatient(await actionActor(), patientId, str(fd, "reason") ?? ""); refreshPatient(patientId); return "Dossier archivé."; });
}
export async function restorePatientAction(patientId: string, _: ActionState): Promise<ActionState> {
  return runAction(async () => { await patients.restorePatient(await actionActor(), patientId); refreshPatient(patientId); return "Dossier réactivé."; });
}

// ── Consultation payée d'avance à la réception (§7, §8) ──
export async function prepayConsultationAction(visitId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { prepayConsultation } = await import("@/server/services/billing");
    const r = await prepayConsultation(await actionActor(), visitId, { specialtyId: str(fd, "specialtyId") ?? "" });
    revalidatePath("/reception"); revalidatePath("/medecin");
    return `Consultation payée — reçu ${r.payment.number}.`;
  });
}

export async function voucherAction(visitId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const v = await companies.registerVoucher(await actionActor(), visitId, { companyId: str(fd, "companyId"), voucherNumber: str(fd, "voucherNumber"), holderName: str(fd, "holderName"), validUntil: str(fd, "validUntil") });
    revalidatePath("/reception"); return `Bon ${v.voucherNumber} enregistré : le patient ne paie rien pour ce passage.`;
  });
}
