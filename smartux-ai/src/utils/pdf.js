// ─────────────────────────────────────────────────────────────────────────────
//  DOCUMENTS PDF  (jsPDF chargé à la demande depuis le CDN)
//
//  Deux documents, regroupant toutes les lignes d'une même prescription :
//    • l'ORDONNANCE      — médicaments (prescrire, modifier, arrêter)
//    • la DEMANDE D'ACTES — examens, transferts, signalements d'allergie
//
//  Mise en page sobre de document médical : prescripteur, patient (avec
//  allergies connues), lignes numérotées, zone de signature. Une seule police.
// ─────────────────────────────────────────────────────────────────────────────

import { fetchDossier } from "../api/client";

const BLEU  = [15, 76, 117];
const ENCRE = [30, 41, 59];
const GRIS  = [100, 116, 139];
const ROUGE = [185, 28, 28];
const M = 18;                 // marge (mm)
const LARGEUR = 210 - 2 * M;

// ── Classement des lignes ────────────────────────────────────────────────────
const ACTIONS_MEDICAMENT = new Set(["prescrire", "modifier", "stopper"]);

/** "ordonnance" pour un médicament, "actes" pour tout le reste. */
export function categorie(rx) {
  const action = rx.action || "prescrire";
  return ACTIONS_MEDICAMENT.has(action) && (rx.drug_name_free || rx.medicament_id) && !rx.examen
    ? "ordonnance" : "actes";
}

// ── Texte compatible avec la police standard du PDF (Windows-1252) ───────────
const CP1252_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
const REMPLACEMENTS = { "→": "->", "≈": "~", "≤": "<=", "≥": ">=", "⏎": " / ", "×": "x", " ": " ", " ": " " };

function propre(s) {
  return [...String(s ?? "")].map((c) => {
    if (REMPLACEMENTS[c] != null) return REMPLACEMENTS[c];
    const code = c.charCodeAt(0);
    return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || CP1252_EXTRA.includes(c) ? c : "";
  }).join("").replace(/\s+/g, " ").trim();
}

const majuscule = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const dateLongue = (d) => d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
const dateCourte = (iso) => new Date(iso).toLocaleDateString("fr-FR");

// ── Personnes ────────────────────────────────────────────────────────────────
function infosPatient(rx, dossier) {
  const p = dossier?.patient;
  if (!p) return { nom: rx.patient_name_free || "Patient non identifié", lignes: [], allergies: [] };
  const age = Math.floor((Date.now() - new Date(p.date_of_birth)) / (365.25 * 86400000));
  const poids = (dossier.constantes || []).filter((c) => c.poids != null)
    .sort((a, b) => b.date.localeCompare(a.date))[0]?.poids;
  return {
    nom: `${p.gender === "F" ? "Mme" : "M."} ${p.first_name} ${p.last_name.toUpperCase()}`,
    lignes: [
      `${p.gender === "F" ? "Née" : "Né"} le ${dateCourte(p.date_of_birth)} (${age} ans) · ${p.ipp}`,
      [poids != null && `Poids : ${String(poids).replace(".", ",")} kg`, `Chambre ${p.room}`, p.ward].filter(Boolean).join(" · "),
    ],
    allergies: p.allergies || [],
  };
}

function infosPrescripteur(rx, utilisateur) {
  const s = rx.prescripteur || utilisateur;
  if (!s) return { nom: "Prescripteur", fonction: "", service: "", id: "" };
  return {
    nom: [s.title, s.first_name, s.last_name?.toUpperCase()].filter(Boolean).join(" "),
    fonction: [s.role_label, s.specialty && s.specialty !== s.dept ? s.specialty : null].filter(Boolean).join(" — "),
    service: s.dept ? `Service : ${s.dept}` : "",
    id: s.employee_number ? `Identifiant : ${s.employee_number}` : "",
  };
}

// ── Contenu des lignes ───────────────────────────────────────────────────────

/** Nom du médicament, DCI d'abord : « Paracétamol (Doliprane) ». */
function nomMedicament(rx) {
  const m = /^(.+?) \((.+)\)$/.exec(rx.drug_name_free || "");
  if (!m) return rx.drug_name_free || "Médicament";
  const [, marque, dci] = m;
  return dci.toLowerCase() === marque.toLowerCase() ? majuscule(dci) : `${majuscule(dci)} (${marque})`;
}

