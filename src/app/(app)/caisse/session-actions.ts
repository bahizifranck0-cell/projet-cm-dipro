"use server";
// Actions du module Caisse : trois caisses (§8), sessions, entrées, versements, corrections.
import { revalidatePath } from "next/cache";
import { actionActor } from "@/server/auth/current";
import { runAction, str, type ActionState } from "@/server/actions/result";
import * as cash from "@/server/services/cash";

const refresh = () => revalidatePath("/caisse");

export async function openSessionAction(register: string, currency: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const s = await cash.openSession(await actionActor(), { register, currency, openingFloat: str(fd, "openingFloat") ?? "", notes: str(fd, "notes") });
    refresh(); return `${cash.REGISTER_LABEL[s.register]} : session ${s.currency} ouverte.`;
  });
}

export async function closeSessionAction(register: string, currency: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const counts: Record<string, string> = {};
    for (const [k, v] of fd.entries()) if (k.startsWith("count_") && typeof v === "string") counts[k.slice(6)] = v;
    const transfer = str(fd, "transfer");
    const s = await cash.closeSession(await actionActor(), { register, currency, counts, notes: str(fd, "notes"), transfer });
    refresh();
    const d = Number(s.difference ?? 0);
    return `Session clôturée (écart ${d >= 0 ? "+" : ""}${d.toFixed(2)} ${s.currency})${transfer && Number(transfer.replace(",", ".")) > 0 ? " — versement envoyé à la grande caisse" : ""}.`;
  });
}

export async function operationAction(register: string, currency: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const op = await cash.createOperation(await actionActor(), { register, type: "IN", currency, amount: str(fd, "amount") ?? "", category: str(fd, "category") ?? "", method: str(fd, "method") ?? "cash", description: str(fd, "description") });
    refresh(); return `Opération ${op.number} enregistrée.`;
  });
}

export async function transferAction(register: string, currency: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const t = await cash.sendTransfer(await actionActor(), { register, currency, amount: str(fd, "amount") ?? "", note: str(fd, "note") });
    refresh(); return `Versement ${t.number} envoyé : la grande caisse doit confirmer la réception.`;
  });
}

export async function confirmTransferAction(id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const t = await cash.confirmTransfer(await actionActor(), id, { received: str(fd, "received") ?? "", note: str(fd, "note") });
    refresh();
    return t.difference && !t.difference.isZero() ? `Versement ${t.number} reçu avec un écart de ${t.difference.toFixed(2)} ${t.currency} (signalé au directeur).` : `Versement ${t.number} reçu.`;
  });
}

export async function correctOperationAction(id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const op = await cash.correctOperation(await actionActor(), id, str(fd, "reason") ?? "");
    refresh(); return `Mouvement inverse ${op.number} enregistré.`;
  });
}
