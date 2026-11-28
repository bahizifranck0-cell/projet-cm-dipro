import { Prisma, PrismaClient } from "@prisma/client";
import { ORIGIN, currentUserId } from "./context";
import { demoNow } from "./clock";

// Un seul client Prisma par processus (évite les connexions multiples en dev).
const g = globalThis as unknown as { __cmdproPrisma?: PrismaClient };
// Adresse de la base : forcée par les scripts (CMDPRO_DATABASE_URL), sinon celle de la base connectée
// depuis Vercel (POSTGRES_PRISMA_URL), sinon DATABASE_URL.
const url = process.env.CMDPRO_DATABASE_URL || process.env.POSTGRES_PRISMA_URL || process.env.DATABASE_URL;
// Tables techniques de synchronisation : sans auteur ni origine fournis par l'application.
const NO_AUDIT = new Set(["SyncOutbox", "SyncState", "SyncConflict"]);
type Row = Record<string, unknown>;
// Colonnes « par défaut maintenant » de chaque table (utilisées seulement par l'horloge de démonstration).
let nowFields: Map<string, string[]> | null = null;
const nowFieldsOf = (model: string) => {
  nowFields ??= new Map(Prisma.dmmf.datamodel.models.map((m) => [m.name, m.fields.filter((f) => f.isUpdatedAt || (f.default && typeof f.default === "object" && "name" in f.default && f.default.name === "now")).map((f) => f.name)]));
  return nowFields.get(model) ?? [];
};
const stamp = (model: string | undefined, data: unknown) => {
  if (!model || NO_AUDIT.has(model) || !data || typeof data !== "object") return;
  const fakeNow = demoNow();
  for (const row of (Array.isArray(data) ? data : [data]) as Row[]) {
    if (row.origin === undefined) row.origin = ORIGIN;
    if (row.createdById === undefined) { const u = currentUserId(); if (u) row.createdById = u; }
    if (fakeNow) for (const f of nowFieldsOf(model)) if (row[f] === undefined) row[f] = fakeNow; // historique de démonstration
  }
};

/** Client Prisma : chaque création reçoit automatiquement son auteur (createdById) et son origine (local / en ligne). */
function createClient() {
  const base = new PrismaClient(url ? { datasourceUrl: url } : undefined);
  return base.$extends({
    query: {
      $allModels: {
        async create({ model, args, query }) { stamp(model, args.data); return query(args); },
        async createMany({ model, args, query }) { stamp(model, args.data); return query(args); },
        async createManyAndReturn({ model, args, query }) { stamp(model, args.data); return query(args); },
        async upsert({ model, args, query }) { stamp(model, args.create); return query(args); },
      },
    },
  }) as unknown as PrismaClient; // même interface pour le reste du code
}
export const db: PrismaClient = g.__cmdproPrisma ?? createClient();
if (process.env.NODE_ENV !== "production") g.__cmdproPrisma = db;

export type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
