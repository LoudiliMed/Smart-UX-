// Tests du pipeline NLP v2 — partie déterministe uniquement.
// Les « extractions » ci-dessous simulent la sortie du LLM : on vérifie que le
// code décide correctement, indépendamment du modèle utilisé.

import { lireDose, lireFrequence, lireDuree, lireVoie } from "../nlp/normalisation";
import { trouverExtrait } from "../nlp/texte";
import { resoudreMedicament, resoudrePatient } from "../nlp/resolution";
import {
  nouvelEtat, analyser, appliquerReponseSimple, appliquerReponseExtraite, appliquerSaisies, lignesPrescription,
} from "../nlp/pipeline";
import { chargerBdpm } from "../nlp/referentiel";

const analyse = (phrase, extraction, contexte, actifs) =>
  analyser(nouvelEtat(phrase, extraction), contexte, actifs);

describe("normalisation", () => {
  test("doses", () => {
    expect(lireDose("1g")).toMatchObject({ valeur: 1, unite: "g", mg: 1000 });
    expect(lireDose("500 mg")).toMatchObject({ mg: 500 });
    expect(lireDose("un gramme")).toMatchObject({ mg: 1000 });
    expect(lireDose("4000 UI")).toMatchObject({ valeur: 4000, unite: "UI" });
    expect(lireDose("2 comprimés")).toMatchObject({ valeur: 2, unite: "comprimé" });
    expect(lireDose("une dose")).toBeNull();
  });
  test("fréquences", () => {
    expect(lireFrequence("toutes les 6h")).toMatchObject({ prises_par_jour: 4, intervalle_h: 6 });
    expect(lireFrequence("3x/j")).toMatchObject({ prises_par_jour: 3 });
    expect(lireFrequence("trois fois par jour")).toMatchObject({ prises_par_jour: 3 });
    expect(lireFrequence("matin et soir")).toMatchObject({ prises_par_jour: 2 });
    expect(lireFrequence("le matin")).toMatchObject({ prises_par_jour: 1 });
  });
  test("durées", () => {
    expect(lireDuree("pendant 5 jours").jours).toBe(5);
    expect(lireDuree("une semaine").jours).toBe(7);
    expect(lireDuree("pdt 48h").jours).toBe(2);
    expect(lireDuree("jusqu'à nouvel ordre").jusqu_a_nouvel_ordre).toBe(true);
  });
  test("voies — sous-cutané avant cutané", () => {
    expect(lireVoie("en sous-cutané")).toBe("SC");
    expect(lireVoie("per os")).toBe("Per os");
    expect(lireVoie("en IV")).toBe("IV");
  });
});

describe("ancrage", () => {
  test("exact, approché, inventé", () => {
    expect(trouverExtrait("Doliprane", "prescrire doliprane 1g")?.mode).toBe("exact");
    expect(trouverExtrait("Doliprane", "prescrir dolipran 1g")?.mode).toBe("approx");
    expect(trouverExtrait("pendant 5 jours", "doliprane 1g 3x/j")).toBeNull();
  });
});

describe("référentiel", () => {
  test("molécule + voie → bonne spécialité", () => {
    expect(resoudreMedicament("Paracétamol", "IV").med.brand).toBe("Perfalgan");
    expect(resoudreMedicament("Doliprane", "IV").med.brand).toBe("Perfalgan");
    expect(resoudreMedicament("Augmentin").med.brand).toBe("Augmentin");
    expect(resoudreMedicament("dolipran").med.brand).toBe("Doliprane");
  });
  test("plusieurs formes sans voie → ambiguïté, pas de choix arbitraire", () => {
    const r = resoudreMedicament("morphine");
    expect(r.statut).toBe("voie_ambigue");
    expect(r.options).toEqual(expect.arrayContaining(["Per os", "IV", "SC"]));
  });
  test("hors livret", () => {
    expect(resoudreMedicament("Spasfon").statut).toBe("inconnu");
  });
  test("patients : faute, chambre partagée, contexte", () => {
    expect(resoudrePatient("M. Dupon").patient.last_name).toBe("Dupont");
    const ch = resoudrePatient(null, "102");
    expect(ch.statut).toBe("ambigu");
    expect(ch.options).toEqual(["Jean Dupont", "René Tremblay"]);
    expect(resoudrePatient("lui", null, { patient_id: 3 }).patient.last_name).toBe("Hakimi");
  });
});

