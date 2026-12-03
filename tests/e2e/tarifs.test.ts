// Tarifs dans le navigateur : rangés dans Paramètres, formulaire Libellé / Catégorie / Spécialité / Prix (montant + devise),
// ajout, modification, retrait, suppression ; ancien lien redirigé ; accessibilité et téléphone.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { chromium, type Browser } from "playwright";
import { ADMIN, BASE, axeViolations, overflowPx, startServer, stopServer } from "./lib/server";
import { account, openAs, type Acc } from "./lib/accounts";
import { db } from "../../src/server/db";

const tag = `ta${Date.now().toString(36)}`;
let server: ChildProcess, browser: Browser;
const errors: string[] = [];
let caisse: Acc;
const label = `Radiographie ${tag}`;

before(async () => {
  caisse = await account(tag, "CAISSIER", "Clara", "Caisse");
  server = await startServer(); browser = await chromium.launch();
});
after(async () => { await browser?.close(); stopServer(server); await db.$disconnect(); });

test("Tarifs", async (t) => {
  const a = await openAs(browser, errors, ADMIN.u, ADMIN.p);
  await t.test("plus dans les modules principaux ; dans Paramètres ; ancien lien redirigé", async () => {
    const side = a.locator("#cmdpro-sidebar");
    assert.equal(await side.getByRole("navigation").getByRole("link", { name: "Tarifs", exact: true }).count(), 0);
    await a.goto(`${BASE}/parametres`);
    await a.getByRole("main").getByRole("link", { name: /Tarifs/ }).click();
    await a.waitForURL(/\/parametres\/tarifs/);
    await a.goto(`${BASE}/tarifs`);
    await a.waitForURL(/\/parametres\/tarifs/);
    await a.getByRole("heading", { name: "Tarifs", exact: true }).waitFor();
  });
  await t.test("ajout : seulement Libellé, Catégorie, Spécialité et Prix (montant + devise)", async () => {
    await a.getByRole("button", { name: "Nouveau tarif" }).click();
    const d = a.getByRole("dialog", { name: "Nouveau tarif" });
    assert.equal(await d.getByLabel(/Code/).count(), 0, "plus de champ Code");
    assert.equal(await d.getByLabel(/Unité/).count(), 0, "plus de champ Unité");
    await d.getByLabel("Libellé *").fill(label);
    await d.getByLabel("Catégorie *").selectOption("EXAM");
    await d.getByLabel("Prix *").fill("35000");
    await d.getByLabel("Devise").selectOption("CDF");
    assert.deepEqual(await axeViolations(a), []);
    await d.getByRole("button", { name: "Ajouter le tarif" }).click();
    await a.getByRole("status").filter({ hasText: "Tarif ajouté." }).waitFor();
    const row = a.getByRole("row").filter({ hasText: label });
    await row.getByRole("cell", { name: /35\s000 FC/ }).waitFor();
    await row.getByRole("cell", { name: "Examen", exact: true }).waitFor();
    await row.getByRole("cell", { name: "Toutes", exact: true }).waitFor();
  });
  await t.test("modification du prix et de la devise", async () => {
    const row = a.getByRole("row").filter({ hasText: label });
    await row.getByRole("button", { name: `Modifier ${label}` }).click();
    const d = a.getByRole("dialog", { name: `Modifier « ${label} »` });
    await d.getByLabel("Prix *").fill("12.5");
    await d.getByLabel("Devise").selectOption("USD");
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await a.getByRole("status").filter({ hasText: "Tarif modifié." }).waitFor();
    await a.getByRole("row").filter({ hasText: label }).getByRole("cell", { name: /12,50 \$/ }).waitFor();
  });
  await t.test("suppression confirmée d'un tarif jamais utilisé", async () => {
    await a.getByRole("row").filter({ hasText: label }).getByRole("button", { name: `Supprimer ${label}` }).click();
    await a.getByRole("dialog", { name: "Supprimer ce tarif ?" }).getByRole("button", { name: "Supprimer" }).click();
    await a.getByRole("status").filter({ hasText: "Tarif supprimé." }).waitFor();
    assert.equal(await db.tariffItem.count({ where: { name: label } }), 0);
  });
  await t.test("la caisse consulte les prix sans pouvoir les changer", async () => {
    await db.tariffItem.create({ data: { code: `V-${tag}`, name: `Visite ${tag}`, category: "OTHER", price: "4", currency: "USD" } });
    const c = await openAs(browser, errors, caisse.username);
    await c.goto(`${BASE}/parametres/tarifs`);
    await c.getByRole("row").filter({ hasText: `Visite ${tag}` }).waitFor();
    assert.equal(await c.getByRole("button", { name: /Nouveau tarif|Modifier|Supprimer|Retirer/ }).count(), 0);
  });
  await t.test("téléphone : sans débordement", async () => {
    const m = await openAs(browser, errors, ADMIN.u, ADMIN.p, { width: 390, height: 844 });
    await m.goto(`${BASE}/parametres/tarifs`);
    await m.getByRole("heading", { name: "Tarifs", exact: true }).waitFor();
    await m.getByRole("paragraph").filter({ hasText: new RegExp(`^Visite ${tag}$`) }).waitFor();
    assert.ok((await overflowPx(m)) <= 0);
    assert.deepEqual(await axeViolations(m), []);
  });
  await t.test("aucune erreur dans la console", () => assert.deepEqual(errors, []));
});
