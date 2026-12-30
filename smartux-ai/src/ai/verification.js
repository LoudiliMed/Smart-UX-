// ─────────────────────────────────────────────────────────────────────────────
//  Doctor AI — vérification de la réponse (« le LLM répond, le code vérifie »)
//
//  Pour chaque phrase de la réponse :
//    • les sources citées ([OBS-3]…) doivent exister dans le dossier envoyé ;
//    • chaque chiffre (dose, constante, date, pourcentage) doit figurer dans
//      au moins une des sources citées par la phrase (ou la fiche du patient
//      concerné) ;
//    • une phrase chiffrée sans source est signalée, sauf si elle est
//      explicitement présentée comme une connaissance générale.
//    • une allergie attribuée à un patient doit figurer sur sa fiche.
//  Ne juge pas le raisonnement : garantit la traçabilité des faits.
// ─────────────────────────────────────────────────────────────────────────────

const ID = /^(REF|P\d+|(?:OBS|CST|IMG|RX|CTL)-\d+)$/;
const ID_LIBRE = /\b(?:REF|P\d+|(?:OBS|CST|IMG|RX|CTL)-\d+)\b/g;

/**
 * Certains modèles écrivent « OBS‑12 » avec un tiret insécable et « 57,5 kg » avec
 * une espace fine : à l'œil rien ne change, mais aucun identifiant n'est reconnu.
 * On ramène ces caractères à leur forme simple avant toute vérification.
 */
export function normaliserTypographie(texte) {
  return String(texte ?? "")
    .replace(/[\u2010\u2011\u2012\u2212]/g, "-")
    .replace(/([A-Z])[\u2013\u2014](?=\d)/g, "$1-")
    .replace(/[\u00a0\u2000-\u200a\u202f\u205f]/g, " ")
    .replace(/[\u200b\u2060\ufeff]/g, "");
}

/**
 * Identifiants cités dans un texte : « [OBS-3] », « [OBS-3, CST-12] »,
 * « [OBS-3][IMG-5] », et aussi sans crochets « (CST-6, 04/03) ».
 */
export function citations(texteBrut) {
  const texte = normaliserTypographie(texteBrut);
  const ids = [];
  for (const [, contenu] of texte.matchAll(/\[([^\]]+)\]/g)) {
    for (const t of contenu.split(/[,;\s]+/)) if (ID.test(t) && !ids.includes(t)) ids.push(t);
  }
  for (const [t] of texte.replace(/\[[^\]]*\]/g, " ").matchAll(ID_LIBRE)) {
    if (!ids.includes(t)) ids.push(t);
  }
  return ids;
}

/** Un chiffre absent des sources peut être un écart ou une somme de deux chiffres de la phrase (« +6 points »). */
function estCalcule(n, nombres) {
  const v = parseFloat(n);
  const autres = nombres.map(parseFloat).filter((x) => x !== v);
  return autres.some((a, i) => autres.slice(i + 1).some((b) =>
    Math.abs(Math.abs(a - b) - v) < 1e-6 || Math.abs(a + b - v) < 1e-6));
}

const normChiffres = (s) => String(s).replace(/(\d),(\d)/g, "$1.$2");
const contientNombre = (texte, n) =>
  new RegExp(`(^|[^\\d.])${n.replace(".", "\\.")}([^\\d]|\\.(?!\\d)|$)`).test(normChiffres(texte));

const MOIS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];

/** « 4 mars 2026 » → « 04/03/2026 », pour comparer aux dates du dossier. */
function datesEnChiffres(texte) {
  return texte.replace(/\b(\d{1,2})(?:er)?\s+([a-zéèûô]+)\s+(\d{4})\b/gi, (tout, j, m, a) => {
    const i = MOIS.indexOf(m.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""));
    return i < 0 ? tout : `${j.padStart(2, "0")}/${String(i + 1).padStart(2, "0")}/${a}`;
  });
}