describe("pipeline complet", () => {
  test("plusieurs médicaments, durée partagée, voie déduite → 0 question", () => {
    const phrase = "Pour Mme Lefevre : Keppra 500mg matin et soir et Mopral 20mg le matin, pendant 10 jours";
    const r = analyse(phrase, {
      patient: "Mme Lefevre",
      ordres: [
        { type: "prescrire", medicament: "Keppra", dose: "500mg", frequence: "matin et soir", duree: "pendant 10 jours" },
        { type: "prescrire", medicament: "Mopral", dose: "20mg", frequence: "le matin", duree: "pendant 10 jours" },
      ],
    });
    expect(r.ordres).toHaveLength(2);
    expect(r.ordres.map((o) => o.valeurs.voie)).toEqual(["Per os", "Per os"]);
    expect(r.questions).toHaveLength(0);
    expect(r.pret).toBe(true);
  });

  test("même champ manquant sur deux ordres → une seule question", () => {
    const phrase = "Hakimi : Doliprane 1g 4 fois par jour et Advil 400mg 3 fois par jour";
    const r = analyse(phrase, {
      patient: "Hakimi",
      ordres: [
        { type: "prescrire", medicament: "Doliprane", dose: "1g", frequence: "4 fois par jour" },
        { type: "prescrire", medicament: "Advil", dose: "400mg", frequence: "3 fois par jour" },
      ],
    });
    expect(r.questions).toHaveLength(1);
    expect(r.questions[0]).toMatchObject({ champs: ["duree"], cibles: [0, 1] });
    expect(r.questions[0].texte).toMatch(/Doliprane et Advil/);
    // Hakimi est allergique à l'ibuprofène
    expect(r.alertes.some((a) => a.gravite === "CRITIQUE" && /Allergie/.test(a.message))).toBe(true);
  });

  test("allergie à la pénicilline détectée par la classe du médicament", () => {
    const phrase = "Augmentin 1g 3 fois par jour pendant 7 jours pour Mme Lefevre";
    const r = analyse(phrase, {
      patient: "Mme Lefevre",
      ordres: [{ type: "prescrire", medicament: "Augmentin", dose: "1g", frequence: "3 fois par jour", duree: "pendant 7 jours" }],
    });
    expect(r.bloquant).toBe(true);
  });

  test("interaction entre deux médicaments de la même phrase", () => {
    const phrase = "Pour M. Tremblay : Coumadine 5mg le soir et Advil 400mg 3 fois par jour pendant 3 jours";
    const r = analyse(phrase, {
      patient: "M. Tremblay",
      ordres: [
        { type: "prescrire", medicament: "Coumadine", dose: "5mg", frequence: "le soir" },
        { type: "prescrire", medicament: "Advil", dose: "400mg", frequence: "3 fois par jour", duree: "pendant 3 jours" },
      ],
    });
    expect(r.alertes.some((a) => a.gravite === "CRITIQUE" && /Coumadine|Advil/.test(a.message))).toBe(true);
  });

  test("dose maximale journalière dépassée", () => {
    const phrase = "Doliprane 1g toutes les 4h pendant 3 jours pour Mme Nguyen";
    const r = analyse(phrase, {
      patient: "Mme Nguyen",
      ordres: [{ type: "prescrire", medicament: "Doliprane", dose: "1g", frequence: "toutes les 4h", duree: "pendant 3 jours" }],
    });
    expect(r.alertes[0]).toMatchObject({ gravite: "CRITIQUE" });
    expect(r.alertes[0].message).toMatch(/6 g/);
  });

  test("une valeur inventée par le modèle est rejetée puis demandée", () => {
    const phrase = "Doliprane 3 fois par jour pendant 5 jours pour M. Dupont";
    const etat = nouvelEtat(phrase, {
      patient: "M. Dupont",
      ordres: [{ type: "prescrire", medicament: "Doliprane", dose: "1g", frequence: "3 fois par jour", duree: "pendant 5 jours" }],
    });
    expect(etat.rejetes).toEqual([{ ordre: 0, champ: "dose", texte: "1g" }]);
    const r = analyser(etat);
    expect(r.questions[0].champs).toEqual(["dose"]);
    // Pas de boutons pour une dose : la liste ne serait pas exhaustive
    expect(r.questions[0].options).toEqual([]);
    expect(r.questions[0].aide).toMatch(/Ex/);
  });
});

