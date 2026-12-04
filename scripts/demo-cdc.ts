// Données de démonstration du cahier des charges (§13), toutes fictives.
// - 10 lits en 4 chambres (prix par nuit différent), un compte par rôle (directeur, administrateur, réceptionniste,
//   3 médecins, laborantin, pharmacien, caissière principale…), 26 patients avec 3 mois d'historique, 30 médicaments
//   avec lots (stock bas, péremptions proches), 15 analyses avec valeurs de référence, 2 entreprises sous convention,
//   caisses sur 3 mois (versements, dépenses approuvées et en attente, salaires), un taux de change saisi par le directeur.
// - Tout passe par les services de l'application (mêmes règles, mêmes liens entre modules) ; l'horloge de démonstration
//   date chaque écriture au jour simulé.
// - Une seule fois par base (marqueur « demo.cdc13.v1 »). La base est d'abord vidée de ses données métier (les comptes
//   Super Administrateur réels sont gardés), puis un instantané est pris pour la remise à zéro par l'administrateur.
import { Prisma, type Currency } from "@prisma/client";
import { db } from "../src/server/db";
import { setDemoClock } from "../src/server/clock";
import { hashPassword } from "../src/server/auth/password";
import { DEMO_PASSWORD } from "../src/lib/demo";
import { login } from "../src/server/services/auth";
import { actorFromToken } from "../src/server/services/sessions";
import type { Actor } from "../src/server/auth/actor";
import { seed } from "./seed";
import { takeDemoSnapshot, wipeBusinessData } from "../src/server/services/demo-data";
import * as spec from "../src/server/services/specialties";
import * as patients from "../src/server/services/patients";
import * as reception from "../src/server/services/reception";
import * as cons from "../src/server/services/consultations";
import * as lab from "../src/server/services/laboratory";
import * as ph from "../src/server/services/pharmacy";
import * as billing from "../src/server/services/billing";
import * as hosp from "../src/server/services/hospitalization";
import * as cash from "../src/server/services/cash";
import * as fin from "../src/server/services/finance";
import * as hr from "../src/server/services/hr";
import * as co from "../src/server/services/companies";
import * as bb from "../src/server/services/blood-bank";
import * as appts from "../src/server/services/appointments";
import * as hub from "../src/server/services/report-hub";
import * as docs from "../src/server/services/documents";
import { createPdf, paragraph } from "../src/server/pdf";

const RealDate = globalThis.Date;
const NOW = new Date().getTime(); // heure réelle au lancement : toutes les dates simulées s'y rapportent
const MARK = "demo.cdc13.v5", LOCK = "demo.cdc13.verrou";
const DAYS = 90;

