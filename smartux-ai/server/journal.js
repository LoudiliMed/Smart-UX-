// ─────────────────────────────────────────────────────────────────────────────
//  Journal des accès : qui a fait quoi, sur quel patient, quand, avec quel résultat
//
//  • Une ligne par action, écrite à la fin de la réponse : un refus (403) est
//    donc journalisé comme une réussite.
//  • Aucun contenu médical ni texte saisi : le journal ne doit pas devenir une
//    seconde copie du dossier.
//  • Aucune route ne modifie ni n'efface le journal.
// ─────────────────────────────────────────────────────────────────────────────

function creerJournal(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS access_log (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      date       TEXT    NOT NULL,
      staff_id   INTEGER,
      action     TEXT    NOT NULL,
      patient_id TEXT,
      cible      TEXT,
      statut     INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_access_log_date ON access_log (date);
  `);
  const inserer = db.prepare(
    "INSERT INTO access_log (date, staff_id, action, patient_id, cible, statut) VALUES (?, ?, ?, ?, ?, ?)");

  /**
   * Middleware : journalise l'action quand la réponse est terminée ou coupée.
   * Une route peut préciser req.journal = { staff_id, patient_id, cible }.
   */
  const tracer = (action) => (req, res, next) => {
    let ecrit = false;
    const ecrire = () => {
      if (ecrit) return;
      ecrit = true;
      const j = req.journal || {};
      const patient = j.patient_id ?? null;
      try {
        inserer.run(new Date().toISOString(), j.staff_id ?? req.user?.staff_id ?? null, action,
          patient == null ? null : String(patient), j.cible ?? null, res.statusCode);
      } catch (e) {
        console.error("[journal]", e.message);
      }
    };
    res.on("finish", ecrire);
    res.on("close", ecrire);
    next();
  };

  const lire = (limite = 100) => db.prepare("SELECT * FROM access_log ORDER BY id DESC LIMIT ?").all(limite);

  return { tracer, lire };
}

module.exports = { creerJournal };
