// Rendez-vous dans le navigateur : carte entièrement cliquable (dossier du patient) avec des boutons qui n'exécutent
// que leur action, arrivée depuis le rendez-vous → file du médecin, réaffectation tracée, séparation entre médecins,
// caisse sans accès, accessibilité et téléphone.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { chromium, type Browser } from "playwright";
import { BASE, axeViolations, overflowPx, startServer, stopServer } from "./lib/server";
import { account, openAs, type Acc } from "./lib/accounts";
import { db } from "../../src/server/db";
import { actorWithRole } from "../helpers";
import * as patients from "../../src/server/services/patients";
import * as appts from "../../src/server/services/appointments";

const tag = `rv${Date.now().toString(36)}`;
let server: ChildProcess, browser: Browser;
const errors: string[] = [];
let drA: Acc, drB: Acc, accueil: Acc, secr: Acc, caisse: Acc;
let pA = "", pB = "", nameA = "", nameB = "", apptA = "", apptB = "";
let k = 0;
const soon = () => new Date(Date.now() + (20 + k++) * 60e3 + 2 * 3600e3).toISOString().slice(0, 16);

before(async () => {
  [drA, drB, accueil, secr, caisse] = await Promise.all([
    account(tag, "MEDECIN", "Amani", "Docteura"), account(`${tag}b`, "MEDECIN", "Baraka", "Docteurb"),
    account(tag, "RECEPTIONNISTE", "Rita", "Accueil"), account(tag, "SECRETAIRE", "Sifa", "Secretaire"), account(tag, "CAISSIER", "Cizungu", "Caisse"),
  ]);
  const dep = await db.department.create({ data: { code: `D-${tag}`, name: `Consultations ${tag}` } });
  const sp = await db.specialty.create({ data: { code: `G-${tag}`, name: `Généraliste ${tag}` } });
  for (const d of [drA, drB]) await db.doctorAssignment.create({ data: { employeeId: d.empId, specialtyId: sp.id, departmentId: dep.id } });
  const s = await actorWithRole("SECRETAIRE");
  nameA = `Rdvun${tag}`; nameB = `Rdvdeux${tag}`;
  pA = (await patients.createPatient(s.actor, { lastName: nameA, firstName: "Esther" }, { confirmedNotDuplicate: true })).patient!.id;
  pB = (await patients.createPatient(s.actor, { lastName: nameB, firstName: "Jonas" }, { confirmedNotDuplicate: true })).patient!.id;
  apptA = (await appts.createAppointment(s.actor, { patientId: pA, doctorId: drA.empId, scheduledAt: soon(), reason: "Contrôle tension" })).id;
  apptB = (await appts.createAppointment(s.actor, { patientId: pB, doctorId: drB.empId, scheduledAt: soon(), reason: "Résultats" })).id;
  server = await startServer(); browser = await chromium.launch();
});
after(async () => { await browser?.close(); stopServer(server); await db.$disconnect(); });

