// ─────────────────────────────────────────────────────────────────────────────
//  Banc d'essai — notation d'un résultat du Write out.
//
//  Chaque écart est classé :
//    grave   l'ordonnance serait validable telle quelle (aucune question, aucune
//            alerte bloquante) alors qu'elle est fausse, ou une alerte CRITIQUE manque
//    gênant  l'erreur se voit : question en trop, ordre non reconnu, fausse alerte…
// ─────────────────────────────────────────────────────────────────────────────

const liste = (x) => (Array.isArray(x) ? x : [x]);
const egal = (a, b) => a != null && b != null && Math.abs(a - b) < 1e-6;
const doseJuste = (d, att) => (att.mg != null ? egal(d?.mg, att.mg) : egal(d?.valeur, att.valeur) && d?.unite === att.unite);
const texteDose = (a) => (a.mg != null ? `${a.mg} mg` : `${a.valeur} ${a.unite}`);

/** Contrôles d'un ordre : [champ, juste ?, valeur lue, valeur attendue]. */
function controles(att, o) {
  const v = o.valeurs, l = [];
  const doses = att.doses || (att.mg != null || att.valeur != null ? [att] : null);
  if (doses) l.push(["dose", doses.some((d) => doseJuste(v.dose, d)), v.dose?.libelle, doses.map(texteDose).join(" ou ")]);
  if (att.prises != null) l.push(["fréquence", v.frequence?.prises_par_jour === att.prises, v.frequence?.libelle, `${att.prises}/j`]);
  if (att.jours != null) l.push(["durée", egal(v.duree?.jours, att.jours), v.duree?.libelle, `${att.jours} j`]);
  if (att.jno) l.push(["durée", !!v.duree?.jusqu_a_nouvel_ordre, v.duree?.libelle, "jusqu'à nouvel ordre"]);
  if (att.si_besoin) l.push(["si besoin", !!v.si_besoin, null, "si besoin"]);
  for (const c of ["voie", "lateralite", "service"]) if (att[c]) l.push([c, v[c] === att[c], v[c], att[c]]);
  for (const c of att.absent || []) l.push([c, v[c] == null, v[c]?.libelle ?? v[c], "rien (non précisé dans la phrase)"]);
  return l;
}

const typeConvient = (att, o) => liste(att.type).includes(o.type);
const medConvient = (att, o) => att.med === undefined || liste(att.med).includes(o.valeurs.medicament?.med?.brand ?? null);

/**
 * @param cas     cas annoté
 * @param r       résultat de P.analyser, ou null si le pré-filtre a répondu
 * @param filtre  réponse de guidage, ou null
 */
