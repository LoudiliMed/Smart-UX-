# Installer et lancer SILLAGE · Smart UX (v2)

Guide pas à pas pour faire tourner l'application sur son poste. Compter **20 à 30 minutes** la première fois, surtout pour télécharger le modèle de langage.

> Le [README](README.md) présente le projet en détail (fonctionnalités, architecture, API).

---

## 1. Prérequis

### Logiciels

| Outil | Version | À quoi il sert | Vérifier |
|---|---|---|---|
| [Node.js](https://nodejs.org/) | **22 LTS** conseillée (testé aussi en 24) | Serveur Express et application React | `node --version` |
| npm | fourni avec Node.js | Installation des dépendances | `npm --version` |
| [Ollama](https://ollama.com/download) | **version récente** (testé en 0.40) | Fait tourner le modèle de langage en local | `ollama --version` |
| Git | toute version | Récupérer le code | `git --version` |
| Navigateur | Chrome ou Edge conseillés | Interface ; dictée vocale et caméra | — |

### Machine

| | Minimum | Conseillé |
|---|---|---|
| Mémoire vive | 16 Go | 16 Go et plus |
| Carte graphique | aucune (lent : plusieurs dizaines de secondes par phrase) | **8 Go de mémoire vidéo** (NVIDIA) ou Mac Apple Silicon (M1 et plus) : environ 3 s par phrase |
| Espace disque | ~7 Go | ~7 Go : modèle ~6 Go, dépendances ~450 Mo, base des médicaments ~10 Mo |
| Réseau | pour l'installation | Ensuite, seul l'export PDF charge une bibliothèque en ligne (jsPDF) |

**Pas de carte graphique ?** Utiliser Groq (modèle dans le cloud, gratuit) à la place d'Ollama : voir l'[étape 4](#4-configurer-optionnel). Ce mode est réservé aux **données fictives**.

### Ports utilisés

- **3000** : interface React
- **3001** : serveur Express (API)
- **11434** : Ollama

Les trois doivent être libres.

---

## 2. Installer le modèle de langage (une seule fois)

1. Installer Ollama depuis [ollama.com/download](https://ollama.com/download).
2. Télécharger Ministral 3 8B (environ 6 Go) :

   ```bash
   ollama pull ministral-3:8b
   ```

3. Vérifier qu'il apparaît dans la liste :

   ```bash
   ollama list
   ```

Ollama doit rester lancé en arrière-plan. Sur Windows et Mac, l'application démarre toute seule ; sur Linux, il faut lancer `ollama serve`.

**Recommandé avec une carte de 8 Go** : définir ces deux variables d'environnement, puis redémarrer Ollama. Les réponses arrivent plus vite et la mémoire est mieux utilisée.

```bash
# Windows (PowerShell)
setx OLLAMA_FLASH_ATTENTION 1
setx OLLAMA_KV_CACHE_TYPE q8_0
```

```bash
# Mac / Linux (à ajouter dans ~/.bashrc ou ~/.zshrc)
export OLLAMA_FLASH_ATTENTION=1
export OLLAMA_KV_CACHE_TYPE=q8_0
```

---

## 3. Récupérer le code et installer les dépendances

Avec Git :

```bash
git clone https://github.com/LoudiliMed/Smart-UX-.git
cd Smart-UX-/smartux-ai
npm install
```

Ou depuis l'archive `.zip` : la décompresser, puis ouvrir un terminal dans le dossier `smartux-ai` et lancer `npm install`.

Un avertissement `EBADENGINE` avec une version de Node différente de 22 est sans conséquence.

---

## 4. Configurer (optionnel)

**Aucun fichier `.env` n'est nécessaire en local** : par défaut, l'application utilise Ollama sur `localhost:11434` avec `ministral-3:8b`.

Pour changer un réglage, partir du modèle fourni :

```bash
cp .env.example .env
```

| Variable | Défaut | Rôle |
|---|---|---|
| `LLM_BACKEND` | `ollama` | `ollama` (local, les données ne quittent pas la machine) ou `groq` (cloud) |
| `LLM_MODEL` | `ministral-3:8b` | Modèle Ollama utilisé |
| `OLLAMA_URL` | `http://localhost:11434` | Adresse d'Ollama |
| `LLM_NUM_CTX` | `8192` | Taille de la fenêtre de contexte |
| `GROQ_API_KEY` | — | Obligatoire si `LLM_BACKEND=groq` |
| `GROQ_MODEL` | `openai/gpt-oss-120b` | Modèle Groq |
| `JWT_SECRET` | valeur de développement ; aléatoire en production | **À définir** sur un déploiement public, sinon chaque redémarrage ferme les sessions |
| `BADGE_SIMULE` | allumé en développement, éteint en production | `1` pour l'allumer, `0` pour l'éteindre |

**Mode Groq (sans carte graphique)** :

1. Créer une clé gratuite sur [console.groq.com](https://console.groq.com), rubrique **API Keys**.
2. Dans `.env`, écrire `LLM_BACKEND=groq` et `GROQ_API_KEY=` suivi de la clé.

L'offre gratuite limite le débit (environ 8 000 jetons par minute) : des requêtes très rapprochées peuvent être refusées quelques secondes.

> Le fichier `.env` est ignoré par git. **Ne jamais le publier** : il peut contenir une clé personnelle.

---

## 5. Construire la base des médicaments (recommandé, une seule fois)

```bash
npm run bdpm
```

Cette commande télécharge la [Base de données publique des médicaments](https://base-donnees-publique.medicaments.gouv.fr) (ANSM, Licence Ouverte, ~10 Mo) et en tire un référentiel local d'environ 13 500 spécialités, dans `data/bdpm/`.

Elle permet de :
- reconnaître les médicaments absents du livret ;
- signaler un dosage qui n'existe pas ;
- proposer les dosages commercialisés.

Sans elle, l'application fonctionne avec le seul livret de l'établissement. À relancer de temps en temps pour mettre la base à jour.

---

## 6. Lancer l'application

Ouvrir **deux terminaux** dans le dossier `smartux-ai` :

```bash
# Terminal 1 — serveur (port 3001)
node server.js
```

```bash
# Terminal 2 — interface (port 3000)
npm start
```

Le navigateur s'ouvre sur [http://localhost:3000](http://localhost:3000).

**Première phrase plus lente** : Ollama charge le modèle en mémoire, ce qui prend 10 à 30 s. Les phrases suivantes vont beaucoup plus vite.

---

## 7. Se connecter et vérifier

1. Se connecter avec l'un des comptes de démonstration listés dans le README (section **Connexion → Comptes disponibles**), par mot de passe ou par badge simulé.
2. Ouvrir l'onglet **Paramètres** : la ligne « Modèle LLM » doit indiquer `ministral-3:8b — local (Ollama)`, ou le modèle Groq.
3. Dans **Write out**, taper par exemple :

   > Doliprane 1 g toutes les 6 h pendant 3 jours pour M. Dupont

   Une ordonnance rédigée doit s'afficher, ou une question s'il manque une information.
4. Ouvrir **Doctor AI** et poser une question sur un patient : la réponse cite ses sources et affiche « ✓ Vérifié ».

**Reconnaissance faciale** : elle nécessite une webcam et l'autorisation de la caméra dans le navigateur. On enregistre son visage après s'être connecté par mot de passe ; seul son propre visage peut être enregistré.

---

## 8. Tests et bancs d'évaluation (optionnel)

```bash
npm test -- --watchAll=false
```

```bash
npm run test:api
```

```bash
node server/nlp/evaluation.js
```

```bash
node server/doctor/evaluation-doctor.js
```

| Commande | Contenu | Résultat attendu |
|---|---|---|
| `npm test` | 159 tests unitaires, sans modèle | 159 réussis |
| `npm run test:api` | 9 tests du serveur, sans modèle | 9 réussis |
| `evaluation.js` | 35 phrases de prescription, Ollama lancé | 35 réussies en local |
| `evaluation-doctor.js` | 14 questions Doctor AI, dont 4 pièges | 12 réussies, pièges 4/4 |

---

## 9. Dépannage

| Symptôme | Cause probable | Solution |
|---|---|---|
| « Failed to fetch » ou erreur réseau dans l'interface | Le serveur n'est pas lancé | Lancer `node server.js` (Terminal 1) et attendre quelques secondes |
| Write out ne répond pas ou renvoie une erreur de modèle | Ollama est arrêté ou le modèle est absent | `ollama list` doit afficher `ministral-3:8b`, sinon `ollama pull ministral-3:8b` |
| `model not found` ou erreur au chargement du modèle | Version d'Ollama trop ancienne | Mettre Ollama à jour |
| Réponses très lentes | Pas de carte graphique, ou carte trop petite | Variables Ollama de l'étape 2, ou passer en mode Groq |
| Erreur 429 en mode Groq | Limite de l'offre gratuite atteinte | Attendre quelques secondes |
| `EADDRINUSE: 3001` ou `3000` | Une ancienne instance tourne encore | Fermer l'autre terminal, ou arrêter le processus qui occupe le port |
| `npm install` échoue sur `better-sqlite3` | Version de Node non prise en charge | Installer Node 22 LTS, supprimer `node_modules`, relancer `npm install` |
| « Échec du chargement des modèles » à la connexion faciale | Dossier `public/models` incomplet | Récupérer de nouveau le code complet |
| Déconnecté au bout de 15 min | Déconnexion automatique après inactivité | Comportement normal : se reconnecter |

---

*Prototype pédagogique (CRIStAL × Centrale Lille) : patients fictifs uniquement, ne pas utiliser avec de vraies données de santé.*
