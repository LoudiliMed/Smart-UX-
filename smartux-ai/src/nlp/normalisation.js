// ─────────────────────────────────────────────────────────────────────────────
//  NLP v2 — normalisation par règles
//  Chaque fonction prend un extrait recopié de la phrase et renvoie une valeur
//  structurée, ou null si l'extrait n'est pas interprétable. Aucun appel au LLM.
// ─────────────────────────────────────────────────────────────────────────────

import { norm, enChiffres } from "./texte.js";

const NB = "(\\d+(?:\\.\\d+)?)";   // après enChiffres(), un nombre s'écrit toujours ainsi

// ── Dose ─────────────────────────────────────────────────────────────────────
const UNITES = [
  [/^mg\/kg$/, "mg/kg"], [/^(mg|milligrammes?)$/, "mg"], [/^(g|gr|grammes?)$/, "g"],
  [/^(µg|mcg|ug|microgrammes?)$/, "µg"], [/^(ui|unites?|u)$/, "UI"], [/^ml$/, "mL"],
  [/^(cps?|comprimes?)$/, "comprimé"], [/^gelules?$/, "gélule"], [/^sachets?$/, "sachet"],
  [/^(gouttes?|gttes?|gtt)$/, "goutte"], [/^bouff(ees?|s)?$/, "bouffée"], [/^(ampoules?|amp)$/, "ampoule"],
];
const MOTIF_UNITE = "(mg\\/kg|mg|milligrammes?|grammes?|gr|g|µg|mcg|ug|microgrammes?|ui|unites?|u|ml|cps?|comprimes?|gelules?|sachets?|gouttes?|gttes?|gtt|bouff(?:ees?|s)?|ampoules?|amp)";

export function lireDose(extrait) {
  const s = enChiffres(extrait);
  // « 500 mg ou 1 g », « 1 à 2 comprimés » : pas une dose, un choix à trancher par le prescripteur
  if (new RegExp(`${NB}\\s*(${MOTIF_UNITE})?\\s+(ou|a)\\s+${NB}\\s*${MOTIF_UNITE}(?![a-z])`).test(s)) return null;
  const m = s.match(new RegExp(`${NB}\\s*${MOTIF_UNITE}(?![a-z])`));
  if (!m || !(parseFloat(m[1]) > 0)) return null;
  const valeur = parseFloat(m[1]);
  const unite = UNITES.find(([re]) => re.test(m[2]))?.[1];
  if (!unite) return null;
  const mg = unite === "g" ? valeur * 1000 : unite === "mg" ? valeur : unite === "µg" ? valeur / 1000 : null;
  return { valeur, unite, mg, libelle: `${valeur} ${unite}` };
}

/** Une dose exprimée en unités de prise (comprimé, gélule…) implique la voie orale. */
export const UNITES_ORALES = new Set(["comprimé", "gélule", "sachet", "goutte"]);

