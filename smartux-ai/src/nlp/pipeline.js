// ─────────────────────────────────────────────────────────────────────────────
//  NLP v2 — orchestrateur
//
//   extraction LLM ─► ancrer() ─► état ─► analyser() ─► ordres + alertes + questions
//                                   ▲                         │
//                                   └── appliquerReponse*() ◄─┘  (une réponse par question)
//                                   └── appliquerSaisies()  ◄─┘  (cases « à préciser » remplies)
//
//  L'« état » ne contient que des extraits ancrés dans le texte saisi : tout le
//  reste (valeurs, complétude, alertes) est recalculé à chaque appel, côté
//  serveur, ce qui empêche un client de contourner les contrôles.
// ─────────────────────────────────────────────────────────────────────────────

import { trouverExtrait, norm, tokens, enChiffres, levenshtein } from "./texte.js";
import { CHAMPS_ORDRE, TYPES_ORDRE } from "./schema.js";
import { LECTEURS, lireVoie, lireFrequence, lireDuree, lirePriorite, UNITES_ORALES } from "./normalisation.js";
import {
  resoudreMedicament, resoudrePatient, voieParDefaut, voiesDe, profilPatient, nomPatient, mentionPatientDansTexte,
} from "./resolution.js";
import { dosagesDisponibles } from "./referentiel.js";
import { champsManquants, controler, OBLIGATOIRES } from "./completude.js";
import { planifierQuestions, libelleOrdre } from "./questions.js";
import { rediger, phraseOrdre, entetePatient, texteDose } from "./redaction.js";
import { examensDansTexte } from "./filtre.js";
import { relire, ordresDansTexte, lireChamps, segments } from "./coherence.js";

const clone = (x) => JSON.parse(JSON.stringify(x));

/** Un moment (« demain matin ») rangé en priorité n'est pas le motif d'un examen. */
const MOMENT = /\b(demain|aujourd|ce (matin|midi|soir|jour)|cette nuit|dans \d|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|\d+ ?h)\b/;

const NEGATION = /^(pas|ne|ni|sans|eviter|surtout pas|jamais|aucun)\b/;

/**
 * Le modèle trouve parfois la bonne information mais la range dans la mauvaise
 * case (« maximum 4 fois par jour » en priorité, « suite à une chute » en
 * commentaire). Le code la reclasse d'après son contenu.
 */
function reclasser(o) {
  const e = o.extraits;
  const medicament = o.type === "prescrire" || o.type === "modifier";
  for (const champ of ["commentaire", "priorite"]) {
    const ex = e[champ];
    if (!ex) continue;
    const texte = norm(ex.texte);
    // La voie est recopiée, pas déplacée : le commentaire peut porter autre chose (« IV lente »)
    if (medicament && !e.voie && !NEGATION.test(texte) && lireVoie(ex.texte)) {
      e.voie = { ...ex, reclasse_depuis: champ };
      if (texte.split(" ").length <= 2) { delete e[champ]; continue; }
    }
    let cible = null;
    if (medicament && !e.frequence && lireFrequence(ex.texte)) cible = "frequence";
    else if (medicament && !e.duree && lireDuree(ex.texte)) cible = "duree";
    else if (o.type === "examen" && !e.indication && !NEGATION.test(texte) &&
      (champ === "commentaire" || (!lirePriorite(ex.texte) && !MOMENT.test(texte)))) cible = "indication";
    if (cible) {
      e[cible] = { ...ex, reclasse_depuis: champ };
      delete e[champ];
    }
  }
  return o;
}

/**
 * « Lovenox et Kardégic pendant 10 jours » : un attribut placé après des
 * médicaments simplement coordonnés vaut pour chacun d'eux. Jamais la dose
 * (propre à chaque molécule), et pas quand chaque médicament a ses propres
 * attributs (« Coumadine 5mg le soir et Advil … pendant 3 jours »).
 */
const PARTAGEABLES = ["voie", "frequence", "duree", "debut", "si_besoin"];
const SEULEMENT_COORDINATION = /^[\s,]*(et|ainsi que|plus|avec|\+)?[\s,]*$/;

