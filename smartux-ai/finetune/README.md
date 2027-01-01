# Fine-tuning NER médical SILLAGE — Llama 3.2 3B

> **Historique — extracteur v1.** Ce modèle a été remplacé dans l'application par
> Ministral 3 8B sans fine-tuning (voir `src/nlp/`), plus robuste aux formulations libres et
> capable d'extraire plusieurs ordres par phrase. Ce dossier documente l'approche par
> fine-tuning (dataset, entraînement QLoRA, export GGUF) ; il n'est plus utilisé par le serveur.

> **Tout ce qui suit décrit l'ancienne version** (Groq, `NLP_BACKEND`, `/api/claude`) : rien n'en est encore utilisé.

Ce modèle remplaçait l'appel cloud Groq de la v1 par un modèle **Llama 3.2 3B fine-tuné** qui tourne
en local (Ollama), pour l'extraction structurée des ordres médicaux :
prescription, transfert, arrêt/modification de traitement, signalement
d'allergie, planification d'examen.

## Pipeline

```
1. generate_dataset.py   → données synthétiques (phrase FR → JSON)
2. train_colab.py        → QLoRA sur Google Colab (T4 gratuit) → GGUF
3. Modelfile             → import dans Ollama
4. NLP_BACKEND=ollama    → le serveur Express utilise le modèle local
```

---

## 1. Générer les données

```bash
cd finetune
python generate_dataset.py --n 3000
```
Produit `data/train.jsonl` (2700) et `data/val.jsonl` (300), format chat,
couvrant les 6 intentions. Le `SYSTEM_PROMPT` y est **identique** à celui de
l'inférence (`server.js`) — c'est essentiel pour la cohérence.

> Augmenter `--n` (ex : 5000) améliore la robustesse. `--seed` rend la
> génération reproductible.

## 2. Entraîner (Google Colab)

1. Ouvre [colab.research.google.com](https://colab.research.google.com)
2. **Exécution → Modifier le type d'exécution → T4 GPU**
3. Upload `data/train.jsonl` et `data/val.jsonl` dans le Colab (panneau Fichiers)
4. Copie le contenu de `train_colab.py` cellule par cellule (les blocs sont
   délimités par `CELLULE 1…6`)
5. L'entraînement (3 epochs) prend ~15-25 min sur T4
6. La cellule 6 produit `unsloth.Q4_K_M.gguf` (~2 Go) — télécharge-le

> QLoRA n'entraîne que ~1 % des poids → tient dans les 16 Go de la T4.
> Méthode : [Unsloth](https://github.com/unslothai/unsloth).

## 3. Importer dans Ollama

```bash
# Installe Ollama : https://ollama.com/download
# Place unsloth.Q4_K_M.gguf à côté du Modelfile, puis :
cd finetune
ollama create sillage-nlp -f Modelfile

# Test interactif :
ollama run sillage-nlp "Prescrire 1g de Doliprane per os 3x/jour pour Mme Durand"
# Attendu : {"patient":"Durand","action":"prescrire","medicament":"Doliprane",...}
```

## 4. Brancher le serveur sur le modèle local

Dans `.env` (à la racine de `smartux-ai`) :
```env
NLP_BACKEND=ollama
# optionnel (valeurs par défaut) :
# OLLAMA_URL=http://localhost:11434
# OLLAMA_MODEL=sillage-nlp
```
Puis redémarre le backend :
```bash
node server.js
```
Le serveur route alors `/api/claude` vers Ollama au lieu de Groq. Les deux
exposent une API compatible OpenAI — **aucun changement côté frontend**.

Pour revenir à Groq : retire `NLP_BACKEND` (ou mets `=groq`) et redémarre.

---

## Architecture du choix de backend

`server.js` → `nlpBackendConfig()` lit `NLP_BACKEND` :

| Backend | Modèle | Hébergement | Données |
|---|---|---|---|
| `groq` (défaut) | llama-3.3-70b | Cloud Groq | sortent sur internet |
| `ollama` | sillage-nlp (3B fine-tuné) | Local | restent sur la machine ✅ |

## Limites & pistes

- Données **synthétiques par templates** : couvrent bien les cas types, mais
  pour des phrases très naturelles/bruitées, ajouter une passe de paraphrase
  (générer des variantes via un gros LLM = distillation) augmente la robustesse.
- Le modèle 3B est moins « savant » que le 70B de Groq sur les cas rares, mais
  largement suffisant pour cette tâche d'extraction cadrée.
- Évaluation : comparer les JSON produits sur `val.jsonl` (exact-match par champ)
  avant/après pour mesurer le gain.
