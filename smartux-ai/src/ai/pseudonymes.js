// ─────────────────────────────────────────────────────────────────────────────
//  Pseudonymes des patients — pour un modèle hébergé hors de l'établissement
//
//  Le dossier envoyé à Groq dit « Patient H-1 ». La question du soignant doit
//  donc dire la même chose, sinon le modèle ne retrouve personne et le nom
//  sort de l'établissement.
//    • pseudonymiser() : « la tension de M. Dupont » → « la tension de Patient H-1 »
//    • restituer()     : « Patient H-1 : 130/78 »   → « Jean Dupont : 130/78 »
//  L'aller-retour se fait sur le serveur : le navigateur ne voit que les noms.
// ─────────────────────────────────────────────────────────────────────────────

import { DB_PATIENTS } from "../database.js";
import { norm, levenshtein } from "../nlp/texte.js";

const MOT = /\p{L}[\p{L}'’-]*/gu;
const CIVILITES = new Set(["m", "mr", "mme", "mlle", "monsieur", "madame", "mademoiselle", "patient", "patiente"]);
const TITRES_SOIGNANTS = new Set(["dr", "pr", "docteur", "professeur", "ide", "as"]);

const majuscule = (mot) => /^\p{Lu}/u.test(mot);
const prenomsDe = (p) => norm(p.first_name).split(" ");

/** Patients dont le nom de famille correspond au mot (une faute tolérée si le mot a une majuscule). */
function parNom(mot) {
  const m = norm(mot);
  const exacts = DB_PATIENTS.filter((p) => norm(p.last_name) === m);
  if (exacts.length || !majuscule(mot) || m.length < 5) return exacts;
  return DB_PATIENTS.filter((p) => levenshtein(m, norm(p.last_name)) <= 1);
}

/** Remplace noms, prénoms et IPP des patients par leur pseudonyme H-{id}. */
export function pseudonymiser(texte) {
  let t = String(texte ?? "");
  for (const p of DB_PATIENTS) t = t.replace(new RegExp(`\\b${p.ipp}\\b`, "gi"), `Patient H-${p.patient_id}`);

  const mots = [...t.matchAll(MOT)].map((m) => ({ texte: m[0], debut: m.index, fin: m.index + m[0].length }));
  // Deux mots voisins ne sont séparés que par des espaces, ou le point de « M. »
  const voisins = (a, b) => a && b && /^\.?\s+$/.test(t.slice(a.fin, b.debut));
  const remplacements = [];

  for (let i = 0; i < mots.length; i++) {
    let candidats = parNom(mots[i].texte);
    let debut = i, fin = i;

    if (candidats.length) {
      // Prénoms collés au nom, avant ou après : ils départagent aussi les homonymes
      const estPrenom = (mot) => candidats.some((p) => prenomsDe(p).includes(norm(mot)));
      while (voisins(mots[debut - 1], mots[debut]) && estPrenom(mots[debut - 1].texte)) debut--;
      while (voisins(mots[fin], mots[fin + 1]) && estPrenom(mots[fin + 1].texte)) fin++;
      const prenoms = mots.slice(debut, fin + 1).map((m) => norm(m.texte));
      const precis = candidats.filter((p) => prenomsDe(p).some((x) => prenoms.includes(x)));
      if (precis.length) candidats = precis;
    } else if (majuscule(mots[i].texte)) {
      // Prénom seul (« Martine ») : seulement s'il n'introduit pas un autre nom propre
      const suite = mots[i + 1];
      candidats = DB_PATIENTS.filter((p) => norm(p.first_name) === norm(mots[i].texte));
      if (voisins(mots[i], suite) && majuscule(suite.texte) && !parNom(suite.texte).length) candidats = [];
      if (voisins(mots[i], suite) && parNom(suite.texte).length) continue;   // traité avec le nom
    }
    if (!candidats.length) continue;

    const avant = mots[debut - 1];
    if (voisins(avant, mots[debut])) {
      if (TITRES_SOIGNANTS.has(norm(avant.texte))) continue;                 // « Dr Dupont » n'est pas un patient
      if (CIVILITES.has(norm(avant.texte))) debut--;
    }
    remplacements.push({
      debut: mots[debut].debut, fin: mots[fin].fin,
      par: `Patient ${candidats.map((p) => `H-${p.patient_id}`).join(" ou ")}`,
    });
    i = fin;
  }

  for (const r of remplacements.reverse()) t = t.slice(0, r.debut) + r.par + t.slice(r.fin);
  return t;
}

const nomComplet = (id) => {
  const p = DB_PATIENTS.find((x) => String(x.patient_id) === String(id));
  return p ? `${p.first_name} ${p.last_name}` : null;
};

/** Remet les noms à la place des pseudonymes, pour l'affichage au soignant. */
export function restituer(texte) {
  return String(texte ?? "")
    .replace(/(\b(?:le|la|du|au|une?|cette?)\s+patiente?\s+)H-(\d+)\b/gi, (tout, debut, id) => (nomComplet(id) ? debut + nomComplet(id) : tout))
    .replace(/\bPatiente?\s+H-(\d+)\b/gi, (tout, id) => nomComplet(id) ?? tout)
    .replace(/\bH-(\d+)\b/g, (tout, id) => nomComplet(id) ?? tout);
}