function propagerAttributsPartages(etat) {
  const p = norm(etat.phrase);
  const meds = etat.ordres
    .filter((o) => o.type === "prescrire" && o.extraits.medicament)
    .map((o) => {
      const nom = norm(o.extraits.medicament.texte);
      return { o, pos: p.indexOf(nom), fin: p.indexOf(nom) + nom.length };
    })
    .filter((m) => m.pos >= 0)
    .sort((a, b) => a.pos - b.pos);

  const groupes = [];
  for (const m of meds) {
    const g = groupes.at(-1);
    if (g && SEULEMENT_COORDINATION.test(p.slice(g.at(-1).fin, m.pos))) g.push(m);
    else groupes.push([m]);
  }

  for (const g of groupes.filter((x) => x.length > 1)) {
    const finGroupe = g.at(-1).fin;
    for (const champ of PARTAGEABLES) {
      const source = g.map((m) => m.o.extraits[champ])
        .find((ex) => ex && p.indexOf(norm(ex.texte), finGroupe) !== -1);
      if (!source) continue;
      for (const m of g) if (!m.o.extraits[champ]) m.o.extraits[champ] = { ...source, partage: true };
    }
  }
  return etat;
}

/**
 * Le modèle a reformulé (« maximum 3 fois par jour » pour « jusqu'à 3 fois par
 * jour ») : on cherche dans la phrase un passage qui, lu par les mêmes règles,
 * donne la même valeur. C'est ce passage de la phrase qui est retenu, jamais la
 * reformulation — la garantie « tout vient du texte saisi » est conservée.
 */
const CHAMPS_EQUIVALENCE = ["frequence", "duree", "dose", "voie", "lateralite"];
const memeValeur = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function passageEquivalent(valeur, champ, texte) {
  const lire = LECTEURS[champ];
  if (!CHAMPS_EQUIVALENCE.includes(champ) || !lire) return null;
  const cible = lire(valeur);
  if (cible == null) return null;
  // On compare les valeurs structurées, pas les libellés recopiés
  const cle = (v) => (typeof v === "object" ? { ...v, libelle: undefined } : v);
  const mots = enChiffres(texte).split(" ");
  for (let n = 1; n <= 6; n++) {
    for (let i = 0; i + n <= mots.length; i++) {
      const passage = mots.slice(i, i + n).join(" ");
      if (passage.length < 2) continue;   // « d » de « d'une » n'est pas « droit »
      const v = lire(passage);
      if (v != null && memeValeur(cle(v), cle(cible))) return passage;
    }
  }
  return null;
}

const MOTS_VIDES = /^(de|du|des|d|le|la|les|l|un|une|a|au|aux|en|pour)$/;

/**
 * Le modèle rétablit un article ou saute un mot (« IRM du genou » pour « IRM genou »,
 * « doppler des membres » pour « doppler bilatéral des membres ») : accepté si tous les
 * mots pleins figurent dans la phrase, dans l'ordre et groupés, sans négation sautée.
 */
function motsDansOrdre(valeur, texte) {
  const cherches = tokens(valeur).filter((m) => !MOTS_VIDES.test(m));
  const mots = tokens(texte).filter((m) => !MOTS_VIDES.test(m));
  if (cherches.length < 2) return false;
  const pareil = (a, b) => a === b || (!/\d/.test(a + b) && Math.min(a.length, b.length) >= 5 && levenshtein(a, b) <= 1);
  return mots.some((_, debut) => {
    let i = debut, k = 0;
    for (; i < mots.length && i < debut + cherches.length + 2 && k < cherches.length; i++) {
      if (pareil(mots[i], cherches[k])) k++;
      else if (k === 0 || /^(pas|sans|ni|ne|non)$/.test(mots[i])) return false;
    }
    return k === cherches.length;
  });
}

