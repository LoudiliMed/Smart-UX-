require("dotenv").config();
const express      = require("express");
const cors         = require("cors");
const Database     = require("better-sqlite3");
const path         = require("path");
const jwt          = require("jsonwebtoken");
const cookieParser = require("cookie-parser");
const crypto       = require("crypto");
const { createAdapter } = require("./server/adapters");
const nlpV2        = require("./server/nlp/extraction");
const { aDroit, exiger }  = require("./server/droits");
const { creerJournal }    = require("./server/journal");
const { creerLimiteur }   = require("./server/limiteur");

// ─── Personnel (sans mot de passe — source de vérité des réponses d'authentification)
const STAFF_LOOKUP = [
  { staff_id:1,  employee_number:"EMP-001", title:"Dr",  last_name:"Martin",    first_name:"Sophie",   role_label:"Médecin",                         access_level:4, dept:"Cardiologie",           specialty:"Cardiologie",            biometric_enrolled:1 },
  { staff_id:2,  employee_number:"EMP-002", title:"Pr",  last_name:"Dubois",    first_name:"Laurent",  role_label:"Médecin",                         access_level:4, dept:"Neurologie",            specialty:"Neurologie",             biometric_enrolled:1 },
  { staff_id:3,  employee_number:"EMP-003", title:"Dr",  last_name:"Bernard",   first_name:"Isabelle", role_label:"Chirurgien",                      access_level:4, dept:"Chirurgie Générale",    specialty:"Chirurgie Digestive",    biometric_enrolled:1 },
  { staff_id:4,  employee_number:"EMP-004", title:"Dr",  last_name:"Leroy",     first_name:"Karim",    role_label:"Anesthésiste-Réanimateur",        access_level:4, dept:"Réanimation",           specialty:"Anesthésie-Réanimation", biometric_enrolled:1 },
  { staff_id:5,  employee_number:"EMP-005", title:"",    last_name:"Moreau",    first_name:"Céline",   role_label:"Cadre de Santé",                  access_level:3, dept:"Cardiologie",           specialty:null,                     biometric_enrolled:1 },
  { staff_id:6,  employee_number:"EMP-006", title:"IDE", last_name:"Simon",     first_name:"Pierre",   role_label:"Infirmier(e) Diplômé(e) d'État",  access_level:3, dept:"Urgences",              specialty:null,                     biometric_enrolled:0 },
  { staff_id:7,  employee_number:"EMP-007", title:"AS",  last_name:"Laurent",   first_name:"Nadia",    role_label:"Aide-Soignant(e)",                access_level:2, dept:"Chirurgie Orthopédique",specialty:null,                     biometric_enrolled:0 },
  { staff_id:8,  employee_number:"EMP-008", title:"Dr",  last_name:"Rousseau",  first_name:"Marc",     role_label:"Biologiste Médical",              access_level:4, dept:"Laboratoire",           specialty:"Biologie Médicale",      biometric_enrolled:1 },
  { staff_id:9,  employee_number:"EMP-009", title:"Dr",  last_name:"Petit",     first_name:"Amina",    role_label:"Radiologue",                      access_level:4, dept:"Radiologie",            specialty:"Radiologie",             biometric_enrolled:1 },
  { staff_id:10, employee_number:"EMP-010", title:"",    last_name:"Garcia",    first_name:"Julien",   role_label:"Stagiaire / Interne",             access_level:2, dept:"Neurologie",            specialty:"Interne Neurologie",     biometric_enrolled:0 },
  { staff_id:11, employee_number:"EMP-011", title:"",    last_name:"Fontaine",  first_name:"Léa",      role_label:"Sage-Femme",                      access_level:4, dept:"Maternité",             specialty:"Obstétrique",            biometric_enrolled:1 },
  { staff_id:12, employee_number:"EMP-012", title:"",    last_name:"Renard",    first_name:"Thomas",   role_label:"Pharmacien",                      access_level:3, dept:"Pharmacie",             specialty:"Pharmacie Clinique",     biometric_enrolled:0 },
  { staff_id:13, employee_number:"EMP-013", title:"",    last_name:"Chevalier", first_name:"Marie",    role_label:"Secrétaire Médicale",             access_level:2, dept:"Administration",        specialty:null,                     biometric_enrolled:0 },
  { staff_id:14, employee_number:"EMP-014", title:"",    last_name:"Bonnet",    first_name:"Paul",     role_label:"Agent d'Accueil",                 access_level:1, dept:"Administration",        specialty:null,                     biometric_enrolled:0 },
  { staff_id:15, employee_number:"EMP-015", title:"",    last_name:"Dupont",    first_name:"Hélène",   role_label:"Administrateur Système",          access_level:5, dept:"Administration",        specialty:null,                     biometric_enrolled:1 },
  { staff_id:16, employee_number:"EMP-ADM", title:"",    last_name:"",          first_name:"Admin",    role_label:"Super Administrateur",            access_level:5, dept:"Administration Système",specialty:"Gestion des accès",      biometric_enrolled:1 },
];

