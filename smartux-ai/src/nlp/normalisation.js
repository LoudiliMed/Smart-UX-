// ─────────────────────────────────────────────────────────────────────────────
//  NLP v2 — normalisation par règles
//  Chaque fonction prend un extrait recopié de la phrase et renvoie une valeur
//  structurée, ou null si l'extrait n'est pas interprétable. Aucun appel au LLM.
// ─────────────────────────────────────────────────────────────────────────────

import { norm, NB, versNombre } from "./texte.js";

// ── Dose ─────────────────────────────────────────────────────────────────────
const UNITES = [
  [/^mg\/kg$/, "mg/kg"], [/^(mg|milligrammes?)$/, "mg"], [/^(g|gr|grammes?)$/, "g"],
  [/^(µg|mcg|ug|microgrammes?)$/, "µg"], [/^(ui|unites?|u)$/, "UI"], [/^ml$/, "mL"],
  [/^(cp|comprimes?)$/, "comprimé"], [/^gelules?$/, "gélule"], [/^sachets?$/, "sachet"],
  [/^gouttes?$/, "goutte"], [/^bouffees?$/, "bouffée"], [/^(ampoules?|amp)$/, "ampoule"],
];
const MOTIF_UNITE = "(mg\\/kg|mg|milligrammes?|grammes?|gr|g|µg|mcg|ug|microgrammes?|ui|unites?|u|ml|cp|comprimes?|gelules?|sachets?|gouttes?|bouffees?|ampoules?|amp)";

export function lireDose(extrait) {
  const s = norm(extrait);
  const m = s.match(new RegExp(`${NB}\\s*${MOTIF_UNITE}(?![a-z])`));
  if (!m) return null;
  const valeur = versNombre(m[1]);
  const unite = UNITES.find(([re]) => re.test(m[2]))?.[1];
  if (valeur == null || !unite) return null;
  const mg = unite === "g" ? valeur * 1000 : unite === "mg" ? valeur : unite === "µg" ? valeur / 1000 : null;
  return { valeur, unite, mg, libelle: `${valeur} ${unite}` };
}

/** Une dose exprimée en unités de prise (comprimé, gélule…) implique la voie orale. */
export const UNITES_ORALES = new Set(["comprimé", "gélule", "sachet", "goutte"]);

// ── Fréquence ────────────────────────────────────────────────────────────────
//  Moments de prise : libellé canonique (pour la rédaction), motif, prises/jour.
//  Les combinaisons d'abord, sinon « le matin » capterait « matin et soir ».
const MOMENTS = [
  ["matin, midi et soir", /matin,? midi et soir/, 3],
  ["matin et soir", /matin et (le )?soir/, 2],
  ["midi et soir", /midi et (le )?soir/, 2],
  ["matin et midi", /matin et (le )?midi/, 2],
  ["le matin à jeun", /matin a jeun/, 1],
  ["à jeun", /\ba jeun\b/, 1],
  ["au coucher", /coucher/, 1],
  ["au réveil", /reveil/, 1],
  // « ce soir », « demain matin », « dès ce midi » : un début, pas une fréquence
  ["le matin", /(?<!(ce|demain|des ce|apres-demain) )\bmatin\b/, 1],
  ["le midi", /(?<!(ce|demain|des ce) )\bmidi\b/, 1],
  ["le soir", /(?<!(ce|demain|des ce) )\bsoir\b/, 1],
];

export function lireFrequence(extrait) {
  const s = norm(extrait);
  if (!s) return null;
  let m;
  if ((m = s.match(new RegExp(`toutes? les ${NB}\\s*(h|heures?)\\b`)))) {
    const h = versNombre(m[1]);
    if (h > 0) return { type: "intervalle", intervalle_h: h, prises_par_jour: Math.round(24 / h), libelle: `toutes les ${h} h` };
  }
  if ((m = s.match(new RegExp(`${NB}\\s*(x|fois|prises?)\\s*(\\/|par|p)?\\s*(j|jour|jours|24 ?h)\\b`))) ||
      (m = s.match(/(\d+)\s*\/\s*(j|jour|24h)\b/))) {
    const n = versNombre(m[1]);
    if (n > 0) return { type: "n_par_jour", prises_par_jour: n, libelle: `${n} fois par jour` };
  }
  const moment = MOMENTS.find(([, re]) => re.test(s));
  if (moment) return { type: "n_par_jour", prises_par_jour: moment[2], moment: moment[0], libelle: moment[0] };
  if (/(une fois par jour|1 fois par jour|quotidien|par jour)/.test(s)) {
    return { type: "n_par_jour", prises_par_jour: 1, libelle: "1 fois par jour" };
  }
  if (/(dose unique|une seule fois|en une prise|prise unique)/.test(s)) return { type: "unique", prises_par_jour: 1, libelle: "dose unique" };
  return null;
}

