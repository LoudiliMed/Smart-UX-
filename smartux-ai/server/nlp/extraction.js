// ─────────────────────────────────────────────────────────────────────────────
//  NLP v2 — appel du LLM d'extraction (côté serveur uniquement)
//
//  Le prompt et le schéma vivent ici, jamais dans le navigateur. La sortie est
//  contrainte par le schéma JSON (paramètre `format` d'Ollama) : le modèle ne
//  peut pas produire autre chose qu'un JSON conforme.
//
//  Variables d'environnement :
//    LLM_BACKEND   ollama (défaut, local) | groq — groq : données fictives uniquement
//    LLM_MODEL     modèle Ollama (défaut ministral-3:8b)
//    LLM_NUM_CTX   fenêtre de contexte commune à tous les appels (défaut 8192)
//    OLLAMA_URL      défaut http://localhost:11434
// ─────────────────────────────────────────────────────────────────────────────

const path = require("path");
const { pathToFileURL } = require("url");

// Les modules du pipeline sont en ES modules dans src/nlp (partagés avec le front)
const SRC = path.join(__dirname, "..", "..", "src");
const charger = (fichier) => import(pathToFileURL(path.join(SRC, fichier)).href);

const BACKEND    = process.env.LLM_BACKEND || process.env.NLP_V2_BACKEND || "ollama";
const OLLAMA_URL = process.env.OLLAMA_URL || "http://localhost:11434";
const MODELE     = BACKEND === "groq"
  ? process.env.GROQ_MODEL || "openai/gpt-oss-120b"
  : process.env.LLM_MODEL || process.env.NLP_V2_MODEL || "ministral-3:8b";

// Fenêtre de contexte UNIQUE pour tous les appels (extraction, analyse IA, Doctor AI) :
// Ollama recharge le modèle à chaque changement de taille, ce qui coûte 10 à 15 s.
// 8192 jetons couvrent le dossier complet (~4 000) + l'historique + la réponse.
const NUM_CTX = Number(process.env.LLM_NUM_CTX || process.env.NLP_NUM_CTX) || 8192;

// Modèles à raisonnement : on coupe la réflexion, inutile pour de l'extraction et coûteuse en latence
const AVEC_REFLEXION = /qwen3|gemma4|gpt-oss|deepseek|magistral/i;

async function appelOllama(messages, schema, modele) {
  const corps = {
    model: modele,
    messages,
    format: schema,
    stream: false,
    keep_alive: "30m",
    options: { temperature: 0, num_ctx: NUM_CTX },
  };
  if (AVEC_REFLEXION.test(modele)) corps.think = false;

  const res = await fetch(`${OLLAMA_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corps),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Ollama HTTP ${res.status}`);
  return { contenu: data.message?.content, jetons: data.eval_count ?? null };
}

async function appelGroq(messages, schema, modele) {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model: modele,
      messages,
      temperature: 0,
      response_format: { type: "json_schema", json_schema: { name: "extraction", schema } },
      ...(/gpt-oss/.test(modele) ? { reasoning_effort: "low" } : {}),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error?.message || `Groq HTTP ${res.status}`);
  return { contenu: data.choices?.[0]?.message?.content, jetons: data.usage?.completion_tokens ?? null };
}

/**
 * Extrait les ordres d'une phrase.
 * @param {string} phrase
 * @param {{contexte?: string, modele?: string}} options  contexte : rappel de la question posée
 * @returns {Promise<{extraction: object, ms: number, modele: string, jetons: number|null}>}
 */
async function extraire(phrase, { contexte = null, modele = MODELE } = {}) {
  const { SCHEMA_EXTRACTION, construireMessages } = await charger("nlp/schema.js");
  const messages = construireMessages(phrase, contexte);
  const t0 = Date.now();
  const { contenu, jetons } = BACKEND === "groq"
    ? await appelGroq(messages, SCHEMA_EXTRACTION, modele)
    : await appelOllama(messages, SCHEMA_EXTRACTION, modele);
  let extraction;
  try {
    extraction = JSON.parse(contenu);
  } catch {
    throw new Error("Sortie du modèle non conforme au schéma");
  }
  return { extraction, ms: Date.now() - t0, modele, jetons };
}

/** Appel à Groq sans contrainte de schéma : la conversation est envoyée message par message. */
async function discuterGroq(messages, modele, temperature, { signal, maxJetons } = {}) {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
    body: JSON.stringify({ model: modele, messages, temperature, ...(maxJetons && { max_tokens: maxJetons }) }),
    signal,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error?.message || `Groq HTTP ${res.status}`);
  return data.choices?.[0]?.message?.content || "";
}

