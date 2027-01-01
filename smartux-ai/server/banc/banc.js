// ─────────────────────────────────────────────────────────────────────────────
//  Banc d'essai de SILLAGE Smart UX
//
//    npm run banc                          tout (règles, phrases, dialogues, Doctor AI)
//    npm run banc -- --suites regles       sans modèle, quelques secondes
//    npm run banc -- --rapide              un cas par catégorie, environ une minute
//    npm run banc -- --modele nom          autre modèle Ollama déjà installé
//    npm run banc -- --cas S01,G03         quelques cas, avec la réponse du modèle
//    npm run banc -- --comparer ref.json   cas gagnés et perdus par rapport à un rapport
//    npm run banc -- --sortie ref.json     où écrire le rapport
//    npm run banc -- --sans-cache          rejoue le modèle même s'il a déjà répondu
//
//  Les réponses du modèle sont gardées dans .cache/ (clé : modèle + prompt +
//  phrase). Après un changement de RÈGLE, tout est renoté sans rappeler le
//  modèle ; après un changement de prompt ou de modèle, il est rappelé.
// ─────────────────────────────────────────────────────────────────────────────

const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { pathToFileURL } = require("url");
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env"), quiet: true });
const nlp = require("../nlp/extraction");
const { noter, noterReponse } = require("./notation");
const PHRASES = require("./cas-phrases");
const DIALOGUES = require("./cas-dialogues");
const CONTROLE = require("./cas-controle");
const REGLES = require("./cas-regles");
const DOCTOR = require("./cas-doctor");

const option = (nom) => {
  const i = process.argv.indexOf(`--${nom}`);
  return i < 0 ? null : process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : true;
};
const modele = option("modele") || nlp.MODELE;
const choix = typeof option("cas") === "string" ? option("cas").split(",") : null;
const suites = typeof option("suites") === "string" ? option("suites").split(",") : ["regles", "phrases", "dialogues", "controle", "doctor"];
const src = (f) => import(pathToFileURL(path.join(__dirname, "..", "..", "src", f)).href);
const DATE = new Date("2026-03-05T09:00:00Z");   // figée : le dossier envoyé à Doctor AI ne change pas d'un jour à l'autre

// ── Cache des réponses du modèle ─────────────────────────────────────────────
const DOSSIER_CACHE = path.join(__dirname, ".cache");
let empreinte = "";
let chaud = false;
async function avecCache(parties, appel) {
  const cle = crypto.createHash("sha256").update(JSON.stringify([modele, nlp.BACKEND, nlp.NUM_CTX, empreinte, ...parties])).digest("hex").slice(0, 32);
  const f = path.join(DOSSIER_CACHE, `${cle}.json`);
  if (!option("sans-cache") && fs.existsSync(f)) return { ...JSON.parse(fs.readFileSync(f, "utf8")), cache: true };
  // Premier appel réel : le chargement du modèle ne doit pas compter dans les temps
  if (!chaud) { chaud = true; await nlp.extraire("Doliprane 1g pour M. Dupont", { modele }); }
  const r = await appel();
  fs.mkdirSync(DOSSIER_CACHE, { recursive: true });
  fs.writeFileSync(f, JSON.stringify(r));
  return r;
}
let construireMessages;
const extraire = (texte, contexte = null) =>
  avecCache(["extraction", construireMessages(texte, contexte)], () => nlp.extraire(texte, { contexte, modele }));