describe("robustesse aux erreurs du modèle (observées sur le banc)", () => {
  test("patient rangé dans un commentaire → retrouvé par le code dans la phrase", () => {
    const phrase = "Prescrire 500mg de Doliprane per os toutes les 6h pendant 5 jours pour le patient Dupont";
    const r = analyse(phrase, {
      ordres: [{ type: "prescrire", medicament: "Doliprane", dose: "500mg", voie: "per os",
        frequence: "toutes les 6h", duree: "5 jours", commentaire: "pour le patient Dupont" }],
    });
    expect(r.patient.patient.last_name).toBe("Dupont");
    expect(r.pret).toBe(true);
  });

  test("valeur reformulée par le modèle → retrouvée telle qu'écrite dans la phrase", () => {
    const phrase = "Doliprane 1g si douleur jusqu'à 3 fois par jour pour M. Dupont";
    const etat = nouvelEtat(phrase, {
      patient: "M. Dupont",
      ordres: [{ type: "prescrire", medicament: "Doliprane", dose: "1g", si_besoin: "si douleur", frequence: "maximum 3 fois par jour" }],
    });
    expect(etat.rejetes).toEqual([]);
    expect(etat.ordres[0].extraits.frequence).toMatchObject({ texte: "3 fois par jour", mode: "equivalent" });
    expect(analyser(etat).pret).toBe(true);
  });

  test("reformulée ET dans la mauvaise case → retrouvée puis reclassée", () => {
    const phrase = "Spasfon 2 comprimés si douleur jusqu'à 3 fois par jour pour M. Tremblay";
    const r = analyse(phrase, {
      patient: "M. Tremblay",
      ordres: [{ type: "prescrire", medicament: "Spasfon", dose: "2 comprimés", si_besoin: "si douleur", priorite: "maximum 3 fois par jour" }],
    });
    expect(r.etat.rejetes).toEqual([]);
    expect(r.ordres[0].valeurs.frequence.prises_par_jour).toBe(3);
  });

  test("valeur traduite par le modèle (« 10 days ») → « 10 jours » retrouvé dans la phrase", () => {
    const phrase = "Keppra 500mg matin et soir pendant 10 jours pour Mme Lefevre";
    const etat = nouvelEtat(phrase, {
      patient: "Mme Lefevre",
      ordres: [{ type: "prescrire", medicament: "Keppra", dose: "500mg", frequence: "matin et soir", duree: "10 days" }],
    });
    expect(etat.rejetes).toEqual([]);
    expect(etat.ordres[0].extraits.duree).toMatchObject({ texte: "10 jours", mode: "equivalent" });
  });

  test("valeur inventée sans équivalent dans la phrase → toujours rejetée", () => {
    const etat = nouvelEtat("Doliprane 1g pour M. Dupont pendant 5 jours", {
      patient: "M. Dupont",
      ordres: [{ type: "prescrire", medicament: "Doliprane", dose: "1g", frequence: "toutes les 6h", duree: "pendant 5 jours" }],
    });
    expect(etat.rejetes).toEqual([{ ordre: 0, champ: "frequence", texte: "toutes les 6h" }]);
  });

  test("information dans la mauvaise case → reclassée d'après son contenu", () => {
    const phrase = "Doliprane 1g si douleur, maximum 4 fois par jour, pour M. Dupont";
    const r = analyse(phrase, {
      patient: "M. Dupont",
      ordres: [{ type: "prescrire", medicament: "Doliprane", dose: "1g", si_besoin: "si douleur", priorite: "maximum 4 fois par jour" }],
    });
    expect(r.ordres[0].valeurs.frequence.prises_par_jour).toBe(4);
    expect(r.pret).toBe(true);
  });

  test("durée finale propagée aux médicaments simplement coordonnés, jamais la dose", () => {
    const phrase = "Lovenox et Kardégic 75mg pour M. Tremblay pendant 10 jours";
    const r = analyse(phrase, {
      patient: "M. Tremblay",
      ordres: [
        { type: "prescrire", medicament: "Lovenox" },
        { type: "prescrire", medicament: "Kardégic", dose: "75mg", duree: "pendant 10 jours" },
      ],
    });
    expect(r.ordres[0].valeurs.duree.jours).toBe(10);
    expect(r.ordres[0].valeurs.dose).toBeUndefined();
  });

  test("pas de propagation quand chaque médicament a ses propres attributs", () => {
    const phrase = "Pour M. Tremblay : Coumadine 5mg le soir et Advil 400mg 3 fois par jour pendant 3 jours";
    const r = analyse(phrase, {
      patient: "M. Tremblay",
      ordres: [
        { type: "prescrire", medicament: "Coumadine", dose: "5mg", frequence: "le soir" },
        { type: "prescrire", medicament: "Advil", dose: "400mg", frequence: "3 fois par jour", duree: "pendant 3 jours" },
      ],
    });
    expect(r.ordres[0].valeurs.duree).toBeUndefined();          // on demande, on ne devine pas
    expect(r.questions[0]).toMatchObject({ champs: ["duree"], cibles: [0] });
  });

  test("négation classée en ordre d'allergie sans substance → ordre écarté", () => {
    const phrase = "Pas d'AINS pour M. Hakimi, prescrire Doliprane 1g 3 fois par jour pendant 3 jours";
    const r = analyse(phrase, {
      patient: "M. Hakimi",
      ordres: [
        { type: "prescrire", medicament: "Doliprane", dose: "1g", frequence: "3 fois par jour", duree: "3 jours", commentaire: "Pas d'AINS" },
        { type: "allergie", commentaire: "Pas d'AINS" },
      ],
    });
    expect(r.ordres.map((o) => o.type)).toEqual(["prescrire"]);
    expect(r.questions).toHaveLength(0);
  });
});

