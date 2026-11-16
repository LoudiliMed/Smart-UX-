// ─────────────────────────────────────────────────────────────────────────────
//  NLP v2 — gestionnaire de complétude et contrôles de cohérence
//
//  Décide, à partir de règles explicites, ce qui manque à chaque ordre et ce
//  qui doit alerter le prescripteur. Les seuils cliniques ci-dessous sont des
//  valeurs de référence pour le prototype : À FAIRE VALIDER PAR UN CLINICIEN.
// ─────────────────────────────────────────────────────────────────────────────

import { norm } from "./texte.js";
import { REGIONS_LATERALISEES } from "./normalisation.js";
import { checkLocalInteractions } from "../ai/interactions.js";
import { dosagesDisponibles, dosageRealisable } from "./referentiel.js";

/** Champs obligatoires par type d'ordre. */
export const OBLIGATOIRES = {
  prescrire: ["medicament", "dose", "voie", "frequence", "duree"],
  arreter:   ["medicament"],
  modifier:  ["medicament"],
  examen:    ["examen", "indication"],
  transfert: ["service"],
  allergie:  ["allergene"],
};

/** Un champ est renseigné s'il a une valeur interprétable. */
function estRenseigne(ordre, champ) {
  const v = ordre.valeurs[champ];
  // Un médicament hors livret reste « renseigné » (il alerte, sans redemander) ;
  // une molécule à plusieurs formes se résout par la question sur la voie.
  if (champ === "medicament") return !!ordre.extraits.medicament;
  return v != null && v !== "";
}

/**
 * Liste les champs à demander pour un ordre : obligatoires absents, conditionnels
 * déclenchés, et extraits présents mais illisibles.
 */
export function champsManquants(ordre) {
  const requis = [...(OBLIGATOIRES[ordre.type] || [])];

  // Conditionnels
  if (ordre.type === "prescrire" && ordre.valeurs.si_besoin) {
    requis.splice(requis.indexOf("duree"), 1);            // « si besoin » : réévaluation, pas de durée imposée
  }
  if (ordre.type === "examen" && REGIONS_LATERALISEES.test(norm(ordre.extraits.examen?.texte))) {
    requis.push("lateralite");
  }

  const manquants = requis.filter((c) => !estRenseigne(ordre, c));

  if (ordre.type === "modifier" && !["dose", "frequence", "voie", "duree"].some((c) => estRenseigne(ordre, c))) {
    manquants.push("modification");
  }
  return manquants;
}

// ── Doses maximales journalières (adulte) ────────────────────────────────────
//  Clé : DCI normalisée. Valeur : fonction du profil patient → mg / 24 h.
const DOSES_MAX = {
  paracetamol: (p) => (p?.poids != null && p.poids < 50 ? Math.round(60 * p.poids) : 4000),
  ibuprofene:  () => 2400,
  ketoprofene: () => 300,
  tramadol:    () => 400,
};

const enGrammes = (mg) => (mg >= 1000 ? `${+(mg / 1000).toFixed(2)} g` : `${mg} mg`);

/**
 * Contrôles de sécurité sur l'ensemble des ordres d'un message.
 * @param ordres         ordres analysés (avec valeurs résolues)
 * @param profil         { poids, age, allergies } du patient, ou null
 * @param actifs         prescriptions en cours du patient (base)
 */
