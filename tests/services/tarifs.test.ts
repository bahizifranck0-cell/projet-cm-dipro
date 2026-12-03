// Tarifs simplifiés : libellé, catégorie, spécialité, prix (montant + devise) ; code interne généré et conservé ;
// suppression réservée aux tarifs jamais utilisés ; les données existantes (codes, unités, factures) restent intactes.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../src/server/db";
import { ForbiddenError, ValidationError } from "../../src/server/auth/actor";
import * as billing from "../../src/server/services/billing";
import * as spec from "../../src/server/services/specialties";
import * as patients from "../../src/server/services/patients";
import { actorWithRole, freshSeed } from "../helpers";

type A = Awaited<ReturnType<typeof actorWithRole>>;
let admin: A, fin: A, caisse: A, secr: A;
let ped = "";

before(async () => {
  await freshSeed();
  [admin, fin, caisse, secr] = await Promise.all([actorWithRole("SUPER_ADMIN", { superAdmin: true }), actorWithRole("FINANCE"), actorWithRole("CAISSIER"), actorWithRole("SECRETAIRE")]);
  ped = (await spec.createSpecialty(admin.actor, { name: "Pédiatrie (tarifs)" })).id;
});
after(() => db.$disconnect());

test("ajout avec les seuls champs utiles : code interne généré, unité par défaut", async () => {
  const t = await billing.saveTariff(admin.actor, { name: "Consultation pédiatrique", category: "CONSULTATION", specialtyId: ped, price: "15", currency: "USD" });
  assert.match(t.code, /^CONS-\d{4}$/); assert.equal(t.unit, "acte"); assert.equal(t.specialtyId, ped);
  const c = await billing.saveTariff(admin.actor, { name: "Échographie", category: "EXAM", price: "45000", currency: "CDF" });
  assert.equal(c.currency, "CDF"); assert.equal(c.price.toString(), "45000");
  await assert.rejects(billing.saveTariff(admin.actor, { name: "consultation pédiatrique", category: "CONSULTATION", specialtyId: ped, price: "20", currency: "USD" }), /existe déjà/);
  await assert.rejects(billing.saveTariff(admin.actor, { name: "Sans devise", category: "OTHER", price: "5" }), (e: Error) => e instanceof ValidationError && (e as ValidationError).field === "currency");
  await assert.rejects(billing.saveTariff(admin.actor, { name: "Négatif", category: "OTHER", price: "-1", currency: "USD" }), ValidationError);
  await assert.rejects(billing.saveTariff(caisse.actor, { name: "X", category: "OTHER", price: "1", currency: "USD" }), ForbiddenError);
});

test("modification : prix et devise changés, code et unité d'origine conservés", async () => {
  const old = await db.tariffItem.create({ data: { code: "TRANSFUSION", name: "Transfusion", category: "MEDICAL_SERVICE", price: "25", currency: "USD", unit: "poche" } });
  await billing.saveTariff(fin.actor, { name: "Transfusion sanguine", category: "MEDICAL_SERVICE", price: "60000", currency: "CDF" }, old.id);
  const t = await db.tariffItem.findUniqueOrThrow({ where: { id: old.id } });
  assert.equal(t.code, "TRANSFUSION", "la référence utilisée par la banque de sang ne change pas");
  assert.equal(t.unit, "poche"); assert.equal(t.name, "Transfusion sanguine"); assert.equal(t.currency, "CDF");
  assert.ok(await db.auditLog.findFirst({ where: { entityId: old.id, action: "UPDATE" } }));
});

test("suppression : tarif jamais utilisé supprimé ; tarif facturé seulement retirable", async () => {
  const unused = await billing.saveTariff(admin.actor, { name: "Pansement simple", category: "MEDICAL_SERVICE", price: "2", currency: "USD" });
  await assert.rejects(billing.deleteTariff(caisse.actor, unused.id), ForbiddenError);
  await billing.deleteTariff(fin.actor, unused.id);
  assert.equal(await db.tariffItem.findUnique({ where: { id: unused.id } }), null);
  assert.ok(await db.auditLog.findFirst({ where: { entityId: unused.id, action: "DELETE" } }));
  const used = await billing.saveTariff(admin.actor, { name: "Injection", category: "MEDICAL_SERVICE", price: "3", currency: "USD" });
  const p = (await patients.createPatient(secr.actor, { lastName: "Tarif", firstName: "Jean" }, { confirmedNotDuplicate: true })).patient!;
  await db.charge.create({ data: { patientId: p.id, source: "SERVICE", tariffItemId: used.id, description: "Injection", quantity: 1, unitPrice: "3", currency: "USD", total: "3", createdById: admin.user.id } });
  await assert.rejects(billing.deleteTariff(admin.actor, used.id), /ne peut pas être supprimé/);
  await billing.setTariffActive(admin.actor, used.id, false);
  assert.ok(!(await billing.listTariffs()).some((t) => t.id === used.id), "retiré : plus proposé");
  assert.ok((await billing.listTariffs({ retired: true })).some((t) => t.id === used.id));
  assert.equal((await db.charge.findFirstOrThrow({ where: { tariffItemId: used.id } })).total.toString(), "3", "facture intacte");
});

test("liste : recherche, catégorie, spécialité", async () => {
  assert.ok((await billing.listTariffs({ q: "pédiatrie" })).some((t) => t.name === "Consultation pédiatrique"), "recherche par spécialité");
  assert.ok((await billing.listTariffs({ category: "EXAM" })).every((t) => t.category === "EXAM"));
  const n = await billing.tariffCounts();
  assert.ok(n.active >= 3 && n.retired >= 1);
});
