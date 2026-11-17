// ─────────────────────────────────────────────────────────────────────────────
//  Tests — drug interaction engine (src/ai/interactions.js)
// ─────────────────────────────────────────────────────────────────────────────

import {
  resolveDrug,
  checkLocalInteractions,
  hasCriticalInteraction,
} from "../ai/interactions";

const rx = (drug) => ({ drug_name_free: drug, is_cancelled: false });

describe("resolveDrug", () => {
  it("matches by brand name, case-insensitive", () => {
    expect(resolveDrug("doliprane")?.inn).toBe("Paracétamol");
    expect(resolveDrug("XARELTO")?.inn).toBe("Rivaroxaban");
  });

  it("matches by INN", () => {
    expect(resolveDrug("ibuprofène")?.brand).toBe("Advil");
  });

  it("matches inside a longer phrase", () => {
    expect(resolveDrug("Coumadine 5mg le soir")?.inn).toBe("Warfarine");
  });

  it("returns null for unknown drugs", () => {
    expect(resolveDrug("placebozine")).toBeNull();
    expect(resolveDrug("")).toBeNull();
  });
});

describe("checkLocalInteractions — anticoagulants", () => {
  it("flags AVK + AINS as CRITIQUE", () => {
    const alerts = checkLocalInteractions("Advil", [rx("Coumadine")]);
    expect(alerts.some(a => a.severity === "CRITIQUE")).toBe(true);
    expect(alerts[0].message).toMatch(/hémorragique/i);
  });

  it("flags AOD + AINS as CRITIQUE (both directions)", () => {
    expect(hasCriticalInteraction("Xarelto", [rx("Advil")])).toBe(true);
    expect(hasCriticalInteraction("Advil", [rx("Xarelto")])).toBe(true);
  });

  it("flags double anticoagulation AVK + AOD as CRITIQUE", () => {
    expect(hasCriticalInteraction("Eliquis", [rx("Coumadine")])).toBe(true);
  });

  it("flags AVK + métronidazole as CRITIQUE", () => {
    expect(hasCriticalInteraction("Flagyl", [rx("Coumadine")])).toBe(true);
  });
});

describe("checkLocalInteractions — moderate rules", () => {
  it("flags IEC + AINS as MODERE", () => {
    const alerts = checkLocalInteractions("Profenid", [rx("Lisinopril")]);
    expect(alerts.find(a => a.severity === "MODERE")).toBeTruthy();
  });

  it("flags statine + macrolide (rhabdomyolyse)", () => {
    const alerts = checkLocalInteractions("Zithromax", [rx("Tahor")]);
    expect(alerts.some(a => a.message.includes("rhabdomyolyse"))).toBe(true);
  });

  it("flags duplicate molecule (Doliprane + Perfalgan)", () => {
    const alerts = checkLocalInteractions("Perfalgan", [rx("Doliprane")]);
    expect(alerts.some(a => a.id.startsWith("DUP-"))).toBe(true);
    expect(alerts[0].message).toMatch(/surdosage/i);
  });
});

describe("checkLocalInteractions — critical respiratory depression", () => {
  it("flags opioïde + benzodiazépine as CRITIQUE", () => {
    expect(hasCriticalInteraction("Actiskenan", [rx("Rivotril")])).toBe(true);
  });
});

describe("checkLocalInteractions — no false positives", () => {
  it("returns nothing for safe combinations", () => {
    expect(checkLocalInteractions("Doliprane", [rx("Amoxicilline")])).toEqual([]);
    expect(checkLocalInteractions("Ventoline", [rx("Mopral")])).toEqual([]);
  });

  it("ignores cancelled prescriptions", () => {
    const cancelled = { drug_name_free: "Coumadine", is_cancelled: true };
    expect(checkLocalInteractions("Advil", [cancelled])).toEqual([]);
  });

  it("returns empty for unknown draft drug", () => {
    expect(checkLocalInteractions("placebozine", [rx("Coumadine")])).toEqual([]);
  });

  it("sorts CRITIQUE before MODERE", () => {
    const alerts = checkLocalInteractions("Advil", [rx("Coumadine"), rx("Lisinopril")]);
    expect(alerts.length).toBeGreaterThanOrEqual(2);
    expect(alerts[0].severity).toBe("CRITIQUE");
  });
});
