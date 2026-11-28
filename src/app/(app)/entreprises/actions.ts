"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { actionActor } from "@/server/auth/current";
import * as co from "@/server/services/companies";
import { runAction, str, type ActionState } from "@/server/actions/result";

const input = (fd: FormData) => ({ code: str(fd, "code"), name: str(fd, "name"), contactName: str(fd, "contactName"), phone: str(fd, "phone"), email: str(fd, "email"), address: str(fd, "address"), currency: str(fd, "currency"), notes: str(fd, "notes") });
export async function companyAction(id: string | null, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => { const c = await co.saveCompany(await actionActor(), input(fd), id ?? undefined); revalidatePath("/entreprises"); revalidatePath(`/entreprises/${c.id}`); return id ? "Entreprise enregistrée." : `Entreprise ${c.name} ajoutée.`; });
}
export async function companyActiveAction(id: string, active: boolean, _: ActionState): Promise<ActionState> {
  return runAction(async () => { await co.setCompanyActive(await actionActor(), id, active); revalidatePath(`/entreprises/${id}`); return active ? "Convention réactivée." : "Convention suspendue : plus aucun nouveau bon."; });
}
export async function issueStatementAction(id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  let invId = "";
  const r = await runAction(async () => { invId = (await co.issueCompanyInvoice(await actionActor(), id, str(fd, "period") ?? "")).id; });
  if (r?.ok) redirect(`/caisse/factures/${invId}?creee=1`);
  return r;
}
