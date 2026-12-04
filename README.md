# CMDI Pro

Logiciel de gestion hospitalière du **Centre Médical Dieu est Fidélité** (Goma, RDC), conforme au cahier des charges
`docs/CAHIER-DES-CHARGES-CMD-PRO.md`. Interface et messages en français, montants en USD et CDF.

Technologies : Next.js 16 (écrans + serveur), React 19, PostgreSQL 16, Prisma 6, TypeScript strict, Zod, Tailwind CSS 4.

- **Démonstration en ligne :** https://projet-cm-dipro.vercel.app
- **Plan de réalisation et état de chaque étape :** `docs/PLAN-CAHIER-DES-CHARGES.md`

---

## 1. Ce que fait le logiciel

| Module | Points clés |
|---|---|
| Patients et cahier | Dossier unique (anti-doublon), groupe sanguin, allergies, archivage (jamais de suppression), **cahier du patient** chronologique alimenté par tous les modules, filtré selon le rôle, exportable en PDF |
| Réception | Arrivées, orientation, **consultation payée d'avance** à la petite caisse réception, **bon de prise en charge** d'une entreprise |
| Médecins | Consultation, constantes, diagnostic, ordonnance (quantités, alerte d'allergie), analyses, hospitalisation, **complément signé** après clôture |
| Tarifs | Dans **Paramètres → Tarifs** : libellé, catégorie, spécialité et prix (montant + devise USD $ ou CDF FC) ; liste par catégorie ; ajout, modification, retrait ; suppression des tarifs jamais facturés (les factures restent intactes) |
| Rendez-vous | Parcours **Programmé → Confirmé → Arrivé → En attente → En consultation → Terminé** (+ Transféré, Annulé, Absent, Reporté). Le médecin qui crée le rendez-vous en est responsable ; organisation par **département et médecin** ; « Enregistrer l'arrivée » place le patient dans la file du médecin ; **réaffectation** motivée (médecin initial conservé, historique) ; chaque médecin ne voit que ses rendez-vous ; vues Mes rendez-vous, Patients arrivés, En attente, Consultations en cours, Consultations terminées, Historique ; fiche de suivi liée au dossier médical |
| Laboratoire | Demandé → prélevé → résultat → validé ; **Normal / Anormal / Critique** (alerte immédiate au médecin) ; **banque de sang** (poches, compatibilité, transfusion au cahier) |
| Pharmacie | **Trois espaces** : **Ordonnances** (transmises à la signature du médecin, recherche par patient, n° de dossier, médecin, date et statut, délivrance totale ou partielle) ; **Boutique & Consommation** (une seule vente pour la pharmacie, les Urgences et l'Hospitalisation : recherche de produits, panier, patient enregistré ou « Nouveau client », paiement comptant inscrit d'office dans la petite caisse pharmacie avec reçu, crédit envoyé au Directeur général, ou au compte du patient) ; **Stock** (par lot, péremption, alertes, journal des mouvements). Une vente = une transaction (référence VTE-…), même au double clic |
| Lits | 4 chambres / 10 lits en démo, **prix par nuit selon la chambre**, nuits facturées à la sortie, sortie bloquée tant que non réglée (sauf crédit du directeur ou entreprise) |
| Caisses | **3 caisses indépendantes** (réception, pharmacie, grande caisse), sessions par devise (USD/CDF séparés), livre de caisse avec solde avant/après et filtres, billetage, observation obligatoire en cas d'écart, session verrouillée après clôture, versements confirmés par la grande caisse (jamais comptés comme recettes), bouton **DÉPENSES** uniquement en grande caisse (demande + justificatif, paiement après approbation), corrections par mouvement inverse |
| Finance | **Centre de supervision du Directeur** : tableau de bord, approbations en attente, validation des dépenses (commentaire, refus motivé), validation des crédits et dettes, historique des décisions, paramètres (taux, catégories, plafonds, coupures, modes de paiement, permissions). Finance approuve ; la caisse exécute |
| Crédits & Dettes | Demandes en attente, crédits et dettes approuvés (avec échéance), remboursements reçus, échéances et impayés, historique. Un crédit n'est pas une recette |
| Dépenses | Saisies par la grande caisse, **approuvées par le directeur**, payées par la grande caisse ; salaires du mois depuis les bulletins de paie |
| Entreprises | Conventions, bons, relevé mensuel PDF facturé à l'entreprise, paiements à la grande caisse, créances |
| Tableaux de bord | Un par service + **tableau du directeur** (période, service, comparaison, alertes, décisions, évolution sur 12 mois) |
| Rapports | **Un seul module** : tableau de bord analytique par catégorie (vue générale, finances, caisses, activité, rendez-vous, laboratoire, pharmacie, hospitalisation, RH, départements, entreprises), filtres période et département, comparaison avec la période précédente, courbes, histogrammes et anneaux sur les données réelles ; une zone unique **Générer et exporter** qui produit **un PDF A4 consolidé** (logo, indicateurs, graphiques, tableaux, pagination). Chaque rôle ne voit que les catégories de son service ; **Rapports › Caisses** (lecture seule) : soldes des 3 caisses, recettes encaissées / dépenses payées, versements, factures, crédits et remboursements, journal consolidé, rapports journalier et mensuel, filtres période / caisse / utilisateur / catégorie / devise, export Excel (CSV) et PDF |
| Documents | **Bibliothèque centrale** (Paramètres → Documents, sous le profil) : chaque PDF généré est stocké une seule fois et **classé automatiquement selon sa nature** (Reçus de paiement, Factures, Ordonnances, Résultats de laboratoire, Rapports…) ; filtres département, auteur, période ; recherche ; dépôt manuel (format vérifié, doublons détectés) ; archivage ; les documents officiels ne sont jamais supprimés |
| Synchronisation | Chaque écriture alimente la file `SyncOutbox` dans la même transaction (préparation du serveur local ↔ en ligne) |

Rien n'est supprimé : paiements, mouvements de caisse et de stock, cahier, constantes, compléments sont **inaltérables**
(protégés par la base elle-même). Une erreur se corrige par une écriture inverse.

---

## 2. Démonstration en ligne (Vercel + Supabase)

### Comptes de démonstration — mot de passe commun : `Demo2026cmd`

| Identifiant | Rôle |
|---|---|
| `demo.dg` | Directeur général (tableau du directeur, approbations, taux de change) |
| `demo.admin` | Administrateur système (comptes, paramètres, **remise à zéro de la démo**) |
| `demo.accueil` | Réceptionniste (petite caisse réception) |
| `demo.medecin`, `demo.pediatre`, `demo.gyneco` | Médecins |
| `demo.labo` | Laborantine (et banque de sang) |
| `demo.pharmacie` | Pharmacien (petite caisse pharmacie) |
| `demo.caisse` | Caissière principale (grande caisse) |
| `demo.finance`, `demo.hospit`, `demo.infirmier`, `demo.secretaire`, `demo.rh` | Autres profils |

Toutes les données sont **fictives** : 26 patients avec 3 mois d'historique, 10 lits en 4 chambres, 30 médicaments avec lots,
15 analyses, 2 entreprises sous convention, caisses et dépenses sur 3 mois. Sur la page de connexion, un clic suffit pour entrer
avec chaque profil.

**Remettre la démo à zéro** (avant ou après une présentation) : se connecter en `demo.admin` → menu *Démonstration (remise à zéro)*.
Les opérations faites pendant la démo sont effacées et l'état d'origine est rechargé en quelques secondes ; les vrais comptes
administrateur sont conservés.

### Avant une présentation

1. **Réactiver la base Supabase** (offre gratuite : mise en pause après 7 jours sans activité) :
   supabase.com → votre projet → bouton **Restore project** / *Resume*. Attendre l'état « Active » (1 à 2 minutes).
2. **Ouvrir l'application** https://projet-cm-dipro.vercel.app quelques minutes avant, pour la « réveiller ».
3. Si un déploiement a échoué pendant la pause de Supabase : Vercel → projet → *Deployments* → ⋯ → **Redeploy**.

### Réglages Vercel (Settings → Environment Variables)

| Variable | Valeur |
|---|---|
| `POSTGRES_PRISMA_URL` / `POSTGRES_URL_NON_POOLING` | fournies automatiquement par l'intégration Supabase de Vercel |
| `STORAGE_DRIVER` | `database` (documents PDF et photos dans la base) |
| `CMDPRO_DEMO` | `1` sur l'instance de démonstration |
| `CMDPRO_ADMIN_USERNAME` / `CMDPRO_ADMIN_PASSWORD` | premier Super Administrateur réel (créé une seule fois, mot de passe à changer à la 1re connexion) |

La construction (`scripts/vercel-build.sh`) applique les migrations, les rôles, crée le premier administrateur s'il n'existe pas,
puis — en démo seulement — génère une fois les données du §13 et leur instantané.

---

## 3. Serveur local de la clinique (Docker Compose)

Le serveur local est la référence : le personnel y travaille par le réseau interne, **avec ou sans internet**.

```bash
# 1. Préparer la configuration (une fois)
cat > .env <<'FIN'
DB_PASSWORD=un-mot-de-passe-long-et-solide
CMDPRO_ADMIN_USERNAME=admin
CMDPRO_ADMIN_PASSWORD=Mot-de-passe-provisoire-2026
BACKUP_DIR=/media/disque-externe/cmdpro      # disque externe pour les sauvegardes
BACKUP_HOUR=02                               # heure de la sauvegarde nocturne
FIN

# 2. Démarrer (construit l'image, crée la base, applique les migrations)
docker compose up -d --build

# 3. Ouvrir http://adresse-du-serveur:3000 et se connecter avec CMDPRO_ADMIN_USERNAME
```

- Après une coupure de courant, tout **redémarre seul** ; chaque opération est une transaction : rien n'est enregistré à moitié.
- **Sauvegarde nocturne** automatique (service `sauvegarde`) : un fichier `cmdpro-AAAA-MM-JJ.dump` par nuit, gardé 30 jours ;
  la date de la dernière sauvegarde s'affiche sur le tableau de bord de l'administrateur.
- Sauvegarde immédiate : `docker compose exec sauvegarde bash /sauvegarde.sh`
- **Restaurer** une sauvegarde (base vide) :
  `docker compose exec -T db pg_restore -U cmdpro -d cmdpro --clean --if-exists < /chemin/cmdpro-AAAA-MM-JJ.dump`
- **Mise à jour** : sauvegarde d'abord, puis `git pull && docker compose up -d --build` (les migrations s'appliquent au démarrage).