// Mots de passe par défaut, hachés (scrypt) au premier démarrage puis stockés en base
const DEFAULT_CREDENTIALS = [
  { staff_id:1,  password:"sophie2024"  }, { staff_id:2,  password:"laurent2024" },
  { staff_id:3,  password:"isa2024"     }, { staff_id:4,  password:"karim2024"   },
  { staff_id:5,  password:"celine2024"  }, { staff_id:6,  password:"pierre2024"  },
  { staff_id:7,  password:"nadia2024"   }, { staff_id:8,  password:"marc2024"    },
  { staff_id:9,  password:"amina2024"   }, { staff_id:10, password:"julien2024"  },
  { staff_id:11, password:"lea2024"     }, { staff_id:12, password:"thomas2024"  },
  { staff_id:13, password:"marie2024"   }, { staff_id:14, password:"paul2024"    },
  { staff_id:15, password:"helene2024"  }, { staff_id:16, password:"admin"       },
];

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  return `${salt}:${crypto.scryptSync(password, salt, 64).toString("hex")}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(":");
  const calcule = crypto.scryptSync(password, salt, 64);
  return crypto.timingSafeEqual(calcule, Buffer.from(hash, "hex"));   // comparaison à temps constant
}

const PORT    = Number(process.env.PORT) || 3001;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, "sillage.db");
const sihAdapter = createAdapter();

const EN_PRODUCTION = process.env.NODE_ENV === "production";

const app = express();
// Render place un proxy devant le serveur : sans cela, tous les visiteurs auraient la même adresse
if (EN_PRODUCTION) app.set("trust proxy", 1);

// ─── CORS — en développement le front passe par le proxy CRA (même origine) ───
//  credentials requis pour le cookie httpOnly du refresh token
app.use(cors({ origin: process.env.CORS_ORIGIN || "http://localhost:3000", credentials: true }));
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

// ─── JWT ──────────────────────────────────────────────────────────────────────
//  Sans JWT_SECRET en production, un secret aléatoire est tiré au démarrage : le
//  secret de développement est public (dépôt), n'importe qui pourrait forger un jeton.
const SECRET_CHOISI      = process.env.JWT_SECRET && process.env.JWT_SECRET !== "change-me" ? process.env.JWT_SECRET : null;
const JWT_SECRET         = SECRET_CHOISI
  || (EN_PRODUCTION ? crypto.randomBytes(48).toString("hex") : "sillage-dev-secret-2026");
const ACCESS_TOKEN_TTL   = "15m";   // access token : 15 minutes
const REFRESH_TOKEN_DAYS = 7;       // refresh token : 7 jours, opaque (aléatoire, haché en base)
if (EN_PRODUCTION && !SECRET_CHOISI) {
  console.warn("⚠ JWT_SECRET absent en production : secret temporaire, les sessions seront perdues au redémarrage.");
}

const hashToken = (t) => crypto.createHash("sha256").update(t).digest("hex");
const randToken = () => crypto.randomBytes(64).toString("hex");
const expiresAt = (days) => new Date(Date.now() + days * 86400_000).toISOString();

// Cookie du refresh token — httpOnly + SameSite=Strict contre XSS et CSRF
const REFRESH_COOKIE_OPTS = {
  httpOnly: true,
  sameSite: "strict",
  secure:   EN_PRODUCTION,
  path:     "/api",
  maxAge:   REFRESH_TOKEN_DAYS * 86400_000,
};

function verifyToken(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth?.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Non authentifié — token manquant" });
  }
  try {
    req.user = jwt.verify(auth.slice(7), JWT_SECRET);
    next();
  } catch (e) {
    return res.status(401).json({ error: e.name === "TokenExpiredError" ? "Session expirée — reconnectez-vous" : "Token invalide" });
  }
}

/** Émet un access token (body) et un refresh token (cookie httpOnly, haché en base). */
function issueTokens(user, res) {
  const access_token = jwt.sign(
    { staff_id: user.staff_id, access_level: user.access_level, employee_number: user.employee_number },
    JWT_SECRET,
    { expiresIn: ACCESS_TOKEN_TTL },
  );
  const refresh_token = randToken();
  db.prepare("INSERT INTO refresh_tokens (token_hash, staff_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
    .run(hashToken(refresh_token), user.staff_id, expiresAt(REFRESH_TOKEN_DAYS), new Date().toISOString());
  res.cookie("refresh_token", refresh_token, REFRESH_COOKIE_OPTS);
  return res.json({ access_token, user });
}

// ─── Base de données SQLite ───────────────────────────────────────────────────
const db = new Database(DB_PATH);

db.exec(`
  CREATE TABLE IF NOT EXISTS refresh_tokens (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    token_hash TEXT    NOT NULL UNIQUE,
    staff_id   INTEGER NOT NULL,
    expires_at TEXT    NOT NULL,
    created_at TEXT    NOT NULL
  );

  CREATE TABLE IF NOT EXISTS prescriptions (
    prescription_id   INTEGER PRIMARY KEY,
    patient_id        INTEGER,
    patient_name_free TEXT,
    medicament_id     INTEGER,
    drug_name_free    TEXT,
    dosage            TEXT,
    form              TEXT,
    route             TEXT,
    frequency         TEXT,
    indication        TEXT,
    diagnostic        TEXT,
    service           TEXT,
    chambre           TEXT,
    priorite          TEXT,
    allergie_signalee TEXT,
    action            TEXT,
    examen            TEXT,
    notes             TEXT,
    nlp_raw_text      TEXT,
    nlp_extracted_json TEXT,
    nlp_confidence    TEXT,
    nlp_fields_auto   TEXT,
    is_validated      INTEGER DEFAULT 0,
    is_cancelled      INTEGER DEFAULT 0,
    validated_at      TEXT,
    source            TEXT,
    created_at        TEXT,
    fois_par_jour     INTEGER,
    nb_jours          INTEGER,
    echeance          TEXT,
    indication_clinique TEXT,
    urgence           TEXT,
    prescripteur_id   INTEGER
  );

  CREATE TABLE IF NOT EXISTS staff_credentials (
    staff_id      INTEGER PRIMARY KEY,
    password_hash TEXT NOT NULL
  );

  -- Empreintes faciales : embedding de 128 valeurs calculé par face-api.js, aucune image
  CREATE TABLE IF NOT EXISTS face_descriptors (
    staff_id        INTEGER PRIMARY KEY,
    employee_number TEXT,
    descriptor_json TEXT NOT NULL,
    enrolled_at     TEXT
  );
