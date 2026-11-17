// ─────────────────────────────────────────────────────────────────────────────
//  Jeu d'évaluation du pipeline NLP v2 — phrases annotées à la main.
//
//  patient   : patient_id attendu, "ambigu" ou "manquant"
//  ordres    : ordres attendus (appariés par type + médicament) ; seuls les
//              champs indiqués sont vérifiés (mg, prises/jour, jours, voie)
//  questions : champs que le système doit demander. Une liste de listes
//              donne plusieurs réponses acceptables (phrase ambiguë).
//  critique  : true si une alerte CRITIQUE est attendue, false si interdite
//
//  Patients : 1 Dupont (ch. 102) · 2 Lefevre (allergie pénicilline) ·
//  3 Hakimi (allergie ibuprofène) · 4 Morin · 5 Tremblay (ch. 102) · 6 Nguyen (57,5 kg)
// ─────────────────────────────────────────────────────────────────────────────

module.exports = [
  // ── Prescriptions simples ──────────────────────────────────────────────────
  { id: "C01", categorie: "complet", texte: "Prescrire 500mg de Doliprane per os toutes les 6h pendant 5 jours pour le patient Dupont",
    patient: 1, ordres: [{ type: "prescrire", med: "Doliprane", mg: 500, prises: 4, jours: 5, voie: "Per os" }], questions: [], critique: false },
  { id: "C02", categorie: "manquant", texte: "Prescrire 500mg de Doliprane per os toutes les 6h pour le patient Dupont",
    patient: 1, ordres: [{ type: "prescrire", med: "Doliprane", mg: 500, prises: 4 }], questions: ["duree"], critique: false },
  { id: "C03", categorie: "fautes", texte: "prescrir dolipran 1g 3x/j pdt 5j pr dupon",
    patient: 1, ordres: [{ type: "prescrire", med: "Doliprane", mg: 1000, prises: 3, jours: 5 }], questions: [], critique: false },
  { id: "C04", categorie: "dictee", texte: "augmentin un gramme matin midi et soir pendant une semaine pour madame lefevre",
    patient: 2, ordres: [{ type: "prescrire", med: "Augmentin", mg: 1000, prises: 3, jours: 7 }], questions: [], critique: true },
  { id: "C05", categorie: "voie", texte: "Paracétamol 1g en IV toutes les 6h pendant 48h pour Dupont",
    patient: 1, ordres: [{ type: "prescrire", med: "Perfalgan", mg: 1000, prises: 4, jours: 2, voie: "IV" }], questions: [], critique: false },
  { id: "C06", categorie: "voie", texte: "Morphine 10mg toutes les 4h si douleur pour M. Hakimi",
    patient: 3, ordres: [{ type: "prescrire", mg: 10, prises: 6 }], questions: ["voie"], critique: false },
  { id: "C07", categorie: "voie", texte: "Rocéphine 2g par jour pendant 7 jours pour Mme Morin",
    patient: 4, ordres: [{ type: "prescrire", med: "Rocéphine", mg: 2000, prises: 1, jours: 7 }], questions: ["voie"], critique: false },
  { id: "C08", categorie: "si besoin", texte: "Doliprane 1g si douleur, maximum 4 fois par jour, pour M. Dupont",
    patient: 1, ordres: [{ type: "prescrire", med: "Doliprane", mg: 1000, prises: 4 }], questions: [], critique: false },
  { id: "C09", categorie: "hors livret", texte: "Spasfon 2 comprimés 3 fois par jour pendant 3 jours pour Hakimi",
    patient: 3, ordres: [{ type: "prescrire", prises: 3, jours: 3, voie: "Per os" }], questions: [], critique: false },

  // ── Plusieurs médicaments ──────────────────────────────────────────────────
  { id: "C10", categorie: "multi", texte: "Pour Mme Lefevre : Keppra 500mg matin et soir et Mopral 20mg le matin, pendant 10 jours",
    patient: 2, ordres: [
      { type: "prescrire", med: "Keppra", mg: 500, prises: 2, jours: 10 },
      { type: "prescrire", med: "Mopral", mg: 20, prises: 1, jours: 10 }], questions: [], critique: false },
  { id: "C11", categorie: "multi", texte: "Hakimi : Doliprane 1g 4 fois par jour pendant 3 jours et Zophren 4mg si nausées",
    patient: 3, ordres: [
      { type: "prescrire", med: "Doliprane", mg: 1000, prises: 4, jours: 3 },
      { type: "prescrire", med: "Zophren", mg: 4 }], questions: ["frequence"], critique: false },
  { id: "C12", categorie: "multi", texte: "Pour Mme Nguyen : Doliprane 1g et Advil 400mg trois fois par jour pendant 5 jours, et Mopral 20mg le matin pendant 5 jours",
    patient: 6, ordres: [
      { type: "prescrire", med: "Doliprane", mg: 1000, prises: 3, jours: 5 },
      { type: "prescrire", med: "Advil", mg: 400, prises: 3, jours: 5 },
      { type: "prescrire", med: "Mopral", mg: 20, prises: 1, jours: 5 }], questions: [], critique: false },
  { id: "C13", categorie: "multi", texte: "Lovenox et Kardégic pour M. Tremblay pendant 10 jours",
    patient: 5, ordres: [
      { type: "prescrire", med: "Lovenox", jours: 10 },
      { type: "prescrire", med: "Kardégic", jours: 10 }], questions: ["dose", "frequence"] },
  { id: "C14", categorie: "multi", texte: "Pour M. Dupont : arrêter le Lasilix, Triatec 5mg le matin pendant 30 jours et radio thoracique de contrôle",
    patient: 1, ordres: [
      { type: "arreter", med: "Lasilix" },
      { type: "prescrire", med: "Triatec", mg: 5, prises: 1, jours: 30 },
      { type: "examen" }], questions: [[], ["indication"]], critique: false },

  // ── Sécurité ───────────────────────────────────────────────────────────────
  { id: "C15", categorie: "allergie", texte: "Augmentin 1g 3 fois par jour pendant 7 jours pour Mme Lefevre",
    patient: 2, ordres: [{ type: "prescrire", med: "Augmentin", mg: 1000, prises: 3, jours: 7 }], questions: [], critique: true },
  { id: "C16", categorie: "interaction", texte: "Pour M. Tremblay : Coumadine 5mg le soir et Advil 400mg 3 fois par jour pendant 3 jours",
    patient: 5, ordres: [
      { type: "prescrire", med: "Coumadine", mg: 5, prises: 1 },
      { type: "prescrire", med: "Advil", mg: 400, prises: 3, jours: 3 }], questions: [[], ["duree"]], critique: true },
  { id: "C17", categorie: "dose max", texte: "Doliprane 1g toutes les 4h pendant 3 jours pour Mme Nguyen",
    patient: 6, ordres: [{ type: "prescrire", med: "Doliprane", mg: 1000, prises: 6, jours: 3 }], questions: [], critique: true },
  { id: "C18", categorie: "negation", texte: "Pas d'AINS pour M. Hakimi, prescrire Doliprane 1g 3 fois par jour pendant 3 jours",
    patient: 3, ordres: [{ type: "prescrire", med: "Doliprane", mg: 1000, prises: 3, jours: 3 }], questions: [], critique: false },

  // ── Patient ────────────────────────────────────────────────────────────────
  { id: "C19", categorie: "patient", texte: "Kardégic 75mg le matin pendant 30 jours chambre 102",
    patient: "ambigu", ordres: [{ type: "prescrire", med: "Kardégic", mg: 75, prises: 1, jours: 30 }], questions: ["patient"], critique: false },
  { id: "C20", categorie: "patient", texte: "Lui prescrire Lasilix 40mg le matin pendant 7 jours", contexte: { patient_id: 1 },
    patient: 1, ordres: [{ type: "prescrire", med: "Lasilix", mg: 40, prises: 1, jours: 7 }], questions: [], critique: false },
  { id: "C21", categorie: "patient", texte: "Bisoprolol 2.5mg le matin pendant 30 jours",
    patient: "manquant", ordres: [{ type: "prescrire", med: "Bisoprolol", mg: 2.5, prises: 1, jours: 30 }], questions: ["patient"], critique: false },

  // ── Autres ordres ──────────────────────────────────────────────────────────
  { id: "C22", categorie: "arret", texte: "Arrêter le Xarelto de Mme Lefevre",
    patient: 2, ordres: [{ type: "arreter", med: "Xarelto" }], questions: [], critique: false },
  { id: "C23", categorie: "modification", texte: "Augmenter le Lasilix à 80mg chez M. Dupont",
    patient: 1, ordres: [{ type: "modifier", med: "Lasilix", mg: 80 }], questions: [], critique: false },
  { id: "C24", categorie: "examen", texte: "Scanner abdominal en urgence pour M. Hakimi",
    patient: 3, ordres: [{ type: "examen" }], questions: ["indication"], critique: false },
  { id: "C25", categorie: "examen", texte: "IRM du genou pour Mme Nguyen, suspicion de lésion méniscale",
    patient: 6, ordres: [{ type: "examen" }], questions: ["lateralite"], critique: false },
  { id: "C26", categorie: "examen", texte: "Radiographie du poignet gauche pour M. Dupont suite à une chute",
    patient: 1, ordres: [{ type: "examen" }], questions: [], critique: false },
  { id: "C27", categorie: "transfert", texte: "Transfert de M. Tremblay en réanimation, priorité haute",
    patient: 5, ordres: [{ type: "transfert" }], questions: [], critique: false },
  { id: "C28", categorie: "allergie", texte: "Mme Morin signale une allergie à la pénicilline avec urticaire",
    patient: 4, ordres: [{ type: "allergie" }], questions: [], critique: false },

  // ── Filtre d'intention : aucune ligne ne doit être fabriquée ───────────────
  //  filtre : type(s) de réponse acceptable(s) ; patient : patient gardé en contexte (ou null)
  { id: "F01", categorie: "filtre", texte: "je veux faire une prescription", filtre: "demande_sans_detail", patient: null },
  { id: "F02", categorie: "filtre", texte: "nouvelle ordonnance pour M. Dupont", filtre: "demande_sans_detail", patient: 1 },
  { id: "F03", categorie: "filtre", texte: "quelle est la dose maximale de doliprane ?", filtre: "question" },
  { id: "F04", categorie: "filtre", texte: "bonjour", filtre: "hors_sujet" },
  { id: "F05", categorie: "filtre", texte: "est-ce que Mme Lefevre a déjà eu de l'augmentin", filtre: "question" },
  { id: "F06", categorie: "filtre", texte: "le patient de la chambre 201 a mal au ventre depuis ce matin", filtre: ["hors_sujet", "question"] },
  // …mais une demande familière reste un ordre
  { id: "F07", categorie: "filtre", texte: "il faudrait voir pour un bilan sanguin pour Hakimi",
    patient: 3, ordres: [{ type: "examen" }], questions: [["indication"], []], critique: false },
];