// Générateur pseudo-aléatoire déterministe : la même démo à chaque construction.
let seedN = 20261128;
const rnd = () => ((seedN = (seedN * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
const TZ = 2 * 3600e3;
const dayAt = (daysAgo: number, h: number, m = 0) => { const d = new Date(NOW - daysAgo * 86400e3 + TZ); d.setUTCHours(h, m, 0, 0); return new Date(d.getTime() - TZ); };
const iso = (d: Date) => new Date(d.getTime() + TZ).toISOString().slice(0, 10);
const periodOf = (d: Date) => new Date(d.getTime() + TZ).toISOString().slice(0, 7);

const ACCOUNTS: [string, string, string, string, string, string][] = [
  ["demo.dg", "DIRECTEUR_GENERAL", "Jean", "Mumbere", "Directeur général", "Administration"],
  ["demo.admin", "SUPER_ADMIN", "Aline", "Kavugho", "Administratrice système", "Administration"],
  ["demo.accueil", "RECEPTIONNISTE", "Amani", "Bahati", "Réceptionniste", "Administration"],
  ["demo.medecin", "MEDECIN", "Moïse", "Paluku", "Médecin généraliste", "Médecine générale"],
  ["demo.pediatre", "MEDECIN", "Esther", "Kahindo", "Pédiatre", "Pédiatrie"],
  ["demo.gyneco", "MEDECIN", "Rachel", "Masika", "Gynécologue", "Gynécologie"],
  ["demo.labo", "RESP_LABORATOIRE", "Neema", "Sifa", "Laborantine", "Laboratoire"],
  ["demo.pharmacie", "RESP_PHARMACIE", "Zawadi", "Kasereka", "Pharmacien", "Pharmacie"],
  ["demo.caisse", "CAISSIER", "Imani", "Furaha", "Caissière principale", "Administration"],
  ["demo.finance", "FINANCE", "Benoît", "Kambale", "Comptable", "Administration"],
  ["demo.hospit", "RESP_URGENCES_HOSPITALISATION", "Sifa", "Kavira", "Responsable hospitalisation", "Urgences et hospitalisation"],
  ["demo.infirmier", "INFIRMIER", "Paul", "Kambere", "Infirmier", "Urgences et hospitalisation"],
  ["demo.secretaire", "SECRETAIRE", "Grâce", "Mapendo", "Secrétaire", "Administration"],
  ["demo.rh", "ADMINISTRATION", "Rose", "Vahamwiti", "Chargée RH", "Administration"],
];
const SALARY: Record<string, string> = { "demo.medecin": "900", "demo.pediatre": "950", "demo.gyneco": "950", "demo.labo": "450", "demo.pharmacie": "500", "demo.caisse": "350", "demo.accueil": "300", "demo.infirmier": "320", "demo.hospit": "480" };

const PATIENTS: [string, string, "M" | "F", string, string][] = [
  ["Kasereka", "Moïse", "M", "1979-03-14", "0990100001"], ["Mapendo", "Grâce", "F", "2001-08-02", "0990100002"], ["Ndoole", "Jean-Pierre", "M", "1965-12-24", "0990100003"],
  ["Sifa", "Neema", "F", "2017-04-09", "0990100004"], ["Mumbere", "David", "M", "1992-06-30", "0990100005"], ["Kahindo", "Rose", "F", "1988-01-17", "0990100006"],
  ["Paluku", "Esther", "F", "1970-09-05", "0990100007"], ["Vahamwiti", "Samuel", "M", "1999-10-11", "0990100008"], ["Kavira", "Josiane", "F", "1995-02-21", "0990100009"],
  ["Muhindo", "Patrick", "M", "2019-07-15", "0990100010"], ["Masika", "Clarisse", "F", "1983-11-30", "0990100011"], ["Kambale", "Eric", "M", "1976-05-08", "0990100012"],
  ["Furaha", "Béatrice", "F", "2014-03-03", "0990100013"], ["Bahati", "Joël", "M", "1990-12-12", "0990100014"], ["Kavugho", "Solange", "F", "1998-06-19", "0990100015"],
  ["Mbusa", "Albert", "M", "1958-08-28", "0990100016"], ["Katungu", "Marie", "F", "2009-01-25", "0990100017"], ["Syauswa", "Daniel", "M", "1986-04-04", "0990100018"],
  ["Kahambu", "Aimée", "F", "1993-09-14", "0990100019"], ["Kakule", "Fiston", "M", "2021-02-10", "0990100020"], ["Mwangaza", "Ruth", "F", "1979-07-07", "0990100021"],
  ["Lwanzo", "Héritier", "M", "2003-10-01", "0990100022"], ["Nzanzu", "Faida", "F", "1991-05-22", "0990100023"], ["Kombi", "Prince", "M", "2016-12-05", "0990100024"],
  ["Mumbere", "Dorcas", "F", "1987-02-14", "0990100025"], ["Kitsa", "Emmanuel", "M", "1969-11-11", "0990100026"],
];
// Employés d'entreprises sous convention : patients n° 2, 5, 12, 14, 18, 23
const EMPLOYEES: Record<number, number> = { 2: 0, 5: 0, 12: 1, 14: 0, 18: 1, 23: 1 };

const MEDS: [string, string, number, number, number][] = [ // nom, prix vente, prix achat ×100, stock initial, seuil
  ["Paracétamol 500 mg (cp)", "0.10", 4, 600, 100], ["Ibuprofène 400 mg (cp)", "0.15", 6, 400, 80], ["Amoxicilline 500 mg (gél.)", "0.25", 10, 500, 100],
  ["Artéméther-luméfantrine 20/120 (plaquette)", "2.50", 120, 120, 30], ["Quinine 300 mg (cp)", "0.30", 12, 200, 50], ["Métronidazole 250 mg (cp)", "0.12", 5, 300, 60],
  ["Cotrimoxazole 480 mg (cp)", "0.08", 3, 400, 80], ["Ciprofloxacine 500 mg (cp)", "0.35", 15, 200, 40], ["Doxycycline 100 mg (gél.)", "0.20", 8, 200, 40],
  ["SRO — sachet", "0.40", 15, 150, 40], ["Zinc 20 mg (cp)", "0.10", 4, 200, 50], ["Fer + acide folique (cp)", "0.05", 2, 500, 100],
  ["Albendazole 400 mg (cp)", "0.30", 10, 150, 30], ["Mébendazole 100 mg (cp)", "0.10", 4, 200, 40], ["Oméprazole 20 mg (gél.)", "0.20", 8, 200, 40],
  ["Salbutamol inhalateur", "4.50", 250, 20, 5], ["Amlodipine 5 mg (cp)", "0.15", 6, 300, 60], ["Metformine 500 mg (cp)", "0.10", 4, 300, 60],
  ["Glibenclamide 5 mg (cp)", "0.08", 3, 200, 40], ["Captopril 25 mg (cp)", "0.10", 4, 200, 40], ["Diclofénac 50 mg (cp)", "0.10", 4, 300, 60],
  ["Ceftriaxone 1 g (flacon)", "1.80", 90, 60, 20], ["Gentamicine 80 mg (amp.)", "0.60", 25, 80, 20], ["Sérum glucosé 5 % 500 ml", "1.50", 70, 40, 15],
  ["Ringer lactate 500 ml", "1.60", 75, 40, 15], ["Ocytocine 10 UI (amp.)", "0.90", 40, 30, 10], ["Misoprostol 200 µg (cp)", "0.50", 20, 60, 20],
  ["Vitamine A 200 000 UI (caps.)", "0.20", 8, 100, 20], ["Chlorphénamine 4 mg (cp)", "0.05", 2, 200, 40], ["Prednisolone 5 mg (cp)", "0.10", 4, 150, 30],
];
// Stock bas : 4 produits sous le seuil ; péremption proche : 3 lots ; un lot périmé à retirer.
const LOW = new Set(["Salbutamol inhalateur", "Ocytocine 10 UI (amp.)", "Ceftriaxone 1 g (flacon)", "Ringer lactate 500 ml"]);
const SOON = new Set(["Quinine 300 mg (cp)", "SRO — sachet", "Vitamine A 200 000 UI (caps.)"]);

const LABS: [string, string, string, string, string, string][] = [ // code, nom, catégorie, prélèvement, unité, valeurs de référence
  ["GE", "Goutte épaisse (paludisme)", "Parasitologie", "Sang capillaire", "", "Négatif"], ["TDR", "Test de diagnostic rapide du paludisme", "Parasitologie", "Sang capillaire", "", "Négatif"],
  ["HB", "Hémoglobine", "Hématologie", "Sang veineux", "g/dl", "12 – 16"], ["NFS", "Hémogramme complet (NFS)", "Hématologie", "Sang veineux", "", "Voir valeurs par paramètre"],
  ["VS", "Vitesse de sédimentation", "Hématologie", "Sang veineux", "mm/h", "< 20"], ["GS", "Groupe sanguin et rhésus", "Hématologie", "Sang veineux", "", "—"],
  ["GLY", "Glycémie à jeun", "Biochimie", "Sang veineux", "g/l", "0,70 – 1,10"], ["CREA", "Créatinine", "Biochimie", "Sang veineux", "mg/l", "6 – 12"],
  ["UREE", "Urée", "Biochimie", "Sang veineux", "g/l", "0,15 – 0,45"], ["TGP", "Transaminases (ALAT)", "Biochimie", "Sang veineux", "UI/l", "< 40"],
  ["WIDAL", "Sérodiagnostic de Widal", "Sérologie", "Sang veineux", "", "< 1/80"], ["VIH", "Test VIH (dépistage)", "Sérologie", "Sang veineux", "", "Négatif"],
  ["ECBU", "Examen des urines (ECBU)", "Bactériologie", "Urines", "", "Stérile"], ["SELLES", "Examen parasitologique des selles", "Parasitologie", "Selles", "", "Absence de parasites"],
  ["BHCG", "Test de grossesse (β-HCG)", "Sérologie", "Urines", "", "Négatif"],
];

type Dx = readonly [string, readonly string[], readonly string[]];
const DIAG: Record<"gen" | "ped" | "gyn", readonly Dx[]> = {
  gen: [["Paludisme simple", ["GE"], ["Artéméther-luméfantrine 20/120 (plaquette)", "Paracétamol 500 mg (cp)"]], ["Fièvre typhoïde", ["WIDAL", "NFS"], ["Ciprofloxacine 500 mg (cp)", "Paracétamol 500 mg (cp)"]],
    ["Infection urinaire", ["ECBU"], ["Ciprofloxacine 500 mg (cp)"]], ["Hypertension artérielle", ["CREA"], ["Amlodipine 5 mg (cp)"]], ["Gastrite", [], ["Oméprazole 20 mg (gél.)"]],
    ["Diabète de type 2 — suivi", ["GLY"], ["Metformine 500 mg (cp)"]], ["Infection respiratoire aiguë", [], ["Amoxicilline 500 mg (gél.)", "Paracétamol 500 mg (cp)"]], ["Lombalgie", [], ["Diclofénac 50 mg (cp)"]]],
  ped: [["Paludisme simple de l'enfant", ["TDR"], ["Artéméther-luméfantrine 20/120 (plaquette)", "Paracétamol 500 mg (cp)"]], ["Diarrhée aiguë", ["SELLES"], ["SRO — sachet", "Zinc 20 mg (cp)"]],
    ["Parasitose intestinale", ["SELLES"], ["Albendazole 400 mg (cp)"]], ["Infection respiratoire aiguë", [], ["Amoxicilline 500 mg (gél.)"]], ["Anémie", ["HB"], ["Fer + acide folique (cp)"]]],
  gyn: [["Consultation prénatale", ["HB", "GS"], ["Fer + acide folique (cp)"]], ["Infection génitale", ["ECBU"], ["Métronidazole 250 mg (cp)"]], ["Suspicion de grossesse", ["BHCG"], []], ["Douleurs pelviennes", [], ["Ibuprofène 400 mg (cp)"]]],
};

async function takeLock() {
  try { await db.setting.create({ data: { key: LOCK, value: { at: new Date().getTime() } } }); return true; }
  catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
    const cur = await db.setting.findUnique({ where: { key: LOCK } });
    if (new Date().getTime() - Number((cur?.value as { at?: number } | null)?.at ?? 0) < 30 * 60e3) return false;
    return (await db.setting.updateMany({ where: { key: LOCK, updatedAt: cur!.updatedAt }, data: { value: { at: new Date().getTime() } } })).count === 1;
  }
}

export async function buildDemoCdc(log: (m: string) => void = console.log) {
  if (process.env.CMDPRO_DEMO !== "1") throw new Error("Refus : données de démonstration seulement sur l'instance de démonstration (CMDPRO_DEMO=1).");
  if (await db.setting.findUnique({ where: { key: MARK } })) { log("Démonstration du cahier des charges : déjà en place."); return; }
  if (!(await takeLock())) { log("Démonstration en cours de création par une autre construction : ignoré ici."); return; }
  const t0 = new Date().getTime();
  try {
    log("· Remise à blanc des données métier (comptes administrateur réels conservés)");
    await db.$transaction((tx) => wipeBusinessData(tx), { timeout: 300_000, maxWait: 30_000 });
    await seed(() => {});
    await db.setting.create({ data: { key: LOCK, value: { at: new Date().getTime() } } }).catch(() => undefined); // le verrou a été effacé avec les données
    await generate(log);
    setDemoClock(null);
    await db.setting.create({ data: { key: MARK, value: { at: new Date().toISOString() } } });
    await db.setting.deleteMany({ where: { key: LOCK } });
    await db.$executeRawUnsafe(`DELETE FROM "SyncOutbox"`); // instance en ligne de démonstration : rien à envoyer
    log("· Instantané pour la remise à zéro");
    await takeDemoSnapshot();
    log(`Démonstration prête (${Math.round((new Date().getTime() - t0) / 1000)} s).`);
  } finally { setDemoClock(null); await db.setting.deleteMany({ where: { key: LOCK } }).catch(() => undefined); }
}

async function generate(log: (m: string) => void) {
  const start = dayAt(DAYS + 1, 7);
  setDemoClock(start);
  // ── Organisation, comptes, catalogue ──
  const pw = await hashPassword(DEMO_PASSWORD);
  const depNames = ["Médecine générale", "Pédiatrie", "Gynécologie", "Urgences et hospitalisation", "Laboratoire", "Pharmacie", "Administration"];
  const deps: Record<string, string> = {};
  for (const n of depNames) deps[n] = (await db.department.create({ data: { code: n.normalize("NFD").replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 12), name: n } })).id;
  const emp: Record<string, string> = {};
  for (const [u, role, f, l, pos, dep] of ACCOUNTS) {
    const r = await db.role.findUniqueOrThrow({ where: { code: role } });
    const e = await db.employee.create({ data: { matricule: `DEMO-${u.split(".")[1].toUpperCase()}`, firstName: f, lastName: `${l} (fictif)`, position: pos, departmentId: deps[dep] } });
    emp[u] = e.id;
    await db.user.create({ data: { username: u, passwordHash: pw, roleId: r.id, employeeId: e.id, departmentId: e.departmentId, isSuperAdmin: role === "SUPER_ADMIN", mustChangePassword: false } });
  }
  setDemoClock(null); // les sessions de connexion sont créées à l'heure réelle
  const A: Record<string, Actor> = {};
  for (const [u] of ACCOUNTS) { const r = await login(u, DEMO_PASSWORD); if (!r.ok) throw new Error(`${u} : ${r.error}`); A[u] = (await actorFromToken(r.token))!; }
  setDemoClock(start);
  const { "demo.admin": admin, "demo.dg": dg, "demo.accueil": recep, "demo.labo": labm, "demo.pharmacie": pharm, "demo.caisse": caisse, "demo.hospit": hp, "demo.secretaire": secr, "demo.rh": rh } = A;

  await billing.setRate(dg, "2800");
  // Exemples de fiches de maternité (à adapter par les sages-femmes de l'hôpital)
  const F = (key: string, label: string, type: string, extra: Record<string, unknown> = {}) => ({ key, label, type, ...extra });
  for (const [context, fields] of [
    ["MATERNITY_PRENATAL", [F("age_gestationnel", "Âge de la grossesse", "number", { unit: "semaines", required: true }), F("hauteur_uterine", "Hauteur utérine", "number", { unit: "cm" }), F("bcf", "Bruits du cœur fœtal", "number", { unit: "/min" }), F("presentation", "Présentation", "select", { options: ["Céphalique", "Siège", "Transverse"] }), F("oedemes", "Œdèmes", "checkbox")]],
    ["MATERNITY_DELIVERY", [F("heure", "Heure de l'accouchement", "text", { required: true }), F("mode", "Mode d'accouchement", "select", { options: ["Voie basse", "Césarienne", "Ventouse"], required: true }), F("delivrance", "Délivrance complète", "checkbox"), F("pertes", "Pertes de sang estimées", "number", { unit: "ml" })]],
    ["MATERNITY_NEWBORN", [F("poids", "Poids de naissance", "number", { unit: "g", required: true }), F("apgar1", "Apgar à 1 minute", "number"), F("apgar5", "Apgar à 5 minutes", "number"), F("sexe", "Sexe", "select", { options: ["Fille", "Garçon"] }), F("allaitement", "Mise au sein dans l'heure", "checkbox")]],
    ["MATERNITY_POSTNATAL", [F("involution", "Involution utérine normale", "checkbox"), F("lochies", "Lochies", "select", { options: ["Normales", "Abondantes", "Malodorantes"] }), F("tension", "Tension artérielle", "text"), F("conseils", "Conseils donnés", "textarea")]],
  ] as const) await spec.saveForm(admin, null, context, fields, true);
  const specs = {
    gen: await spec.createSpecialty(admin, { name: "Médecine générale", departmentIds: [deps["Médecine générale"]] }),
    ped: await spec.createSpecialty(admin, { name: "Pédiatrie", departmentIds: [deps["Pédiatrie"]] }),
    gyn: await spec.createSpecialty(admin, { name: "Gynécologie", departmentIds: [deps["Gynécologie"]] }),
  };
  const doctor = { gen: "demo.medecin", ped: "demo.pediatre", gyn: "demo.gyneco" } as const;
  for (const k of ["gen", "ped", "gyn"] as const) await spec.assignDoctor(admin, specs[k].id, emp[doctor[k]]);
  // Tarifs fictifs en USD et en CDF
  const T = (code: string, name: string, category: string, price: string, currency: Currency, specialtyId?: string) => billing.saveTariff(admin, { code, name, category, price, currency, specialtyId });
  await T("CONS-GEN", "Consultation de médecine générale", "CONSULTATION", "10", "USD", specs.gen.id);
  await T("CONS-PED", "Consultation de pédiatrie", "CONSULTATION", "12", "USD", specs.ped.id);
  await T("CONS-GYN", "Consultation de gynécologie", "CONSULTATION", "15", "USD", specs.gyn.id);
  await T("HOSP-NUIT", "Nuit d'hospitalisation (tarif général)", "HOSPITALIZATION", "15", "USD");
  await T("SOIN-PANS", "Pansement simple", "MEDICAL_SERVICE", "8000", "CDF");
  await T("SOIN-INJ", "Injection", "MEDICAL_SERVICE", "5000", "CDF");
  await T("TRANSFUSION", "Transfusion (acte)", "MEDICAL_SERVICE", "20", "USD");
  const labPrice: Record<string, string> = { GE: "3", TDR: "2", HB: "3", NFS: "6", VS: "3", GS: "4", GLY: "4", CREA: "5", UREE: "5", TGP: "6", WIDAL: "6", VIH: "5", ECBU: "7", SELLES: "4", BHCG: "5" };
  const labs: Record<string, string> = {};
  for (const [code, name, category, sampleType, unit, ref] of LABS) {
    const t = await T(`LAB-${code}`, name, "LAB", labPrice[code], "USD");
    labs[code] = (await lab.saveLabTest(labm, { code, name, category, sampleType, unit: unit || undefined, referenceRange: ref, tariffItemId: t.id })).id;
  }
  // Chambres : 10 lits en 4 chambres, prix par nuit selon la chambre
  const rooms: { id: string; beds: string[] }[] = [];
  for (const [code, name, cat, n, price] of [["CH1", "Chambre 1", "privée", 1, "40"], ["CH2", "Chambre 2", "semi-privée", 2, "25"], ["CH3", "Chambre 3", "commune", 3, "15"], ["CH4", "Chambre 4", "commune", 4, "10"]] as const) {
    const r = await hosp.createRoom(hp, { code, name, category: cat, departmentId: deps["Urgences et hospitalisation"], pricePerNight: price, currency: "USD" });
    rooms.push({ id: r.id, beds: [] });
    for (let i = 1; i <= n; i++) rooms[rooms.length - 1].beds.push((await hosp.addBed(hp, r.id, String(i))).id);
  }
  // Pharmacie : 30 médicaments avec lots
  const prod: Record<string, string> = {};
  for (const [name, price, buy, qty, min] of MEDS) {
    const p = await ph.createProduct(pharm, { name, price, currency: "USD", minStockLevel: String(min), shopVisible: "true" });
    prod[name] = p.id;
    const q = LOW.has(name) ? Math.max(2, Math.round(min * 2.2)) : qty;
    await ph.stockEntry(pharm, p.id, String(q), "Commande initiale", { lotNumber: `L${String(MEDS.findIndex((m) => m[0] === name) + 1).padStart(2, "0")}-A`, expiryDate: iso(new Date(NOW + (300 + Math.floor(rnd() * 300)) * 86400e3)), purchasePrice: (buy / 100).toFixed(2), supplier: pick(["Dépôt pharmaceutique de Goma (fictif)", "Centrale d'achat Kivu (fictive)"]) });
    if (SOON.has(name)) await ph.stockEntry(pharm, p.id, "40", "Don", { lotNumber: `L${String(MEDS.findIndex((m) => m[0] === name) + 1).padStart(2, "0")}-B`, expiryDate: iso(new Date(NOW + (DAYS + 12 + Math.floor(rnd() * 12)) * 86400e3)), purchasePrice: (buy / 100).toFixed(2) });
  }
  // Entreprises sous convention
  const companies = [
    await co.saveCompany(admin, { code: "BRALIMA-F", name: "Brasserie du Lac (fictive)", contactName: "M. Kambale (RH)", phone: "0991000100", currency: "USD", notes: "Prise en charge à 100 % des employés et de leurs enfants" }),
    await co.saveCompany(admin, { code: "MINIKIVU-F", name: "Société minière du Kivu (fictive)", contactName: "Mme Furaha", phone: "0991000200", currency: "USD" }),
  ];
  // Dépenses, contrats du personnel
  const cat: Record<string, string> = {};
  for (const n of ["Loyer", "Salaires", "Fournitures", "Carburant groupe électrogène", "Maintenance"]) cat[n] = (await fin.createCategory(A["demo.finance"], n)).id;
  for (const [u, s] of Object.entries(SALARY)) await hr.addContract(rh, emp[u], { type: "CDI", startDate: iso(dayAt(DAYS + 200, 8)), baseSalary: s, currency: "USD" });
  // Banque de sang
  for (const [n, g, comp, exp] of [["PS-001", "O_POS", "RED_CELLS", 30], ["PS-002", "O_NEG", "RED_CELLS", 25], ["PS-003", "A_POS", "WHOLE_BLOOD", 20], ["PS-004", "B_POS", "RED_CELLS", 18], ["PS-005", "AB_POS", "PLASMA", 200], ["PS-006", "O_POS", "WHOLE_BLOOD", DAYS + 2]] as const)
    await bb.receiveUnit(labm, { number: n, bloodGroup: g, component: comp, volumeMl: comp === "PLASMA" ? "200" : "450", expiryDate: iso(new Date(NOW + exp * 86400e3)), source: "Centre de transfusion de Goma (fictif)" });
  log("· Catalogue, comptes, chambres, pharmacie, laboratoire, entreprises : prêts");

  // ── 3 mois d'activité ──
  const pids: string[] = [];
  const createPatient = async (i: number) => {
    const [l, f, sex, birth, phone] = PATIENTS[i];
    const p = (await patients.createPatient(secr, { lastName: `${l} (fictif)`, firstName: f, sex, birthDate: birth, phone, address: pick(["Himbi", "Katindo", "Murara", "Ndosho", "Majengo", "Birere"]) + ", Goma" }, { confirmedNotDuplicate: true })).patient!;
    pids[i] = p.id;
    if (rnd() < 0.5) await patients.setBloodGroup(labm, p.id, pick(["O_POS", "O_POS", "A_POS", "B_POS", "O_NEG", "AB_POS"] as const));
    if (i === 6) await patients.addAllergy(A["demo.medecin"], p.id, { substance: "Pénicilline", severity: "SEVERE" });
    if (i === 15) await patients.addAllergy(A["demo.medecin"], p.id, { substance: "Aspirine", severity: "MODERATE" });
    return p.id;
  };
  const age = (i: number) => (NOW - new Date(PATIENTS[i][3]).getTime()) / (365.25 * 86400e3);
  const weightOf = (i: number) => { const a = age(i); const w = a < 15 ? 4 + Math.floor(Math.max(0, a) * 2.5) : 50 + Math.floor(rnd() * 35); if (!Number.isFinite(w)) throw new Error(`poids ${i} ${a} ${PATIENTS[i]?.[3]}`); return String(w); };
  const specFor = (i: number): "gen" | "ped" | "gyn" => age(i) < 15 ? "ped" : PATIENTS[i][2] === "F" && age(i) < 45 && rnd() < 0.45 ? "gyn" : "gen";
  const stays: { admissionId: string; patient: number; until: number; covered: boolean }[] = [];
  let mainCarry: Record<Currency, Prisma.Decimal> = { USD: new Prisma.Decimal(150), CDF: new Prisma.Decimal(200000) };
  let next = 0; // prochain patient jamais venu

  const open = async (actor: Actor, register: "RECEPTION" | "PHARMACY" | "MAIN", currency: Currency, float: string) => cash.openSession(actor, { register, currency, openingFloat: float });
  const closeWithTransfer = async (actor: Actor, register: "RECEPTION" | "PHARMACY", currency: Currency) => {
    const s = await cash.currentSession(actor, currency, register); if (!s) return;
    const transfer = s.expected.sub(s.openingFloat);
    const counts = denom(currency, s.openingFloat);
    await cash.closeSession(actor, { register, currency, counts, transfer: transfer.gt(0) ? transfer.toFixed(2) : undefined, notes: "Clôture du soir" });
  };
  const denom = (currency: Currency, amount: Prisma.Decimal) => {
    const counts: Record<string, string> = {}; let rest = Math.round(Number(amount));
    for (const d of cash.DENOMINATIONS[currency]) { counts[String(d)] = String(Math.floor(rest / d)); rest %= d; }
    return counts;
  };

  // Budget de temps (construction en ligne limitée à 45 min) : au-delà, l'historique s'arrête là et la démo est finalisée.
  const budgetMs = Number(process.env.CMDPRO_DEMO_BUDGET_MIN ?? 20) * 60e3, t0 = new RealDate().getTime();
  for (let d = DAYS; d >= 1; d--) {
    if (new RealDate().getTime() - t0 > budgetMs) { log(`  ! budget de temps atteint : historique arrêté à J-${d}`); break; }
    const weekday = new Date(dayAt(d, 12).getTime() + TZ).getUTCDay();
    if (weekday === 0) continue; // dimanche : fermé
    setDemoClock(dayAt(d, 7, 30));
    for (const c of ["USD", "CDF"] as const) { await open(recep, "RECEPTION", c, c === "USD" ? "20" : "20000"); await open(caisse, "MAIN", c, mainCarry[c].toFixed(2)); }
    await open(pharm, "PHARMACY", "USD", "10");
    if (weekday === 1) { // réapprovisionnement du lundi (les produits « stock bas » de la démo restent bas)
      for (const p of await db.product.findMany({ where: { active: true } })) {
        if (LOW.has(p.name) || p.quantityOnHand >= p.minStockLevel * 2) continue;
        const buy = MEDS.find((m) => m[0] === p.name)?.[2] ?? 10;
        await ph.stockEntry(pharm, p.id, String(Math.max(100, p.minStockLevel * 4)), "Réapprovisionnement", { lotNumber: `R${d}-${p.sku.slice(-3)}`, expiryDate: iso(new Date(NOW + (400 + Math.floor(rnd() * 200)) * 86400e3)), purchasePrice: (buy / 100).toFixed(2), supplier: "Centrale d'achat Kivu (fictive)" });
      }
    }
    const n = 1 + (rnd() < 0.45 ? 1 : 0) + (rnd() < 0.1 ? 1 : 0);
    for (let k = 0; k < n; k++) {
      setDemoClock(dayAt(d, 8 + k * 2, Math.floor(rnd() * 50)));
      const i = next < PATIENTS.length && (rnd() < 0.45 || pids.filter(Boolean).length < 3) ? next++ : pick(pids.map((_, j) => j).filter((j) => pids[j]));
      const pid = pids[i] ?? await createPatient(i);
      if (await db.visit.findFirst({ where: { patientId: pid, status: { in: ["WAITING", "ORIENTED", "IN_CONSULTATION", "ADMITTED"] } } })) continue;
      const s = specFor(i), docU = doctor[s], doc = A[docU];
      const urgent = rnd() < 0.08;
      const v = await reception.registerArrival(recep, pid, { doctorId: emp[docU], reason: pick(["Fièvre", "Douleurs abdominales", "Toux", "Contrôle", "Maux de tête", "Fatigue"]), priority: urgent });
      const covered = i in EMPLOYEES && rnd() < 0.8;
      if (covered) await co.registerVoucher(recep, v.id, { companyId: companies[EMPLOYEES[i]].id, voucherNumber: `B${String(d).padStart(3, "0")}-${k}-${i}`, holderName: age(i) < 15 ? "Parent employé" : undefined });
      else if (!urgent) await billing.prepayConsultation(recep, v.id, { specialtyId: specs[s].id, currency: rnd() < 0.2 ? "CDF" : "USD" });
      setDemoClock(dayAt(d, 9 + k * 2, Math.floor(rnd() * 50)));
      const c = await cons.startConsultation(doc, v.id, specs[s].id);
      await cons.recordVitals(doc, { consultationId: c.id }, { temperature: (36.5 + rnd() * 3).toFixed(1), systolic: String(105 + Math.floor(rnd() * 45)), diastolic: String(65 + Math.floor(rnd() * 25)), pulse: String(70 + Math.floor(rnd() * 40)), weightKg: weightOf(i) });
      const [diag, tests, meds] = pick(DIAG[s]);
      const labReq = tests.length && rnd() < 0.8 ? await lab.requestLab(doc, c.id, tests.map((t) => labs[t]), `Suspicion : ${diag}`) : null;
      const allergic = (await db.patientAllergy.count({ where: { patientId: pid, removedAt: null } })) > 0;
      const rx = meds.length ? await cons.addPrescription(doc, c.id, meds.map((m) => ({ medication: m, dosage: "1 prise", frequency: pick(["2 fois par jour", "3 fois par jour"]), duration: pick(["3 jours", "5 jours", "7 jours"]), quantity: String(m.includes("plaquette") || m.includes("inhalateur") ? 1 : pick([6, 10, 15, 20])) })), undefined, { allergyOverride: allergic }) : null;
      await cons.saveConsultation(doc, c.id, { observations: "Examen clinique réalisé (démonstration).", diagnosis: diag, treatment: meds.length ? "Traitement prescrit, revoir si persistance des symptômes." : "Conseils, surveillance.", patientVisible: true });
      const admitIt = !stays.some((x) => x.patient === i) && (urgent || rnd() < 0.07) && stays.length < 8;
      await cons.signConsultation(doc, c.id, { closeVisit: !admitIt && !labReq });
      if (labReq) {
        setDemoClock(dayAt(d, 10 + k * 2, 10));
        const r = await db.labRequest.findUniqueOrThrow({ where: { id: labReq.id }, include: { items: { include: { labTest: true } } } });
        await lab.recordSample(labm, r.id, r.items[0].labTest.sampleType ?? "Sang");
        const critical = rnd() < 0.04;
        await lab.enterResults(labm, r.id, { items: r.items.map((it) => { const abn = rnd() < 0.35; return { id: it.id, resultValue: abn ? (it.labTest.code === "HB" ? (critical ? "4,8" : "9,5") : "Positif") : (it.labTest.code === "HB" ? "13,1" : "Négatif"), flag: abn ? (critical && it.labTest.code === "HB" ? "critique bas" : "anormal") : "normal" }; }), submit: true });
        await lab.validateResults(labm, r.id);
        // les analyses se règlent à la réception
        const inv = await billing.createPatientInvoice(caisse, pid, "USD").catch(() => null);
        if (inv && rnd() < 0.92) await billing.recordPayment(recep, inv.id, { amount: inv.total.toString(), currency: "USD" });
        if (!admitIt) { const vv = await db.visit.findUniqueOrThrow({ where: { id: v.id } }); if (vv.status === "IN_CONSULTATION") await db.visit.update({ where: { id: v.id }, data: { status: "CLOSED", closedAt: new Date() } }); }
      }
      if (rx) {
        setDemoClock(dayAt(d, 11 + k * 2, 5));
        const items = await db.prescriptionItem.findMany({ where: { prescriptionId: rx.id } });
        const lines = items.filter((it) => prod[it.medication]).map((it) => ({ itemId: it.id, productId: prod[it.medication], quantity: String(it.quantity ?? 1) }));
        if (lines.length && rnd() < 0.93) await ph.dispensePrescription(pharm, rx.id, { lines, allergyOverride: true, pay: true }).catch(() => undefined);
      }
      if (admitIt) {
        setDemoClock(dayAt(d, 13, 0));
        const free = await db.bed.findFirst({ where: { status: "AVAILABLE", roomId: { in: rooms.map((r) => r.id) } }, orderBy: [{ room: { code: urgent ? "asc" : "desc" } }] });
        const a = await hosp.admit(hp, { patientId: pid, type: urgent ? "EMERGENCY" : "HOSPITALIZATION", visitId: v.id, reason: diag, bedId: free?.id });
        await hosp.addNote(A["demo.infirmier"], a.id, "Soins", "Perfusion posée, patient surveillé (démonstration).");
        stays.push({ admissionId: a.id, patient: i, until: Math.max(0, d - (1 + Math.floor(rnd() * 4))), covered });
      }
    }
    // Sorties prévues ce jour
    for (const st of stays.filter((x) => x.until === d)) {
      setDemoClock(dayAt(d, 15, 0));
      await hosp.updateStayCharge(hp, st.admissionId);
      if (!st.covered) {
        const inv = await billing.createPatientInvoice(caisse, pids[st.patient], "USD").catch(() => null);
        if (inv) await billing.recordPayment(recep, inv.id, { amount: inv.total.sub(inv.amountPaid).toString(), currency: "USD" });
      }
      await hosp.discharge(hp, st.admissionId, "Amélioration clinique — sortie autorisée").catch(() => undefined);
    }
    // Vente au comptoir de temps en temps
    // Boutique : vente payée comptant (une seule transaction, inscrite d'office dans la petite caisse pharmacie)
    if (rnd() < 0.5) { setDemoClock(dayAt(d, 14, 20)); await ph.checkout(pharm, { lines: [{ productId: prod["Paracétamol 500 mg (cp)"], quantity: 10 }, { productId: prod[pick(["SRO — sachet", "Ibuprofène 400 mg (cp)", "Zinc 20 mg (cp)"])], quantity: 4 }], client: "NEW", customerName: "Client de passage (fictif)", mode: "CASH", requestKey: `demo-vte-${d}` }).catch(() => null); }
    // Le soir : versements des petites caisses, réception par la grande caisse, dépenses du mois
    setDemoClock(dayAt(d, 17, 30));
    for (const c of ["USD", "CDF"] as const) await closeWithTransfer(recep, "RECEPTION", c);
    await closeWithTransfer(pharm, "PHARMACY", "USD");
    for (const t of await cash.listTransfers(caisse, { status: "PENDING" })) await cash.confirmTransfer(caisse, t.id, { received: t.amount.toString() });
    const dom = new Date(dayAt(d, 12).getTime() + TZ).getUTCDate();
    if (dom <= 2 && !(await db.expense.findFirst({ where: { description: `Loyer ${periodOf(dayAt(d, 12))}` } }))) {
      const per = periodOf(dayAt(d, 12));
      const prevPer = periodOf(dayAt(d + 15, 12));
      const loyer = await fin.createExpense(caisse, { categoryId: cat["Loyer"], description: `Loyer ${per}`, beneficiary: "Propriétaire du bâtiment (fictif)", receiptRef: `LOY-${per}`, amount: "400", currency: "USD" });
      const four = await fin.createExpense(caisse, { categoryId: cat["Fournitures"], departmentId: deps["Laboratoire"], description: `Réactifs et consommables ${per}`, beneficiary: "Centrale d'achat Kivu (fictive)", receiptRef: `FC-${per}`, amount: "180", currency: "USD" });
      await fin.decideExpense(dg, loyer.id, true, "Accordé"); await fin.decideExpense(dg, four.id, true);
      for (const e of [loyer, four]) await fin.payExpense(caisse, e.id).catch(() => undefined);
      // Salaires du mois écoulé : bulletins puis dépense de la grande caisse
      for (const u of Object.keys(SALARY)) await hr.generatePayslip(rh, emp[u], prevPer).catch(() => undefined);
      const sal = await fin.createSalaryExpense(caisse, prevPer, "USD").catch(() => null);
      if (sal) { await fin.decideExpense(dg, sal.id, true, "Salaires du mois"); await fin.payExpense(caisse, sal.id).catch(() => undefined); }
      // Relevés mensuels des entreprises
      for (const cpy of companies) await co.issueCompanyInvoice(caisse, cpy.id, prevPer).catch(() => undefined);
    }
    if (dom >= 10 && dom <= 12) { // la brasserie règle ses relevés ; la société minière tarde
      const inv = await db.invoice.findFirst({ where: { companyId: companies[0].id, status: "ISSUED" } });
      if (inv) await billing.recordPayment(caisse, inv.id, { amount: inv.total.toString(), currency: inv.currency, methodCode: "MOBILE", reference: `AIRTEL-${dom}${d}` }).catch(() => undefined);
    }
    if (dom === 15) { const e = await fin.createExpense(caisse, { categoryId: cat["Carburant groupe électrogène"], description: "Gasoil groupe électrogène", beneficiary: "Station du Lac (fictive)", receiptRef: `CAR-${d}`, amount: "60", currency: "USD" }); await fin.decideExpense(dg, e.id, true); await fin.payExpense(caisse, e.id).catch(() => undefined); }
    if (dom === 20) await billing.setRate(dg, String(2800 + Math.floor(rnd() * 60)));
    for (const c of ["USD", "CDF"] as const) {
      const s = await cash.currentSession(caisse, c, "MAIN"); if (!s) continue;
      await cash.closeSession(caisse, { register: "MAIN", currency: c, counts: denom(c, s.expected), notes: "Clôture du soir" });
      const closed = await db.cashSession.findFirstOrThrow({ where: { id: s.id } });
      mainCarry[c] = closed.countedAmount ?? s.expected;
    }
    if (d % 15 === 0) log(`· Historique : J-${d}`);
  }

  // ── Aujourd'hui : du travail en cours pour chaque compte ──
  setDemoClock(dayAt(0, 7, 30));
  for (const c of ["USD", "CDF"] as const) { await open(recep, "RECEPTION", c, c === "USD" ? "20" : "20000"); await open(caisse, "MAIN", c, mainCarry[c].toFixed(2)); }
  await open(pharm, "PHARMACY", "USD", "10");
  for (const i of [next, next + 1].filter((x) => x < PATIENTS.length)) if (!pids[i]) await createPatient(i);
  const todayPatients = pids.map((_, j) => j).filter((j) => pids[j] && !stays.some((s) => s.patient === j && s.until === 0)).slice(-6);
  const visits: string[] = [];
  for (const [k, i] of todayPatients.entries()) {
    if (await db.visit.findFirst({ where: { patientId: pids[i], status: { in: ["WAITING", "ORIENTED", "IN_CONSULTATION", "ADMITTED"] } } })) continue;
    setDemoClock(dayAt(0, 8, k * 9));
    const s = specFor(i);
    const v = await reception.registerArrival(recep, pids[i], { doctorId: emp[doctor[s]], reason: pick(["Fièvre", "Toux", "Contrôle", "Douleurs"]) });
    visits.push(v.id);
    if (k % 2 === 0) await billing.prepayConsultation(recep, v.id, { specialtyId: specs[s].id }); // payé : attend le médecin ; sinon « à payer »
    if (k === 0) { const c = await cons.startConsultation(A[doctor[s]], v.id, specs[s].id); await cons.recordVitals(A[doctor[s]], { consultationId: c.id }, { temperature: "38.6", pulse: "96" }); await lab.requestLab(A[doctor[s]], c.id, [labs.GE, labs.NFS], "Fièvre depuis 3 jours"); }
  }
  // Un séjour en maternité en cours, avec une fiche de suivi prénatal remplie
  {
    const i = 8; // patiente de 31 ans
    if (!pids[i]) await createPatient(i);
    if (!(await db.visit.findFirst({ where: { patientId: pids[i], status: { in: ["WAITING", "ORIENTED", "IN_CONSULTATION", "ADMITTED"] } } }))) {
      setDemoClock(dayAt(0, 6, 40));
      const v = await reception.registerArrival(recep, pids[i], { doctorId: emp["demo.gyneco"], reason: "Contractions — grossesse à terme", priority: true });
      const bed = await db.bed.findFirst({ where: { status: "AVAILABLE" }, orderBy: { room: { code: "asc" } } });
      const a = await hosp.admit(hp, { patientId: pids[i], type: "MATERNITY", visitId: v.id, reason: "Travail en cours", bedId: bed?.id });
      await hosp.addMaternityRecord(hp, a.id, "MATERNITY_PRENATAL", { age_gestationnel: "39", hauteur_uterine: "33", bcf: "142", presentation: "Céphalique", oedemes: false }, "Col dilaté à 5 cm, poche des eaux intacte (démonstration).");
    }
  }
  // une ordonnance signée à délivrer, une demande de sortie sans paiement, des dépenses en attente
  const pend = await db.prescription.findFirst({ where: { status: "PENDING", consultation: { status: "SIGNED" } } });
  if (!pend) log("  (aucune ordonnance en attente)");
  const exp1 = await fin.createExpense(caisse, { categoryId: cat["Maintenance"], description: "Réparation du groupe électrogène", beneficiary: "Atelier Mugisha (fictif)", receiptRef: "DEV-118", amount: "220", currency: "USD" });
  await fin.createExpense(caisse, { categoryId: cat["Fournitures"], description: "Gants et seringues", beneficiary: "Dépôt pharmaceutique de Goma (fictif)", amount: "95", currency: "USD" });
  void exp1;
  const debtor = stays.find((s) => s.until === 0 && !s.covered);
  if (debtor) {
    await hosp.updateStayCharge(hp, debtor.admissionId);
    const inv = await billing.createPatientInvoice(caisse, pids[debtor.patient], "USD").catch(() => null);
    if (inv) await billing.requestCredit(caisse, inv.id, "Patient sans ressources, famille absente (démonstration)");
  }
  // Boutique & Consommation aujourd'hui : consommation depuis la maternité (au compte), vente à crédit en attente du DG
  {
    const mat = await db.admission.findFirst({ where: { status: "ACTIVE", type: "MATERNITY" } });
    if (mat) await ph.checkout(hp, { lines: [{ productId: prod["Paracétamol 500 mg (cp)"], quantity: 6 }], client: "PATIENT", patientId: mat.patientId, admissionId: mat.id, mode: "ACCOUNT", channel: "HOSPITALISATION", requestKey: "demo-conso-mat", allergyOverride: true }).catch(() => undefined);
    const who = pids.find((x) => x);
    if (who) { setDemoClock(dayAt(0, 9, 15)); await ph.checkout(pharm, { lines: [{ productId: prod["SRO — sachet"], quantity: 5 }], client: "PATIENT", patientId: who, mode: "CREDIT", creditReason: "Patient sans argent ce jour, paiement promis vendredi (démonstration)", requestKey: "demo-credit-ph", allergyOverride: true }).catch(() => undefined); }
    setDemoClock(dayAt(0, 9, 40));
    await ph.checkout(pharm, { lines: [{ productId: prod["Ibuprofène 400 mg (cp)"], quantity: 8 }], client: "NEW", mode: "CASH", requestKey: "demo-vte-today" }).catch(() => undefined);
  }
  // Rendez-vous des prochains jours
  for (const [j, i] of pids.map((_, x) => x).filter((x) => pids[x]).slice(0, 5).entries()) {
    const s = specFor(i);
    await appts.createAppointment(A[doctor[s]], { patientId: pids[i], doctorId: emp[doctor[s]], specialtyId: specs[s].id, scheduledAt: `${iso(new Date(NOW + (j + 1) * 86400e3))}T${String(8 + j).padStart(2, "0")}:30`, reason: "Contrôle" }).catch(() => undefined);
  }
  // Parcours du jour : un patient arrivé (dans la file du médecin), un rendez-vous réaffecté (médecin absent), un confirmé
  {
    setDemoClock(dayAt(0, 7, 0));
    const busy = new Set((await db.visit.findMany({ where: { status: { in: reception.OPEN_STATUSES } }, select: { patientId: true } })).map((v) => v.patientId));
    const free = pids.map((pid, i) => ({ pid, i })).filter((x) => x.pid && !busy.has(x.pid)).slice(-3);
    const today = iso(new Date(NOW));
    const made: (Awaited<ReturnType<typeof appts.createAppointment>> | null)[] = [];
    for (const [j, x] of free.entries()) {
      const s = specFor(x.i);
      made.push(await appts.createAppointment(A[doctor[s]], { patientId: x.pid, specialtyId: specs[s].id, scheduledAt: `${today}T${String(9 + j).padStart(2, "0")}:30`, reason: ["Contrôle tension", "Résultats d'analyses", "Suivi de traitement"][j] }).catch(() => null));
    }
    setDemoClock(dayAt(0, 9, 20));
    if (made[0]) await reception.registerArrival(recep, made[0].patientId, { appointmentId: made[0].id }).catch(() => undefined);
    const other = made[1] && Object.values(doctor).map((u) => emp[u]).find((id) => id !== made[1]!.doctorId);
    if (made[1] && other) await appts.reassignAppointment(secr, made[1].id, { doctorId: other, reason: "Médecin absent ce matin" }).catch(() => undefined);
    if (made[2]) await appts.confirmAppointment(secr, made[2].id).catch(() => undefined);
  }
  void visits;
  // ── Bibliothèque documentaire : rapports archivés et pièces déposées à la main (exemples fictifs) ──
  setDemoClock(dayAt(0, 9, 30));
  const now = new Date(), month = new Date(now.getTime() - 30 * 86400e3);
  await hub.hubPdf(dg, ["general", "finances", "activite"], { from: month, to: now });
  await hub.hubPdf(dg, ["personnel"], { from: month, to: now });
  const piece = (title: string, lines: string[]) => createPdf({ title, reference: "PIÈCE DÉPOSÉE", date: new Date(), demo: true }, (doc) => lines.forEach((l) => paragraph(doc, l)));
  for (const [actor, folder, title, lines, emp] of [
    [rh, "rh.contrats", "Contrat de travail — exemple fictif", ["Contrat à durée indéterminée (exemple de démonstration).", "Fonction : infirmier(ère). Lieu de travail : Goma."], true],
    [rh, "rh.administratifs", "Note de service — horaires de garde", ["Les gardes de nuit commencent à 19 h et se terminent à 7 h.", "Document de démonstration."], false],
    [caisse, "finances.justificatifs", "Bordereau de dépôt bancaire (fictif)", ["Dépôt de la recette de la semaine à la banque.", "Document de démonstration."], false],
    [admin, "autres.commerciaux", "Convention de partenariat (fictive)", ["Projet de convention avec une entreprise de la place.", "Document de démonstration."], false],
  ] as const) {
    const e = emp ? await db.employee.findFirst({ where: { position: { contains: "nfirm" } }, select: { id: true } }) : null;
    await docs.importDocument(actor, { data: await piece(title, [...lines]), fileName: `${title}.pdf`, title, folder, employeeId: e?.id ?? null });
  }
  log(`· ${pids.filter(Boolean).length} patients, ${await db.visit.count()} passages, ${await db.admission.count()} hospitalisations, ${await db.payment.count()} paiements`);
}

if (process.argv[1]?.endsWith("demo-cdc.ts")) {
  buildDemoCdc().then(() => db.$disconnect(), async (e) => { console.error("Erreur :", e); await db.$disconnect(); process.exit(1); });
}
