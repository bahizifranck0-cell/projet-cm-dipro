# Mise en conformité avec le cahier des charges

Référence : `docs/CAHIER-DES-CHARGES-CMD-PRO.md` (fait foi en cas de contradiction).

## Décisions du propriétaire (28/11/2026)

| Sujet | Cahier des charges | Décision |
|---|---|---|
| Outils | NestJS + React/Vite | **Next.js conservé** : une seule application (serveur + écrans) qui tourne aussi bien sur un serveur local sans internet (Docker) qu'en ligne ; les règles métier restent dans `src/server/services`, testées sans écran, et chaque action multi-tables est une transaction. |
| Hébergement de la démo | Supabase + Render | **Supabase + Vercel** (déjà en place, pas de mise en veille). |
| Identifiants | UUID | **UUID** pour toutes les nouvelles lignes ; `syncId` UUID pour les tables à numéro automatique (journal d'audit, journal financier). |
| Montants | Centimes entiers | **Décimal exact** (`Decimal(14,2)`, jamais de nombre à virgule flottante) conservé. |
| Portail patient | Exclu | **Désactivé** (`CMDPRO_PATIENT_PORTAL` absent) ; code conservé et testé. |
| Infirmier, RH, maternité | Plus tard / hors document | **Conservés**. |

## Étapes

1. **Fondations** ✅ — traçabilité (`createdAt`, `updatedAt`, `createdById`, `origin`) sur toutes les tables, UUID, file d'envoi `SyncOutbox` alimentée par trigger SQL dans la même transaction, `SyncState`, `SyncConflict`, cahier du patient (`PatientTimelineEntry`, inaltérable, lecture filtrée par rôle), portail désactivé.
2. **Patients + cahier** ✅ — groupe sanguin, allergies (jamais supprimées), archivage (jamais de suppression), résumé (âge, groupe, allergies, dernière visite, solde) ; accueil, rendez-vous, consultations, laboratoire, hospitalisation, maternité, pharmacie, facturation et crédits écrivent le cahier dans la même transaction ; rattrapage unique des données antérieures ; le Directeur général lit tous les modules.
3. **Consultations** ✅ — consultation payée d'avance à la petite caisse réception (bouton « Encaisser la consultation », réglage `consultations.prepaymentRequired`, exceptions : urgence, hospitalisation, bon de prise en charge), pas de double facturation à la signature ; constantes (consultation et séjour, valeurs contrôlées, inaltérables, au cahier) ; complément daté et signé après clôture (inaltérable, au cahier comme correction).
4. Facturation + petites caisses (réception, pharmacie) + versements à la grande caisse + blocage de sortie + autorisation du directeur.
5. Ordonnances → pharmacie : stock par lot, péremption, délivrance par lots qui périment en premier, encaissement à la petite caisse pharmacie.
6. Laboratoire (résultat Normal / Anormal / Critique, alerte) + banque de sang.
7. Lits : prix par chambre, nuits facturées à la sortie.
8. Grande caisse : versements confirmés, dépenses approuvées par le directeur, salaires, taux de change, conventions d'entreprise et relevés.
9. Tableaux de bord par rôle + tableau de bord du directeur.
10. Rapports PDF et CSV.
11. Données de démonstration du §13 + bouton de remise à zéro.
12. Serveur local : Docker Compose, sauvegarde nocturne, README.

Chaque étape : tests des règles et des droits, version de test (Vercel Preview), validation du propriétaire, puis production.

## Synchronisation (préparée, non activée)

- Trigger `sync_capture` sur chaque table métier (sauf `Session`, `Sequence` et les tables de synchro) : chaque INSERT,
  UPDATE ou DELETE ajoute une ligne à `SyncOutbox` dans la même transaction (impossible de l'oublier dans le code).
- Une transaction annulée n'y laisse aucune ligne. `SET LOCAL cmdpro.sync_apply = 'on'` désactive la capture
  pendant l'application de données reçues d'un autre serveur.
- `origin` vaut `local` si `CMDPRO_ORIGIN=local` (serveur de la clinique), sinon `online`.
- Un test vérifie que **toute nouvelle table** a ses colonnes de traçabilité et le trigger.
