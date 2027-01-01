// ─────────────────────────────────────────────────────────────────────────────
//  NLP v2 — résolution dans le référentiel (patients, médicaments)
//  Transforme une mention libre en enregistrement de la base, ou signale
//  explicitement l'ambiguïté (homonymes, plusieurs formes d'une molécule).
// ─────────────────────────────────────────────────────────────────────────────

import { DB_PATIENTS, DB_MEDICAMENTS, DB_CONSTANTES, KNOWN_ALLERGIES, KNOWN_PREGNANCIES } from "../database.js";
import { norm, tokens, levenshtein } from "./texte.js";
import { rechercherSpecialite } from "./referentiel.js";

// ── Médicaments ──────────────────────────────────────────────────────────────

const FORMES_ORALES = /^(comprime|gelule|sachet)/;

/** Voies possibles d'un médicament du livret (« IV/IM » → ["IV", "IM"]). */
export function voiesDe(med) {
  return med.route.split("/").map((v) => v.trim());
}

/** Voie déduite sans ambiguïté de la forme ou du livret, sinon null. */
export function voieParDefaut(med) {
  if (FORMES_ORALES.test(norm(med.form))) return "Per os";
  const voies = voiesDe(med);
  return voies.length === 1 ? voies[0] : null;
}

const ARTICLES = /^(le|la|les|l|du|de|des|d|un|une)\s+/;

/**
 * Résout une mention de médicament, éventuellement guidée par la voie.
 * @returns {{statut: "ok"|"voie_ambigue"|"inconnu", med?, candidats?, note?}}
 */
export function resoudreMedicament(mention, voie = null) {
  const q = norm(mention).replace(ARTICLES, "");
  if (!q) return { statut: "inconnu" };

  const nb = (m) => norm(m.brand);
  const ni = (m) => norm(m.inn);
  let candidats = DB_MEDICAMENTS.filter((m) => nb(m) === q || ni(m) === q);
  if (!candidats.length) {
    candidats = DB_MEDICAMENTS.filter((m) =>
      (q.length >= 4 && (nb(m).startsWith(q) || ni(m).startsWith(q))) ||
      q.includes(nb(m)) || q.includes(ni(m)));
  }
  if (!candidats.length) {
    // Tolérance aux fautes : « dolipran », « amoxiciline », « ketoprofene »
    const tol = q.length >= 8 ? 2 : q.length >= 5 ? 1 : 0;
    const dist = (m) => Math.min(levenshtein(q, nb(m)), levenshtein(q, ni(m)));
    const best = Math.min(...DB_MEDICAMENTS.map(dist));
    if (best <= tol) candidats = DB_MEDICAMENTS.filter((m) => dist(m) === best);
  }
  if (!candidats.length) {
    // Hors livret : on cherche dans la base nationale (BDPM) si elle est chargée
    const specialite = rechercherSpecialite(q, voie);
    return specialite ? { statut: "ok", med: specialite, horsLivret: true } : { statut: "inconnu" };
  }

  if (voie) {
    const compatibles = candidats.filter((m) => voiesDe(m).includes(voie));
    if (compatibles.length) {
      candidats = compatibles;
    } else {
      // « Doliprane en IV » : on cherche la même molécule sous une forme compatible
      const inns = new Set(candidats.map(ni));
      const freres = DB_MEDICAMENTS.filter((m) => inns.has(ni(m)) && voiesDe(m).includes(voie));
      if (freres.length) {
        return { statut: "ok", med: freres[0], note: `${candidats[0].inn} en ${voie} → ${freres[0].brand}` };
      }
      return { statut: "ok", med: candidats[0], note: `Voie ${voie} inhabituelle pour ${candidats[0].brand} (${candidats[0].route})`, voieIncompatible: true };
    }
  }

  if (candidats.length === 1) return { statut: "ok", med: candidats[0] };

  // Plusieurs fiches : nom commercial exact prioritaire (« Augmentin » ≠ « Augmentin IV »)
  const exact = candidats.filter((m) => nb(m) === q);
  if (exact.length === 1 && (voie || voieParDefaut(exact[0]))) return { statut: "ok", med: exact[0] };

  const voies = [...new Set(candidats.flatMap(voiesDe))];
  if (!voie && voies.length > 1) return { statut: "voie_ambigue", candidats, options: voies };
  return { statut: "ok", med: candidats[0] };
}

// ── Patients ─────────────────────────────────────────────────────────────────

