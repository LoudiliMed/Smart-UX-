// ─────────────────────────────────────────────────────────────────────────────
//  Doctor AI — dossier complet de l'établissement, sourcé
//
//  Toutes les données disponibles sur tous les patients, à chaque question :
//  identité, allergies, toutes les notes, toutes les constantes, l'imagerie et
//  les prescriptions. Chaque élément porte un identifiant de source ([OBS-3],
//  [CST-12]…) que le modèle doit citer, et que le serveur vérifie ensuite.
//
//  Filtré par les droits du soignant AVANT l'envoi au modèle : ce qui n'est
//  pas autorisé n'est jamais dans le contexte (un « ne le dis pas » dans un
//  prompt n'est pas une protection).
//  Pseudonymisé (H-{id}) seulement si le modèle est hébergé hors de
//  l'établissement ; en local, les noms restent pour comprendre « M. Dupont ».
// ─────────────────────────────────────────────────────────────────────────────

import {
  DB_PATIENTS, DB_OBSERVATIONS, DB_CONSTANTES, DB_IMAGERIE, DB_STAFF, KNOWN_ALLERGIES, KNOWN_PREGNANCIES,
} from "../database.js";
import { aDroit } from "../constants/droits.js";
import { controlesQuestion } from "./controles.js";

const date = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "date inconnue");
const heure = (iso) => (iso && iso.length > 10 ? ` ${iso.slice(11, 16)}` : "");

/** Permissions effectives d'un niveau d'accès. */
export function permissionsDe(niveau) {
  const a = (code) => aDroit(niveau, code);
  return {
    identite: a("PAT_VIEW_ID"),
    clinique: a("PAT_VIEW_CLINICAL"),
    traitements: a("PAT_VIEW_MEDS"),
    imagerie: a("PAT_VIEW_IMAGING"),
  };
}

function lignePrescription(rx) {
  const statut = rx.is_cancelled ? "annulée" : rx.is_validated ? "validée" : "en attente de validation";
  const contenu = rx.source === "NLP v2" && rx.notes
    ? rx.notes
    : [rx.action, rx.drug_name_free || rx.examen, rx.dosage, rx.route, rx.frequency, rx.service].filter(Boolean).join(" ");
  const auteur = DB_STAFF.find((s) => s.staff_id === rx.prescripteur_id);
  return `${date(rx.created_at)}, ${statut}${auteur ? `, par ${[auteur.title, auteur.first_name, auteur.last_name].filter(Boolean).join(" ")}` : ""} : ${contenu}`;
}

/**
 * @param {object} options
 * @param {Array}  options.prescriptions  toutes les prescriptions en base
 * @param {number} options.niveau         niveau d'accès du soignant (1 à 5)
 * @param {boolean} options.pseudonymiser remplacer les identités par H-{id}
 * @param {number|null} options.focus     patient ouvert à l'écran
 * @param {string} options.question       question posée : ajoute le contrôle du médicament qu'elle cite
 * @param {Date}   options.aujourdhui
 * @returns {{ texte: string, sources: Object<string, {id, type, patient_id, libelle, texte}> }}
 */
