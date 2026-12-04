// Plan de classement de la bibliothèque documentaire de CMDI Pro.
// Le classement principal se fait selon la NATURE du document (un reçu va dans « Reçus de paiement », quel que soit
// le service qui l'a produit) ; le département d'origine, l'auteur, la période et la personne concernée servent de filtres.
// Pour ajouter une catégorie : ajouter un sous-dossier ici (clé stable « dossier.sous-dossier »), sans migration.
// Fichier sans accès à la base : utilisable par les écrans comme par les services.
import type { DocumentType } from "@prisma/client";
import type { ModuleKey } from "../auth/permissions";

export type SubFolder = { key: string; label: string; description: string; access?: [ModuleKey, "view"][] };
export type Folder = { key: string; label: string; description: string; icon: string; access: [ModuleKey, "view"][]; subfolders: SubFolder[] };

const sub = (folder: string, items: [string, string, string][]): SubFolder[] => items.map(([k, label, description]) => ({ key: `${folder}.${k}`, label, description }));

export const FOLDERS: Folder[] = [
  { key: "finances", label: "Finances et paiements", icon: "Wallet", description: "Reçus, factures, justificatifs et autres pièces financières.",
    access: [["cash", "view"], ["billing", "view"], ["finance", "view"]],
    subfolders: sub("finances", [
      ["recus", "Reçus de paiement", "Tous les reçus, qu'ils viennent de la grande caisse, de la réception ou de la pharmacie."],
      ["justificatifs", "Justificatifs de paiement", "Preuves de paiement reçues (mobile money, virement, bordereau)."],
      ["factures", "Factures", "Factures des patients et relevés facturés aux entreprises sous convention."],
      ["bons", "Bons de paiement et de prise en charge", "Bons de prise en charge des entreprises et bons de paiement."],
      ["depenses", "Dépenses", "Pièces justificatives des dépenses approuvées."],
      ["transactions", "Documents de transactions", "Versements entre caisses, apports, relevés bancaires."],
      ["autres", "Autres documents financiers", "Pièces financières qui n'entrent dans aucune autre catégorie."],
    ]) },
  { key: "rh", label: "Ressources humaines et administration", icon: "Users", description: "Dossiers du personnel, contrats, congés, bulletins de paie.",
    access: [["hr", "view"]],
    subfolders: sub("rh", [
      ["employes", "Dossiers des employés", "Pièces d'identité, diplômes, CV et autres pièces du dossier individuel."],
      ["contrats", "Contrats de travail", "Contrats, avenants et lettres d'engagement."],
      ["bulletins", "Bulletins de paie", "Bulletins de paie générés par le module Personnel (confidentiels)."],
      ["administratifs", "Documents administratifs", "Notes de service, courriers et décisions administratives."],
      ["conges", "Congés", "Demandes et décisions de congé."],
      ["absences", "Justificatifs d'absence", "Certificats médicaux et autres justificatifs d'absence."],
      ["disciplinaires", "Documents disciplinaires", "Avertissements, demandes d'explication, sanctions."],
      ["attestations", "Attestations", "Attestations de service, de travail, de stage."],
      ["autres", "Autres documents RH", "Pièces RH qui n'entrent dans aucune autre catégorie."],
    ]) },
  { key: "laboratoire", label: "Laboratoire", icon: "FlaskConical", description: "Résultats validés, bulletins et demandes d'analyses.",
    access: [["laboratory", "view"]],
    subfolders: sub("laboratoire", [
      ["resultats", "Résultats de laboratoire", "Tous les résultats validés, quel que soit le laborantin ou le service demandeur."],
      ["bulletins", "Bulletins d'analyses", "Bulletins d'analyses reçus ou envoyés (laboratoires extérieurs)."],
      ["demandes", "Demandes d'analyses", "Bons de demande d'analyses."],
      ["comptes-rendus", "Comptes rendus", "Comptes rendus du laboratoire et de la banque de sang."],
      ["autres", "Autres documents de laboratoire", "Contrôles qualité, procédures, autres pièces."],
    ]) },
  { key: "medical", label: "Médical et ordonnances", icon: "Stethoscope", description: "Ordonnances, comptes rendus et documents des dossiers patients.",
    access: [["consultations", "view"]],
    subfolders: sub("medical", [
      ["ordonnances", "Ordonnances médicales", "Toutes les ordonnances signées par les médecins."],
      ["prescriptions", "Prescriptions", "Prescriptions de soins, d'examens ou de régime."],
      ["comptes-rendus", "Comptes rendus médicaux", "Comptes rendus de consultation, d'hospitalisation, opératoires."],
      ["documents", "Documents médicaux", "Cahiers des patients exportés, certificats, documents médicaux divers."],
      ["autres", "Autres documents médicaux", "Pièces médicales qui n'entrent dans aucune autre catégorie."],
    ]) },
  { key: "rendez-vous", label: "Rendez-vous", icon: "CalendarDays", description: "Confirmations et pièces liées aux rendez-vous.",
    access: [["appointments", "view"]],
    subfolders: sub("rendez-vous", [
      ["confirmations", "Confirmations de rendez-vous", "Fiches de rendez-vous remises aux patients."],
      ["documents", "Documents liés aux rendez-vous", "Pièces apportées ou demandées pour un rendez-vous."],
      ["comptes-rendus", "Comptes rendus de rendez-vous", "Comptes rendus rédigés après un rendez-vous."],
      ["suivi", "Documents de suivi", "Plans et fiches de suivi."],
      ["autres", "Autres pièces jointes", "Autres pièces liées aux rendez-vous."],
    ]) },
  { key: "rapports", label: "Rapports", icon: "BarChart3", description: "Tous les PDF produits par le module Rapports.",
    access: [["reports", "view"]],
    subfolders: sub("rapports", [
      ["generaux", "Rapports généraux", "Vue générale de l'hôpital."],
      ["financiers", "Rapports financiers", "Finances, caisses, entreprises sous convention."],
      ["rh", "Rapports RH", "Effectifs, congés, masse salariale."],
      ["departements", "Rapports par département", "Indicateurs de chaque département."],
      ["activites", "Rapports d'activités", "Activité médicale, rendez-vous, laboratoire, pharmacie, hospitalisation."],
      ["consolides", "Rapports consolidés", "Rapports qui réunissent plusieurs catégories."],
    ]).map((x) => (x.key === "rapports.financiers" ? { ...x, access: [["finance", "view"], ["cash", "view"]] } : x.key === "rapports.rh" ? { ...x, access: [["hr", "view"]] } : x)) },
  { key: "autres", label: "Autres documents", icon: "FolderOpen", description: "Documents commerciaux, des départements, importés ou à classer.",
    access: [["documents", "view"]],
    subfolders: sub("autres", [
      ["commerciaux", "Documents commerciaux", "Conventions, offres, correspondance avec les partenaires."],
      ["departements", "Documents des départements", "Pièces propres à un département (procédures, plannings…)."],
      ["importes", "Documents importés", "Documents ajoutés à la main, sans catégorie plus précise."],
      ["non-classes", "Non classés (à classer)", "Documents en attente de classement."],
    ]) },
];