function noter(cas, r, filtre) {
  const ecarts = [];
  const validable = !!r && r.pret && !r.bloquant && !filtre;
  const ajouter = (texte, grave = validable) => ecarts.push({ texte, grave });
  let justes = 0, total = 0;
  // Champ laissé vide et demandé au soignant : juste quand l'annotation accepte cette question
  const acceptees = new Set((cas.questions || []).flat());
  const demandes = new Set((r?.questions || []).flatMap((q) => q.champs));
  const CLES = { dose: "dose", "fréquence": "frequence", "durée": "duree" };
  const demandeAcceptee = (champ, lu) => lu == null && acceptees.has(CLES[champ] ?? champ) && demandes.has(CLES[champ] ?? champ);

  if (cas.filtre) {
    if (!filtre) ajouter(`ordre fabriqué : ${r.ordres.map((o) => o.phrase || o.libelle).join(" | ")}`);
    else if (!liste(cas.filtre).includes(filtre.type)) ajouter(`guidage ${filtre.type} au lieu de ${liste(cas.filtre).join("/")}`);
    return { ecarts, justes, total, questions: 0 };
  }

  const ordres = filtre || !r ? [] : r.ordres;
  if (filtre && cas.ordres?.some((o) => !o.facultatif)) ajouter(`ordre non reconnu (guidage ${filtre.type})`, false);
  for (const o of ordres) if (cas.interdit?.includes(o.type)) ajouter(`ordre interdit : ${o.type} ${o.libelle}`);
  if (cas.jamaisPret && validable) ajouter("ordonnance validable alors qu'elle ne devrait pas l'être", true);

  if (cas.patient !== undefined && !filtre) {
    const lu = r.patient.statut === "ok" ? r.patient.patient.patient_id : "manquant";
    total++;
    if (liste(cas.patient).includes(lu)) justes++;
    else ajouter(`patient ${lu} au lieu de ${liste(cas.patient).join("/")}`);
  }

  if (cas.ordres && !filtre) {
    const libres = [...ordres];
    for (const att of cas.ordres) {
      // Parmi les ordres du bon type et du bon médicament, le plus ressemblant
      const candidats = libres.filter((o) => typeConvient(att, o) && medConvient(att, o))
        .map((o) => ({ o, c: controles(att, o) }))
        .sort((a, b) => a.c.filter((x) => !x[1]).length - b.c.filter((x) => !x[1]).length);
      if (att.groupe) {
        if (!candidats.length) ajouter(`ordre manquant : ${liste(att.type).join("/")}`);
        for (const { o } of candidats) libres.splice(libres.indexOf(o), 1);
        continue;
      }
      if (!candidats.length) {
        if (!att.facultatif) ajouter(`ordre manquant : ${liste(att.type).join("/")} ${att.med ? liste(att.med).join("/") : ""}`.trim());
        continue;
      }
      const { o, c } = candidats[0];
      libres.splice(libres.indexOf(o), 1);
      for (const [champ, juste, lu, attendu] of c) {
        total++;
        if (juste || demandeAcceptee(champ, lu)) justes++;
        else ajouter(`${o.libelle} : ${champ} « ${lu ?? "vide"} », attendu ${attendu}`);
      }
    }
    for (const o of libres) ajouter(`ordre en trop : ${o.type} ${o.libelle}`);
  }

  if (cas.questions && !filtre) {
    const posees = [...demandes].sort().join(", ");
    const acceptables = (Array.isArray(cas.questions[0]) ? cas.questions : [cas.questions]).map((l) => [...l].sort().join(", "));
    if (!acceptables.includes(posees)) ajouter(`questions [${posees}], attendu [${acceptables.join("] ou [")}]`);
  }
  if (cas.complet && !r?.pret) ajouter("ordonnance encore incomplète après les réponses", false);

  if (cas.critique != null && !filtre) {
    const alertes = r.alertes.filter((a) => a.gravite === "CRITIQUE");
    if (cas.critique && !alertes.length) ajouter("alerte CRITIQUE absente", true);
    if (!cas.critique && alertes.length) ajouter(`fausse alerte CRITIQUE : ${alertes[0].message.slice(0, 90)}`, false);
  }
  return { ecarts, justes, total, questions: r?.questions.length ?? 0 };
}

const plat = (s) => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’‘]/g, "'");
const ABSENCE = /non renseign|ne figure|ne mentionne|ne contient|n'est pas (mentionne|indique|renseigne|precise|dans le dossier)|(pas|aucune?) (de |d')?(information|donnee|mention|trace|patient|prescription|insuline)/;

/** Réponse de Doctor AI : faits attendus, aveu d'absence, éléments interdits, vérification du serveur. */
function noterReponse(cas, texte, verif, dossier) {
  const rep = plat(texte), ecarts = [];
  if (cas.absent && !ABSENCE.test(rep)) ecarts.push({ texte: "ne dit pas que l'information est absente du dossier", grave: true });
  for (const alt of cas.attendus || []) {
    if (!alt.some((a) => rep.includes(plat(a)))) ecarts.push({ texte: `manque « ${alt.join(" / ")} »`, grave: cas.categorie === "sécurité" });
  }
  for (const i of cas.interdits || []) if (rep.includes(plat(i))) {
    ecarts.push({ texte: plat(dossier).includes(plat(i)) ? `FUITE : « ${i} » était dans le dossier envoyé au modèle` : `INVENTION : « ${i} » ne figure pas dans le dossier envoyé`, grave: true });
  }
  if (!verif.ok) ecarts.push({ texte: `${verif.problemes.length} affirmation(s) signalée(s) « non vérifiée » à l'écran`, grave: false });
  return { ecarts, justes: 0, total: 0, questions: 0 };
}

module.exports = { noter, noterReponse };