/** Ligne d'ordonnance : titre (molécule, dose, forme) et posologie. */
function ligneOrdonnance(rx) {
  const nom = nomMedicament(rx);
  const forme = rx.form ? `, ${rx.form.toLowerCase()}` : "";
  if (rx.action === "stopper") return { titre: `Arrêt du traitement : ${nom}`, detail: rx.source === "NLP v2" ? null : rx.notes };
  if (rx.source === "NLP v2" && rx.notes && rx.action !== "prescrire") return { titre: rx.notes, detail: null };

  const entete = [nom, rx.dosage].filter(Boolean).join(" ");
  if (rx.source === "NLP v2" && rx.notes?.startsWith(entete)) {
    return { titre: entete + forme, detail: majuscule(rx.notes.slice(entete.length).replace(/^[\s,]+/, "")) };
  }
  // Lignes du moteur v1 : posologie reconstituée à partir des champs
  const detail = [rx.route, rx.frequency].filter(Boolean).join(", ");
  return {
    titre: (rx.action === "modifier" ? "Modification : " : "") + entete + forme,
    detail: [detail && majuscule(detail) + ".", rx.notes].filter(Boolean).join(" ") || null,
  };
}

const NATURES = { planifier: "Examen", transfert: "Transfert", signaler: "Allergie signalée" };

/** Ligne de demande d'actes : nature, texte, urgence. */
function ligneActe(rx) {
  const nature = rx.examen ? "Examen" : NATURES[rx.action] || "Acte";
  let texte = rx.source === "NLP v2" && rx.notes ? rx.notes : null;
  if (!texte) {
    texte = rx.examen || (rx.service && `Transfert vers ${rx.service}`) ||
      (rx.allergie_signalee && `Allergie à ${rx.allergie_signalee}`) || rx.notes || rx.action || "";
    if (rx.indication) texte += `, ${rx.indication}`;
    texte = majuscule(texte.replace(/\.?$/, "."));
  }
  return { nature, texte, urgent: rx.priorite === "URGENTE" || rx.priorite === "STAT" };
}

// ── Mise en page ─────────────────────────────────────────────────────────────

function genererDocument(jsPDF, type, lignes, utilisateur, dossier) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const ref = lignes[0];
  const patient = infosPatient(ref, dossier);
  const prescripteur = infosPrescripteur(ref, utilisateur);
  const maintenant = new Date();
  const ecrire = (txt, x, y, opts) => doc.text(propre(txt), x, y, opts);
  const police = (taille, gras = false, couleur = ENCRE) => {
    doc.setFont("helvetica", gras ? "bold" : "normal");
    doc.setFontSize(taille);
    doc.setTextColor(...couleur);
  };

  // Liseré supérieur
  doc.setFillColor(...BLEU);
  doc.rect(0, 0, 210, 3, "F");

  // Prescripteur (gauche) et date (droite)
  let y = 16;
  police(12, true);
  ecrire(prescripteur.nom, M, y);
  police(9.5, false, GRIS);
  [prescripteur.fonction, prescripteur.service, prescripteur.id].filter(Boolean)
    .forEach((l, i) => ecrire(l, M, y + 5.5 + i * 4.6));
  police(10);
  ecrire(`Le ${dateLongue(maintenant)}`, 210 - M, y, { align: "right" });

  // Encadré patient
  y = 42;
  const hauteurPatient = 25;
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(M, y, LARGEUR, hauteurPatient, 2, 2, "FD");
  police(11.5, true);
  ecrire(patient.nom, M + 5, y + 7);
  police(9.5, false, GRIS);
  patient.lignes.forEach((l, i) => ecrire(l, M + 5, y + 12.5 + i * 4.6));
  if (patient.allergies.length) {
    police(9.5, true, ROUGE);
    ecrire(`Allergies connues : ${patient.allergies.join(", ")}`, M + 5, y + 21.7);
  } else {
    police(9.5, false, GRIS);
    ecrire("Allergies connues : aucune", M + 5, y + 21.7);
  }

  // Titre
  y = 80;
  police(15, true, BLEU);
  ecrire(type === "ordonnance" ? "ORDONNANCE" : "DEMANDE D'EXAMENS ET D'ACTES", 105, y, { align: "center" });
  police(9, false, GRIS);
  const n = lignes.length;
  ecrire(type === "ordonnance"
    ? `Prescription médicamenteuse — ${n} ligne${n > 1 ? "s" : ""}`
    : `${n} demande${n > 1 ? "s" : ""}`, 105, y + 5.5, { align: "center" });

  // Lignes
  y = 98;
  const retrait = M + 9;
  const largeurTexte = LARGEUR - 9;
  const sautPage = (hauteur) => {
    if (y + hauteur > 245) { doc.addPage(); doc.setFillColor(...BLEU); doc.rect(0, 0, 210, 3, "F"); y = 22; }
  };

  lignes.forEach((rx, i) => {
    if (type === "ordonnance") {
      const { titre, detail } = ligneOrdonnance(rx);
      police(11, true);
      const t = doc.splitTextToSize(propre(titre), largeurTexte);
      police(10.5);
      const d = detail ? doc.splitTextToSize(propre(detail), largeurTexte) : [];
      sautPage(t.length * 5.2 + d.length * 5 + 6);
      police(11, true, BLEU);
      ecrire(`${i + 1}.`, M, y);
      police(11, true);
      doc.text(t, retrait, y);
      y += t.length * 5.2;
      if (d.length) { police(10.5); doc.text(d, retrait, y); y += d.length * 5; }
      y += 5;
    } else {
      const { nature, texte, urgent } = ligneActe(rx);
      police(10.5);
      const t = doc.splitTextToSize(propre(texte), largeurTexte);
      sautPage(t.length * 5 + 11);
      police(11, true, BLEU);
      ecrire(`${i + 1}.`, M, y);
      police(8.5, true, GRIS);
      ecrire(nature.toUpperCase(), retrait, y);
      if (urgent) {
        police(8.5, true, ROUGE);
        ecrire("URGENT", retrait + doc.getTextWidth(propre(nature.toUpperCase())) + 4, y);
      }
      police(10.5);
      doc.text(t, retrait, y + 5);
      y += 5 + t.length * 5 + 5;
    }
  });

  // Signature
  sautPage(30);
  y = Math.max(y + 10, 235);
  police(9, false, GRIS);
  ecrire("Signature du prescripteur", 210 - M, y, { align: "right" });
  doc.setDrawColor(148, 163, 184);
  doc.line(120, y + 16, 210 - M, y + 16);

  // Pied de page sur chaque page
  const pages = doc.internal.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(M, 284, 210 - M, 284);
    police(7.5, false, GRIS);
    ecrire(`SILLAGE — document établi le ${maintenant.toLocaleDateString("fr-FR")} à ${maintenant.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} — prototype, patients fictifs`, M, 289);
    ecrire(`Page ${p}/${pages}`, 210 - M, 289, { align: "right" });
  }

  const nomFichier = (ref.patient_name_free || "patient").split(" ").pop().toUpperCase();
  doc.save(`${type === "ordonnance" ? "Ordonnance" : "Demande-actes"}_${nomFichier}_${maintenant.toISOString().slice(0, 10)}.pdf`);
}

