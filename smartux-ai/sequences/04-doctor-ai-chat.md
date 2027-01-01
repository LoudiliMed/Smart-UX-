# Séquence utilisateur — Doctor AI

> À jour au 30/12/2026.

## Acteurs

- Utilisateur (personnel hospitalier)
- `ChatPanel.jsx` (tiroir latéral droit)
- Serveur Express (`POST /api/doctor-ai`)
- Ollama, modèle local `ministral-3:8b`

## Question et réponse

```mermaid
sequenceDiagram
    actor U as Soignant
    participant C as ChatPanel
    participant S as Serveur
    participant O as Ollama (local)
    U->>C: question sur un ou plusieurs patients
    C->>S: POST /api/doctor-ai { question, historique, focus_patient_id }
    S->>S: construit le dossier de tous les patients, filtré selon les droits
    S->>O: consigne, dossier sourcé, question
    loop au fur et à mesure
        O-->>S: fragment
        S-->>C: SSE { t }
        C-->>U: texte affiché
    end
    S->>S: vérifie les sources, chiffres, dates et calculs
    S-->>C: SSE { fin, sources, verification, meta }
    C-->>U: sources cliquables, « Vérifié » ou « À vérifier »
```

Pour un utilisateur sans droit clinique, la réponse n'est pas affichée au fur et à mesure : le serveur la relit d'abord.

## Règles

- Le navigateur n'envoie que la question et l'historique ; le dossier est construit par le serveur.
- Niveau 1 : identité seulement. Niveau 2 : pas d'imagerie.
- Une information absente est déclarée « non renseignée ».
- En local, les noms restent sur la machine. Sur la démo en ligne, qui utilise un modèle distant, ils sont remplacés
  par `H-{id}` avant l'envoi.
- L'historique est conservé quand on change de patient ; un bouton ouvre une nouvelle conversation.
- L'IA propose des hypothèses, elle ne pose pas de diagnostic.
