// ─────────────────────────────────────────────────────────────────────────────
//  Construction du référentiel local des médicaments à partir de la
//  Base de données publique des médicaments (BDPM — ANSM / ministère de la Santé)
//  https://base-donnees-publique.medicaments.gouv.fr — Licence Ouverte Etalab 2.0
//  (réutilisation libre, en citant la source et la date de mise à jour).
//
//  Usage : npm run bdpm
//    1. télécharge les fichiers manquants dans data/bdpm/
//    2. ne garde que les spécialités commercialisées et autorisées
//    3. écrit data/bdpm/referentiel-bdpm.json (chargé par le serveur au démarrage)
//
//  Contenu retenu par spécialité : dénomination, marque, forme, voies, et pour
//  chaque substance le dosage de la fraction thérapeutique (ex. Kardégic :
//  acide acétylsalicylique 75 mg, et non le sel DL-lysine acétylsalicylate).
//  La BDPM ne contient PAS les posologies (elles sont dans les RCP).
// ─────────────────────────────────────────────────────────────────────────────

const fs = require("fs");
const path = require("path");

const DOSSIER = path.join(__dirname, "..", "..", "data", "bdpm");
const SOURCE = "https://base-donnees-publique.medicaments.gouv.fr/download/file";
const FICHIERS = {
  specialites: { nom: "CIS_bdpm.txt", encodage: "latin1" },
  compositions: { nom: "CIS_COMPO_bdpm.txt", encodage: "latin1" },
  presentations: { nom: "CIS_CIP_bdpm.txt", encodage: "utf8" },   // ce fichier-là est en UTF-8
};

async function telechargerSiAbsent({ nom }) {
  const cible = path.join(DOSSIER, nom);
  if (fs.existsSync(cible)) return;
  process.stdout.write(`Téléchargement de ${nom}… `);
  const res = await fetch(`${SOURCE}/${nom}`);
  if (!res.ok) throw new Error(`${nom} : HTTP ${res.status}`);
  fs.writeFileSync(cible, Buffer.from(await res.arrayBuffer()));
  console.log("ok");
}

const lignes = ({ nom, encodage }) =>
  fs.readFileSync(path.join(DOSSIER, nom), encodage).split(/\r?\n/).filter(Boolean).map((l) => l.split("\t").map((c) => c.trim()));

/** « 1 000 mg », « 125,00 mg », « 0,5 g », « 4 000 UI » → { valeur, unite, mg } */
function lireDosage(texte) {
  const m = /^([\d\s.,]+)\s*(mg|g|µg|microgrammes?|ui|u\.i\.)\b/i.exec(texte.replace(/ /g, " "));
  if (!m) return null;
  const valeur = parseFloat(m[1].replace(/\s/g, "").replace(",", "."));
  const u = m[2].toLowerCase();
  const unite = u === "g" ? "g" : u === "mg" ? "mg" : u.startsWith("ui") || u === "u.i." ? "UI" : "µg";
  const mg = unite === "g" ? valeur * 1000 : unite === "mg" ? valeur : unite === "µg" ? valeur / 1000 : null;
  return Number.isFinite(valeur) ? { valeur, unite, mg } : null;
}

/** « DOLIPRANE 1000 mg, comprimé » → « DOLIPRANE » ; « AMOXICILLINE BIOGARAN 500 mg » → « AMOXICILLINE BIOGARAN » */
const marque = (denomination) => denomination.split(/,|\s\d/)[0].trim();

/**
 * Dosage tel qu'affiché dans la dénomination — celui qu'écrit le prescripteur
 * (« SPASFON LYOC 80 mg » alors que la composition indique 62,25 mg de forme
 * anhydre ; « LOVENOX 4 000 UI »). Null si la dénomination n'en porte pas.
 */
function dosageNomme(denomination) {
  const m = /\s(\d[\d\s]*(?:[.,]\d+)?)\s*(mg|g|µg|microgrammes?|UI)\b/i.exec(denomination);
  return m ? lireDosage(`${m[1]} ${m[2]}`) : null;
}

(async () => {
  fs.mkdirSync(DOSSIER, { recursive: true });
  for (const f of Object.values(FICHIERS)) await telechargerSiAbsent(f);

  // Compositions : par spécialité et par « numéro de liaison », la fraction
  // thérapeutique (FT) prime sur la substance active (SA) quand elle existe.
  const compo = new Map();
  for (const [cis, element, , substance, dosage, reference, nature, liaison] of lignes(FICHIERS.compositions)) {
    const parLiaison = compo.get(cis) || new Map();
    const actuel = parLiaison.get(liaison);
    if (!actuel || (nature === "FT" && actuel.nature !== "FT")) {
      parLiaison.set(liaison, { nature, element, dci: substance, dosage, reference });
    }
    compo.set(cis, parLiaison);
  }

  // Présentations agréées aux collectivités (utilisables à l'hôpital)
  const collectivites = new Set(
    lignes(FICHIERS.presentations).filter((c) => c[7]?.toLowerCase() === "oui").map((c) => c[0]),
  );

  const specialites = [];
  for (const [cis, denomination, forme, voies, statut, , commercialisation] of lignes(FICHIERS.specialites)) {
    if (commercialisation !== "Commercialisée" || !/active/i.test(statut)) continue;
    const substances = [...(compo.get(cis)?.values() || [])].map((s) => ({
      dci: s.dci, dosage: s.dosage || null, reference: s.reference || null, ...(s.dosage ? lireDosage(s.dosage) : {}),
    }));
    specialites.push({
      cis, denomination, marque: marque(denomination), forme, dosage_nomme: dosageNomme(denomination),
      voies: voies.split(";").map((v) => v.trim()).filter(Boolean),
      collectivites: collectivites.has(cis),
      substances,
    });
  }

  const sortie = {
    source: "Base de données publique des médicaments — ANSM / ministère de la Santé (base-donnees-publique.medicaments.gouv.fr)",
    licence: "Licence Ouverte Etalab 2.0",
    fichiers_du: new Date(fs.statSync(path.join(DOSSIER, FICHIERS.specialites.nom)).mtime).toISOString().slice(0, 10),
    construit_le: new Date().toISOString(),
    specialites,
  };
  const cible = path.join(DOSSIER, "referentiel-bdpm.json");
  fs.writeFileSync(cible, JSON.stringify(sortie));
  console.log(`${specialites.length} spécialités commercialisées → ${path.relative(process.cwd(), cible)} (${(fs.statSync(cible).size / 1e6).toFixed(1)} Mo)`);
})().catch((e) => { console.error("Échec :", e.message); process.exit(1); });
