// ─────────────────────────────────────────────────────────────────────────────
//  WriteOut — saisie des ordres en langage naturel
//
//  Le serveur fait tout le travail (POST /api/nlp/v2) : le LLM découpe la phrase
//  en ordres, le code normalise, contrôle, décide des questions et rédige chaque
//  ordre en langage de prescription. Ce composant présente le résultat comme une
//  ordonnance, pose UNE question à la fois, puis fait valider le prescripteur
//  (POST /api/nlp/v2/valider).
//
//  Props : onPrescription, onPatientResolved, onOuvrirChat, patient, user.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useRef, useEffect } from "react";
import { analyserNLP, validerNLP, analyseIA, completerNLP } from "../../api/client";
import { exporterDocuments, categorie } from "../../utils/pdf";
import { ACCENT, ACCENT2, CARD, BORDER, MUTED, RED, AMBER, GREEN } from "../../constants/theme";
import AutocompleteInput from "../ui/AutocompleteInput";
import Btn from "../ui/Btn";

const EXEMPLES = [
  "Pour Mme Nguyen : Doliprane 1g et Advil 400mg trois fois par jour pendant 5 jours, et Mopral 20mg le matin",
  "Prescrire 500mg de Doliprane per os toutes les 6h pour le patient Dupont",
  "Lovenox et Kardégic pour M. Tremblay pendant 10 jours",
  "Augmentin 1g 3 fois par jour pendant 7 jours pour Mme Lefevre",
  "Kardégic 75mg le matin pendant 30 jours chambre 102",
  "Pour M. Dupont : arrêter le Lasilix, Triatec 5mg le matin pendant 30 jours et radio thoracique de contrôle",
];

const GRAVITES = {
  CRITIQUE: { couleur: RED,    label: "Critique" },
  MODERE:   { couleur: AMBER,  label: "À vérifier" },
  FAIBLE:   { couleur: MUTED,  label: "Faible" },
  INFO:     { couleur: ACCENT, label: "Info" },
};

const NOMS_CHAMPS = {
  dose: "dose", voie: "voie", frequence: "fréquence", duree: "durée", debut: "début",
  indication: "indication", lateralite: "côté", service: "service", allergene: "substance",
  si_besoin: "condition", medicament: "médicament", examen: "examen",
};

/** D'où viennent les valeurs d'une ligne — affiché discrètement sous la ligne. */
function provenance(o) {
  const notes = [];
  if (o.valeurs.voie_deduite) notes.push("voie déduite de la forme");
  for (const [champ, ex] of Object.entries(o.extraits)) {
    const nom = NOMS_CHAMPS[champ];
    if (!nom) continue;
    if (ex.origine === "reponse") notes.push(`${nom} précisée en réponse`);
    else if (ex.partage) notes.push(`${nom} commune aux médicaments cités ensemble`);
    else if (ex.mode === "approx") notes.push(`« ${ex.texte} » reconnu malgré une faute`);
  }
  return notes;
}

/** Champs qu'on peut remplir directement dans la ligne (miroir de CHAMPS_SAISISSABLES du pipeline). */
const SAISISSABLES = new Set([
  "medicament", "dose", "voie", "frequence", "duree", "indication", "examen", "lateralite", "service", "allergene",
]);
const cleSaisie = (index, champ) => `${index}|${champ}`;

const styleCase = {
  background: AMBER + "26", color: "#92400E", borderRadius: 4,
  padding: "1px 6px", fontWeight: 600, fontSize: 13, whiteSpace: "nowrap",
};

/** Case « à préciser » : un champ de saisie, avec les valeurs officielles proposées si elles existent. */
function CaseAPreciser({ o, s, valeur, erreur, onChange, onValider }) {
  const idListe = `sugg-${o.index}-${s.manquant}`;
  const suggestions = o.suggestions?.[s.manquant] || [];
  const largeur = Math.max(s.texte.length, (valeur || "").length) + 2;
  return (
    <>
      <input
        value={valeur || ""}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onValider(); } }}
        placeholder={s.texte}
        aria-label={s.texte}
        title={erreur || (suggestions.length ? "Saisissez ou choisissez une valeur, puis Entrée" : "Saisissez la valeur, puis Entrée")}
        list={suggestions.length ? idListe : undefined}
        style={{
          ...styleCase, width: `${largeur}ch`, maxWidth: "100%", fontFamily: "inherit", outline: "none",
          border: `1.5px ${valeur ? "solid" : "dashed"} ${erreur ? RED : AMBER}`,
          background: valeur ? "#fff" : styleCase.background, color: erreur ? RED : valeur ? "#1E293B" : "#92400E",
        }}
      />
      {suggestions.length > 0 && (
        <datalist id={idListe}>{suggestions.map((v) => <option key={v} value={v} />)}</datalist>
      )}
    </>
  );
}

