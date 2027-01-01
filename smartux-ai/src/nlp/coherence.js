// ─────────────────────────────────────────────────────────────────────────────
//  NLP v2 — cohérence entre les ordres extraits et la phrase
//
//  Le modèle repère bien les médicaments mais se trompe parfois sur le SENS :
//  « ne pas arrêter le Plavix » devient un arrêt, « 500 mg ou 1 g » devient deux
//  prescriptions. Ces erreurs sont dangereuses ; elles sont corrigées ici par des
//  règles qui relisent la phrase, jamais par une valeur inventée.
// ─────────────────────────────────────────────────────────────────────────────

import { DB_MEDICAMENTS } from "../database.js";
import { norm, tokens, enChiffres, levenshtein } from "./texte.js";
import { lireDose, lireFrequence, lireDuree, lireVoie } from "./normalisation.js";
import { resoudreMedicament, mentionPatientDansTexte } from "./resolution.js";

const extrait = (texte, mode = "lexique") => ({ texte, origine: "phrase", mode });
const estMedicament = (o) => ["prescrire", "arreter", "modifier"].includes(o.type) && !!o.extraits.medicament;

// ── Repères dans la phrase ───────────────────────────────────────────────────

/** Mots de la phrase ; la ponctuation forte et les virgules deviennent un mot « , ». */
function decouper(phrase) {
  return norm(String(phrase)
    .replace(/\b(mme|mlle|mr|m|dr|pr)\./gi, "$1 ")
    .replace(/[;:!?\n]|\.(?=\s|$)|,(?!\d)/g, " , ")).split(" ").filter(Boolean);
}

/** Position (en mots) de la mention d'un médicament, à une faute près. */
function position(mots, mention) {
  const m = tokens(mention).filter((x) => x.length > 2)[0] ?? norm(mention);
  const exact = mots.indexOf(m);
  if (exact >= 0) return exact;
  return mots.findIndex((x) => m.length >= 5 && x.length >= 5 && levenshtein(x, m) <= (m.length >= 8 ? 2 : 1));
}

const VERBES = [
  ["arreter", /^(arret|stopp|suspend|interromp|cess(er|ez|e)$)/],
  ["modifier", /^(augment|diminu|modifi|redui|baiss|chang)/],
  ["transfert", /^(transfer|mut(er|ez|e)$)/],
  ["prescrire", /^(prescri|donn|mett|met(s|tez)?$|administr|introdui|debut|ajout|instaur|inject|demarr|(re)?commenc)/],
];
const verbe = (m) => VERBES.find(([, re]) => re.test(m))?.[0] ?? null;
const CLITIQUE = /^(l|le|la|les|lui|leur|en|y)$/;

/** Négation portée par le verbe en position i : "pas", "plus" ou null. */
function negation(mots, i) {
  let j = i - 1;
  while (CLITIQUE.test(mots[j] ?? "")) j--;
  const avant = mots[j];
  if (/^(pas|plus|jamais)$/.test(avant ?? "")) {
    const contexte = mots.slice(Math.max(0, j - 3), j);
    if (contexte.some((m) => /^(ne|n|surtout)$/.test(m)) || j === 0 || mots[j - 1] === ",") return avant === "plus" ? "plus" : "pas";
  }
  // « n'arrêtez pas », « arrête surtout pas »
  const apres = mots.slice(i + 1, i + 4).filter((m) => !CLITIQUE.test(m) && m !== "surtout");
  if (/^(pas|jamais)$/.test(apres[0] ?? "")) return "pas";
  if (apres[0] === "plus" && /^(ne|n)$/.test(avant ?? "")) return "plus";
  return null;
}

// ── Négations ────────────────────────────────────────────────────────────────

/**
 * « Ne pas arrêter X », « ne pas donner X » : aucun ordre. « Ne plus donner X » : un arrêt.
 * Un ordre qui porte sa propre posologie n'est pas visé par l'interdiction d'arrêter un autre.
 */
