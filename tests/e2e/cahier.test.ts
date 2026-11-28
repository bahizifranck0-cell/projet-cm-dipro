// Étape 2 dans le navigateur : résumé du dossier, groupe sanguin, allergies, cahier filtrable, accessibilité.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { chromium, type Browser, type Page } from "playwright";
import { BASE, axeViolations, overflowPx, startServer, stopServer } from "./lib/server";
import { account, openAs, type Acc } from "./lib/accounts";
import { db } from "../../src/server/db";

const tag = `cah${Date.now().toString(36)}`;
const LAST = `MAPENDO${tag}`.toUpperCase();
let server: ChildProcess, browser: Browser;
const errors: string[] = [];
let secr: Acc, cashier: Acc;
let patientId = "";

before(async () => {
  [secr, cashier] = [await account(tag, "SECRETAIRE", "Grace", "Secretaire"), await account(tag, "CAISSIER", "Imani", "Caisse")];
  server = await startServer(); browser = await chromium.launch();
});
after(async () => { await browser?.close(); stopServer(server); await db.$disconnect(); });

const dialog = (p: Page) => p.getByRole("dialog");

test("Cahier du patient — écran", async (t) => {
  const s = await openAs(browser, errors, secr.username);
  await t.test("création du dossier : entrée « Dossier créé » dans le cahier", async () => {
    await s.goto(`${BASE}/patients/nouveau`);
    await s.getByLabel("Nom *", { exact: true }).fill(LAST); await s.getByLabel("Prénom *", { exact: true }).fill("Grâce");
    await s.getByLabel("Téléphone").fill("0991112233");
    await s.getByRole("button", { name: /Créer le dossier/ }).click();
    await s.waitForURL(/\/patients\/[0-9a-f-]{36}\?cree=1/);
    patientId = s.url().split("/patients/")[1].split("?")[0];
    await s.getByRole("tab", { name: /Cahier/ }).waitFor();
    await s.getByText(/Dossier créé \(/).waitFor();
  });
  await t.test("groupe sanguin et allergie depuis le résumé", async () => {
    await s.getByRole("button", { name: "Groupe sanguin" }).click();
    await dialog(s).getByLabel("Groupe sanguin *").selectOption("O_POS");
    await dialog(s).getByRole("button", { name: "Enregistrer" }).click();
    await s.getByRole("status").filter({ hasText: "Groupe sanguin enregistré." }).waitFor();
    await s.getByRole("button", { name: "Ajouter une allergie" }).click();
    await dialog(s).getByLabel(/Substance/).fill("Pénicilline");
    await dialog(s).getByLabel("Gravité").selectOption("SEVERE");
    await dialog(s).getByRole("button", { name: "Enregistrer" }).click();
    await s.getByText("Pénicilline · sévère").waitFor();
    await s.getByText("Groupe sanguin : O+").waitFor();
    await s.getByText(/Allergie signalée : Pénicilline \(sévère\)/).waitFor();
    assert.deepEqual(await axeViolations(s), []);
  });
  await t.test("filtre par type et regroupement par visite", async () => {
    await s.getByLabel("Type").selectOption("PATIENT");
    await s.getByLabel("Regrouper par visite").check();
    await s.getByRole("button", { name: "Afficher" }).click();
    await s.waitForURL(/type=PATIENT.*groupe=visite/);
    await s.getByRole("heading", { name: "Hors passage" }).waitFor();
  });
  await t.test("téléphone : sans débordement, accessible", async () => {
    const m = await openAs(browser, errors, secr.username, undefined, { width: 390, height: 844 });
    await m.goto(`${BASE}/patients/${patientId}`);
    await m.getByText(/Dossier créé \(/).waitFor();
    assert.ok((await overflowPx(m)) <= 0);
    assert.deepEqual(await axeViolations(m), []);
  });
  await t.test("la caisse voit le solde, pas les entrées médicales", async () => {
    const c = await openAs(browser, errors, cashier.username);
    await c.goto(`${BASE}/patients/${patientId}`);
    await c.getByText("Solde à payer").waitFor();
    await c.getByText("Rien à payer").waitFor();
    assert.equal(await c.getByRole("option", { name: "Consultation" }).count(), 0, "le type Consultation n'est pas proposé à la caisse");
  });
  assert.deepEqual(errors, []);
});
