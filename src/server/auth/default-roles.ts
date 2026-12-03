// Rôles listés au §7.3 du cahier des charges, avec une PROPOSITION de permissions
// tirée des descriptions de chaque poste. Le Super Administrateur les ajuste librement.
// Le seed ne réécrit jamais les permissions d'un rôle déjà existant.

type Grant = Record<string, string[]>;
const all = ["view", "create", "update", "delete", "validate", "export"];

export const DEFAULT_ROLES: { code: string; name: string; description: string; grants: Grant }[] = [
  {
    code: "DIRECTEUR_GENERAL", name: "Directeur général",
    description: "Autorité opérationnelle : rapports, suivi, approbation des dépenses et des sorties sans paiement.",
    // §6 : le Directeur général lit tous les modules (dont le cahier complet du patient)
    grants: { dashboard: ["view"], reports: ["view", "export"], credit: ["view", "validate"], expenses: ["view", "validate"], finance: ["view"], billing: ["view"], cash: ["view"], hr: ["view"], audit: ["view"], documents: ["view", "update"],
      patients: ["view"], reception: ["view"], appointments: ["view"], consultations: ["view"], laboratory: ["view"], pharmacy: ["view"], hospitalization: ["view"] },
  },
  {
    code: "ADMINISTRATION", name: "Administration",
    description: "Gestion administrative et du personnel.",
    grants: { dashboard: ["view"], hr: ["view", "create", "update"], documents: ["view", "create", "update", "export"], reports: ["view"], settings: ["view"] },
  },
  {
    code: "FINANCE", name: "Finance / comptabilité",
    description: "Journaux, dépenses, recettes, dettes, réconciliations.",
    grants: { dashboard: ["view"], finance: ["view", "create", "update", "validate", "export"], expenses: ["view", "create"], billing: ["view", "update", "export"], cash: ["view", "create", "update", "export"], credit: ["view"], hr: ["view"], reports: ["view", "export"], documents: ["view", "export"] },
  },
  {
    code: "CAISSIER", name: "Caissière principale (grande caisse)",
    description: "Grande caisse : versements des petites caisses, dépenses approuvées, salaires, encaissements, demandes de crédit.",
    grants: { dashboard: ["view"], cash: ["view", "create", "update", "export"], expenses: ["view", "create"], finance: ["view"], billing: ["view"], credit: ["view", "create"], patients: ["view"], documents: ["view", "create"] },
  },
  {
    code: "RECEPTIONNISTE", name: "Réceptionniste",
    description: "Accueil et orientation des patients.",
    grants: { dashboard: ["view"], reception: ["view", "create", "update"], patients: ["view"], appointments: ["view"], cash: ["view", "create"], billing: ["view"] }, // §6, §8 : petite caisse réception
  },
  {
    code: "SECRETAIRE", name: "Secrétaire",
    description: "Création et recherche des dossiers patients.",
    grants: { dashboard: ["view"], patients: ["view", "create", "update"], reception: ["view", "create"], appointments: ["view", "create", "update"] },
  },
  {
    code: "MEDECIN", name: "Médecin",
    description: "Rôle commun à tous les médecins ; la spécialité est une affectation.",
    grants: { dashboard: ["view"], patients: ["view"], consultations: ["view", "create", "update", "validate", "export"], appointments: ["view", "create", "update", "export"], laboratory: ["view", "create"], hospitalization: ["view", "create"], pharmacy: ["view"], documents: ["view", "create", "export"] },
  },
  {
    code: "INFIRMIER", name: "Infirmier",
    description: "Soins et suivi des patients.",
    grants: { dashboard: ["view"], patients: ["view"], consultations: ["view"], hospitalization: ["view", "update"], pharmacy: ["view"] },
  },
  {
    code: "RESP_URGENCES_HOSPITALISATION", name: "Responsable urgences et hospitalisation",
    description: "Un seul service : urgences, hospitalisation, maternité, chambres et lits.",
    grants: { dashboard: ["view"], patients: ["view"], hospitalization: all.filter((a) => a !== "delete"), pharmacy: ["view"], documents: ["view", "create"] },
  },
  {
    code: "RESP_LABORATOIRE", name: "Responsable du laboratoire",
    description: "Demandes, prélèvements, résultats et validation.",
    grants: { dashboard: ["view"], patients: ["view"], laboratory: ["view", "create", "update", "validate", "export"], documents: ["view", "create", "export"] },
  },
  {
    code: "RESP_PHARMACIE", name: "Responsable de la pharmacie",
    description: "Produits, stock, boutique, ventes et consommations.",
    grants: { dashboard: ["view"], pharmacy: ["view", "create", "update", "delete", "export"], cash: ["view", "create"], billing: ["view"], reports: ["view"] }, // §8 : petite caisse pharmacie
  },
  {
    code: "PERSONNEL_ADMINISTRATIF", name: "Personnel administratif",
    description: "Tâches administratives autorisées.",
    grants: { dashboard: ["view"], documents: ["view"] },
  },
];

/**
 * Droits ajoutés aux rôles DÉJÀ créés dans une base existante, une seule fois chacun (marqueur « roles.upgrade.<clé> »).
 * Le Super Administrateur peut ensuite les retirer : une mise à jour déjà appliquée ne revient jamais.
 */
export const ROLE_UPGRADES: { key: string; grants: Record<string, Grant> }[] = [
  { key: "trois-caisses-v1", grants: {
    DIRECTEUR_GENERAL: { expenses: ["view", "validate"] },
    FINANCE: { expenses: ["view", "create"], cash: ["create", "update"] },
    CAISSIER: { expenses: ["view", "create"], cash: ["update"], finance: ["view"] },
    RESP_PHARMACIE: { cash: ["view", "create"], billing: ["view"] },
  } },
  // Bibliothèque documentaire : classer, déplacer et archiver (Direction et Administration).
  { key: "bibliotheque-documents-v1", grants: {
    DIRECTEUR_GENERAL: { documents: ["view", "update"] },
    ADMINISTRATION: { documents: ["update"] },
  } },
];