export function controler(ordres, profil, actifs = []) {
  const alertes = [];
  const vus = new Set();
  const ajouter = (a) => { if (!vus.has(a.id)) { vus.add(a.id); alertes.push(a); } };

  const medsMessage = ordres
    .filter((o) => o.type === "prescrire" && o.valeurs.medicament?.med)
    .map((o) => ({ ordre: o, med: o.valeurs.medicament.med }));

  // Allergies : dossier + allergies signalées dans ce même message
  const allergenes = [
    ...(profil?.allergies || []),
    ...ordres.filter((o) => o.type === "allergie" && o.extraits.allergene)
      .map((o) => o.extraits.allergene.texte),
  ].map((a) => norm(a).replace(/^(l|la|le|les|aux?|a)\s+/, "")).filter((a) => a.length >= 4);

  for (const o of ordres) {
    if (!["prescrire", "modifier"].includes(o.type)) continue;
    const res = o.valeurs.medicament;
    const med = res?.med;

    // Allergie
    const cibles = med ? [med.brand, med.inn, med.category].map(norm) : [norm(o.extraits.medicament?.texte)];
    const allergene = allergenes.find((a) => cibles.some((c) => c && (c.includes(a) || a.includes(c))));
    if (allergene) {
      ajouter({
        id: `ALLERGIE-${o.index}`, gravite: "CRITIQUE", ordre: o.index,
        message: `Allergie connue (${allergene}) : ${med ? `${med.brand} (${med.category})` : o.extraits.medicament.texte} est contre-indiqué.`,
      });
    }

    // Hors livret (connu de la base nationale) ou introuvable, voie inhabituelle, substitution de forme
    if (res?.horsLivret) {
      ajouter({ id: `LIVRET-${o.index}`, gravite: "MODERE", ordre: o.index,
        message: `${med.brand} (${med.inn}) n'est pas au livret thérapeutique de l'établissement : prescription à valider avec la pharmacie.` });
    } else if (res?.statut === "inconnu" && o.extraits.medicament) {
      ajouter({ id: `LIVRET-${o.index}`, gravite: "MODERE", ordre: o.index,
        message: `« ${o.extraits.medicament.texte} » est introuvable dans la base des médicaments : vérifier le nom.` });
    }

    // Le dosage prescrit existe-t-il ? (dosages commercialisés, base nationale)
    const dose = o.valeurs.dose;
    if (med && dose) {
      const dispo = dosagesDisponibles(med, o.valeurs.voie);
      if (dispo.length && !dosageRealisable(dose, dispo)) {
        ajouter({ id: `DOSAGE-${o.index}`, gravite: "MODERE", ordre: o.index,
          message: `${med.brand} n'existe pas en ${dose.valeur} ${dose.unite}${o.valeurs.voie ? ` (${o.valeurs.voie})` : ""}. Dosages commercialisés : ${dispo.map((d) => d.libelle).join(", ")}.` });
      }
    }
    if (res?.voieIncompatible) {
      ajouter({ id: `VOIE-${o.index}`, gravite: "MODERE", ordre: o.index, message: `${res.note}.` });
    } else if (res?.note) {
      ajouter({ id: `FORME-${o.index}`, gravite: "INFO", ordre: o.index, message: `${res.note}.` });
    }

    // Interactions : traitements en cours (sauf ceux arrêtés dans ce message) + autres ordres du message
    if (o.type === "prescrire" && med) {
      const arretes = ordres.filter((x) => x.type === "arreter" && x.valeurs.medicament?.med)
        .map((x) => norm(x.valeurs.medicament.med.inn));
      const autres = [
        ...actifs.filter((rx) => !arretes.some((inn) => norm(rx.drug_name_free).includes(inn))),
        ...medsMessage.filter((m) => m.ordre !== o).map((m) => ({ drug_name_free: m.med.brand, medicament_id: m.med.id })),
      ];
      for (const a of checkLocalInteractions(med.brand, autres)) {
        ajouter({ id: a.id, gravite: a.severity, ordre: o.index, message: a.message });
      }
    }
  }

  // Dose maximale journalière, cumulée par molécule sur tout le message
  const parDci = new Map();
  for (const { ordre, med } of medsMessage) {
    const dose = ordre.valeurs.dose, freq = ordre.valeurs.frequence;
    if (!dose?.mg || !freq?.prises_par_jour) continue;
    const cle = norm(med.inn);
    const cumul = parDci.get(cle) || { total: 0, ordres: [], med };
    cumul.total += dose.mg * freq.prises_par_jour;
    cumul.ordres.push(ordre.index);
    parDci.set(cle, cumul);
  }
  for (const [cle, { total, ordres: idx, med }] of parDci) {
    const max = DOSES_MAX[cle]?.(profil);
    if (max && total > max) {
      const base = profil?.poids != null && profil.poids < 50 ? ` (60 mg/kg/j pour ${profil.poids} kg)` : "";
      ajouter({
        id: `DOSEMAX-${cle}`, gravite: "CRITIQUE", ordre: idx[0],
        message: `${med.inn} : ${enGrammes(total)} par 24 h prescrits, au-delà du maximum de ${enGrammes(max)}${base}.`,
      });
    }
  }

  const rang = { CRITIQUE: 0, MODERE: 1, FAIBLE: 2, INFO: 3 };
  return alertes.sort((a, b) => (rang[a.gravite] ?? 9) - (rang[b.gravite] ?? 9));
}
