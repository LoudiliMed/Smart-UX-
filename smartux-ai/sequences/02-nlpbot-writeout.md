# Séquence utilisateur — Write out (saisie en langage naturel)

> À jour au 30/12/2026. Remplace l'ancien NLPBot (moteur v1). Le nom du fichier est conservé pour ne pas casser les liens.

## Acteurs

- Utilisateur (médecin / prescripteur)
- `WriteOut.jsx` (interface)
- Serveur Express (`/api/nlp/v2`, `/api/nlp/v2/analyse-ia`, `/api/nlp/v2/valider`)
- Ollama, modèle local `ministral-3:8b`
- SQLite (`prescriptions`)

## 1. Analyse de la phrase

```mermaid
sequenceDiagram
    actor U as Médecin
    participant W as WriteOut
    participant S as Serveur (règles)
    participant O as Ollama (local)
    U->>W: phrase libre, un ou plusieurs ordres
    W->>S: POST /api/nlp/v2 { texte, contexte }
    alt salutation ou question évidente
        S-->>W: réponse immédiate, sans modèle
    else ordre médical
        S->>O: extraction, sortie imposée par un schéma JSON
        O-->>S: extraits de la phrase
        S->>S: ancrage, normalisation, référentiel, complétude, contrôles
        S-->>W: ordonnance rédigée, alertes, 0 à 2 questions
    end
    W-->>U: affichage
```

## 2. Informations manquantes

Le médecin répond en texte libre à la question, ou remplit directement la case orange « à préciser ».
Les cases remplies et les réponses simples sont traitées par le code, **sans appel au modèle**.

```mermaid
sequenceDiagram
    actor U as Médecin
    participant W as WriteOut
    participant S as Serveur (règles)
    U->>W: « 10 » dans la case durée, puis Entrée
    W->>S: POST /api/nlp/v2 { etat, saisies }
    S->>S: complète et recalcule les contrôles
    S-->>W: ordonnance à jour
```

## 3. Analyse IA, puis validation

```mermaid
sequenceDiagram
    actor U as Médecin
    participant W as WriteOut
    participant S as Serveur (règles)
    participant O as Ollama (local)
    participant D as SQLite
    W->>S: POST /api/nlp/v2/analyse-ia (ordonnance complète)
    S->>O: dossier pseudonymisé
    O-->>S: 2 alertes courtes au plus
    S-->>W: complément, jamais bloquant
    U->>W: « Valider l'ordonnance »
    W->>S: POST /api/nlp/v2/valider
    S->>S: recalcule tout, vérifie le droit de prescrire (niveau 4)
    alt ordre incomplet ou alerte critique non confirmée
        S-->>W: 409, rien n'est enregistré
    else tout est en ordre
        S->>D: INSERT prescriptions
        S-->>W: lignes enregistrées
    end
```

## Dictée vocale

Le bouton micro utilise la reconnaissance vocale du navigateur (`SpeechRecognition`, `fr-FR`). Avec Chrome, l'audio
est traité par Google : c'est la seule partie de la saisie qui n'est pas locale. Le texte reconnu remplit le champ.

## Export PDF

Une ordonnance (médicaments) et une demande d'examens et d'actes, selon le contenu.
