// Pseudonymes envoyés au modèle distant, et typographie des réponses

import { pseudonymiser, restituer } from "../ai/pseudonymes";
import { verifierReponse, normaliserTypographie } from "../ai/verification";
import { DB_PATIENTS } from "../database";

describe("pseudonymiser", () => {
  test.each([
    ["Quelle est la tension de M. Dupont ?", "Quelle est la tension de Patient H-1 ?"],
    ["Quelle est la tension de monsieur dupont", "Quelle est la tension de Patient H-1"],
    ["Résume le dossier de Jean Dupont.", "Résume le dossier de Patient H-1."],
    ["DUPONT Jean a-t-il de la fièvre ?", "Patient H-1 a-t-il de la fièvre ?"],
    ["Dossier IPP-000002", "Dossier Patient H-2"],
    ["Et Mme Nguyen Thi Lan ?", "Et Patient H-6 ?"],
    ["Compare M. Dupont et Mme Lefèvre", "Compare Patient H-1 et Patient H-2"],
    ["Allergies de M. Dupond ?", "Allergies de Patient H-1 ?"],
  ])("%s", (saisie, attendu) => expect(pseudonymiser(saisie)).toBe(attendu));

  test("un soignant homonyme n'est pas remplacé", () => {
    expect(pseudonymiser("Que dit le Dr Dupont ?")).toBe("Que dit le Dr Dupont ?");
  });
  test("une question sans patient reste intacte", () => {
    const q = "Quels patients sont sous anticoagulant en cardiologie ?";
    expect(pseudonymiser(q)).toBe(q);
  });
  test("aucun nom de famille ne reste, pour chaque patient", () => {
    for (const p of DB_PATIENTS) {
      expect(pseudonymiser(`Que sait-on de ${p.first_name} ${p.last_name} (${p.ipp}) ?`)).not.toContain(p.last_name);
    }
  });
});

describe("restituer", () => {
  test.each([
    ["Patient H-1 : 130/78", "Jean Dupont : 130/78"],
    ["Le patient H-1 va bien", "Le patient Jean Dupont va bien"],
    ["H-2 et H-6", "Martine Lefevre et Thi Lan Nguyen"],
    ["H-99 est inconnu", "H-99 est inconnu"],
    ["[OBS-1] [PRX-H-1x]", "[OBS-1] [PRX-H-1x]"],
  ])("%s", (saisie, attendu) => expect(restituer(saisie)).toBe(attendu));
});

describe("typographie des réponses du modèle", () => {
  test("les traits d'union spéciaux deviennent des traits d'union simples", () => {
    expect(normaliserTypographie("OBS\u20113 CST\u20104")).toBe("OBS-3 CST-4");
  });
  test("une source citée avec un trait d'union spécial est reconnue", () => {
    const sources = { "OBS-3": { id: "OBS-3", libelle: "Observation", texte: "Tension 130/78 ce matin" } };
    const v = verifierReponse("La tension est de 130/78 [OBS\u20113].", sources, { aujourdhui: new Date("2026-12-27") });
    expect(v.citees).toEqual(["OBS-3"]);
    expect(v.ok).toBe(true);
  });
});
