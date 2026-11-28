// Contexte de la requête en cours : qui agit, et sur quel serveur (§4, §12).
// Sert à remplir automatiquement createdById et origin sur chaque ligne créée, sans le répéter dans chaque module.
import { AsyncLocalStorage } from "node:async_hooks";

type Ctx = { userId?: string };
const store = new AsyncLocalStorage<Ctx>();

/** Serveur qui écrit : "local" (serveur de la clinique, variable CMDPRO_ORIGIN=local) ou "online". */
export const ORIGIN: "local" | "online" = process.env.CMDPRO_ORIGIN === "local" ? "local" : "online";

/** Désigne l'utilisateur qui agit pour la suite de l'opération en cours (appelé à la vérification des droits). */
export function setCurrentUser(userId: string | undefined) {
  if (userId && store.getStore()?.userId !== userId) store.enterWith({ userId });
}

export function currentUserId(): string | undefined {
  return store.getStore()?.userId;
}
