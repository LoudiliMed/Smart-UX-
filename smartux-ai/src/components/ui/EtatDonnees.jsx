// ─────────────────────────────────────────────────────────────────────────────
//  EtatDonnees — message à la place d'un panneau : chargement, erreur, accès refusé
// ─────────────────────────────────────────────────────────────────────────────

import { CARD, BORDER, MUTED, RED } from "../../constants/theme";

function EtatDonnees({ chargement, erreur, interdit }) {
  const texte = interdit ? "Votre niveau d'accès ne permet pas de voir ces informations."
    : erreur ? `Données indisponibles : ${erreur}`
    : chargement ? "Chargement des dossiers…" : null;
  if (!texte) return null;
  return (
    <div role={erreur ? "alert" : "status"} style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: 14,
      padding: "28px 24px", textAlign: "center", fontSize: 14, color: erreur ? RED : MUTED }}>
      {texte}
    </div>
  );
}

export default EtatDonnees;
