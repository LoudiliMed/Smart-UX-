// ─────────────────────────────────────────────────────────────────────────────
//  Tests de l'API : droits, badge, limite d'essais, journal, pseudonymes
//  Lancer : npm run test:api
//
//  Base temporaire et faux serveur Groq : ni réseau, ni clé, ni sillage.db.
// ─────────────────────────────────────────────────────────────────────────────

const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const dossierTemp = fs.mkdtempSync(path.join(os.tmpdir(), "sillage-test-"));
Object.assign(process.env, {
  DB_PATH: path.join(dossierTemp, "test.db"), JWT_SECRET: "secret-de-test", NODE_ENV: "test",
  LLM_BACKEND: "groq", GROQ_API_KEY: "cle-de-test", SIH_ADAPTER: "local", BADGE_SIMULE: "0",
});

// Faux Groq : garde ce qui lui est envoyé, répond ce que le test a prévu
const vraiFetch = global.fetch;
let envoisGroq = [];
let reponseGroq = "";
global.fetch = (url, options) => {
  if (!String(url).startsWith("https://api.groq.com/")) return vraiFetch(url, options);
  envoisGroq.push(JSON.parse(options.body));
  return Promise.resolve(new Response(JSON.stringify({
    choices: [{ message: { content: reponseGroq } }], usage: { prompt_tokens: 1, completion_tokens: 1 },
  }), { status: 200, headers: { "Content-Type": "application/json" } }));
};

const { app, db } = require("../../server");
let serveur, base, patients;
const jetons = {};

const appel = (methode, url, { jeton, corps } = {}) => vraiFetch(base + url, {
  method: methode,
  headers: { "Content-Type": "application/json", ...(jeton && { Authorization: `Bearer ${jeton}` }) },
  body: corps === undefined ? undefined : JSON.stringify(corps),
});
const connexion = (login, password) => appel("POST", "/api/auth", { corps: { login, password } });
const journal = () => db.prepare("SELECT * FROM access_log ORDER BY id").all();
const attendre = () => new Promise((ok) => { setTimeout(ok, 30); });   // le journal s'écrit après la réponse

before(async () => {
  serveur = app.listen(0);
  await new Promise((ok) => { serveur.once("listening", ok); });
  base = `http://127.0.0.1:${serveur.address().port}`;
  const { DB_STAFF, DB_PATIENTS } = await import("../../src/database.js");
  patients = DB_PATIENTS;
  const jwt = require("jsonwebtoken");
  for (const niveau of [1, 2, 3, 4, 5]) {
    const s = DB_STAFF.find((x) => x.access_level === niveau);
    if (s) jetons[niveau] = jwt.sign({ staff_id: s.staff_id, access_level: niveau }, "secret-de-test", { expiresIn: "5m" });
  }
  jetons[1] ??= jwt.sign({ staff_id: 99, access_level: 1 }, "secret-de-test", { expiresIn: "5m" });
});
after(() => {
  serveur.close(); serveur.closeAllConnections(); db.close();
  fs.rmSync(dossierTemp, { recursive: true, force: true });
});
beforeEach(() => { envoisGroq = []; });

test("sans jeton, ou avec un jeton signé du secret public, tout est refusé", async () => {
  const faux = require("jsonwebtoken").sign({ staff_id: 1, access_level: 5 }, "sillage-dev-secret-2026");
  for (const jeton of [undefined, faux]) {
    for (const url of ["/api/patients", "/api/patients/1", "/api/prescriptions", "/api/journal", "/api/medicaments"]) {
      const r = await appel("GET", url, { jeton });
      assert.ok([401, 403].includes(r.status), `${url} → ${r.status}`);
    }
  }
});

test("niveau 1 : identité seulement", async () => {
  const jeton = jetons[1];
  const liste = await (await appel("GET", "/api/patients", { jeton })).json();
  assert.equal(liste.length, patients.length);
  assert.ok(liste.every((p) => p.last_name && !("allergies" in p) && !("blood_type" in p)));

  const d = await (await appel("GET", "/api/patients/1", { jeton })).json();
  assert.deepEqual([d.observations, d.constantes, d.imagerie], [null, null, null]);
  for (const url of ["/api/patients/1/observations", "/api/patients/1/constantes", "/api/patients/1/imagerie", "/api/prescriptions"]) {
    assert.equal((await appel("GET", url, { jeton })).status, 403, url);
  }
  assert.equal((await appel("POST", "/api/nlp/v2", { jeton, corps: { texte: "Doliprane 1 g" } })).status, 403);
});

test("niveau 2 : dossier clinique, sans imagerie", async () => {
  const d = await (await appel("GET", "/api/patients/1", { jeton: jetons[2] })).json();
  assert.ok(Array.isArray(d.observations) && Array.isArray(d.constantes));
  assert.equal(d.imagerie, null);
});

