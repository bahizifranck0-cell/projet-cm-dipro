# CMDI Pro — Cahier des charges pour Claude Code

> **À lire en premier, Claude Code.**
>
> 1. Ce projet a **déjà été commencé** dans une autre conversation (logos, structure, premiers fichiers). **Ne recommence pas de zéro.** Commence par explorer le dépôt existant : structure, logos et charte, code déjà écrit, schéma de base de données s'il existe.
> 2. Compare ce qui existe avec ce cahier des charges. Fais-moi un court bilan : ce qui est déjà conforme, ce qui manque, ce qui contredit ce document. Propose ensuite un plan de travail par étapes **avant** de modifier quoi que ce soit.
> 3. Garde les logos, le nom et la charte visuelle déjà en place. Les captures du dossier `captures/` sont des **inspirations** (informations à gérer, disposition des écrans), pas des modèles à copier à l'identique.
> 4. La priorité est le **back-end** : solide, interconnecté entre les modules, code clair, testé, commenté en français.
> 5. En cas de contradiction entre le code existant et ce document, **ce document fait foi**. Signale-moi la contradiction.
> 6. Si une règle te semble ambiguë, demande-moi plutôt que d'inventer.

---

## 1. Intention

CMDI Pro est une clinique qui fonctionne déjà, en République démocratique du Congo. Aujourd'hui, presque tout est sur papier et seul le comptable utilise Excel. Chaque service garde ses propres traces, sans lien entre elles.

Le système doit **centraliser toutes les informations** et **relier les services** :
- une ordonnance écrite par le médecin apparaît à la pharmacie ;
- une analyse demandée apparaît au laboratoire, et le résultat revient au médecin ;
- chaque acte payant arrive à la bonne caisse ;
- tout ce qui arrive à un patient s'inscrit dans son **cahier** (historique chronologique).

Le système est utilisé **uniquement par le personnel** de la clinique. Les patients n'y ont pas accès.

Le développeur et administrateur système est le propriétaire du projet. Il maintiendra le code seul : le code doit rester simple à comprendre.

## 2. Objectifs, hors-périmètre, échecs à éviter

**Objectifs**
- Un seul endroit pour toutes les informations des patients, partagé par tous les services.
- Des modules reliés : réception, médecin, laboratoire (et banque de sang), pharmacie, hospitalisation (lits), caisses et comptabilité, direction, administration.
- Le cahier du patient : historique complet, classé par date, consultable en tapant le nom.
- Un tableau de bord adapté à chaque rôle, et un tableau de bord central pour le directeur.
- Des rapports exportables en PDF.
- À terme : un travail qui continue sans internet, avec synchronisation automatique vers un serveur en ligne (voir §4).