### Installation sans Docker

Prérequis : Node.js 22, PostgreSQL 16.

```bash
cp .env.example .env            # renseigner DATABASE_URL ; STORAGE_DRIVER=database conseillé
npm ci
npm run db:migrate              # tables et protections
npm run db:seed                 # permissions, rôles, moyens de paiement
npm run admin:create            # premier Super Administrateur (questions)
npm run build && npm start      # http://adresse-du-serveur:3000
npm run backup                  # sauvegarde (à planifier chaque nuit, ex. cron)
```

---

## 4. Tests

```bash
npm run typecheck
npm test            # règles métier et droits : 147 tests, chaque fichier sur une base *_test vierge
npm run test:db     # protections de la base (inaltérabilité, contraintes)
npm run test:e2e    # parcours complets dans un vrai navigateur (ordinateur, tablette, téléphone, accessibilité)
```

Les scripts de test refusent toute base dont le nom ne se termine pas par `_test`.

---

## 5. Organisation du code

| Dossier | Contenu |
|---|---|
| `src/server/services/` | Règles métier, un fichier par module (contrôle des droits à chaque appel, transactions) |
| `src/app/(app)/` | Écrans et actions serveur |
| `src/components/` | Composants d'interface |
| `prisma/schema.prisma`, `prisma/migrations/` | Modèle de données et migrations versionnées (avec retour arrière `down.sql`) |
| `scripts/` | Construction, données de base, démonstration (`demo-cdc.ts`), sauvegarde, tests |
| `tests/services/`, `tests/e2e/` | Tests des règles métier et tests navigateur |
| `docs/` | Cahier des charges, plan, documents de phase, rapport final |

## 6. Points encore ouverts

- Envoi de la file de synchronisation vers le serveur en ligne (la file est alimentée ; le processus d'envoi reste à activer).
- Hébergeur de production en RDC (à choisir après avis juridique, Code du numérique 2023).
- Vrais services, tarifs, lits et produits de la clinique : à saisir à la place des données fictives.
- Les dépendances de l'outil de migration Prisma signalent des alertes de sécurité (outil utilisé seulement au déploiement) ;
  leur correction demande une mise à jour majeure de Prisma, à planifier.