const CIVILITES = new Set([
  "m", "mr", "m.", "mme", "mlle", "madame", "monsieur", "mademoiselle", "le", "la", "l",
  "patient", "patiente", "pour", "chez", "de", "du", "a", "au", "dr", "lui", "elle", "il",
  "chambre", "ch", "lit",
]);

/** « M.Dupont » : le point collé empêche de séparer la civilité du nom. */
const sansPointCivilite = (s) => String(s ?? "").replace(/\b(mme|mlle|mr|m|dr)\./gi, "$1 ");

export const nomPatient = (p) => `${p.first_name} ${p.last_name}`;

/**
 * Résout le patient à partir de la mention, du numéro de chambre et du contexte
 * (patient ouvert à l'écran). Les homonymes deviennent une question, jamais un choix arbitraire.
 */
export function resoudrePatient(mention, chambre, contexte = {}) {
  const mots = tokens(sansPointCivilite(mention)).filter((t) => !CIVILITES.has(t) && !/^\d+$/.test(t));
  const numChambre = norm(chambre).match(/\d+/)?.[0] ?? norm(mention).match(/\b(\d{2,4})\b/)?.[1] ?? null;

  if (!mots.length && !numChambre) {
    if (contexte.patient_id != null) {
      const p = DB_PATIENTS.find((x) => x.patient_id === contexte.patient_id);
      if (p) return { statut: "ok", patient: p, source: "contexte" };
    }
    return { statut: "manquant" };
  }

  let candidats = DB_PATIENTS.map((p) => {
    const nom = norm(p.last_name), prenom = norm(p.first_name);
    let score = 0;
    for (const m of mots) {
      if (m === nom || (m.length >= 5 && levenshtein(m, nom) <= 1)) score += 2;
      else if (prenom.split(" ").includes(m)) score += 1;
    }
    if (numChambre && p.room === numChambre) score += mots.length ? 1 : 2;
    return { p, score };
  }).filter((c) => c.score > 0);

  if (!candidats.length) return { statut: "inconnu", mention: mention || `chambre ${numChambre}` };

  const max = Math.max(...candidats.map((c) => c.score));
  candidats = candidats.filter((c) => c.score === max).map((c) => c.p);
  // « M. Dupont, chambre 301 » alors que la 301 est celle d'un autre patient : ne pas choisir
  const occupants = numChambre ? DB_PATIENTS.filter((p) => p.room === numChambre) : [];
  if (mots.length && occupants.length && !candidats.some((p) => p.room === numChambre)) {
    const deux = [...candidats, ...occupants];
    return { statut: "ambigu", conflit: true, mention, chambre: numChambre, candidats: deux, options: deux.map(nomPatient) };
  }
  if (candidats.length === 1) return { statut: "ok", patient: candidats[0], source: "phrase" };
  return { statut: "ambigu", candidats, options: candidats.map(nomPatient) };
}

/**
 * Filet de sécurité quand le LLM n'a pas extrait le patient : cherche dans la
 * phrase les noms du référentiel (tolérance d'une faute) et un numéro de
 * chambre explicite (« chambre 102 », « ch. 102 », « lit 12 »). Le référentiel
 * étant une liste fermée, cette recherche est plus fiable qu'un modèle.
 */
export function mentionPatientDansTexte(texte) {
  const mots = tokens(sansPointCivilite(texte));
  const trouves = mots.filter((m) => DB_PATIENTS.some((p) => {
    const nom = norm(p.last_name);
    return m === nom || (m.length >= 5 && levenshtein(m, nom) <= 1);
  }));
  const ch = norm(texte).match(/\b(?:chambre|ch|lit)\.?\s*(\d{1,4})\b/);
  return { mention: trouves.length ? trouves.join(" ") : null, chambre: ch ? ch[1] : null };
}

// ── Données cliniques utiles aux contrôles ───────────────────────────────────

export function profilPatient(patient) {
  if (!patient) return null;
  const mesures = DB_CONSTANTES
    .filter((c) => c.patient_id === patient.patient_id && c.poids != null)
    .sort((a, b) => b.date.localeCompare(a.date));
  const naissance = new Date(patient.date_of_birth);
  const age = Math.floor((Date.now() - naissance.getTime()) / (365.25 * 86400_000));
  return {
    poids: mesures[0]?.poids ?? null,
    age,
    allergies: KNOWN_ALLERGIES[patient.patient_id] || [],
    grossesse: KNOWN_PREGNANCIES[patient.patient_id] || null,
  };
}
