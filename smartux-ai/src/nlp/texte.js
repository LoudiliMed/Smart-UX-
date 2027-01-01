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

/** Distance d'édition ; deux lettres voisines inversées (« lovenxo ») comptent pour une faute. */
export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let avant = null, prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], avant[j - 2] + 1);
    }
    avant = prev;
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

// ── Nombres ──────────────────────────────────────────────────────────────────

const UNITES_FR = {
  zero: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10,
  onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16,
};
const DIZAINES_FR = { vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60 };
const estNombre = (m) => m in UNITES_FR || m in DIZAINES_FR || /^(cents?|mille)$/.test(m ?? "");

/** Lit un entier en lettres à partir du mot i : « soixante quinze » → { valeur: 75, fin: i + 2 }. */
function lireEntier(mots, i) {
  let total = 0, cur = 0, dernier = null, k = i;
  for (; k < mots.length; k++) {
    let m = mots[k];
    // « vingt et un », « soixante et onze » : « et » ne relie que ces nombres-là
    if (m === "et" && dernier in DIZAINES_FR && /^(un|une|onze)$/.test(mots[k + 1] ?? "")) m = mots[++k];
    if (!estNombre(m)) break;
    if (m === "mille") { total += (cur || 1) * 1000; cur = 0; }
    else if (/^cents?$/.test(m)) {
      if (cur > 9) break;
      cur = (cur || 1) * 100;
    } else if (/^vingts?$/.test(m) && dernier === "quatre" && cur % 100 === 4) cur += 76;
    else if (m in DIZAINES_FR) {
      if (cur % 100) break;
      cur += DIZAINES_FR[m];
    } else {
      const v = UNITES_FR[m], r = cur % 100;
      const suite = r === 0 || (r >= 20 && r % 10 === 0 && (v < 10 || r === 60 || r === 80)) ||
        (dernier === "dix" && v >= 7 && v <= 9);
      if (dernier !== null && (!suite || v === 0)) break;
      cur += v;
    }
    dernier = m;
  }
  return { valeur: total + cur, fin: k };
}

const MILLIERS = /(?<![\d.,/])(?<!\b(?:chambre|ch\.?|lit|la) )(\d{1,3})((?:[ \u00a0\u202f]\d{3})+)(?!\d)/gi;

/**
 * Texte normalisé où tous les nombres sont en chiffres : « 1 000 mg » → « 1000 mg »,
 * « soixante-quinze » → « 75 », « deux virgule cinq » → « 2.5 », « 1 g et demi » → « 1.5 g ».
 * Toute lecture de dose, de fréquence ou de durée passe par ici.
 */
export function enChiffres(brut) {
  const s = norm(String(brut ?? "").replace(MILLIERS, (_, a, b) => a + b.replace(/\D/g, "")))
    .replace(/(\d),(?=\d)/g, "$1.");
  const mots = s.replace(/([a-z])-(?=[a-z])/g, "$1 ").split(" ");
  const sortie = [];
  for (let i = 0; i < mots.length;) {
    const [, coeur, reste] = /^([a-z]+)([.,]*)$/.exec(mots[i]) || [];
    if (!coeur || !estNombre(coeur)) { sortie.push(mots[i++]); continue; }
    // Une ponctuation collée au dernier mot (« quinze, ») termine le nombre
    const nus = mots.map((m, k) => (k >= i ? m.replace(/[.,]+$/, "") : m));
    const arret = mots.findIndex((m, k) => k >= i && /[.,]$/.test(m));
    const { valeur, fin } = lireEntier(arret < 0 ? nus : nus.slice(0, arret + 1), i);
    let texte = String(valeur), j = fin;
    if (mots[j] === "virgule" && estNombre(mots[j + 1])) {
      let decimales = "";
      j++;
      while (mots[j] === "zero") { decimales += "0"; j++; }
      if (estNombre(mots[j])) { const d = lireEntier(mots, j); decimales += d.valeur; j = d.fin; }
      texte += `.${decimales}`;
    }
    sortie.push(texte + (arret >= 0 && j === arret + 1 ? reste || mots[arret].match(/[.,]+$/)[0] : ""));
    i = Math.max(j, i + 1);
  }
  const plus = (n) => String(parseFloat(n) + 0.5);
  return sortie.join(" ")
    .replace(/\b(\d+) mille\b/g, (_, n) => String(n * 1000))
    .replace(/\b(?:1 )?(huit|diz|quinz|vingt|trent)aine(?= (?:de |d )?jours?\b)(?: de| d)?/g,
      (_, m) => ({ huit: "8", diz: "10", quinz: "15", vingt: "20", trent: "30" })[m])
    .replace(/\b(?:1 )?quinzaine\b/g, "15 jours")
    .replace(/\b(\d+(?:\.\d+)?)( ?[a-zµ]+)? et demie?\b/g, (_, n, u) => plus(n) + (u || ""))
    .replace(/\b(\d+) 1\/2\b/g, (_, n) => plus(n))
    .replace(/\b(?:1 )?demie?\b|(?<![\d/])1\/2(?![\d/])/g, "0.5");
}

const nombresDe = (s) => (s.match(/\d+(?:\.\d+)?/g) || []).join("|");
const echapper = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** Un extrait chiffré doit retrouver SON nombre : « 5 mg » n'est pas dans « 2,5 mg » ni dans « 15 mg ». */
function contientExtraitChiffre(p, e) {
  const avant = /^\d/.test(e) ? "(?<![\\d]|\\d\\.)" : "(?<![a-z])";
  const apres = /\d$/.test(e) ? "(?!\\d|\\.\\d)" : "(?![a-z]|\\/kg)";
  return new RegExp(avant + echapper(e) + apres).test(p);
}

/**
 * Cherche `extrait` dans `phrase`.
 * - exact  : l'extrait normalisé figure tel quel dans la phrase normalisée ;
 * - approx : une fenêtre de mots de la phrase lui ressemble à ≥ 80 %
 *            (le modèle a corrigé une faute : « dolipran » → « Doliprane »),
 *            à condition que les nombres soient les mêmes ;
 * - null   : introuvable → l'extrait est inventé et doit être rejeté.
 */
export function trouverExtrait(extrait, phrase) {
  const e = norm(extrait);
  if (!e) return null;
  const ec = enChiffres(extrait), pc = enChiffres(phrase);
  if (/\d/.test(ec) ? contientExtraitChiffre(pc, ec) : norm(phrase).includes(e)) {
    return { mode: "exact", score: 1, texte: e };
  }
  const mp = pc.split(" ");
  const me = ec.split(" ");
  let meilleur = null;
  for (let n = Math.max(1, me.length - 1); n <= me.length + 1; n++) {
    for (let i = 0; i + n <= mp.length; i++) {
      const fenetre = mp.slice(i, i + n).join(" ");
      if (nombresDe(fenetre) !== nombresDe(ec)) continue;
      const score = similarite(fenetre, ec);
      if (!meilleur || score > meilleur.score) meilleur = { mode: "approx", score, texte: fenetre };
    }
  }
  return meilleur && meilleur.score >= SEUIL_APPROX ? meilleur : null;
}