**Hors périmètre pour l'instant** (le code doit permettre de les ajouter plus tard sans tout réécrire)
- Tout espace patient (portail, application patient, rendez-vous en ligne).
- Le rôle Infirmier.
- Les assurances privées (hors conventions d'entreprise), la télémédecine, l'imagerie (DICOM).
- Les rapports fiscaux.
- La ressaisie des anciens dossiers papier : les dossiers se créent au fil des visites.

**Échecs à éviter, même si « ça marche »**
- Une coupure d'internet qui bloque la clinique (en production).
- Une information saisie qui disparaît.
- Un membre du personnel qui voit ou modifie ce qui ne le concerne pas.
- Un cahier du patient incomplet, ou modifiable après coup sans trace.
- Un code trop compliqué pour être maintenu par une seule personne.
- De vraies données de patients sur l'hébergement gratuit de démonstration.

## 3. Contraintes

| Contrainte | Conséquence |
| --- | --- |
| Internet instable à la clinique | En production, le personnel travaille sur un serveur local ; le serveur en ligne n'est jamais indispensable. |
| Courant instable | Géré hors logiciel (groupe, batteries). Le logiciel doit survivre à un arrêt brutal : transactions atomiques, redémarrage automatique. |
| Données de santé en RDC | Le Code du numérique (ordonnance-loi n° 23/010 du 13 mars 2023) encadre les données personnelles et prévoit leur hébergement en RDC. L'hébergeur de production sera choisi plus tard, après avis juridique. |
| Un seul développeur | TypeScript partout, outils gratuits et répandus, structure simple et documentée. |
| Démo à coût nul | Phase 1 sur des offres gratuites, données fictives uniquement. |
| Personnel peu habitué à l'informatique | Messages d'erreur clairs, en français. |

Interface et messages en **français**. Montants en **USD et CDF**.

## 4. Architecture

**Phase 1 (démonstration, à construire maintenant)** : l'application tourne en ligne.
- Base PostgreSQL sur **Supabase** (offre Free : 500 Mo ; le projet se met en pause après une semaine sans activité, il faut le réactiver d'un clic avant une présentation).
- Back-end + écrans sur **Render** (offre Free : le service s'endort après 15 minutes sans visite et met environ une minute à se réveiller ; ouvrir l'application quelques minutes avant une présentation).
- Supabase sert **uniquement de base PostgreSQL** : ne pas utiliser Supabase Auth, Storage ou les fonctions propres à Supabase. On doit pouvoir changer d'hébergeur en changeant seulement la chaîne de connexion.

**Phases suivantes (à préparer dans le code dès maintenant, sans l'activer)** : serveur local de référence + copie en ligne.
- Le serveur local, dans la clinique, est la référence. Le personnel y travaille par le réseau interne, avec ou sans internet.
- Chaque écriture enregistre, **dans la même transaction**, une ligne dans une file d'envoi (`sync_outbox`).
- Quand internet répond, un processus envoie la file dans l'ordre, par paquets, et marque chaque ligne une fois confirmée. Un envoi interrompu est repris ; renvoyer une ligne n'a aucun effet (identifiants UUID).
- Les modifications faites en ligne redescendent vers le local par le même mécanisme.
- Conflits : les enregistrements « en ajout seulement » (cahier, paiements, mouvements de caisse et de stock, résultats) ne peuvent pas entrer en conflit. Pour les fiches modifiables, la version locale l'emporte et l'autre est gardée dans `sync_conflict` pour vérification par l'administrateur.
- Déploiement local avec **Docker Compose** ; sauvegarde nocturne sur disque externe.

**Ce qu'il faut faire dès la phase 1 pour préparer la synchro** : identifiants UUID partout, colonnes `created_at`, `updated_at`, `created_by`, `origin` sur toutes les tables, table `sync_outbox` alimentée par les écritures (même si rien ne l'envoie encore).

## 5. Choix techniques

| Brique | Choix |
| --- | --- |
| Langage | TypeScript, mode strict |
| Back-end | Node.js LTS + NestJS (un module NestJS par service de la clinique) |
| Base de données | PostgreSQL |
| Accès aux données | Prisma (schéma + migrations versionnées) |
| Validation | Zod, messages d'erreur en français |
| Connexion | Mots de passe hachés (argon2), jetons de session de courte durée, droits vérifiés côté serveur à chaque requête |
| Tests | Vitest + base PostgreSQL de test |
| Écrans | React + Vite |
| Documentation API | OpenAPI (Swagger) générée automatiquement |
| Qualité | ESLint + Prettier |

> Si le projet existant utilise déjà d'autres outils (par exemple Express au lieu de NestJS), **signale-le-moi avant de changer** : on décidera ensemble s'il vaut mieux garder l'existant.

**Règles d'écriture du code**
- Un dossier par module (`patients`, `appointments`, `consultations`, `prescriptions`, `pharmacy`, `laboratory`, `blood-bank`, `beds`, `billing`, `cash`, `companies`, `timeline`, `dashboards`, `reports`, `notifications`, `users`, `sync`).
- Chaque module : contrôleur (requêtes) → service (règles métier) → accès aux données.
- Les règles métier se testent sans écran.
- Toute action qui touche plusieurs tables (ex. délivrance + stock + facture + cahier) se fait dans **une seule transaction**.
- Noms de code en anglais ; commentaires, messages et interface en français.
- Montants stockés en **entiers (centimes)** avec leur devise, jamais en nombres à virgule.
- Aucune donnée financière, médicale ou de stock n'est supprimée : on corrige par une écriture inverse ou un complément.

## 6. Rôles et droits d'accès

Chaque membre du personnel a un compte personnel et un ou plusieurs rôles. Le back-end vérifie les droits à chaque requête.

| Rôle | Peut faire | Ne voit pas |
| --- | --- | --- |
| Directeur général (propriétaire) | Tableau de bord central, tous les rapports, approbation de toutes les dépenses, autorisation de sortie sans paiement, mise à jour du taux de change, lecture de tous les modules | — |
| Administrateur système | Comptes et rôles, services, tarifs, paramètres, journal des actions, synchronisation, sauvegardes, remise à zéro des données de démo | Notes médicales détaillées |
| Réception (+ petite caisse réception) | Créer et rechercher les patients, rendez-vous, encaissement de la consultation et des frais de séjour, admissions et sorties, attribution des lits, enregistrement des bons de convention | Diagnostics, notes médicales, résultats |
| Médecin | Consultations, constantes, diagnostics, ordonnances, demandes d'analyses, lecture des résultats, demande d'hospitalisation, cahier complet de ses patients | Comptabilité détaillée |
| Laboratoire | Analyses demandées, prélèvement, saisie des résultats, signalement « critique », banque de sang | Diagnostics et notes du médecin |
| Pharmacie (+ petite caisse pharmacie) | Stock, entrées de lots, ordonnances à délivrer, délivrance, encaissement des médicaments | Diagnostic détaillé (masqué) |
| Caissière principale / comptable (grande caisse) | Grande caisse, réception des versements des petites caisses, enregistrement des dépenses (dont salaires), livres de caisse, valeur du stock, documents comptables, exports | Notes médicales, résultats |

Le rôle Infirmier viendra plus tard : ajouter un rôle ne doit pas obliger à modifier les autres modules.

## 7. Modules et règles métier

**Parcours d'un patient**
1. La réception trouve ou crée le patient (recherche par nom, téléphone ou numéro de dossier) et crée un rendez-vous ou une visite directe.
2. Le patient **paie la consultation d'avance** à la petite caisse réception (ou présente un bon de convention d'entreprise). Sans paiement ou bon, le médecin ne peut pas ouvrir la consultation.
3. Le médecin ouvre la consultation : constantes, diagnostic, notes.
4. Depuis la consultation, il crée une ordonnance (→ pharmacie), une demande d'analyse (→ laboratoire), et peut demander une hospitalisation (→ réception, lits).
5. Chaque acte payant (analyse, soins, nuits) s'ajoute à la facture ouverte de la visite ou du séjour. Les médicaments se paient à la pharmacie, à la délivrance.
6. Le résultat d'analyse revient au médecin ; un résultat « critique » lui envoie une alerte.
7. **Sortie** : refusée par le système tant que la facture n'est pas soldée, sauf autorisation du directeur ou prise en charge par une entreprise sous convention.

**Règles par module**
- **Patients** : numéro de dossier unique automatique ; alerte de doublon (même nom + même date de naissance) ; jamais supprimé, seulement archivé ; allergies et groupe sanguin.
- **Rendez-vous** : En attente → Confirmé → Terminé, ou Annulé ; pas deux rendez-vous du même médecin sur le même créneau.
- **Consultations** : une fois clôturée, ne se modifie plus ; on ajoute un complément daté et signé.
- **Ordonnances** : lignes (médicament, dosage, fréquence, durée, instructions) ; En attente → Délivrée (totale ou partielle) ou Annulée.
- **Pharmacie** : stock par lot (numéro, quantité, péremption, prix d'achat, prix de vente) ; délivrance en retirant d'abord les lots qui périment en premier ; alertes de stock minimum et de péremption sous 30 jours ; mouvements de stock jamais effacés.
- **Laboratoire** : catalogue (nom, catégorie, prix, valeurs de référence) ; Demandée → Prélevée → Résultat saisi → Validée ; résultat Normal, Anormal ou Critique.
- **Banque de sang** : poches par groupe sanguin avec péremption ; entrées et sorties tracées vers un patient.
- **Lits** : rangés par chambre ; statut Libre ou Occupé ; prix par nuit selon la chambre ; une admission occupe un lit, une sortie le libère et facture les nuits.
- **Facturation** : une facture par visite ou par séjour, paiements partiels possibles, reçu imprimable, numérotation continue ; facture payée non modifiable, correction par avoir.
- **Notifications** : nouvelle ordonnance, nouvelle analyse, résultat critique, stock bas, lit libéré, dépense à approuver, demande de sortie sans paiement.

## 8. Paiements, caisses et conventions d'entreprise

**Les trois caisses**

| Caisse | Tenue par | Reçoit | Sort |
| --- | --- | --- | --- |
| Petite caisse réception | Réceptionniste | Consultations, frais de séjour et de soins | Versements à la grande caisse |
| Petite caisse pharmacie | Pharmacien | Ventes de médicaments | Versements à la grande caisse |
| Grande caisse | Caissière principale / comptable | Versements des petites caisses, paiements des entreprises sous convention, autres recettes | Dépenses approuvées, dont les salaires |

- Les petites caisses ne paient aucune dépense : elles encaissent, puis versent à la grande caisse à chaque clôture quotidienne. La comptable confirme chaque versement à la réception de l'argent.
- Chaque caisse : ouverture, clôture quotidienne avec comptage, écart enregistré et signalé au directeur, livre de caisse.
- Solde = solde d'ouverture + entrées − sorties, calculé en continu et **par devise**.
- Aucun mouvement de caisse n'est supprimé ; une erreur se corrige par un mouvement inverse.

**Dépenses**
- Seule la caissière principale enregistre une dépense (motif, catégorie, bénéficiaire, montant, devise, numéro de pièce justificative).
- **Toute dépense doit être approuvée par le directeur** avant d'être payée. Le solde de la grande caisse ne baisse qu'au paiement.
- Les salaires et toutes les dépenses liées au personnel sont des dépenses de la grande caisse, avec leur catégorie.

**Sortie sans paiement**
- Le directeur peut autoriser un patient (fréquent ou reconnu) à sortir sans payer. L'autorisation est nominative, motivée, tracée dans le cahier. Le montant reste une **dette** du patient, visible à la grande caisse et au tableau de bord du directeur.

**Modes de paiement et devises**
- Espèces (le plus courant) et mobile money (Airtel Money et autres réseaux), avec la référence de transaction.
- USD et CDF. Le directeur saisit le taux de change ; chaque taux est daté ; chaque paiement garde le taux du moment.

**Conventions d'entreprise**
- Une entreprise partenaire a une convention pour ses employés.
- Le patient présente un bon de prise en charge ; la réception enregistre l'entreprise et le numéro du bon. Le patient ne paie rien.
- Les frais sont facturés à l'entreprise. Relevé mensuel PDF par entreprise (patients, dates, montants).
- La grande caisse enregistre les paiements des entreprises ; le tableau de bord montre ce que chaque entreprise doit encore.

## 9. Le cahier du patient

Le cahier est un fil chronologique, **du plus récent au plus ancien**, de tout ce qui est arrivé au patient. On l'ouvre en tapant son nom (voir l'esprit de la capture `17-reception-billing-cahier-paiements.png`, mais pour tous les types d'événements, pas seulement les paiements).

- **Contenu** : rendez-vous, consultations et diagnostics, constantes, ordonnances, délivrances, analyses et résultats, transfusions, admissions, changements de lit, sorties, factures, paiements, autorisations de sortie sans paiement, prises en charge par convention.
- **Remplissage automatique** : chaque fois qu'un module enregistre une action sur un patient, le back-end ajoute une entrée au cahier **dans la même transaction**. Personne ne l'écrit à la main.
- **Chaque entrée** : date et heure, type, résumé d'une ligne, auteur et rôle, service, lien vers le détail.
- **Règles** : une entrée ne se modifie ni ne se supprime (une correction ajoute une entrée qui renvoie à l'ancienne) ; filtres par période et par type ; regroupement par visite ; chaque rôle ne voit que les entrées autorisées (la caisse voit les paiements, pas les diagnostics) ; résumé en haut (identité, âge, groupe sanguin, allergies, dernière visite, solde à payer) ; impression et export PDF.

## 10. Tableaux de bord

Chaque utilisateur arrive sur le tableau de bord de son service, construit **uniquement** avec les données que son rôle peut voir.

| Service | Ce qu'il affiche |
| --- | --- |
| Réception | Rendez-vous du jour par statut, patients en salle d'attente, nouveaux patients, lits libres et occupés, petite caisse réception (encaissé aujourd'hui, solde, à verser) |
| Médecin | Ses rendez-vous du jour, consultations à terminer, résultats reçus (critiques en premier), ses patients hospitalisés, ordonnances écrites |
| Laboratoire | Analyses en attente, réalisées aujourd'hui, résultats critiques, banque de sang par groupe et poches qui périment |
| Pharmacie | Ordonnances à délivrer, stock bas, lots qui périment sous 30 jours, ventes du jour, petite caisse pharmacie (solde, à verser) |
| Grande caisse / comptabilité | Solde d'ouverture, entrées du jour par mode et par devise, versements reçus, dépenses (en attente et payées), solde actuel, historique, impayés, créances des entreprises, valeur du stock |
| Administrateur système | Comptes actifs, état de la synchronisation, dernière sauvegarde, conflits à vérifier |
| Directeur général | Tableau de bord central (ci-dessous) + demandes en attente de sa décision (dépenses, sorties sans paiement) |

**Tableau de bord du directeur général** — filtrable par période et par service, avec comparaison à la période précédente :
- **Finances** : recettes du jour, de la semaine, du mois ; recettes par service ; dépenses ; résultat (recettes − dépenses) ; solde de chaque caisse ; impayés des patients ; créances des entreprises ; écarts de caisse.
- **Activité** : patients reçus (nouveaux et anciens), patients présents en ce moment, consultations par médecin, analyses, ordonnances, admissions et sorties, taux d'occupation des lits.
- **Stocks** : valeur du stock de médicaments, ruptures, péremptions, banque de sang.
- **Alertes** : résultats critiques, ruptures, écarts de caisse, dépenses à approuver, synchronisation en retard.
- **Évolution** : graphiques des recettes, des dépenses et du nombre de patients sur 12 mois.

## 11. Rapports PDF

Générés par le serveur (donc aussi hors ligne en production), avec en-tête et logo CMDI Pro, période, date de génération et nom de l'auteur. Chaque rôle n'exporte que les rapports de son service ; le directeur les exporte tous. Les mêmes données sont exportables en CSV pour Excel.

- Rapport de caisse journalier (clôture), pour chaque caisse
- Livre de caisse sur une période (grande caisse)
- Rapport financier mensuel : recettes par service, dépenses par catégorie, résultat
- Rapport d'activité : patients, consultations par médecin, analyses, admissions
- Rapport de pharmacie : état et valeur du stock, mouvements, péremptions
- Rapport de laboratoire : analyses par catégorie, résultats critiques
- Rapport d'occupation des lits
- Relevé mensuel par entreprise sous convention
- Cahier d'un patient sur une période

## 12. Modèle de données (aperçu)

Toutes les tables : identifiant UUID, `created_at`, `updated_at`, `created_by`, `origin` (local / en ligne).

| Domaine | Tables principales |
| --- | --- |
| Personnel et accès | `staff`, `role`, `staff_role`, `department`, `session` |
| Patients | `patient`, `patient_allergy` |
| Cahier | `patient_timeline_entry` (type, résumé, référence vers l'objet d'origine, auteur, date) |
| Rendez-vous et soins | `appointment`, `visit`, `consultation`, `vital_signs` |
| Ordonnances | `prescription`, `prescription_item` |
| Pharmacie | `medicine`, `medicine_batch`, `stock_movement`, `dispensation`, `dispensation_item` |
| Laboratoire | `lab_test_catalog`, `lab_order`, `lab_result` |
| Banque de sang | `blood_unit`, `blood_movement` |
| Hospitalisation | `room`, `bed`, `admission`, `bed_assignment` |
| Facturation | `tariff`, `invoice`, `invoice_line`, `payment`, `credit_note`, `exit_authorization` |
| Caisses | `cash_register`, `cash_session`, `cash_movement`, `cash_transfer`, `expense`, `expense_category`, `exchange_rate` |
| Conventions | `company`, `company_agreement`, `coverage_voucher` |
| Système | `audit_log`, `notification`, `sync_outbox`, `sync_state`, `sync_conflict` |

## 13. Données de démonstration (toutes fictives)

Un script de remplissage (`seed`) crée tout, pour que chaque écran soit rempli et que chaque opération puisse être montrée en direct le jour de la présentation. Un bouton réservé à l'administrateur remet les données de démo à zéro.

| Élément | Données |
| --- | --- |
| Lits | **10 lits en 4 chambres** : Chambre 1 (1 lit, privée), Chambre 2 (2 lits), Chambre 3 (3 lits), Chambre 4 (4 lits). Quelques lits occupés. Prix par nuit différent selon la chambre. |
| Personnel | Un compte par rôle : directeur, administrateur, réceptionniste, 3 médecins, laborantin, pharmacien, caissière principale. Mots de passe de démo documentés dans le README. |
| Patients | 20 à 30 patients avec un historique sur 3 mois (consultations, analyses, ordonnances, paiements, une hospitalisation ou deux) |
| Services et tarifs | Consultation générale, pédiatrie, gynécologie, laboratoire, pharmacie, hospitalisation, avec prix fictifs en USD et CDF |
| Pharmacie | 30 médicaments courants avec lots, dont quelques-uns en stock bas ou proches de la péremption |
| Laboratoire | 15 analyses courantes avec valeurs de référence |
| Caisses | Mouvements sur 3 mois ; dépenses (loyer, salaires, fournitures) approuvées et en attente |
| Conventions | 2 entreprises fictives avec quelques employés soignés |
| Taux de change | Un taux fictif saisi par le directeur |

## 14. Ordre de travail proposé

1. Bilan de l'existant et plan (voir l'encadré en haut).
2. Schéma de base de données complet (Prisma) + migrations + seed de démo.
3. Authentification, rôles et droits (avec tests).
4. Patients + cahier (le cahier est alimenté par tous les modules suivants).
5. Rendez-vous, visites, consultations.
6. Facturation + petites caisses + règle « consultation payée d'avance » + blocage de sortie.
7. Ordonnances + pharmacie (stock par lot, délivrance, encaissement).
8. Laboratoire + banque de sang.
9. Lits et hospitalisation.
10. Grande caisse, versements, dépenses avec approbation, taux de change, conventions d'entreprise.
11. Tableaux de bord par rôle + tableau de bord du directeur.
12. Rapports PDF et exports CSV.
13. `sync_outbox` alimentée (préparation de la synchro).
14. Déploiement de la démo sur Supabase + Render, avec un README qui explique comment réactiver le projet Supabase et réveiller Render avant une présentation.

À chaque étape : tests des règles métier et des droits, puis une courte démonstration de ce qui marche.

## 15. Points restant ouverts (pas bloquants)

- Vrais services, tarifs et lits : à fournir plus tard ; utiliser les données fictives en attendant.
- Hébergeur de production : à choisir après avis juridique sur l'hébergement en RDC.
- Rôle Infirmier et rapports fiscaux : plus tard.

## Annexe — Captures d'inspiration (dossier `captures/`)

| Fichier | Ce qu'il montre |
| --- | --- |
| `01-billing-inspiration-medibook.png` | Historique des paiements et factures (inspiration pour le cahier et les reçus) |
| `02-medecin-tous-les-patients.png` | Liste de tous les patients (âge, sexe, téléphone, groupe sanguin, statut) |
| `03-medecin-tableau-de-bord.png` | Tableau de bord du médecin |
| `04-medecin-mes-rendez-vous.png` | Rendez-vous du médecin avec actions Confirmer / Terminer / Annuler |
| `05-medecin-mes-patients.png`, `06-medecin-mes-patients-2.png` | Patients suivis par le médecin |
| `07-medecin-rediger-ordonnance.png` | Formulaire d'ordonnance avec plusieurs médicaments |
| `08-laboratoire-tableau-de-bord.png` | Tableau de bord du laboratoire |
| `09-laboratoire-analyses.png` | Liste des analyses demandées |
| `10-laboratoire-formulaire-resultat.png` | Saisie d'un résultat (Normal / Anormal / Critique) |
| `11-laboratoire-resultats.png` | Résultats à saisir |
| `12-pharmacie-tableau-de-bord.png` | Tableau de bord de la pharmacie (stock bas, péremptions) |
| `13-pharmacie-inventaire.png` | Inventaire des médicaments par lot |
| `14-pharmacie-ordonnances.png` | Ordonnances à délivrer (diagnostic masqué) |
| `15-reception-rendez-vous.png` | Tous les rendez-vous avec tarifs |
| `16-reception-gestion-des-lits.png` | Gestion des lits par chambre |
| `17-reception-billing-cahier-paiements.png` | Historique des paiements d'un patient |

Les prix en roupies (₹) des captures ne s'appliquent pas : utiliser USD et CDF.