`);

// Journal des accès (table access_log)
const { tracer, lire: lireJournal } = creerJournal(db);

// Migration des bases existantes : colonnes ajoutées au fil du projet
const colonnes = new Set(db.prepare("PRAGMA table_info(prescriptions)").all().map((c) => c.name));
for (const [nom, type] of [
  ["fois_par_jour", "INTEGER"], ["nb_jours", "INTEGER"], ["echeance", "TEXT"],
  ["indication_clinique", "TEXT"], ["urgence", "TEXT"], ["prescripteur_id", "INTEGER"],
]) {
  if (!colonnes.has(nom)) db.exec(`ALTER TABLE prescriptions ADD COLUMN ${nom} ${type}`);
}

// Mots de passe hachés au premier démarrage — le clair ne quitte jamais le serveur
if (db.prepare("SELECT COUNT(*) AS n FROM staff_credentials").get().n === 0) {
  const inserer = db.prepare("INSERT INTO staff_credentials (staff_id, password_hash) VALUES (?, ?)");
  for (const { staff_id, password } of DEFAULT_CREDENTIALS) inserer.run(staff_id, hashPassword(password));
  console.log("staff_credentials : mots de passe hachés initialisés.");
}

// ─── Authentification ─────────────────────────────────────────────────────────

const trouverSoignant = (login) => {
  const q = String(login || "").trim().toLowerCase();
  return STAFF_LOOKUP.find((u) =>
    u.last_name.toLowerCase() === q || u.employee_number.toLowerCase() === q || u.first_name.toLowerCase() === q);
};

/** Personne concernée par la connexion, pour le journal (échecs compris). */
const noterSoignant = (req, staff, methode) => { req.journal = { staff_id: staff?.staff_id ?? null, cible: methode }; };

// Limite des essais : 5 échecs par compte et par adresse, 30 par adresse (15 min)
const essaisCompte  = creerLimiteur({ essais: 5 });
const essaisAdresse = creerLimiteur({ essais: 30 });

const refuserSiBloque = (res, ...attentes) => {
  const attente = Math.max(...attentes);
  if (!attente) return false;
  res.set("Retry-After", String(attente));
  res.status(429).json({ error: `Trop d'essais. Réessayez dans ${Math.ceil(attente / 60)} min.` });
  return true;
};

// POST /api/auth — mot de passe (alias historique : /api/login)
function connexionMotDePasse(req, res) {
  const { login, password } = req.body;
  if (typeof login !== "string" || typeof password !== "string" || !login || !password) {
    return res.status(400).json({ error: "Identifiants manquants." });
  }
  const staff = trouverSoignant(login);
  noterSoignant(req, staff, "mot de passe");
  const cle = `${req.ip}|${staff ? staff.staff_id : login.trim().toLowerCase().slice(0, 60)}`;
  if (refuserSiBloque(res, essaisCompte.attente(cle), essaisAdresse.attente(req.ip))) return undefined;
  const cred = staff && db.prepare("SELECT password_hash FROM staff_credentials WHERE staff_id = ?").get(staff.staff_id);
  if (!cred || !verifyPassword(password, cred.password_hash)) {
    essaisCompte.echec(cle);
    essaisAdresse.echec(req.ip);
    return res.status(401).json({ error: "Identifiant ou mot de passe incorrect." });
  }
  essaisCompte.succes(cle);
  return issueTokens(staff, res);
}
app.post("/api/auth", tracer("CONNEXION"), connexionMotDePasse);
app.post("/api/login", tracer("CONNEXION"), connexionMotDePasse);

