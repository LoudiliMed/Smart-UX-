#!/usr/bin/env python3
# ─────────────────────────────────────────────────────────────────────────────
#  GÉNÉRATEUR DE DONNÉES — fine-tuning NER médical SILLAGE
#
#  Produit des paires (phrase clinique française → JSON structuré) au format
#  chat, pour fine-tuner Llama 3.2 3B en remplacement de l'appel Groq.
#
#  Stratégie : génération par templates avec slots tirés du vrai formulaire
#  de l'application + noms synthétiques pour la généralisation. Couvre les
#  6 intentions : prescrire / stopper / modifier / transfert / signaler / planifier.
#
#  Usage :  python generate_dataset.py --n 3000 --out data
# ─────────────────────────────────────────────────────────────────────────────

import json
import random
import argparse
from pathlib import Path

# ─────────────────────────────────────────────────────────────────────────────
#  SYSTEM PROMPT — DOIT être identique à celui envoyé en inférence (server.js)
# ─────────────────────────────────────────────────────────────────────────────
SYSTEM_PROMPT = (
    "Tu es un assistant NLP médical pour le système SILLAGE. Analyse la phrase "
    "saisie par un personnel hospitalier et extrais les données structurées en JSON.\n\n"
    "Le JSON doit contenir uniquement les champs pertinents parmi :\n"
    "patient, action, medicament, dose, voie, frequence, diagnostic, examen, "
    "allergie, note, service, priorite, chambre.\n\n"
    "Règles :\n"
    "- \"voie\" : Per os | IV | IM | SC | Inhalé | Topique\n"
    "- \"priorite\" : normale | urgente | STAT\n"
    "- \"action\" : prescrire | stopper | modifier | transfert | signaler | planifier\n"
    "- Ne renvoie QUE le JSON, sans backticks ni explication."
)

# ─────────────────────────────────────────────────────────────────────────────
#  FORMULAIRE — les 45 médicaments réels de l'app (database.js DB_MEDICAMENTS)
#  (brand, inn, dosages possibles, voie par défaut)
# ─────────────────────────────────────────────────────────────────────────────
DRUGS = [
    ("Doliprane", "Paracétamol", ["500mg", "1g"], "Per os"),
    ("Perfalgan", "Paracétamol", ["1g"], "IV"),
    ("Advil", "Ibuprofène", ["200mg", "400mg"], "Per os"),
    ("Profenid", "Kétoprofène", ["50mg", "100mg"], "IV"),
    ("Actiskenan", "Morphine", ["5mg", "10mg"], "Per os"),
    ("Topalgic", "Tramadol", ["50mg", "100mg"], "Per os"),
    ("Amoxicilline", "Amoxicilline", ["500mg", "1g"], "Per os"),
    ("Augmentin", "Amoxicilline/Clavulanate", ["1g"], "Per os"),
    ("Clamoxyl", "Amoxicilline", ["1g", "2g"], "IV"),
    ("Zithromax", "Azithromycine", ["250mg", "500mg"], "Per os"),
    ("Flagyl", "Métronidazole", ["250mg", "500mg"], "Per os"),
    ("Ciflox", "Ciprofloxacine", ["250mg", "500mg"], "Per os"),
    ("Rocéphine", "Ceftriaxone", ["1g", "2g"], "IV"),
    ("Vancomycine", "Vancomycine", ["500mg", "1g"], "IV"),
    ("Kardégic", "Acide Acétylsalicylique", ["75mg", "160mg"], "Per os"),
    ("Plavix", "Clopidogrel", ["75mg"], "Per os"),
    ("Xarelto", "Rivaroxaban", ["10mg", "20mg"], "Per os"),
    ("Eliquis", "Apixaban", ["2.5mg", "5mg"], "Per os"),
    ("Lovenox", "Énoxaparine", ["4000UI", "6000UI"], "SC"),
    ("Coumadine", "Warfarine", ["2mg", "5mg"], "Per os"),
    ("Triatec", "Ramipril", ["2.5mg", "5mg"], "Per os"),
    ("Amlor", "Amlodipine", ["5mg", "10mg"], "Per os"),
    ("Bisoprolol", "Bisoprolol", ["2.5mg", "5mg"], "Per os"),
    ("Lasilix", "Furosémide", ["40mg"], "Per os"),
    ("Tahor", "Atorvastatine", ["10mg", "40mg"], "Per os"),
    ("Glucophage", "Metformine", ["500mg", "850mg"], "Per os"),
    ("Lantus", "Insuline Glargine", ["10UI", "20UI"], "SC"),
    ("Ventoline", "Salbutamol", ["100µg"], "Inhalé"),
    ("Solupred", "Prednisolone", ["20mg"], "Per os"),
    ("Mopral", "Oméprazole", ["20mg", "40mg"], "Per os"),
    ("Zophren", "Ondansétron", ["4mg", "8mg"], "IV"),
    ("Keppra", "Lévétiracétam", ["250mg", "500mg"], "Per os"),
    ("Lévothyrox", "Lévothyroxine", ["50µg", "75µg", "100µg"], "Per os"),
    ("Spasfon", "Phloroglucinol", ["80mg"], "Per os"),
    ("Smecta", "Diosmectite", ["3g"], "Per os"),
]