test("prescription : le médecin crée et annule, l'infirmier valide seulement", async () => {
  const corps = { prescription_id: 42, patient_id: 1, brand: "Doliprane", is_validated: true, created_at: "2000-01-01" };
  for (const niveau of [1, 2, 3]) {
    assert.equal((await appel("POST", "/api/prescriptions", { jeton: jetons[niveau], corps })).status, 403, `niveau ${niveau}`);
  }
  const r = await appel("POST", "/api/prescriptions", { jeton: jetons[4], corps });
  assert.equal(r.status, 200);
  const { prescription_id: id } = await r.json();
  assert.notEqual(id, 42, "le numéro vient du serveur");

  const lignes = await (await appel("GET", "/api/prescriptions", { jeton: jetons[2] })).json();
  const ligne = lignes.find((l) => l.prescription_id === id);
  assert.equal(ligne.is_validated, false, "jamais validée d'office");
  assert.ok(!ligne.created_at.startsWith("2000"), "date du serveur");
  assert.ok(ligne.prescripteur.last_name);

  const patch = (niveau, champs, cible = id) => appel("PATCH", `/api/prescriptions/${cible}`, { jeton: jetons[niveau], corps: champs });
  assert.equal((await patch(1, { is_validated: true })).status, 403);
  assert.equal((await patch(3, { is_cancelled: true })).status, 403);
  assert.equal((await patch(3, { is_validated: true, is_cancelled: true })).status, 403);
  assert.equal((await patch(3, { is_validated: true })).status, 200);
  assert.equal((await patch(4, { is_cancelled: true })).status, 200);
  assert.equal((await patch(4, { is_cancelled: true }, 123)).status, 404);
  assert.equal((await patch(4, { patient_id: 2 })).status, 400);
});

test("badge simulé éteint : aucune session sans mot de passe", async () => {
  assert.equal((await appel("POST", "/api/login/simulate", { corps: { staff_id: 16 } })).status, 403);
  assert.equal((await (await appel("GET", "/api/health")).json()).badge_simule, false);
});

test("connexion : bloquée après 5 échecs, même avec le bon mot de passe", async () => {
  assert.equal((await connexion("EMP-002", "laurent2024")).status, 200);
  for (let i = 0; i < 5; i++) assert.equal((await connexion("EMP-002", "faux")).status, 401);
  const r = await connexion("EMP-002", "laurent2024");
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get("retry-after")) > 0);
  assert.equal((await connexion("EMP-001", "sophie2024")).status, 200, "les autres comptes ne sont pas bloqués");
  assert.equal((await connexion({ a: 1 }, "x")).status, 400);
});

test("journal : succès et refus notés, sans texte saisi, lisible par l'administrateur seul", async () => {
  await connexion("mot-tape-par-erreur", "xxxx");
  await appel("GET", "/api/patients/2", { jeton: jetons[4] });
  await appel("GET", "/api/patients/2/imagerie", { jeton: jetons[2] });
  await attendre();
  const lignes = journal();
  assert.ok(lignes.some((l) => l.action === "LECTURE_DOSSIER" && l.patient_id === "2" && l.statut === 200));
  assert.ok(lignes.some((l) => l.action === "LECTURE_IMAGERIE" && l.patient_id === "2" && l.statut === 403 && l.staff_id));
  assert.ok(lignes.some((l) => l.action === "CONNEXION" && l.staff_id === null && l.statut === 401));
  assert.ok(!JSON.stringify(lignes).includes("mot-tape-par-erreur"));

  assert.equal((await appel("GET", "/api/journal", { jeton: jetons[4] })).status, 403);
  const r = await appel("GET", "/api/journal?limite=5", { jeton: jetons[5] });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).length, 5);
  assert.equal((await appel("DELETE", "/api/journal", { jeton: jetons[5] })).status, 404);
});

test("Doctor AI sur Groq : aucun nom de patient envoyé, noms remis dans la réponse", async () => {
  const cible = patients[0];
  reponseGroq = `Patient H\u20111 : tension 130/80 [CST\u20111].`;
  const r = await appel("POST", "/api/doctor-ai", {
    jeton: jetons[4],
    corps: {
      question: `Quelle est la tension de M. ${cible.last_name} ?`,
      historique: [
        { role: "user", texte: `Parle-moi de ${cible.first_name} ${cible.last_name}` },
        { role: "assistant", texte: `${cible.first_name} ${cible.last_name} est hospitalisé.` },
      ],
    },
  });
  const evenements = (await r.text()).split("\n\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));

  assert.equal(envoisGroq.length, 1);
  const { messages } = envoisGroq[0];
  assert.deepEqual(messages.map((m) => m.role), ["system", "user", "assistant", "user"], "un message par tour");
  assert.match(messages[3].content, /H-1/);
  const envoye = JSON.stringify(messages);
  for (const p of patients) {
    assert.ok(!envoye.includes(p.ipp), `IPP ${p.ipp} envoyé`);
    assert.ok(!envoye.includes(`${p.first_name} ${p.last_name}`), `${p.last_name} envoyé`);
  }
  assert.ok(!messages.slice(1).some((m) => m.content.includes(cible.last_name)));

  const texte = evenements.map((e) => e.t || "").join("");
  assert.ok(texte.includes(`${cible.first_name} ${cible.last_name}`), texte);
  const fin = evenements.find((e) => e.fin);
  assert.equal(fin.meta.backend, "groq");
});

test("le navigateur n'importe jamais les dossiers patients", () => {
  // Seuls ces dossiers sont du code serveur (chargés par server.js)
  const SERVEUR = ["ai", "nlp", "adapters", "__tests__"];
  const racine = path.join(__dirname, "..", "..", "src");
  const fautifs = [];
  const visiter = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) { if (!SERVEUR.includes(path.relative(racine, f))) visiter(f); continue; }
      if (/\.jsx?$/.test(e.name) && /from\s+["'][^"']*(\/database(\.js)?|\/ai\/[^"']*|\/nlp\/(?!WriteOut)[^"']*)["']/.test(fs.readFileSync(f, "utf8"))) {
        fautifs.push(path.relative(racine, f));
      }
    }
  };
  visiter(racine);
  assert.deepEqual(fautifs, []);
});
