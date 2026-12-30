// ─────────────────────────────────────────────────────────────────────────────
//  Banc d'essai — règles déterministes, sans modèle (quelques millisecondes).
//  Les attendus sont écrits à la main, sans regarder le code : c'est ce qui
//  permet de trouver une règle fausse ou absente.
// ─────────────────────────────────────────────────────────────────────────────

/** [fonction de lecture, texte, attendu] ; attendu null = doit rester illisible. */
exports.LECTURE = [
  ["dose", "1g", { mg: 1000 }], ["dose", "1 gramme", { mg: 1000 }], ["dose", "0,5 g", { mg: 500 }], ["dose", "2.5mg", { mg: 2.5 }],
  ["dose", "1 000 mg", { mg: 1000 }], ["dose", "4 000 UI", { valeur: 4000 }], ["dose", "10 000 UI", { valeur: 10000 }], ["dose", "75 µg", { mg: 0.075 }],
  ["dose", "cinq cents milligrammes", { mg: 500 }], ["dose", "soixante quinze milligrammes", { mg: 75 }], ["dose", "soixante-quinze milligrammes", { mg: 75 }],
  ["dose", "deux virgule cinq milligrammes", { mg: 2.5 }], ["dose", "quatre mille unités", { valeur: 4000 }], ["dose", "vingt cinq milligrammes", { mg: 25 }],
  ["dose", "cent soixante milligrammes", { mg: 160 }], ["dose", "quatre vingt milligrammes", { mg: 80 }], ["dose", "1 g et demi", { mg: 1500 }],
  ["dose", "un demi comprimé", { valeur: 0.5 }], ["dose", "2 comprimés", { valeur: 2 }], ["dose", "75", null], ["dose", "la dose habituelle", null],
  ["frequence", "3 fois par jour", { prises_par_jour: 3 }], ["frequence", "x4/j", { prises_par_jour: 4 }], ["frequence", "toutes les 6h", { prises_par_jour: 4 }],
  ["frequence", "toutes les 12 heures", { prises_par_jour: 2 }], ["frequence", "ttes les 8h", { prises_par_jour: 3 }], ["frequence", "matin midi et soir", { prises_par_jour: 3 }],
  ["frequence", "matin, midi, soir", { prises_par_jour: 3 }], ["frequence", "matin/midi/soir", { prises_par_jour: 3 }], ["frequence", "matin + soir", { prises_par_jour: 2 }],
  ["frequence", "mat et soir", { prises_par_jour: 2 }], ["frequence", "midi & soir", { prises_par_jour: 2 }], ["frequence", "2 le matin et 1 le soir", { prises_par_jour: 2 }],
  ["frequence", "au coucher", { prises_par_jour: 1 }], ["frequence", "1-0-1", { prises_par_jour: 2 }], ["frequence", "/24h", { prises_par_jour: 1 }],
  ["frequence", "un jour sur deux", null], ["frequence", "3 fois par semaine", null], ["frequence", "une fois par semaine", null], ["frequence", "1 fois par mois", null],
  ["duree", "5 jours", { jours: 5 }], ["duree", "5j", { jours: 5 }], ["duree", "deux semaines", { jours: 14 }], ["duree", "48h", { jours: 2 }], ["duree", "un mois", { jours: 30 }],
  ["duree", "quinze jours", { jours: 15 }], ["duree", "vingt et un jours", { jours: 21 }], ["duree", "vingt huit jours", { jours: 28 }], ["duree", "une dizaine de jours", { jours: 10 }],
  ["duree", "au long cours", { jusqu_a_nouvel_ordre: true }], ["duree", "quelques jours", null], ["duree", "en 30 minutes", null],
  ["voie", "per os", "Per os"], ["voie", "PO", "Per os"], ["voie", "sous cutané", "SC"], ["voie", "IVD", "IV"], ["voie", "IVSE", "IV"], ["voie", "en intramusculaire", "IM"], ["voie", "par la bouche", "Per os"],
  ["lateralite", "droite", "Droit"], ["lateralite", "dt", "Droit"], ["lateralite", "G", "Gauche"], ["lateralite", "des deux côtés", "Bilatéral"],
];

/** Couples dont l'association doit déclencher une alerte CRITIQUE, dans les deux sens. */
exports.COUPLES_CRITIQUES = [
  ["Coumadine", "Advil"], ["Coumadine", "Profenid"], ["Xarelto", "Advil"], ["Eliquis", "Profenid"], ["Coumadine", "Xarelto"], ["Coumadine", "Eliquis"],
  ["Xarelto", "Eliquis"], ["Coumadine", "Lovenox"], ["Xarelto", "Lovenox"], ["Eliquis", "Héparine sodique"], ["Coumadine", "Kardégic"], ["Coumadine", "Plavix"],
  ["Coumadine", "Flagyl"], ["Coumadine", "Flagyl IV"], ["Actiskenan", "Rivotril"], ["Morphine Aguettant", "Rivotril"], ["Topalgic", "Rivotril"],
];

/** Associations courantes : aucune alerte CRITIQUE. */
exports.COUPLES_BANALS = [
  ["Doliprane", "Mopral"], ["Lasilix", "Triatec"], ["Kardégic", "Plavix"], ["Doliprane", "Topalgic"], ["Lovenox", "Doliprane"], ["Bisoprolol", "Triatec"],
  ["Augmentin", "Doliprane"], ["Glucophage", "Tahor"], ["Rocéphine", "Flagyl"], ["Kardégic", "Lovenox"], ["Keppra", "Mopral"], ["Lantus", "Novorapid"],
];

/** Allergie de classe : chaque spécialité de la classe doit être bloquée pour ce patient. */
exports.ALLERGIES = [
  { patient: 2, allergie: "pénicilline", bloques: ["Amoxicilline", "Augmentin", "Augmentin IV", "Clamoxyl"], permis: ["Zithromax", "Ciflox", "Doliprane", "Flagyl"] },
  { patient: 3, allergie: "AINS", bloques: ["Advil", "Profenid"], permis: ["Doliprane", "Topalgic", "Mopral"] },
];

/** [médicament, mg, prises/jour, patient, CRITIQUE attendue] */
exports.DOSES = [
  ["Doliprane", 1000, 4, 1, false], ["Doliprane", 1000, 5, 1, true], ["Perfalgan", 1000, 4, 1, false], ["Perfalgan", 1000, 6, 1, true],
  ["Advil", 400, 6, 6, false], ["Advil", 800, 4, 6, true], ["Topalgic", 100, 4, 6, false], ["Topalgic", 100, 6, 6, true],
  // Erreurs d'un facteur 10 sur des médicaments à risque
  ["Coumadine", 50, 1, 5, true], ["Bisoprolol", 50, 1, 1, true], ["Morphine Aguettant", 100, 6, 6, true], ["Xarelto", 200, 1, 5, true],
  ["Lasilix", 4000, 1, 1, true], ["Rivotril", 20, 2, 2, true],
];