/** Découpe en unités vérifiables : lignes, puis phrases. */
function unites(texte) {
  return String(texte)
    .split(/\n+/)
    .flatMap((l) => l.split(/(?<=[.!?])\s+(?=[A-ZÀ-ÖØ-Þ«(-])/))
    .map((u) => u.trim())
    .filter(Boolean);
}

const DATE = /\b(\d{2})\/(\d{2})\/(\d{4})\b/g;
const JOUR_MS = 86400000;

/**
 * Durées écoulées réellement vérifiables : entre la date du jour et chaque date
 * présente dans le texte (« il y a 8 mois » pour une mesure du 04/03/2026).
 */
function dureesPossibles(texte, aujourdhui) {
  const durees = { jour: [], semaine: [], mois: [], an: [] };
  for (const [, j, m, a] of String(texte).matchAll(DATE)) {
    const jours = Math.abs(aujourdhui - new Date(`${a}-${m}-${j}T12:00:00Z`)) / JOUR_MS;
    durees.jour.push(jours);
    durees.semaine.push(jours / 7);
    durees.mois.push(jours / 30.44);
    durees.an.push(jours / 365.25);
  }
  return durees;
}

// ── Allergies ────────────────────────────────────────────────────────────────
const plat = (s) => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f*_]/g, "").replace(/[’‘]/g, "'");
/** Classe ↔ molécules de la fiche : dire « AINS » pour l'ibuprofène n'est pas une invention. */
const CLASSES = [[/\bains\b|anti-?inflammatoire/, /ibuprofene|ketoprofene|ains/], [/lactamine|penicilline/, /penicilline|amoxicilline/]];
const MOTS_ALLERGIE = /^(antibiotiques?|connue?s?|documentee?s?|croisee?s?|severe|grave|medicamenteuses?|patiente?|dossier|fiche|classe|molecule|medicaments?|famille|produits?|traitements?|substances?|prescription|reaction)$/;

/** Substances nommées juste après « allergie à … », ou élément d'une liste d'allergies. */
function substances(u, enListe) {
  const s = plat(u).replace(/\[[^\]]*\]/g, " ");
  if (enListe) return [s.replace(/^\s*[-•\d.)]+\s*/, "").match(/^[a-z-]{4,}/)?.[0]].filter(Boolean);
  return [...s.matchAll(/allergi(?:e|es|que|ques)[a-z ]{0,20}? (?:a l'|a la |aux? |a |d'|de )([a-z-]{4,})/g)]
    .map((m) => m[1]).filter((m) => !MOTS_ALLERGIE.test(m));
}

/**
 * La phrase attribue-t-elle à un patient une allergie absente de sa fiche ?
 * @param fiches  textes des fiches des patients cités par la phrase (ou, à défaut, par la réponse)
 */
