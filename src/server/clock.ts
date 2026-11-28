// Horloge de démonstration : UNIQUEMENT pour générer l'historique fictif de 3 mois (§13) en passant par les
// services de l'application (mêmes règles, mêmes liens entre modules). Hors génération, elle est éteinte et
// l'heure est l'heure réelle. Chaque lecture de l'heure avance de quelques secondes pour garder l'ordre des écritures.
const RealDate = globalThis.Date;
let fake: number | null = null;

class ClockDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length === 0 && fake !== null) { super(fake); fake += 7000; }
    else super(...(args as [string | number | Date]));
  }
  static now() { if (fake === null) return RealDate.now(); const t = fake; fake += 7000; return t; }
}

/** Fixe l'heure « courante » (date fictive) ; `null` revient à l'heure réelle. */
export function setDemoClock(at: Date | null) {
  fake = at ? at.getTime() : null;
  globalThis.Date = (fake === null ? RealDate : ClockDate) as DateConstructor;
}
export const demoClockOn = () => fake !== null;
/** Heure à écrire en base pour une colonne « par défaut maintenant » pendant la génération. */
export const demoNow = () => (fake === null ? null : new RealDate(fake));