function LigneOrdonnance({ o, numero, saisie }) {
  const notes = provenance(o);
  const erreurs = saisie
    ? o.manquants.map((c) => saisie.erreurs[cleSaisie(o.index, c)]).filter(Boolean)
    : [];
  return (
    <div style={{ display: "flex", gap: 12, padding: "10px 0", borderTop: numero > 1 ? `1px dashed ${BORDER}` : "none" }}>
      <span style={{ flexShrink: 0, width: 22, height: 22, borderRadius: "50%", background: ACCENT + "12",
        color: ACCENT, fontSize: 12, fontWeight: 700, display: "grid", placeItems: "center", marginTop: 1 }}>
        {numero}
      </span>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 14.5, lineHeight: 1.9, color: "#1E293B" }}>
          {o.redaction.map((s, i) => {
            if (!s.manquant) return <span key={i}>{s.texte}</span>;
            if (!saisie || !SAISISSABLES.has(s.manquant)) return <span key={i} style={styleCase}>{s.texte}</span>;
            const cle = cleSaisie(o.index, s.manquant);
            return (
              <CaseAPreciser key={i} o={o} s={s} valeur={saisie.valeurs[cle]} erreur={saisie.erreurs[cle]}
                onChange={(v) => saisie.modifier(cle, v)} onValider={saisie.valider} />
            );
          })}
        </div>
        {erreurs.length > 0 && (
          <div style={{ fontSize: 11.5, color: RED, marginTop: 2 }}>{erreurs.join(" · ")}</div>
        )}
        {notes.length > 0 && (
          <div style={{ fontSize: 11.5, color: MUTED, marginTop: 3 }}>{notes.join(" · ")}</div>
        )}
      </div>
    </div>
  );
}

function BlocAlertes({ alertes }) {
  if (!alertes.length) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 6 }}>
      {alertes.map((a) => {
        const g = GRAVITES[a.gravite] || GRAVITES.INFO;
        return (
          <div key={a.id} style={{ background: g.couleur + "12", borderLeft: `3px solid ${g.couleur}`,
            borderRadius: 6, padding: "7px 12px", fontSize: 13, color: "#1E293B", lineHeight: 1.45 }}>
            <span style={{ fontWeight: 700, color: g.couleur, marginRight: 8 }}>{g.label}</span>
            {a.message}
          </div>
        );
      })}
    </div>
  );
}

