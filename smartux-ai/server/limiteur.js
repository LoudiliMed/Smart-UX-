// ─────────────────────────────────────────────────────────────────────────────
//  Limite des essais de connexion : après N échecs, attente obligatoire
//  Compteurs en mémoire (un seul serveur) ; une connexion réussie remet à zéro.
// ─────────────────────────────────────────────────────────────────────────────

function creerLimiteur({ essais = 5, fenetreMs = 15 * 60_000 } = {}) {
  const echecs = new Map();   // clé → { nombre, fin }

  const courant = (cle) => {
    const e = echecs.get(cle);
    if (e && e.fin <= Date.now()) { echecs.delete(cle); return null; }
    return e ?? null;
  };

  return {
    /** Secondes d'attente restantes, 0 si l'essai est permis. */
    attente(cle) {
      const e = courant(cle);
      return e && e.nombre >= essais ? Math.ceil((e.fin - Date.now()) / 1000) : 0;
    },
    echec(cle) {
      if (echecs.size > 10_000) for (const k of echecs.keys()) courant(k);   // ménage des entrées périmées
      const e = courant(cle) ?? { nombre: 0, fin: Date.now() + fenetreMs };
      e.nombre += 1;
      echecs.set(cle, e);
    },
    succes(cle) { echecs.delete(cle); },
  };
}

module.exports = { creerLimiteur };
