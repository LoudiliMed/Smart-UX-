// ─────────────────────────────────────────────────────────────────────────────
//  DRUG INTERACTION ENGINE  (Pôle IA — détection locale déterministe)
//
//  Layer 1 of the alert system: a curated knowledge base of well-established
//  drug-drug interactions, checked synchronously (0 ms, no API call).
//  Layer 2 (analyse IA du dossier, /api/nlp/v2/analyse-ia) covers subtler, context-dependent
//  cases — this module guarantees the dangerous classics are NEVER missed.
//
//  All exports are pure functions — no React, no side effects.
// ─────────────────────────────────────────────────────────────────────────────

import { DB_MEDICAMENTS } from "../database.js";

// ─────────────────────────────────────────────────────────────────────────────
//  Pharmacological groups — derived from the `category` field of DB_MEDICAMENTS
// ─────────────────────────────────────────────────────────────────────────────
const GROUP_MATCHERS = {
  AINS:            c => c.startsWith("AINS"),
  AVK:             c => c.includes("AVK"),
  AOD:             c => c.includes("AOD"),
  HEPARINE:        c => c.startsWith("Héparinothérapie"),
  ANTIAGREGANT:    c => c.includes("Antiagrégant"),
  IEC:             c => c.startsWith("IEC"),
  DIURETIQUE:      c => c === "Diurétique",
  BETABLOQUANT:    c => c === "Bêtabloquant",
  CORTICOIDE:      c => c === "Corticostéroïde",
  OPIOIDE:         c => c.startsWith("Opioïde"),
  BENZODIAZEPINE:  (c, inn) => inn === "clonazépam",
  MACROLIDE:       c => c.includes("Macrolide"),
  FLUOROQUINOLONE: c => c.includes("Fluoroquinolone"),
  IMIDAZOLE:       c => c.includes("Imidazolé"),
  STATINE:         c => c.includes("Statine"),
  INSULINE:        c => c.startsWith("Insuline"),
  ANTIEPILEPTIQUE: c => c === "Antiépileptique",
  TRAMADOL:        (c, inn) => inn === "tramadol",
};

/** Returns the list of group keys a drug belongs to. */
export function groupsOf(med) {
  const inn = (med.inn || "").toLowerCase();
  return Object.entries(GROUP_MATCHERS)
    .filter(([, match]) => match(med.category || "", inn))
    .map(([key]) => key);
}

