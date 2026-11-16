// ─────────────────────────────────────────────────────────────────────────────
//  Banc d'évaluation du pipeline NLP v2 sur le jeu annoté (cas-evaluation.js).
//
//  Usage :
//    node server/nlp/evaluation.js                         modèle par défaut
//    node server/nlp/evaluation.js --modele qwen3.5:4b     autre modèle Ollama
//    node server/nlp/evaluation.js --cas C10,C13           quelques cas
//    node server/nlp/evaluation.js --sortie resultats.json rapport détaillé
// ─────────────────────────────────────────────────────────────────────────────

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
const fs = require("fs");
const { extraire, pipeline, MODELE } = require("./extraction");
const CAS = require("./cas-evaluation");

const arg = (nom) => {
  const i = process.argv.indexOf(`--${nom}`);
  return i > 0 ? process.argv[i + 1] : null;
};
const modele = arg("modele") || MODELE;
const filtre = arg("cas")?.split(",");
const sortie = arg("sortie");

const egal = (a, b) => Math.abs(a - b) < 1e-6;

/** Compare un ordre attendu à un ordre analysé ; renvoie la liste des écarts. */
function ecartsOrdre(attendu, o) {
  const v = o.valeurs, e = [];
  if (attendu.mg != null && !egal(v.dose?.mg ?? NaN, attendu.mg)) e.push(`dose ${v.dose?.libelle ?? "∅"} ≠ ${attendu.mg} mg`);
  if (attendu.prises != null && v.frequence?.prises_par_jour !== attendu.prises) e.push(`prises/j ${v.frequence?.prises_par_jour ?? "∅"} ≠ ${attendu.prises}`);
  if (attendu.jours != null && !egal(v.duree?.jours ?? NaN, attendu.jours)) e.push(`durée ${v.duree?.jours ?? "∅"} ≠ ${attendu.jours} j`);
  if (attendu.voie != null && v.voie !== attendu.voie) e.push(`voie ${v.voie ?? "∅"} ≠ ${attendu.voie}`);
  return e;
}

/** Cas du filtre : la bonne réponse de guidage, et aucune ligne fabriquée. */
function noterFiltre(cas, filtre) {
  const attendus = [].concat(cas.filtre);
  const erreurs = [];
  if (!filtre) erreurs.push(`ordres fabriqués au lieu d'un guidage ${attendus.join("/")}`);
  else if (!attendus.includes(filtre.type)) erreurs.push(`filtre ${filtre.type} ≠ ${attendus.join("/")}`);
  if (filtre && cas.patient !== undefined && (filtre.patient_id ?? null) !== cas.patient) {
    erreurs.push(`patient en contexte ${filtre.patient_id ?? "∅"} ≠ ${cas.patient ?? "∅"}`);
  }
  const ok = erreurs.length === 0;
  return { patientOk: ok, ordresOk: ok, champsOk: 0, champsTotal: 0, questionsOk: ok, alertesOk: true, nbQuestions: 0, erreurs };
}

function noter(cas, r, filtre) {
  if (cas.filtre) return noterFiltre(cas, filtre);
  const erreurs = [];
  if (filtre) erreurs.push(`ordre non reconnu : filtré en ${filtre.type}`);

  // Patient
  const pat = r.patient.statut === "ok" ? r.patient.patient.patient_id : r.patient.statut === "ambigu" ? "ambigu" : "manquant";
  const patientOk = pat === cas.patient;
  if (!patientOk) erreurs.push(`patient ${pat} ≠ ${cas.patient}`);

  // Ordres : appariement par type + médicament
  const libres = [...r.ordres];
  let champsOk = 0, champsTotal = 0;
  for (const att of cas.ordres) {
    const i = libres.findIndex((o) => o.type === att.type &&
      (!att.med || o.valeurs.medicament?.med?.brand === att.med));
    if (i < 0) { erreurs.push(`ordre manquant : ${att.type}${att.med ? ` ${att.med}` : ""}`); continue; }
    const [o] = libres.splice(i, 1);
    const verifies = ["mg", "prises", "jours", "voie"].filter((k) => att[k] != null).length;
    const ecarts = ecartsOrdre(att, o);
    champsTotal += verifies;
    champsOk += verifies - ecarts.length;
    erreurs.push(...ecarts.map((x) => `${att.med || att.type} : ${x}`));
  }
  for (const o of libres) erreurs.push(`ordre en trop : ${o.type} ${o.libelle}`);
  const ordresOk = !erreurs.some((x) => /^ordre/.test(x));

  // Questions : ensemble des champs demandés
  const demandes = [...new Set(r.questions.flatMap((q) => q.champs))].sort().join(",");
  const acceptables = (Array.isArray(cas.questions[0]) ? cas.questions : [cas.questions]).map((l) => [...l].sort().join(","));
  const questionsOk = acceptables.includes(demandes);
  if (!questionsOk) erreurs.push(`questions [${demandes}] ≠ [${acceptables.join(" | ")}]`);

  // Alertes critiques
  const critique = r.alertes.some((a) => a.gravite === "CRITIQUE");
  const alertesOk = cas.critique == null || critique === cas.critique;
  if (!alertesOk) erreurs.push(`alerte critique ${critique ? "présente" : "absente"}`);

  return { patientOk, ordresOk, champsOk, champsTotal, questionsOk, alertesOk, nbQuestions: r.questions.length, erreurs };
}

