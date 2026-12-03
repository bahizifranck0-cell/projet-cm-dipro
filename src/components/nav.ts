import { categoriesFor } from "@/server/services/report-hub";
import { foldersFor } from "@/server/services/documents";
import type { Actor } from "@/server/auth/actor";
import { can } from "@/server/auth/actor";

/** badge : nombre d'éléments non traités (alimenté par les notifications, Phase 13). Jamais de valeur fictive. */
export type NavItem = { href: string; label: string; short?: string; icon: string; section: "main"; badge?: number };

/** Seuls les modules réellement disponibles et autorisés apparaissent. */
/** Module de notification → entrée de menu qui affiche le compteur. */
const BADGE_OF: Record<string, string> = {
  laboratory: "/laboratoire", consultations: "/medecin", hospitalization: "/hospitalisation", pharmacy: "/pharmacie",
  credit: "/credits", cash: "/caisse", billing: "/caisse", finance: "/finance", appointments: "/rendez-vous",
};

export function navFor(actor: Actor, counts: Record<string, number> = {}): NavItem[] {
  const items: (NavItem & { show: boolean })[] = [
    { href: "/", label: "Tableau de bord", short: "Accueil", icon: "LayoutDashboard", section: "main", show: can(actor, "dashboard", "view") },
    { href: "/direction", label: "Tableau de bord du directeur", short: "Direction", icon: "BarChart3", section: "main", show: can(actor, "expenses", "validate") && can(actor, "reports", "view") },
    { href: "/reception", label: "Réception", icon: "ConciergeBell", section: "main", show: can(actor, "reception", "view") },
    { href: "/patients", label: "Patients", icon: "Contact", section: "main", show: can(actor, "patients", "view") },
    { href: "/medecin", label: "Espace médecin", short: "Médecin", icon: "Stethoscope", section: "main", show: can(actor, "consultations", "create") },
    { href: "/hospitalisation", label: "Urgences et hospitalisation", short: "Hospit.", icon: "BedDouble", section: "main", show: can(actor, "hospitalization", "view") },
    { href: "/laboratoire", label: "Laboratoire", short: "Labo", icon: "FlaskConical", section: "main", show: can(actor, "laboratory", "view") },
    { href: "/pharmacie", label: "Pharmacie", icon: "Pill", section: "main", show: can(actor, "pharmacy", "view") || can(actor, "hospitalization", "update") },
    { href: "/caisse", label: "Caisse", icon: "Banknote", section: "main", show: can(actor, "cash", "view") || can(actor, "billing", "view") },
    { href: "/credits", label: "Crédits et dettes", icon: "HandCoins", section: "main", show: can(actor, "credit", "view") },
    { href: "/entreprises", label: "Entreprises sous convention", short: "Entreprises", icon: "Building2", section: "main", show: can(actor, "billing", "view") || can(actor, "finance", "view") },
    { href: "/finance", label: "Finance", icon: "Landmark", section: "main", show: can(actor, "finance", "view") },
    { href: "/rendez-vous", label: "Rendez-vous", icon: "CalendarDays", section: "main", show: can(actor, "appointments", "view") },
    { href: "/rapports", label: "Rapports", icon: "BarChart3", section: "main", show: categoriesFor(actor).some((c) => c.key !== "cahier") },
    { href: "/personnel", label: "Personnel", icon: "IdCard", section: "main", show: can(actor, "hr", "view") },
  ];
  const badges: Record<string, number> = {};
  for (const [m, n] of Object.entries(counts)) if (BADGE_OF[m]) badges[BADGE_OF[m]] = (badges[BADGE_OF[m]] ?? 0) + n;
  // Les notifications ne sont plus une entrée du menu : elles s'ouvrent depuis la cloche de l'en-tête (voir notificationTotal).
  return items.filter((i) => i.show).map(({ show: _s, ...i }) => ({ ...i, badge: badges[i.href] || undefined }));
}

/** Nombre total de notifications non lues : badge de la cloche de l'en-tête. */
export function notificationTotal(counts: Record<string, number> = {}): number {
  return Object.values(counts).reduce((a, b) => a + b, 0);
}

/**
 * Page « Paramètres » : un seul bouton dans le menu ouvre tous les réglages et modules d'administration,
 * chacun avec ce qu'il fait réellement. Seuls ceux que la personne a le droit d'ouvrir apparaissent.
 */