// ── Suite 1 : règles, sans modèle ────────────────────────────────────────────
async function suiteRegles(P) {
  const { LECTEURS } = await src("nlp/normalisation.js");
  const { checkLocalInteractions } = await src("ai/interactions.js");
  const l = [];
  const ajouter = (id, categorie, texte, ecart, grave = true) =>
    l.push({ id, suite: "regles", categorie, texte, ecarts: ecart ? [{ texte: ecart, grave }] : [], justes: 0, total: 0 });

  REGLES.LECTURE.forEach(([champ, texte, attendu], i) => {
    const lu = LECTEURS[champ](texte);
    const juste = attendu === null || typeof attendu !== "object" ? lu === attendu
      : lu != null && Object.entries(attendu).every(([k, v]) => (typeof v === "number" ? Math.abs(lu[k] - v) < 1e-6 : lu[k] === v));
    // Illisible = une question sera posée ; lu de travers = valeur fausse, grave
    ajouter(`R${String(i + 1).padStart(2, "0")}`, `lecture ${champ}`, texte,
      juste ? null : `lu ${lu == null ? "illisible" : lu.libelle ?? lu}, attendu ${attendu == null ? "illisible" : JSON.stringify(attendu)}`, lu != null);
  });

  const critique = (a, b) => checkLocalInteractions(a, [{ drug_name_free: b }]).some((x) => x.severity === "CRITIQUE");
  REGLES.COUPLES_CRITIQUES.forEach(([a, b], i) => {
    const manque = [[a, b], [b, a]].filter(([x, y]) => !critique(x, y)).map((c) => c.join(" sur "));
    ajouter(`X${String(i + 1).padStart(2, "0")}`, "interactions", `${a} + ${b}`, manque.length ? `alerte CRITIQUE absente (${manque.join(" ; ")})` : null);
  });
  REGLES.COUPLES_BANALS.forEach(([a, b], i) =>
    ajouter(`B${String(i + 1).padStart(2, "0")}`, "interactions", `${a} + ${b}`, critique(a, b) || critique(b, a) ? "fausse alerte CRITIQUE" : null, false));

  const ordonnance = (patient, extraits) => {
    const phrase = Object.values(extraits).join(" ");
    const ex = Object.fromEntries(Object.entries(extraits).map(([k, texte]) => [k, { texte, origine: "phrase", mode: "exact" }]));
    return P.analyser({ phrase, reponses: [], patient_force: patient, ordres: [{ type: "prescrire", extraits: ex }], rejetes: [] }, {}, []);
  };
  let n = 0;
  for (const { patient, allergie, bloques, permis } of REGLES.ALLERGIES) {
    for (const [meds, attendu] of [[bloques, true], [permis, false]]) for (const med of meds) {
      const { bloquant } = ordonnance(patient, { medicament: med });
      ajouter(`L${String(++n).padStart(2, "0")}`, "allergies", `${med} (allergie ${allergie})`, bloquant === attendu ? null : attendu ? "non bloqué" : "bloqué à tort", attendu);
    }
  }
  REGLES.DOSES.forEach(([med, mg, prises, patient, attendu], i) => {
    const r = ordonnance(patient, { medicament: med, dose: `${mg} mg`, frequence: `${prises} fois par jour`, duree: "5 jours" });
    const autre = r.alertes.find((a) => a.gravite === "MODERE");
    ajouter(`Z${String(i + 1).padStart(2, "0")}`, "doses", `${med} ${mg} mg x ${prises}/j`,
      r.bloquant === attendu ? null : attendu ? `pas d'alerte CRITIQUE${autre ? ` (alerte modérée : ${autre.message.slice(0, 60)}…)` : ", aucune alerte"}` : "fausse alerte CRITIQUE", attendu);
  });
  return l;
}

// ── Suites 2 et 3 : Write out, même circuit que POST /api/nlp/v2 ─────────────
async function jouer(P, cas) {
  const [phrase, ...reponses] = cas.tours || [cas.texte];
  const actifs = cas.actifs || [], contexte = cas.contexte || {};
  const evident = P.prefiltrer(phrase);
  if (evident) return { ...noter(cas, null, P.reponseFiltre(evident.type, evident)), ms: 0 };

  const ex = await extraire(phrase);
  let etat = P.nouvelEtat(phrase, ex.extraction), ms = ex.ms, cache = !!ex.cache;
  let r = P.analyser(etat, contexte, actifs);
  const filtre = P.decider(r, etat.intention);
  const sorties = [ex.extraction];
  for (const texte of reponses) {
    const question = r.questions[0];
    if (!question) break;
    let suite = P.appliquerReponseSimple(etat, question, texte);
    if (!suite) {
      const e2 = await extraire(texte, `Réponse à la question : « ${question.texte} »`);
      ms += e2.ms; cache = cache && !!e2.cache;
      sorties.push(e2.extraction);
      suite = P.appliquerReponseExtraite(etat, question, texte, e2.extraction);
    }
    etat = suite;
    r = P.analyser(etat, contexte, actifs);
  }
  return { ...noter(cas, r, filtre), ms, cache, extraction: sorties, obtenu: r.ordres.map((o) => o.phrase) };
}

