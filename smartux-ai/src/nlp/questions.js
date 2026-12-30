// ─────────────────────────────────────────────────────────────────────────────
//  NLP v2 — planificateur de questions
//
//  Transforme les manques en un minimum de questions : un même champ manquant
//  sur plusieurs ordres devient une seule question, et des champs qui manquent
//  aux mêmes ordres sont demandés ensemble. Objectif : 0 à 2 questions.
//  Les libellés sont des gabarits fixes — à faire valider par un clinicien.
// ─────────────────────────────────────────────────────────────────────────────

import { DB_PATIENTS } from "../database.js";
import { nomPatient, voiesDe } from "./resolution.js";
import { dosagesDisponibles } from "./referentiel.js";

const LIBELLES = {
  medicament: "le médicament", dose: "la dose", voie: "la voie", frequence: "la fréquence",
  duree: "la durée", indication: "l'indication", examen: "l'examen", lateralite: "le côté",
  service: "le service", allergene: "la substance", modification: "la modification",
};

// Boutons de réponse : UNIQUEMENT quand la liste est exhaustive (côté, voies du
// livret, homonymes). Durée, fréquence et dose se saisissent librement.
const OPTIONS_FIXES = {
  lateralite: ["Droit", "Gauche", "Bilatéral"],
};

/** Exemple affiché dans le champ de saisie pour guider une réponse libre. */
const AIDES = {
  duree: "Ex : 10 jours, 2 semaines, jusqu'à nouvel ordre",
  frequence: "Ex : 2 fois par jour, toutes les 8h, matin et soir",
  dose: "Ex : 500 mg, 1 g, 2 comprimés",
  voie: "Ex : per os, IV, SC",
  indication: "Ex : suspicion de lésion méniscale",
  examen: "Ex : radiographie thoracique",
  service: "Ex : réanimation",
  allergene: "Ex : pénicilline",
  modification: "Ex : 80 mg le matin",
  patient: "Nom du patient",
};

/** Nom court d'un ordre, pour adresser la question. */
export function libelleOrdre(o) {
  const med = o.valeurs.medicament?.med;
  if (med) return med.brand;
  if (o.extraits.medicament) return o.extraits.medicament.texte;
  if (o.extraits.examen) return o.extraits.examen.texte;
  return { transfert: "Le transfert", allergie: "L'allergie" }[o.type] ?? "L'ordre";
}

const enumerer = (l) => (l.length <= 1 ? l.join("") : `${l.slice(0, -1).join(", ")} et ${l.at(-1)}`);

function texteQuestion(champs, cible, ordres) {
  const illisible = champs.length === 1 && ordres.length === 1 && ordres[0].extraits[champs[0]];
  if (illisible) {
    return `${cible} : je n'ai pas compris ${LIBELLES[champs[0]]} (« ${ordres[0].extraits[champs[0]].texte} »). Pouvez-vous préciser ?`;
  }
  if (champs.length > 1) return `${cible} : précisez ${enumerer(champs.map((c) => LIBELLES[c]))}.`;
  return {
    duree: `${cible} : pour combien de jours ?`,
    dose: `${cible} : quelle dose ?`,
    frequence: `${cible} : à quelle fréquence ?`,
    voie: `${cible} : quelle voie d'administration ?`,
    indication: `${cible} : quelle est l'indication ?`,
    lateralite: `${cible} : quel côté ?`,
    examen: "Quel examen faut-il réaliser ?",
    service: "Transfert vers quel service ?",
    allergene: "Allergie à quelle substance ?",
    medicament: "Quel médicament ?",
    modification: `${cible} : quelle modification (dose, fréquence ou durée) ?`,
  }[champs[0]];
}

function optionsQuestion(champs, ordres) {
  if (champs.length !== 1) return [];
  const c = champs[0];
  if (OPTIONS_FIXES[c]) return OPTIONS_FIXES[c];
  if (c === "voie") {
    return [...new Set(ordres.flatMap((o) => {
      const r = o.valeurs.medicament;
      if (r?.options) return r.options;
      return r?.med ? voiesDe(r.med) : [];
    }))];
  }
  // Dosages commercialisés (base nationale) : liste officielle, donc exhaustive
  if (c === "dose" && ordres.length === 1 && ordres[0].valeurs.medicament?.med) {
    const o = ordres[0];
    return dosagesDisponibles(o.valeurs.medicament.med, o.valeurs.voie).slice(0, 8).map((d) => d.libelle);
  }
  return [];
}

const aideQuestion = (champs) =>
  champs.length === 1 ? AIDES[champs[0]] : "Ex : 1 g trois fois par jour pendant 5 jours";

/**
 * @param patient  résultat de resoudrePatient
 * @param ordres   ordres analysés, chacun avec `manquants`
 * @returns questions ordonnées : patient d'abord, puis par ordre d'apparition
 */
export function planifierQuestions(patient, ordres) {
  const questions = [];

  if (patient.statut !== "ok") {
    questions.push({
      id: "patient",
      champs: ["patient"],
      cibles: [],
      texte: patient.conflit
        ? `Le nom et la chambre ${patient.chambre} ne correspondent pas au même patient. Lequel ?`
        : patient.statut === "ambigu"
        ? "Plusieurs patients correspondent. Lequel ?"
        : patient.statut === "inconnu"
        ? `Patient « ${patient.mention} » introuvable. Pour quel patient ?`
        : "Pour quel patient ?",
      options: patient.statut === "ambigu" ? patient.options : DB_PATIENTS.map(nomPatient),
      aide: AIDES.patient,
    });
  }

  // champ → ordres concernés, puis regroupement des champs aux mêmes ordres
  const parChamp = new Map();
  for (const o of ordres) {
    for (const c of o.manquants) parChamp.set(c, [...(parChamp.get(c) || []), o.index]);
  }
  const groupes = new Map();
  for (const [champ, idx] of parChamp) {
    const cle = idx.join(",");
    groupes.set(cle, { idx, champs: [...(groupes.get(cle)?.champs || []), champ] });
  }

  const tries = [...groupes.values()].sort((a, b) => a.idx[0] - b.idx[0]);
  for (const { idx, champs } of tries) {
    const concernes = idx.map((i) => ordres.find((o) => o.index === i));
    questions.push({
      id: `q-${idx.join("-")}-${champs.join("-")}`,
      champs,
      cibles: idx,
      texte: texteQuestion(champs, enumerer(concernes.map(libelleOrdre)), concernes),
      options: optionsQuestion(champs, concernes),
      aide: aideQuestion(champs),
    });
  }
  return questions;
}
