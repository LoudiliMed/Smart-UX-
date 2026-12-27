// ─────────────────────────────────────────────────────────────────────────────
//  Dossiers patients, demandés au serveur
//
//  Le navigateur ne contient aucune donnée patient : la liste arrive après la
//  connexion, le détail (notes, constantes, imagerie) à l'ouverture d'un onglet
//  qui l'affiche. Le serveur ne renvoie que ce que le niveau d'accès autorise.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useEffect } from "react";
import { fetchPatients, fetchDossier } from "../api/client";

/**
 * @param {object|null} user    soignant connecté
 * @param {boolean}     detail  charger aussi le détail de chaque dossier
 * @returns {{ patients: Array, dossiers: object, chargement: boolean, erreur: string|null }}
 */
export function useDossiers(user, detail) {
  const [patients, setPatients] = useState([]);
  const [dossiers, setDossiers] = useState({});   // patient_id → { observations, constantes, imagerie }
  const [listeRecue, setListeRecue] = useState(false);
  const [detailRecu, setDetailRecu] = useState(false);
  const [erreur, setErreur] = useState(null);

  // Nouvelle session : rien ne reste du soignant précédent
  useEffect(() => {
    setPatients([]); setDossiers({}); setListeRecue(false); setDetailRecu(false); setErreur(null);
    if (!user) return undefined;
    let actif = true;
    fetchPatients()
      .then((p) => { if (actif) { setPatients(p); setListeRecue(true); } })
      .catch((e) => { if (actif) setErreur(e.message); });
    return () => { actif = false; };
  }, [user]);

  useEffect(() => {
    if (!detail || !listeRecue || detailRecu) return undefined;
    let actif = true;
    Promise.all(patients.map(async (p) => [p.patient_id, await fetchDossier(p.patient_id)]))
      .then((paires) => { if (actif) { setDossiers(Object.fromEntries(paires)); setDetailRecu(true); } })
      .catch((e) => { if (actif) setErreur(e.message); });
    return () => { actif = false; };
  }, [detail, listeRecue, detailRecu, patients]);

  const chargement = !erreur && (!listeRecue || (detail && !detailRecu));
  return { patients, dossiers, chargement, erreur };
}