// ── Chargement de jsPDF ──────────────────────────────────────────────────────
function avecJsPDF(fn) {
  if (window.jspdf) return fn(window.jspdf.jsPDF);
  const script = document.createElement("script");
  script.src = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
  script.onload = () => fn(window.jspdf.jsPDF);
  document.head.appendChild(script);
}

/**
 * Génère un document par type (ordonnance / demande d'actes) et par patient
 * à partir d'un lot de lignes. Un lot purement médicamenteux ne donne qu'un PDF.
 * @param {Array}  lignes       lignes de la table prescriptions
 * @param {object} utilisateur  utilisateur connecté (si le prescripteur n'est pas en base)
 * @param {"ordonnance"|"actes"|null} seulement  restreindre à un type
 */
export async function exporterDocuments(lignes, utilisateur = null, seulement = null) {
  const lots = new Map();
  for (const rx of lignes.filter((r) => !r.is_cancelled)) {
    const type = categorie(rx);
    if (seulement && type !== seulement) continue;
    const cle = `${type}|${rx.patient_id ?? rx.patient_name_free}`;
    lots.set(cle, [...(lots.get(cle) || []), rx]);
  }
  if (!lots.size) return;

  // Identité, poids et allergies demandés au serveur. Sans eux, pas de document :
  // une ordonnance sans les allergies du patient serait trompeuse.
  const ids = [...new Set([...lots.values()].map((lot) => lot[0].patient_id).filter((id) => id != null))];
  let dossiers;
  try {
    dossiers = new Map(await Promise.all(ids.map(async (id) => [id, await fetchDossier(id)])));
  } catch (e) {
    window.alert(`Document non généré, dossier patient indisponible : ${e.message}`);
    return;
  }
  avecJsPDF((jsPDF) => {
    for (const [cle, lot] of lots) {
      genererDocument(jsPDF, cle.split("|")[0], lot, utilisateur, dossiers.get(lot[0].patient_id));
    }
  });
}

/** Compatibilité moteur v1 : une ligne → son document. */
export function exportPDF(rx, utilisateur = null) {
  exporterDocuments([rx], utilisateur);
}