function appliquerNegations(etat, mots) {
  etat.ecartes = [];
  etat.ordres = etat.ordres.filter((o) => {
    if (!estMedicament(o)) return true;
    const pos = position(mots, o.extraits.medicament.texte);
    if (pos < 0) return true;
    let i = pos - 1;
    while (i >= 0 && mots[i] !== "," && !verbe(mots[i])) i--;
    if (i < 0 || mots[i] === ",") {
      // « Plavix : ne pas arrêter »
      if (o.type !== "arreter" || mots.slice(0, pos).some(verbe)) return true;
      i = mots.findIndex((m, k) => k > pos && verbe(m));
      if (i < 0) return true;
    }
    const type = verbe(mots[i]), neg = negation(mots, i);
    if (!neg) return true;
    if (type === "prescrire" && neg === "plus") {
      o.type = "arreter";
      o.extraits = { medicament: o.extraits.medicament };
      return true;
    }
    const posologie = o.extraits.dose || o.extraits.frequence;
    if (type === "arreter" && o.type !== "arreter" && posologie) return true;
    etat.ecartes.push({ type, medicament: o.extraits.medicament.texte });
    return false;
  });
}

// ── Récits ───────────────────────────────────────────────────────────────────

const RECIT = /^(prenait|prenaient|recevait|avait|etait|consommait|utilisait|tolerait)$/;

/** « Elle recevait du X à domicile » : un antécédent, tant qu'aucun verbe d'ordre n'apparaît. */
function ecarterRecits(etat, mots) {
  if (mots.some((m) => verbe(m) || /^(pass|poursui|continu|repren|reprise|relai)/.test(m))) return;
  etat.ordres = etat.ordres.filter((o) => {
    const pos = estMedicament(o) ? position(mots, o.extraits.medicament.texte) : -1;
    if (pos < 0) return true;
    const clause = mots.slice(mots.lastIndexOf(",", pos) + 1, pos);
    return !clause.some((m) => RECIT.test(m));
  });
}

// ── Remplacement ─────────────────────────────────────────────────────────────

/** « Remplacer A par B » : A est arrêté (et non modifié), B est prescrit. */
function appliquerRemplacement(etat, mots) {
  const v = mots.findIndex((m) => /^(remplac|substitu)/.test(m));
  const par = mots.findIndex((m, i) => v >= 0 && i > v && m === "par");
  if (par < 0) return;
  const pos = (o) => position(mots, o.extraits.medicament.texte);
  const meds = etat.ordres.filter(estMedicament);
  const nouveau = meds.find((o) => o.type !== "arreter" && pos(o) > par);
  if (!nouveau) return;
  nouveau.type = "prescrire";
  const anciens = meds.filter((o) => pos(o) > v && pos(o) < par);
  for (const o of anciens) { o.type = "arreter"; o.extraits = { medicament: o.extraits.medicament }; }
  if (!anciens.length) {
    const mention = mots.slice(v + 1, par).find((m) => m.length >= 4 && resoudreMedicament(m).statut !== "inconnu");
    if (mention) etat.ordres.unshift({ type: "arreter", extraits: { medicament: extrait(mention) } });
  }
}

// ── Doublons issus d'une seule mention ───────────────────────────────────────

const cle = (o) => {
  const r = resoudreMedicament(o.extraits.medicament.texte, o.extraits.voie && lireVoie(o.extraits.voie.texte));
  return norm(r.med?.inn ?? r.candidats?.[0]?.inn ?? o.extraits.medicament.texte);
};
const LIRE = { dose: lireDose, frequence: lireFrequence, duree: lireDuree, voie: lireVoie };
const sansLibelle = (v) => JSON.stringify(typeof v === "object" && v ? { ...v, libelle: null } : v);

function contradictoires(a, b) {
  return Object.entries(LIRE).some(([c, lire]) => a.extraits[c] && b.extraits[c] &&
    sansLibelle(lire(a.extraits[c].texte)) !== sansLibelle(lire(b.extraits[c].texte)));
}

/** « 500 mg ou 1 g », « 20 ou 40 mg » : les doses entre lesquelles la phrase ne tranche pas. */
function alternatives(phrase) {
  const NB = "(\\d+(?:\\.\\d+)?)", U = "(mg|g|µg|mcg|ui|unites?|ml|cps?|comprimes?|gelules?|sachets?|gouttes?|bouffees?)";
  return [...enChiffres(phrase).matchAll(new RegExp(`${NB} ?${U}? ou ${NB} ?${U}(?![a-z])`, "g"))]
    .flatMap(([, a, ua, b, ub]) => [lireDose(`${a} ${ua || ub}`), lireDose(`${b} ${ub}`)])
    .filter(Boolean).map((d) => `${d.mg ?? d.valeur}|${d.mg != null ? "mg" : d.unite}`);
}

