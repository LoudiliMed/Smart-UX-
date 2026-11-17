// Doctor AI v2 — dossier complet sourcé et vérification des réponses (sans LLM).

import { construireDossier } from "../ai/dossier";
import { verifierReponse, citations } from "../ai/verification";

const AUJOURDHUI = new Date("2026-11-16T10:00:00Z");
const RX = [{
  prescription_id: 101, patient_id: 1, created_at: "2026-11-16T09:00:00Z", source: "NLP v2", action: "prescrire",
  notes: "Paracétamol (Doliprane) 1 g per os, 3 fois par jour, pendant 5 jours.", is_validated: 0, is_cancelled: 0, prescripteur_id: 1,
}];

describe("dossier complet", () => {
  const medecin = construireDossier({ prescriptions: RX, niveau: 4, aujourdhui: AUJOURDHUI, focus: 1 });

  test("tous les patients, toutes les notes et constantes, avec leur source", () => {
    expect(Object.keys(medecin.sources).filter((id) => /^P\d$/.test(id))).toHaveLength(6);
    expect(Object.keys(medecin.sources).filter((id) => id.startsWith("OBS-"))).toHaveLength(12);
    expect(Object.keys(medecin.sources).filter((id) => id.startsWith("CST-"))).toHaveLength(18);
    expect(medecin.sources["RX-101"].texte).toMatch(/par Dr Sophie Martin : Paracétamol \(Doliprane\)/);
    expect(medecin.texte).toMatch(/Date du jour : 16\/11\/2026/);
    expect(medecin.texte).toMatch(/Patient ouvert à l'écran par le soignant : Jean Dupont \[P1\]/);
  });

  test("en local, les noms restent : « M. Dupont » est compréhensible", () => {
    expect(medecin.sources.P1.texte).toMatch(/^Jean Dupont, né le 14\/06\/1955/);
  });

  test("hébergement externe : identités pseudonymisées", () => {
    const { texte } = construireDossier({ niveau: 4, pseudonymiser: true, aujourdhui: AUJOURDHUI });
    expect(texte).not.toMatch(/Dupont|IPP-000001|14\/06\/1955/);
    expect(texte).toMatch(/Patient H-1, 71 ans/);
  });

  test("droits : l'agent d'accueil (niveau 1) ne reçoit aucune donnée clinique", () => {
    const accueil = construireDossier({ prescriptions: RX, niveau: 1, aujourdhui: AUJOURDHUI });
    const ids = Object.keys(accueil.sources);
    expect(ids.every((id) => /^P\d$/.test(id))).toBe(true);
    expect(accueil.texte).not.toMatch(/pénicilline|Doliprane|NIHSS|groupe sanguin/);
    expect(accueil.texte).toMatch(/identité et localisation uniquement/);
  });

  test("droits : l'aide-soignant (niveau 2) n'a pas l'imagerie", () => {
    const as = construireDossier({ niveau: 2, aujourdhui: AUJOURDHUI });
    expect(Object.keys(as.sources).some((id) => id.startsWith("IMG-"))).toBe(false);
    expect(Object.keys(as.sources).some((id) => id.startsWith("OBS-"))).toBe(true);
  });
});

describe("vérification des réponses", () => {
  const { sources } = construireDossier({ prescriptions: RX, niveau: 4, aujourdhui: AUJOURDHUI });

  test("citations dans tous les formats", () => {
    expect(citations("TA 130/78 [CST-3], note [OBS-2, OBS-1] et [IMG-1][P1]")).toEqual(["CST-3", "OBS-2", "OBS-1", "IMG-1", "P1"]);
  });

  test("réponse correcte et sourcée", () => {
    const v = verifierReponse("Le dernier poids de M. Dupont est de 79,5 kg le 04/03/2026 [CST-3]. Il est en chambre 102 [CST-3].", sources);
    expect(v.ok).toBe(true);
    expect(v.citees).toEqual(["CST-3"]);
  });

  test("chiffre absent de la source citée → signalé", () => {
    const v = verifierReponse("Le poids de M. Dupont est de 82 kg [CST-3].", sources);
    expect(v.ok).toBe(false);
    expect(v.problemes[0]).toMatchObject({ statut: "chiffre_non_retrouve", chiffres: ["82"] });
  });

  test("synthèse, écart calculé et source sans crochets acceptés", () => {
    const reponse = [
      "- TA 158/92 mmHg le 26/02/2026 [CST-1]",
      "- TA 130/78 mmHg le 04/03/2026 [CST-3]",
      "Baisse progressive de la systolique (158 → 130 mmHg), soit 28 mmHg de moins.",
      "Température 37 °C (CST-6, 04/03/2026).",
    ].join("\n");
    expect(verifierReponse(reponse, sources).ok).toBe(true);
  });

  test("ancienneté par rapport à la date du jour : acceptée si exacte, signalée sinon", () => {
    const opts = { aujourdhui: AUJOURDHUI };
    expect(verifierReponse("Dernière TA le 04/03/2026, il y a 8 mois (date du jour 16/11/2026) [CST-3].", sources, opts).ok).toBe(true);
    expect(verifierReponse("Dernière TA le 04/03/2026, il y a 3 mois [CST-3].", sources, opts).ok).toBe(false);
  });

  test("durée inventée dans une phrase sourcée → signalée", () => {
    const v = verifierReponse("NIHSS à 8, 24 h après la thrombolyse [OBS-4].", sources);
    expect(v.problemes[0]).toMatchObject({ statut: "chiffre_non_retrouve", chiffres: ["24"] });
  });

  test("source inventée → signalée", () => {
    const v = verifierReponse("Sa créatinine est normale [BIO-4] [OBS-99].", sources);
    expect(v.invalides).toEqual(["OBS-99"]);
    expect(v.ok).toBe(false);
  });

  test("chiffre sans source → signalé, sauf connaissance générale ou donnée absente", () => {
    expect(verifierReponse("Sa FEVG est à 45 %.", sources).problemes[0].statut).toBe("non_sourcee");
    expect(verifierReponse("Connaissance générale, non issue du dossier : le paracétamol se limite à 4 g par jour.", sources).ok).toBe(true);
    expect(verifierReponse("Créatininémie : non renseigné dans le dossier.", sources).ok).toBe(true);
  });
});
