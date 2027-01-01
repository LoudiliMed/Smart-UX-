# SmartUX-AI — application

Démarrage rapide et référence technique. Présentation complète, fonctionnalités, architecture
détaillée et dépannage : voir le [README principal](../README.md).

## Démarrage rapide

```bash
ollama pull ministral-3:8b    # modèle de langage local (~6 Go)
cp .env.example .env          # défauts adaptés au local, rien à renseigner
npm install
npm run bdpm                  # recommandé : base publique des médicaments (~10 Mo téléchargés)
node server.js                # API backend — port 3001
npm start                     # front React — port 3000
```

Les deux processus doivent tourner simultanément. Le champ `"proxy": "http://localhost:3001"` de
`package.json` relaie les appels `/api/*` du serveur de dev (port 3000) vers Express : le front
utilise des URLs relatives, sans problème de CORS. Ouvrir http://localhost:3000.

Build de production en local : `npm run build && node server.js`, puis http://localhost:3001
(Express sert le build React).

L'IA tourne entièrement en local : aucune clé d'API, aucun appel à Groq. Seule la démo en ligne sur Render
utilise encore Groq (voir le [README principal](../README.md#démo-en-ligne)).

## Variables d'environnement

Toutes sont décrites dans [`.env.example`](.env.example).

| Variable | Défaut | Description |
|---|---|---|
| `LLM_BACKEND` | `ollama` | Modèle local. `groq` est réservé à la démo en ligne |
| `LLM_MODEL` | `ministral-3:8b` | Modèle Ollama |
| `LLM_NUM_CTX` | `8192` | Fenêtre de contexte commune à tous les appels |
| `OLLAMA_URL` | `http://localhost:11434` | Serveur Ollama |
| `GROQ_API_KEY` · `GROQ_MODEL` | — · `openai/gpt-oss-120b` | Démo en ligne uniquement ; ignorées en local |
| `JWT_SECRET` | secret de dev ; aléatoire en production | **À définir en production** (sinon sessions perdues au redémarrage) |
| `BADGE_SIMULE` | allumé en dev, éteint en production | `1` pour l'allumer, `0` pour l'éteindre |
| `CORS_ORIGIN` | `http://localhost:3000` | Origine autorisée du front |
| `PORT` · `DB_PATH` | `3001` · `sillage.db` | Serveur et base SQLite |
| `REACT_APP_API_URL` | `""` | Base d'URL de l'API côté front (vide = même origine) |
| `SIH_ADAPTER` | `local` | `local` (database.js) ou `fhir` |
| `FHIR_BASE_URL` · `FHIR_AUTH_TOKEN` | — | Serveur HL7 FHIR R4 (si `SIH_ADAPTER=fhir`) |

## Adaptateur SIH

- `SIH_ADAPTER=local` (défaut) — données statiques `database.js`, aucune infrastructure requise
- `SIH_ADAPTER=fhir` — serveur HL7 FHIR R4 réel (Crossway, Dx Care, Easily, HAPI FHIR…)

Ressources FHIR consommées : `Patient`, `AllergyIntolerance`, `Medication`, `Observation`
(vital-signs + survey), `ImagingStudy`.

## Authentification

- Mots de passe hachés côté serveur (scrypt + sel aléatoire, comparaison à temps constant) dans `staff_credentials`
- Jeton JWT (15 min) + refresh token opaque en cookie httpOnly (7 jours, rotation, haché en base)
- Reconnaissance faciale comparée côté serveur ; enrôlement de son propre visage après connexion par mot de passe
- 5 échecs par compte, puis 15 min d'attente ; droits vérifiés route par route ; accès journalisés dans `access_log`
- Session persistée en `sessionStorage` tant que le jeton est valide ; déconnexion après 15 min d'inactivité
- Comptes de démonstration : voir le [README principal](../README.md#comptes-disponibles)

## Tests et évaluation

```bash
npm test -- --watchAll=false                   # tests unitaires (Jest)
npm test -- --testPathPattern=nlpV2            # un fichier
node server/nlp/evaluation.js                  # banc du Write out — 35 phrases annotées
node server/nlp/evaluation.js --modele qwen3.5:4b   # comparer un autre modèle
node server/doctor/evaluation-doctor.js        # banc de Doctor AI — 14 questions dont 4 pièges
npm run banc                                   # banc d'essai difficile — 297 cas (server/banc/README.md)
```

## Extracteur v1 (historique)

`finetune/` contient le premier extracteur : Llama 3.2 3B fine-tuné en QLoRA sur 3 000 phrases
synthétiques (`sillage-nlp`, publié sur Ollama : `gabrielrd1733/sillage-nlp`). Il a été remplacé par
Ministral 3 8B sans fine-tuning, plus robuste aux formulations libres et aux ordres multiples ;
le dossier documente l'approche.