// ─────────────────────────────────────────────────────────────────────────────
//  INTERACTION RULES — well-established pharmacology (source : ANSM / Vidal,
//  thésaurus des interactions médicamenteuses)
//  Each rule: unordered pair of groups + severity + mechanism + recommendation.
// ─────────────────────────────────────────────────────────────────────────────
const RULES = [
  // ── Hémorragies — anticoagulants et antiagrégants ──────────────────────────
  { pair: ["AVK", "AINS"],            severity: "CRITIQUE",
    mecanisme: "majoration majeure du risque hémorragique (déplacement de la liaison protéique des AVK + agression de la muqueuse gastrique)",
    reco: "association contre-indiquée — préférer le paracétamol" },
  { pair: ["AOD", "AINS"],            severity: "CRITIQUE",
    mecanisme: "majoration du risque hémorragique sous anticoagulant oral direct",
    reco: "association déconseillée — préférer le paracétamol" },
  { pair: ["AVK", "AOD"],             severity: "CRITIQUE",
    mecanisme: "double anticoagulation — risque hémorragique majeur",
    reco: "ne jamais associer deux anticoagulants oraux" },
  { pair: ["AOD", "AOD"],             severity: "CRITIQUE",
    mecanisme: "double anticoagulation orale directe — risque hémorragique majeur",
    reco: "ne jamais associer deux anticoagulants oraux" },
  { pair: ["AVK", "HEPARINE"],        severity: "CRITIQUE",
    mecanisme: "double anticoagulation (acceptable uniquement en relais encadré avec surveillance INR)",
    reco: "vérifier qu'il s'agit bien d'un relais programmé" },
  { pair: ["AOD", "HEPARINE"],        severity: "CRITIQUE",
    mecanisme: "double anticoagulation — risque hémorragique majeur",
    reco: "interrompre l'un des deux traitements" },
  { pair: ["AVK", "ANTIAGREGANT"],    severity: "CRITIQUE",
    mecanisme: "cumul anticoagulant + antiagrégant — risque hémorragique digestif et intracrânien",
    reco: "association à réserver aux indications validées (avis cardio)" },
  { pair: ["AOD", "ANTIAGREGANT"],    severity: "MODERE",
    mecanisme: "majoration du risque hémorragique",
    reco: "surveillance clinique rapprochée, protection gastrique à discuter" },
  { pair: ["HEPARINE", "AINS"],       severity: "MODERE",
    mecanisme: "majoration du risque hémorragique sous héparine",
    reco: "préférer le paracétamol" },
  { pair: ["ANTIAGREGANT", "AINS"],   severity: "MODERE",
    mecanisme: "risque hémorragique digestif (double agression muqueuse)",
    reco: "ajouter un IPP si l'association est indispensable" },
  { pair: ["ANTIAGREGANT", "ANTIAGREGANT"], severity: "MODERE",
    mecanisme: "bithérapie antiagrégante — risque hémorragique accru",
    reco: "vérifier l'indication (post-stent < 12 mois en général)" },

  // ── Potentialisation des AVK par antibiotiques ─────────────────────────────
  { pair: ["AVK", "IMIDAZOLE"],       severity: "CRITIQUE",
    mecanisme: "le métronidazole inhibe le métabolisme de la warfarine — élévation brutale de l'INR",
    reco: "association déconseillée — sinon contrôle INR à 48h" },
  { pair: ["AVK", "MACROLIDE"],       severity: "MODERE",
    mecanisme: "potentialisation de l'effet anticoagulant (inhibition CYP3A4)",
    reco: "contrôle INR rapproché" },
  { pair: ["AVK", "FLUOROQUINOLONE"], severity: "MODERE",
    mecanisme: "potentialisation de l'effet anticoagulant",
    reco: "contrôle INR à 48-72h" },

  // ── Rein — le « triple whammy » ────────────────────────────────────────────
  { pair: ["IEC", "AINS"],            severity: "MODERE",
    mecanisme: "risque d'insuffisance rénale aiguë (vasoconstriction de l'artériole afférente)",
    reco: "surveiller la créatinine — risque majeur si diurétique associé (triple whammy)" },
  { pair: ["DIURETIQUE", "AINS"],     severity: "MODERE",
    mecanisme: "néphrotoxicité et réduction de l'efficacité diurétique",
    reco: "surveiller fonction rénale et kaliémie" },

  // ── Dépression respiratoire ────────────────────────────────────────────────
  { pair: ["OPIOIDE", "BENZODIAZEPINE"], severity: "CRITIQUE",
    mecanisme: "dépression respiratoire cumulée — association à haut risque (boîte noire FDA)",
    reco: "éviter l'association ou réduire les doses avec surveillance SpO2" },
  { pair: ["OPIOIDE", "OPIOIDE"],     severity: "MODERE",
    mecanisme: "cumul d'opioïdes — risque de dépression respiratoire et surdosage",
    reco: "vérifier l'équianalgésie, ne pas cumuler hors rotation programmée" },

  // ── Divers bien documentés ─────────────────────────────────────────────────
  { pair: ["STATINE", "MACROLIDE"],   severity: "MODERE",
    mecanisme: "risque de rhabdomyolyse (inhibition CYP3A4 → accumulation de la statine)",
    reco: "suspendre la statine pendant l'antibiothérapie" },
  { pair: ["FLUOROQUINOLONE", "CORTICOIDE"], severity: "MODERE",
    mecanisme: "risque accru de tendinopathie et rupture tendineuse",
    reco: "informer le patient, éviter l'effort physique intense" },
  { pair: ["CORTICOIDE", "AINS"],     severity: "MODERE",
    mecanisme: "risque ulcérogène digestif cumulé",
    reco: "ajouter un IPP si l'association est nécessaire" },
  { pair: ["INSULINE", "BETABLOQUANT"], severity: "FAIBLE",
    mecanisme: "les bêtabloquants masquent les signes adrénergiques d'hypoglycémie (tachycardie, tremblements)",
    reco: "renforcer l'autosurveillance glycémique" },
  { pair: ["TRAMADOL", "ANTIEPILEPTIQUE"], severity: "FAIBLE",
    mecanisme: "le tramadol abaisse le seuil épileptogène",
    reco: "préférer un autre palier antalgique chez l'épileptique" },
];

