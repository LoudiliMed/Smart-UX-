# SmartUX-AI — Prototype SIH SILLAGE

**Projet CRIStAL × Centrale Lille** · Prototype de recherche UX · 2026

SmartUX-AI est un prototype explorant des interfaces augmentées par l'IA pour **SILLAGE**, le système d'information hospitalier utilisé dans les établissements de santé français. Il adresse trois défis HCI :

1. **Saisie en langage naturel** — remplacer les formulaires par du texte libre médical. Principe : *le LLM extrait, le code décide*. Un modèle local (Ministral 3 8B via Ollama) découpe la phrase en ordres ; du code déterministe et testé normalise, contrôle (allergies, interactions, doses, dosages commercialisés) et ne pose que les questions nécessaires.
2. **Contrôle d'accès sécurisé** — authentification multi-méthodes (reconnaissance faciale, badge RFID, mot de passe), jetons JWT, droits par niveau d'accès appliqués côté serveur.
3. **Gestion des actes et ordres** — suivi des prescriptions, ordonnances et demandes d'actes au format PDF.
4. **Doctor AI** — assistant clinique qui répond sur l'ensemble des patients en citant ses sources, réponses vérifiées par le serveur.

---

## Nouveautés de la v2 (merge « smart UX push de gab »)

Cette version remplace le moteur de saisie v1 et ajoute une IA locale vérifiable. Elle renforce aussi la sécurité. Tout le travail déjà présent sur `main` est conservé : adaptateurs SIH (local, FHIR), déploiement Render, base SQL, panneaux Dossier et Paramètres, préférences d'affichage.

> **Installer la nouvelle version :** [INSTALLATION.md](INSTALLATION.md) donne les prérequis, l'installation d'Ollama et de Ministral, la configuration et le dépannage.

### En un coup d'œil

| | v1 (avant) | v2 (ce merge) |
|---|---|---|
| Modèle de langage | Groq dans le cloud, ou `sillage-nlp` (Llama 3.2 3B fine-tuné) | **Ministral 3 8B en local** via Ollama ; Groq reste possible pour les machines sans carte graphique |
| Saisie en langage naturel | Un seul ordre par phrase, JSON réparé à la main, questions fixes en cases à cocher | **Plusieurs ordres par phrase**, sortie garantie par un schéma, questions **seulement si une information manque** |
| Contrôles | Interactions recherchées par le LLM | Moteur **déterministe** : allergies, interactions, dose maximale, dosage commercialisé, médicament hors livret |
| Résultat | Liste de champs | **Ordonnance rédigée**, nom du principe actif en premier |
| Doctor AI | Patient affiché uniquement, réponses non vérifiées | **Tous les patients** (selon les droits), **sources citées et vérifiées** par le serveur |
| PDF | Un PDF par prescription | **Une ordonnance** (médicaments) et **une demande d'examens et d'actes**, au format médical |
| Connexion | Comparaison des visages et des mots de passe dans le navigateur, données dans le `localStorage` | Tout est **décidé côté serveur**, jetons JWT, aucune donnée patient dans le navigateur |

### 1. Write out : saisie en langage naturel refaite

Principe : **le LLM extrait, le code décide**. Le modèle se contente de découper la phrase et d'en recopier des extraits mot pour mot. Tout le reste est fait par du code testé, dans `src/nlp/`.

| Étape | Fichier | Rôle |
|---|---|---|
| Filtre d'intention | `filtre.js` | Reconnaît une salutation, une question ou une demande sans détail (« je veux faire une prescription ») et y répond par un guidage. Le cas v1 où « Veux » devenait un patient est corrigé. |
| Extraction | `schema.js` (appelé par `server/nlp/extraction.js`) | Ministral reçoit un schéma JSON imposé et 7 exemples, à température 0. Une phrase peut contenir plusieurs ordres : prescrire, arrêter, modifier, examen, transfert, allergie. |
| Ancrage | `pipeline.js`, `texte.js` | Une valeur introuvable dans la phrase (exacte, à une faute près, ou équivalente) est **rejetée** : le modèle ne peut rien inventer. |
| Normalisation | `normalisation.js` | Lit la dose, la fréquence, la durée, la voie, le début, la priorité, le côté et le service. La durée peut être en jours, semaines, mois ou heures. |
| Référentiel | `resolution.js`, `referentiel.js` | Retrouve le patient (homonymes → question) et le médicament (fautes tolérées, forme choisie selon la voie, médicament hors livret trouvé dans la base nationale). |
| Complétude | `completude.js` | Vérifie les champs obligatoires de chaque ordre. Un traitement « si besoin » n'a pas de durée obligatoire ; un examen d'un membre doit préciser le côté. |
| Contrôles | `completude.js`, `src/ai/interactions.js` | Allergies (par classe), interactions (y compris entre deux médicaments de la même phrase), dose maximale sur 24 h selon le poids, dosage inexistant, voie inhabituelle, médicament hors livret. |
| Questions | `questions.js` | Les informations manquantes sont regroupées en 0 à 2 questions. On répond en texte libre ; des boutons ne sont proposés que si la liste est complète (côté, voies, homonymes, dosages commercialisés). |
| Rédaction | `redaction.js` | Les ordres sont rédigés comme sur une ordonnance, avec les éléments manquants signalés dans le texte. |
| Validation | `POST /api/nlp/v2/valider` | Le serveur **recalcule tout** avant d'enregistrer : 409 si l'ordonnance est incomplète ou si une alerte critique n'a pas été confirmée. Prescrire exige le niveau d'accès 4. |