// POST /api/auth/visage — reconnaissance faciale décidée CÔTÉ SERVEUR : le
// navigateur envoie le descripteur calculé par la caméra ; les gabarits enrôlés
// ne quittent jamais le serveur.
const SEUIL_VISAGE = 0.55;   // distance euclidienne (face-api.js recommande 0,6 ; resserré)
app.post("/api/auth/visage", tracer("CONNEXION"), (req, res) => {
  const { descriptor } = req.body;
  noterSoignant(req, null, "visage");
  if (refuserSiBloque(res, essaisAdresse.attente(req.ip))) return undefined;
  if (!Array.isArray(descriptor) || descriptor.length !== 128 || !descriptor.every(Number.isFinite)) {
    return res.status(400).json({ error: "Descripteur facial invalide (128 valeurs attendues)." });
  }
  let meilleur = null;
  for (const r of db.prepare("SELECT staff_id, descriptor_json FROM face_descriptors").all()) {
    const ref = JSON.parse(r.descriptor_json);
    const d = Math.sqrt(ref.reduce((s, v, i) => s + (v - descriptor[i]) ** 2, 0));
    if (!meilleur || d < meilleur.d) meilleur = { staff_id: r.staff_id, d };
  }
  if (!meilleur || meilleur.d >= SEUIL_VISAGE) {
    essaisAdresse.echec(req.ip);
    return res.status(401).json({ error: "Identité non reconnue — accès refusé." });
  }
  const staff = STAFF_LOOKUP.find((s) => s.staff_id === meilleur.staff_id);
  if (!staff) return res.status(401).json({ error: "Visage reconnu mais employé introuvable dans la base." });
  noterSoignant(req, staff, "visage");
  return issueTokens(staff, res);
});

// POST /api/login/simulate — lecture de badge simulée (prototype sans lecteur RFID).
//  Il ouvre une session SANS mot de passe : éteint en production, sauf BADGE_SIMULE=1.
//  Le porteur est toujours le même médecin de démonstration : le navigateur ne le choisit pas.
const BADGE_SIMULE  = process.env.BADGE_SIMULE ? process.env.BADGE_SIMULE === "1" : !EN_PRODUCTION;
const PORTEUR_BADGE = 1;
app.post("/api/login/simulate", tracer("CONNEXION"), (req, res) => {
  noterSoignant(req, null, "badge simulé");
  if (!BADGE_SIMULE) return res.status(403).json({ error: "Badge simulé désactivé sur ce site." });
  const staff = STAFF_LOOKUP.find((s) => s.staff_id === PORTEUR_BADGE);
  noterSoignant(req, staff, "badge simulé");
  return issueTokens(staff, res);
});

// POST /api/refresh — échange le cookie httpOnly contre un nouvel access token (rotation)
app.post("/api/refresh", (req, res) => {
  const token = req.cookies?.refresh_token;
  if (!token) return res.status(401).json({ error: "Refresh token manquant" });
  const hash = hashToken(token);
  const row = db.prepare("SELECT * FROM refresh_tokens WHERE token_hash = ?").get(hash);
  if (!row) return res.status(401).json({ error: "Refresh token invalide" });
  db.prepare("DELETE FROM refresh_tokens WHERE token_hash = ?").run(hash);
  if (new Date(row.expires_at) < new Date()) {
    res.clearCookie("refresh_token", { path: "/api" });
    return res.status(401).json({ error: "Refresh token expiré — reconnectez-vous" });
  }
  const staff = STAFF_LOOKUP.find((s) => s.staff_id === row.staff_id);
  if (!staff) return res.status(401).json({ error: "Utilisateur introuvable" });
  return issueTokens(staff, res);
});

// POST /api/logout — invalide le refresh token côté serveur
app.post("/api/logout", tracer("DECONNEXION"), (req, res) => {
  const token = req.cookies?.refresh_token;
  if (token) {
    const session = db.prepare("SELECT staff_id FROM refresh_tokens WHERE token_hash = ?").get(hashToken(token));
    req.journal = { staff_id: session?.staff_id ?? null };
    db.prepare("DELETE FROM refresh_tokens WHERE token_hash = ?").run(hashToken(token));
  }
  res.clearCookie("refresh_token", { path: "/api" });
  res.json({ success: true });
});

// ─── Enrôlement facial (authentifié) ─────────────────────────────────────────
//  Chacun enrôle son propre visage ; un administrateur (niveau 5) peut gérer
//  ceux des autres. La liste ne renvoie jamais les descripteurs.
const nomSoignant = (id) => {
  const s = STAFF_LOOKUP.find((x) => x.staff_id === id);
  return s ? [s.title, s.first_name, s.last_name].filter(Boolean).join(" ") : null;
};
const peutGererVisage = (req, staffId) => req.user.staff_id === staffId || req.user.access_level >= 5;

app.get("/api/faces", verifyToken, (req, res) => {
  const enroles = db.prepare("SELECT staff_id, employee_number, enrolled_at FROM face_descriptors").all();
  res.json(enroles.map((f) => ({ ...f, nom: nomSoignant(f.staff_id) })));
});

app.post("/api/faces", verifyToken, tracer("ENROLEMENT_VISAGE"), (req, res) => {
  const { descriptor } = req.body;
  const staff_id = Number.isInteger(req.body.staff_id) ? req.body.staff_id : req.user.staff_id;
  req.journal = { cible: `soignant ${staff_id}` };
  if (!peutGererVisage(req, staff_id)) return res.status(403).json({ error: "Vous ne pouvez enrôler que votre propre visage." });
  if (!Array.isArray(descriptor) || descriptor.length !== 128 || !descriptor.every(Number.isFinite)) {
    return res.status(400).json({ error: "descriptor (128 valeurs) requis" });
  }
  const staff = STAFF_LOOKUP.find((s) => s.staff_id === staff_id);
  db.prepare(`
    INSERT OR REPLACE INTO face_descriptors (staff_id, employee_number, descriptor_json, enrolled_at)
    VALUES (?, ?, ?, ?)
  `).run(staff_id, staff?.employee_number ?? null, JSON.stringify(descriptor), new Date().toISOString());
  res.json({ success: true });
});