// ── 1. Ancrage : on ne garde que ce qui figure réellement dans le texte ──────
export function ancrer(extraction, texte, origine = "phrase") {
  const rejetes = [];
  const ancre = (valeur, ordre, champ) => {
    if (typeof valeur !== "string" || !valeur.trim()) return null;
    const trouve = trouverExtrait(valeur, texte);
    if (trouve) return { texte: valeur.trim(), origine, mode: trouve.mode };
    // Reformulé, et parfois aussi rangé dans la mauvaise case (« maximum 3 fois par
    // jour » en priorité) : le reclassement par contenu le remettra à sa place.
    const equivalent = passageEquivalent(valeur, champ, texte) ??
      (["priorite", "commentaire"].includes(champ)
        ? passageEquivalent(valeur, "frequence", texte) ?? passageEquivalent(valeur, "duree", texte)
        : null);
    if (equivalent) return { texte: equivalent, origine, mode: "equivalent" };
    if (["examen", "indication", "commentaire"].includes(champ) && motsDansOrdre(valeur, texte)) {
      return { texte: valeur.trim(), origine, mode: "approx" };
    }
    rejetes.push({ ordre, champ, texte: valeur });
    return null;
  };

  const ordres = (Array.isArray(extraction?.ordres) ? extraction.ordres : [])
    .filter((o) => TYPES_ORDRE.includes(o?.type))
    .map((o, i) => {
      const extraits = {};
      for (const champ of CHAMPS_ORDRE) {
        const e = ancre(o[champ], i, champ);
        if (e) extraits[champ] = e;
      }
      return reclasser({ type: o.type, extraits });
    })
    // Un ordre sans son élément central n'en est pas un : une « allergie » sans
    // substance, un « examen » sans examen… (souvent une négation mal classée).
    // Le transfert sans service reste : la destination sera demandée.
    .filter((o) => o.type === "transfert" || !!o.extraits[OBLIGATOIRES[o.type][0]]);

  return {
    patient: ancre(extraction?.patient, null, "patient"),
    chambre: ancre(extraction?.chambre, null, "chambre"),
    ordres,
    rejetes,
  };
}

export function nouvelEtat(phrase, extraction) {
  const etat = {
    phrase, reponses: [], patient_force: null,
    intention: extraction?.intention ?? null,
    ...ancrer(extraction, phrase),
  };
  // Aucun ordre vu par le modèle, mais un ordre lisible par règles (hors question)
  if (!etat.ordres.length && etat.intention !== "question") {
    etat.ordres = ordresDansTexte(phrase);
    if (!etat.ordres.length) etat.ordres = examensDansTexte(phrase);
  }
  return relire(propagerAttributsPartages(etat));
}

export { prefiltrer, decider, reponseFiltre } from "./filtre.js";

// ── 2. Analyse : normalisation, référentiel, complétude, contrôles, questions ─
function valeursOrdre(extraits, type) {
  const v = {};
  for (const champ of CHAMPS_ORDRE) {
    const e = extraits[champ];
    if (!e || champ === "medicament") continue;
    v[champ] = LECTEURS[champ] ? LECTEURS[champ](e.texte) : e.texte;
  }
  if (extraits.medicament) {
    v.medicament = resoudreMedicament(extraits.medicament.texte, v.voie);
  }
  // Voie déduite seulement pour une prescription, et si elle n'a pas été dite
  if (!extraits.voie && type === "prescrire") {
    const med = v.medicament?.statut === "ok" ? v.medicament.med : null;
    v.voie = med ? voieParDefaut(med) : UNITES_ORALES.has(v.dose?.unite) ? "Per os" : null;
    v.voie_deduite = v.voie != null;
  }
  return v;
}