export type SettingsItem = { href: string; label: string; icon: string; description: string };
export type SettingsGroup = { title: string; items: SettingsItem[] };
export function settingsFor(actor: Actor): SettingsGroup[] {
  const S = (show: boolean, i: SettingsItem) => (show ? [i] : []);
  const groups: SettingsGroup[] = [
    { title: "Mon compte", items: [
      ...S(!!actor.employeeId, { href: `/personnel/${actor.employeeId}`, label: "Mon dossier", icon: "IdCard", description: "Votre fiche d'employé : identité, poste, contrat, congés et bulletins de paie à votre nom." }),
      { href: "/compte/mot-de-passe", label: "Mot de passe", icon: "KeyRound", description: "Changer le mot de passe avec lequel vous vous connectez à CMD Pro." },
    ] },
    { title: "Organisation de l'hôpital", items: [
      ...S(can(actor, "settings", "view"), { href: "/parametres/general", label: "Paramètres généraux", icon: "Settings", description: "Réglages valables pour tout l'hôpital, par exemple la forme du numéro de dossier donné à chaque nouveau patient." }),
      ...S(can(actor, "settings", "view"), { href: "/parametres/departements", label: "Départements", icon: "Building2", description: "Les services de l'hôpital (laboratoire, pharmacie, pédiatrie…). Chaque employé, chambre et dépense est rattaché à un département." }),
      ...S(can(actor, "settings", "view"), { href: "/parametres/specialites", label: "Spécialités médicales", icon: "HeartPulse", description: "Médecine générale, pédiatrie, gynécologie… : quels médecins exercent quelle spécialité, son tarif de consultation et, si besoin, la fiche de consultation propre à la spécialité." }),
      ...S(can(actor, "billing", "view"), { href: "/parametres/tarifs", label: "Tarifs", icon: "Tags", description: "Les prix des services de l'hôpital (consultations, examens, analyses, séjours, prestations) en dollars ou en francs congolais, appliqués automatiquement à la facturation." }),
      ...S(can(actor, "settings", "view"), { href: "/parametres/formulaires", label: "Formulaires de maternité", icon: "Baby", description: "Les fiches que les sages-femmes remplissent pendant un séjour en maternité (suivi prénatal, accouchement, nouveau-né, suivi postnatal) : vous choisissez quelles questions chaque fiche contient." }),
    ] },
    { title: "Accès et sécurité", items: [
      ...S(actor.isSuperAdmin, { href: "/utilisateurs", label: "Utilisateurs", icon: "Users", description: "Les comptes de connexion du personnel : créer un compte, choisir son rôle, le suspendre ou réinitialiser son mot de passe." }),
      ...S(actor.isSuperAdmin, { href: "/parametres/roles", label: "Rôles et permissions", icon: "ShieldCheck", description: "Ce que chaque rôle (réceptionniste, médecin, caissière…) a le droit de voir et de faire, module par module. Un compte reçoit les droits de son rôle." }),
      ...S(can(actor, "audit", "view"), { href: "/parametres/journal", label: "Journal d'audit", icon: "ScrollText", description: "La trace de toutes les opérations importantes : qui a fait quoi, et quand. Ce journal ne peut être ni modifié ni effacé." }),
    ] },
    { title: "Outils", items: [
      ...S(foldersFor(actor).length > 0, { href: "/parametres/documents", label: "Documents", icon: "Files", description: "La bibliothèque centrale : tous les reçus, factures, ordonnances, résultats, rapports et pièces importées, rangés par nature et retrouvables par département, auteur ou période." }),
      ...S(actor.isSuperAdmin && process.env.CMDPRO_DEMO === "1", { href: "/parametres/demo", label: "Démonstration", icon: "RotateCcw", description: "Remettre les données fictives de démonstration dans leur état d'origine, avant ou après une présentation." }),
      ...S(actor.isSuperAdmin, { href: "/parametres/guide-visuel", label: "Guide visuel", icon: "Palette", description: "Pour les développeurs : la charte graphique de CMD Pro (couleurs, boutons, champs). N'a aucun effet sur les données." }),
    ] },
  ];
  return groups.filter((g) => g.items.length > 0);
}