/**
 * Réponse libre du modèle (analyse IA des alertes) — même backend que l'extraction,
 * sans contrainte de schéma.
 * @returns {Promise<{texte: string, ms: number, modele: string}>}
 */
async function discuter(systeme, message, { modele = MODELE, maxJetons = null } = {}) {
  const messages = [{ role: "system", content: systeme }, { role: "user", content: message }];
  const t0 = Date.now();
  let texte;
  if (BACKEND === "groq") {
    texte = await discuterGroq(messages, modele, 0.2, { maxJetons });
  } else {
    const corps = { model: modele, messages, stream: false, keep_alive: "30m", options: { temperature: 0.2, num_ctx: NUM_CTX, ...(maxJetons && { num_predict: maxJetons }) } };
    if (AVEC_REFLEXION.test(modele)) corps.think = false;
    const res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Ollama HTTP ${res.status}`);
    texte = data.message?.content;
  }
  return { texte: texte || "", ms: Date.now() - t0, modele };
}

/**
 * Réponse en streaming (Doctor AI) : appelle `surJeton` à chaque fragment.
 * @returns {Promise<{texte, ms, jetons_prompt, modele}>}
 */
async function streamer(messages, surJeton, { modele = MODELE, signal } = {}) {
  const t0 = Date.now();
  if (BACKEND === "groq") {
    // Groq : réponse en un bloc (le streaming SSE OpenAI n'est pas branché ici)
    const texte = await discuterGroq(messages, modele, 0, { signal });
    surJeton(texte);
    return { texte, ms: Date.now() - t0, jetons_prompt: null, modele };
  }
  const corps = { model: modele, messages, stream: true, keep_alive: "30m", options: { temperature: 0, num_ctx: NUM_CTX } };
  if (AVEC_REFLEXION.test(modele)) corps.think = false;
  const res = await fetch(`${OLLAMA_URL}/api/chat`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps), signal,
  });
  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);

  // Ollama renvoie une ligne JSON par fragment
  const lecteur = res.body.getReader();
  const decodeur = new TextDecoder();
  let tampon = "", texte = "", jetons_prompt = null;
  for (;;) {
    const { value, done } = await lecteur.read();
    if (done) break;
    tampon += decodeur.decode(value, { stream: true });
    const lignes = tampon.split("\n");
    tampon = lignes.pop();
    for (const l of lignes.filter(Boolean)) {
      const morceau = JSON.parse(l);
      if (morceau.error) throw new Error(morceau.error);
      const t = morceau.message?.content || "";
      if (t) { texte += t; surJeton(t); }
      if (morceau.done) jetons_prompt = morceau.prompt_eval_count ?? null;
    }
  }
  return { texte, ms: Date.now() - t0, jetons_prompt, modele };
}

let _prompts = null;
/** Prompts cliniques partagés avec le front (prompt d'alerte, dossier anonymisé). */
async function prompts() {
  if (!_prompts) _prompts = await charger("ai/prompts.js");
  return _prompts;
}

const REFERENTIEL_BDPM =path.join(__dirname, "..", "..", "data", "bdpm", "referentiel-bdpm.json");

let _pipeline = null;
/** Modules déterministes du pipeline, et référentiel national s'il a été construit (npm run bdpm). */
async function pipeline() {
  if (_pipeline) return _pipeline;
  _pipeline = await charger("nlp/pipeline.js");
  const referentiel = await charger("nlp/referentiel.js");
  if (require("fs").existsSync(REFERENTIEL_BDPM)) {
    referentiel.chargerBdpm(JSON.parse(require("fs").readFileSync(REFERENTIEL_BDPM, "utf8")));
    const i = referentiel.infosBdpm();
    console.log(`[nlp] Base publique des médicaments : ${i.specialites} spécialités (fichiers du ${i.fichiers_du})`);
  } else {
    console.log("[nlp] Base publique des médicaments absente — livret seul (lancer : npm run bdpm)");
  }
  return _pipeline;
}

let _doctor = null;
/** Modules Doctor AI : dossier sourcé, pseudonymes et vérification des réponses. */
async function doctor() {
  if (!_doctor) {
    const [dossier, verification, pseudonymes] = await Promise.all(
      ["ai/dossier.js", "ai/verification.js", "ai/pseudonymes.js"].map(charger));
    _doctor = { ...dossier, ...verification, ...pseudonymes };
  }
  return _doctor;
}

module.exports = { extraire, discuter, streamer, pipeline, prompts, doctor, MODELE, BACKEND, NUM_CTX };