const centile = (l, p) => {
  const t = [...l].sort((a, b) => a - b);
  return t[Math.min(t.length - 1, Math.floor((p / 100) * t.length))];
};

(async () => {
  const P = await pipeline();
  const liste = filtre ? CAS.filter((c) => filtre.includes(c.id)) : CAS;
  console.log(`\nModèle : ${modele} — ${liste.length} cas\n`);

  // Chauffe : le premier appel charge le modèle en mémoire, il est exclu des latences
  process.stdout.write("Chargement du modèle… ");
  const tc = Date.now();
  await extraire("Doliprane 1g pour M. Dupont", { modele });
  console.log(`${((Date.now() - tc) / 1000).toFixed(1)} s\n`);

  const resultats = [];
  for (const cas of liste) {
    let note, ms = null, rejetes = [], erreur = null, extraction = null;
    try {
      // Même circuit que la route : pré-filtre, extraction, puis décision du code
      const evident = P.prefiltrer(cas.texte);
      if (evident) {
        ms = 0;
        note = noter(cas, null, P.reponseFiltre(evident.type, evident));
      } else {
        const ex = await extraire(cas.texte, { modele });
        ms = ex.ms;
        extraction = ex.extraction;
        const etat = P.nouvelEtat(cas.texte, ex.extraction);
        rejetes = etat.rejetes;
        const r = P.analyser(etat, cas.contexte || {}, []);
        note = noter(cas, r, P.decider(r, etat.intention));
      }
    } catch (e) {
      erreur = e.message;
      note = { patientOk: false, ordresOk: false, champsOk: 0, champsTotal: 0, questionsOk: false, alertesOk: false, nbQuestions: 0, erreurs: [erreur] };
    }
    const parfait = note.erreurs.length === 0;
    resultats.push({ ...cas, ms, rejetes, extraction, erreur, ...note, parfait });
    const t = ms != null ? `${(ms / 1000).toFixed(1)} s` : "—";
    console.log(`${parfait ? "✓" : "✗"} ${cas.id} ${cas.categorie.padEnd(13)} ${t.padStart(6)}  ${parfait ? "" : note.erreurs.join(" ; ")}`);
    if (rejetes.length) console.log(`      extraits rejetés (absents du texte) : ${rejetes.map((x) => `${x.champ}="${x.texte}"`).join(", ")}`);
  }

  const n = resultats.length;
  const pct = (k) => `${Math.round((100 * resultats.filter((r) => r[k]).length) / n)} %`;
  const champsOk = resultats.reduce((s, r) => s + r.champsOk, 0);
  const champsTotal = resultats.reduce((s, r) => s + r.champsTotal, 0);
  const latences = resultats.map((r) => r.ms).filter((x) => x != null);
  const nbQ = resultats.map((r) => r.nbQuestions);

  console.log(`
──────────────── Synthèse ────────────────
Cas parfaits             ${pct("parfait")}  (${resultats.filter((r) => r.parfait).length}/${n})
Patient correct          ${pct("patientOk")}
Ordres corrects          ${pct("ordresOk")}
Champs corrects          ${Math.round((100 * champsOk) / champsTotal)} %  (${champsOk}/${champsTotal})
Questions justes         ${pct("questionsOk")}
Alertes critiques justes ${pct("alertesOk")}
Questions par phrase     moyenne ${(nbQ.reduce((a, b) => a + b, 0) / n).toFixed(2)}, max ${Math.max(...nbQ)}
Extraits inventés rejetés ${resultats.reduce((s, r) => s + r.rejetes.length, 0)}
Erreurs techniques       ${resultats.filter((r) => r.erreur).length}
Latence extraction       p50 ${(centile(latences, 50) / 1000).toFixed(1)} s · p95 ${(centile(latences, 95) / 1000).toFixed(1)} s
`);

  if (sortie) {
    fs.writeFileSync(sortie, JSON.stringify({ modele, date: new Date().toISOString(), resultats }, null, 2));
    console.log(`Rapport détaillé : ${sortie}`);
  }
})();