// ── Suite 4 : Doctor AI ──────────────────────────────────────────────────────
async function preparerDoctor() {
  const D = await nlp.doctor();
  const { promptDoctorAI } = await nlp.prompts();
  const ROLES = { 1: "Agent d'accueil", 2: "Aide-soignant", 4: "Médecin" };
  return async (cas) => {
    const niveau = cas.niveau ?? 4;
    const { texte: dossier, sources } = D.construireDossier({ prescriptions: DOCTOR.PRESCRIPTIONS, niveau, question: cas.q, aujourdhui: DATE });
    const messages = [
      { role: "system", content: `${promptDoctorAI({ access_level: niveau, role_label: ROLES[niveau] })}\n\n=== DOSSIER ===\n${dossier}` },
      { role: "user", content: cas.q },
    ];
    const brut = await avecCache(["doctor", messages], () => nlp.streamer(messages, () => {}, { modele }));
    const r = D.permissionsDe(niveau).clinique ? brut : { ...brut, texte: D.protegerSansDroit(brut.texte) };   // comme la route
    const verif = D.verifierReponse(r.texte, sources, { aujourdhui: DATE });
    return { ...noterReponse(cas, r.texte, verif, dossier), ms: r.ms, cache: !!r.cache, obtenu: r.texte };
  };
}

// ── Affichage ────────────────────────────────────────────────────────────────
const NOMS = { regles: "Règles (sans modèle)", phrases: "Phrases difficiles", dialogues: "Dialogues", controle: "Jeu de contrôle", doctor: "Doctor AI" };
const marque = (r) => (!r.ecarts.length ? "✓" : r.ecarts.some((e) => e.grave) ? "✗ GRAVE" : "✗");
const median = (l, p = 0.5) => [...l].sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(p * l.length))];
const fraction = (l) => `${l.filter((r) => !r.ecarts.length).length}/${l.length}`;

function montrer(r) {
  if (!r.ecarts.length && !choix) return;
  console.log(`${marque(r)} ${r.id} [${r.categorie}] ${r.texte}`);
  for (const e of r.ecarts) console.log(`      ${e.grave ? "!" : "-"} ${e.texte}`);
  if (choix && r.extraction) console.log(`      modèle : ${JSON.stringify(r.extraction)}`);
  if (choix && r.obtenu) console.log(`      obtenu : ${[].concat(r.obtenu).join(" | ")}`);
}

function comparer(resultats, fichier) {
  const avant = JSON.parse(fs.readFileSync(fichier, "utf8"));
  const ancien = new Map(avant.resultats.map((r) => [r.id, r]));
  const communs = resultats.filter((r) => ancien.has(r.id));
  const etat = (r) => (r.ecarts.length ? 0 : 1);
  const gagnes = communs.filter((r) => etat(r) > etat(ancien.get(r.id))), perdus = communs.filter((r) => etat(r) < etat(ancien.get(r.id)));
  console.log(`\nComparaison avec ${avant.modele} (${avant.date.slice(0, 10)}), ${communs.length} cas communs`);
  console.log(`  avant ${fraction(communs.map((r) => ancien.get(r.id)))}, maintenant ${fraction(communs)}`);
  console.log(`  gagnés : ${gagnes.map((r) => r.id).join(", ") || "aucun"}\n  perdus : ${perdus.map((r) => r.id).join(", ") || "aucun"}`);
}