export const SUBFOLDERS = FOLDERS.flatMap((f) => f.subfolders);
export const folderOf = (subKey: string) => FOLDERS.find((f) => subKey === f.key || subKey.startsWith(`${f.key}.`));
export const subfolder = (key: string) => SUBFOLDERS.find((s) => s.key === key);
export const isSubfolder = (key: string) => SUBFOLDERS.some((s) => s.key === key);
export const UNCLASSIFIED = "autres.non-classes";

/** Classement automatique selon la nature du document (quand le module n'en précise pas un plus fin). */
export const DEFAULT_FOLDER: Record<DocumentType, string> = {
  RECEIPT: "finances.recus", INVOICE: "finances.factures", LAB_RESULT: "laboratoire.resultats", PRESCRIPTION: "medical.ordonnances",
  APPOINTMENT: "rendez-vous.confirmations", PAYSLIP: "rh.bulletins", REPORT: "rapports.generaux", MEDICAL: "medical.documents",
  ADMINISTRATIVE: "rh.administratifs", OTHER: UNCLASSIFIED,
};

/** Type technique (numérotation, droits du portail patient) déduit du dossier, pour les documents importés. */
export function typeForFolder(key: string): DocumentType {
  const exact = (Object.entries(DEFAULT_FOLDER) as [DocumentType, string][]).find(([t, f]) => f === key && t !== "OTHER");
  if (exact) return exact[0];
  const top = folderOf(key)?.key;
  return top === "finances" ? "OTHER" : top === "rh" ? "ADMINISTRATIVE" : top === "laboratoire" ? "LAB_RESULT" : top === "medical" ? "MEDICAL" : top === "rendez-vous" ? "APPOINTMENT" : top === "rapports" ? "REPORT" : "OTHER";
}

/** Rapports : sous-dossier selon la ou les catégories du module Rapports. */
export function reportFolder(keys: string[]) {
  if (keys.length > 1) return "rapports.consolides";
  const k = keys[0];
  if (k === "general") return "rapports.generaux";
  if (["finances", "caisses", "entreprises", "financier", "caisse-jour", "livre-caisse", "entreprise"].includes(k)) return "rapports.financiers";
  if (k === "personnel") return "rapports.rh";
  if (k === "departements") return "rapports.departements";
  if (k === "cahier" || k === "cahier-patient") return "medical.documents";
  return "rapports.activites";
}

export const STATUS_LABEL = { ACTIVE: "Actif", ARCHIVED: "Archivé", TRASHED: "Corbeille" } as const;
