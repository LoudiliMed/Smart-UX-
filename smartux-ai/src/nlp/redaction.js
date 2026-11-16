// ─────────────────────────────────────────────────────────────────────────────
//  NLP v2 — rédaction des ordres en langage de prescription
//
//  Transforme un ordre structuré en une ligne lisible, telle qu'un prescripteur
//  l'écrirait : « Paracétamol (Doliprane) 500 mg per os, toutes les 6 heures,
//  pendant 5 jours. » La DCI vient en premier (prescription en DCI obligatoire
//  en France). Gabarits fixes : aucun texte n'est généré par le LLM.
//
//  rediger(ordre) renvoie des segments, pour que l'interface mette en évidence
//  ce qui manque ; phraseOrdre(ordre) renvoie la ligne en texte brut.
// ─────────────────────────────────────────────────────────────────────────────

const VOIES = {
  "Per os": "per os", IV: "en IV", SC: "en sous-cutané", IM: "en IM",
  "Inhalé": "en inhalation", Topique: "en application locale", Rectal: "par voie rectale",
};
const A_PRECISER = {
  medicament: "médicament", dose: "dose", voie: "voie", frequence: "fréquence", duree: "durée",
  indication: "motif", examen: "examen", lateralite: "côté", service: "service",
  allergene: "substance", modification: "modification",
};
const PLURIEL = new Set(["comprimé", "gélule", "sachet", "goutte", "bouffée", "ampoule"]);

const nombre = (n) => String(+Number(n).toFixed(2)).replace(".", ",");
const majuscule = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const sansArticle = (s) => s.replace(/^\s*(à |a )?(la |le |les |l'|l’|une |un |des |du |au |aux )/i, "");

const texte = (t) => ({ texte: t });
const manque = (champ) => ({ texte: `${A_PRECISER[champ] || champ} à préciser`, manquant: champ });

function nomMedicament(o) {
  const med = o.valeurs.medicament?.med;
  if (med) return med.inn.toLowerCase() === med.brand.toLowerCase() ? med.inn : `${majuscule(med.inn)} (${med.brand})`;
  return o.extraits.medicament ? majuscule(o.extraits.medicament.texte) : null;
}

export function texteDose(d) {
  const unite = d.valeur > 1 && PLURIEL.has(d.unite) ? `${d.unite}s` : d.unite;
  return `${nombre(d.valeur)} ${unite}`;
}

function texteFrequence(f, siBesoin) {
  if (f.type === "intervalle") return `toutes les ${nombre(f.intervalle_h)} heures${siBesoin ? " au plus" : ""}`;
  if (f.type === "unique") return "en dose unique";
  if (f.moment && !siBesoin) return f.moment;
  const fois = f.prises_par_jour === 1 ? "une fois par jour" : `${f.prises_par_jour} fois par jour`;
  return siBesoin ? `jusqu'à ${fois}` : fois;
}

function texteDuree(d) {
  if (d.jusqu_a_nouvel_ordre) return "jusqu'à nouvel ordre";
  if (d.jours < 1) return `pendant ${nombre(d.jours * 24)} heures`;
  return `pendant ${nombre(d.jours)} jour${d.jours > 1 ? "s" : ""}`;
}

/** « suite à une chute » se colle avec une virgule ; « de contrôle » directement. */
const complement = (t) => (/^(de |d'|d’|du |des )/i.test(t) ? ` ${t}` : `, ${t}`);

const PRIORITES = { URGENTE: "en urgence", STAT: "en urgence absolue (STAT)" };

function service(s) {
  if (/^urgences?$/i.test(s)) return "aux urgences";
  if (/^USIC$/.test(s)) return "en USIC";
  return `en ${s.toLowerCase()}`;
}

/** Segments d'une ligne d'ordre ; un segment `manquant` porte le champ à préciser. */
export function rediger(o) {
  const v = o.valeurs, x = o.extraits, m = new Set(o.manquants);
  const segs = [];
  const add = (...s) => segs.push(...s.map((y) => (typeof y === "string" ? texte(y) : y)));

  switch (o.type) {
    case "prescrire": {
      add(nomMedicament(o) || manque("medicament"));
      add(" ", v.dose ? texteDose(v.dose) : manque("dose"));
      add(" ", v.voie ? VOIES[v.voie] || v.voie : manque("voie"));
      if (v.si_besoin) add(` ${x.si_besoin.texte}`);
      add(", ", v.frequence ? texteFrequence(v.frequence, !!v.si_besoin) : manque("frequence"));
      if (v.duree) add(", ", texteDuree(v.duree));
      else if (m.has("duree")) add(", pendant ", manque("duree"));
      if (v.debut) add(v.debut.immediat ? ", à débuter immédiatement" : `, à débuter ${x.debut.texte}`);
      if (v.indication) add(`, indication : ${x.indication.texte}`);
      break;
    }
    case "modifier": {
      add(nomMedicament(o) || manque("medicament"), " : ");
      const changements = [
        v.dose && `dose portée à ${texteDose(v.dose)}`,
        v.frequence && `désormais ${texteFrequence(v.frequence, false)}`,
        x.voie && v.voie && `passage ${VOIES[v.voie] || v.voie}`,
        v.duree && texteDuree(v.duree),
      ].filter(Boolean);
      add(changements.length ? changements.join(", ") : manque("modification"));
      break;
    }
    case "arreter":
      add("Arrêt du traitement : ", nomMedicament(o) || manque("medicament"));
      if (x.commentaire) add(` (${x.commentaire.texte})`);
      break;
    case "examen":
      add(x.examen ? majuscule(x.examen.texte) : manque("examen"));
      if (v.lateralite) add(`, côté ${v.lateralite.toLowerCase()}`);
      else if (m.has("lateralite")) add(", côté ", manque("lateralite"));
      if (x.indication) add(complement(x.indication.texte));
      else if (m.has("indication")) add(", ", manque("indication"));
      if (PRIORITES[v.priorite]) add(`, ${PRIORITES[v.priorite]}`);
      break;
    case "transfert":
      add("Transfert ", v.service ? service(v.service) : manque("service"));
      if (PRIORITES[v.priorite]) add(`, ${PRIORITES[v.priorite]}`);
      break;
    case "allergie":
      add("Allergie signalée : ", x.allergene ? sansArticle(x.allergene.texte) : manque("allergene"));
      if (x.reaction) add(` (${x.reaction.texte})`);
      break;
    default:
      add(o.libelle);
  }
  add(".");
  return segs;
}

/** La ligne en texte brut ; les manques apparaissent entre crochets. */
export function phraseOrdre(o) {
  return rediger(o).map((s) => (s.manquant ? `[${s.texte}]` : s.texte)).join("");
}

/** En-tête du patient : « Mme Thi Lan Nguyen — chambre 202 — 51 ans, 57,5 kg ». */
export function entetePatient(patient, profil) {
  if (!patient) return null;
  const civ = patient.gender === "F" ? "Mme" : "M.";
  const infos = [profil?.age != null && `${profil.age} ans`, profil?.poids != null && `${nombre(profil.poids)} kg`]
    .filter(Boolean).join(", ");
  return [`${civ} ${patient.first_name} ${patient.last_name}`, `chambre ${patient.room}`, infos].filter(Boolean).join(" — ");
}