# ─── Entités de slots ─────────────────────────────────────────────────────────
NOMS = [
    "Dupont", "Lefevre", "Hakimi", "Morin", "Tremblay", "Nguyen",   # réels
    "Martin", "Bernard", "Petit", "Durand", "Leroy", "Moreau", "Simon",
    "Laurent", "Garcia", "Roux", "Vincent", "Fournier", "Girard", "Lambert",
    "Mercier", "Bonnet", "Dubois", "Fontaine", "Rousseau", "Blanc", "Guerin",
    "Muller", "Henry", "Robin", "Clement", "Gauthier", "Perrin", "Robert",
    "El Amrani", "Benali", "Da Silva", "Kowalski", "Schmitt", "Lopez",
]
SERVICES = [
    "cardiologie", "neurologie", "réanimation", "chirurgie digestive",
    "chirurgie orthopédique", "maternité", "urgences", "pneumologie",
    "gastro-entérologie", "néphrologie", "oncologie", "USIC", "soins intensifs",
    "médecine interne", "gériatrie",
]
FREQUENCES = [
    "1x/jour", "2x/jour", "3x/jour", "toutes les 6h", "toutes les 8h",
    "toutes les 12h", "matin et soir", "le matin", "au coucher",
    "toutes les 4h si douleur", "en continu", "une fois par semaine",
]
DIAGNOSTICS = [
    "hypertension artérielle", "fibrillation auriculaire", "pneumopathie",
    "infection urinaire", "douleur post-opératoire", "fièvre", "TVP",
    "embolie pulmonaire", "syndrome coronarien aigu", "diabète déséquilibré",
    "crise d'asthme", "anticoagulation préventive", "céphalées", "nausées",
    "insuffisance cardiaque", "BPCO décompensée",
]
EXAMENS = [
    "radiographie thoracique", "scanner abdominal", "IRM cérébrale",
    "échographie cardiaque", "ECG", "bilan sanguin complet", "scanner cérébral",
    "angiographie coronaire", "échographie abdominale", "radiographie du genou",
    "IRM du genou", "scintigraphie cardiaque", "prélèvement bactériologique",
    "gaz du sang", "ponction lombaire",
]
ALLERGIES = [
    "pénicilline", "amoxicilline", "aspirine", "ibuprofène", "iode",
    "produit de contraste", "sulfamides", "morphine", "codéine", "latex",
    "kétoprofène", "céphalosporines", "anesthésiques locaux",
]
CHAMBRES = ["101", "102", "201", "202", "203", "301", "305", "410", "501", "512"]
PRIORITES = [("normale", "normale"), ("urgente", "urgente"),
             ("priorité haute", "urgente"), ("en urgence", "urgente"),
             ("STAT", "STAT"), ("immédiat", "STAT")]

CIVIL = ["", "M. ", "Mme ", "le patient ", "la patiente ", "le patient ",
         "Monsieur ", "Madame "]


def patient_phrase():
    """Renvoie (texte_pour_phrase, valeur_json) pour un patient."""
    nom = random.choice(NOMS)
    return random.choice(CIVIL) + nom, nom


def clean(d):
    """Retire les clés vides → le modèle apprend à n'émettre que le pertinent."""
    return {k: v for k, v in d.items() if v not in (None, "", [])}


