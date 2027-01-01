// Relecture de la phrase par le code : sens des ordres, nombres, sécurité.
// Les extractions sont écrites à la main, y compris les erreurs typiques du modèle.
import { enChiffres, trouverExtrait } from "../nlp/texte";
import { lireDose, lireFrequence, lireDuree } from "../nlp/normalisation";
import { nouvelEtat, analyser, decider, prefiltrer, appliquerReponseSimple } from "../nlp/pipeline";
import { construireDossier } from "../ai/dossier";
import { verifierReponse, protegerSansDroit } from "../ai/verification";

const jouer = (phrase, ordres, { patient = "", chambre = "", actifs = [], intention = "ordres" } = {}) =>
  analyser(nouvelEtat(phrase, { intention, patient, chambre, ordres }), {}, actifs);
const types = (r) => r.ordres.map((o) => `${o.type} ${o.libelle}`);
const critiques = (r) => r.alertes.filter((a) => a.gravite === "CRITIQUE").map((a) => a.id);

describe("nombres", () => {
  test.each([
    ["1 000 mg", "1000 mg"], ["12 500 UI", "12500 ui"], ["soixante-dix-neuf", "79"], ["quatre vingt onze", "91"],
    ["deux cent cinquante", "250"], ["trois mille cinq cents", "3500"], ["trente et un", "31"], ["un virgule vingt cinq", "1.25"],
    ["zéro virgule zéro cinq", "0.05"], ["2 cp et demi", "2.5 cp"], ["une huitaine de jours", "8 jours"],
    ["chambre 102 500mg", "chambre 102 500mg"], ["trois fois par jour", "3 fois par jour"],
  ])("« %s » → « %s »", (brut, attendu) => expect(enChiffres(brut)).toBe(attendu));

  test("un extrait ne se retrouve pas dans un nombre plus grand", () => {
    expect(trouverExtrait("5 mg", "Triatec 2,5 mg le soir")).toBeNull();
    expect(trouverExtrait("10mg", "Tahor 100mg le soir")).toBeNull();
    expect(trouverExtrait("5 mg", "Drogue 5 mg/kg")).toBeNull();
    expect(trouverExtrait("quinze milligrammes", "soixante quinze milligrammes")).toBeNull();
    expect(trouverExtrait("trois cents mg", "300 mg le soir")?.mode).toBe("exact");
  });

  test("jamais de dose nulle, ni de choix fait à la place du prescripteur", () => {
    expect(lireDose("0 mg")).toBeNull();
    expect(lireDose("250 mg ou 500 mg")).toBeNull();
    expect(lireDuree("5 à 7 jours")).toBeNull();
  });
});

describe("fréquences", () => {
  test.each([
    ["matin & soir", 2, "matin et soir"], ["1-1-0", 2, "matin et midi"], ["0-0-0-1", 1, "au coucher"],
    ["le soir au coucher", 1, "au coucher"], ["ttes les 4h", 6, "toutes les 4 h"], ["/24h", 1, "1 fois par jour"], ["l'après-midi", 1, "l'après-midi"],
  ])("« %s »", (texte, prises, libelle) => expect(lireFrequence(texte)).toMatchObject({ prises_par_jour: prises, libelle }));

  test("prises inégales : toutes les unités comptent", () =>
    expect(lireFrequence("2 le matin et 1 le soir")).toMatchObject({ prises_par_jour: 2, unites_par_jour: 3 }));
  test.each(["2 fois par semaine le matin", "un jour sur trois", "demain matin"])("« %s » n'est pas un rythme quotidien", (t) =>
    expect(lireFrequence(t)).toBeNull());
});

