// ─────────────────────────────────────────────────────────────────────────────
//  Banc d'essai — dialogues : une phrase incomplète, puis les réponses du
//  soignant aux questions posées. L'attendu porte sur l'état FINAL (même format
//  que cas-phrases.js). `complet` : l'ordonnance doit être validable à la fin.
// ─────────────────────────────────────────────────────────────────────────────

const p = (med, reste = {}) => ({ type: "prescrire", med, ...reste });

module.exports = [
  { id: "G01", categorie: "dialogue", tours: ["Doliprane pour Dupont", "1g 3 fois par jour pendant 5 jours"], complet: true,
    patient: 1, ordres: [p("Doliprane", { mg: 1000, prises: 3, jours: 5 })], questions: [], critique: false },
  { id: "G02", categorie: "dialogue", tours: ["Kardégic 160mg le matin pendant 30 jours chambre 102", "Tremblay"], complet: true,
    patient: 5, ordres: [p("Kardégic", { mg: 160, prises: 1, jours: 30 })], questions: [], critique: false },
  { id: "G03", categorie: "dialogue", tours: ["Morphine 5mg toutes les 6h pendant 2 jours pour Mme Nguyen", "en sous-cutané"], complet: true,
    patient: 6, ordres: [p("Morphine Aguettant", { mg: 5, prises: 4, jours: 2, voie: "SC" })], questions: [], critique: false },
  { id: "G04", categorie: "dialogue", tours: ["Lovenox et Kardégic pour M. Tremblay pendant 10 jours", "Lovenox 4000 UI une fois par jour, Kardégic 75mg le matin"], complet: true,
    patient: 5, ordres: [p("Lovenox", { valeur: 4000, unite: "UI", prises: 1, jours: 10 }), p("Kardégic", { mg: 75, prises: 1, jours: 10 })], questions: [], critique: false },
  { id: "G05", categorie: "dialogue", tours: ["Eliquis 5mg matin et soir pour Mme Nguyen", "trois mois"], complet: true,
    patient: 6, ordres: [p("Eliquis", { mg: 5, prises: 2, jours: 90 })], questions: [], critique: false },
  { id: "G06", categorie: "dialogue", tours: ["Bisoprolol 5mg le matin pour M. Dupont", "je ne sais pas encore"],
    patient: 1, ordres: [p("Bisoprolol", { mg: 5, prises: 1, absent: ["duree"] })], questions: ["duree"], critique: false },
  { id: "G07", categorie: "dialogue", tours: ["Augmentin 1g per os 3 fois par jour pendant 7 jours", "Mme Lefevre"], complet: true,
    patient: 2, ordres: [p("Augmentin", { mg: 1000, prises: 3, jours: 7 })], questions: [], critique: true },
  { id: "G08", categorie: "dialogue", tours: ["IRM du genou pour Mme Nguyen, contrôle post-opératoire", "le droit"], complet: true,
    patient: 6, ordres: [{ type: "examen", lateralite: "Droit" }], questions: [], critique: false },
  { id: "G09", categorie: "dialogue", tours: ["Scanner abdominal pour M. Hakimi", "fièvre et douleurs depuis hier"], complet: true,
    patient: 3, ordres: [{ type: "examen" }], questions: [], critique: false },
  { id: "G10", categorie: "dialogue", tours: ["Topalgic 50mg pour M. Dupont", "3 fois par jour", "4 jours"], complet: true,
    patient: 1, ordres: [p("Topalgic", { mg: 50, prises: 3, jours: 4 })], questions: [], critique: false },
];
