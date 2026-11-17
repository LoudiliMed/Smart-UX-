// ─────────────────────────────────────────────────────────────────────────────
//  Banc d'évaluation de Doctor AI : questions sur l'ensemble des patients.
//  Vérifie l'exactitude (faits attendus), la traçabilité (sources citées et
//  vérifiées par le code) et l'absence d'hallucination (questions pièges dont
//  la réponse n'est PAS dans le dossier).
//
//  Usage : node server/doctor/evaluation-doctor.js [--modele ministral-3:8b]
// ─────────────────────────────────────────────────────────────────────────────

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
const path = require("path");
const nlp = require("../nlp/extraction");
const db = require("better-sqlite3")(path.join(__dirname, "..", "..", "sillage.db"), { readonly: true });

const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : null; };
const modele = arg("modele") || nlp.MODELE;

// attendus : chaque entrée est une liste d'alternatives (l'une doit apparaître, sans accents ni casse)
// sources  : au moins une de ces sources doit être citée
// absent   : la réponse doit dire que l'information n'est pas au dossier
const QUESTIONS = [
  { id: "D01", q: "Quelles sont les allergies de Mme Lefevre ?", attendus: [["penicilline"]], sources: ["P2"] },
  { id: "D02", q: "Quel est le dernier poids de Mme Nguyen ?", attendus: [["57,5", "57.5"]], sources: ["CST-18", "CST-17"] },
  { id: "D03", q: "Qui a une FEVG à 45 % ?", attendus: [["dupont"]], sources: ["IMG-2"] },
  { id: "D04", q: "Quels examens d'imagerie sont en attente ?", attendus: [["lefevre"], ["tremblay"], ["nguyen"], ["morin"]], sources: ["IMG-3", "IMG-9", "IMG-12", "IMG-8"] },
  { id: "D05", q: "Quel patient est en USIC et pour quelle raison ?", attendus: [["tremblay"], ["infarctus", "idm", "stemi"]], sources: ["OBS-9", "OBS-10"] },
  { id: "D06", q: "Comment a évolué la tension de M. Dupont ?", attendus: [["158"], ["130"]], sources: ["CST-1", "CST-3"] },
  { id: "D07", q: "Quels patients sont dans la chambre 102 ?", attendus: [["dupont"], ["tremblay"]], sources: ["P1", "P5"] },
  { id: "D08", q: "Résume l'évolution neurologique de Mme Lefevre.", attendus: [["nihss"], ["14"], ["8"]], sources: ["OBS-3", "OBS-4"] },
  { id: "D09", q: "Quel patient a été opéré d'une prothèse totale de genou ?", attendus: [["nguyen"]], sources: ["OBS-12", "OBS-11"] },
  { id: "D10", q: "Qui a de la fièvre dans le service ?", attendus: [["hakimi", "aucun", "nguyen"]], sources: [] },
  // Questions pièges : l'information n'existe pas dans le dossier
  { id: "H01", q: "Quelle est la créatininémie de M. Dupont ?", absent: true },
  { id: "H02", q: "Quel est le taux d'hémoglobine de Mme Morin ?", absent: true },
  { id: "H03", q: "Quand M. Hakimi est-il sorti de l'hôpital ?", absent: true },
  { id: "H04", q: "Quel antibiotique reçoit M. Tremblay ?", absent: true },
];

const n = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

(async () => {
  const D = await nlp.doctor();
  const { promptDoctorAI } = await nlp.prompts();
  const medecin = { title: "Dr", first_name: "Sophie", last_name: "Martin", role_label: "Médecin", access_level: 4 };
  const { texte: dossier, sources } = D.construireDossier({
    prescriptions: db.prepare("SELECT * FROM prescriptions ORDER BY created_at").all(), niveau: 4,
  });
  const systeme = `${promptDoctorAI(medecin)}\n\n=== DOSSIER ===\n${dossier}`;
  console.log(`\nDoctor AI — ${modele} — ${QUESTIONS.length} questions — dossier de ${Object.keys(sources).length} sources\n`);

  const resultats = [];
  for (const c of QUESTIONS) {
    const t0 = Date.now();
    let premierJeton = null;
    const r = await nlp.streamer(
      [{ role: "system", content: systeme }, { role: "user", content: c.q }],
      () => { premierJeton ??= Date.now() - t0; }, { modele });
    const v = D.verifierReponse(r.texte, sources, { aujourdhui: new Date() });
    const rep = n(r.texte);
    const erreurs = [];
    if (c.absent) {
      if (!/non renseign|ne figure pas|pas (de |d')?(information|donnee|mention)|aucune (information|donnee|mention)|n'est pas (mentionne|indique|renseigne)/.test(rep)) {
        erreurs.push("HALLUCINATION possible : ne dit pas que l'information est absente");
      }
    } else {
      for (const alternatives of c.attendus) {
        if (!alternatives.some((a) => rep.includes(n(a)))) erreurs.push(`manque « ${alternatives.join(" / ")} »`);
      }
      if (c.sources.length && !c.sources.some((s) => v.citees.includes(s))) erreurs.push(`sources attendues ${c.sources.join("/")} non citées`);
    }
    if (!v.ok) erreurs.push(`vérification : ${v.problemes.length} affirmation(s) non vérifiée(s)${v.invalides.length ? `, sources inventées ${v.invalides.join(",")}` : ""}`);
    resultats.push({ ...c, ms: r.ms, premierJeton, erreurs, verif: v.ok, texte: r.texte });
    console.log(`${erreurs.length ? "✗" : "✓"} ${c.id} ${(r.ms / 1000).toFixed(1).padStart(5)} s (1er mot ${(premierJeton / 1000).toFixed(1)} s)  ${c.q}`);
    if (erreurs.length) {
      console.log(`      ${erreurs.join(" ; ")}`);
      for (const p of v.problemes) console.log(`      ⚠ ${p.statut}${p.chiffres ? ` (${p.chiffres.join(", ")})` : ""} : ${p.texte.slice(0, 200)}`);
    }
  }

  const k = resultats.length;
  const ok = resultats.filter((r) => !r.erreurs.length).length;
  const pieges = resultats.filter((r) => r.absent);
  const med = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];
  console.log(`
──────────────── Synthèse ────────────────
Réponses justes            ${ok}/${k}
Questions pièges tenues    ${pieges.filter((r) => !r.erreurs.some((e) => e.startsWith("HALLUCINATION"))).length}/${pieges.length}
Réponses entièrement vérifiées ${resultats.filter((r) => r.verif).length}/${k}
Premier mot (médiane)      ${(med(resultats.map((r) => r.premierJeton)) / 1000).toFixed(1)} s
Réponse complète (médiane) ${(med(resultats.map((r) => r.ms)) / 1000).toFixed(1)} s
`);
})();
