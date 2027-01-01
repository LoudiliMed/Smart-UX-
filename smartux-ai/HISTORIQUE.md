# Historique de la documentation

**Ce fichier ne décrit pas l'application actuelle.** Pour l'état à jour : [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md).
Les anciens textes ne sont pas recopiés ici, pour éviter toute confusion : les liens ouvrent la version d'origine sur GitHub.

## Étapes

| Période | Modèle d'IA | Documentation |
|---|---|---|
| Mars à octobre 2026 (v1) | Groq, Llama 3.3 70B puis `gpt-oss-120b` | [README de la v1](https://github.com/LoudiliMed/Smart-UX-/blob/53170e1/README.md) |
| Juin 2026, essai local | `sillage-nlp`, Llama 3.2 3B fine-tuné | [README du fine-tuning](https://github.com/LoudiliMed/Smart-UX-/blob/655b454/smartux-ai/finetune/README.md) |
| Depuis novembre 2026 (v2) | Ministral 3 8B en local ; Groq pour la démo en ligne | Documents actuels |

## Mise à jour de janvier 2027

Les documents présentaient encore Groq comme une option courante, et les séquences décrivaient le moteur v1.

| Document | Ce qui a changé | Version précédente |
|---|---|---|
| `README.md` | IA locale ; Groq limité à la démo en ligne ; 23 règles d'interaction | [voir](https://github.com/LoudiliMed/Smart-UX-/blob/655b454/README.md) |
| `INSTALLATION.md` | Aucune clé d'API à fournir | [voir](https://github.com/LoudiliMed/Smart-UX-/blob/655b454/INSTALLATION.md) |
| `smartux-ai/README.md` | Variables Groq réservées à la démo en ligne | [voir](https://github.com/LoudiliMed/Smart-UX-/blob/655b454/smartux-ai/README.md) |
| `smartux-ai/.env.example` | Variables Groq en commentaire | [voir](https://github.com/LoudiliMed/Smart-UX-/blob/655b454/smartux-ai/.env.example) |
| `smartux-ai/CLAUDE.md` | Modèle local et contexte de référence | [voir](https://github.com/LoudiliMed/Smart-UX-/blob/655b454/smartux-ai/CLAUDE.md) |
| `smartux-ai/proposition.md` | « État actuel » revu pour la v2 | [voir](https://github.com/LoudiliMed/Smart-UX-/blob/655b454/smartux-ai/proposition.md) |
| `smartux-ai/finetune/README.md` | Signalé comme historique | [voir](https://github.com/LoudiliMed/Smart-UX-/blob/655b454/smartux-ai/finetune/README.md) |
| `sequences/01` | Jetons, visage comparé par le serveur | [voir](https://github.com/LoudiliMed/Smart-UX-/blob/655b454/smartux-ai/sequences/01-biobot-authentification.md) |
| `sequences/02` | Réécrite pour le Write out v2 | [voir](https://github.com/LoudiliMed/Smart-UX-/blob/655b454/smartux-ai/sequences/02-nlpbot-writeout.md) |
| `sequences/03` | Réécrite : alertes par règles | [voir](https://github.com/LoudiliMed/Smart-UX-/blob/655b454/smartux-ai/sequences/03-alertsystem-securite.md) |
| `sequences/04` | Réécrite : sources et vérification | [voir](https://github.com/LoudiliMed/Smart-UX-/blob/655b454/smartux-ai/sequences/04-doctor-ai-chat.md) |
| `sequences/06` | Données demandées au serveur | [voir](https://github.com/LoudiliMed/Smart-UX-/blob/655b454/smartux-ai/sequences/06-panels-consultation.md) |
| `smartux-ai/PROJECT_CONTEXT.md` | Nouveau dans le dépôt | — |
