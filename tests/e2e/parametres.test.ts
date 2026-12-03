// Bouton « Paramètres » unique : compte personnel et modules d'administration expliqués ; fiche du personnel cliquable ;
// formulaires de maternité expliqués ; rapports en PDF seulement.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { chromium, type Browser } from "playwright";
import { ADMIN, BASE, axeViolations, overflowPx, startServer, stopServer } from "./lib/server";
import { account, openAs, type Acc } from "./lib/accounts";
import { db } from "../../src/server/db";

const tag = `pa${Date.now().toString(36)}`;
let server: ChildProcess, browser: Browser;
const errors: string[] = [];
let nurse: Acc, rh: Acc;

before(async () => {
  [nurse, rh] = [await account(tag, "INFIRMIER", "Paul", "Soins"), await account(tag, "ADMINISTRATION", "Rose", "Rh")];
  server = await startServer(); browser = await chromium.launch();
});
after(async () => { await browser?.close(); stopServer(server); await db.$disconnect(); });

test("Paramètres, personnel, maternité, rapports", async (t) => {
  await t.test("administrateur : un seul bouton Paramètres, plus de section Administration dans le menu", async () => {
    const a = await openAs(browser, errors, ADMIN.u, ADMIN.p);
    const side = a.locator("#cmdpro-sidebar");
    for (const n of ["Utilisateurs", "Rôles et permissions", "Journal d'audit", "Guide visuel", "Mot de passe"]) assert.equal(await side.getByRole("link", { name: n, exact: true }).count(), 0, `${n} n'est plus dans le menu`);
    assert.equal(await a.getByText("Administration", { exact: true }).count(), 0);
    await side.getByRole("link", { name: "Paramètres", exact: true }).click();
    await a.waitForURL(/\/parametres$/);
    for (const g of ["Mon compte", "Organisation de l'hôpital", "Accès et sécurité", "Outils"]) await a.getByRole("heading", { name: g }).waitFor();
    await a.getByText(/Ce que chaque rôle .* a le droit de voir et de faire/).waitFor();
    assert.deepEqual(await axeViolations(a), []);
    await a.getByRole("link", { name: /Rôles et permissions/ }).click();
    await a.waitForURL(/\/parametres\/roles$/);
    await a.getByRole("link", { name: "Paramètres", exact: true }).first().waitFor();
    await a.getByRole("main").getByRole("link", { name: "Paramètres" }).click(); // lien retour
    await a.waitForURL(/\/parametres$/);
    await a.getByRole("link", { name: /Formulaires de maternité/ }).click();
    await a.getByRole("heading", { name: "À quoi sert cette page ?" }).waitFor();
  });
  await t.test("infirmier : Paramètres ne montre que son compte", async () => {
    const n = await openAs(browser, errors, nurse.username);
    await n.goto(`${BASE}/parametres`);
    await n.getByRole("link", { name: /Mon dossier/ }).waitFor();
    assert.equal(await n.getByRole("heading", { name: "Accès et sécurité" }).count(), 0);
    await n.getByRole("link", { name: /Mot de passe/ }).click();
    await n.waitForURL(/mot-de-passe/);
  });
  await t.test("personnel : toute la fiche est cliquable", async () => {
    const r = await openAs(browser, errors, rh.username, undefined, { width: 390, height: 844 });
    await r.goto(`${BASE}/personnel?q=${encodeURIComponent(`Soins${tag}`)}`);
    const card = r.locator("section").filter({ hasText: `SOINS${tag}`.toUpperCase() }).first();
    const box = (await card.boundingBox())!;
    await r.mouse.click(box.x + box.width - 12, box.y + box.height - 10); // coin de la fiche, loin du nom
    await r.waitForURL(new RegExp(`/personnel/${nurse.empId}`));
    assert.ok((await overflowPx(r)) <= 0);
  });
  await t.test("rapports : PDF seulement", async () => {
    const a = await openAs(browser, errors, ADMIN.u, ADMIN.p);
    await a.goto(`${BASE}/rapports/fichiers`); // l'ancienne page mène à la zone unique d'export
    await a.waitForURL(/vue=exporter/);
    await a.getByRole("heading", { name: "Générer et exporter les rapports" }).waitFor();
    assert.equal(await a.getByRole("button", { name: /CSV/ }).count(), 0);
    await a.getByRole("button", { name: "Générer le PDF" }).waitFor();
    assert.equal(await a.getByRole("link", { name: "Rapports PDF" }).count(), 0, "un seul module Rapports dans le menu");
  });
  assert.deepEqual(errors, []);
});