/** Analyse IA du dossier : complément des règles, présenté à part et toujours étiqueté. */
function BlocAnalyseIA({ ia }) {
  if (!ia) return null;
  const INDIGO = "#4338CA";
  return (
    <div style={{ border: "1px solid #C7D2FE", background: "#EEF2FF66", borderRadius: 8,
      padding: "8px 12px", marginBottom: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: ".05em", textTransform: "uppercase", color: INDIGO }}>
          Analyse IA du dossier
        </span>
        <span style={{ fontSize: 11, color: MUTED, fontStyle: "italic" }}>assistée par IA — vérification clinique recommandée</span>
        {ia.ms != null && (
          <span style={{ fontSize: 11, color: MUTED, marginLeft: "auto" }}>
            {ia.modele} · {(ia.ms / 1000).toFixed(1).replace(".", ",")} s
          </span>
        )}
      </div>
      {ia.statut === "en_cours" && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6, fontSize: 12.5, color: MUTED }}>
          <div style={{ width: 13, height: 13, border: "2px solid #E5E7EB", borderTopColor: INDIGO,
            borderRadius: "50%", animation: "spin .7s linear infinite" }} />
          Relecture du dossier du patient…
        </div>
      )}
      {ia.statut === "erreur" && (
        <div style={{ marginTop: 6, fontSize: 12.5, color: MUTED }}>
          Analyse IA indisponible — les contrôles par règles restent actifs.
        </div>
      )}
      {ia.statut === "ok" && !ia.alertes.length && (
        <div style={{ marginTop: 6, fontSize: 12.5, color: MUTED }}>Aucun risque supplémentaire relevé dans le dossier.</div>
      )}
      {ia.statut === "ok" && ia.alertes.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 6 }}>
          {ia.alertes.map((a) => {
            const g = GRAVITES[a.gravite] || GRAVITES.INFO;
            return (
              <div key={a.id} style={{ fontSize: 13, color: "#1E293B", lineHeight: 1.45 }}>
                <span style={{ fontWeight: 700, color: g.couleur, marginRight: 8 }}>{g.label}</span>
                {a.message}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** L'analyse présentée comme une ordonnance (brouillon tant qu'il manque quelque chose). */
function Ordonnance({ r, active, user, ia, onCompleter, occupe }) {
  // Valeurs tapées dans les cases ; une saisie refusée reste affichée, en rouge
  const initiales = () => Object.fromEntries((r.erreurs_saisie || []).map((e) => [cleSaisie(e.index, e.champ), e.texte]));
  const [valeurs, setValeurs] = useState(initiales);
  useEffect(() => { setValeurs(initiales()); }, [r]); // eslint-disable-line react-hooks/exhaustive-deps
  const erreurs = Object.fromEntries((r.erreurs_saisie || [])
    .filter((e) => valeurs[cleSaisie(e.index, e.champ)] === e.texte)
    .map((e) => [cleSaisie(e.index, e.champ), e.message]));
  const remplies = Object.entries(valeurs).filter(([, v]) => v?.trim());
  const valider = () => {
    if (occupe || !remplies.length) return;
    onCompleter(remplies.map(([cle, texte]) => {
      const [index, champ] = cle.split("|");
      return { index: Number(index), champ, texte };
    }));
  };
  const saisie = active && onCompleter
    ? { valeurs, erreurs, valider, modifier: (cle, v) => setValeurs((x) => ({ ...x, [cle]: v })) }
    : null;

  if (!active) {
    return (
      <div style={{ alignSelf: "flex-start", fontSize: 12, color: MUTED, fontStyle: "italic" }}>
        Version précédente : {r.ordres.map((o) => o.libelle).join(", ")}
      </div>
    );
  }
  const p = r.patient;
  const aPreciser = r.ordres.reduce((n, o) => n + o.manquants.length, 0) + (p.statut === "ok" ? 0 : 1);
  const rejetes = r.etat.rejetes || [];
  const date = new Date().toLocaleDateString("fr-FR", { day: "2-digit", month: "long", year: "numeric" });

  return (
    // flexShrink 0 : dans un fil long, la carte serait rognée et l'alerte critique cachée
    <div data-testid="ordonnance" style={{ alignSelf: "stretch", flexShrink: 0, background: "#fff", border: `1px solid ${BORDER}`, borderRadius: 12,
      boxShadow: "0 1px 6px rgba(15,76,117,.06)", overflow: "hidden" }}>
      <div style={{ padding: "12px 16px", borderBottom: `1px solid ${BORDER}`, background: "#FAFBFD" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: ".04em", textTransform: "uppercase",
            color: r.pret ? GREEN : AMBER }}>
            {r.pret ? "Ordonnance prête à valider" : `Brouillon — ${aPreciser} information${aPreciser > 1 ? "s" : ""} à préciser`}
          </span>
          {r.meta?.extraction_ms != null && (
            <span style={{ fontSize: 11, color: MUTED, marginLeft: "auto" }}>
              {r.meta.modele} · {(r.meta.extraction_ms / 1000).toFixed(1).replace(".", ",")} s
            </span>
          )}
        </div>
        <div style={{ fontSize: 15, fontWeight: 700, color: "#0F172A", marginTop: 4 }}>
          {p.entete || <span style={{ color: "#92400E" }}>Patient à préciser</span>}
          {p.source === "contexte" && <span style={{ fontSize: 11.5, fontWeight: 400, color: MUTED }}> (dossier ouvert)</span>}
        </div>
        {user && (
          <div style={{ fontSize: 12, color: MUTED, marginTop: 2 }}>
            Prescripteur : {[user.title, user.first_name, user.last_name].filter(Boolean).join(" ")} — {date}
          </div>
        )}
      </div>

      <div style={{ padding: "10px 16px 6px" }}>
        <BlocAlertes alertes={r.alertes} />
        {r.ordres.map((o, i) => <LigneOrdonnance key={o.index} o={o} numero={i + 1} saisie={saisie} />)}
        {saisie && remplies.length > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "4px 0 8px" }}>
            <Btn onClick={valider} disabled={occupe} style={{ padding: "6px 14px", fontSize: 12 }}>
              Compléter l'ordonnance
            </Btn>
            <span style={{ fontSize: 11.5, color: MUTED }}>ou Entrée dans une case</span>
          </div>
        )}
        <BlocAnalyseIA ia={ia} />
      </div>

      {rejetes.length > 0 && (
        <div style={{ padding: "6px 16px 10px", fontSize: 11.5, color: MUTED }}>
          Ignoré car absent de la phrase : {rejetes.map((x) => `« ${x.texte} »`).join(", ")}
        </div>
      )}
    </div>
  );
}

