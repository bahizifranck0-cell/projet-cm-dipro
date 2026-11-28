// Fonctions activables. Cahier des charges §2 : aucun accès des patients au système pour l'instant.
// Le portail patient reste dans le code (pour plus tard) mais n'est actif que si CMDPRO_PATIENT_PORTAL=1.
export const patientPortalEnabled = () => process.env.CMDPRO_PATIENT_PORTAL === "1";
