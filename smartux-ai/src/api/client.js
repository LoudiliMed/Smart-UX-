// ─────────────────────────────────────────────────────────────────────────────
//  API CLIENT
//  Tous les appels HTTP vers le backend Express (server.js).
//  Base vide = même origine (build servi par Express, ou proxy CRA en dev).
//
//  Authentification : access token JWT (15 min) en sessionStorage, refresh
//  token dans un cookie httpOnly. apiFetch() renouvelle le jeton en silence
//  sur un 401, puis signale la fin de session si le renouvellement échoue.
// ─────────────────────────────────────────────────────────────────────────────

export const API_BASE = process.env.REACT_APP_API_URL || "";

// ── Jeton d'accès ─────────────────────────────────────────────────────────────
const TOKEN_KEY = "sillage_jwt";

export const getToken   = ()  => sessionStorage.getItem(TOKEN_KEY);
export const setToken   = (t) => sessionStorage.setItem(TOKEN_KEY, t);
export const clearToken = ()  => sessionStorage.removeItem(TOKEN_KEY);

const authHeader = () => (getToken() ? { Authorization: `Bearer ${getToken()}` } : {});

// ── Fin de session — callback enregistré par le composant racine ─────────────
let _onSessionExpired = null;
export const onSessionExpired = (cb) => { _onSessionExpired = cb; };

/** Renouvelle l'access token grâce au cookie httpOnly refresh_token. */
async function refreshAccessToken() {
  const res = await fetch(`${API_BASE}/api/refresh`, { method: "POST", credentials: "include" });
  if (!res.ok) throw new Error("refresh_failed");
  const { access_token } = await res.json();
  setToken(access_token);
}

/** fetch authentifié : jeton ajouté, renouvellement silencieux sur 401. */
export async function apiFetch(url, options = {}, _isRetry = false) {
  const res = await fetch(url, {
    ...options,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...authHeader(), ...(options.headers || {}) },
  });
  if (res.status === 401 && !_isRetry) {
    try {
      await refreshAccessToken();
      return apiFetch(url, options, true);
    } catch {
      clearToken();
      if (_onSessionExpired) _onSessionExpired();
      const err = new Error("Session expirée — reconnectez-vous");
      err.code = "SESSION_EXPIRED";
      throw err;
    }
  }
  return res;
}

// ── Authentification ──────────────────────────────────────────────────────────
//  Toutes renvoient { user } ou { error } et mémorisent le jeton en cas de succès.