function fusionnerDoublons(etat, mots) {
  const doses = alternatives(etat.phrase);
  const indecise = (o) => {
    const d = o.extraits.dose && lireDose(o.extraits.dose.texte);
    return !!d && doses.includes(`${d.mg ?? d.valeur}|${d.mg != null ? "mg" : d.unite}`);
  };
  const indecises = new Set(etat.ordres.filter((o) => o.type === "prescrire" && indecise(o)));
  for (const o of indecises) delete o.extraits.dose;   // le prescripteur choisira

  const gardes = [];
  for (const o of etat.ordres) {
    const mention = estMedicament(o) && o.extraits.medicament.texte;
    const jumeau = mention && gardes.find((g) => estMedicament(g) && cle(g) === cle(o));
    const uneSeuleMention = jumeau && mots.filter((_, i) => position(mots.slice(i, i + 1), mention) === 0).length === 1;
    if (uneSeuleMention && jumeau.type === "prescrire" && o.type === "prescrire" && !contradictoires(jumeau, o)) {
      jumeau.extraits = { ...o.extraits, ...jumeau.extraits };
      continue;
    }
    // « 20 mg pendant 5 jours puis stop » : la fin du traitement est déjà sa durée
    if (uneSeuleMention && jumeau.type === "prescrire" && o.type === "arreter" && jumeau.extraits.duree) continue;
    gardes.push(o);
  }
  etat.ordres = gardes;
}

// ── Lecture directe par règles ───────────────────────────────────────────────

const VOIE_EXPLICITE = /\b(iv|ivd|ivl|ivse|intra ?veineu(?:x|se)|sc|sous[- ]cutanee?|im|intra ?musculaire|per os|po)\b/;

/**
 * Lit dose, fréquence, durée et voie dans un bout de texte, sans modèle.
 * Chaque valeur est rendue sous la forme du plus court passage qui la porte.
 */
export function lireChamps(texte) {
  // « dans 3 jours », « depuis 5 jours » : une date, pas une durée de traitement
  const t = enChiffres(texte).replace(/\b(dans|depuis|il y a) \d+ ?[a-z]+/g, " ").replace(/\s+/g, " ").trim();
  const passage = (source, lire) => {
    const cible = lire(source);
    if (cible == null) return null;
    const mots = source.split(" ");
    for (let n = 1; n <= mots.length; n++) for (let i = 0; i + n <= mots.length; i++) {
      const p = mots.slice(i, i + n).join(" ");
      if (sansLibelle(lire(p)) === sansLibelle(cible)) return p.replace(/^[,.]+|[,.]+$/g, "");
    }
    return null;
  };
  const champs = {};
  const frequence = passage(t, lireFrequence);
  if (frequence) champs.frequence = frequence;
  const reste = frequence ? t.replace(frequence, " , ").replace(/\s+/g, " ") : t;
  for (const [c, lire] of [["dose", lireDose], ["duree", lireDuree]]) {
    const p = passage(reste, lire);
    if (p) champs[c] = p;
  }
  const voie = t.match(VOIE_EXPLICITE);
  if (voie) champs.voie = voie[0];
  return champs;
}

/** Portion de texte propre à chaque médicament : de sa mention à celle du suivant. */
export function segments(texte, mentions) {
  const mots = decouper(texte);
  const pos = mentions.map((m) => position(mots, m));
  const bornes = pos.filter((p) => p >= 0).sort((a, b) => a - b);
  return pos.map((p) => (p < 0 ? null : mots.slice(p + 1, bornes.find((b) => b > p) ?? mots.length).join(" ")));
}

/** « Vancomycine … IV … » : voie écrite dans la phrase mais oubliée par le modèle. */
function completerVoies(etat) {
  const meds = etat.ordres.filter((o) => o.type === "prescrire" && o.extraits.medicament);
  segments(etat.phrase, meds.map((o) => o.extraits.medicament.texte)).forEach((s, i) => {
    const voie = !meds[i].extraits.voie && s?.match(VOIE_EXPLICITE);
    if (voie && !/\b(pas|sans|ni)\b[^,]*$/.test(s.slice(0, voie.index))) meds[i].extraits.voie = extrait(voie[0]);
  });
}