L'**analyse IA du dossier** de la v1 est conservée (`/api/nlp/v2/analyse-ia`), en format court : elle se lance une fois l'ordonnance complète, donne au plus 2 alertes d'une phrase (environ 3 s) et s'affiche sous les lignes. Les patients sont pseudonymisés. C'est un complément **non bloquant** : sa gravité est plafonnée à « À vérifier », seules les règles peuvent bloquer l'enregistrement.

**Cases « à préciser » modifiables** : on peut taper directement dans une case orange (dose, fréquence, durée, voie, côté…) puis Entrée, sans réécrire de phrase ni appeler le modèle. Raccourcis : « 10 » en durée donne 10 jours, « 2 » en fréquence donne 2 fois par jour, « 75 » en dose donne 75 mg si le médicament n'existe qu'en mg. La case dose propose les dosages commercialisés.

### 2. Base publique des médicaments (nouveau)

`npm run bdpm` télécharge la Base de données publique des médicaments (ANSM, Licence Ouverte Etalab 2.0) et en tire un référentiel local d'environ 13 500 spécialités, dans `data/bdpm/` (non versionné).

Il permet de :
- reconnaître un médicament absent du livret ;
- signaler un dosage qui n'est pas commercialisé ;
- proposer les dosages qui existent.

Sans ce fichier, l'application fonctionne avec le seul livret de l'établissement.

### 3. Doctor AI : local, complet, vérifié

- **Contexte complet** : à chaque question, le serveur construit le dossier de **tous les patients** (`src/ai/dossier.js`) : observations, constantes, imagerie, prescriptions, avec les noms des prescripteurs. Il est filtré selon le niveau d'accès : le niveau 1 ne voit que l'identité, le niveau 2 ne voit pas l'imagerie.
- **Sources citées** : chaque information porte un identifiant (`[P1]`, `[OBS-3]`, `[RX-12]`…). Dans l'interface, ces identifiants sont cliquables et affichent l'extrait d'origine.
- **Vérification par le serveur** (`src/ai/verification.js`) : les sources citées doivent exister. Les chiffres et dates doivent figurer dans ces sources ; les écarts, sommes et durées écoulées sont recalculés. Ce qui n'est pas confirmé est affiché dans un encadré **« À vérifier »**.
- **Confidentialité** : en local, les noms restent sur la machine. Avec Groq, les identités sont masquées (`H-{id}`) dans le dossier, la question et l'historique ; le serveur remet les noms dans la réponse.
- **Interface** : réponse affichée au fur et à mesure (SSE), suggestions de questions, bouton « Nouvelle conversation », historique conservé quand on change de patient.

### 4. Documents PDF

Les prescriptions validées en même temps sont regroupées en **deux documents au plus** (`src/utils/pdf.js`) :
- une **ordonnance** pour les médicaments ;
- une **demande d'examens et d'actes**.

Chaque document comporte un en-tête, un encadré patient avec ses allergies, des lignes numérotées, une signature et la mention « prototype, patients fictifs ». Ils sont disponibles depuis Write out et depuis l'onglet Actes & Ordres. Les mentions inutiles de la v1 (confiance NLP, phrase d'origine) ont disparu.

### 5. Sécurité

- **Jetons** : jeton d'accès JWT de 15 min, renouvelé sans intervention grâce à un cookie httpOnly de 7 jours. Ce cookie est haché en base et change à chaque renouvellement. **Toutes les routes `/api` sont protégées.**
- **Mots de passe** : hachés en scrypt et comparés en temps constant. L'indice « admin/admin » n'est plus affiché à l'écran.
- **Reconnaissance faciale** : le navigateur calcule l'empreinte du visage, mais **la comparaison se fait sur le serveur** (`/api/auth/visage`) et les empreintes enregistrées ne lui sont jamais renvoyées. On ne peut enregistrer que **son propre visage** (l'administrateur peut tout gérer).
- **Prescriptions** : le prescripteur est pris dans le jeton, plus dans la requête. La modification n'accepte qu'une liste fermée de champs.
- **Navigateur** : plus de prescriptions ni d'empreintes de visage dans le `localStorage`. **Aucun dossier patient dans le JavaScript du site** : tout est demandé au serveur après la connexion.
- **Droits** : chaque route vérifie le droit nécessaire (`server/droits.js`). L'équipe soignante (niveau 3) valide un acte ; seul un prescripteur (niveau 4) crée ou annule.
- **Journal des accès** : qui, quoi, quel patient, quand, accepté ou refusé (`server/journal.js`). Visible au niveau 5 dans Paramètres, sans route pour le modifier.
- **Essais de connexion** : 5 échecs par compte, puis 15 min d'attente.
- **Badge simulé** : il ouvre une session sans mot de passe, il est donc **éteint en production** (`BADGE_SIMULE=1` pour une démonstration).
- Déconnexion automatique après 15 min d'inactivité.

### 6. Ce qui a été retiré

| Retiré | Remplacé par |
|---|---|
| `src/components/nlp/NLPBot.jsx` | `src/components/nlp/WriteOut.jsx` |
| `src/components/alerts/AlertSystem.jsx` (interactions vérifiées par le LLM) | `src/ai/interactions.js` (moteur local) et contrôles de `src/nlp/completude.js` |
| `src/utils/nlp.js` (`autoCorrect`, `parseDelay`…) | Pipeline `src/nlp/` |
| Routes `POST /api/claude` et `/api/claude-stream` | `/api/nlp/v2`, `/api/nlp/v2/analyse-ia`, `/api/nlp/v2/valider`, `/api/doctor-ai` |
| `parseWithClaude`, `callAIChat` (`src/api/client.js`) | `analyserNLP`, `analyseIA`, `validerNLP` |
| Dépendance `bcryptjs` | `crypto.scrypt` (intégré à Node) |

