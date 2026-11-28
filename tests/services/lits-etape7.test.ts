// Étape 7 (§7) : prix par nuit selon la chambre ; les nuits (chambre par chambre) sont facturées à la sortie ; lit libéré notifié.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../src/server/db";
import { ForbiddenError } from "../../src/server/auth/actor";
import * as patients from "../../src/server/services/patients";
import * as hosp from "../../src/server/services/hospitalization";
import * as billing from "../../src/server/services/billing";
import { actorWithRole, freshSeed } from "../helpers";

type A = Awaited<ReturnType<typeof actorWithRole>>;
let secr: A, hp: A, hp2: A, nurse: A, cashier: A, admin: A;
let privee = { id: "", bed: "" }, commune = { id: "", bed: "" }, sansPrix = { id: "", bed: "" };
const days = (n: number) => new Date(Date.now() - n * 86400e3);

before(async () => {
  await freshSeed();
  [secr, hp, hp2, nurse, cashier, admin] = await Promise.all(["SECRETAIRE", "RESP_URGENCES_HOSPITALISATION", "RESP_URGENCES_HOSPITALISATION", "INFIRMIER", "CAISSIER", "SUPER_ADMIN"].map((r) => actorWithRole(r, { superAdmin: r === "SUPER_ADMIN" })));
  const mk = async (code: string, price?: string) => {
    const r = await hosp.createRoom(hp.actor, { code, name: `Chambre ${code}`, category: price ? "privée" : "commune", pricePerNight: price, currency: "USD" });
    return { id: r.id, bed: (await hosp.addBed(hp.actor, r.id, "1")).id };
  };
  privee = await mk("P1", "20"); commune = await mk("C1", "8"); sansPrix = await mk("S1");
});
after(() => db.$disconnect());

test("nuits : minuits franchis à l'heure de Goma", () => {
  const at = (s: string) => new Date(s);
  assert.equal(hosp.nightsBetween(at("2026-11-01T08:00:00Z"), at("2026-11-01T20:00:00Z")), 0);
  assert.equal(hosp.nightsBetween(at("2026-11-01T20:00:00Z"), at("2026-11-02T08:00:00Z")), 1);
  assert.equal(hosp.nightsBetween(at("2026-11-01T21:30:00Z"), at("2026-11-01T22:30:00Z")), 1, "23 h 30 → 0 h 30 à Goma : une nuit");
  assert.equal(hosp.nightsBetween(at("2026-11-01T08:00:00Z"), at("2026-11-04T08:00:00Z")), 3);
});

test("prix par chambre : modifiable par le responsable, tracé", async () => {
  await assert.rejects(hosp.setRoomPrice(nurse.actor, privee.id, { pricePerNight: "25" }), ForbiddenError);
  await assert.rejects(hosp.setRoomPrice(hp.actor, privee.id, { pricePerNight: "abc" }), /Prix par nuit invalide/);
  const r = await hosp.setRoomPrice(hp.actor, privee.id, { pricePerNight: "25", currency: "USD" });
  assert.equal(r.pricePerNight!.toString(), "25");
  assert.ok(await db.auditLog.findFirst({ where: { entityId: privee.id, action: "UPDATE" } }));
});

test("séjour dans deux chambres : nuits facturées par chambre, à la sortie bloquée tant que non payées ; lit libéré notifié", async () => {
  const p = (await patients.createPatient(secr.actor, { lastName: "Nuits", firstName: "Test", phone: "0990001122" }, { confirmedNotDuplicate: true })).patient!;
  const adm = await hosp.admit(hp.actor, { patientId: p.id, type: "HOSPITALIZATION", reason: "Paludisme grave", bedId: commune.bed });
  // 3 nuits en salle commune, puis 2 nuits en chambre privée (dates reculées pour le test)
  const first = await db.bedAssignment.findFirstOrThrow({ where: { admissionId: adm.id } });
  await db.bedAssignment.update({ where: { id: first.id }, data: { startAt: days(5) } });
  await db.admission.update({ where: { id: adm.id }, data: { admittedAt: days(5) } });
  await hosp.assignBed(hp.actor, adm.id, privee.bed);
  const second = await db.bedAssignment.findFirstOrThrow({ where: { admissionId: adm.id, endAt: null } });
  await db.bedAssignment.update({ where: { id: first.id }, data: { endAt: days(2) } });
  await db.bedAssignment.update({ where: { id: second.id }, data: { startAt: days(2) } });
  const n = await hosp.stayNights(adm.id);
  assert.equal(n.total, 5);
  assert.deepEqual(n.rooms.map((x) => [x.room.code, x.nights]).sort(), [["C1", 3], ["P1", 2]]);

  await assert.rejects(hosp.discharge(hp.actor, adm.id), /Sortie bloquée/);
  const lines = await db.charge.findMany({ where: { admissionId: adm.id, source: "HOSPITALIZATION", status: "ACTIVE" }, orderBy: { total: "asc" } });
  assert.deepEqual(lines.map((l) => [l.description, l.total.toString()]), [["Séjour — chambre C1 (Chambre C1) : 3 nuits", "24"], ["Séjour — chambre P1 (Chambre P1) : 2 nuits", "50"]]);
  const inv = await billing.createPatientInvoice(cashier.actor, p.id, "USD");
  assert.equal(inv.total.toString(), "74");
  await billing.recordPayment(cashier.actor, inv.id, { amount: "74", currency: "USD" });
  await hosp.discharge(hp.actor, adm.id, "Guéri");
  const bed = await db.bed.findUniqueOrThrow({ where: { id: privee.bed } });
  assert.equal(bed.status, "AVAILABLE");
  assert.ok(await db.notification.findFirst({ where: { recipientUserId: hp2.user.id, type: "BED_FREED", entityId: privee.bed } }), "lit libéré notifié");
  assert.equal(await db.charge.count({ where: { admissionId: adm.id, source: "HOSPITALIZATION", status: "ACTIVE", invoiceId: null } }), 0, "pas de nuit refacturée");
});

test("chambre sans prix : tarif « hospitalisation » général par nuit ; séjour d'un jour = une nuit", async () => {
  const p = (await patients.createPatient(secr.actor, { lastName: "Jour", firstName: "Test", phone: "0990003344" }, { confirmedNotDuplicate: true })).patient!;
  const adm = await hosp.admit(hp.actor, { patientId: p.id, type: "EMERGENCY", bedId: sansPrix.bed });
  assert.equal((await hosp.updateStayCharge(hp.actor, adm.id)).length, 0, "ni prix de chambre ni tarif : rien n'est inventé");
  await billing.saveTariff(admin.actor, { code: "HOSP-NUIT", name: "Nuit d'hospitalisation", category: "HOSPITALIZATION", price: "6", currency: "USD" });
  const c = await hosp.updateStayCharge(hp.actor, adm.id);
  assert.equal(c.length, 1); assert.equal(c[0].total.toString(), "6"); assert.match(c[0].description, /1 nuit$/);
});