app.delete("/api/faces/:staffId", verifyToken, tracer("SUPPRESSION_VISAGE"), (req, res) => {
  const staff_id = Number(req.params.staffId);
  req.journal = { cible: `soignant ${staff_id}` };
  if (!peutGererVisage(req, staff_id)) return res.status(403).json({ error: "Action réservée à l'intéressé ou à un administrateur." });
  db.prepare("DELETE FROM face_descriptors WHERE staff_id = ?").run(staff_id);
  res.json({ success: true });
});

// ─── Prescriptions ────────────────────────────────────────────────────────────

/** Prescripteur affiché sur l'ordonnance : le navigateur n'a pas la liste du personnel. */
const prescripteurDe = (id) => {
  const s = STAFF_LOOKUP.find((x) => x.staff_id === id);
  if (!s) return null;
  const { title, first_name, last_name, role_label, specialty, dept, employee_number } = s;
  return { title, first_name, last_name, role_label, specialty, dept, employee_number };
};

app.get("/api/prescriptions", verifyToken, tracer("LECTURE_PRESCRIPTIONS"), exiger("PAT_VIEW_MEDS"), (req, res) => {
  const rows = db.prepare("SELECT * FROM prescriptions ORDER BY created_at DESC").all();
  res.json(rows.map((r) => ({
    ...r, is_validated: !!r.is_validated, is_cancelled: !!r.is_cancelled, prescripteur: prescripteurDe(r.prescripteur_id),
  })));
});

const COLONNES_PRESCRIPTION = [
  "prescription_id", "patient_id", "patient_name_free", "medicament_id", "drug_name_free",
  "dosage", "form", "route", "frequency", "indication", "diagnostic", "service", "chambre",
  "priorite", "allergie_signalee", "action", "examen", "notes", "nlp_raw_text",
  "nlp_extracted_json", "nlp_confidence", "nlp_fields_auto", "is_validated",
  "is_cancelled", "validated_at", "source", "created_at",
  "fois_par_jour", "nb_jours", "echeance", "indication_clinique", "urgence", "prescripteur_id",
];
const INSERT_PRESCRIPTION = db.prepare(
  `INSERT INTO prescriptions (${COLONNES_PRESCRIPTION.join(", ")})
   VALUES (${COLONNES_PRESCRIPTION.map((c) => `@${c}`).join(", ")})`,
);

// Le prescripteur vient toujours du jeton, jamais du corps de la requête
const insererPrescription = (rx, prescripteurId) => INSERT_PRESCRIPTION.run({
  ...Object.fromEntries(COLONNES_PRESCRIPTION.map((c) => [c, rx[c] ?? null])),
  is_validated: rx.is_validated ? 1 : 0,
  is_cancelled: rx.is_cancelled ? 1 : 0,
  prescripteur_id: prescripteurId ?? null,
});

// Création directe (hors Write out) : réservée aux prescripteurs. Le numéro et la date
// viennent du serveur, et la ligne est toujours « à valider ».
app.post("/api/prescriptions", verifyToken, tracer("CREATION_PRESCRIPTION"), exiger("PAT_PRESCRIBE"), (req, res) => {
  const prescription_id = Date.now() * 10;
  req.journal = { patient_id: req.body.patient_id, cible: `prescription ${prescription_id}` };
  insererPrescription({
    ...req.body, prescription_id, created_at: new Date().toISOString(),
    is_validated: false, is_cancelled: false, validated_at: null,
  }, req.user.staff_id);
  res.json({ success: true, prescription_id });
});

// PATCH — liste blanche : les noms de colonnes ne viennent plus du client
// Marquer un acte comme fait : équipe soignante (niveau 3). Annuler ou changer l'ordre : prescripteur (niveau 4).
const DROIT_PAR_CHAMP = {
  is_validated: "PAT_EDIT_CLINICAL", validated_at: "PAT_EDIT_CLINICAL",
  is_cancelled: "PAT_PRESCRIBE", echeance: "PAT_PRESCRIBE", priorite: "PAT_PRESCRIBE", notes: "PAT_PRESCRIBE",
};
const MODIFIABLES = Object.keys(DROIT_PAR_CHAMP);
app.patch("/api/prescriptions/:id", verifyToken, tracer("MODIFICATION_PRESCRIPTION"), async (req, res) => {
  const champs = Object.keys(req.body).filter((k) => MODIFIABLES.includes(k));
  const ligne = db.prepare("SELECT patient_id FROM prescriptions WHERE prescription_id = ?").get(Number(req.params.id));
  req.journal = { patient_id: ligne?.patient_id, cible: `prescription ${req.params.id} : ${champs.join(", ") || "aucun champ"}` };
  for (const c of champs) {
    if (!(await aDroit(req, DROIT_PAR_CHAMP[c]))) return res.status(403).json({ error: `Droit insuffisant pour modifier « ${c} ».` });
  }
  if (!champs.length) return res.status(400).json({ error: `Champs modifiables : ${MODIFIABLES.join(", ")}` });
  if (!ligne) return res.status(404).json({ error: "Prescription introuvable." });
  const valeurs = Object.fromEntries(champs.map((k) => [k,
    ["is_validated", "is_cancelled"].includes(k) ? (req.body[k] ? 1 : 0) : req.body[k]]));
  db.prepare(`UPDATE prescriptions SET ${champs.map((k) => `${k} = @${k}`).join(", ")} WHERE prescription_id = @id`)
    .run({ ...valeurs, id: Number(req.params.id) });
  res.json({ success: true });
});

