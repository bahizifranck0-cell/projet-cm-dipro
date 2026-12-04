// Étapes 9-10 dans le navigateur : tableau de bord unique (directeur = administrateur), version par rôle, rapports PDF.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { chromium, type Browser } from "playwright";
import { ADMIN, BASE, axeViolations, overflowPx, startServer, stopServer } from "./lib/server";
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
  await t.test("le directeur et l'administrateur : le même tableau de bord unique, filtres interactifs", async () => {
    const d = await openAs(browser, errors, dg.username);
    for (const s of ["Indicateurs du jour", "Répartition par service", "Stock Alerte", "Analyse financière"]) await d.getByRole("region", { name: s }).waitFor();
    for (const s of ["Patients du jour", "Lits occupés", "Urgences", "Recettes du jour"]) await d.getByText(s, { exact: true }).waitFor();
    assert.equal(await d.getByRole("link", { name: "Tableau de bord du directeur" }).count(), 0, "un seul tableau de bord");
    await d.getByRole("navigation", { name: "Période de la répartition" }).getByRole("link", { name: "Mois" }).click();
    await d.waitForURL(/rep=mois/);
    await d.getByRole("navigation", { name: "Période de l'analyse financière" }).getByRole("link", { name: "1A" }).click();
    await d.waitForURL(/fin=1a/);
    await d.getByRole("button", { name: "Passer en affichage sombre" }).click();
    assert.equal(await d.locator("#hdash").getAttribute("data-theme"), "dark");
    await d.getByRole("button", { name: "Passer en affichage clair" }).click();
    await d.goto(`${BASE}/direction`);
    await d.waitForURL(`${BASE}/`);
    assert.deepEqual(await axeViolations(d), []);
    const a = await openAs(browser, errors, ADMIN.u, ADMIN.p);
    for (const s of ["Indicateurs du jour", "Répartition par service", "Stock Alerte", "Analyse financière"]) await a.getByRole("region", { name: s }).waitFor();
    assert.equal(await a.getByRole("region", { name: "Administration du système" }).count(), 0, "l'administrateur a exactement le tableau du directeur");
    const fin = await d.request.get(`${BASE}/rapports/pdf?cat=finances&du=2026-01-01`);
    assert.equal(fin.status(), 200); assert.equal(fin.headers()["content-type"], "application/pdf");
    const pdf = await d.request.get(`${BASE}/rapports/pdf?cat=general&cat=finances&cat=hospitalisation&cat=personnel`);
    assert.equal(pdf.status(), 200); assert.equal(pdf.headers()["content-type"], "application/pdf");
  });
  await t.test("le laboratoire : son tableau et ses seuls rapports", async () => {
    const l = await openAs(browser, errors, labm.username);
    await l.getByRole("region", { name: "Laboratoire" }).getByText("Analyses en attente").waitFor();
    assert.equal(await l.getByRole("region", { name: "Analyse financière" }).count(), 0);
    assert.equal(await l.getByRole("region", { name: "Stock Alerte" }).count(), 0);
    await l.goto(`${BASE}/rapports`);
    const tabs = l.getByRole("navigation", { name: "Catégories de rapports" });
    await tabs.getByRole("link", { name: "Laboratoire et banque de sang" }).waitFor();
    assert.equal(await tabs.getByRole("link", { name: "Finances" }).count(), 0);
    await l.getByRole("heading", { name: "Rapport du laboratoire" }).waitFor();
    const denied = await l.request.get(`${BASE}/rapports/pdf?cat=finances`);
    assert.equal(denied.status(), 403);
    assert.deepEqual(await axeViolations(l), []);
  });
  await t.test("téléphone : tableau du directeur sans débordement", async () => {
    const m = await openAs(browser, errors, dg.username, undefined, { width: 390, height: 844 });
    await m.goto(`${BASE}/`);
    await m.getByRole("region", { name: "Analyse financière" }).waitFor();
    assert.ok((await overflowPx(m)) <= 0);
    assert.deepEqual(await axeViolations(m), []);
  });
  assert.deepEqual(errors, []);
});
