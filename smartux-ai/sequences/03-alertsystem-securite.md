# Séquence utilisateur — Alertes de sécurité

> À jour au 30/12/2026. L'ancien composant AlertSystem, qui interrogeait un modèle distant, a été supprimé.
> Le nom du fichier est conservé pour ne pas casser les liens.

## Deux étages

| Étage | Qui décide | Où | Peut bloquer ? |
|---|---|---|---|
| Règles | Code déterministe | `src/nlp/completude.js`, `src/ai/interactions.js` | Oui, si l'alerte est critique |
| Analyse IA du dossier | Ministral, en local | `/api/nlp/v2/analyse-ia` | Non |

Les règles couvrent les allergies (y compris par classe), les interactions (18 groupes, 23 règles, y compris entre
médicaments de la même phrase), la dose maximale sur 24 h, le dosage inexistant, le médicament hors livret et le doublon.

## Déroulement

```mermaid
sequenceDiagram
    actor U as Médecin
    participant W as WriteOut
    participant S as Serveur (règles)
    participant O as Ollama (local)
    W->>S: POST /api/nlp/v2
    S->>S: contrôles par règles
    S-->>W: alertes
    W-->>U: affichage immédiat
    opt ordonnance complète
        W->>S: POST /api/nlp/v2/analyse-ia
        S->>O: dossier pseudonymisé et ordonnance
        O-->>S: 2 alertes au plus
        S-->>W: gravité plafonnée à « À vérifier »
    end
    opt alerte critique
        U->>W: coche « Je confirme avoir pris connaissance… »
    end
    U->>W: valide
    W->>S: POST /api/nlp/v2/valider
    S->>S: recalcule les alertes
    S-->>W: enregistré, ou 409 si la confirmation manque
```

L'analyse IA dépend du modèle : si elle échoue, les règles continuent de s'appliquer.
