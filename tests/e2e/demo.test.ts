// Mode démonstration : instance séparée (CMDPRO_DEMO=1, base « demo »).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { chromium, type Browser } from "playwright";

const PORT = 3200, BASE = `http://localhost:${PORT}`;
let server: ChildProcess, browser: Browser;
before(async () => {
  if (!process.env.DEMO_DATABASE_URL) throw new Error("DEMO_DATABASE_URL requis");
  server = spawn("node_modules/.bin/next", ["start", "-p", String(PORT)], { stdio: "ignore", detached: true, env: { ...process.env, DATABASE_URL: process.env.DEMO_DATABASE_URL, CMDPRO_DEMO: "1" } });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/connexion`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 500)); }
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); if (server?.pid) try { process.kill(-server.pid, "SIGTERM"); } catch {} });

test("connexion de démonstration en un clic, données marquées fictives", async () => {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await p.goto(`${BASE}/connexion`);
  await p.getByRole("heading", { name: "Démonstration — données fictives" }).waitFor();
  await p.getByText(/Autres profils/).click(); // liste dépliable
  for (const r of ["Pédiatre", "Gynécologue", "Caissière principale (grande caisse)", "Laborantine (banque de sang)"]) await p.getByText(r).waitFor();
  await p.getByRole("button", { name: /Directeur général/ }).first().click();
  await p.waitForURL(`${BASE}/`);
  await p.getByText("Démonstration : toutes les données sont fictives.").waitFor();
  // §13 : 3 mois d'historique, 10 lits en 4 chambres, entreprises sous convention
  await p.goto(`${BASE}/?fin=1a`);
  await p.getByRole("region", { name: "Analyse financière" }).getByText("Recettes", { exact: true }).first().waitFor();
  await p.goto(`${BASE}/hospitalisation/chambres`);
  for (const c of ["CH1 — Chambre 1", "CH4 — Chambre 4"]) await p.getByText(c).first().waitFor();
  await p.goto(`${BASE}/entreprises`);
  await p.getByText("Brasserie du Lac (fictive)").waitFor();
  assert.ok(true);
});

test("l'administrateur remet la démonstration à zéro", async () => {
  const p = await browser.newPage();
  await p.goto(`${BASE}/connexion`);
  await p.getByRole("button", { name: /Administrateur/ }).first().click();
  await p.waitForURL(`${BASE}/`);
  await p.goto(`${BASE}/parametres/demo`);
  await p.getByText(/État d'origine enregistré le/).waitFor();
  await p.getByRole("button", { name: "Remettre la démonstration à zéro" }).click();
  await p.getByRole("dialog").getByRole("button", { name: "Remettre à zéro" }).click();
  await p.waitForURL(/\/connexion/);
  await p.getByRole("heading", { name: "Démonstration — données fictives" }).waitFor();
});

