// ─────────────────────────────────────────────────────────────────────────────
//  NLP v2 — schéma d'extraction et prompt du LLM
//
//  Principe : « le LLM extrait, le code décide ». Le modèle ne fait que
//  découper la phrase en ordres et recopier des extraits mot pour mot. Toute
//  interprétation (unités, fréquence/jour, référentiel, complétude, questions)
//  est faite ensuite par du code déterministe.
//
//  Le schéma est passé au serveur d'inférence (Ollama `format`) : la sortie
//  est garantie conforme, plus de JSON à réparer.
// ─────────────────────────────────────────────────────────────────────────────

export const TYPES_ORDRE = ["prescrire", "arreter", "modifier", "examen", "transfert", "allergie"];

/** Champs extractibles d'un ordre — chacun est un extrait recopié de la phrase. */
export const CHAMPS_ORDRE = [
  "medicament", "dose", "voie", "frequence", "duree", "debut", "si_besoin",
  "indication", "examen", "lateralite", "service", "allergene", "reaction",
  "priorite", "commentaire",
];

const extrait = { type: "string" };

export const SCHEMA_EXTRACTION = {
  type: "object",
  properties: {
    intention: { type: "string", enum: ["ordres", "demande_sans_detail", "question", "hors_sujet"] },
    patient: extrait,
    chambre: extrait,
    ordres: {
      type: "array",
      items: {
        type: "object",
        properties: {
          type: { type: "string", enum: TYPES_ORDRE },
          ...Object.fromEntries(CHAMPS_ORDRE.map((c) => [c, extrait])),
        },
        required: ["type"],
      },
    },
  },
  // patient et chambre obligatoires : sans cela le modèle omet le patient ou le
  // range dans un commentaire (mesuré sur le banc). Chaîne vide si absent.
  required: ["intention", "patient", "chambre", "ordres"],
};

export const PROMPT_SYSTEME = `Tu es le module d'extraction de SILLAGE, le logiciel hospitalier. Tu reçois une phrase tapée ou dictée par un soignant et tu la découpes en ordres médicaux au format JSON.

Règles impératives :
1. Recopie les mots EXACTS de la phrase. Ne corrige pas, ne traduis pas, ne complète pas. Chaque valeur doit être un extrait de la phrase.
2. Si une information n'est pas dans la phrase, omets le champ. N'invente JAMAIS une dose, une fréquence, une durée ou une voie.
3. Un ordre par médicament ou par acte : « Doliprane et Advil » donne deux ordres.
4. Si une information s'applique à plusieurs ordres (par exemple « pendant 5 jours » en fin de phrase), recopie-la dans chacun d'eux.
5. medicament : le nom seul, sans la dose. dose : quantité et unité (« 1g », « 500 mg », « 2 comprimés », « 4000 UI »).
6. frequence : le rythme d'administration, y compris un maximum (« 3 fois par jour », « toutes les 6h », « maximum 4 fois par jour »). si_besoin : la condition (« si douleur », « si fièvre »).
7. patient : la mention du patient telle qu'écrite (« M. Dupont », « le patient Dupont », « madame lefevre »), chaîne vide s'il n'est pas nommé. chambre : le numéro seul, chaîne vide sinon. Un pronom (« lui », « elle ») n'est pas un patient. Le patient ne va JAMAIS dans un commentaire.
8. examen : l'examen avec sa région (« IRM du genou », « radio thoracique »). lateralite : « droit », « gauche ». indication : le motif (« suspicion de… », « bilan de… », « suite à une chute »).
9. service : le service de destination d'un transfert (« en réanimation »).
10. type : prescrire (nouveau traitement), arreter, modifier (changer la dose ou la fréquence d'un traitement en cours), examen (imagerie, biologie, ECG), transfert, allergie (signalement d'une allergie).
11. commentaire : uniquement une précaution ou une négation (« pas d'AINS »), recopiée telle quelle dans l'ordre le plus proche. Une négation n'est jamais un ordre à part entière.
12. intention : « ordres » si la phrase contient au moins un ordre précis (un médicament, un examen, un transfert, une allergie) ; « demande_sans_detail » si le soignant annonce vouloir prescrire ou demander quelque chose sans dire quoi ; « question » si c'est une question ; « hors_sujet » sinon. Dans ces trois derniers cas, ordres est une liste vide.
13. Réponds uniquement avec le JSON.`;

/** Exemples donnés au modèle avant la phrase réelle (apprentissage par l'exemple). */
export const EXEMPLES = [
  {
    phrase: "Prescrire Augmentin 1g matin et soir pendant 7 jours et Doliprane 1g toutes les 6h si fièvre pour Mme Lefevre",
    sortie: {
      intention: "ordres",
      patient: "Mme Lefevre",
      chambre: "",
      ordres: [
        { type: "prescrire", medicament: "Augmentin", dose: "1g", frequence: "matin et soir", duree: "7 jours" },
        { type: "prescrire", medicament: "Doliprane", dose: "1g", frequence: "toutes les 6h", si_besoin: "si fièvre" },
      ],
    },
  },
  {
    phrase: "arrêter le xarelto et faire un scanner cérébral en urgence chambre 301 pour bilan d'AVC",
    sortie: {
      intention: "ordres",
      patient: "",
      chambre: "301",
      ordres: [
        { type: "arreter", medicament: "xarelto" },
        { type: "examen", examen: "scanner cérébral", indication: "bilan d'AVC", priorite: "en urgence" },
      ],
    },
  },
  {
    phrase: "Lui faire Lovenox 4000 UI en sous-cutané 1x/j et noter une allergie à l'iode, urticaire",
    sortie: {
      intention: "ordres",
      patient: "",
      chambre: "",
      ordres: [
        { type: "prescrire", medicament: "Lovenox", dose: "4000 UI", voie: "en sous-cutané", frequence: "1x/j" },
        { type: "allergie", allergene: "l'iode", reaction: "urticaire" },
      ],
    },
  },
  {
    phrase: "Transférer M. Durand en cardiologie, priorité haute, et lui faire une IRM de l'épaule gauche suite à une chute",
    sortie: {
      intention: "ordres",
      patient: "M. Durand",
      chambre: "",
      ordres: [
        { type: "transfert", service: "en cardiologie", priorite: "priorité haute" },
        { type: "examen", examen: "IRM de l'épaule", lateralite: "gauche", indication: "suite à une chute" },
      ],
    },
  },
  {
    // Tournure familière, mais l'examen est nommé : c'est un ordre
    phrase: "il faudrait faire une prise de sang à M. Durand",
    sortie: { intention: "ordres", patient: "M. Durand", chambre: "", ordres: [{ type: "examen", examen: "prise de sang" }] },
  },
  {
    phrase: "je voudrais faire une ordonnance pour Mme Durand",
    sortie: { intention: "demande_sans_detail", patient: "Mme Durand", chambre: "", ordres: [] },
  },
  {
    phrase: "le patient de la 12 a-t-il déjà eu de l'amoxicilline",
    sortie: { intention: "question", patient: "", chambre: "12", ordres: [] },
  },
];

/** Construit la conversation envoyée au modèle. `contexte` sert pour les réponses aux questions. */
export function construireMessages(phrase, contexte = null) {
  const messages = [{ role: "system", content: PROMPT_SYSTEME }];
  for (const ex of EXEMPLES) {
    messages.push({ role: "user", content: ex.phrase });
    messages.push({ role: "assistant", content: JSON.stringify(ex.sortie) });
  }
  messages.push({
    role: "user",
    content: contexte ? `(${contexte})\n${phrase}` : phrase,
  });
  return messages;
}