export function construireDossier({ prescriptions = [], niveau = 1, pseudonymiser = false, focus = null, question = "", aujourdhui = new Date() } = {}) {
  const droits = permissionsDe(niveau);
  const sources = {};
  const lignes = [];
  const ajouter = (id, type, patient_id, libelle, texte) => {
    sources[id] = { id, type, patient_id, libelle, texte };
    lignes.push(`[${id}] ${texte}`);
  };

  const nom = (p) => (pseudonymiser ? `Patient H-${p.patient_id}` : `${p.first_name} ${p.last_name}`);
  const age = (p) => Math.floor((aujourdhui - new Date(p.date_of_birth)) / (365.25 * 86400000));

  lignes.push(`Date du jour : ${date(aujourdhui.toISOString())}`);
  lignes.push(`Périmètre : les ${DB_PATIENTS.length} patients hospitalisés de l'établissement, dossier complet.`);
  const pf = DB_PATIENTS.find((p) => p.patient_id === focus);
  if (pf) lignes.push(`Patient ouvert à l'écran par le soignant : ${nom(pf)} [P${pf.patient_id}].`);
  if (!droits.clinique) lignes.push("Droits du soignant : identité et localisation uniquement — aucune donnée clinique n'est accessible.");
  else ajouter("REF", "reference", null, "Repères cliniques usuels (adulte)",
    "Repères usuels chez l'adulte (pour interpréter, pas des données patient) : fièvre si température ≥ 38 °C, " +
    "fébricule entre 37,5 et 38 °C ; tachycardie si FC > 100/min ; hypotension si TA systolique < 90 mmHg ; " +
    "HTA si TA ≥ 140/90 mmHg ; désaturation si SpO2 < 94 %.");

  for (const p of DB_PATIENTS) {
    lignes.push("");
    const identite = pseudonymiser
      ? `${nom(p)}, ${age(p)} ans, ${p.gender === "F" ? "femme" : "homme"}`
      : `${nom(p)}, ${p.gender === "F" ? "née" : "né"} le ${date(p.date_of_birth)} (${age(p)} ans), ${p.gender === "F" ? "femme" : "homme"}, ${p.ipp}`;
    const grossesse = KNOWN_PREGNANCIES[p.patient_id];
    const allergies = (KNOWN_ALLERGIES[p.patient_id] || []).join(", ") || "aucune connue";
    ajouter(`P${p.patient_id}`, "patient", p.patient_id, `Fiche patient — ${nom(p)}`,
      `${identite}, ${p.ward}, chambre ${p.room}` +
      (droits.clinique
        ? `, groupe sanguin ${p.blood_type}. Allergies : ${allergies}.${grossesse ? ` Grossesse en cours : ${grossesse.sa} SA au ${date(grossesse.date)}.` : ""}`
        : ". Allergies, diagnostics, traitements : non accessibles avec les droits de ce soignant."));

    if (droits.clinique) {
      for (const o of DB_OBSERVATIONS.filter((x) => x.patient_id === p.patient_id).sort((a, b) => a.date.localeCompare(b.date))) {
        ajouter(`OBS-${o.id}`, "note", p.patient_id, `Note du ${date(o.date)} — ${o.author}`,
          `Note clinique de ${nom(p)}, ${date(o.date)}${heure(o.date)}, ${o.category}, par ${o.author} : ${o.text}`);
      }
      const constantes = DB_CONSTANTES.filter((x) => x.patient_id === p.patient_id).sort((a, b) => a.date.localeCompare(b.date));
      for (const [i, c] of constantes.entries()) {
        const rang = i === 0 ? " (premières mesures, à l'arrivée)" : i === constantes.length - 1 ? " (dernières mesures)" : "";
        ajouter(`CST-${c.id}`, "constantes", p.patient_id, `Constantes du ${date(c.date)}`,
          `Constantes de ${nom(p)}, ${date(c.date)}${heure(c.date)}${rang} : TA ${c.ta} mmHg, FC ${c.fc}/min, température ${c.temp} °C, SpO2 ${c.spo2} %, poids ${c.poids} kg`);
      }
    }
    if (droits.imagerie) {
      for (const i of DB_IMAGERIE.filter((x) => x.patient_id === p.patient_id)) {
        ajouter(`IMG-${i.id}`, "imagerie", p.patient_id, `${i.type} — ${date(i.date)}`,
          `Imagerie de ${nom(p)}, ${date(i.date)} : ${i.type}, statut ${i.status}, priorité ${i.priority}` +
          `${i.reader ? `, lu par ${i.reader}` : ", non encore interprété"}. ${i.description}`);
      }
    }
    if (droits.traitements) {
      const rxs = prescriptions.filter((r) => r.patient_id === p.patient_id);
      for (const rx of rxs) {
        ajouter(`RX-${rx.prescription_id}`, "prescription", p.patient_id,
          `Prescription du ${date(rx.created_at)} — ${(rx.drug_name_free || rx.examen || rx.action || "").split(" (")[0]}`,
          `Prescription pour ${nom(p)}, ${lignePrescription(rx)}`);
      }
      if (!rxs.length) lignes.push(`Aucune prescription enregistrée dans SILLAGE pour ${nom(p)}.`);
    }
  }
  if (droits.clinique && droits.traitements) {
    controlesQuestion(question, { prescriptions, focus, nom }).forEach((c, i) => {
      if (i === 0) lignes.push("", "Contrôles faits par SILLAGE pour la question posée (à reprendre tels quels dans la réponse) :");
      ajouter(`CTL-${i + 1}`, "controle", c.patient.patient_id, "Contrôle automatique SILLAGE", c.texte);
    });
  }
  return { texte: lignes.join("\n"), sources };
}
