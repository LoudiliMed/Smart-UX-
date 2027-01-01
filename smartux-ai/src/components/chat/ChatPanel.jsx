// ─────────────────────────────────────────────────────────────────────────────
//  ChatPanel — « Doctor AI »
//
//  Le serveur (POST /api/doctor-ai) construit le dossier COMPLET de tous les
//  patients, filtré par les droits du soignant, et le donne au modèle à
//  chaque question. Le navigateur n'envoie que la question et l'historique.
//
//  Chaque réponse arrive en streaming, puis avec ses sources (pastilles
//  cliquables qui montrent l'extrait du dossier) et le résultat de la
//  vérification : les phrases dont un chiffre n'est pas retrouvé dans les
//  sources citées sont signalées « à vérifier ».
//
//  Changer de patient ne vide plus la conversation : le contexte couvre tout
//  l'établissement ; le patient ouvert sert seulement de point de focus.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useReducer, useRef, useCallback, useEffect, Fragment } from "react";
import { ACCENT, MUTED, RED, AMBER, BORDER, CARD } from "../../constants/theme";
import { API_BASE, apiFetch } from "../../api/client";

const etatInitial = { messages: [], enCours: "", attente: false };

function reducteur(etat, action) {
  switch (action.type) {
    case "ENVOI":
      return { ...etat, messages: [...etat.messages, { role: "user", texte: action.texte }], attente: true, enCours: "" };
    case "FRAGMENT":
      return { ...etat, enCours: etat.enCours + action.texte };
    case "FIN":
      return {
        ...etat,
        messages: [...etat.messages, { role: "assistant", texte: etat.enCours, ...action.details }],
        enCours: "", attente: false,
      };
    case "ERREUR":
      return {
        ...etat,
        messages: [...etat.messages, { role: "assistant", erreur: true, texte: action.texte || "Doctor AI est indisponible. Vérifiez que le serveur et Ollama sont démarrés." }],
        enCours: "", attente: false,
      };
    case "NOUVELLE":
      return etatInitial;
    default:
      return etat;
  }
}

// ── Rendu d'une réponse : listes, gras, citations en pastilles ───────────────

const RE_CITATION = /\[((?:REF|P\d+|(?:OBS|CST|IMG|RX|CTL)-\d+)(?:[,;\s]+(?:REF|P\d+|(?:OBS|CST|IMG|RX|CTL)-\d+))*)\]/g;

function Inline({ texte, sources, onSource }) {
  // Découpe : citations [OBS-3, CST-1] et gras **…**
  const morceaux = [];
  let reste = texte, cle = 0;
  const motif = new RegExp(`${RE_CITATION.source}|\\*\\*([^*]+)\\*\\*`, "g");
  let dernier = 0;
  for (const m of reste.matchAll(motif)) {
    if (m.index > dernier) morceaux.push(<Fragment key={cle++}>{reste.slice(dernier, m.index).replace(/\*/g, "")}</Fragment>);
    if (m[1]) {
      for (const id of m[1].split(/[,;\s]+/)) {
        const s = sources?.[id];
        morceaux.push(
          <button key={cle++} onClick={() => s && onSource(id)} title={s ? s.libelle : "Source introuvable dans le dossier"}
            style={{
              fontSize: 10, fontWeight: 700, padding: "0 5px", margin: "0 1px", borderRadius: 4, verticalAlign: "1px",
              border: "none", cursor: s ? "pointer" : "default", fontFamily: "'DM Sans', sans-serif",
              background: s ? ACCENT + "1A" : RED + "22", color: s ? ACCENT : RED,
            }}>{id}</button>,
        );
      }
    } else {
      morceaux.push(<strong key={cle++}>{m[2]}</strong>);
    }
    dernier = m.index + m[0].length;
  }
  if (dernier < reste.length) morceaux.push(<Fragment key={cle++}>{reste.slice(dernier).replace(/\*/g, "")}</Fragment>);
  return morceaux;
}

