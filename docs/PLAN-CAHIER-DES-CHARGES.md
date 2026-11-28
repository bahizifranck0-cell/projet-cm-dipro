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
4. **Trois caisses** ✅ — petite caisse réception, petite caisse pharmacie, grande caisse (`CashRegister`), une session par caisse et par devise ; encaissement dans la caisse de la personne (sinon pharmacie pour une vente de médicaments, réception sinon) ; aucune sortie à la main (dépense approuvée, versement ou correction par mouvement inverse) ; versement à la clôture ou en cours de journée, confirmé par la grande caisse, écart signalé au directeur ; apport de fonds hors recettes (`FUNDING`) ; mobile money avec référence ; droits mis à jour une fois sur les bases existantes (`ROLE_UPGRADES`).
5. **Ordonnances → pharmacie** ✅ — statut de l'ordonnance (en attente, délivrée en partie, délivrée, annulée), quantité par ligne, notification à la pharmacie dès la signature, file de délivrance sans diagnostic ; stock par lot (`ProductLot` : numéro, quantité, péremption, prix d'achat et de vente, fournisseur) avec répartition de chaque mouvement par lot (`StockMovementLot`, inaltérable) ; sortie FEFO, lot périmé jamais délivré ; alertes de stock bas et de péremption sous 30 jours ; valeur du stock au prix d'achat ; alerte d'allergie à la prescription, à la délivrance et à la vente (confirmation explicite et tracée) ; encaissement immédiat à la petite caisse pharmacie ; stock existant repris en lots « REPRISE ».
6. **Laboratoire + banque de sang** ✅ — interprétation obligatoire à la soumission (Normal, Anormal bas/élevé, CRITIQUE bas/élevé) ; un résultat critique alerte aussitôt le médecin demandeur (avant validation, une seule fois) et le responsable du labo, bandeau sur la demande, « CRITIQUE » au cahier ; banque de sang (`BloodUnit` : numéro, groupe, produit, volume, péremption, provenance), poche jamais supprimée ni modifiée après sortie, transfusion seulement si le groupe du patient est connu et compatible (globules rouges, sang total, plasma, plaquettes) et la poche non périmée, inscrite au cahier, facturée si un tarif « TRANSFUSION » existe ; alerte de péremption sous 3 jours.
7. **Lits** ✅ — prix par nuit selon la chambre (fixé par le responsable du service ou la gestion des tarifs, tracé ; sans prix : tarif « hospitalisation » général) ; nuits = minuits franchis à l'heure de Goma, comptées chambre par chambre (changement de lit), au moins une nuit si un lit a été occupé ; une ligne de séjour par chambre, recalculée sans toucher aux nuits déjà facturées, facturée à la sortie (sortie bloquée tant que non réglée) ; estimation des nuits sur la page du séjour ; notification « lit libéré ».
8. Grande caisse ✅ (versements confirmés, dépenses saisies par la grande caisse avec bénéficiaire et pièce, approuvées par le directeur via la permission `expenses.validate`, payées par la grande caisse dont le solde ne baisse qu'au paiement, salaires du mois depuis les bulletins) ; **conventions d'entreprise** ✅ (entreprise : code, contact, devise du relevé, suspension ; bon de prise en charge enregistré par la réception sur le passage, unique par entreprise, validité contrôlée, inscrit au cahier ; tout ce qui est créé pendant un passage couvert — consultation, analyses, soins, nuits, médicaments délivrés — est rattaché à l'entreprise par une règle unique `applyCoverage`, exclu de la facture du patient et du contrôle de sortie ; relevé mensuel = facture « entreprise » avec PDF (patients, dates, bons, montants) ; paiement de l'entreprise encaissé par la grande caisse ; solde dû par entreprise ; le directeur saisit le taux de change).
9. **Tableaux de bord** ✅ — chaque utilisateur arrive sur les sections de son service, calculées seulement avec les données de son rôle (réception, médecin, laboratoire, pharmacie, grande caisse et comptabilité, administration) ; tableau central du directeur (`/direction`) filtrable par période et par service, comparé à la période précédente : finances (recettes jour/7 j/30 j/période, par service, dépenses, résultat, solde de chaque caisse, impayés, créances des entreprises, écarts), activité (patients nouveaux/anciens, présents, consultations par médecin, analyses, ordonnances, admissions/sorties, occupation des lits), stocks (valeur, ruptures, péremptions, banque de sang), alertes, décisions en attente, évolution sur 12 mois (graphiques avec info-bulle et tableau des valeurs).
10. **Rapports PDF et CSV** ✅ — les 9 rapports du §11 (caisse journalier par caisse, livre de caisse, financier, activité, pharmacie, laboratoire, occupation des lits, relevé par entreprise, cahier d'un patient filtré selon le rôle), en PDF (en-tête, période, date et auteur, archivé dans Documents) et en CSV pour Excel ; chaque rôle ne voit que les rapports de son service, le directeur les voit tous.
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