export default function WriteOut({ onPrescription, onPatientResolved, onOuvrirChat, patient = null, patients, user = null }) {
  const [input, setInput]       = useState("");
  const [fil, setFil]           = useState([]);      // messages affichés
  const [courant, setCourant]   = useState(null);    // dernier résultat d'analyse
  const [loading, setLoading]   = useState(false);
  const [confirme, setConfirme] = useState(false);   // « je confirme malgré les alertes critiques »
  const basRef = useRef(null);

  useEffect(() => { basRef.current?.scrollIntoView({ behavior: "smooth" }); }, [fil, loading]);

  const contexte = { patient_id: patient?.patient_id ?? null };

  // ── Analyse IA du dossier, en arrière-plan ──────────────────────────────────
  //  Lancée seulement sur une ordonnance complète (pas sur chaque brouillon), puis
  //  relancée si le patient ou les lignes médicamenteuses changent.
  const [ia, setIa] = useState(null);
  const iaRequete = useRef(0);
  const medicaments = courant?.ordres.filter((o) => ["prescrire", "modifier", "arreter"].includes(o.type)) || [];
  const cleIA = courant?.pret && courant.patient.statut === "ok" && medicaments.length
    ? `${courant.patient.patient.patient_id}|${medicaments.map((o) => o.phrase).join("|")}`
    : null;

  useEffect(() => {
    if (!cleIA) { setIa(null); return; }
    const id = ++iaRequete.current;
    setIa({ cle: cleIA, statut: "en_cours" });
    const minuteur = setTimeout(async () => {
      try {
        const r = await analyseIA(courant.etat, contexte);
        if (id === iaRequete.current) setIa({ cle: cleIA, statut: "ok", alertes: r.alertes, ms: r.ms, modele: r.modele });
      } catch {
        if (id === iaRequete.current) setIa({ cle: cleIA, statut: "erreur" });
      }
    }, 500);
    return () => clearTimeout(minuteur);
  }, [cleIA]); // eslint-disable-line react-hooks/exhaustive-deps

  // Seules les règles peuvent bloquer : l'analyse IA reste un complément (le serveur plafonne sa gravité)
  const aConfirmer = !!courant?.bloquant;
  const question = courant?.questions?.[0] || null;
  const ajouter  = (m) => setFil((f) => [...f, m]);

  async function envoyer(texte) {
    const t = (texte ?? "").trim();
    if (!t || loading) return;
    setInput("");
    ajouter({ role: "user", texte: t });
    setLoading(true);
    try {
      const r = question
        ? await analyserNLP(t, contexte, courant.etat, question)
        : await analyserNLP(t, contexte);
      if (r.filtre || r.vide) {
        // Couche primaire : pas d'ordre → on guide au lieu de fabriquer une ligne vide
        const f = r.filtre || { type: "hors_sujet", message: "Aucun ordre identifié dans cette phrase." };
        ajouter({ role: "guide", texte: f.message, type: f.type });
        if (f.patient_id != null) onPatientResolved?.(f.patient_id);   // le patient reste en contexte
        setCourant(null);
      } else {
        setCourant(r);
        setConfirme(false);
        ajouter({ role: "analyse", r });
        if (r.patient.statut === "ok") onPatientResolved?.(r.patient.patient.patient_id);
      }
    } catch (e) {
      ajouter({ role: "erreur", texte: e.message });
    } finally {
      setLoading(false);
    }
  }

  /** Cases « à préciser » remplies : l'ordonnance est mise à jour sur place, sans modèle. */
  async function completer(saisies) {
    if (!courant || loading) return;
    setLoading(true);
    try {
      const r = await completerNLP(courant.etat, saisies, contexte);
      setCourant(r);
      setConfirme(false);
      setFil((f) => {
        const k = f.map((m) => m.role).lastIndexOf("analyse");
        return f.map((m, j) => (j === k ? { ...m, r } : m));
      });
      if (r.patient.statut === "ok") onPatientResolved?.(r.patient.patient.patient_id);
    } catch (e) {
      ajouter({ role: "erreur", texte: e.message });
    } finally {
      setLoading(false);
    }
  }

  async function valider() {
    setLoading(true);
    try {
      const { lignes } = await validerNLP(courant.etat, contexte, confirme);
      lignes.forEach((l) => onPrescription?.({ ...l, is_validated: false, is_cancelled: false }));
      ajouter({ role: "succes", lignes, texte: `Enregistré dans SILLAGE (${lignes.length} ligne${lignes.length > 1 ? "s" : ""}).` });
      setCourant(null);
    } catch (e) {
      ajouter({ role: "erreur", texte: e.details?.alertes ? "Confirmez les alertes critiques avant d'enregistrer." : e.message });
    } finally {
      setLoading(false);
    }
  }

  const derniereAnalyse = fil.map((m) => m.role).lastIndexOf("analyse");

  return (
    <div>
      <div style={{ marginBottom: 16, display: "flex", flexWrap: "wrap", gap: 6 }}>
        <span style={{ fontSize: 12, color: MUTED, marginRight: 4, paddingTop: 4 }}>Exemples :</span>
        {EXEMPLES.map((ex) => (
          <button key={ex} onClick={() => { setCourant(null); setInput(ex); }} title={ex} style={{
            padding: "5px 12px", borderRadius: 20, border: "1px solid #D1D5DB", background: "#fff",
            fontSize: 12, color: "#374151", cursor: "pointer", fontFamily: "'DM Sans', sans-serif",
            maxWidth: 300, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
          }}>{ex}</button>
        ))}
      </div>

      <div style={{ background: CARD, borderRadius: 16, border: `1px solid ${BORDER}`,
        minHeight: 340, maxHeight: 600, overflowY: "auto", padding: "16px 18px",
        display: "flex", flexDirection: "column", gap: 14, boxShadow: "0 2px 12px rgba(0,0,0,.04)" }}>
        {fil.length === 0 && (
          <div style={{ flex: 1, display: "grid", placeItems: "center", color: "#CBD5E1", fontSize: 14, textAlign: "center" }}>
            Dictez ou tapez un ou plusieurs ordres dans une même phrase.<br />
            Seules les informations manquantes vous seront demandées.
          </div>
        )}

        {fil.map((m, i) => {
          if (m.role === "user") return (
            <div key={i} style={{ alignSelf: "flex-end", maxWidth: "80%", background: ACCENT, color: "#fff",
              padding: "10px 16px", borderRadius: "14px 14px 4px 14px", fontSize: 14, lineHeight: 1.5 }}>
              {m.texte}
            </div>
          );
          if (m.role === "erreur") return (
            <div key={i} style={{ alignSelf: "flex-start", background: RED + "10", border: `1.5px solid ${RED}44`,
              borderRadius: "14px 14px 14px 4px", padding: "12px 18px", maxWidth: "85%", fontSize: 13, color: RED }}>
              <span style={{ fontWeight: 700, marginRight: 8 }}>Erreur</span>{m.texte}
            </div>
          );
          if (m.role === "guide") return (
            <div key={i} style={{ alignSelf: "flex-start", maxWidth: "85%", background: "#F8FAFC",
              border: `1px solid ${BORDER}`, borderRadius: "14px 14px 14px 4px", padding: "12px 16px",
              fontSize: 13.5, color: "#334155", lineHeight: 1.5 }}>
              {m.texte}
              {m.type === "question" && onOuvrirChat && (
                <div style={{ marginTop: 10 }}>
                  <button onClick={onOuvrirChat} style={{
                    padding: "6px 14px", borderRadius: 8, border: `1px solid ${ACCENT}`, background: "#fff",
                    color: ACCENT, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "'DM Sans', sans-serif",
                  }}>Ouvrir Doctor AI</button>
                </div>
              )}
            </div>
          );
          if (m.role === "succes") {
            const types = new Set(m.lignes.map(categorie));
            const bouton = (type, label) => types.has(type) && (
              <button key={type} onClick={() => exporterDocuments(m.lignes, user, type)} style={{
                padding: "6px 14px", borderRadius: 8, border: `1px solid ${ACCENT}`, background: "#fff",
                color: ACCENT, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "'DM Sans', sans-serif",
              }}>{label}</button>
            );
            return (
              <div key={i} style={{ alignSelf: "flex-start", background: GREEN + "12", border: `1px solid ${GREEN}44`,
                borderRadius: "14px 14px 14px 4px", padding: "10px 16px", fontSize: 13, color: "#065F46" }}>
                <div style={{ fontWeight: 600 }}>✓ {m.texte}</div>
                <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                  {bouton("ordonnance", "Ordonnance (PDF)")}
                  {bouton("actes", "Demande d'examens et d'actes (PDF)")}
                </div>
              </div>
            );
          }
          return <Ordonnance key={i} r={m.r} active={i === derniereAnalyse} user={user}
            ia={i === derniereAnalyse && courant === m.r ? ia : null}
            onCompleter={courant === m.r ? completer : null} occupe={loading} />;
        })}

        {/* Question en cours — une seule à la fois, réponse libre */}
        {question && !loading && (
          <div style={{ alignSelf: "flex-start", background: AMBER + "18", border: `1.5px solid ${AMBER}44`,
            borderRadius: "14px 14px 14px 4px", padding: "12px 18px", maxWidth: "85%", fontSize: 14, color: "#334155" }}>
            <div>
              <span style={{ fontWeight: 700, color: AMBER, marginRight: 8 }}>
                Question{courant.questions.length > 1 ? ` (1/${courant.questions.length})` : ""}
              </span>
              {question.texte}
            </div>
            {question.cibles?.length > 0 && (
              <div style={{ fontSize: 12, color: MUTED, marginTop: 4 }}>
                Répondez ici, ou remplissez directement les cases orange de l'ordonnance.
              </div>
            )}
            {question.options?.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10 }}>
                {question.options.map((opt) => (
                  <button key={opt} onClick={() => envoyer(opt)} style={{
                    padding: "5px 13px", borderRadius: 16, border: `1.5px solid ${AMBER}`, background: "#fff",
                    color: "#92400E", fontSize: 12.5, fontWeight: 600, cursor: "pointer", fontFamily: "'DM Sans', sans-serif",
                  }}>{opt}</button>
                ))}
              </div>
            )}
            <button onClick={() => setCourant(null)} style={{ marginTop: 8, padding: 0, border: "none",
              background: "none", color: MUTED, fontSize: 11.5, textDecoration: "underline", cursor: "pointer" }}>
              Abandonner et saisir une nouvelle phrase
            </button>
          </div>
        )}

        {/* Validation de l'ordonnance */}
        {courant?.pret && !loading && (
          <div style={{ alignSelf: "stretch", display: "flex", flexDirection: "column", gap: 10,
            padding: "12px 16px", borderRadius: 12, background: GREEN + "0E", border: `1px solid ${GREEN}55` }}>
            <div style={{ fontSize: 13, color: "#334155" }}>
              Relisez l'ordonnance ci-dessus, puis validez : elle sera enregistrée dans SILLAGE.
            </div>
            {aConfirmer && (
              <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 12.5, color: "#7F1D1D", cursor: "pointer" }}>
                <input type="checkbox" checked={confirme} onChange={(e) => setConfirme(e.target.checked)} style={{ marginTop: 2 }} />
                Je confirme avoir pris connaissance des alertes critiques et maintiens la prescription, sous ma responsabilité.
              </label>
            )}
            <div>
              <Btn variant="green" disabled={aConfirmer && !confirme} onClick={valider}
                style={{ padding: "7px 16px", fontSize: 12 }}>
                Valider l'ordonnance
              </Btn>
            </div>
          </div>
        )}

        {loading && (
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <div style={{ width: 18, height: 18, border: "2.5px solid #E5E7EB", borderTopColor: ACCENT2,
              borderRadius: "50%", animation: "spin .7s linear infinite" }} />
            <span style={{ fontSize: 13, color: MUTED }}>Analyse en cours…</span>
          </div>
        )}
        <div ref={basRef} />
      </div>

      <div style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 14 }}>
        <AutocompleteInput
          patients={patients}
          value={input}
          onChange={setInput}
          onSubmit={envoyer}
          loading={loading}
          placeholder={question ? (question.aide || "Votre réponse…") : undefined}
        />
        <Btn onClick={() => envoyer(input)} disabled={loading || !input.trim()}>
          {question ? "Répondre" : "Analyser"}
        </Btn>
      </div>
    </div>
  );
}