// ─── Write out — le LLM extrait, le code décide ───────────────────────────────
//  POST /api/nlp/v2         { texte, contexte:{patient_id}, etat?, question? }
//    · sans état   : nouvelle phrase (filtre d'intention, extraction, analyse)
//    · avec état   : réponse à une question (lue par règles, LLM seulement si besoin)
//  POST /api/nlp/v2/valider { etat, contexte, confirmer_alertes }
//    · recalcule tout côté serveur, refuse un ordre incomplet ou une alerte
//      critique non confirmée, puis enregistre les lignes.
const prescriptionsActives = () => db.prepare("SELECT * FROM prescriptions WHERE is_cancelled = 0").all();

app.post("/api/nlp/v2", verifyToken, tracer("WRITE_OUT_ANALYSE"), exiger("PAT_VIEW_CLINICAL"), async (req, res) => {
  try {
    const { texte, contexte = {}, etat, question, saisies } = req.body;
    const P = await nlpV2.pipeline();

    // Cases « à préciser » remplies directement sur l'ordonnance : pas de modèle
    if (etat?.ordres && Array.isArray(saisies)) {
      const { etat: complete, erreurs } = P.appliquerSaisies(etat, saisies);
      const resultat = P.analyser(complete, contexte, prescriptionsActives());
      return res.json({ ...resultat, erreurs_saisie: erreurs, meta: { modele: nlpV2.MODELE, extraction_ms: null } });
    }

    if (!texte?.trim()) return res.status(400).json({ error: "Texte vide" });
    let nouvelEtat;
    let extraction_ms = null;

    if (etat && question) {
      nouvelEtat = P.appliquerReponseSimple(etat, question, texte);
      if (!nouvelEtat) {
        const r = await nlpV2.extraire(texte, { contexte: `Réponse à la question : « ${question.texte} »` });
        extraction_ms = r.ms;
        nouvelEtat = P.appliquerReponseExtraite(etat, question, texte, r.extraction);
      }
    } else {
      // Couche primaire : salutation, question, saisie vide → réponse immédiate, sans LLM
      const evident = P.prefiltrer(texte);
      if (evident) return res.json({ vide: true, filtre: P.reponseFiltre(evident.type, evident), meta: { extraction_ms: 0 } });
      const r = await nlpV2.extraire(texte);
      extraction_ms = r.ms;
      nouvelEtat = P.nouvelEtat(texte, r.extraction);
    }

    const resultat = P.analyser(nouvelEtat, contexte, prescriptionsActives());
    req.journal = { patient_id: resultat.patient?.patient?.patient_id };
    // Pas d'ordre ancré dans la phrase : le code tranche selon l'intention détectée
    const filtre = etat ? null : P.decider(resultat, nouvelEtat.intention);
    res.json({ ...resultat, ...(filtre && { filtre }), meta: { modele: nlpV2.MODELE, extraction_ms } });
  } catch (e) {
    console.error("[nlp/v2]", e.message);
    res.status(502).json({ error: e.message });
  }
});

// Analyse IA du dossier — complément non bloquant des règles : le LLM relit le
// dossier anonymisé (H-{id}) et l'ordonnance pour signaler ce que les règles ne
// voient pas (grossesse, insuffisance rénale évoquée dans une note, âge…).
app.post("/api/nlp/v2/analyse-ia", verifyToken, tracer("WRITE_OUT_ANALYSE_IA"), exiger("PAT_VIEW_CLINICAL"), async (req, res) => {
  try {
    const { etat, contexte = {} } = req.body;
    if (!etat?.ordres) return res.status(400).json({ error: "État manquant" });
    const P = await nlpV2.pipeline();
    const { SYSTEM_PROMPT_ALERT, buildDossierContext, parseAlertBlocks } = await nlpV2.prompts();

    const actifs = prescriptionsActives();
    const r = P.analyser(etat, contexte, actifs);
    const medicaments = r.ordres.filter((o) => ["prescrire", "modifier", "arreter"].includes(o.type));
    if (r.patient.statut !== "ok" || !medicaments.length) return res.json({ alertes: [], ignoree: true });

    const patient = r.patient.patient;
    req.journal = { patient_id: patient.patient_id };
    const dossier = buildDossierContext(patient, actifs.filter((rx) => rx.patient_id === patient.patient_id));
    const dejaSignale = r.alertes.filter((a) => a.gravite !== "INFO").map((a) => `- ${a.message}`).join("\n");
    const message =
      `Ordonnance proposée :\n${medicaments.map((o) => `- ${o.phrase}`).join("\n")}\n\n` +
      (dejaSignale ? `Déjà signalé par le moteur de règles (NE PAS répéter) :\n${dejaSignale}\n\n` : "") +
      "Signale uniquement les risques supplémentaires propres à CE patient (terrain, grossesse, fonction rénale, âge, poids, notes cliniques).\n\n" +
      // Format court : la réponse arrive en ~3 s au lieu de 10-13 s
      "Format court : 2 alertes AU MAXIMUM, les plus importantes, chacune en UNE phrase de 20 mots au plus, sans explication. " +
      "N'invente aucun fait absent du dossier. S'il n'y a rien d'important, réponds seulement : Aucune alerte.";

    const { texte, ms, modele } = await nlpV2.discuter(
      `${SYSTEM_PROMPT_ALERT}\n\n=== DOSSIER PATIENT ===\n${dossier}`, message, { maxJetons: 140 });
    // Complément non bloquant : le modèle ne peut pas imposer une alerte critique
    // (il en surclasse au format court). Le blocage reste réservé aux règles.
    const alertes = parseAlertBlocks(texte).slice(0, 2).map((a, i) => ({
      id: `IA-${i}`, ...a, gravite: a.gravite === "CRITIQUE" ? "MODERE" : a.gravite,
    }));
    res.json({ alertes, modele, ms });
  } catch (e) {
    console.error("[nlp/v2/analyse-ia]", e.message);
    res.status(502).json({ error: e.message });
  }
});

