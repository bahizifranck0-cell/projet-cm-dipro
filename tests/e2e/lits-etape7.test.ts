// Étape 7 dans le navigateur : prix par nuit de la chambre, nuits du séjour, frais de séjour par chambre.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { chromium, type Browser } from "playwright";
import { BASE, axeViolations, overflowPx, startServer, stopServer } from "./lib/server";
import { account, openAs, type Acc } from "./lib/accounts";
import { db } from "../../src/server/db";

const tag = `e7${Date.now().toString(36)}`;
const ROOM = `R${tag}`.toUpperCase().slice(0, 12);
let server: ChildProcess, browser: Browser;
const errors: string[] = [];
let resp: Acc;
let patientId = "";

before(async () => {
  resp = await account(tag, "RESP_URGENCES_HOSPITALISATION", "Amina", "Resp");
  patientId = (await db.patient.create({ data: { patientNumber: `P7-${tag}`, lastName: `SIKU${tag}`.toUpperCase(), firstName: "Paul", searchName: `siku${tag} paul` } })).id;
  server = await startServer(); browser = await chromium.launch();
});
after(async () => { await browser?.close(); stopServer(server); await db.$disconnect(); });

test("Étape 7 — prix par nuit et nuits facturées", async (t) => {
  const r = await openAs(browser, errors, resp.username);
  let admissionId = "";
  await t.test("création d'une chambre avec son prix par nuit, puis changement de prix", async () => {
    await r.goto(`${BASE}/hospitalisation/chambres`);
    await r.getByLabel("Code *").fill(ROOM);
    await r.getByLabel("Nom *").fill("Chambre privée test");
    await r.getByLabel("Catégorie *").fill("privée");
    await r.getByLabel("Prix par nuit", { exact: true }).fill("15");
    await r.getByRole("button", { name: "Créer la chambre" }).click();
    await r.getByRole("status").filter({ hasText: "Chambre créée." }).waitFor();
    await r.getByText("15 USD / nuit").first().waitFor();
    await r.getByLabel(`Prix par nuit de ${ROOM}`).fill("18");
    await r.getByRole("button", { name: "Enregistrer le prix" }).first().click();
    await r.getByRole("status").filter({ hasText: "Prix enregistré : 18 USD par nuit." }).waitFor();
    assert.deepEqual(await axeViolations(r), []);
  });
  await t.test("séjour de 2 nuits : estimation à l'écran et frais de séjour au prix de la chambre", async () => {
    const room = await db.room.findUniqueOrThrow({ where: { code: ROOM } });
    const bed = await db.bed.create({ data: { roomId: room.id, code: "1", status: "OCCUPIED" } });
    const since = new Date(Date.now() - 2 * 86400e3);
    const adm = await db.admission.create({ data: { patientId, type: "HOSPITALIZATION", admittedById: resp.userId, admittedAt: since, bedAssignments: { create: { bedId: bed.id, startAt: since, assignedById: resp.userId } } } });
    admissionId = adm.id;
    await r.goto(`${BASE}/hospitalisation/${adm.id}`);
    await r.getByText(new RegExp(`${ROOM} : 2 × 18 USD`)).waitFor();
    await r.getByRole("button", { name: "Mettre à jour les frais de séjour" }).click();
    await r.getByRole("status").filter({ hasText: /chambre .* : 2 nuits/ }).waitFor();
    const c = await db.charge.findFirstOrThrow({ where: { admissionId: adm.id, status: "ACTIVE" } });
    assert.equal(c.total.toString(), "36");
  });
  await t.test("téléphone : page du séjour sans débordement", async () => {
    const m = await openAs(browser, errors, resp.username, undefined, { width: 390, height: 844 });
    await m.goto(`${BASE}/hospitalisation/${admissionId}`);
    await m.getByText(/Nuits à ce jour/).waitFor();
    assert.ok((await overflowPx(m)) <= 0);
    assert.deepEqual(await axeViolations(m), []);
  });
  assert.deepEqual(errors, []);
});
