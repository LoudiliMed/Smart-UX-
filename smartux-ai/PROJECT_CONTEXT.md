# SILLAGE · Smart UX — contexte du projet

**Mis à jour le 30/12/2026. Document de référence : en cas de contradiction avec un autre fichier, c'est celui-ci qui compte.**

Projet étudiant **CRIStAL × Centrale Lille** : assistant IA de saisie médicale intégré à SILLAGE, le système
d'information hospitalier. Patients **fictifs** uniquement. Ne pas confondre avec **Chat-Sillage** (autre équipe).

## À retenir pour la gestion de projet

| Question | Réponse au 30/12/2026 |
|---|---|
| Quel modèle d'IA ? | **Ministral 3 8B**, exécuté **en local** par Ollama |
| Appels à Groq en développement et en démonstration locale | **0** |
| Coût d'API, quota de jetons | **0 €, aucun quota** |
| Où Groq existe-t-il encore ? | **Démo en ligne sur Render** seulement (pas de carte graphique là-bas), et comme option éteinte dans le code (`LLM_BACKEND=groq`) |
| Modèle fine-tuné `sillage-nlp` (Llama 3.2 3B) | **Abandonné**, conservé dans `finetune/` comme historique |
| Ressource nécessaire | Un PC avec une carte graphique de 8 Go conseillée ; modèle d'environ 6 Go |

Ne pas compter Groq dans le budget, les quotas ni les dépendances du développement. Le seul poste restant est
l'hébergement de la démo en ligne : offres gratuites de Render et de Groq, données fictives uniquement.

### Ce qui passe encore par Internet

| Élément | Service | Remarque |
|---|---|---|
| Dictée au micro | Reconnaissance vocale du navigateur (Google avec Chrome) | L'audio sort du PC. Remplacement local à l'étude (Voxtral ou Whisper), **rien de décidé ni d'installé** |
| Export PDF | jsPDF, chargé depuis cdnjs | Aucune donnée patient envoyée |
| Polices d'écriture | Google Fonts | Aucune donnée patient envoyée |
| Base des médicaments | Site public de l'ANSM | Seulement pendant `npm run bdpm` |

## Stack

- **Frontend** : React 19 (CRA), port 3000
- **Backend** : Express 5 (`server.js`), port 3001
- **Base** : SQLite (`better-sqlite3`, `sillage.db`)
- **Modèle** : Ollama, port 11434, `ministral-3:8b`
- **Authentification** : jeton JWT de 15 min, renouvelé par un cookie httpOnly de 7 jours ; mots de passe hachés en scrypt ;
  visage comparé côté serveur ; badge simulé
- **Dépôt** : `https://github.com/LoudiliMed/Smart-UX-`

## Principe : le LLM extrait, le code décide

Le modèle recopie des extraits de la phrase. Doses, voies, alertes, questions et rédaction viennent de règles testées.
Une valeur absente de la phrase est rejetée.

### Write out (saisie en langage naturel)

1. **Filtre d'intention** : une salutation ou une question évidente reçoit une réponse sans appel au modèle.
2. **Extraction** par Ministral, sortie imposée par un schéma JSON ; plusieurs ordres par phrase.
3. **Ancrage** : toute valeur introuvable dans la phrase est rejetée.
4. **Normalisation et référentiel** : doses, fréquences, durées, voies ; patient et médicament retrouvés.
5. **Complétude** : questions seulement si une information manque. Les cases « à préciser » se remplissent directement.
6. **Contrôles par règles** : allergies, interactions (18 groupes, 23 règles), dose maximale, dosage inexistant, doublon.
7. **Analyse IA du dossier** : complément local, 2 alertes au plus, jamais bloquant.
8. **Validation** par le médecin ; le serveur recalcule tout avant d'enregistrer.

### Doctor AI

Répond sur tous les patients, selon les droits de l'utilisateur. Chaque information cite sa source ; le serveur
vérifie les chiffres et signale « À vérifier » ce qui n'est pas confirmé.

### Où est le code

| Dossier ou fichier | Rôle |
|---|---|
| `src/nlp/` | Pipeline du Write out |
| `src/ai/` | Interactions, dossier sourcé, vérification, prompts |
| `server/nlp/extraction.js` | Appels au modèle |
| `server/droits.js`, `server/journal.js` | Droits par route, journal des accès |
| `src/components/nlp/WriteOut.jsx`, `src/components/chat/ChatPanel.jsx` | Interface |

Routes IA : `/api/nlp/v2`, `/api/nlp/v2/analyse-ia`, `/api/nlp/v2/valider`, `/api/doctor-ai`.

## État et mesures

| Vérification | Résultat |
|---|---|
| Tests unitaires | 159/159 |
| Tests du serveur | 9/9 |
| Banc d'essai (297 cas) | 295/297, aucune erreur grave |
| Évaluation du Write out | 35/35, environ 3,4 s par phrase |
| Évaluation de Doctor AI | 12/14, pièges 4/4 |

La première requête prend 10 à 15 s, le temps de charger le modèle.

**Travail récent** : correction des 41 erreurs graves relevées par le banc d'essai, sur la branche `banc-essai`
(poussée sur GitHub, pas encore fusionnée dans `main`).

### Faiblesses connues, non corrigées

- Une durée écrite pour un médicament peut être reprise pour un autre de la même phrase, sans le signaler.
- Un traitement cité seulement dans une note libre ne déclenche pas d'alerte d'interaction (cas Xarelto + Advil).
- Pour l'agent d'accueil, l'écran refuse les données cliniques mais le journal affiche « Accepté » : à vérifier.
- L'analyse IA peut formuler une alerte maladroitement ; elle ne bloque jamais.
- La colonne « Patient » est vide sur certaines lignes du journal des accès.
- Seuils cliniques et libellés des questions à **faire valider par un clinicien**.

## Organisation

**Source** : classeur `SmartUX-AI_Outils_GdP_S7.xlsx` du 25/12/2026, sur le Drive, dossier
« 01 Gestion de projet S7 - version a jour ». Il fait foi pour la gestion de projet.

Trois pôles autour du chef de projet : IA, Web & API, Analyse & Data. Les noms et les rôles sont dans ce classeur.

Tâche I.7, Biométrie faciale : réalisée.

## Documents périmés : ne pas s'en servir

Anciennes versions des documents : [HISTORIQUE.md](HISTORIQUE.md). Les deux premiers éléments ne sont pas dans le dépôt.

- `REVUE_COMPLETE.md` : audit du 16/11/2026, avant la refonte.
- `graphiques/` : visuels d'octobre 2026 (anciens tests, ancien pipeline, fine-tuning).
- `finetune/` : ancien modèle, non utilisé par l'application.