app.post("/api/nlp/v2/valider", verifyToken, tracer("WRITE_OUT_VALIDATION"), exiger("PAT_VIEW_CLINICAL"), async (req, res) => {
  const { etat, contexte = {}, confirmer_alertes = false } = req.body;
  if (!etat?.ordres) return res.status(400).json({ error: "État manquant" });
  const P = await nlpV2.pipeline();
  const resultat = P.analyser(etat, contexte, prescriptionsActives());
  req.journal = { patient_id: resultat.patient?.patient?.patient_id };

  // Prescrire, modifier ou arrêter un traitement exige le droit de prescription (niveau 4)
  const prescrit = resultat.ordres.some((o) => ["prescrire", "modifier", "arreter"].includes(o.type));
  if (prescrit && !(await aDroit(req, "PAT_PRESCRIBE"))) return res.status(403).json({ error: "Droit de prescription requis" });
  if (!resultat.pret) return res.status(409).json({ error: "Ordre incomplet", questions: resultat.questions });
  if (resultat.bloquant && !confirmer_alertes) {
    return res.status(409).json({ error: "Alerte critique non confirmée", alertes: resultat.alertes.filter((a) => a.gravite === "CRITIQUE") });
  }

  const base = Date.now() * 10;
  const lignes = P.lignesPrescription(resultat)
    .map((l, i) => ({ ...l, prescription_id: base + i, prescripteur_id: req.user.staff_id }));
  db.transaction((rows) => rows.forEach((r) => insererPrescription(r, req.user.staff_id)))(lignes);
  req.journal.cible = `prescriptions ${lignes.map((l) => l.prescription_id).join(", ")}`;
  res.json({ lignes: lignes.map((l) => ({ ...l, prescripteur: prescripteurDe(l.prescripteur_id) })) });
});

// ─── Doctor AI — dossier complet, sourcé, vérifié ─────────────────────────────
//  POST /api/doctor-ai { question, historique:[{role, texte}], focus_patient_id }
//  Flux SSE d'objets JSON : { t } fragment, puis { fin, sources, verification, meta }
//  ou { erreur }. Le contexte (tous les patients, filtré par les droits) est
//  construit ici : le navigateur n'envoie que la question.
app.post("/api/doctor-ai", verifyToken, tracer("DOCTOR_AI"), async (req, res) => {
  const { question, historique = [], focus_patient_id = null } = req.body;
  if (!question?.trim()) return res.status(400).json({ error: "Question vide" });
  req.journal = { patient_id: focus_patient_id };

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();
  const envoyer = (objet) => res.write(`data: ${JSON.stringify(objet)}\n\n`);
  const abandon = new AbortController();
  res.on("close", () => { if (!res.writableFinished) abandon.abort(); });   // onglet fermé : on arrête le modèle

  try {
    const D = await nlpV2.doctor();
    const { promptDoctorAI } = await nlpV2.prompts();
    const soignant = STAFF_LOOKUP.find((s) => s.staff_id === req.user.staff_id) || { access_level: req.user.access_level };
    // Modèle hors de l'établissement : dossier, question et historique parlent tous de « H-{id} » ;
    // les noms sont remis dans la réponse, ici, avant l'envoi au navigateur.
    const externe   = nlpV2.BACKEND === "groq";
    const versModele  = externe ? D.pseudonymiser : (t) => t;
    const versSoignant = (t) => (externe ? D.restituer(D.normaliserTypographie(t)) : D.normaliserTypographie(t));
    const { texte: dossier, sources } = D.construireDossier({
      prescriptions: db.prepare("SELECT * FROM prescriptions ORDER BY created_at").all(),
      niveau: req.user.access_level,
      pseudonymiser: externe,
      focus: focus_patient_id,
      question,
    });
    const messages = [
      { role: "system", content: `${promptDoctorAI(soignant)}\n\n=== DOSSIER ===\n${dossier}` },
      ...historique.slice(-6).map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: versModele(String(m.texte).slice(0, 2000)) })),
      { role: "user", content: versModele(question) },
    ];
    // Sans droit clinique, la réponse est relue avant l'affichage : le modèle peut inventer
    // une allergie qui ne figure même pas dans le dossier qu'il a reçu.
    const clinique = D.permissionsDe(req.user.access_level).clinique;
    const r = await nlpV2.streamer(messages, (t) => { if (clinique) envoyer({ t: versSoignant(t) }); }, { signal: abandon.signal });
    if (!clinique) {
      r.texte = D.protegerSansDroit(r.texte);
      envoyer({ t: versSoignant(r.texte) });
    }
    const v = D.verifierReponse(r.texte, sources, { aujourdhui: new Date() });
    envoyer({
      fin: true,
      sources: v.citees.map((id) => ({
        ...sources[id], libelle: versSoignant(sources[id].libelle), texte: versSoignant(sources[id].texte),
      })),
      verification: { ok: v.ok, invalides: v.invalides, problemes: v.problemes.map((p) => ({ ...p, texte: versSoignant(p.texte) })) },
      meta: { backend: nlpV2.BACKEND, modele: r.modele, ms: r.ms, jetons_contexte: r.jetons_prompt },
    });
  } catch (e) {
    if (!abandon.signal.aborted) {
      console.error("[doctor-ai]", e.message);
      envoyer({ erreur: e.message });
    }
  }
  res.end();
});