Le dossier `finetune/` (modèle `sillage-nlp`) est **conservé comme historique**.

### 7. À faire en récupérant cette version

1. **Le modèle par défaut est désormais Ollama**, et non plus Groq.
   - **En local avec une carte graphique** : lancer `ollama pull ministral-3:8b` une fois (environ 6 Go).
   - **Pour rester sur Groq** : ajouter `LLM_BACKEND=groq` dans votre `.env`. La seule `GROQ_API_KEY` ne suffit plus.
2. **Render** : `render.yaml` définit désormais `LLM_BACKEND=groq`, `JWT_SECRET` (généré automatiquement) et `NODE_ENV=production`. Si le service n'a pas été créé à partir du Blueprint, ajoutez ces variables à la main dans le tableau de bord Render.
3. **Nouvelles variables** (toutes décrites dans `.env.example`) : `LLM_BACKEND`, `LLM_MODEL`, `OLLAMA_URL`, `LLM_NUM_CTX`, `JWT_SECRET`, `CORS_ORIGIN`, `BADGE_SIMULE`.
4. **Base des médicaments** : lancer `npm run bdpm` (recommandé).
5. **Code en cours** sur `BioBot.jsx`, `src/api/client.js` ou `server.js` : ces fichiers changent beaucoup avec la nouvelle connexion. Pensez à rebaser votre travail.
6. **Ancienne base SQLite** : les colonnes ajoutées à `prescriptions` (`fois_par_jour`, `nb_jours`, `echeance`, `indication_clinique`, `urgence`, `prescripteur_id`) sont créées automatiquement au démarrage.

### 8. Tests et évaluation

