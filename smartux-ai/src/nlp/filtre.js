// ─────────────────────────────────────────────────────────────────────────────
//  NLP v2 — filtre d'intention (couche primaire du Write out)
//
//  Avant de chercher des ordres, comprendre ce que veut le soignant :
//    ordres               « Doliprane 1g 3x/j 5 jours pour M. Dupont »  → pipeline
//    demande_sans_detail  « je veux faire une prescription »           → guidage
//    question             « quelle est la dose max du Doliprane ? »     → Doctor AI
//    hors_sujet           « bonjour », « test », bruit                  → aide
//
//  1. prefiltrer() : règles instantanées pour les cas évidents (aucun appel LLM)
//  2. le LLM classe l'intention dans le même appel que l'extraction
//  3. decider()    : le code tranche — des ordres réellement ancrés dans la
//     phrase l'emportent toujours sur l'intention annoncée par le modèle
// ─────────────────────────────────────────────────────────────────────────────

import { norm } from "./texte.js";
import { nomPatient } from "./resolution.js";
import { lireDose } from "./normalisation.js";

export const INTENTIONS = ["ordres", "demande_sans_detail", "question", "hors_sujet"];

const SALUTATIONS = /^(bonjour|bonsoir|salut|hello|hey|coucou|merci( beaucoup)?|ok|okay|d accord|test|ca va|au revoir)( (docteur|a toi|a vous|test))?$/;
const INTERROGATIF = /^(est ce qu|est-ce qu|quel|quelle|quels|quelles|combien|pourquoi|comment|quand|qui |ou |c est quoi|qu est ce|y a t il|peux tu|pouvez vous|as tu|a t il|a t elle)/;
const VERBE_ORDRE = /^(prescri|arret|stopp|suspend|augment|diminu|redui|pass|transf|fai|inject|administr|mett|met |signal|demand|program|planifi|lui |donn|pos|ajout|debut|instaur|remplac|repren|poursui)/;

// « Peux-tu prescrire … ? » demande une action ; « peut-on donner … ? » demande un avis
const DEMANDE_POLIE = /^(?:est ce que )?(?:peux tu|tu peux|pouvez vous|vous pouvez|pourrais tu|pourriez vous) (?:me |lui |nous |aussi )*(\w+)/;

/** Cas évidents, sans appel au modèle. Renvoie { type } ou null (→ extraction LLM). */
export function prefiltrer(texte) {
  const s = norm(texte).replace(/[?!.,;]+$/g, "").trim();
  if (s.length < 3 || !/[a-z]/.test(s)) return { type: "hors_sujet" };
  if (SALUTATIONS.test(s)) return { type: "hors_sujet", salutation: true };
  if (VERBE_ORDRE.test(s.replace(/-/g, " ").match(DEMANDE_POLIE)?.[1] ?? "")) return null;
  // « Quand il a mal, lui donner 1 g » : une condition, pas une question
  if (/^quand /.test(s) && !/\?\s*$/.test(texte) && lireDose(texte)) return null;
  const question = /\?\s*$/.test(texte.trim()) || INTERROGATIF.test(s);
  if (question && !VERBE_ORDRE.test(s)) return { type: "question" };
  return null;
}

// ── Lexique fermé des examens courants ───────────────────────────────────────
//  Filet de sécurité quand le modèle ne voit pas d'ordre dans une tournure
//  familière (« il faudrait voir pour un bilan sanguin ») : un examen nommé
//  est un ordre. Liste fermée, donc chaque extrait vient bien de la phrase.
const BASES_EXAMEN = "bilan (?:sanguin|biologique|hepatique|renal|lipidique|thyroidien|inflammatoire|de coagulation)|prise de sang|nfs|crp|ionogramme|glycemie|hemocultures?|ecbu|gaz du sang|ecg|electrocardiogramme|echocardiographie|radiographie|radio|scanner|tdm|irm|echographie|doppler|coronarographie|fibroscopie|coloscopie";
const REGIONS = "thoracique|pulmonaire|abdominale?|cerebrale?|cardiaque|pelvienne?|lombaire|cervicale?|(?:du|de la|de l|des) (?!controle\\b)[a-z]+";
const RE_EXAMEN = new RegExp(`\\b(?:${BASES_EXAMEN})(?: (?:${REGIONS}))?\\b`, "g");
const ACCENTS = {
  glycemie: "glycémie", hemoculture: "hémoculture", hemocultures: "hémocultures", hepatique: "hépatique",
  renal: "rénal", electrocardiogramme: "électrocardiogramme", echocardiographie: "échocardiographie",
  echographie: "échographie", cerebral: "cérébral", cerebrale: "cérébrale",
};
const accentuer = (s) => s.split(" ").map((m) => ACCENTS[m] || m).join(" ").replace(/\bnfs\b|\bcrp\b|\becg\b|\becbu\b|\btdm\b|\birm\b/g, (x) => x.toUpperCase());

/** Ordres d'examen repérés directement dans la phrase. */
export function examensDansTexte(texte) {
  return [...norm(texte).matchAll(RE_EXAMEN)].map((m) => ({
    type: "examen",
    extraits: { examen: { texte: accentuer(m[0]), origine: "phrase", mode: "lexique" } },
  }));
}

const EXEMPLE ="« Doliprane 1 g 3 fois par jour pendant 5 jours pour M. Dupont »";

/** Message affiché au soignant selon l'intention retenue. */
export function reponseFiltre(type, { patient = null, salutation = false } = {}) {
  switch (type) {
    case "demande_sans_detail":
      return {
        type,
        patient_id: patient?.patient_id ?? null,
        message: patient
          ? `Nouvelle prescription pour ${nomPatient(patient)} (chambre ${patient.room}). Que souhaitez-vous prescrire ou demander ? Médicaments, examens, transfert… vous pouvez tout dicter en une phrase.`
          : `Très bien. Pour quel patient, et que souhaitez-vous prescrire ? Vous pouvez tout dire en une phrase, par exemple ${EXEMPLE}.`,
      };
    case "question":
      return {
        type,
        message: "Cela ressemble à une question. Le Write out sert à saisir des ordres ; pour interroger le dossier ou poser une question clinique, utilisez Doctor AI.",
      };
    default:
      return {
        type: "hors_sujet",
        message: `${salutation ? "Bonjour ! " : "Je n'ai pas reconnu d'ordre médical. "}Le Write out accepte les prescriptions, arrêts et modifications de traitement, examens, transferts et signalements d'allergie. Par exemple : ${EXEMPLE}.`,
      };
  }
}

/**
 * Décision finale après extraction. Des ordres ancrés existent → on les traite.
 * Sinon on suit l'intention du modèle (hors_sujet par défaut).
 * @returns null si la phrase contient des ordres, sinon la réponse de filtre
 */
export function decider(resultat, intention) {
  if (!resultat.vide) return null;
  const consignes = resultat.alertes.filter((a) => a.id.startsWith("NEGATION-"));
  if (consignes.length) return { type: "hors_sujet", message: consignes.map((a) => a.message).join(" ") };
  const type = INTENTIONS.includes(intention) && intention !== "ordres" ? intention : "hors_sujet";
  const patient = resultat.patient.statut === "ok" && resultat.patient.source !== "contexte" ? resultat.patient.patient : null;
  return reponseFiltre(type, { patient });
}