// ─── Routes SIH — adaptateur (local | FHIR R4), authentifiées ────────────────
const routeSIH = (lire) => async (req, res) => {
  try { res.json(await lire(req)); } catch (e) { res.status(502).json({ error: e.message }); }
};

// L'identité suffit pour la liste ; allergies et groupe sanguin sont des données cliniques.
const masquerClinique = ({ allergies, blood_type, ...identite }) => identite;
const patientVisible  = async (req, p) => ((await aDroit(req, "PAT_VIEW_CLINICAL")) ? p : masquerClinique(p));
const noterPatient    = (req, res, next) => { req.journal = { patient_id: req.params.id }; next(); };

app.get("/api/patients", verifyToken, tracer("LECTURE_LISTE_PATIENTS"), exiger("PAT_VIEW_ID"),
  routeSIH(async (req) => Promise.all((await sihAdapter.getPatients()).map((p) => patientVisible(req, p)))));

// Dossier d'un patient : chaque partie n'est lue que si le soignant y a droit (null sinon)
app.get("/api/patients/:id", verifyToken, noterPatient, tracer("LECTURE_DOSSIER"), exiger("PAT_VIEW_ID"), async (req, res) => {
  try {
    const patient = await sihAdapter.getPatient(req.params.id);
    if (!patient) return res.status(404).json({ error: "Patient introuvable." });
    const [clinique, image] = await Promise.all([aDroit(req, "PAT_VIEW_CLINICAL"), aDroit(req, "PAT_VIEW_IMAGING")]);
    const [observations, constantes, imagerie] = await Promise.all([
      clinique ? sihAdapter.getObservations(req.params.id) : null,
      clinique ? sihAdapter.getConstantes(req.params.id) : null,
      image ? sihAdapter.getImagerie(req.params.id) : null,
    ]);
    return res.json({ patient: await patientVisible(req, patient), observations, constantes, imagerie });
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
});
app.get("/api/patients/:id/observations", verifyToken, noterPatient, tracer("LECTURE_OBSERVATIONS"), exiger("PAT_VIEW_CLINICAL"),
  routeSIH((req) => sihAdapter.getObservations(req.params.id)));
app.get("/api/patients/:id/constantes", verifyToken, noterPatient, tracer("LECTURE_CONSTANTES"), exiger("PAT_VIEW_CLINICAL"),
  routeSIH((req) => sihAdapter.getConstantes(req.params.id)));
app.get("/api/patients/:id/imagerie", verifyToken, noterPatient, tracer("LECTURE_IMAGERIE"), exiger("PAT_VIEW_IMAGING"),
  routeSIH((req) => sihAdapter.getImagerie(req.params.id)));
app.get("/api/medicaments", verifyToken, routeSIH(() => sihAdapter.getMedicaments()));

// GET /api/journal — journal des accès, réservé aux administrateurs (lecture seule)
app.get("/api/journal", verifyToken, tracer("LECTURE_JOURNAL"), exiger("SYS_AUDIT"), (req, res) => {
  const limite = Math.min(Math.max(Number(req.query.limite) || 100, 1), 500);
  res.json(lireJournal(limite).map((l) => ({ ...l, soignant: l.staff_id == null ? null : nomSoignant(l.staff_id) })));
});

// GET /api/health — sonde Render, modèle de langage utilisé, badge simulé disponible ou non
app.get("/api/health", (req, res) => {
  res.json({ ok: true, backend: nlpV2.BACKEND, modele: nlpV2.MODELE, badge_simule: BADGE_SIMULE });
});

// ─── Front React (build de production) — après toutes les routes /api ─────────
app.use(express.static(path.join(__dirname, "build")));
app.get(/^\/(?!api).*/, (req, res) => res.sendFile(path.join(__dirname, "build", "index.html")));

// Démarrage direct (node server.js) ; les tests chargent l'application sans ouvrir le port
if (require.main === module) {
  app.listen(PORT, () => console.log(`Serveur SILLAGE sur http://localhost:${PORT}`));
}

module.exports = { app, db };