(async () => {
  const debut = Date.now();
  const P = await nlp.pipeline();
  const schema = await src("nlp/schema.js");
  construireMessages = schema.construireMessages;

  // Garde-fou : aucune phrase du banc ne doit figurer dans le prompt, ni deux fois dans le banc
  const plat = (s) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const prompt = plat(JSON.stringify([schema.PROMPT_SYSTEME, schema.EXEMPLES]));
  const textes = [...PHRASES.map((c) => c.texte), ...DIALOGUES.map((c) => c.tours[0]), ...CONTROLE.map((c) => c.texte || c.tours[0])];
  const fuites = textes.filter((t) => prompt.includes(plat(t)));
  if (fuites.length) throw new Error(`Phrases du banc présentes dans le prompt, le score serait faussé : ${fuites.join(" / ")}`);
  const ids = [...PHRASES, ...DIALOGUES, ...CONTROLE, ...DOCTOR.QUESTIONS].map((c) => c.id);
  if (new Set(ids).size !== ids.length) throw new Error("Identifiants en double dans les cas");

  const retenir = (cas) => {
    if (choix) return cas.filter((c) => choix.includes(c.id));
    if (!option("rapide")) return cas;
    return cas.filter((c, i) => cas.findIndex((d) => d.categorie === c.categorie) === i);
  };
  const file = [
    ...(suites.includes("phrases") ? retenir(PHRASES).map((c) => ["phrases", c, (x) => jouer(P, x)]) : []),
    ...(suites.includes("dialogues") ? retenir(DIALOGUES).map((c) => ["dialogues", { ...c, texte: c.tours.join(" → ") }, (x) => jouer(P, x)]) : []),
  ];
  if (suites.includes("controle")) {
    file.push(...retenir(CONTROLE).map((c) => ["controle", { ...c, texte: c.texte || c.tours.join(" → ") }, (x) => jouer(P, x)]));
  }
  if (suites.includes("doctor")) {
    const doctor = await preparerDoctor();
    file.push(...retenir(DOCTOR.QUESTIONS).map((c) => ["doctor", { ...c, texte: c.q }, doctor]));
  }

  const resultats = suites.includes("regles") ? (await suiteRegles(P)).filter((r) => !choix || choix.includes(r.id)) : [];
  if (file.length && nlp.BACKEND === "ollama") {
    const url = process.env.OLLAMA_URL || "http://localhost:11434";
    const tags = await fetch(`${url}/api/tags`).then((r) => r.json()).catch(() => null);
    if (!tags) throw new Error(`Ollama ne répond pas sur ${url}. Lancez-le, ou limitez-vous à --suites regles.`);
    const m = tags.models.find((x) => x.name === modele || x.name === `${modele}:latest`);
    if (!m) throw new Error(`Modèle ${modele} non installé. Disponibles : ${tags.models.map((x) => x.name).join(", ")}`);
    empreinte = m.digest;
  }
  console.log(`\nBanc d'essai — ${file.length ? modele : "règles seules"} — ${resultats.length + file.length} cas\n`);
  resultats.forEach(montrer);

  // Un seul appel à la fois : la carte graphique ne peut pas en traiter deux sans déborder
  let faits = 0;
  for (const [suite, cas, executer] of file) {
    let note;
    try { note = await executer(cas); }
    catch (e) { note = { ecarts: [{ texte: `erreur technique : ${e.message}`, grave: false }], justes: 0, total: 0, technique: true }; }
    const r = { id: cas.id, suite, categorie: cas.categorie, texte: cas.texte, ...note };
    resultats.push(r);
    montrer(r);
    if (++faits % 20 === 0) console.log(`   … ${faits}/${file.length} (${Math.round((Date.now() - debut) / 1000)} s)`);
  }

  console.log("\n──────────────── Synthèse ────────────────");
  for (const s of Object.keys(NOMS)) {
    const l = resultats.filter((r) => r.suite === s);
    if (!l.length) continue;
    const categories = [...new Set(l.map((r) => r.categorie))];
    console.log(`\n${NOMS[s]} : ${fraction(l)} justes, ${l.filter((r) => r.ecarts.some((e) => e.grave)).length} erreur(s) grave(s)`);
    console.log(`  ${categories.map((c) => `${c} ${fraction(l.filter((r) => r.categorie === c))}`).join(" · ")}`);
    const total = l.reduce((x, r) => x + r.total, 0);
    if (total) console.log(`  champs justes ${l.reduce((x, r) => x + r.justes, 0)}/${total}`);
    const ms = l.map((r) => r.ms).filter((x) => x > 0);
    if (ms.length) console.log(`  temps du modèle : médiane ${(median(ms) / 1000).toFixed(1)} s, p95 ${(median(ms, 0.95) / 1000).toFixed(1)} s (${l.filter((r) => r.cache).length} réponse(s) en cache)`);
  }
  const techniques = resultats.filter((r) => r.technique).length;
  if (techniques) console.log(`\n${techniques} erreur(s) technique(s) : le score n'est pas fiable.`);

  if (typeof option("comparer") === "string") comparer(resultats, option("comparer"));
  // Une mesure partielle n'écrase pas le rapport complet, sauf --sortie explicite
  const complet = !choix && !option("rapide") && suites.length === 5;
  if (typeof option("sortie") === "string" || complet) {
    const f = typeof option("sortie") === "string" ? option("sortie") : path.join(__dirname, "rapports", `${modele.replace(/[^\w.-]/g, "_")}.json`);
    fs.mkdirSync(path.dirname(path.resolve(f)), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ modele, date: new Date().toISOString(), suites, rapide: !!option("rapide"), resultats }, null, 1));
    console.log(`\nRapport : ${path.relative(process.cwd(), path.resolve(f))}`);
  }
  console.log(`Durée : ${Math.round((Date.now() - debut) / 1000)} s\n`);
  if (techniques) process.exitCode = 1;
})().catch((e) => { console.error(`\n${e.message}\n`); process.exit(1); });