export function analyser(etat, contexte = {}, actifs = []) {
  let patient;
  if (etat.patient_force != null) {
    patient = { statut: "ok", patient: (resoudrePatient("", null, { patient_id: etat.patient_force })).patient, source: "reponse" };
  } else {
    patient = resoudrePatient(etat.patient?.texte, etat.chambre?.texte, contexte);
    // Patient non extrait, ou introuvable : le code cherche lui-même dans la phrase
    if (patient.statut === "manquant" || patient.statut === "inconnu") {
      const repli = mentionPatientDansTexte(etat.phrase);
      if (repli.mention || repli.chambre) {
        const r = resoudrePatient(repli.mention, repli.chambre, contexte);
        if (r.statut !== "inconnu") patient = r;
      }
    }
  }
  const profil = patient.statut === "ok" ? profilPatient(patient.patient) : null;

  const ordres = etat.ordres.map((o, index) => {
    const ordre = { index, type: o.type, extraits: o.extraits, valeurs: valeursOrdre(o.extraits, o.type) };
    ordre.manquants = champsManquants(ordre);
    ordre.suggestions = suggestionsOrdre(ordre);
    ordre.libelle = libelleOrdre(ordre);
    ordre.redaction = rediger(ordre);
    ordre.phrase = phraseOrdre(ordre);
    return ordre;
  });

  const actifsPatient = patient.statut === "ok"
    ? actifs.filter((rx) => rx.patient_id === patient.patient.patient_id && !rx.is_cancelled)
    : [];
  const alertes = controler(ordres, profil, actifsPatient);
  for (const [i, x] of (etat.ecartes || []).entries()) {
    alertes.push({ id: `NEGATION-${i}`, gravite: "INFO", ordre: null, message: messageEcarte(x) });
  }
  const questions = ordres.length ? planifierQuestions(patient, ordres) : [];

  return {
    etat,
    patient: { ...patient, profil, entete: patient.statut === "ok" ? entetePatient(patient.patient, profil) : null },
    ordres,
    alertes,
    questions,
    vide: ordres.length === 0,
    pret: ordres.length > 0 && questions.length === 0,
    bloquant: alertes.some((a) => a.gravite === "CRITIQUE"),
  };
}

/** Consigne négative comprise mais sans ordre à créer : le soignant doit le savoir. */
export const messageEcarte = ({ type, medicament }) =>
  `« Ne pas ${{ arreter: "arrêter", modifier: "modifier", prescrire: "donner" }[type]} ${medicament} » : aucun ordre créé.`;

/**
 * Valeurs proposées dans les cases « à préciser » : seulement des listes
 * officielles ou fermées (dosages commercialisés, voies du médicament, côté).
 */
function suggestionsOrdre(o) {
  const s = {};
  const r = o.valeurs.medicament;
  const med = r?.statut === "ok" ? r.med : null;
  if (o.manquants.includes("dose") && med) {
    s.dose = dosagesDisponibles(med, o.valeurs.voie).slice(0, 8).map((d) => d.libelle);
  }
  if (o.manquants.includes("voie")) s.voie = r?.options || (med ? voiesDe(med) : []);
  if (o.manquants.includes("lateralite")) s.lateralite = ["Droit", "Gauche", "Bilatéral"];
  return s;
}

// ── 3. Réponses aux questions ────────────────────────────────────────────────

/**
 * Met en forme une saisie courte (« 10 » → « 10 jours », « 2 » → « 2 fois par
 * jour », « 40 » → « 40 mg » si l'unité du médicament est sans ambiguïté) et
 * vérifie qu'elle est lisible. Renvoie null sinon.
 */
function lireSaisie(champ, brut, uniteDose = null) {
  let t = brut;
  if (champ === "duree" && /^\d+([.,]\d+)?$/.test(t)) t = `${t} jours`;
  if (champ === "frequence" && /^\d+$/.test(t)) t = `${t} fois par jour`;
  if (champ === "dose" && uniteDose && /^\d+([.,]\d+)?$/.test(t)) t = `${t} ${uniteDose}`;
  const lecteur = champ === "voie" ? lireVoie : LECTEURS[champ];
  if (lecteur && lecteur(t) == null) return null;
  return t;
}

