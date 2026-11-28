// Données de démonstration (§13) : remise à zéro par l'administrateur.
// - L'instantané (« DemoSnapshot ») est pris à la fin de la génération des données fictives.
// - La remise à zéro vide toutes les tables métier puis recharge l'instantané, en quelques secondes, dans une seule transaction.
// - Restent intacts : le catalogue des permissions, les rôles et leurs droits, les moyens de paiement, l'historique des migrations,
//   et les comptes Super Administrateur réels (hors comptes « demo.* »), dont le mot de passe n'est pas touché.
// Réservé à l'instance de démonstration (CMDPRO_DEMO=1).
import { db, type Tx } from "../db";
import { ForbiddenError, type Actor } from "../auth/actor";
import { isDemo } from "@/lib/demo";
import { audit } from "./audit";

const KEEP = new Set(["_prisma_migrations", "Role", "Permission", "RolePermission", "PaymentMethod", "DemoSnapshot"]);
const NOT_SNAPSHOT = new Set(["Session", "SyncOutbox", "SyncState", "SyncConflict"]); // vidées, jamais rechargées
const q = (t: string) => `"${t.replace(/"/g, '""')}"`;

async function businessTables(tx: Tx) {
  const rows = await tx.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`;
  return rows.map((r) => r.tablename).filter((t) => !KEEP.has(t));
}

/** Ordre de chargement : les tables référencées d'abord (clés étrangères). */
async function loadOrder(tx: Tx, tables: string[]) {
  const fks = await tx.$queryRaw<{ child: string; parent: string }[]>`
    SELECT c.relname AS child, p.relname AS parent FROM pg_constraint k
    JOIN pg_class c ON c.oid = k.conrelid JOIN pg_class p ON p.oid = k.confrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE k.contype = 'f' AND n.nspname = 'public' AND c.relname <> p.relname`;
  const set = new Set(tables), done = new Set<string>(), out: string[] = [];
  const visit = (t: string, stack: Set<string>) => {
    if (done.has(t) || stack.has(t)) return;
    stack.add(t);
    for (const f of fks) if (f.child === t && set.has(f.parent)) visit(f.parent, stack);
    stack.delete(t); done.add(t); out.push(t);
  };
  for (const t of tables) visit(t, new Set());
  return out;
}

async function setTriggers(tx: Tx, tables: string[], on: boolean) {
  for (const t of tables) await tx.$executeRawUnsafe(`ALTER TABLE ${q(t)} ${on ? "ENABLE" : "DISABLE"} TRIGGER USER`);
}

/** Vide toutes les tables métier (déclencheurs d'inaltérabilité suspendus le temps de l'opération), sauf les administrateurs réels. */
export async function wipeBusinessData(tx: Tx) {
  const tables = await businessTables(tx);
  const admins = await tx.$queryRaw<{ j: unknown }[]>`SELECT coalesce(jsonb_agg(to_jsonb(u) || jsonb_build_object('employeeId', null, 'departmentId', null)), '[]'::jsonb) AS j FROM "User" u WHERE u."isSuperAdmin" AND u.username NOT LIKE 'demo.%'`;
  await setTriggers(tx, tables, false);
  await tx.$executeRawUnsafe(`TRUNCATE ${tables.map(q).join(", ")} RESTART IDENTITY CASCADE`);
  await tx.$executeRawUnsafe(`INSERT INTO "User" SELECT * FROM jsonb_populate_recordset(NULL::"User", $1::jsonb)`, JSON.stringify(admins[0].j));
  await setTriggers(tx, tables, true);
}

/** Instantané des données de démonstration (sans les sessions, la file de synchronisation ni les administrateurs réels). */
export async function takeDemoSnapshot() {
  await db.$transaction(async (tx) => {
    const tables = (await businessTables(tx)).filter((t) => !NOT_SNAPSHOT.has(t));
    await tx.$executeRawUnsafe(`DELETE FROM "DemoSnapshot"`);
    for (const t of tables) {
      const where = t === "User" ? ` WHERE NOT (x."isSuperAdmin" AND x.username NOT LIKE 'demo.%')` : "";
      // par paquets de 300 lignes : une valeur JSON est limitée en taille (fichiers PDF)
      await tx.$executeRawUnsafe(`INSERT INTO "DemoSnapshot" ("table", part, rows, "takenAt") SELECT $1, (rn - 1) / 300, jsonb_agg(j ORDER BY rn), now() FROM (SELECT to_jsonb(x) AS j, row_number() OVER () AS rn FROM ${q(t)} x${where}) s GROUP BY (rn - 1) / 300`, t);
    }
  }, { timeout: 300_000, maxWait: 30_000 });
}

export async function demoSnapshotInfo() {
  const r = await db.$queryRaw<{ n: bigint; at: Date | null }[]>`SELECT count(DISTINCT "table")::bigint AS n, max("takenAt") AS at FROM "DemoSnapshot"`;
  return { tables: Number(r[0].n), takenAt: r[0].at };
}

/** Remise à zéro : on vide, puis on recharge l'instantané ; les compteurs automatiques reprennent après la plus grande valeur. */
export async function resetDemoData(actor: Actor) {
  if (!actor.isSuperAdmin) throw new ForbiddenError("Seul l'administrateur remet la démonstration à zéro.");
  if (!isDemo()) throw new ForbiddenError("La remise à zéro n'existe que sur l'instance de démonstration.");
  const info = await demoSnapshotInfo();
  if (!info.tables) throw new ForbiddenError("Aucun instantané de démonstration : relancez le déploiement pour le créer.");
  await db.$transaction(async (tx) => {
    await wipeBusinessData(tx);
    const snap = new Set((await tx.$queryRaw<{ table: string }[]>`SELECT "table" FROM "DemoSnapshot"`).map((r) => r.table));
    const order = (await loadOrder(tx, await businessTables(tx))).filter((t) => snap.has(t));
    await setTriggers(tx, order, false);
    for (const t of order) {
      const cols = await tx.$queryRaw<{ column_name: string; data_type: string }[]>`SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ${t} ORDER BY ordinal_position`;
      const list = cols.map((c) => q(c.column_name)).join(", ");
      await tx.$executeRawUnsafe(`INSERT INTO ${q(t)} (${list}) SELECT ${cols.map((c) => `r.${q(c.column_name)}`).join(", ")} FROM "DemoSnapshot" s, jsonb_populate_recordset(NULL::${q(t)}, s.rows) r WHERE s."table" = $1 ON CONFLICT DO NOTHING`, t);
      const numericId = cols.some((c) => c.column_name === "id" && (c.data_type === "bigint" || c.data_type === "integer"));
      const seq = numericId ? await tx.$queryRaw<{ s: string | null }[]>`SELECT pg_get_serial_sequence(${`"${t}"`}, 'id') AS s` : [];
      if (seq[0]?.s) await tx.$executeRawUnsafe(`SELECT setval('${seq[0].s}', coalesce((SELECT max(id) FROM ${q(t)}), 0) + 1, false)`);
    }
    await setTriggers(tx, order, true);
    await audit(actor, { action: "DEMO_RESET", module: "settings", entityType: "Demo", entityId: "snapshot", details: { summary: "Données de démonstration remises à zéro" } }, tx);
  }, { timeout: 300_000, maxWait: 30_000 });
}
