// ─────────────────────────────────────────────────────────────────────────────
//  NLP v2 — référentiel national des médicaments (BDPM, données ouvertes)
//
//  Complète le livret thérapeutique de l'établissement avec la Base de données
//  publique des médicaments (ANSM / ministère de la Santé, Licence Ouverte) :
//    • dosages commercialisés réels → contrôle « ce dosage existe-t-il ? »
//      et propositions de dosages (liste officielle, donc exhaustive)
//    • reconnaissance des spécialités hors livret
//  Le serveur charge le fichier au démarrage (chargerBdpm). Sans lui, tout
//  fonctionne avec le seul livret. La BDPM ne contient pas les posologies.
// ─────────────────────────────────────────────────────────────────────────────

import { norm, levenshtein } from "./texte.js";

let BDPM = null;

// Voies de la BDPM → voies utilisées dans SILLAGE (« sous-cutanée » avant « cutanée »)
const VOIES = [
  ["Per os", /^(orale|sublinguale|buccale|buccogingivale)/], ["IV", /intraveineuse/],
  ["SC", /sous-cutanee/], ["IM", /intramusculaire/], ["Inhalé", /inhal/],
  ["Rectal", /rectale/], ["Topique", /(cutanee|topique|locale|transdermique)/],
];
const voieSillage = (v) => VOIES.find(([, re]) => re.test(norm(v)))?.[0] ?? null;

const FORMES_ORALES_SECHES = /^(comprime|gelule|capsule|sachet|poudre|granule|lyophilisat)/;
const SELS = /\s+(anhydre|monohydrate|dihydrate|trihydrate|sesquihydrate|hemihydrate)e?s?$/;
const majuscule = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** Substance principale : la première qui porte un dosage (fraction thérapeutique déjà privilégiée). */
const principale = (s) => s.substances.find((x) => x.dosage) || s.substances[0] || null;

export function chargerBdpm(donnees) {
  if (!donnees) { BDPM = null; return; }
  const liste = donnees.specialites.map((s) => ({
    ...s,
    cleMarque: norm(s.marque),
    voiesSillage: [...new Set(s.voies.map(voieSillage).filter(Boolean))],
    cleDci: norm(principale(s)?.dci || "").replace(SELS, ""),
  }));
  const parMarque = new Map();
  for (const s of liste) parMarque.set(s.cleMarque, [...(parMarque.get(s.cleMarque) || []), s]);
  BDPM = { liste, parMarque, meta: { source: donnees.source, licence: donnees.licence, fichiers_du: donnees.fichiers_du } };
}

export const infosBdpm = () => (BDPM ? { ...BDPM.meta, specialites: BDPM.liste.length } : null);

const voiesMed = (med) => med.route.split("/").map((v) => v.trim());

/** Spécialités BDPM correspondant à un médicament du livret : par marque, sinon par DCI. */
function specialitesDe(med) {
  const marque = norm(med.brand);
  let specs = BDPM.parMarque.get(marque) || BDPM.parMarque.get(marque.split(" ")[0]) || [];
  if (!specs.length && med.inn) {
    const dci = norm(med.inn.split("/")[0]);
    if (dci.length >= 4) specs = BDPM.liste.filter((s) => s.cleDci && (s.cleDci === dci || s.cleDci.startsWith(`${dci} `)));
  }
  return specs;
}

const libelleDosage = ({ valeur, unite }) =>
  unite === "mg" && valeur >= 1000 && valeur % 1000 === 0
    ? `${valeur / 1000} g`
    : `${String(valeur).replace(".", ",")} ${unite}`;

/**
 * Dosages commercialisés pour ce médicament et cette voie, triés.
 * @returns {Array<{valeur, unite, mg, libelle}>} — vide si la BDPM n'est pas chargée
 */
export function dosagesDisponibles(med, voie = null) {
  if (!BDPM || !med) return [];
  const voies = voie ? [voie] : voiesMed(med);
  const vus = new Map();
  for (const s of specialitesDe(med)) {
    if (!s.dosage_nomme || !s.voiesSillage.some((v) => voies.includes(v))) continue;
    const d = s.dosage_nomme;
    vus.set(`${d.valeur}|${d.unite}`, { ...d, libelle: libelleDosage(d) });
  }
  return [...vus.values()].sort((a, b) => (a.mg ?? a.valeur) - (b.mg ?? b.valeur));
}

/**
 * La dose prescrite est-elle obtenable avec un dosage existant
 * (½, 1, 1½, 2, 3 ou 4 unités) ? Sans dosage comparable, on ne conclut pas.
 */
export function dosageRealisable(dose, dispo) {
  const comparables = dispo.filter((d) => (d.mg != null && dose.mg != null) || d.unite === dose.unite);
  if (!comparables.length) return true;
  return comparables.some((d) => {
    const r = d.mg != null && dose.mg != null ? dose.mg / d.mg : dose.valeur / d.valeur;
    return [0.5, 1, 1.5, 2, 3, 4].some((k) => Math.abs(r - k) < 1e-6);
  });
}

/**
 * Spécialité hors livret : « Spasfon » → fiche construite depuis la BDPM, au même
 * format que le livret (brand, inn, form, route, dosage), marquée horsLivret.
 */
export function rechercherSpecialite(mention, voie = null) {
  if (!BDPM) return null;
  const q = norm(mention);
  if (q.length < 4) return null;
  let specs = BDPM.parMarque.get(q) || BDPM.liste.filter((s) => s.cleMarque.startsWith(`${q} `));
  if (!specs.length && q.length >= 5) specs = BDPM.liste.filter((s) => s.cleDci === q);
  if (!specs.length && q.length >= 7) {
    specs = BDPM.liste.filter((s) => levenshtein(q, s.cleMarque.split(" ")[0]) <= 1);
  }
  if (voie) {
    const compatibles = specs.filter((s) => s.voiesSillage.includes(voie));
    if (compatibles.length) specs = compatibles;
  }
  if (!specs.length) return null;

  // Fiche de référence : agréée aux collectivités, forme orale sèche d'abord
  const ref = [...specs].sort((a, b) =>
    (b.collectivites - a.collectivites) ||
    (FORMES_ORALES_SECHES.test(norm(b.forme)) - FORMES_ORALES_SECHES.test(norm(a.forme))))[0];
  const p = principale(ref);
  const marque = ref.marque.split(" ").map((m) => majuscule(m.toLowerCase())).join(" ");
  const med = {
    id: null,
    cis: ref.cis,
    brand: marque,
    inn: p ? majuscule(p.dci.toLowerCase().replace(/\s+(anhydre|(mono|di|tri|sesqui|hémi)hydrat[ée]e?s?)$/, "")) : marque,
    form: majuscule(ref.forme),
    route: [...new Set(specs.flatMap((s) => s.voiesSillage))].join("/") || "Per os",
    category: "",
    horsLivret: true,
  };
  med.dosage = dosagesDisponibles(med).map((d) => d.libelle).join(" / ");
  return med;
}