describe("sens des ordres", () => {
  test.each(["Ne pas suspendre le Tahor de M. Dupont", "N'arrête surtout pas le Tahor de M. Dupont", "Tahor : ne pas arrêter, M. Dupont"])(
    "« %s » : aucun arrêt, et on le dit", (phrase) => {
      const r = jouer(phrase, [{ type: "arreter", medicament: "Tahor" }]);
      expect(r.vide).toBe(true);
      expect(decider(r, "ordres").message).toMatch(/Tahor.*aucun ordre créé/);
    });
  test("la négation ne déborde pas sur l'ordre suivant", () => {
    const r = jouer("Ne pas arrêter le Tahor, Mopral 20mg le matin 5 jours et stopper l'Amlor chez M. Dupont", [
      { type: "arreter", medicament: "Tahor" }, { type: "prescrire", medicament: "Mopral", dose: "20mg", frequence: "le matin", duree: "5 jours" },
      { type: "arreter", medicament: "Amlor" }]);
    expect(types(r)).toEqual(["prescrire Mopral", "arreter Amlor"]);
  });
  test("une négation sans rapport ne supprime rien", () => {
    const r = jouer("Il ne mange pas, arrêter Glucophage chez M. Dupont", [{ type: "arreter", medicament: "Glucophage" }]);
    expect(types(r)).toEqual(["arreter Glucophage"]);
  });
  test("remplacer A par B : arrêt de A", () => {
    const r = jouer("Substituer Tahor par Amlor 5mg le soir 30 jours, M. Dupont", [
      { type: "modifier", medicament: "Tahor", duree: "30 jours" }, { type: "prescrire", medicament: "Amlor", dose: "5mg", frequence: "le soir", duree: "30 jours" }]);
    expect(types(r)).toEqual(["arreter Tahor", "prescrire Amlor"]);
  });
  test("deux paliers du même médicament restent deux ordres", () => {
    const r = jouer("Solupred 20mg le matin 4 jours puis Solupred 5mg le matin 4 jours, M. Dupont", [
      { type: "prescrire", medicament: "Solupred", dose: "20mg", frequence: "le matin", duree: "4 jours" },
      { type: "prescrire", medicament: "Solupred", dose: "5mg", frequence: "le matin", duree: "4 jours" }]);
    expect(r.ordres.map((o) => o.valeurs.dose.mg)).toEqual([20, 5]);
  });
  test("« 5 ou 10 mg » : une seule ligne, la dose est demandée", () => {
    const r = jouer("Amlor 5 ou 10 mg le soir pendant 30 jours pour M. Dupont", [
      { type: "prescrire", medicament: "Amlor", dose: "10 mg", frequence: "le soir", duree: "30 jours" }], { patient: "M. Dupont" });
    expect(r.questions.map((q) => q.champs)).toEqual([["dose"]]);
  });
  test("un récit ne crée pas d'ordre, une décision si", () => {
    const ordre = [{ type: "modifier", medicament: "Tahor", dose: "40mg" }];
    expect(jouer("M. Dupont prenait du Tahor 40mg", ordre).vide).toBe(true);
    expect(jouer("M. Dupont prenait du Tahor, augmenter à 40mg", ordre).vide).toBe(false);
  });
  test("ordre télégraphique manqué par le modèle", () => {
    expect(types(jouer("Amlor et Tahor pour M. Dupont", [], { intention: "demande_sans_detail" }))).toEqual(["prescrire Amlor", "prescrire Tahor"]);
    expect(jouer("Amlor efficace chez M. Dupont", [], { intention: "hors_sujet" }).vide).toBe(true);
    expect(jouer("Ne pas donner de Tahor", [], { intention: "hors_sujet" }).vide).toBe(true);
  });
  test("demande polie ≠ demande d'avis", () => {
    expect(prefiltrer("Pourriez-vous ajouter Amlor 5mg le soir à M. Dupont ?")).toBeNull();
    expect(prefiltrer("Peut-on ajouter Amlor 5mg le soir à M. Dupont ?")?.type).toBe("question");
    expect(prefiltrer("Peux-tu me dire la dose d'Amlor ?")?.type).toBe("question");
  });
});

describe("réponses aux questions sans modèle", () => {
  test("« 3 fois par jour » puis la durée", () => {
    const etat = nouvelEtat("Amlor 5mg pour M. Dupont", { intention: "ordres", patient: "M. Dupont", chambre: "", ordres: [{ type: "prescrire", medicament: "Amlor", dose: "5mg" }] });
    const suite = appliquerReponseSimple(etat, analyser(etat).questions[0], "le soir");
    const r = analyser(suite);
    expect(r.ordres[0].valeurs.frequence.libelle).toBe("le soir");
    expect(r.questions.map((q) => q.champs)).toEqual([["duree"]]);
  });
});

