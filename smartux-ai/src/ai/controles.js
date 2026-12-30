// ─────────────────────────────────────────────────────────────────────────────
//  Doctor AI — « peut-on donner X à Mme Y ? » : le code contrôle, le modèle explique
//
//  Quand une question cite un médicament et un patient, les mêmes règles que le
//  Write out (allergies, grossesse, interactions) sont appliquées ici et ajoutées
//  au dossier comme une source [CTL-1]. Sans cela, le modèle peut attribuer à un
//  patient l'allergie d'un autre.
// ─────────────────────────────────────────────────────────────────────────────

import { medicamentsCites } from "../nlp/coherence.js";
import { controler } from "../nlp/completude.js";
import { resoudreMedicament, resoudrePatient, mentionPatientDansTexte, profilPatient } from "../nlp/resolution.js";

/** @returns {Array<{patient, texte}>} un contrôle par médicament cité, vide si la question n'en appelle pas */
export function controlesQuestion(question, { prescriptions = [], focus = null, nom } = {}) {
  const meds = medicamentsCites(question);
  if (!meds.length) return [];
  const { mention, chambre } = mentionPatientDansTexte(question);
  const { statut, patient } = resoudrePatient(mention, chambre, { patient_id: focus });
  if (statut !== "ok") return [];

  const profil = profilPatient(patient);
  const actifs = prescriptions.filter((rx) => rx.patient_id === patient.patient_id && !rx.is_cancelled);
  return meds.map((m) => {
    const medicament = resoudreMedicament(m);
    medicament.med ??= medicament.candidats?.[0];
    const alertes = controler([{ index: 0, type: "prescrire", extraits: { medicament: { texte: m } }, valeurs: { medicament } }], profil, actifs)
      .filter((a) => a.gravite === "CRITIQUE" || a.gravite === "MODERE");
    const allergies = profil.allergies.join(", ") || "aucune connue";
    return {
      patient,
      texte: `Contrôle automatique de ${medicament.med?.brand ?? m} pour ${nom(patient)}. ` +
        (alertes.length ? alertes.map((a) => `${a.gravite === "CRITIQUE" ? "Contre-indication" : "Précaution"} : ${a.message}`).join(" ")
          : "Aucune contre-indication relevée (allergies, grossesse, interactions avec les traitements enregistrés) ; dose non contrôlée.") +
        ` Rappel : allergies de ${nom(patient)} : ${allergies}.`,
    };
  });
}