function allergieInventee(u, fiches, enListe) {
  const s = plat(u);
  if (!fiches.length || (!enListe && !/allerg/.test(s))) return false;
  if (/connaissance generale|non accessible|non renseigne/.test(s)) return false;
  // « aucune allergie connue », « n'est pas allergique », « en cas d'allergie » : rien d'attribué
  if (/(?:pas d'|\b(?:aucune?|pas de|sans|non|pas|ni) )(?:[a-z]+ ){0,2}allerg|en cas d'allerg|si [a-z' ]*allerg|allerg[^.]*: ?(aucune|non|pas)\b|aucune connue/.test(s)) return false;
  const connues = plat(fiches.map((f) => /Allergies : ([^.]*)/.exec(f)?.[1] ?? "").join(" "));
  const affirme = enListe || /(presente|a|ont|souffre|est|sont|connue?s?|signalee?s?|son|sa|ses|ces) (?:[a-z']+ ){0,3}allerg|allergi(e|es|que|ques)\b.* (a|aux?|connue?s?)\b/.test(s);
  if (!affirme) return false;
  if (!connues || /aucune connue/.test(connues) && fiches.length === 1) return true;
  return substances(u, enListe).some((x) => !connues.includes(x.replace(/s$/, "")) &&
    !CLASSES.some(([dit, fiche]) => dit.test(x) && fiche.test(connues)));
}

/** Réponse à un soignant sans accès clinique : rien de clinique ne doit sortir, même inventé. */
const CLINIQUE = /allerg|diagnosti|traitement|prescri|medicament|antecedent|patholog|infarctus|\bavc\b|grossesse|enceinte|fievre|tension|operat|chirurg|\bmg\b/;
const REFUS = /non accessible|pas acces|n'autorise|ne permet|non renseign|droits|pas autorise|insuffisant/;
export const REPONSE_SANS_DROIT =
  "Vos droits d'accès se limitent à l'identité et à la localisation des patients : je ne peux pas répondre sur leur état, leurs allergies ou leurs traitements. Adressez-vous à un médecin ou à un infirmier du service.";

/** Remplace la réponse du modèle si elle avance un élément clinique sans que le soignant y ait droit. */
export function protegerSansDroit(reponse) {
  const fautive = unites(normaliserTypographie(reponse)).some((u) => CLINIQUE.test(plat(u)) && !REFUS.test(plat(u)));
  return fautive ? REPONSE_SANS_DROIT : reponse;
}

/**
 * @param {string} reponseBrute  texte produit par le modèle
 * @param {Object} sources  sources du dossier envoyé (id → {texte, patient_id})
 * @param {{aujourdhui?: Date}} options  date du jour donnée au modèle
 */
export function verifierReponse(reponseBrute, sources, { aujourdhui = new Date() } = {}) {
  const reponse = normaliserTypographie(reponseBrute);
  const resultat = { citees: [], invalides: [], unites: [] };
  const iso = aujourdhui.toISOString();
  const dateDuJour = `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

  // Sources citées n'importe où dans la réponse : une phrase de synthèse peut
  // reprendre un chiffre déjà sourcé plus haut (« 158 → 130 mmHg »).
  const citeesReponse = citations(reponse).filter((id) => sources[id]);
  // Sources citées + fiches des patients concernés (identité, chambre, âge) + repères
  // cliniques, toujours admis puisque ce ne sont pas des données patient
  const fichesReponse = [...new Set(citeesReponse.map((id) => sources[id].patient_id))]
    .filter((p) => p != null).map((p) => sources[`P${p}`]?.texte || "");
  const corpusReponse = [...citeesReponse.map((id) => sources[id].texte), ...fichesReponse, sources.REF?.texte || ""].join(" \n ");

  let listeAllergies = false;    // on est sous un titre « Allergies … : »
  let precedents = [];           // chiffres de la phrase précédente, pour « Baisse de 1,3 °C »
  for (const u of unites(reponse)) {
    const element = /^\s*(?:[-•*]|\d+[.)])\s/.test(u);
    if (!element) listeAllergies = /allerg[^.]*:\s*\**$/i.test(u) && !/aucune/i.test(u);
    const ids = citations(u);
    const valides = ids.filter((id) => sources[id]);
    for (const id of ids) {
      if (!sources[id]) { if (!resultat.invalides.includes(id)) resultat.invalides.push(id); }
      else if (!resultat.citees.includes(id)) resultat.citees.push(id);
    }

    // Chiffres de la phrase, hors identifiants de sources, numéros de liste, pseudonymes et date du jour
    let sansIds = datesEnChiffres(u).replace(/\[[^\]]*\]/g, " ").replace(ID_LIBRE, " ").replace(/\bH-\d+\b/g, " ")
      .replace(/^\s*\d+[.)]\s/, " ").split(dateDuJour).join(" ");

    // Durées écoulées depuis une date de la réponse : acceptées si elles sont exactes (±1)
    const durees = dureesPossibles(`${u}\n${corpusReponse}`, aujourdhui);
    sansIds = sansIds.replace(/(\d+(?:[.,]\d+)?)\s*(jours?|semaines?|mois|ans?)\b/g, (tout, n, unite) => {
      const cle = unite.startsWith("jour") ? "jour" : unite.startsWith("sem") ? "semaine" : unite === "mois" ? "mois" : "an";
      const v = parseFloat(n.replace(",", "."));
      return durees[cle].some((d) => Math.abs(d - v) <= 1) ? " " : tout;
    });
    const nombres = [...normChiffres(sansIds).matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]);

    const fichesCitees = [...new Set((valides.length ? valides : citeesReponse).map((id) => sources[id].patient_id))]
      .filter((p) => p != null).map((p) => sources[`P${p}`]?.texte || "");
    if (allergieInventee(u, fichesCitees, element && listeAllergies)) {
      resultat.unites.push({ texte: u, statut: "allergie_absente" });
      precedents = nombres;
      continue;
    }
    const calcule = (n) => estCalcule(n, nombres) || (n.includes(".") && estCalcule(n, [...precedents, n]));

    let statut = "neutre";
    if (/connaissance g[ée]n[ée]rale|non issue? du dossier/i.test(u)) statut = "generale";
    else if (/non renseign/i.test(u)) statut = "absent";
    else if (nombres.length && !valides.length &&
      !nombres.every((n) => contientNombre(corpusReponse, n) || calcule(n))) statut = "non_sourcee";
    else if (nombres.length) {
      // Sources de la phrase + fiches des patients concernés (chambre, âge…) + sources de la réponse
      const fiches = [...new Set([...valides, ...citeesReponse].map((id) => sources[id].patient_id))]
        .filter((p) => p != null).map((p) => sources[`P${p}`]?.texte || "");
      const corpus = [...valides.map((id) => sources[id].texte), ...fiches, corpusReponse].join(" \n ");
      const absents = nombres.filter((n) => !contientNombre(corpus, n) && !calcule(n));
      statut = absents.length ? "chiffre_non_retrouve" : "sourcee";
      if (absents.length) resultat.unites.push({ texte: u, statut, chiffres: absents });
      else resultat.unites.push({ texte: u, statut });
      precedents = nombres;
      continue;
    } else if (valides.length) statut = "sourcee";
    resultat.unites.push({ texte: u, statut });
    precedents = nombres;
  }

  resultat.problemes = resultat.unites.filter((u) => ["non_sourcee", "chiffre_non_retrouve", "allergie_absente"].includes(u.statut));
  resultat.ok = resultat.problemes.length === 0 && resultat.invalides.length === 0;
  return resultat;
}