/** Réponse courte lisible par règles (« 5 », « IV », « Jean Dupont »). Renvoie null sinon. */
export function appliquerReponseSimple(etat, question, reponse) {
  const t = String(reponse || "").trim();
  if (!t) return null;
  const e = clone(etat);
  e.reponses.push({ question: question.id, texte: t });

  if (question.champs[0] === "patient") {
    const r = resoudrePatient(t, null, {});
    const parmi = (p) => !question.options?.length || question.options.includes(nomPatient(p));
    const choix = r.statut === "ok" ? [r.patient] : (r.candidats || []);
    const retenus = choix.filter(parmi);
    if (retenus.length !== 1) return null;
    e.patient_force = retenus[0].patient_id;
    return e;
  }

  // Plusieurs champs ou plusieurs médicaments : lus par règles quand chacun est nommé sans ambiguïté
  if (question.champs.length > 1 || question.cibles.length > 1) {
    const lus = lireReponseMultiple(e, question, t);
    if (lus) return lus;
  }
  if (question.champs.length !== 1 || question.champs[0] === "modification") return null;
  const champ = question.champs[0];
  const texte = lireSaisie(champ, t);
  if (texte == null) return null;

  for (const i of question.cibles) {
    e.ordres[i].extraits[champ] = { texte, origine: "reponse", mode: "exact" };
  }
  return e;
}

const LISIBLES = ["dose", "frequence", "duree", "voie"];

/** « 3 fois par jour », « A 1 g le matin, B 20 mg le soir » : complète l'état, ou null si rien n'est lisible. */
function lireReponseMultiple(e, question, reponse) {
  if (!question.champs.every((c) => LISIBLES.includes(c))) return null;
  const cibles = question.cibles.map((i) => e.ordres[i]);
  let textes = [reponse];
  if (cibles.length > 1) {
    textes = segments(reponse, cibles.map((o) => o.extraits.medicament?.texte || ""));
    // Médicaments non nommés : la réponse vaut pour tous, sauf une dose, propre à chaque molécule
    if (textes.every((s) => s == null)) {
      if (lireChamps(reponse).dose) return null;
      textes = cibles.map(() => reponse);
    }
  }
  let trouves = 0;
  cibles.forEach((o, k) => {
    const lus = textes[k] ? lireChamps(textes[k]) : {};
    for (const c of question.champs) if (lus[c]) {
      o.extraits[c] = { texte: lus[c], origine: "reponse", mode: "exact" };
      trouves++;
    }
  });
  return trouves ? e : null;
}

/** Champs qu'on peut compléter directement dans une case « à préciser ». */
export const CHAMPS_SAISISSABLES = [
  "medicament", "dose", "voie", "frequence", "duree", "indication", "examen", "lateralite", "service", "allergene",
];

const AIDE_SAISIE = {
  dose: "Indiquez la quantité et l'unité (ex : 40 mg, 1 g, 2 comprimés)",
  frequence: "Ex : 2 fois par jour, toutes les 8 h, matin et soir",
  duree: "Ex : 10 jours, 2 semaines",
  voie: "Ex : per os, IV, SC",
  lateralite: "Droit, gauche ou bilatéral",
  service: "Ex : réanimation, cardiologie",
};

/** Unité de dose déductible sans ambiguïté : tous les dosages commercialisés l'emploient. */
function uniteUnique(o) {
  const r = valeursOrdre(o.extraits, o.type).medicament;
  if (r?.statut !== "ok") return null;
  const unites = new Set(dosagesDisponibles(r.med).map((d) => d.unite));
  return unites.size === 1 ? [...unites][0] : null;
}

/**
 * Saisie directe dans les cases « à préciser » de l'ordonnance, sans passer par
 * le modèle : chaque valeur vise un champ précis d'un ordre précis.
 * @param saisies [{index, champ, texte}]
 * @returns {{etat, erreurs: [{index, champ, texte, message}]}}
 */