function Reponse({ m }) {
  const [ouverte, setOuverte] = useState(null);   // source dont l'extrait est affiché
  const sources = Object.fromEntries((m.sources || []).map((s) => [s.id, s]));
  const lignes = m.texte.split(/\n+/).map((l) => l.trim()).filter((l) => l && !/^-{3,}$/.test(l));
  const problemes = m.verification?.problemes || [];

  return (
    <div>
      <div style={{ fontSize: 13, lineHeight: 1.6, color: "#1A1A2E" }}>
        {lignes.map((l, i) => {
          const puce = /^[-*•]\s+/.test(l);
          return (
            <div key={i} style={{ display: "flex", gap: 6, marginTop: i ? 4 : 0, paddingLeft: puce ? 4 : 0 }}>
              {puce && <span style={{ color: MUTED }}>•</span>}
              <span><Inline texte={l.replace(/^[-*•]\s+/, "")} sources={sources} onSource={(id) => setOuverte(ouverte === id ? null : id)} /></span>
            </div>
          );
        })}
      </div>

      {ouverte && sources[ouverte] && (
        <div style={{ marginTop: 8, padding: "8px 10px", borderRadius: 8, background: "#fff",
          border: `1px solid ${BORDER}`, fontSize: 12, color: "#334155", lineHeight: 1.5 }}>
          <div style={{ fontWeight: 700, color: ACCENT, marginBottom: 2 }}>{ouverte} — {sources[ouverte].libelle}</div>
          {sources[ouverte].texte}
        </div>
      )}

      {problemes.length > 0 && (
        <div style={{ marginTop: 8, padding: "7px 10px", borderRadius: 8, background: AMBER + "14",
          borderLeft: `3px solid ${AMBER}`, fontSize: 12, color: "#78350F", lineHeight: 1.45 }}>
          <strong>À vérifier</strong> — {problemes.length === 1 ? "cette affirmation n'est pas confirmée" : "ces affirmations ne sont pas confirmées"} par les sources citées :
          {problemes.map((p, i) => (
            <div key={i} style={{ marginTop: 3 }}>
              « {p.texte.replace(/\*/g, "").replace(/^[-•]\s*/, "")} »
              {p.chiffres && <span style={{ color: MUTED }}> (valeur {p.chiffres.join(", ")} absente du dossier)</span>}
            </div>
          ))}
        </div>
      )}

      {m.sources?.length > 0 && (
        <div style={{ marginTop: 8, fontSize: 11, color: MUTED }}>
          {problemes.length === 0 && m.verification?.ok && <span style={{ color: "#047857", fontWeight: 600 }}>✓ Vérifié · </span>}
          {m.sources.length} source{m.sources.length > 1 ? "s" : ""} du dossier
          {m.meta && <> · {m.meta.modele}{m.meta.backend === "ollama" ? " en local" : ""} · {(m.meta.ms / 1000).toFixed(1).replace(".", ",")} s</>}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  ChatPanel — conteneur avec état
// ─────────────────────────────────────────────────────────────────────────────

/**
 * @param {object}   patient  patient ouvert à l'écran (focus), ou null
 * @param {Function} onClose  fermeture du tiroir
 * @param {string}   moteur   « ollama » (modèle local) ou « groq » (distant), d'après le serveur
 * @param {boolean}  chatOpen si présent, enveloppe le contenu dans un tiroir fixe
 */
export function ChatPanel({ patient, onClose, chatOpen, moteur }) {
  const [etat, dispatch] = useReducer(reducteur, etatInitial);
  const [saisie, setSaisie] = useState("");
  const basRef = useRef(null);

  useEffect(() => {
    if (typeof basRef.current?.scrollIntoView === "function") basRef.current.scrollIntoView({ behavior: "smooth" });
  }, [etat.messages, etat.enCours]);

  const envoyer = useCallback(async (texte) => {
    const question = texte.trim();
    if (!question || etat.attente) return;
    dispatch({ type: "ENVOI", texte: question });
    setSaisie("");
    try {
      const res = await apiFetch(`${API_BASE}/api/doctor-ai`, {
        method: "POST",
        body: JSON.stringify({
          question,
          historique: etat.messages.filter((m) => !m.erreur).map((m) => ({ role: m.role, texte: m.texte })),
          focus_patient_id: patient?.patient_id ?? null,
        }),
      });
      if (!res.ok) { dispatch({ type: "ERREUR" }); return; }

      // Flux SSE d'objets JSON : { t } puis { fin, sources, verification, meta } ou { erreur }
      const lecteur = res.body.getReader();
      const decodeur = new TextDecoder();
      let tampon = "";
      for (;;) {
        const { value, done } = await lecteur.read();
        if (done) break;
        tampon += decodeur.decode(value, { stream: true });
        const blocs = tampon.split("\n\n");
        tampon = blocs.pop();
        for (const bloc of blocs) {
          if (!bloc.startsWith("data: ")) continue;
          const evt = JSON.parse(bloc.slice(6));
          if (evt.t) dispatch({ type: "FRAGMENT", texte: evt.t });
          else if (evt.fin) { dispatch({ type: "FIN", details: { sources: evt.sources, verification: evt.verification, meta: evt.meta } }); return; }
          else if (evt.erreur) { dispatch({ type: "ERREUR", texte: `Doctor AI : ${evt.erreur}` }); return; }
        }
      }
      dispatch({ type: "ERREUR" });
    } catch (e) {
      dispatch({ type: "ERREUR", texte: e.code === "SESSION_EXPIRED" ? "Session expirée — reconnectez-vous." : undefined });
    }
  }, [etat.attente, etat.messages, patient]);

  const contenu = (
    <ChatPanelInner patient={patient} moteur={moteur} etat={etat} saisie={saisie} setSaisie={setSaisie}
      basRef={basRef} envoyer={envoyer} onClose={onClose} nouvelle={() => dispatch({ type: "NOUVELLE" })} />
  );

  if (chatOpen !== undefined) {
    return (
      <div data-testid="chat-drawer" style={{
        position: "fixed", top: 0, right: 0, width: 380, height: "100vh",
        background: CARD, borderLeft: `1px solid ${BORDER}`, boxShadow: "-4px 0 24px rgba(0,0,0,.12)",
        display: "flex", flexDirection: "column", zIndex: 200, animation: "slideInRight .22s ease both",
      }}>{contenu}</div>
    );
  }
  return contenu;
}

// ─────────────────────────────────────────────────────────────────────────────
//  ChatPanelInner — présentation
// ─────────────────────────────────────────────────────────────────────────────

const LIBELLE_MOTEUR = { ollama: "modèle local", groq: "modèle distant, noms masqués" };

const SUGGESTIONS = [
  "Quels examens d'imagerie sont en attente ?",
  "Qui a de la fièvre dans le service ?",
  "Résume le dossier du patient ouvert",
];

function ChatPanelInner({ patient, moteur, etat, saisie, setSaisie, basRef, envoyer, onClose, nouvelle }) {
  const [ecoute, setEcoute] = useState(false);
  const reconnaissance = useRef(null);
  const dictee = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  const envoyerRef = useRef(envoyer);
  useEffect(() => { envoyerRef.current = envoyer; }, [envoyer]);

  useEffect(() => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    const rec = new SR();
    rec.lang = "fr-FR"; rec.continuous = false; rec.interimResults = false;
    rec.onresult = (e) => { const t = e.results[0][0].transcript; setSaisie(t); setEcoute(false); envoyerRef.current(t); };
    rec.onend = () => setEcoute(false);
    reconnaissance.current = rec;
  }, [setSaisie]);

  const basculerDictee = () => {
    if (!reconnaissance.current) return;
    if (ecoute) { reconnaissance.current.stop(); setEcoute(false); }
    else { reconnaissance.current.start(); setEcoute(true); }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div style={{ padding: "14px 18px", borderBottom: `1px solid ${BORDER}`, display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 700, fontSize: 14, color: ACCENT }}>Doctor AI</div>
          <div style={{ fontSize: 11, color: MUTED }}>Dossier complet de l'établissement{LIBELLE_MOTEUR[moteur] ? ` · ${LIBELLE_MOTEUR[moteur]}` : ""}</div>
        </div>
        {etat.messages.length > 0 && (
          <button onClick={nouvelle} title="Effacer la conversation" style={{ background: "none", border: `1px solid ${BORDER}`,
            borderRadius: 6, padding: "3px 8px", fontSize: 11, color: MUTED, cursor: "pointer" }}>Nouvelle conversation</button>
        )}
        <button onClick={onClose} title="Fermer" style={{ background: "none", border: "none", cursor: "pointer", color: MUTED, fontSize: 18, lineHeight: 1, padding: "0 4px" }}>✕</button>
      </div>

      {patient && (
        <div style={{ padding: "7px 18px", background: "#EEF4F9", borderBottom: `1px solid ${BORDER}`, fontSize: 12, color: ACCENT, flexShrink: 0 }}>
          <strong>Patient ouvert :</strong> {patient.first_name} {patient.last_name}
          <span style={{ color: MUTED }}> — vous pouvez interroger tous les patients</span>
        </div>
      )}

      <div style={{ flex: 1, overflowY: "auto", padding: "16px 18px", display: "flex", flexDirection: "column", gap: 12 }}>
        {etat.messages.length === 0 && !etat.attente && (
          <div style={{ fontSize: 12.5, color: MUTED, lineHeight: 1.5 }}>
            Posez une question sur n'importe quel patient. Chaque réponse cite ses sources dans le dossier, et ce qui n'est pas confirmé est signalé.
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10 }}>
              {SUGGESTIONS.filter((s) => patient || !s.includes("patient ouvert")).map((s) => (
                <button key={s} onClick={() => envoyer(s)} style={{ textAlign: "left", padding: "6px 10px", borderRadius: 8,
                  border: `1px solid ${BORDER}`, background: "#fff", fontSize: 12, color: "#334155", cursor: "pointer",
                  fontFamily: "'DM Sans', sans-serif" }}>{s}</button>
              ))}
            </div>
          </div>
        )}

        {etat.messages.map((m, i) => (
          <div key={i} style={{ alignSelf: m.role === "user" ? "flex-end" : "flex-start", maxWidth: m.role === "user" ? "85%" : "96%" }}>
            <div style={{
              background: m.erreur ? "#FEF2F2" : m.role === "user" ? ACCENT : "#F0F4F8",
              color: m.erreur ? RED : m.role === "user" ? "#fff" : "#1A1A2E",
              borderRadius: m.role === "user" ? "14px 14px 4px 14px" : "14px 14px 14px 4px",
              padding: "10px 14px", fontSize: 13, lineHeight: 1.6, border: m.erreur ? `1px solid ${RED}` : "none",
            }}>
              {m.role === "assistant" && !m.erreur ? <Reponse m={m} /> : m.texte}
            </div>
          </div>
        ))}

        {etat.enCours && (
          <div style={{ alignSelf: "flex-start", maxWidth: "96%" }}>
            <div style={{ background: "#F0F4F8", borderRadius: "14px 14px 14px 4px", padding: "10px 14px",
              fontSize: 13, lineHeight: 1.6, color: "#1A1A2E", whiteSpace: "pre-wrap" }}>
              {etat.enCours.replace(/\*\*/g, "")}
              <span style={{ display: "inline-block", width: 6, height: 6, borderRadius: "50%", background: ACCENT, marginLeft: 4, animation: "voicePulse 1s infinite" }} />
            </div>
          </div>
        )}

        {etat.attente && !etat.enCours && (
          <div style={{ alignSelf: "flex-start", fontSize: 12, color: MUTED }}>Lecture du dossier…</div>
        )}
        <div ref={basRef} />
      </div>

      <form onSubmit={(e) => { e.preventDefault(); envoyer(saisie); }}
        style={{ padding: "12px 18px", borderTop: `1px solid ${BORDER}`, display: "flex", gap: 8, flexShrink: 0 }}>
        <input value={saisie} onChange={(e) => setSaisie(e.target.value)} disabled={etat.attente}
          placeholder="Question sur un ou plusieurs patients…"
          style={{ flex: 1, padding: "9px 12px", borderRadius: 8, border: `1px solid ${ecoute ? RED : BORDER}`,
            fontSize: 13, fontFamily: "'DM Sans', sans-serif", outline: "none" }} />
        {dictee && (
          <button type="button" onClick={basculerDictee} title={ecoute ? "Arrêter la dictée" : "Dicter"} style={{
            width: 38, height: 38, borderRadius: 8, border: "none", flexShrink: 0,
            background: ecoute ? RED : ACCENT + "15", color: ecoute ? "#fff" : ACCENT,
            cursor: "pointer", display: "grid", placeItems: "center",
          }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
              <line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>
            </svg>
          </button>
        )}
        <button type="submit" disabled={!saisie.trim() || etat.attente} style={{
          padding: "9px 16px", borderRadius: 8, border: "none", background: ACCENT, color: "#fff",
          fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "'DM Sans', sans-serif",
          opacity: !saisie.trim() || etat.attente ? 0.5 : 1,
        }}>Envoyer</button>
      </form>
      <style>{`@keyframes voicePulse{0%,100%{opacity:1}50%{opacity:.4}}`}</style>
    </div>
  );
}