describe("rédaction des ordres", () => {
  const phrases = (phrase, extraction) => analyse(phrase, extraction).ordres.map((o) => o.phrase);

  test("prescription complète, DCI en premier", () => {
    expect(phrases("Doliprane 500mg per os toutes les 6h pendant 5 jours pour M. Dupont", {
      patient: "M. Dupont",
      ordres: [{ type: "prescrire", medicament: "Doliprane", dose: "500mg", voie: "per os", frequence: "toutes les 6h", duree: "pendant 5 jours" }],
    })).toEqual(["Paracétamol (Doliprane) 500 mg per os, toutes les 6 heures, pendant 5 jours."]);
  });

  test("moment de prise, si besoin, voie déduite", () => {
    expect(phrases("Keppra 500mg matin et soir pendant 10 jours et Doliprane 1g si douleur maximum 4 fois par jour pour Mme Lefevre", {
      patient: "Mme Lefevre",
      ordres: [
        { type: "prescrire", medicament: "Keppra", dose: "500mg", frequence: "matin et soir", duree: "pendant 10 jours" },
        { type: "prescrire", medicament: "Doliprane", dose: "1g", si_besoin: "si douleur", frequence: "maximum 4 fois par jour" },
      ],
    })).toEqual([
      "Lévétiracétam (Keppra) 500 mg per os, matin et soir, pendant 10 jours.",
      "Paracétamol (Doliprane) 1 g per os si douleur, jusqu'à 4 fois par jour.",
    ]);
  });

  test("le manque apparaît dans la phrase", () => {
    expect(phrases("Doliprane 500mg per os toutes les 6h pour M. Dupont", {
      patient: "M. Dupont",
      ordres: [{ type: "prescrire", medicament: "Doliprane", dose: "500mg", voie: "per os", frequence: "toutes les 6h" }],
    })).toEqual(["Paracétamol (Doliprane) 500 mg per os, toutes les 6 heures, pendant [durée à préciser]."]);
  });

  test("autres ordres", () => {
    expect(phrases("Arrêter le Xarelto, transfert en réanimation priorité haute, radio du poignet gauche suite à une chute, allergie à la pénicilline (urticaire) pour Mme Lefevre", {
      patient: "Mme Lefevre",
      ordres: [
        { type: "arreter", medicament: "Xarelto" },
        { type: "transfert", service: "en réanimation", priorite: "priorité haute" },
        { type: "examen", examen: "radio du poignet", lateralite: "gauche", indication: "suite à une chute" },
        { type: "allergie", allergene: "à la pénicilline", reaction: "urticaire" },
      ],
    })).toEqual([
      "Arrêt du traitement : Rivaroxaban (Xarelto).",
      "Transfert en réanimation, en urgence.",
      "Radio du poignet, côté gauche, suite à une chute.",
      "Allergie signalée : pénicilline (urticaire).",
    ]);
  });
});