// ─────────────────────────────────────────────────────────────────────────────
//  Drug resolution — fuzzy matching on the livret
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Resolves a free-text drug name to a DB_MEDICAMENTS record.
 * @param {string} name - e.g. "doliprane", "Xarelto 20mg", "ibuprofène"
 * @returns {object|null}
 */
export function resolveDrug(name) {
  const q = (name || "").toLowerCase().trim();
  if (!q) return null;
  return DB_MEDICAMENTS.find(m =>
    m.brand.toLowerCase().includes(q) ||
    m.inn.toLowerCase().includes(q)   ||
    q.includes(m.brand.toLowerCase()) ||
    q.includes(m.inn.toLowerCase())
  ) || null;
}

// ─────────────────────────────────────────────────────────────────────────────
//  Main check — draft drug vs. the patient's active prescriptions
// ─────────────────────────────────────────────────────────────────────────────

const SEVERITY_ORDER = { CRITIQUE: 0, MODERE: 1, FAIBLE: 2 };

/**
 * Checks a draft prescription against the patient's active treatments.
 * Synchronous, deterministic, instant — no API call.
 *
 * @param {string} draftDrugName - Drug name from the NLP draft
 * @param {Array}  prescriptions - Patient's active prescriptions
 * @returns {Array<{id, severity, message, source}>} sorted CRITIQUE first
 */
export function checkLocalInteractions(draftDrugName, prescriptions = []) {
  const draft = resolveDrug(draftDrugName);
  if (!draft) return [];

  const draftGroups = groupsOf(draft);
  const alerts      = [];
  const seen        = new Set();   // dedupe identical rule+drug pairs

  const active = prescriptions.filter(rx => !rx.is_cancelled);

  for (const rx of active) {
    const other = resolveDrug(rx.drug_name_free) ||
                  DB_MEDICAMENTS.find(m => m.id === rx.medicament_id);
    if (!other || other.id === draft.id && other.inn === draft.inn) {
      // same exact record — handled by duplicate check below
    }
    if (!other) continue;

    // ── Duplicate molecule (e.g. Doliprane + Perfalgan = 2× paracétamol) ────
    if (other.inn.toLowerCase() === draft.inn.toLowerCase()) {
      const key = `DUP-${draft.inn}`;
      if (!seen.has(key)) {
        seen.add(key);
        alerts.push({
          id:       key,
          severity: "MODERE",
          message:  other.id === draft.id
            ? `${draft.brand} est déjà prescrit à ce patient (traitement en cours) : vérifier qu'il ne s'agit pas d'un doublon.`
            : `Doublon de principe actif : ${draft.brand} et ${other.brand} contiennent la même molécule (${draft.inn.toLowerCase()}). Risque de surdosage cumulé — vérifier la dose totale journalière.`,
          source:   "local",
        });
      }
      continue;
    }

    // ── Rule table lookup ───────────────────────────────────────────────────
    const otherGroups = groupsOf(other);
    for (const rule of RULES) {
      const [a, b] = rule.pair;
      const match =
        a === b
          ? draftGroups.includes(a) && otherGroups.includes(a)
          : (draftGroups.includes(a) && otherGroups.includes(b)) ||
            (draftGroups.includes(b) && otherGroups.includes(a));
      if (!match) continue;

      const key = `${rule.pair.join("+")}-${[draft.id, other.id].sort().join("-")}`;
      if (seen.has(key)) continue;
      seen.add(key);

      alerts.push({
        id:       key,
        severity: rule.severity,
        message:  `${draft.brand} (${draft.inn}) + ${other.brand} (${other.inn}) : ${rule.mecanisme}. Recommandation : ${rule.reco}.`,
        source:   "local",
      });
    }
  }

  return alerts.sort((x, y) => SEVERITY_ORDER[x.severity] - SEVERITY_ORDER[y.severity]);
}

/** True if at least one CRITIQUE interaction exists for this draft. */
export function hasCriticalInteraction(draftDrugName, prescriptions = []) {
  return checkLocalInteractions(draftDrugName, prescriptions)
    .some(a => a.severity === "CRITIQUE");
}
