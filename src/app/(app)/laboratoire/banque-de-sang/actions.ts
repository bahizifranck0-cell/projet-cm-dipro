"use server";
import { revalidatePath } from "next/cache";
import { actionActor } from "@/server/auth/current";
import * as bb from "@/server/services/blood-bank";
import { runAction, str, type ActionState } from "@/server/actions/result";

const r = () => revalidatePath("/laboratoire/banque-de-sang");
export async function receiveUnitAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const u = await bb.receiveUnit(await actionActor(), { number: str(fd, "number"), bloodGroup: str(fd, "bloodGroup"), component: str(fd, "component"), volumeMl: str(fd, "volumeMl") ?? "", collectedAt: str(fd, "collectedAt") ?? "", expiryDate: str(fd, "expiryDate") ?? "", source: str(fd, "source") });
    r(); return `Poche ${u.number} entrée en stock.`;
  });
}
export async function transfuseAction(unitId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => { const u = await bb.transfuse(await actionActor(), unitId, { patientId: str(fd, "patientId") ?? "", note: str(fd, "note") }); r(); revalidatePath(`/patients/${u.patientId}`); return `Transfusion de la poche ${u.number} enregistrée au cahier du patient.`; });
}
export async function discardUnitAction(unitId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => { await bb.discardUnit(await actionActor(), unitId, str(fd, "reason") ?? ""); r(); return "Poche écartée."; });
}