describe("filtre d'intention (couche primaire)", () => {
  const { prefiltrer, decider } = require("../nlp/filtre");

  test("cas évidents traités sans LLM", () => {
    expect(prefiltrer("bonjour")).toMatchObject({ type: "hors_sujet", salutation: true });
    expect(prefiltrer("??")).toMatchObject({ type: "hors_sujet" });
    expect(prefiltrer("Quelle est la dose maximale de Doliprane ?")).toMatchObject({ type: "question" });
    expect(prefiltrer("est-ce que Mme Lefevre est allergique à la pénicilline")).toMatchObject({ type: "question" });
  });

  test("un ordre n'est jamais pris pour une question", () => {
    expect(prefiltrer("je veux faire une prescription")).toBeNull();           // → LLM
    expect(prefiltrer("Prescrire Doliprane 1g pour Dupont ?")).toBeNull();     // verbe d'ordre
    expect(prefiltrer("Doliprane 1g 3x/j 5 jours pour M. Dupont")).toBeNull();
  });

  test("demande sans détail : le patient nommé est gardé en contexte", () => {
    const r = analyse("je veux faire une prescription pour M. Dupont",
      { intention: "demande_sans_detail", patient: "M. Dupont", chambre: "", ordres: [] });
    expect(decider(r, "demande_sans_detail")).toMatchObject({ type: "demande_sans_detail", patient_id: 1 });
  });

  test("« Veux » n'est jamais pris pour un patient, et rien n'est fabriqué", () => {
    const r = analyse("je veux faire une prescription",
      { intention: "demande_sans_detail", patient: "", chambre: "", ordres: [{ type: "prescrire" }] });
    expect(r.ordres).toHaveLength(0);
    expect(decider(r, "demande_sans_detail")).toMatchObject({ type: "demande_sans_detail", patient_id: null });
  });

  test("tournure familière : l'examen nommé devient un ordre, même si le modèle ne l'a pas vu", () => {
    const r = analyse("il faudrait voir pour un bilan sanguin pour Hakimi",
      { intention: "demande_sans_detail", patient: "Hakimi", chambre: "", ordres: [] });
    expect(r.ordres.map((o) => o.phrase)).toEqual(["Bilan sanguin, [motif à préciser]."]);
    expect(decider(r, "demande_sans_detail")).toBeNull();
  });

  test("une question sur un examen n'en crée pas", () => {
    const r = analyse("le patient a-t-il déjà eu une IRM cérébrale",
      { intention: "question", patient: "", chambre: "", ordres: [] });
    expect(r.ordres).toHaveLength(0);
  });

  test("des ordres ancrés l'emportent sur l'intention annoncée par le modèle", () => {
    const r = analyse("Doliprane 1g 3x/j pendant 5 jours pour M. Dupont",
      { intention: "question", patient: "M. Dupont", chambre: "", ordres: [{ type: "prescrire", medicament: "Doliprane", dose: "1g", frequence: "3x/j", duree: "pendant 5 jours" }] });
    expect(decider(r, "question")).toBeNull();
  });
});