// ── Fréquence ────────────────────────────────────────────────────────────────
//  Moments de prise : [nom en énumération, nom seul, motif]. « ce soir », « demain
//  matin », « dès ce midi » disent un début, pas une fréquence.
const DEBUT = "(?<!\\b(?:ce|demain|apres-demain|hier) )";
const MOMENTS = [
  ["matin", "le matin", new RegExp(`${DEBUT}\\bmat(?:in)?s?\\b`)],
  ["réveil", "au réveil", /\breveil\b/],
  ["midi", "le midi", new RegExp(`${DEBUT}(?<!apres[- ])\\bmidis?\\b`)],
  ["après-midi", "l'après-midi", /\bapres[- ]midi\b/],
  ["soir", "le soir", new RegExp(`${DEBUT}\\bsoirs?\\b`)],
  ["coucher", "au coucher", /\bcoucher\b/],
];
const enumerer = (l) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} et ${l.at(-1)}`);

/** Rythmes qui ne sont pas quotidiens : ni « le matin » ni un nombre de prises par jour ne les résument. */
const PAS_QUOTIDIEN = /\bjours? sur\b|\b1 ?j(?:our)? ?\/ ?\d|(par|\/) ?(sem|semaine|mois)\b|hebdo|mensuel|tous les \d+ jours/;

function lireMoments(s) {
  // Schéma « 1-0-1 » (matin-midi-soir, puis coucher)
  const schema = s.match(/(?<![\d-])(\d)\s*-\s*(\d)\s*-\s*(\d)(?:\s*-\s*(\d))?(?![\d-])/);
  let presents;
  if (schema) {
    presents = [0, 2, 4, 5].map((m, i) => ({ m: MOMENTS[m], n: Number(schema[i + 1] || 0) })).filter((x) => x.n > 0);
  } else {
    // « le soir au coucher », « le matin au réveil » : une seule prise
    const t = s.replace(/\bsoir (au |avant le )coucher\b/g, "coucher").replace(/\bmatin (au )reveil\b/g, "reveil");
    presents = MOMENTS.filter(([, , re]) => re.test(t)).map((m) => {
      const q = t.match(new RegExp(`(\\d+(?:\\.\\d+)?) ?(?:cps?|comprimes?|gelules?|sachets?)? ?(?:le |a |au )?(?:${m[2].source})`));
      return { m, n: q ? parseFloat(q[1]) : null };
    });
  }
  if (!presents.length) return null;
  const jeun = /\ba jeun\b/.test(s) ? " à jeun" : "";
  const quantites = presents.map((x) => x.n ?? 1);
  const inegales = quantites.some((n) => n !== quantites[0]);
  const moment = inegales
    ? enumerer(presents.map((x, i) => `${String(quantites[i]).replace(".", ",")} ${x.m[1]}`))
    : (presents.length === 1 ? presents[0].m[1] : enumerer(presents.map((x) => x.m[0]))) + jeun;
  const unites = quantites.reduce((a, b) => a + b, 0);
  return {
    type: "n_par_jour", prises_par_jour: presents.length, moment, libelle: moment,
    ...(unites !== presents.length && { unites_par_jour: unites }),
  };
}

export function lireFrequence(extrait) {
  const s = enChiffres(extrait);
  if (!s || PAS_QUOTIDIEN.test(s)) return null;
  let m;
  if ((m = s.match(new RegExp(`${NB}\\s*(x|fois|prises?)\\s*(\\/|par|p)?\\s*(j|jour|jours|24 ?h)\\b`))) ||
      (m = s.match(/(\d+)\s*\/\s*(j|jour|24 ?h)\b/))) {
    const n = parseFloat(m[1]);
    if (n > 0) return { type: "n_par_jour", prises_par_jour: n, libelle: `${n} fois par jour` };
  }
  if ((m = s.match(new RegExp(`(?:t(?:ou)?te?s? les|\\bq|\\/)\\s*${NB}\\s*(h|heures?)\\b`)))) {
    const h = parseFloat(m[1]);
    if (h === 24) return { type: "n_par_jour", prises_par_jour: 1, libelle: "1 fois par jour" };
    if (h > 0) return { type: "intervalle", intervalle_h: h, prises_par_jour: Math.round(24 / h), libelle: `toutes les ${h} h` };
  }
  const moments = lireMoments(s);
  if (moments) return moments;
  if (/\ba jeun\b/.test(s)) return { type: "n_par_jour", prises_par_jour: 1, moment: "à jeun", libelle: "à jeun" };
  if (/(quotidien|par jour|par 24 ?h)/.test(s)) {
    return { type: "n_par_jour", prises_par_jour: 1, libelle: "1 fois par jour" };
  }
  if (/(dose unique|1 seule fois|en 1 prise|prise unique)/.test(s)) return { type: "unique", prises_par_jour: 1, libelle: "dose unique" };
  return null;
}

// ── Durée ────────────────────────────────────────────────────────────────────
export function lireDuree(extrait) {
  const s = enChiffres(extrait);
  if (!s) return null;
  if (/(nouvel ordre|long cours|\bjno\b|a vie|reevaluation)/.test(s)) {
    return { jours: null, jusqu_a_nouvel_ordre: true, libelle: "jusqu'à nouvel ordre" };
  }
  if (/\d ?(j|jours?|semaines?|mois)? (a|ou) \d/.test(s)) return null;   // « 5 à 7 jours » : à trancher
  // Unités anglaises aussi : certains modèles traduisent malgré la consigne (« 10 days ») ;
  // l'ancrage retrouve alors « 10 jours » dans la phrase par équivalence de valeur.
  const m = s.match(new RegExp(`${NB}\\s*(jours?|j|days?|semaines?|sem|weeks?|mois?|months?|heures?|hours?|h)\\b`));
  if (!m) return null;
  const n = parseFloat(m[1]);
  const u = m[2];
  const jours = u.startsWith("sem") || u.startsWith("week") ? n * 7
    : u.startsWith("moi") || u.startsWith("month") ? n * 30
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
  const m = enChiffres(extrait).match(new RegExp(`dans ${NB}\\s*(minutes?|min|heures?|h|jours?|j)\\b`));
  if (m) return { immediat: false, delai: { valeur: parseFloat(m[1]), unite: m[2][0] === "m" ? "min" : m[2][0] === "h" ? "h" : "j" }, libelle: s };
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
  if (/(bilateral|deux cotes|2 cotes)/.test(s)) return "Bilatéral";
  if (/\b(droite?|dt|dte)\b|^d$/.test(s)) return "Droit";
  if (/\b(gauche|gche|gch)\b|^g$/.test(s)) return "Gauche";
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