def drug_mention():
    """Tire un médicament + la forme exacte mentionnée dans la phrase.

    Renvoie (brand, inn, doses, route, med_txt, med_emit) où :
      - med_txt  = ce qui apparaît dans la phrase (marque, marque minuscule, ou DCI)
      - med_emit = ce que le JSON doit contenir (fidèle au terme mentionné)
    La couche JS (mapNLPToPrescription) fait ensuite le mapping marque↔DCI.
    """
    brand, inn, doses, route = random.choice(DRUGS)
    use_inn = random.random() < 0.35
    if use_inn:
        med_txt = med_emit = inn
    else:
        med_emit = brand
        med_txt = random.choice([brand, brand.lower()])
    return brand, inn, doses, route, med_txt, med_emit


# ─────────────────────────────────────────────────────────────────────────────
#  GÉNÉRATEURS PAR INTENTION — chacun renvoie (phrase, dict_json)
# ─────────────────────────────────────────────────────────────────────────────

def gen_prescrire():
    brand, inn, doses, route, med_txt, med_emit = drug_mention()
    dose = random.choice(doses)
    freq = random.choice(FREQUENCES)
    pt_txt, pt = patient_phrase()
    diag = random.choice(DIAGNOSTICS) if random.random() < 0.4 else None

    templates = [
        f"Prescrire {dose} de {med_txt} {route.lower()} {freq} pour {pt_txt}",
        f"Mettre en place {med_txt} {dose} {freq} chez {pt_txt}",
        f"{pt_txt} : démarrer {med_txt} {dose} {route.lower()}",
        f"Administrer {dose} de {med_txt} en {route.lower()} à {pt_txt} {freq}",
        f"Débuter un traitement par {med_txt} {dose} {freq} pour {pt_txt}",
        f"Ajouter {med_txt} {dose} {route.lower()} {freq} au traitement de {pt_txt}",
    ]
    if route in ("SC", "IV"):
        templates.append(f"Injecter {dose} de {med_txt} en {route} pour {pt_txt}")
    txt = random.choice(templates)
    if diag:
        txt += f" — indication {diag}"

    # N'émettre voie/frequence que si réellement présents dans la phrase
    low = txt.lower()
    voie_present = (route.lower() in low) or (route == "Inhalé" and "inhal" in low)
    freq_present = freq.lower() in low
    js = clean({
        "patient": pt, "action": "prescrire", "medicament": med_emit,
        "dose": dose,
        "voie": route if voie_present else None,
        "frequence": freq if freq_present else None,
        "diagnostic": diag,
    })
    return txt, js


def gen_stopper():
    brand, inn, _, _, med_txt, med_emit = drug_mention()
    pt_txt, pt = patient_phrase()
    note = random.choice([None, "effet indésirable", "fin de traitement",
                          "saignement", "amélioration clinique"])
    templates = [
        f"Arrêter {med_txt} pour {pt_txt}",
        f"Stopper le traitement par {med_txt} chez {pt_txt}",
        f"Suspendre {med_txt} pour {pt_txt}",
        f"Interrompre {med_txt} chez {pt_txt}",
        f"{pt_txt} : ne plus administrer {med_txt}",
    ]
    txt = random.choice(templates)
    if note:
        txt += f" — {note}"
    js = clean({
        "patient": pt, "action": "stopper", "medicament": med_emit,
        "note": note,
    })
    return txt, js


def gen_modifier():
    brand, inn, doses, _, med_txt, med_emit = drug_mention()
    pt_txt, pt = patient_phrase()
    new_dose = random.choice(doses)
    new_freq = random.choice(FREQUENCES)
    use_dose = random.random() < 0.6
    templates_dose = [
        f"Modifier la posologie de {med_txt} à {new_dose} pour {pt_txt}",
        f"Augmenter {med_txt} à {new_dose} chez {pt_txt}",
        f"Réduire {med_txt} à {new_dose} pour {pt_txt}",
        f"Ajuster {med_txt} à {new_dose} chez {pt_txt}",
    ]
    templates_freq = [
        f"Passer {med_txt} de {pt_txt} à {new_freq}",
        f"Modifier la fréquence de {med_txt} à {new_freq} pour {pt_txt}",
        f"Espacer les prises de {med_txt} à {new_freq} chez {pt_txt}",
    ]
    if use_dose:
        txt = random.choice(templates_dose)
        js = clean({"patient": pt, "action": "modifier",
                    "medicament": med_emit, "dose": new_dose})
    else:
        txt = random.choice(templates_freq)
        js = clean({"patient": pt, "action": "modifier",
                    "medicament": med_emit, "frequence": new_freq})
    return txt, js