async function connexion(url, corps) {
  try {
    const res = await fetch(`${API_BASE}${url}`, {
      method: "POST",
      credentials: "include",   // reçoit le cookie refresh_token httpOnly
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corps),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { error: data.error || "Erreur d'authentification." };
    setToken(data.access_token);
    return { user: data.user };
  } catch {
    return { error: "Serveur injoignable." };
  }
}

/** Identifiant (nom, prénom ou n° employé) + mot de passe. */
export const authLogin = (login, password) => connexion("/api/auth", { login, password });

/** Visage : le descripteur calculé par la caméra est comparé CÔTÉ SERVEUR. */
export const authVisage = (descriptor) => connexion("/api/auth/visage", { descriptor });

/** Badge RFID simulé (prototype, sans lecteur physique) : le serveur choisit le porteur. */
export const authBadge = () => connexion("/api/login/simulate", {});

/** État du serveur : { backend, modele, badge_simule }, ou null s'il ne répond pas. */
export async function fetchSante() {
  try {
    const res = await fetch(`${API_BASE}/api/health`);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

/** Déconnexion : invalide le refresh token côté serveur et efface le jeton local. */
export async function logout() {
  try {
    await fetch(`${API_BASE}/api/logout`, { method: "POST", credentials: "include" });
  } catch { /* on déconnecte quand même localement */ }
  clearToken();
}

// ── Enrôlement facial (authentifié) ───────────────────────────────────────────
//  Un descripteur = vecteur de 128 valeurs, jamais une image. Les gabarits
//  restent sur le serveur : la liste ne contient que les personnes enrôlées.

/** [{ staff_id, employee_number, nom, enrolled_at }] — vide si non connecté. */
export async function fetchFaceDescriptors() {
  try {
    const res = await apiFetch(`${API_BASE}/api/faces`);
    return res.ok ? res.json() : [];
  } catch {
    return [];
  }
}

/** Enrôle (ou remplace) le visage du soignant connecté ; un admin peut préciser staff_id. */
export async function saveFaceDescriptor({ staff_id, descriptor }) {
  const res = await apiFetch(`${API_BASE}/api/faces`, {
    method: "POST",
    body: JSON.stringify({ staff_id, descriptor }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Enrôlement refusé (${res.status})`);
  }
}

export async function deleteFaceDescriptor(staff_id) {
  await apiFetch(`${API_BASE}/api/faces/${staff_id}`, { method: "DELETE" });
}

// ── Write out — le LLM extrait, le serveur décide ────────────────────────────

async function postNLP(url, body) {
  const res  = await apiFetch(`${API_BASE}${url}`, { method: "POST", body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Serveur ${res.status}`);
    err.status  = res.status;
    err.details = data;
    throw err;
  }
  return data;
}

/**
 * Analyse une phrase, ou une réponse à la question en cours si `etat` et
 * `question` sont fournis. Renvoie ordres, alertes, questions et le nouvel état.
 */
export const analyserNLP = (texte, contexte = {}, etat = null, question = null) =>
  postNLP("/api/nlp/v2", { texte, contexte, etat, question });

/** Cases « à préciser » remplies directement : [{index, champ, texte}] — sans appel au modèle. */
export const completerNLP = (etat, saisies, contexte = {}) =>
  postNLP("/api/nlp/v2", { etat, saisies, contexte });

/** Analyse IA du dossier pour l'ordonnance en cours (alertes complémentaires, non bloquantes). */
export const analyseIA = (etat, contexte = {}) =>
  postNLP("/api/nlp/v2/analyse-ia", { etat, contexte });

/** Valide le récapitulatif : le serveur recontrôle tout puis enregistre les lignes. */
export const validerNLP = (etat, contexte = {}, confirmer_alertes = false) =>
  postNLP("/api/nlp/v2/valider", { etat, contexte, confirmer_alertes });

// ── Dossiers, médicaments, journal ────────────────────────────────────────────

async function lireJSON(url) {
  const res  = await apiFetch(`${API_BASE}${url}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}

/** Liste des patients. Allergies et groupe sanguin absents si le niveau d'accès ne les permet pas. */
export const fetchPatients = () => lireJSON("/api/patients");

/** { patient, observations, constantes, imagerie } — null pour une partie non autorisée. */
export const fetchDossier = (id) => lireJSON(`/api/patients/${encodeURIComponent(id)}`);

export const fetchMedicaments = () => lireJSON("/api/medicaments");

/** Journal des accès (administrateur), le plus récent d'abord. */
export const fetchJournal = (limite = 50) => lireJSON(`/api/journal?limite=${limite}`);

// ── Prescriptions ─────────────────────────────────────────────────────────────

export async function fetchPrescriptions() {
  const res = await apiFetch(`${API_BASE}/api/prescriptions`);
  if (!res.ok) throw new Error(`Erreur ${res.status}`);
  return res.json();
}

export async function savePrescription(rx) {
  const res = await apiFetch(`${API_BASE}/api/prescriptions`, { method: "POST", body: JSON.stringify(rx) });
  if (!res.ok) throw new Error(`Erreur ${res.status}`);
}

/** Champs modifiables : is_validated, is_cancelled, validated_at, echeance, priorite, notes. */
export async function patchPrescription(id, changes) {
  const res = await apiFetch(`${API_BASE}/api/prescriptions/${id}`, { method: "PATCH", body: JSON.stringify(changes) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Erreur ${res.status}`);
}
