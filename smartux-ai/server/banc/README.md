# Banc d'essai

Mesure l'application sur des cas difficiles, annotés à la main, que ni le prompt ni les règles n'ont servi à régler.
Les anciens bancs (`nlp/evaluation.js`, `doctor/evaluation-doctor.js`) restent utiles contre les régressions, mais ils sont presque saturés.

| Suite | Contenu | Modèle |
|---|---|---|
| `regles` | lecture des doses, fréquences et durées, interactions, allergies, doses maximales | non |
| `phrases` | abréviations, dictée, fautes, nombres piégeux, ordres multiples, sécurité, identité, négations… | oui |
| `dialogues` | phrase incomplète, puis réponses aux questions posées | oui |
| `controle` | 33 phrases écrites avant les corrections, pour vérifier qu'elles valent ailleurs que dans le banc | oui |
| `doctor` | faits, vues d'ensemble, calculs, informations absentes, droits d'accès | oui |

```bash
npm run banc                              # tout
npm run banc -- --suites regles           # instantané, sans modèle
npm run banc -- --rapide                  # un cas par catégorie
npm run banc -- --cas S01,G03             # quelques cas, avec la réponse brute du modèle
npm run banc -- --sortie avant.json       # enregistrer une mesure
npm run banc -- --comparer avant.json     # cas gagnés et perdus depuis cette mesure
npm run banc -- --modele autre-modele     # autre modèle Ollama déjà installé
```

**Erreur grave (`!`)** : l'ordonnance est fausse et pourtant validable telle quelle, ou une alerte critique manque.
Les autres écarts (`-`) se voient à l'écran : question en trop, ordre non reconnu, fausse alerte.
C'est le nombre d'erreurs graves qu'il faut faire baisser en premier.

**Cache.** Les réponses du modèle sont gardées dans `.cache/`. Après un changement de règle, tout est renoté en
quelques secondes ; après un changement de prompt ou de modèle, le modèle est rappelé. `--sans-cache` force le rappel.

## Résultats (ministral-3:8b)

| Suite | Avant les corrections | Après |
|---|---|---|
| `regles` | 86/119 | 119/119 |
| `phrases` | 77/112 | 112/112 |
| `dialogues` | 7/10 | 10/10 |
| `controle` | 4/33 | 31/33 à la première lecture, puis 33/33 |
| `doctor` | 19/23 | 21/23 |

Le chiffre le plus honnête est **31/33** : ces phrases n'avaient pas été regardées pendant les corrections. Les autres
suites ont servi à corriger, leur score mesure surtout l'absence de régression. Le jeu de contrôle est maintenant connu
lui aussi : en écrire un nouveau avant la prochaine série de corrections.

## Règles à respecter

- Ne jamais copier une phrase du banc dans le prompt ni dans des données d'entraînement (LoRA). Le banc refuse de
  démarrer si une phrase figure dans `src/nlp/schema.js`.
- L'attendu décrit ce qu'un soignant attend. On ne le modifie pas pour faire passer un cas, seulement s'il est faux.
- Les attendus ont été écrits par l'équipe, pas par un clinicien : à faire relire, surtout les catégories « sécurité » et « terrain ».

Ajouter un cas : une ligne dans `cas-phrases.js`, `cas-dialogues.js`, `cas-regles.js` ou `cas-doctor.js` (format en tête de fichier).