describe("analyse IA — lecture de la réponse du modèle", () => {
  const { parseAlertBlocks } = require("../ai/prompts");
  test("blocs avec puces sur plusieurs lignes", () => {
    const brut = `Analyse assistée par IA — vérification clinique recommandée.

**CRITIQUE** :
- **Grossesse probable** :
  L'ibuprofène est contre-indiqué en fin de grossesse.
  Alternative : paracétamol seul.

**MODERE** : Surveiller la fonction hépatique.

---
*Aucun autre risque identifié.*`;
    expect(parseAlertBlocks(brut)).toEqual([
      { gravite: "CRITIQUE", message: "Grossesse probable : L'ibuprofène est contre-indiqué en fin de grossesse. Alternative : paracétamol seul." },
      { gravite: "MODERE", message: "Surveiller la fonction hépatique." },
    ]);
  });
  test("aucune alerte", () => {
    expect(parseAlertBlocks("Analyse assistée par IA — vérification clinique recommandée.\n\nAucune interaction identifiée dans les données disponibles.")).toEqual([]);
  });
});

describe("référentiel national (BDPM)", () => {
  // Extrait représentatif de la base publique des médicaments (le vrai fichier n'est pas versionné)
  const kardegic = (mg, cis) => ({
    cis, denomination: `KARDEGIC ${mg} mg, poudre pour solution buvable en sachet`, marque: "KARDEGIC",
    forme: "poudre pour solution buvable", dosage_nomme: { valeur: mg, unite: "mg", mg }, voies: ["orale"],
    collectivites: true, substances: [{ dci: "ACIDE ACÉTYLSALICYLIQUE", dosage: `${mg} mg`, valeur: mg, unite: "mg", mg }],
  });
  const MINI = {
    source: "test", licence: "test", fichiers_du: "2026-11-16",
    specialites: [
      kardegic(75, "1"), kardegic(160, "2"), kardegic(300, "3"),
      { cis: "4", denomination: "SPASFON, comprimé enrobé", marque: "SPASFON", forme: "comprimé enrobé",
        dosage_nomme: null, voies: ["orale"], collectivites: true,
        substances: [{ dci: "PHLOROGLUCINOL ANHYDRE", dosage: "62,233 mg", valeur: 62.233, unite: "mg", mg: 62.233 }] },
    ],
  };
  beforeAll(() => chargerBdpm(MINI));
  afterAll(() => chargerBdpm(null));

  const kardegicDe = (dose) => analyse(`Kardégic ${dose} le matin pendant 30 jours pour M. Tremblay`, {
    patient: "M. Tremblay",
    ordres: [{ type: "prescrire", medicament: "Kardégic", ...(dose && { dose }), frequence: "le matin", duree: "pendant 30 jours" }],
  });

  test("dosage inexistant → alerte avec les dosages commercialisés", () => {
    const a = kardegicDe("500mg").alertes.find((x) => x.id.startsWith("DOSAGE"));
    expect(a.gravite).toBe("MODERE");
    expect(a.message).toMatch(/75 mg, 160 mg, 300 mg/);
  });

  test("dosage existant ou multiple d'un dosage → pas d'alerte", () => {
    expect(kardegicDe("160mg").alertes.some((x) => x.id.startsWith("DOSAGE"))).toBe(false);
    expect(kardegicDe("150mg").alertes.some((x) => x.id.startsWith("DOSAGE"))).toBe(false); // 2 × 75 mg
  });

  test("dose manquante → les dosages officiels sont proposés", () => {
    expect(kardegicDe("").questions[0]).toMatchObject({ champs: ["dose"], options: ["75 mg", "160 mg", "300 mg"] });
  });

  test("médicament hors livret reconnu dans la base nationale", () => {
    const r = analyse("Spasfon 2 comprimés 3 fois par jour pendant 3 jours pour Hakimi", {
      patient: "Hakimi",
      ordres: [{ type: "prescrire", medicament: "Spasfon", dose: "2 comprimés", frequence: "3 fois par jour", duree: "pendant 3 jours" }],
    });
    expect(r.ordres[0].valeurs.medicament.horsLivret).toBe(true);
    expect(r.ordres[0].phrase).toBe("Phloroglucinol (Spasfon) 2 comprimés per os, 3 fois par jour, pendant 3 jours.");
    expect(r.alertes.find((a) => a.id.startsWith("LIVRET")).message).toMatch(/livret thérapeutique.*pharmacie/);
    expect(r.pret).toBe(true);
  });
});