// ── Durée ────────────────────────────────────────────────────────────────────
export function lireDuree(extrait) {
  const s = norm(extrait);
  if (!s) return null;
  if (/(nouvel ordre|long cours|\bjno\b|a vie|reevaluation)/.test(s)) {
    return { jours: null, jusqu_a_nouvel_ordre: true, libelle: "jusqu'à nouvel ordre" };
  }
  // Unités anglaises aussi : certains modèles traduisent malgré la consigne (« 10 days ») ;
  // l'ancrage retrouve alors « 10 jours » dans la phrase par équivalence de valeur.
  const m = s.match(new RegExp(`${NB}\\s*(jours?|j|days?|semaines?|sem|weeks?|mois|months?|heures?|hours?|h)\\b`));
  if (!m) return null;
  const n = versNombre(m[1]);
  const u = m[2];
  const jours = u.startsWith("sem") || u.startsWith("week") ? n * 7
    : u === "mois" || u.startsWith("month") ? n * 30
    : u.startsWith("h") ? n / 24 : n;
  if (!(jours > 0)) return null;
  return { jours, jusqu_a_nouvel_ordre: false, libelle: `${jours} jour${jours > 1 ? "s" : ""}` };
}

// ── Voie ─────────────────────────────────────────────────────────────────────
//  L'ordre compte : « sous-cutané » doit être reconnu avant « cutané ».
const VOIES = [
  ["SC", /(\bsc\b|\bs\/c\b|sous[- ]?cutane)/],
  ["IV", /(\biv\b|\bivd\b|\bivl\b|\bivse\b|intra[- ]?veineu|perfusion|\ben perf)/],
  ["IM", /(\bim\b|intra[- ]?musculaire)/],
  ["Per os", /(per os|\bpo\b|\bp\.o\b|\borale?\b|voie orale|par la bouche|\bos\b)/],
  ["Inhalé", /(inhale|inhalation|aerosol|nebulis)/],
  ["Rectal", /(rectal|suppositoire)/],
  ["Topique", /(topique|cutane|application locale|creme|pommade)/],
];

export function lireVoie(extrait) {
  const s = norm(extrait);
  return VOIES.find(([, re]) => re.test(s))?.[0] ?? null;
}

// ── Début ────────────────────────────────────────────────────────────────────
export function lireDebut(extrait) {
  const s = norm(extrait);
  if (!s) return null;
  if (/(maintenant|tout de suite|tt de suite|immediat|de suite|des que possible|\bstat\b|\bmtn\b|asap)/.test(s)) {
    return { immediat: true, libelle: "immédiat" };
  }
  const m = s.match(new RegExp(`dans ${NB}\\s*(minutes?|min|heures?|h|jours?|j)\\b`));
  if (m) return { immediat: false, delai: { valeur: versNombre(m[1]), unite: m[2][0] === "m" ? "min" : m[2][0] === "h" ? "h" : "j" }, libelle: s };
  return { immediat: false, libelle: s };
}

// ── Priorité ─────────────────────────────────────────────────────────────────
export function lirePriorite(extrait) {
  const s = norm(extrait);
  if (!s) return null;
  if (/\bstat\b/.test(s)) return "STAT";
  if (/(non urgent|normale?|routine|basse|programme)/.test(s)) return "NORMALE";
  if (/(urgen|haute|prioritaire|asap|immediat|rapide)/.test(s)) return "URGENTE";
  return null;   // texte sans mot de priorité : ce n'est pas une priorité
}

// ── Latéralité ───────────────────────────────────────────────────────────────
export function lireLateralite(extrait) {
  const s = norm(extrait);
  if (/(bilateral|des deux cotes|deux cotes)/.test(s)) return "Bilatéral";
  if (/\bdroite?\b/.test(s)) return "Droit";
  if (/\bgauche\b/.test(s)) return "Gauche";
  return null;
}

/** Une latéralité est exigée pour l'imagerie d'un membre ou d'une articulation paire. */
export const REGIONS_LATERALISEES = /(genou|epaule|hanche|cheville|poignet|coude|main|pied|bras|jambe|avant[- ]bras|cuisse|membre|sein|oeil|oreille|rein)/;

// ── Service ──────────────────────────────────────────────────────────────────
const SERVICES = [
  ["Réanimation", /(rea\b|reanimation|reanim)/], ["USIC", /(usic|soins intensifs cardio)/],
  ["Soins intensifs", /soins intensifs/], ["Urgences", /urgence/],
  ["Cardiologie", /cardio/], ["Neurologie", /neuro/], ["Pneumologie", /pneumo/],
  ["Gériatrie", /geriatr/], ["Maternité", /maternit/], ["Pédiatrie", /pediatr/],
  ["Chirurgie", /chir/], ["Médecine interne", /medecine interne/],
];

export function lireService(extrait) {
  const s = norm(extrait);
  if (!s) return null;
  return SERVICES.find(([, re]) => re.test(s))?.[0] ?? s.replace(/^(en|vers|au|a la|le|la|service( de)?)\s+/, "");
}

/** Fonctions de lecture par champ — un champ absent de ce tableau garde son texte. */
export const LECTEURS = {
  dose: lireDose,
  frequence: lireFrequence,
  duree: lireDuree,
  voie: lireVoie,
  debut: lireDebut,
  priorite: lirePriorite,
  lateralite: lireLateralite,
  service: lireService,
};
