// ─────────────────────────────────────────────────────────────────────────────
//  NLP v2 — utilitaires de texte
//  Normalisation pour comparer sans se soucier des accents, de la casse ni de
//  la ponctuation, et recherche approximative d'un extrait dans une phrase.
//  Module pur : importable par React, Jest et Node (serveur).
// ─────────────────────────────────────────────────────────────────────────────

/** Minuscules, sans accents, ponctuation légère retirée, espaces compactés. */
export function norm(s) {
  return String(s ?? "")
    .toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[’'`]/g, " ")
    .replace(/[^a-z0-9µ.,/%+ -]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const tokens = (s) => norm(s).split(" ").filter(Boolean);

/** Distance de Levenshtein (nombre minimal d'éditions). */
export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
  }
  return prev[b.length];
}

/** Similarité entre 0 et 1. */
export function similarite(a, b) {
  const max = Math.max(a.length, b.length);
  return max === 0 ? 1 : 1 - levenshtein(a, b) / max;
}

/** Seuil au-delà duquel un extrait est considéré présent malgré une faute. */
export const SEUIL_APPROX = 0.8;

/**
 * Cherche `extrait` dans `phrase`.
 * - exact  : l'extrait normalisé figure tel quel dans la phrase normalisée ;
 * - approx : une fenêtre de mots de la phrase lui ressemble à ≥ 80 %
 *            (le modèle a corrigé une faute : « dolipran » → « Doliprane ») ;
 * - null   : introuvable → l'extrait est inventé et doit être rejeté.
 */
export function trouverExtrait(extrait, phrase) {
  const e = norm(extrait);
  if (!e) return null;
  const p = norm(phrase);
  if (` ${p} `.includes(` ${e} `) || p.includes(e)) {
    return { mode: "exact", score: 1, texte: e };
  }
  const mp = tokens(phrase);
  const me = e.split(" ");
  let meilleur = null;
  for (let n = Math.max(1, me.length - 1); n <= me.length + 1; n++) {
    for (let i = 0; i + n <= mp.length; i++) {
      const fenetre = mp.slice(i, i + n).join(" ");
      const score = similarite(fenetre, e);
      if (!meilleur || score > meilleur.score) meilleur = { mode: "approx", score, texte: fenetre };
    }
  }
  return meilleur && meilleur.score >= SEUIL_APPROX ? meilleur : null;
}

/** Nombres français courants écrits en lettres. */
export const NOMBRES_FR = {
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8,
  neuf: 9, dix: 10, onze: 11, douze: 12, quatorze: 14, quinze: 15, vingt: 20,
  trente: 30, quarante: 40, cinquante: 50, soixante: 60, demi: 0.5,
};

/** Motif d'un nombre (chiffres ou lettres) à insérer dans une regex. */
export const NB = `(\\d+(?:[.,]\\d+)?|${Object.keys(NOMBRES_FR).join("|")})`;

/** Convertit un jeton capturé par NB en nombre. */
export function versNombre(jeton) {
  if (jeton == null) return null;
  if (/^\d/.test(jeton)) return parseFloat(jeton.replace(",", "."));
  return NOMBRES_FR[jeton] ?? null;
}
