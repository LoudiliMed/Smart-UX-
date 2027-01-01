# SILLAGE Smart UX — smartux-ai

Assistant IA de saisie médicale intégré à **SILLAGE** (SIH). Projet étudiant CRIStAL × Centrale Lille, patients fictifs.
Ne pas confondre avec **Chat-Sillage** (autre équipe). Installation : `../INSTALLATION.md`. Détail : `../README.md`.

## Stack

- **Frontend** : React 19 (CRA), port **3000** — **Backend** : Express 5 (`server.js`), port **3001**
- **DB** : SQLite (`better-sqlite3`, `sillage.db`, non versionnée)
- **Auth** : JWT 15 min + refresh 7 j (cookie httpOnly) ; droits par niveau dans `src/constants/droits.js`
- **Modèle** : Ollama `ministral-3:8b` (`localhost:11434`), **100 % local : aucun appel à Groq, aucun coût d'API**.
  Groq (`LLM_BACKEND=groq`) ne sert plus qu'à la démo en ligne sur Render ; ne pas le compter ailleurs
- **Contexte de référence** : `PROJECT_CONTEXT.md`. Périmés : `REVUE_COMPLETE.md`, `graphiques/`, `finetune/`

## Principe : le LLM extrait, le code décide

Le modèle recopie des extraits de la phrase. Doses, voies, alertes, questions et rédaction viennent de règles.
Ne jamais laisser le modèle fournir une valeur absente du texte.

- `src/nlp/` : `schema.js` (prompt), `pipeline.js` (orchestration), `coherence.js` (négations, remplacements, doublons),
  `normalisation.js` (doses, fréquences, durées), `completude.js` (champs manquants, alertes), `filtre.js` (intention)
- `src/ai/interactions.js` : interactions médicamenteuses, sans modèle
- `src/ai/dossier.js`, `controles.js`, `verification.js` : Doctor AI (dossier sourcé, contrôles, vérification)
- `server/nlp/extraction.js` : appels au modèle
- `src/components/nlp/WriteOut.jsx`, `src/components/chat/ChatPanel.jsx` : interface
- Routes : `/api/nlp/v2`, `/api/nlp/v2/analyse-ia`, `/api/nlp/v2/valider`, `/api/doctor-ai`

## Commandes

```bash
npm install && npm run bdpm              # une fois (base publique des médicaments)
node server.js                           # backend
npm start                                # frontend
npm test -- --watchAll=false             # tests unitaires
npm run test:api                         # tests du serveur
npm run banc -- --suites regles          # banc sans modèle, instantané
npm run banc                             # banc complet, Ollama lancé
```

## Règles de travail

- Après un changement dans `src/nlp/` ou `src/ai/` : tests unitaires et banc. Aucune erreur grave ne doit apparaître.
- Ne jamais copier une phrase de `server/banc/` dans le prompt ou des données d'entraînement.
- Les seuils cliniques sont des valeurs de prototype, à faire valider par un clinicien.
- `.env` et `sillage.db` ne se commitent jamais. Modèle de configuration : `.env.example`.
- Pas de push direct sur `main` : une branche, puis une PR.
