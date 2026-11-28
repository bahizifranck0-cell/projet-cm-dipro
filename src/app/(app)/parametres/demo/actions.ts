"use server";
import { redirect } from "next/navigation";
import { actionActor } from "@/server/auth/current";
import { resetDemoData } from "@/server/services/demo-data";
import { runAction, type ActionState } from "@/server/actions/result";

export async function resetDemoAction(_: ActionState): Promise<ActionState> {
  const r = await runAction(async () => { await resetDemoData(await actionActor()); });
  if (r?.ok) redirect("/connexion?demo=reinitialisee");
  return r;
}