| | Contenu | Résultat |
|---|---|---|
| `npm test` | 159 tests unitaires (pipeline, contrôles, Doctor AI, pseudonymes, interactions, interface du chat) | **159/159** |
| `npm run test:api` | 9 tests du serveur : droits, connexion, journal, noms masqués vers Groq (sans réseau ni clé) | **9/9** |
| `node server/nlp/evaluation.js` | 35 phrases de prescription, avec le modèle | **35/35** en local, environ 3,4 s par phrase |
| `npm run banc` | 297 cas difficiles : règles, phrases, dialogues, jeu de contrôle, Doctor AI ([mode d'emploi](smartux-ai/server/banc/README.md)) | **295/297**, aucune erreur grave ; les 2 écarts restants sont signalés « À vérifier » à l'écran |
| `node server/doctor/evaluation-doctor.js` | 14 questions Doctor AI, dont 4 pièges (patient inexistant, information absente…) | **12/14**, pièges **4/4** |

### Limites connues

- **Groq, offre gratuite** : environ 8 000 jetons par minute. Sur la démo en ligne, des requêtes très rapprochées peuvent être refusées quelques secondes.
- **Plus de mode démo sans clé** : en ligne, il faut une `GROQ_API_KEY`.
- **jsPDF** est encore chargé depuis un CDN, donc l'export PDF demande une connexion.
- **Sans carte graphique**, Ministral fonctionne mais lentement : préférer Groq, avec des données fictives uniquement.
- **Avec Groq, Write out envoie la phrase telle quelle**, nom du patient compris (Doctor AI et l'analyse IA, eux, masquent les identités) : données fictives uniquement.
- **Le journal des accès est dans la base SQLite** : sur l'offre gratuite de Render, il est effacé avec elle à chaque redémarrage.
- Les libellés des questions et les doses maximales sont à **faire valider par un clinicien**.

---

## Démo en ligne

Application déployée sur Render (plan gratuit) : **https://smartux-ai.onrender.com**

> Le plan gratuit met le service en veille après 15 min d'inactivité : le premier chargement peut prendre **~50 secondes** (réveil du serveur). Les chargements suivants sont instantanés.

En ligne, il n'y a pas d'Ollama : le serveur utilise Groq (`LLM_BACKEND=groq`, clé `GROQ_API_KEY`). Données **fictives uniquement** dans ce mode ; Doctor AI y pseudonymise les identités. `GET /api/health` indique le moteur utilisé.

Identifiants de test (écran « Mot de passe ») :

| Identifiant | Mot de passe | Rôle |
|-------------|--------------|------|
| `martin`    | `sophie2024` | Médecin — Cardiologie (accès 4) |
| `simon`     | `pierre2024` | Infirmier — Urgences (accès 3) |
| `admin`     | `admin`      | Super Administrateur (accès 5) |

## Déploiement Render

Un seul Web Service gratuit sert à la fois l'API Express et le build React (`render.yaml` à la racine du dépôt).

1. Pousser le dépôt sur GitHub.
2. Sur [dashboard.render.com](https://dashboard.render.com) : **New > Blueprint**.
3. Sélectionner le dépôt : Render lit `render.yaml` (`rootDir: smartux-ai`, build `npm install && npm run build`, start `node server.js`).
4. Renseigner la variable `GROQ_API_KEY` (clé `gsk_...` de [console.groq.com](https://console.groq.com)) : sans elle, le Write out et Doctor AI sont indisponibles. `JWT_SECRET` est généré par le Blueprint.
5. Lancer le déploiement, puis ouvrir l'URL `https://<nom>.onrender.com`.

Note : le disque du plan gratuit est éphémère — la base SQLite (prescriptions) est réinitialisée à chaque redéploiement ou réveil.

---

## Prérequis

> **Guide d'installation pas à pas** (prérequis, configuration, vérification, dépannage) : [INSTALLATION.md](INSTALLATION.md)

- [Node.js](https://nodejs.org/) v22
- [Ollama](https://ollama.com/download) avec le modèle Ministral 3 8B (~6 Go ; une carte graphique de 8 Go est conseillée) :
  ```bash
  ollama pull ministral-3:8b
  ```
- *Ou*, sans GPU : un compte [Groq](https://console.groq.com) (gratuit), avec des données fictives uniquement

---

## Installation & lancement

### 1. Cloner le dépôt

```bash
git clone https://github.com/LoudiliMed/Smart-UX-.git
cd Smart-UX-/smartux-ai
```

### 2. Installer les dépendances

```bash
npm install
```

### 3. Configurer l'environnement

```bash
cp .env.example .env
```

Par défaut (`LLM_BACKEND=ollama`), rien d'autre n'est à renseigner : le modèle tourne en local et les données ne quittent pas la machine. Pour utiliser Groq à la place : `LLM_BACKEND=groq` et `GROQ_API_KEY=gsk_...` ([console.groq.com](https://console.groq.com) → **API Keys**). Toutes les variables sont décrites dans `.env.example`.

> Le fichier `.env` est ignoré par git et ne sera jamais publié.

### 3 bis. (Recommandé) Construire la base publique des médicaments

```bash
npm run bdpm
```

Télécharge la [Base de données publique des médicaments](https://base-donnees-publique.medicaments.gouv.fr) (ANSM / ministère de la Santé, Licence Ouverte) et en construit un référentiel local de ~13 500 spécialités commercialisées (`data/bdpm/`, non versionné). Il permet de reconnaître les médicaments hors livret, d'alerter sur un dosage qui n'existe pas et de proposer les dosages commercialisés. Sans lui, seul le livret de `src/database.js` est utilisé.

### 4. Lancer l'application

L'application nécessite **deux terminaux en parallèle** — à relancer à chaque session :

```bash
# Terminal 1 — Backend Express (port 3001)
node server.js

# Terminal 2 — Frontend React (port 3000)
npm start
```

Ouvrir [http://localhost:3000](http://localhost:3000) dans le navigateur. Le champ `"proxy"` de `smartux-ai/package.json` relaie les appels `/api/*` vers le backend (port 3001) : pas de problème CORS, et le front utilise des URLs relatives.

Le flux NLP passe entièrement par le serveur, qui garde le prompt et les contrôles :

```
React (port 3000) → POST /api/nlp/v2 (port 3001) → Ollama (ministral-3:8b, local)  ← ou Groq si LLM_BACKEND=groq
                                                 → règles : normalisation, référentiel, complétude, alertes
```

La toute première requête prend 10 à 15 s (chargement du modèle en mémoire) ; ensuite l'extraction répond en ~2 s.

---

## Connexion

L'application démarre sur un écran d'authentification avec trois méthodes disponibles :

| Méthode | Fonctionnement |
|---------|----------------|
| Reconnaissance faciale | face-api.js calcule un descripteur du visage dans le navigateur ; **la comparaison aux visages enrôlés se fait sur le serveur** (les gabarits ne quittent jamais le serveur). Enrôlement après authentification par mot de passe, pour son propre visage uniquement. |
| Badge RFID | Lecture de badge simulée (prototype, sans lecteur) — allumée en développement, **éteinte en production** sauf `BADGE_SIMULE=1` |
| Mot de passe | Identifiant + mot de passe, vérifiés côté serveur (haché en scrypt) |

Chaque méthode délivre un jeton JWT (15 min, renouvelé en silence grâce à un cookie httpOnly de 7 jours). Toutes les routes `/api` sont protégées, et le contenu envoyé aux modèles est filtré selon le niveau d'accès. Déconnexion automatique après 15 min d'inactivité.

### Comptes disponibles

| Identifiant | Mot de passe | Rôle | Niveau d'accès |
|-------------|-------------|------|----------------|
| martin | `sophie2024` | Médecin — Cardiologie | 4 — accès clinique complet |
| dubois | `laurent2024` | Médecin — Neurologie | 4 — accès clinique complet |
| bernard | `isa2024` | Chirurgien | 4 — accès clinique complet |
| leroy | `karim2024` | Anesthésiste-Réanimateur | 4 — accès clinique complet |
| moreau | `celine2024` | Cadre de Santé | 3 — accès opérationnel |
| simon | `pierre2024` | IDE — Urgences | 3 — accès opérationnel |
| rousseau | `marc2024` | Biologiste Médical | 3 — accès opérationnel |
| petit | `amina2024` | Radiologue | 3 — accès opérationnel |
| admin | `admin` | Super Administrateur | 5 — tous les droits |

---

## Fonctionnalités

### Write out — Saisie NLP

L'onglet principal permet de saisir une instruction médicale en français libre.

**Exemples de phrases** — plusieurs ordres peuvent tenir dans une seule phrase :

```
Pour Mme Nguyen : Doliprane 1g et Advil 400mg trois fois par jour pendant 5 jours, et Mopral 20mg le matin
Pour M. Dupont : arrêter le Lasilix, Triatec 5mg le matin pendant 30 jours et radio thoracique de contrôle
Lovenox et Kardégic pour M. Tremblay pendant 10 jours
Transfert de M. Tremblay en réanimation, priorité haute
```

**Principe : le LLM extrait, le code décide** (`src/nlp/`) :

1. **Filtre d'intention** — une salutation, une question (« quelle est la dose max… ? », renvoyée vers Doctor AI) ou une demande sans détail (« je veux faire une prescription ») reçoit une réponse adaptée ; aucune ligne n'est fabriquée.
2. **Extraction** — le modèle découpe la phrase en ordres (prescrire, arrêter, modifier, examen, transfert, allergie) sous contrainte de schéma JSON et ne recopie que des extraits de la phrase.
3. **Ancrage** — toute valeur absente de la phrase est rejetée : le modèle ne peut pas inventer une dose.
4. **Normalisation et référentiel** — « 1g » → 1000 mg, « toutes les 6h » → 4 prises/jour ; patient retrouvé (homonymes signalés), médicament résolu dans la bonne forme selon la voie (« paracétamol en IV » → Perfalgan).
5. **Complétude** — seules les informations manquantes sont demandées, regroupées (au plus une ou deux questions). Réponses libres : des boutons ne sont proposés que lorsque la liste est exhaustive (voies possibles, côté, homonymes, dosages commercialisés).
6. **Ordonnance** — chaque ordre est rédigé comme un prescripteur l'écrirait (DCI en premier), puis validé par le médecin ; le serveur recalcule tout avant d'enregistrer.

Banc d'évaluation : `node server/nlp/evaluation.js` (35 phrases annotées, autre modèle : `--modele qwen3.5:4b`).

**Autocomplete** : suggestions en cours de frappe depuis la base de données (noms de patients, médicaments, gabarits de phrases). Navigation clavier : Tab pour accepter, ↑↓ pour l'historique, Entrée pour soumettre.

**Saisie vocale** : bouton microphone pour dicter en français (Web Speech API, `fr-FR`).

### Système d'alertes

Deux étages, sur l'ordonnance entière :

- **Règles déterministes** (bloquantes si CRITIQUE) : allergies (y compris par classe, ex. pénicilline), interactions (`src/ai/interactions.js`, 18 groupes, 22 règles ANSM), y compris entre médicaments de la même phrase, dose maximale journalière, dosage commercialisé inexistant, médicament hors livret, doublon avec un traitement en cours.
- **Analyse IA du dossier** (non bloquante, étiquetée) : le modèle relit le dossier pour signaler ce que les règles ne voient pas (grossesse, terrain, notes cliniques).

Une alerte CRITIQUE exige une confirmation explicite du prescripteur avant l'enregistrement.

### Actes & Ordres

Vue Kanban de toutes les prescriptions enregistrées, réparties en quatre sections :

| Section | Couleur | Condition |
|---------|---------|-----------|
| Expirent dans moins de 30 min | Ambre | Échéance dans < 30 min |
| Tâches urgentes | Rouge | Priorité URGENTE ou STAT |
| Tâches à faire | Ambre | En attente, non urgent |
| Historique | Gris | Validé ou annulé |
| ↳ Délai dépassé | Rouge | Traité après l'échéance |
| ↳ Dans les délais | Vert | Traité avant l'échéance |

Chaque carte affiche le délai restant en temps réel et les actions **Valider** / **Annuler**. L'export PDF produit, pour toute la prescription, une **ordonnance** (médicaments) et/ou une **demande d'examens et d'actes**, au format médical (prescripteur, patient et allergies, lignes numérotées, signature).

### Sous-onglets

| Sous-onglet | Contenu |
|-------------|---------|
| **Dossier** | Accordéon patients — démographie, allergies, prescriptions enregistrées |
| **Observations** | Notes cliniques par catégorie + constantes vitales |
| **Imagerie** | Examens d'imagerie filtrables par statut |
| **Paramètres** | Profil utilisateur, permissions accordées, préférences d'affichage, journal des accès (niveau 5) |

### Doctor AI — Chatbot médical

Bouton **Doctor AI** dans la barre de navigation → tiroir latéral droit (streaming SSE).

À chaque question, le serveur donne au modèle le **dossier complet de tous les patients** (identité, allergies, toutes les notes, constantes, imagerie, prescriptions), filtré selon les droits de l'utilisateur. Chaque information citée porte sa source (`[OBS-3]`, `[CST-12]`…), affichée en pastille cliquable. **Le serveur vérifie** que chaque chiffre de la réponse figure bien dans la source citée : ce qui n'est pas confirmé est signalé « À vérifier ». Une information absente du dossier est déclarée « non renseignée », jamais devinée.

Banc d'évaluation : `node server/doctor/evaluation-doctor.js` (14 questions dont 4 pièges).

Le niveau de détail des réponses s'adapte au rôle de l'utilisateur connecté :

| Niveau | Rôles | Contenu |
|--------|-------|---------|
| 4–5 | Médecin, Chirurgien, Radiologue | Hypothèses diagnostiques, interactions, pronostic |
| 3 | Infirmier, Pharmacien, Cadre | Médicaments, posologies, protocoles de soins |
| 2 | Aide-Soignant, Interne | État général, instructions immédiates |
| 1 | Agent d'Accueil | Chambre, service, rendez-vous uniquement |

---

## Architecture

### Structure du projet

```
Smart-UX-/
├── README.md                      — Ce fichier
├── render.yaml                    — Blueprint Render (déploiement)
├── sillage_database.sql           — Schéma SQL complet (SQLite/PostgreSQL)
└── smartux-ai/
    ├── server.js                  — Backend Express — auth JWT, SQLite REST, routes IA
    ├── .env.example               — Toutes les variables d'environnement, commentées
    ├── server/
    │   ├── nlp/extraction.js      — Appels au modèle (Ollama ou Groq), contexte commun
    │   ├── nlp/evaluation.js      — Banc du Write out (35 phrases annotées)
    │   ├── doctor/evaluation-doctor.js — Banc de Doctor AI (14 questions dont 4 pièges)
    │   ├── referentiel/construire-bdpm.js — Construction du référentiel (npm run bdpm)
    │   ├── droits.js              — exiger("PAT_…") : contrôle du droit, route par route
    │   ├── journal.js             — Journal des accès
    │   ├── limiteur.js            — Limite des essais de connexion
    │   ├── tests/api.test.js      — Tests du serveur (npm run test:api)
    │   └── adapters/              — Adaptateur SIH : local (database.js) ou FHIR R4
    ├── finetune/                  — Extracteur v1 fine-tuné (Llama 3.2 3B, QLoRA) — historique
    ├── data/bdpm/                 — Base publique des médicaments (générée, non versionnée)
    ├── src/
    │   ├── SmartUX_AI_Bots.jsx    — Composant racine — auth gate + layout + état partagé
    │   ├── database.js            — Données statiques (patients, staff, médicaments…) — serveur uniquement
    │   ├── nlp/                   — Write out : le LLM extrait, le code décide
    │   │   ├── schema.js          — Schéma JSON et prompt d'extraction
    │   │   ├── filtre.js          — Intention : ordres, demande sans détail, question, hors sujet
    │   │   ├── pipeline.js        — Ancrage, analyse, réponses aux questions, lignes en base
    │   │   ├── normalisation.js   — Doses, fréquences, durées, voies…
    │   │   ├── resolution.js      — Patients (homonymes) et médicaments (forme selon la voie)
    │   │   ├── referentiel.js     — Base publique des médicaments (dosages, hors livret)
    │   │   ├── completude.js      — Champs obligatoires et contrôles de sécurité
    │   │   ├── questions.js       — Questions regroupées
    │   │   └── redaction.js       — Ordres rédigés en langage de prescription
    │   ├── ai/
    │   │   ├── interactions.js    — Moteur d'interactions déterministe (règles ANSM)
    │   │   ├── prompts.js         — Prompts système (Doctor AI, analyse IA)
    │   │   ├── dossier.js         — Dossier complet sourcé, filtré par les droits
    │   │   ├── pseudonymes.js     — Noms ↔ H-{id} pour un modèle distant
    │   │   └── verification.js    — Vérification des réponses de Doctor AI
    │   ├── api/client.js          — Requêtes HTTP authentifiées (renouvellement du jeton)
    │   ├── hooks/useDossiers.js   — Dossiers patients demandés au serveur
    │   ├── utils/
    │   │   ├── pdf.js             — Ordonnance et demande d'actes (jsPDF)
    │   │   └── faceRecognition.js — face-api.js : descripteur du visage
    │   ├── components/
    │   │   ├── auth/BioBot.jsx    — Visage / badge / mot de passe
    │   │   ├── nlp/WriteOut.jsx   — Saisie, ordonnance, questions, validation
    │   │   ├── chat/ChatPanel.jsx — Doctor AI : streaming, sources, « à vérifier »
    │   │   ├── rx/RxTab.jsx       — Actes & Ordres
    │   │   ├── panels/            — Dossier, Observations, Imagerie, Paramètres
    │   │   └── ui/                — Atomes réutilisables (AutocompleteInput avec dictée…)
    │   └── __tests__/             — nlpV2, doctorAI, interactions, ChatPanel, buildDossierContext
    └── public/                    — dont models/ (poids face-api.js)
```

### Deux processus requis

| Processus | Port | Rôle |
|-----------|------|------|
| `server.js` (Express) | 3001 | API authentifiée, modèle de langage (Ollama ou Groq), persistance SQLite |
| `src/` (React CRA) | 3000 | Interface utilisateur complète |

### API Backend

| Méthode | Route | Description |
|---------|-------|-------------|
| POST | `/api/auth` | Connexion par mot de passe → jeton JWT + cookie de renouvellement |
| POST | `/api/auth/visage` | Connexion par visage (comparaison côté serveur) |
| POST | `/api/login/simulate` | Badge simulé (prototype) — éteint en production sauf `BADGE_SIMULE=1` |
| POST | `/api/refresh` · `/api/logout` | Renouvellement du jeton · déconnexion |
| GET · POST · DELETE | `/api/faces` | Enrôlement facial (son propre visage, ou admin) — jamais les gabarits |
| GET · POST | `/api/prescriptions` | Lister (niveau 2) · créer (niveau 4 ; numéro, date et prescripteur fixés par le serveur) |
| PATCH | `/api/prescriptions/:id` | Valider (niveau 3) · annuler, changer l'ordre (niveau 4) |
| POST | `/api/nlp/v2` | Write out : nouvelle phrase ou réponse à une question |
| POST | `/api/nlp/v2/analyse-ia` | Analyse IA du dossier pour l'ordonnance en cours |
| POST | `/api/nlp/v2/valider` | Validation : tout est recalculé, puis enregistré |
| POST | `/api/doctor-ai` | Doctor AI — SSE, sources et vérification en fin de flux |
| GET | `/api/patients` · `/api/patients/:id` · `/api/medicaments` | Adaptateur SIH (local ou FHIR R4) — seules les parties autorisées sont renvoyées |
| GET | `/api/journal` | Journal des accès (niveau 5, lecture seule) |
| GET | `/api/health` | Sonde (modèle de langage, badge simulé allumé ou non) — publique |

Toutes les routes, sauf l'authentification et `/api/health`, exigent un jeton **et le droit correspondant** (`src/constants/droits.js`).

### Données statiques — `src/database.js`

Toutes les données de démonstration sont des tableaux JavaScript statiques exportés depuis ce seul fichier. **Seul le serveur le lit** : un composant React ne doit jamais l'importer, sinon les dossiers partent dans le navigateur (un test le vérifie).

| Export | Contenu |
|--------|---------|
| `DB_PATIENTS` | 6 patients (IPP, nom, naissance, groupe sanguin, chambre, service) |
| `DB_STAFF` | 16 membres du personnel (rôle, niveau d'accès 1–5) — les mots de passe sont hachés côté serveur |
| `DB_MEDICAMENTS` | 45 médicaments (DCI, forme, dosage, voie, catégorie) |
| `DB_OBSERVATIONS` | Notes cliniques par patient |
| `DB_CONSTANTES` | Constantes vitales par patient |
| `DB_IMAGERIE` | Examens d'imagerie par patient |
| `KNOWN_ALLERGIES` | Allergies connues par `patient_id` |
| `TYPO_CORRECTIONS` | Corrections orthographiques médicales pour `autoCorrect()` |

### Modules clés pour les contributeurs

| Fichier | Ce qu'il faut savoir |
|---------|---------------------|
| `src/nlp/` | Write out : règles de normalisation, complétude, questions, rédaction — tout est testé dans `nlpV2.test.js` |
| `src/nlp/schema.js` | Prompt et exemples donnés au modèle d'extraction |
| `server/nlp/cas-evaluation.js` | Phrases annotées du banc d'évaluation — à enrichir |
| `src/ai/prompts.js` | Prompts de Doctor AI et de l'analyse IA |
| `src/ai/dossier.js` | Ce que Doctor AI voit (et ce que chaque niveau d'accès peut voir) |
| `src/constants/droits.js` | Droits par niveau d'accès : une seule liste pour le serveur et l'interface |
| `src/constants/theme.js` | Changer toute la palette de couleurs en un seul endroit |
| `.env` | Changer de modèle : `LLM_MODEL` (Ollama) ou `LLM_BACKEND=groq` + `GROQ_MODEL` |

---

## Base de données SQL (`sillage_database.sql`)

Schéma complet **compatible SQLite et PostgreSQL**.

### Base patients

| Table | Description |
|-------|-------------|
| `patients` | Identité patient : IPP, NIR/INS, démographie, consentement, assurance, médecin traitant |
| `hospitalizations` | Séjours : unité, lit, dates, type d'admission, équipe soignante |
| `diagnoses` | Diagnostics codés ICD-10 par séjour (principal, associé, complication) |
| `allergies` | Allergies aux substances avec sévérité et type de réaction |
| `medications` | Prescriptions en cours : médicament, dose, voie, fréquence, prescripteur |
| `vitals` | Signes vitaux répétés (FC, TA, température, SpO₂, douleur, IMC…) |
| `lab_results` | Résultats biologiques codés LOINC avec plages de référence et statut de validation |
| `medical_notes` | Notes cliniques libres, comptes-rendus de sortie, extraits NLP |
| `imaging` | Examens de radiologie (modalité, région, référence PACS, compte-rendu radiologue) |
| `surgical_acts` | Actes chirurgicaux codés CCAM avec chirurgien, anesthésiste et détails bloc |

### Base personnel

| Table | Description |
|-------|-------------|
| `staff` | Dossier complet du personnel : identité, rôle, service, contrat, enrôlement biométrique, identifiants SILLAGE, mot de passe |
| `roles` | 15 rôles de Super Administrateur (niveau 5) à Agent d'Accueil (niveau 1) |
| `permissions` | 20 permissions atomiques réparties en 4 catégories : PATIENT, STAFF, SYSTEM, BILLING |
| `role_permissions` | Liaison rôle ↔ permissions (many-to-many) |
| `departments` | 12 services hospitaliers (Cardiologie, Urgences, Réanimation, Maternité…) |
| `wards` | Unités physiques avec capacité et type (USI, Chirurgie, Maternité…) |
| `staff_shifts` | Planning des gardes par membre du personnel et unité |
| `staff_access_log` | Journal d'audit : chaque connexion, accès patient, utilisation biométrique |

### Référentiel médicaments

| Table | Description |
|-------|-------------|
| `medicaments` | 61 médicaments hospitaliers français réels (Vidal/HAS) — DCI, forme, dosage, voie, code ATC, catégorie thérapeutique, contre-indications, catégorie grossesse |

### Table prescriptions

| Table | Description |
|-------|-------------|
| `prescriptions` | Ordonnances détaillées avec métadonnées NLP : phrase originale (`nlp_raw_text`), JSON extrait, niveau de confiance, champs auto-remplis, workflow de validation, champ `echeance` pour les délais impartis |

### Vues SQL

- `v_active_patients` — patients hospitalisés avec unité et médecin référent
- `v_staff_summary` — personnel avec libellé de rôle, niveau d'accès, service
- `v_staff_permissions` — permissions à plat par membre actif
- `v_prescriptions` — prescriptions enrichies avec nom patient, médicament et prescripteur

---

## Commandes utiles

```bash
node server.js                              # Démarrer le backend
npm start                                   # Démarrer le frontend
npm run build                               # Build de production
npm test                                    # Tests en mode watch
npm test -- --watchAll=false                # Tests en mode CI
npm test -- --testPathPattern=nlpV2         # Un seul fichier de test
npm run test:api                            # Tests du serveur (droits, journal, connexion)
npm run bdpm                                # Construire la base publique des médicaments
node server/nlp/evaluation.js               # Banc du Write out (--modele <nom> pour comparer)
node server/doctor/evaluation-doctor.js     # Banc de Doctor AI
npm run banc                                # Banc d'essai difficile, 297 cas (server/banc/README.md)

sqlite3 smartux-ai/sillage.db               # Explorer la base directement
sqlite3 sillage_new.db < sillage_database.sql  # Réinitialiser depuis le schéma SQL
```

---

## Données de référence

| Entité | Nombre |
|--------|--------|
| Patients | 6 (avec dossiers cliniques complets) |
| Personnel | 16 (dont 1 compte admin) |
| Rôles | 15 |
| Permissions | 20 |
| Services | 12 |
| Unités | 10 |
| Médicaments de référence | 61 médicaments réels |

---

## Design tokens

Définis dans `src/constants/theme.js` — modifier ce seul fichier change la palette entière.

| Token | Valeur | Usage |
|-------|--------|-------|
| `ACCENT` | `#0F4C75` | Bleu principal — en-têtes, actions clés |
| `ACCENT2` | `#E91E8C` | Rose — biométrie, badges, highlights IA |
| `BG` | `#F0F4F8` | Fond de l'application |
| `CARD` | `#FFFFFF` | Fonds de cartes et panneaux |
| `MUTED` | `#6B7280` | Texte secondaire |
| `GREEN` | `#10B981` | Succès, validé, dans les délais |
| `AMBER` | `#F59E0B` | Attention, à faire, délai proche |
| `RED` | `#EF4444` | Urgent, refus, allergie, délai dépassé |
| Police | DM Sans + Space Mono | Corps + mono/code |

---

## Sécurité & contraintes

- **Le LLM extrait, le code décide** — toute valeur absente de la phrase saisie est rejetée ; les contrôles de sécurité sont des règles déterministes, recalculées par le serveur à la validation
- **Réponses de Doctor AI vérifiées** — chaque chiffre doit figurer dans la source citée, sinon il est signalé « À vérifier » ; une information absente est déclarée « non renseignée »
- **Données** — en local (Ollama), rien ne quitte la machine ; avec Groq, données fictives uniquement et identités pseudonymisées (`H-{id}`) dans Doctor AI ; l'analyse IA du dossier est toujours pseudonymisée
- **Droits appliqués côté serveur** — toutes les routes exigent un jeton ; le contexte envoyé aux modèles est filtré par niveau d'accès ; prescrire exige le niveau 4
- **Biométrie** — comparaison des visages sur le serveur, gabarits jamais envoyés au navigateur, enrôlement limité à son propre visage. Pas de détection du vivant : une photo peut tromper la caméra
- **L'IA ne pose pas de diagnostic** — hypothèses uniquement, à vérifier par le clinicien
- **Prototype de recherche** — non certifié pour usage clinique réel (une aide à la prescription relève du marquage CE dispositif médical)

---

## Dépannage

**Le Write out ou Doctor AI affichent une erreur**
- Vérifier que `node server.js` tourne (Terminal 1) et qu'Ollama est lancé : `ollama list` doit afficher `ministral-3:8b`
- Avec Groq : vérifier `LLM_BACKEND=groq` et la clé `GROQ_API_KEY` sur [console.groq.com](https://console.groq.com)

**La première analyse est lente (10 à 15 s)**
- Normal : Ollama charge le modèle en mémoire. Pour accélérer la génération sur une carte de 8 Go : variables d'environnement Ollama `OLLAMA_FLASH_ATTENTION=1` et `OLLAMA_KV_CACHE_TYPE=q8_0`, puis redémarrer Ollama

**La page ne s'affiche pas**
- Vérifier que `npm start` tourne (Terminal 2)
- Ouvrir [http://localhost:3000](http://localhost:3000)

**Les prescriptions ne persistent pas**
- `sillage.db` est créé automatiquement au premier démarrage de `node server.js`
- Ne pas supprimer ce fichier entre les sessions

---

## Contribuer

Le code source est organisé en modules indépendants pour faciliter les contributions :

- **Ajouter une fonctionnalité UI** → créer un composant dans `src/components/` et l'importer dans `SmartUX_AI_Bots.jsx`
- **Modifier les prompts IA** → `src/nlp/schema.js` (extraction) ou `src/ai/prompts.js` (Doctor AI, analyse IA)
- **Ajouter un médicament ou un patient de démo** → éditer `src/database.js` uniquement
- **Changer le modèle LLM** → `LLM_MODEL` dans `.env`, puis relancer les deux bancs d'évaluation pour comparer
- **Changer l'URL du backend** → modifier `API_BASE` dans `src/api/client.js`
- **Écrire un test** → ajouter un fichier `*.test.js` dans `src/__tests__/` (Jest + React Testing Library)

---

*Prototype — CRIStAL × Centrale Lille · Recherche UX 2026*