describe("réponses aux questions", () => {
  test("réponse courte « 5 » à la durée", () => {
    const phrase = "Prescrire 500mg de Doliprane per os toutes les 6h pour le patient Dupont";
    const r1 = analyse(phrase, {
      patient: "le patient Dupont",
      ordres: [{ type: "prescrire", medicament: "Doliprane", dose: "500mg", voie: "per os", frequence: "toutes les 6h" }],
    });
    expect(r1.questions).toHaveLength(1);
    const etat2 = appliquerReponseSimple(r1.etat, r1.questions[0], "5");
    const r2 = analyser(etat2);
    expect(r2.pret).toBe(true);
    expect(r2.ordres[0].valeurs.duree.jours).toBe(5);
  });

  test("homonymie de chambre levée par le prénom", () => {
    const phrase = "Kardégic 75mg le matin pendant 30 jours chambre 102";
    const r1 = analyse(phrase, {
      chambre: "102",
      ordres: [{ type: "prescrire", medicament: "Kardégic", dose: "75mg", frequence: "le matin", duree: "pendant 30 jours" }],
    });
    expect(r1.questions[0].champs).toEqual(["patient"]);
    const r2 = analyser(appliquerReponseSimple(r1.etat, r1.questions[0], "Jean"));
    expect(r2.patient.patient.last_name).toBe("Dupont");
    expect(r2.pret).toBe(true);
  });

  test("réponse riche répartie sur deux médicaments", () => {
    const phrase = "Lovenox et Kardégic pour M. Tremblay pendant 10 jours";
    const r1 = analyse(phrase, {
      patient: "M. Tremblay",
      ordres: [
        { type: "prescrire", medicament: "Lovenox", duree: "pendant 10 jours" },
        { type: "prescrire", medicament: "Kardégic", duree: "pendant 10 jours" },
      ],
    });
    expect(r1.questions).toHaveLength(1);
    expect(r1.questions[0].champs).toEqual(["dose", "frequence"]);

    const reponse = "Kardégic 75mg le matin et Lovenox 4000 UI une fois par jour";
    const etat2 = appliquerReponseExtraite(r1.etat, r1.questions[0], reponse, {
      ordres: [
        { type: "prescrire", medicament: "Kardégic", dose: "75mg", frequence: "le matin" },
        { type: "prescrire", medicament: "Lovenox", dose: "4000 UI", frequence: "une fois par jour" },
      ],
    });
    const r2 = analyser(etat2);
    expect(r2.ordres[0].valeurs.dose.libelle).toBe("4000 UI");   // Lovenox reste Lovenox
    expect(r2.ordres[1].valeurs.dose.libelle).toBe("75 mg");
    expect(r2.pret).toBe(true);
  });

  test("lignes prêtes pour la base", () => {
    const phrase = "Arrêter le Xarelto et transfert en réanimation pour Mme Lefevre";
    const r = analyse(phrase, {
      patient: "Mme Lefevre",
      ordres: [{ type: "arreter", medicament: "Xarelto" }, { type: "transfert", service: "en réanimation" }],
    });
    const lignes = lignesPrescription(r);
    expect(lignes.map((l) => l.action)).toEqual(["stopper", "transfert"]);
    expect(lignes[1].service).toBe("Réanimation");
    expect(lignes[0].patient_id).toBe(2);
  });
});

