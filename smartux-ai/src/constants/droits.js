// ─────────────────────────────────────────────────────────────────────────────
//  Droits par niveau d'accès (version simplifiée de role_permissions)
//
//  Une seule liste, utilisée par le serveur (qui décide) et par l'interface
//  (qui masque les boutons). Aucune donnée patient ici : ce fichier peut
//  partir dans le navigateur, contrairement à src/database.js.
// ─────────────────────────────────────────────────────────────────────────────

export const ACCESS_PERMISSIONS = {
  1: ["PAT_VIEW_ID"],
  2: ["PAT_VIEW_ID","PAT_VIEW_CLINICAL","PAT_VIEW_MEDS"],
  3: ["PAT_VIEW_ID","PAT_VIEW_CLINICAL","PAT_EDIT_CLINICAL","PAT_VIEW_LABS","PAT_VIEW_MEDS","PAT_VIEW_IMAGING","STAFF_VIEW"],
  4: ["PAT_VIEW_ID","PAT_VIEW_CLINICAL","PAT_EDIT_CLINICAL","PAT_VIEW_LABS","PAT_VIEW_IMAGING","PAT_PRESCRIBE","PAT_VIEW_MEDS","PAT_ADMIT","STAFF_VIEW","BILL_VIEW"],
  5: ["ALL_PERMISSIONS"],
};

export const PERM_LABELS = {
  "PAT_VIEW_ID":       "Voir identité patient",
  "PAT_VIEW_CLINICAL": "Voir dossier clinique",
  "PAT_EDIT_CLINICAL": "Modifier dossier clinique",
  "PAT_VIEW_LABS":     "Voir résultats biologiques",
  "PAT_VIEW_IMAGING":  "Voir imagerie (PACS)",
  "PAT_PRESCRIBE":     "Créer / modifier prescriptions",
  "PAT_VIEW_MEDS":     "Voir prescriptions en cours",
  "PAT_ADMIT":         "Gérer admissions / sorties",
  "STAFF_VIEW":        "Voir profils du personnel",
  "BILL_VIEW":         "Voir facturation",
  "ALL_PERMISSIONS":   "Toutes les permissions (admin)",
  "SYS_AUDIT":         "Consulter le journal des accès",
};

/** Le niveau d'accès donne-t-il ce droit ? */
export function aDroit(niveau, code) {
  const droits = ACCESS_PERMISSIONS[niveau] || [];
  return droits.includes("ALL_PERMISSIONS") || droits.includes(code);
}