// ── Condition et motif oubliés ───────────────────────────────────────────────

const MOTIF = /^(chute|trauma|douleur|suspicion|bilan|controle|dyspnee|fievre|malaise|entorse|cephalee|vomissement|saignement|toux|perte de connaissance|deficit|confusion|oedeme|fracture|surveillance)/;

function completerContexte(etat) {
  const clauses = etat.phrase.split(/[,;:]\s+/).map((c) => c.trim().replace(/[.!]+$/, ""));
  // « Quand il a mal, lui donner … », « En cas de fièvre, … » : une condition, donc « si besoin »
  const [seul, autre] = etat.ordres.filter((o) => o.type === "prescrire");
  if (seul && !autre && clauses.length > 1 && !seul.extraits.si_besoin && /^(quand|si|en cas de|en cas d) /.test(norm(clauses[0]))) {
    seul.extraits.si_besoin = extrait(clauses[0][0].toLowerCase() + clauses[0].slice(1));
  }
  // « Scanner cérébral, chute dans l'escalier » : un motif courant isolé entre virgules
  const examens = etat.ordres.filter((o) => o.type === "examen");
  if (examens.length === 1 && !examens[0].extraits.indication) {
    const motif = clauses.slice(1).find((c) => MOTIF.test(norm(c)));
    if (motif) examens[0].extraits.indication = extrait(motif);
  }
}

// ── Filet de sécurité : le modèle n'a vu aucun ordre ─────────────────────────

const LIVRET = [...new Set(DB_MEDICAMENTS.flatMap((m) => [norm(m.brand).split(" ")[0], norm(m.inn).split(/[ /]/)[0]]))].filter((m) => m.length >= 5);
const duLivret = (m) => m.length >= 5 && LIVRET.some((l) => l === m || levenshtein(l, m) <= (l.length >= 8 ? 2 : 1));
/** Médicaments du livret nommés dans un texte, sans doublon. */
export const medicamentsCites = (texte) => [...new Set(decouper(texte).filter(duLivret))];
/** Mots qui peuvent accompagner un médicament dans un ordre télégraphique (« Seresta pour M. Durand »). */
const MOTS_NEUTRES = /^(pour|pr|chez|a|au|de|du|des|d|le|la|les|l|m|mr|mme|mlle|monsieur|madame|patient|patiente|chambre|ch|lit|pendant|pdt|et|en|per|os|po|iv|sc|im|matin|midi|soir|coucher|jours?|j|semaines?|mois|fois|x|par|toutes?|ttes|h|heures?|mg|g|ui|cp|comprimes?|gelules?|,)$/;

/**
 * Ordres lus directement quand le modèle n'en renvoie aucun : la phrase COMMENCE par
 * un verbe d'ordre, ou n'est faite que d'un médicament du livret et d'un patient.
 * Un récit (« il prenait du Lasilix ») ne remplit aucune de ces conditions.
 */
export function ordresDansTexte(phrase) {
  const mots = decouper(phrase);
  const type = verbe(mots[0] ?? "");
  const { mention } = mentionPatientDansTexte(phrase);
  if (type === "transfert") return mention ? [{ type: "transfert", extraits: {} }] : [];
  if (type && negation(mots, 0)) return [];

  const meds = medicamentsCites(phrase);
  if (!meds.length || mots.filter(verbe).length > 1) return [];
  if (!type) {
    const noms = tokens(mention);
    const autres = mots.filter((m) => !meds.includes(m) && !noms.includes(m) && !MOTS_NEUTRES.test(m) && !/\d/.test(m));
    if (mots[0] !== meds[0] || autres.length) return [];
  }
  return segments(phrase, meds).map((s, i) => {
    const champs = type === "arreter" ? {} : lireChamps(s);
    return {
      type: type ?? "prescrire",
      extraits: { medicament: extrait(meds[i]), ...Object.fromEntries(Object.entries(champs).map(([c, t]) => [c, extrait(t)])) },
    };
  });
}

/** Toutes les relectures, dans l'ordre. Modifie et renvoie l'état. */
export function relire(etat) {
  const mots = decouper(etat.phrase);
  appliquerNegations(etat, mots);
  ecarterRecits(etat, mots);
  appliquerRemplacement(etat, mots);
  fusionnerDoublons(etat, mots);
  completerVoies(etat);
  completerContexte(etat);
  return etat;
}