def gen_transfert():
    pt_txt, pt = patient_phrase()
    src = random.choice(SERVICES)
    dst = random.choice([s for s in SERVICES if s != src])
    prio_txt, prio = random.choice(PRIORITES)
    templates = [
        f"Transfert de {pt_txt} de {src} vers {dst}, {prio_txt}",
        f"Transférer {pt_txt} en {dst}",
        f"Muter {pt_txt} du service de {src} vers {dst}",
        f"Orienter {pt_txt} vers {dst}",
    ]
    txt = random.choice(templates)
    include_prio = "prio" in txt or random.random() < 0.5
    js = clean({
        "patient": pt, "action": "transfert", "service": dst,
        "priorite": prio if include_prio else None,
    })
    return txt, js


def gen_signaler():
    pt_txt, pt = patient_phrase()
    allergie = random.choice(ALLERGIES)
    urgent = random.random() < 0.5
    templates = [
        f"{pt_txt} signale une allergie à {allergie}",
        f"Signaler une allergie à {allergie} pour {pt_txt}",
        f"Noter une intolérance à {allergie} chez {pt_txt}",
        f"Allergie à {allergie} déclarée par {pt_txt}",
        f"Attention : {pt_txt} est allergique à {allergie}",
    ]
    txt = random.choice(templates)
    if urgent:
        txt += " — mettre en dossier urgent"
    js = clean({
        "patient": pt, "action": "signaler", "allergie": allergie,
        "priorite": "urgente" if urgent else None,
    })
    return txt, js


def gen_planifier():
    pt_txt, pt = patient_phrase()
    exam = random.choice(EXAMENS)
    prio_txt, prio = random.choice(PRIORITES)
    chambre = random.choice(CHAMBRES) if random.random() < 0.4 else None
    templates = [
        f"Planifier {exam} pour {pt_txt}",
        f"Programmer {exam} chez {pt_txt}",
        f"{exam.capitalize()} pour {pt_txt}",
        f"Demander {exam} pour {pt_txt}",
        f"Prévoir {exam} chez {pt_txt}",
    ]
    txt = random.choice(templates)
    include_prio = random.random() < 0.5
    if include_prio:
        txt += f" {prio_txt}"
    if chambre:
        txt += f" chambre {chambre}"
    js = clean({
        "patient": pt, "action": "planifier", "examen": exam,
        "priorite": prio if include_prio else None, "chambre": chambre,
    })
    return txt, js


GENERATORS = [
    (gen_prescrire, 0.40),   # le plus fréquent en clinique
    (gen_planifier, 0.15),
    (gen_signaler,  0.12),
    (gen_transfert, 0.12),
    (gen_modifier,  0.11),
    (gen_stopper,   0.10),
]


def sample_one():
    r = random.random()
    cum = 0.0
    for gen, w in GENERATORS:
        cum += w
        if r <= cum:
            return gen()
    return GENERATORS[0][0]()


def to_chat(text, js):
    """Format chat (messages) attendu par Unsloth / Llama 3.2."""
    return {
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": text},
            {"role": "assistant",
             "content": json.dumps(js, ensure_ascii=False)},
        ]
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=3000, help="nombre d'exemples")
    ap.add_argument("--out", type=str, default="data", help="dossier de sortie")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--val-ratio", type=float, default=0.1)
    args = ap.parse_args()

    random.seed(args.seed)
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    # Génère + déduplique sur la phrase
    seen, rows = set(), []
    attempts = 0
    while len(rows) < args.n and attempts < args.n * 20:
        attempts += 1
        text, js = sample_one()
        if text in seen:
            continue
        seen.add(text)
        rows.append(to_chat(text, js))

    random.shuffle(rows)
    n_val = int(len(rows) * args.val_ratio)
    val, train = rows[:n_val], rows[n_val:]

    def dump(path, data):
        with open(path, "w", encoding="utf-8") as f:
            for r in data:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")

    dump(out_dir / "train.jsonl", train)
    dump(out_dir / "val.jsonl", val)

    # Stats de couverture par action
    from collections import Counter
    counts = Counter(json.loads(r["messages"][2]["content"]).get("action")
                     for r in rows)
    print(f"[OK] {len(rows)} exemples generes ({len(train)} train / {len(val)} val)")
    print(f"  -> {out_dir/'train.jsonl'}")
    print(f"  -> {out_dir/'val.jsonl'}")
    print("  Repartition par action :")
    for action, c in counts.most_common():
        print(f"    {action:12s} {c:4d}  ({100*c/len(rows):.1f}%)")


if __name__ == "__main__":
    main()