test("Rendez-vous", async (t) => {
  const s = await openAs(browser, errors, secr.username);
  const card = (page: typeof s, name: string) => page.getByRole("listitem").filter({ has: page.getByRole("link", { name: new RegExp(name, "i") }) });

  await t.test("vue par département et par médecin ; statut Programmé ; accessibilité", async () => {
    await s.goto(`${BASE}/rendez-vous`);
    await s.getByRole("navigation", { name: "Vues des rendez-vous" }).getByRole("link", { name: /Rendez-vous programmés/ }).waitFor();
    await s.getByRole("heading", { name: `Consultations ${tag}` }).waitFor();
    await s.getByRole("heading", { name: new RegExp(`Dr DOCTEURA${tag}`, "i") }).waitFor();
    await card(s, nameA).getByText("Programmé", { exact: true }).waitFor();
    assert.deepEqual(await axeViolations(s), []);
  });

  await t.test("un bouton n'exécute que son action : Confirmer reste sur la page", async () => {
    await card(s, nameA).getByRole("button", { name: /^Confirmer/ }).click();
    await s.getByRole("status").filter({ hasText: "Rendez-vous confirmé." }).waitFor();
    assert.match(s.url(), /\/rendez-vous/);
    await card(s, nameA).getByText("Confirmé", { exact: true }).waitFor();
  });

  await t.test("réaffecter (médecin absent) : dialogue, motif, médecin initial conservé", async () => {
    await card(s, nameB).getByRole("button", { name: /^Réaffecter/ }).click();
    const dlg = s.getByRole("dialog", { name: "Réaffecter le rendez-vous" });
    await dlg.getByLabel("Nouveau médecin *").selectOption(drA.empId);
    await dlg.getByLabel("Motif *").fill("Dr Baraka absent");
    await dlg.getByRole("button", { name: "Réaffecter" }).click();
    await s.getByRole("status").filter({ hasText: /Rendez-vous réaffecté/ }).waitFor();
    assert.match(s.url(), /\/rendez-vous/, "pas de navigation vers le dossier");
    await card(s, nameB).getByText(new RegExp(`Initialement Dr DOCTEURB${tag}b`, "i")).waitFor();
  });

  await t.test("cliquer sur la carte (hors boutons) ouvre le dossier du patient", async () => {
    const box = await card(s, nameA).boundingBox();
    await s.mouse.click(box!.x + box!.width * 0.45, box!.y + box!.height - 6);
    await s.waitForURL(new RegExp(`/patients/${pA}`));
  });

  await t.test("accueil : « Enregistrer l'arrivée » → En attente, dans la file du médecin", async () => {
    const r = await openAs(browser, errors, accueil.username);
    await r.goto(`${BASE}/rendez-vous`);
    await card(r, nameA).getByRole("button", { name: /^Enregistrer l'arrivée/ }).click();
    await r.getByRole("status").filter({ hasText: /Arrivée enregistrée/ }).waitFor();
    assert.match(r.url(), /\/rendez-vous/);
    await r.goto(`${BASE}/rendez-vous?vue=attente`);
    await card(r, nameA).getByText("En attente", { exact: true }).waitFor();
    await r.goto(`${BASE}/rendez-vous?vue=arrives`);
    await card(r, nameA).waitFor();
    assert.equal(await card(r, nameA).getByRole("button", { name: /^Réaffecter/ }).count(), 0, "l'accueil n'a pas « Rendez-vous — Modifier »");
    assert.deepEqual(await axeViolations(r), []);
  });

  await t.test("chaque médecin ne voit que ses patients ; le patient arrivé est dans la file du médecin", async () => {
    const a = await openAs(browser, errors, drA.username);
    await a.goto(`${BASE}/rendez-vous`);
    await a.getByRole("link", { name: /Mes rendez-vous/ }).waitFor();
    await card(a, nameB).waitFor(); // réaffecté à Dr A
    await a.goto(`${BASE}/medecin`);
    await a.getByRole("link", { name: new RegExp(nameA, "i") }).first().waitFor();
    await a.getByText(/Rendez-vous RDV-/).first().waitFor();
    const b = await openAs(browser, errors, drB.username);
    await b.goto(`${BASE}/rendez-vous?vue=historique`);
    await b.getByRole("heading", { name: "Rendez-vous", exact: true }).waitFor();
    assert.equal(await b.getByRole("link", { name: new RegExp(nameA, "i") }).count(), 0, "Dr B ne voit pas le patient de Dr A");
    await card(b, nameB).waitFor(); // médecin initial : conserve la trace dans son historique
    const res = await b.goto(`${BASE}/rendez-vous/${apptA}`);
    assert.ok(res); await b.waitForURL(/acces-refuse/);
  });

  await t.test("fiche de suivi : historique de la réaffectation et lien au dossier", async () => {
    await s.goto(`${BASE}/rendez-vous/${apptB}`);
    await s.getByRole("heading", { name: /Rendez-vous RDV-/ }).waitFor();
    await s.getByText(/Réaffecté : Dr DOCTEURB.* → Dr DOCTEURA/i).waitFor();
    await s.getByText("Dr Baraka absent").first().waitFor();
    await s.getByRole("link", { name: "Ouvrir le dossier du patient" }).waitFor();
    assert.deepEqual(await axeViolations(s), []);
  });

  await t.test("la caisse n'accède pas aux rendez-vous", async () => {
    const c = await openAs(browser, errors, caisse.username);
    await c.goto(`${BASE}/rendez-vous`);
    await c.waitForURL(/acces-refuse/);
  });

  await t.test("téléphone : sans débordement", async () => {
    const m = await openAs(browser, errors, secr.username, undefined, { width: 390, height: 844 });
    await m.goto(`${BASE}/rendez-vous?vue=historique`);
    await card(m, nameB).waitFor();
    assert.ok((await overflowPx(m)) <= 0);
  });

  await t.test("aucune erreur dans la console", () => assert.deepEqual(errors, []));
});
