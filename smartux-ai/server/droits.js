// ─────────────────────────────────────────────────────────────────────────────
//  Contrôle des droits, route par route
//
//  verifyToken dit QUI appelle ; exiger("PAT_…") dit s'il a LE DROIT de le faire.
//  Les droits sont ceux de src/constants/droits.js.
// ─────────────────────────────────────────────────────────────────────────────

const path = require("path");
const { pathToFileURL } = require("url");

const DROITS = pathToFileURL(path.join(__dirname, "..", "src", "constants", "droits.js")).href;
const charger = () => import(DROITS);

/** Le soignant connecté a-t-il ce droit ? */
async function aDroit(req, code) {
  const d = await charger();
  return d.aDroit(req.user?.access_level, code);
}

/** Middleware Express : 403 si le droit manque. À placer après verifyToken. */
const exiger = (code) => async (req, res, next) => {
  if (await aDroit(req, code)) return next();
  const { PERM_LABELS } = await charger();
  return res.status(403).json({ error: `Droit insuffisant : ${PERM_LABELS[code] || code}` });
};

module.exports = { aDroit, exiger };
