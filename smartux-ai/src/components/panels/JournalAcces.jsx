// ─────────────────────────────────────────────────────────────────────────────
//  JournalAcces — qui a fait quoi, sur quel patient, quand (administrateur)
//  Lecture seule : le serveur n'offre aucune route pour modifier le journal.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useEffect, useCallback } from "react";
import { CARD, BORDER, MUTED, GREEN, RED } from "../../constants/theme";
import { fetchJournal } from "../../api/client";
import Btn from "../ui/Btn";

const ACTIONS = {
  CONNEXION:                 "Connexion",
  DECONNEXION:               "Déconnexion",
  ENROLEMENT_VISAGE:         "Enrôlement d'un visage",
  SUPPRESSION_VISAGE:        "Suppression d'un visage",
  LECTURE_LISTE_PATIENTS:    "Lecture de la liste des patients",
  LECTURE_DOSSIER:           "Lecture d'un dossier",
  LECTURE_OBSERVATIONS:      "Lecture des observations",
  LECTURE_CONSTANTES:        "Lecture des constantes",
  LECTURE_IMAGERIE:          "Lecture de l'imagerie",
  LECTURE_PRESCRIPTIONS:     "Lecture des prescriptions",
  CREATION_PRESCRIPTION:     "Création d'une prescription",
  MODIFICATION_PRESCRIPTION: "Modification d'une prescription",
  WRITE_OUT_ANALYSE:         "Write out : analyse",
  WRITE_OUT_ANALYSE_IA:      "Write out : analyse IA",
  WRITE_OUT_VALIDATION:      "Write out : validation",
  DOCTOR_AI:                 "Question à Doctor AI",
  LECTURE_JOURNAL:           "Lecture du journal",
};

const cellule = { padding: "7px 10px", textAlign: "left", verticalAlign: "top" };

function JournalAcces() {
  const [lignes, setLignes] = useState(null);
  const [erreur, setErreur] = useState(null);

  const charger = useCallback(() => {
    fetchJournal(50).then((l) => { setLignes(l); setErreur(null); }).catch((e) => setErreur(e.message));
  }, []);
  useEffect(charger, [charger]);

  return (
    <div style={{ background: CARD, borderRadius: 12, border: `1px solid ${BORDER}`, padding: "16px 20px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10 }}>
        <span style={{ fontSize: 12, color: MUTED, flex: 1 }}>50 derniers accès, le plus récent en haut</span>
        <Btn variant="ghost" onClick={charger} style={{ padding: "6px 14px", fontSize: 12 }}>Actualiser</Btn>
      </div>
      {erreur && <div role="alert" style={{ color: RED, fontSize: 13 }}>Journal indisponible : {erreur}</div>}
      {lignes && (
        <div style={{ overflow: "auto", maxHeight: 420 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
            <thead>
              <tr style={{ color: MUTED }}>
                {["Date", "Soignant", "Action", "Patient", "Résultat"].map((t) => (
                  <th key={t} style={{ ...cellule, fontWeight: 600, position: "sticky", top: 0, background: CARD }}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lignes.map((l) => (
                <tr key={l.id} style={{ borderTop: `1px solid ${BORDER}` }}>
                  <td style={{ ...cellule, whiteSpace: "nowrap" }}>{new Date(l.date).toLocaleString("fr-FR")}</td>
                  <td style={cellule}>{l.soignant || "Inconnu"}</td>
                  <td style={cellule}>
                    {ACTIONS[l.action] || l.action}
                    {l.cible && <div style={{ color: MUTED, fontSize: 11.5 }}>{l.cible}</div>}
                  </td>
                  <td style={cellule}>{l.patient_id ? `n° ${l.patient_id}` : "—"}</td>
                  <td style={{ ...cellule, fontWeight: 600, whiteSpace: "nowrap", color: l.statut < 400 ? GREEN : RED }}>
                    {l.statut < 400 ? "Accepté" : `Refusé (${l.statut})`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default JournalAcces;