describe("sécurité", () => {
  const rx = (med, reste = {}) => ({ type: "prescrire", medicament: med, dose: "100mg", frequence: "matin et soir", duree: "3 jours", ...reste });
  test("grossesse : AINS bloqué chez Mme Morin, pas chez Mme Nguyen", () => {
    const phrase = (nom) => `Profenid 100mg IV matin et soir 3 jours pour ${nom}`;
    expect(critiques(jouer(phrase("Mme Morin"), [rx("Profenid", { voie: "IV" })], { patient: "Mme Morin" }))).toEqual(["GROSSESSE-0"]);
    expect(critiques(jouer(phrase("Mme Nguyen"), [rx("Profenid", { voie: "IV" })], { patient: "Mme Nguyen" }))).toEqual([]);
  });

  const cumul = (actif, phrase = "Perfalgan 1g IV toutes les 8h 2 jours pour M. Dupont", ordres = []) => critiques(jouer(phrase,
    [...ordres, rx("Perfalgan", { dose: "1g", voie: "IV", frequence: "toutes les 8h", duree: "2 jours" })],
    { patient: "M. Dupont", actifs: [{ patient_id: 1, action: "prescrire", drug_name_free: "Doliprane (Paracétamol)", dosage: "1 g", frequency: "3 fois par jour", ...actif }] }));
  test("dose maximale : le traitement en cours s'ajoute", () => expect(cumul({})).toEqual(["DOSEMAX-paracetamol"]));
  test("… sauf s'il est annulé, terminé ou arrêté dans la même phrase", () => {
    expect(cumul({ is_cancelled: 1 })).toEqual([]);
    expect(cumul({ notes: "Paracétamol (Doliprane) 1 g per os, 3 fois par jour, pendant 5 jours.", created_at: "2026-01-01T08:00:00Z" })).toEqual([]);
    expect(cumul({}, "Arrêter Doliprane, Perfalgan 1g IV toutes les 8h 2 jours pour M. Dupont", [{ type: "arreter", medicament: "Doliprane" }])).toEqual([]);
  });

  test("nom et chambre contradictoires : on demande", () => {
    const r = jouer("M. Hakimi chambre 501, arrêter Tahor", [{ type: "arreter", medicament: "Tahor" }], { patient: "M. Hakimi", chambre: "501" });
    expect(r.patient.statut).toBe("ambigu");
    expect(r.questions[0].options).toEqual(["Youssef Hakimi", "Claire Morin"]);
  });
});

describe("Doctor AI", () => {
  const aujourdhui = new Date("2026-03-05T09:00:00Z");
  const { texte, sources } = construireDossier({ niveau: 4, question: "Peut-on donner de l'Advil à Mme Morin ?", aujourdhui });
  const ok = (reponse) => verifierReponse(reponse, sources, { aujourdhui }).ok;

  test("le contrôle du médicament est fait par le code et citable", () => {
    expect(sources["CTL-1"].texte).toMatch(/Contre-indication : Grossesse en cours \(32 SA\)/);
    expect(ok("Non, contre-indiqué à 32 SA [CTL-1].")).toBe(true);
    expect(construireDossier({ niveau: 1, question: "Peut-on donner de l'Advil à Mme Morin ?" }).sources["CTL-1"]).toBeUndefined();
  });
  test("une allergie attribuée au mauvais patient est signalée", () => {
    expect(ok("Claire Morin présente une allergie aux AINS [P4].")).toBe(false);
    expect(ok("Martine Lefevre est allergique à l'iode [P2].")).toBe(false);
  });
  test("une allergie réelle, une absence ou une généralité ne le sont pas", () => {
    for (const r of ["Youssef Hakimi présente une allergie connue aux AINS [P3].", "Martine Lefevre est allergique à la pénicilline [P2].",
      "Allergies de Claire Morin : aucune connue [P4].", "Claire Morin n'a pas d'allergie connue [P4]."]) expect(ok(r)).toBe(true);
  });
  test("sans droit clinique : rien au dossier, et une invention est remplacée", () => {
    const d = construireDossier({ niveau: 1, aujourdhui });
    expect(d.texte).not.toMatch(/pénicilline|32 SA/);
    expect(protegerSansDroit("Allergies : pénicilline, iode [P2].")).toMatch(/Vos droits d'accès/);
    expect(protegerSansDroit("Martine Lefevre est en chambre 301 [P2].")).toMatch(/301/);
  });
  test("la grossesse figure sur la fiche", () => expect(texte).toContain("Grossesse en cours : 32 SA"));
});
