/** Comptes de démonstration (§13) : affichés UNIQUEMENT sur l'instance de démo (CMDPRO_DEMO=1). */
export const DEMO_PASSWORD = "Demo2026cmd";
export const DEMO_MAIN = [
  { username: "demo.dg", label: "Directeur général", role: "Directeur général" },
  { username: "demo.admin", label: "Administrateur", role: "Administrateur système" },
];
export const DEMO_OTHERS = [
  { username: "demo.accueil", role: "Réceptionniste (petite caisse réception)" }, { username: "demo.medecin", role: "Médecin généraliste" },
  { username: "demo.pediatre", role: "Pédiatre" }, { username: "demo.gyneco", role: "Gynécologue" },
  { username: "demo.labo", role: "Laborantine (banque de sang)" }, { username: "demo.pharmacie", role: "Pharmacien (petite caisse pharmacie)" },
  { username: "demo.caisse", role: "Caissière principale (grande caisse)" }, { username: "demo.finance", role: "Comptable" },
  { username: "demo.hospit", role: "Urgences et hospitalisation" }, { username: "demo.infirmier", role: "Infirmier" },
  { username: "demo.secretaire", role: "Secrétaire" }, { username: "demo.rh", role: "Administration / RH" },
];
export const isDemo = () => process.env.CMDPRO_DEMO === "1";
