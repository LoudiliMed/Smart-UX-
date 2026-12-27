// ─────────────────────────────────────────────────────────────────────────────
//  Phrases proposées pendant la frappe (Write out)
//  Uniquement des tournures : les noms des patients et des médicaments viennent
//  du serveur, une fois le soignant connecté.
// ─────────────────────────────────────────────────────────────────────────────

export const PHRASES_COMPLETION = [
  // Common phrase templates
  "Patient [nom] a besoin de [dose] de [médicament] par voie orale",
  "Prescrire [médicament] [dose] par voie [IV/Per os/SC] [fréquence]",
  "Allergie à [substance] chez le patient [nom]",
  "Transfert du patient [nom] vers le service de [cardiologie/neurologie/urgences]",
  "Radiographie thoracique pour le patient chambre [N°]",
  "Bilan sanguin complet pour [patient]",
  "Injection de [médicament] [dose] en IV toutes les [N]h",
  "Renouveler ordonnance de [médicament] pour [patient]",
  "Stopper [médicament] chez [patient] — allergie suspectée",
  "Augmenter dose [médicament] à [dose] — indication [diagnostic]",
  "Prise de sang NFS CRP pour le patient [nom]",
  "Scanner thoracique abdominal en urgence pour [patient]",
  "ECG 12 dérivations en urgence chambre [N°]",
  "Glycémie capillaire [valeur] chez [patient] — adapter insuline",
  "TA [valeur] FC [valeur] chez [patient] — noter dans dossier",
  "Pose de perfusion NaCl 0.9% 500mL sur [N]h pour [patient]",
  "Transfert en réanimation priorité haute — patient [nom]",
  "Sortie prévue demain pour [patient] — ordonnance de sortie",
  "Signaler allergie pénicilline pour [patient]",
  "Douleur EVA [score] chez [patient] — antalgique palier [N]",
  // Routes
  "par voie orale", "par voie intraveineuse", "par voie intramusculaire",
  "par voie sous-cutanée", "par voie inhalée",
  // Frequencies
  "toutes les 6 heures", "toutes les 8 heures", "toutes les 12 heures",
  "1 fois par jour", "2 fois par jour", "3 fois par jour",
  "le matin à jeun", "au coucher", "en urgence STAT",
  // Services
  "service cardiologie", "service neurologie", "service urgences",
  "service réanimation", "service chirurgie", "service maternité",
];