describe("cases « à préciser » remplies directement", () => {
  const phrase = "Lovenox et Kardégic pour M. Tremblay pendant 10 jours";
  const brouillon = () => analyse(phrase, {
    patient: "M. Tremblay",
    ordres: [
      { type: "prescrire", medicament: "Lovenox", duree: "pendant 10 jours" },
      { type: "prescrire", medicament: "Kardégic", duree: "pendant 10 jours" },
    ],
  });

  test("chaque case vise son ordre : l'ordonnance devient complète", () => {
    const r1 = brouillon();
    expect(r1.ordres[0].manquants).toEqual(expect.arrayContaining(["dose", "frequence"]));
    const { etat, erreurs } = appliquerSaisies(r1.etat, [
      { index: 0, champ: "dose", texte: "4000 UI" }, { index: 0, champ: "frequence", texte: "1" },
      { index: 1, champ: "dose", texte: "75 mg" }, { index: 1, champ: "frequence", texte: "le matin" },
    ]);
    expect(erreurs).toEqual([]);
    const r2 = analyser(etat);
    expect(r2.pret).toBe(true);
    expect(r2.ordres[0].valeurs.dose.valeur).toBe(4000);
    expect(r2.ordres[0].valeurs.frequence.prises_par_jour).toBe(1);
    expect(r2.ordres[1].valeurs.dose.mg).toBe(75);
    expect(etat.ordres[0].extraits.dose.origine).toBe("saisie");
  });

  test("valeur illisible : refusée avec un message, le reste est appliqué", () => {
    const { etat, erreurs } = appliquerSaisies(brouillon().etat, [
      { index: 0, champ: "dose", texte: "beaucoup" }, { index: 1, champ: "dose", texte: "75 mg" },
    ]);
    expect(erreurs).toHaveLength(1);
    expect(erreurs[0]).toMatchObject({ index: 0, champ: "dose", texte: "beaucoup" });
    const r = analyser(etat);
    expect(r.ordres[0].manquants).toContain("dose");
    expect(r.ordres[1].manquants).not.toContain("dose");
  });

  test("champ non saisissable ou ordre inexistant : ignoré", () => {
    const r1 = brouillon();
    const { etat, erreurs } = appliquerSaisies(r1.etat, [
      { index: 9, champ: "dose", texte: "1 g" }, { index: 0, champ: "patient", texte: "Dupont" },
    ]);
    expect(erreurs).toEqual([]);
    expect(etat).toEqual(r1.etat);
  });

  test("dose sans unité : complétée seulement si l'unité du médicament est certaine", () => {
    chargerBdpm({
      source: "test", licence: "test", fichiers_du: "2026-12-10",
      specialites: [75, 160].map((mg, i) => ({
        cis: String(i), denomination: `KARDEGIC ${mg} mg`, marque: "KARDEGIC", forme: "poudre pour solution buvable",
        dosage_nomme: { valeur: mg, unite: "mg", mg }, voies: ["orale"], collectivites: true,
        substances: [{ dci: "ACIDE ACÉTYLSALICYLIQUE", dosage: `${mg} mg`, valeur: mg, unite: "mg", mg }],
      })),
    });
    try {
      const r1 = brouillon();
      expect(r1.ordres[1].suggestions.dose).toEqual(["75 mg", "160 mg"]);
      const { etat, erreurs } = appliquerSaisies(r1.etat, [
        { index: 1, champ: "dose", texte: "75" },    // Kardégic : toujours en mg → 75 mg
        { index: 0, champ: "dose", texte: "4000" },  // Lovenox absent de la base : unité inconnue → refus
      ]);
      expect(etat.ordres[1].extraits.dose.texte).toBe("75 mg");
      expect(erreurs.map((e) => e.index)).toEqual([0]);
    } finally {
      chargerBdpm(null);
    }
  });
});