export function appliquerSaisies(etat, saisies = []) {
  const e = clone(etat);
  const erreurs = [];
  const retenues = [];
  for (const { index, champ, texte } of saisies) {
    const t = String(texte ?? "").trim();
    const o = e.ordres[index];
    if (!t || !o || !CHAMPS_SAISISSABLES.includes(champ)) continue;
    const lu = lireSaisie(champ, t, champ === "dose" ? uniteUnique(o) : null);
    if (lu == null) {
      erreurs.push({ index, champ, texte: t, message: AIDE_SAISIE[champ] || "Valeur non reconnue" });
      continue;
    }
    o.extraits[champ] = { texte: lu, origine: "saisie", mode: "exact" };
    retenues.push({ index, champ, texte: lu });
  }
  if (retenues.length) e.reponses.push({ saisies: retenues });
  return { etat: e, erreurs };
}

/** Réponse riche, passée par le LLM puis ancrée dans le texte de la réponse. */
export function appliquerReponseExtraite(etat, question, reponse, extraction) {
  const e = clone(etat);
  e.reponses.push({ question: question.id, texte: String(reponse).trim() });
  const sources = ancrer(extraction, reponse, "reponse").ordres;
  if (!sources.length) return e;

  const visees = question.champs.includes("modification")
    ? ["dose", "frequence", "voie", "duree"]
    : question.champs;

  question.cibles.forEach((idx, k) => {
    const cible = e.ordres[idx];
    let src = sources.length === 1 ? sources[0] : null;
    if (!src) {
      // Plusieurs ordres dans la réponse : on apparie par médicament, sinon par position
      const id = resoudreMedicament(cible.extraits.medicament?.texte).med?.id;
      src = sources.find((s) => id && s.extraits.medicament &&
        resoudreMedicament(s.extraits.medicament.texte).med?.id === id) || sources[k] || sources.at(-1);
    }
    for (const c of visees) if (src.extraits[c]) cible.extraits[c] = src.extraits[c];
    // Les autres informations données au passage complètent sans écraser
    for (const [c, ex] of Object.entries(src.extraits)) {
      if (c !== "medicament" && !cible.extraits[c]) cible.extraits[c] = ex;
    }
  });
  return e;
}

// ── 4. Lignes prêtes pour la table `prescriptions` ───────────────────────────
const ACTION_HISTORIQUE = {
  prescrire: "prescrire", arreter: "stopper", modifier: "modifier",
  examen: "planifier", transfert: "transfert", allergie: "signaler",
};

export function lignesPrescription(resultat) {
  const { etat, patient } = resultat;
  const p = patient.patient;
  const maintenant = new Date().toISOString();
  return resultat.ordres.map((o) => {
    const v = o.valeurs;
    const med = v.medicament?.med;
    const notes = phraseOrdre(o);   // la ligne rédigée, telle qu'affichée au prescripteur
    const approx = Object.values(o.extraits).some((e) => e.mode === "approx");

    return {
      patient_id:         p?.patient_id ?? null,
      patient_name_free:  p ? nomPatient(p) : null,
      medicament_id:      med?.id ?? null,
      drug_name_free:     med ? `${med.brand} (${med.inn})` : (o.extraits.medicament?.texte ?? null),
      dosage:             v.dose ? texteDose(v.dose) : null,
      form:               med?.form ?? null,
      route:              v.voie ?? null,
      frequency:          v.frequence?.libelle ?? (v.si_besoin ? "si besoin" : null),
      indication:         v.indication ?? null,
      diagnostic:         null,
      service:            v.service ?? null,
      chambre:            p?.room ?? null,
      priorite:           v.priorite ?? "NORMALE",
      allergie_signalee:  o.type === "allergie" ? (v.allergene ?? null) : null,
      action:             ACTION_HISTORIQUE[o.type],
      examen:             v.examen ?? null,
      notes,
      nlp_raw_text:       [etat.phrase, ...etat.reponses.map((r) => r.texte)].join(" ⏎ "),
      nlp_extracted_json: JSON.stringify({ type: o.type, extraits: o.extraits }),
      nlp_confidence:     approx ? "MEDIUM" : "HIGH",
      nlp_fields_auto:    JSON.stringify(Object.keys(o.extraits).filter((c) => o.extraits[c].origine === "phrase")),
      is_validated:       0,
      is_cancelled:       0,
      validated_at:       null,
      source:             "NLP v2",
      created_at:         maintenant,
    };
  });
}
