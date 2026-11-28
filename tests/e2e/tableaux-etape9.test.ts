// Étapes 9-10 dans le navigateur : tableau du directeur (période, comparaison, 12 mois), tableau par rôle, rapports PDF et CSV.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { chromium, type Browser } from "playwright";
import { BASE, axeViolations, overflowPx, startServer, stopServer } from "./lib/server";
import { account, openAs, type Acc } from "./lib/accounts";
import { db } from "../../src/server/db";

const tag = `e9${Date.now().toString(36)}`;
let server: ChildProcess, browser: Browser;
const errors: string[] = [];
let dg: Acc, labm: Acc;

before(async () => {
  [dg, labm] = [await account(tag, "DIRECTEUR_GENERAL", "Paul", "Directeur"), await account(tag, "RESP_LABORATOIRE", "Neema", "Labo")];
  server = await startServer(); browser = await chromium.launch();
});
after(async () => { await browser?.close(); stopServer(server); await db.$disconnect(); });

test("Tableaux de bord et rapports", async (t) => {
  await t.test("le directeur : tableau central, filtres, alertes, évolution sur 12 mois", async () => {
    const d = await openAs(browser, errors, dg.username);
    await d.getByRole("link", { name: "Tableau de bord du directeur" }).first().click();
    await d.waitForURL(/\/direction/);
    for (const s of ["Décisions en attente", "Alertes", "Finances", "Activité", "Stocks", "Évolution sur 12 mois"]) await d.getByRole("region", { name: new RegExp(s) }).waitFor();
    await d.getByText("Recettes de la période").waitFor();
    await d.getByLabel("Du", { exact: true }).fill("2026-01-01");
    await d.getByRole("button", { name: "Afficher" }).click();
    await d.waitForURL(/du=2026-01-01/);
    await d.getByText(/vs période précédente|nouveau sur la période|= période précédente/).first().waitFor();
    assert.deepEqual(await axeViolations(d), []);
    const csv = await d.request.get(`${BASE}/rapports/fichier?type=financier&format=csv&du=2026-01-01`);
    assert.equal(csv.status(), 200); assert.match(csv.headers()["content-type"], /text\/csv/);
    assert.match(await csv.text(), /Recettes par service/);
    const pdf = await d.request.get(`${BASE}/rapports/fichier?type=occupation&format=pdf`);
    assert.equal(pdf.status(), 200); assert.equal(pdf.headers()["content-type"], "application/pdf");
  });
  await t.test("le laboratoire : son tableau et ses seuls rapports", async () => {
    const l = await openAs(browser, errors, labm.username);
    await l.getByRole("region", { name: "Laboratoire" }).getByText("Analyses en attente").waitFor();
    assert.equal(await l.getByRole("region", { name: "Grande caisse et comptabilité" }).count(), 0);
    await l.goto(`${BASE}/rapports/fichiers`);
    await l.getByRole("heading", { name: /Rapport de laboratoire/ }).waitFor();
    assert.equal(await l.getByRole("heading", { name: /Rapport financier/ }).count(), 0);
    const denied = await l.request.get(`${BASE}/rapports/fichier?type=financier&format=pdf`);
    assert.equal(denied.status(), 403);
    assert.deepEqual(await axeViolations(l), []);
  });
  await t.test("téléphone : tableau du directeur sans débordement", async () => {
    const m = await openAs(browser, errors, dg.username, undefined, { width: 390, height: 844 });
    await m.goto(`${BASE}/direction`);
    await m.getByRole("region", { name: "Finances" }).waitFor();
    assert.ok((await overflowPx(m)) <= 0);
    assert.deepEqual(await axeViolations(m), []);
  });
  assert.deepEqual(errors, []);
});
