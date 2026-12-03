// Lecture des paramètres du module Rapports (filtres, catégories, export), communs à la page et au PDF.
import { db } from "@/server/db";
import type { HubFilter } from "@/server/services/report-hub";
import { parseFilter } from "./filters";

export type HubSearch = { [k: string]: string | string[] | undefined };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const many = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]).filter(Boolean);

export async function parseHub(sp: HubSearch) {
  const base = parseFilter({ du: one(sp.du), au: one(sp.au) });
  const departmentId = one(sp.service) || undefined;
  const patientNumber = (one(sp.patient) ?? "").trim();
  let patientId: string | undefined;
  if (patientNumber) patientId = (await db.patient.findFirst({ where: { OR: [{ id: patientNumber }, { patientNumber: patientNumber.toUpperCase() }] }, select: { id: true } }))?.id ?? "introuvable";
  const f: HubFilter = { from: base.from, to: base.to, departmentId, companyId: one(sp.entreprise) || undefined, patientId, detail: one(sp.detail) === "1" };
  return { du: base.du, au: base.au, departmentId, patientNumber, f, vue: one(sp.vue) ?? "", cats: many(sp.cat), preview: one(sp.apercu) === "1" };
}

/** Recompose une adresse en gardant les filtres (période, département). */
export function hubQuery(p: { du: string; au: string; departmentId?: string }, extra: Record<string, string | string[] | undefined> = {}) {
  const q = new URLSearchParams({ du: p.du, au: p.au });
  if (p.departmentId) q.set("service", p.departmentId);
  for (const [k, v] of Object.entries(extra)) for (const x of many(v)) q.append(k, x);
  return q.toString();
}
