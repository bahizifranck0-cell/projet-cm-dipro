// Étape 8 dans le navigateur : entreprise sous convention, bon à la réception, relevé mensuel et paiement à la grande caisse.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { chromium, type Browser } from "playwright";
import { ADMIN, BASE, axeViolations, overflowPx, startServer, stopServer } from "./lib/server";
import { account, openAs, type Acc } from "./lib/accounts";
import { db } from "../../src/server/db";

const tag = `e8${Date.now().toString(36)}`;
const LAST = `PALUKU${tag}`.toUpperCase();
const CO = `Société minière ${tag}`;
let server: ChildProcess, browser: Browser;
const errors: string[] = [];
let recep: Acc, main: Acc;
let patientId = "";

before(async () => {
  [recep, main] = [await account(tag, "RECEPTIONNISTE", "Neema", "Accueil"), await account(tag, "CAISSIER", "Imani", "Caisse")];
  patientId = (await db.patient.create({ data: { patientNumber: `P8-${tag}`, lastName: LAST, firstName: "Jean", searchName: `${LAST.toLowerCase()} jean` } })).id;
  await db.visit.create({ data: { patientId, status: "WAITING", reason: "Contrôle" } });
  server = await startServer(); browser = await chromium.launch();
});
after(async () => { await browser?.close(); stopServer(server); await db.$disconnect(); });

test("Étape 8 — convention d'entreprise", async (t) => {
  await t.test("l'administrateur enregistre l'entreprise", async () => {
    const a = await openAs(browser, errors, ADMIN.u, ADMIN.p);
    await a.goto(`${BASE}/entreprises`);
    await a.getByLabel("Code *").fill(`M${tag}`.toUpperCase().slice(0, 12));
    await a.getByLabel("Nom de l'entreprise *").fill(CO);
    await a.getByLabel("Contact").fill("Mme Furaha");
    await a.getByRole("button", { name: "Ajouter l'entreprise" }).click();
    await a.getByRole("status").filter({ hasText: `Entreprise ${CO} ajoutée.` }).waitFor();
    await a.getByRole("link", { name: new RegExp(CO) }).waitFor();
    assert.deepEqual(await axeViolations(a), []);
  });
  await t.test("la réception enregistre le bon : le patient ne paie rien", async () => {
    const r = await openAs(browser, errors, recep.username);
    await r.goto(`${BASE}/reception`);
    await r.getByRole("button", { name: `Bon de prise en charge pour ${LAST} Jean` }).click();
    await r.getByRole("dialog").getByLabel("Entreprise *").selectOption({ label: CO });
    await r.getByRole("dialog").getByLabel("N° du bon *").fill(`BON-${tag}`);
    await r.getByRole("dialog").getByRole("button", { name: "Enregistrer le bon" }).click();
    await r.getByRole("status").filter({ hasText: /le patient ne paie rien pour ce passage/ }).waitFor();
    await r.getByText(new RegExp(`Pris en charge : ${CO}`)).waitFor();
    assert.equal(await r.getByRole("button", { name: "Encaisser la consultation" }).filter({ has: r.locator(`xpath=ancestor::li[contains(., "${LAST}")]`) }).count(), 0);
  });
  await t.test("la grande caisse émet le relevé du mois et encaisse le paiement de l'entreprise", async () => {
    const v = await db.visit.findFirstOrThrow({ where: { patientId } });
    await db.charge.create({ data: { patientId, visitId: v.id, source: "SERVICE", description: "Pansement", quantity: 1, unitPrice: "7", currency: "USD", total: "7", createdById: main.userId } });
    const c = await openAs(browser, errors, main.username);
    await c.goto(`${BASE}/caisse`);
    await c.getByRole("button", { name: "Ouvrir la caisse" }).click();
    await c.getByRole("dialog").getByRole("button", { name: "Ouvrir" }).click();
    await c.getByRole("status").filter({ hasText: "Grande caisse : session USD ouverte." }).waitFor();
    await c.goto(`${BASE}/entreprises`);
    await c.getByRole("link", { name: new RegExp(CO) }).click();
    await c.getByText(new RegExp(`${LAST} Jean · bon BON-${tag}`.toUpperCase().replace(`${LAST} JEAN`, `${LAST} Jean`), "i")).waitFor();
    await c.getByRole("button", { name: /Émettre le relevé de/ }).click();
    await c.waitForURL(/caisse\/factures\/[0-9a-f-]{36}/);
    await c.getByText(new RegExp(`Relevé ${CO}`)).waitFor();
    await c.getByLabel("Mode de paiement").selectOption("MOBILE");
    await c.getByLabel("Référence mobile money").fill("AIRTEL-55120");
    await c.getByRole("button", { name: "Enregistrer le paiement" }).click();
    await c.getByRole("status").filter({ hasText: /Paiement enregistré — reçu REC-/ }).waitFor();
    assert.deepEqual(await axeViolations(c), []);
    const inv = await db.invoice.findFirstOrThrow({ where: { company: { name: CO } } });
    assert.equal(inv.status, "PAID"); assert.equal(inv.total.toString(), "7");
  });
  await t.test("téléphone : page de l'entreprise sans débordement", async () => {
    const m = await openAs(browser, errors, main.username, undefined, { width: 390, height: 844 });
    const co = await db.company.findFirstOrThrow({ where: { name: CO } });
    await m.goto(`${BASE}/entreprises/${co.id}`);
    await m.getByRole("heading", { name: CO }).waitFor();
    assert.ok((await overflowPx(m)) <= 0);
    assert.deepEqual(await axeViolations(m), []);
  });
  assert.deepEqual(errors, []);
});
