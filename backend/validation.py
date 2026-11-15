"""Vérifie la cohérence des fichiers JSON avant de démarrer le serveur.

Lancer à la main :  python -m backend.validation
"""
from . import donnees
from .profil import CHAMPS, TYPES_CALCUL

TYPES_LIEN = ("programme", "pdf", "campagne", "parti")
TYPES_JOURNAL = ("programme", "candidat", "contexte", "outil")


def _verifier_condition(condition: dict, ou: str) -> list[str]:
    problemes = []
    for champ, attendu in condition.items():
        if champ not in CHAMPS:
            problemes.append(f"{ou} : champ inconnu « {champ} ». Champs possibles : {', '.join(sorted(CHAMPS))}")
            continue
        genre, admis = CHAMPS[champ]
        if genre == "bool" and not isinstance(attendu, bool):
            problemes.append(f"{ou} : « {champ} » attend true ou false")
        elif genre == "num":
            ok = (isinstance(attendu, list) and len(attendu) == 2
                  and all(x is None or (isinstance(x, (int, float)) and not isinstance(x, bool)) for x in attendu))
            if not ok:
                problemes.append(f"{ou} : « {champ} » attend un intervalle [min, max] (null = sans borne)")
        elif genre == "cat":
            if not isinstance(attendu, list) or not attendu:
                problemes.append(f"{ou} : « {champ} » attend une liste de valeurs")
            else:
                for v in attendu:
                    if v not in admis:
                        problemes.append(f"{ou} : valeur « {v} » inconnue pour « {champ} ». Admises : {', '.join(sorted(admis))}")
    return problemes


def _verifier_calcul(calc: dict, ou: str) -> list[str]:
    genre = calc.get("type")
    if genre not in TYPES_CALCUL:
        return [f"{ou} : type de calcul inconnu « {genre} ». Types possibles : {', '.join(TYPES_CALCUL)}"]
    if genre == "smic" and not ("cible_net" in calc or "cible_brut" in calc):
        return [f"{ou} : un calcul smic demande cible_net ou cible_brut"]
    if genre == "tva_carburant" and not isinstance(calc.get("taux"), (int, float)):
        return [f"{ou} : un calcul tva_carburant demande un taux"]
    if genre == "montant" and not isinstance(calc.get("euros_an"), (int, float)):
        return [f"{ou} : un calcul montant demande euros_an"]
    return []


def _verifier_textes(c: dict, nom: str) -> list[str]:
    """Champs facultatifs « en_bref », « liens » et « histoire » : vérifiés seulement s'ils sont présents."""
    problemes = []
    ou = f"candidats.json [{nom}]"
    bref = c.get("en_bref")
    if bref is not None and not (isinstance(bref, list) and 1 <= len(bref) <= 4 and all(isinstance(x, str) and x for x in bref)):
        problemes.append(f"{ou} : en_bref doit être une liste de 1 à 4 phrases")
    liens = c.get("liens")
    if liens is not None:
        if not isinstance(liens, list):
            problemes.append(f"{ou} : liens doit être une liste")
        else:
            for i, l in enumerate(liens):
                if not (isinstance(l, dict) and l.get("type") in TYPES_LIEN and isinstance(l.get("titre"), str)
                        and l.get("titre") and isinstance(l.get("url"), str) and l["url"].startswith("https://")):
                    problemes.append(f"{ou} : lien {i + 1} invalide (type parmi {', '.join(TYPES_LIEN)}, titre, url en https://)")
    h = c.get("histoire")
    if h is None:
        return problemes
    if not isinstance(h, dict):
        return problemes + [f"{ou} : histoire doit être un objet"]
    for cle in ("positionnement", "naissance", "presidentielles"):
        if not isinstance(h.get(cle), str) or not h.get(cle):
            problemes.append(f"{ou} : histoire.{cle} doit être un texte")
    if not (isinstance(h.get("parti"), list) and h["parti"] and all(isinstance(x, str) for x in h["parti"])):
        problemes.append(f"{ou} : histoire.parti doit être une liste de phrases")
    reperes = h.get("reperes")
    if not (isinstance(reperes, list) and reperes
            and all(isinstance(r, list) and len(r) == 2 and all(isinstance(x, str) and x for x in r) for r in reperes)):
        problemes.append(f"{ou} : histoire.reperes doit être une liste de paires [date, texte]")
    return problemes


def _verifier_mises_a_jour(ids_themes: set, ids_candidats: set) -> list[str]:
    """Fichiers ajoutés avec les mises à jour automatiques : version, journal, indicateurs, débats."""
    problemes = []
    try:
        version = donnees.version()
        journal = donnees.journal()
        indic = donnees.indicateurs()
        deb = donnees.debats()
    except donnees.ErreurDonnees as e:
        return [str(e)]

    if not isinstance(version.get("numero"), int) or version["numero"] < 1:
        problemes.append("version.json : « numero » doit être un entier à partir de 1")

    for i, e in enumerate(journal if isinstance(journal, list) else []):
        ou = f"journal.json, entrée {i + 1}"
        if not (isinstance(e.get("date"), str) and len(e["date"]) == 10 and e.get("titre") and e.get("detail")):
            problemes.append(f"{ou} : date (AAAA-MM-JJ), titre et detail sont obligatoires")
        if e.get("type") not in TYPES_JOURNAL:
            problemes.append(f"{ou} : type parmi {', '.join(TYPES_JOURNAL)}")
        if e.get("candidat") and e["candidat"] not in ids_candidats:
            problemes.append(f"{ou} : candidat inconnu « {e['candidat']} »")
    if not isinstance(journal, list):
        problemes.append("journal.json doit être une liste")

    vus = set()
    for c in indic.get("indicateurs", []):
        ou = f"indicateurs.json [{c.get('id', '?')}]"
        if c.get("id") in vus:
            problemes.append(f"{ou} : identifiant en double")
        vus.add(c.get("id"))
        for cle in ("nom", "unite", "origine", "explication"):
            if not c.get(cle):
                problemes.append(f"{ou} : clé manquante « {cle} »")
        requis = {"bce": ("flux", "cle"), "bce_ecart": ("flux", "cle", "cle_reference"),
                  "eurostat": ("jeu", "filtres"), "yahoo": ("ticker",)}.get(c.get("source"))
        if requis is None:
            problemes.append(f"{ou} : source inconnue « {c.get('source')} »")
        else:
            problemes += [f"{ou} : une source {c['source']} demande « {cle} »" for cle in requis if not c.get(cle)]
        if c.get("variation", "points") not in ("points", "pourcentage"):
            problemes.append(f"{ou} : variation vaut points ou pourcentage")

    if not (isinstance(deb.get("charte"), list) and deb["charte"]):
        problemes.append("debats.json : « charte » doit être une liste de phrases")
    vus = set()
    for s in deb.get("sujets", []):
        ou = f"debats.json [{s.get('id', '?')}]"
        if not s.get("id") or s["id"] in vus:
            problemes.append(f"{ou} : identifiant manquant ou en double")
        vus.add(s.get("id"))
        for cle in ("affirmation", "pour", "contre"):
            if not isinstance(s.get(cle), str) or not s.get(cle):
                problemes.append(f"{ou} : clé manquante « {cle} »")
        if s.get("theme") not in ids_themes:
            problemes.append(f"{ou} : thème inconnu « {s.get('theme')} »")
        for c in s.get("candidats", []):
            if c not in ids_candidats:
                problemes.append(f"{ou} : candidat inconnu « {c} »")
    return problemes


def valider() -> list[str]:
    problemes: list[str] = []
    try:
        themes = donnees.themes()
        candidats = donnees.candidats()
        params = donnees.parametres()
        donnees.contexte()
        profils = donnees.profils_types()
        conf_m = donnees.matieres()
    except donnees.ErreurDonnees as e:
        return [str(e)]

    ids_themes = {t["id"] for t in themes}
    for cle in ("smic_net_mensuel", "smic_brut_mensuel", "prix_carburant_repli", "consommation_l_100km",
                "tva_normale", "seuil_voiture_quotidienne_km", "echelle_note_perso", "beta_defaut",
                "poids_priorite", "poids_autre", "alpha_profil"):
        if cle not in params:
            problemes.append(f"parametres.json : clé manquante « {cle} »")

    vus = set()
    for c in candidats:
        nom = c.get("id", "?")
        if nom in vus:
            problemes.append(f"candidats.json : identifiant en double « {nom} »")
        vus.add(nom)
        for cle in ("nom", "parti", "couleur", "ligne", "mesures", "lecture_keynes", "lecture_neo", "friction", "scores"):
            if cle not in c:
                problemes.append(f"candidats.json [{nom}] : clé manquante « {cle} »")
        problemes += _verifier_textes(c, nom)
        scores = c.get("scores", {})
        for t in ids_themes:
            v = scores.get(t)
            if not (isinstance(v, list) and len(v) == 2 and all(isinstance(x, (int, float)) and 0 <= x <= 20 for x in v)):
                problemes.append(f"candidats.json [{nom}] : scores.{t} doit être [intérêt, faisabilité], deux notes entre 0 et 20")
        for inconnu in set(scores) - ids_themes:
            problemes.append(f"candidats.json [{nom}] : thème inconnu dans scores « {inconnu} »")
        for i, lev in enumerate(c.get("leviers", [])):
            ou = f"candidats.json [{nom}] levier {i + 1} « {lev.get('mesure', '?')} »"
            p = lev.get("probabilite")
            if not isinstance(p, (int, float)) or not 0 <= p <= 1:
                problemes.append(f"{ou} : probabilite doit être entre 0 et 1")
            if lev.get("calcul"):
                problemes += _verifier_calcul(lev["calcul"], ou)
            for j, eff in enumerate(lev.get("effets", [])):
                if not isinstance(eff.get("points"), (int, float)):
                    problemes.append(f"{ou}, effet {j + 1} : points manquants")
                problemes += _verifier_condition(eff.get("si", {}), f"{ou}, effet {j + 1}")

    for p in profils:
        for prio in p["profil"].get("priorites", []):
            if prio not in ids_themes:
                problemes.append(f"profils_types.json [{p['id']}] : priorité inconnue « {prio} »")

    problemes += _verifier_mises_a_jour(ids_themes, vus)

    for m in conf_m.get("yahoo", []):
        if m.get("devise") not in ("USD", "EUR", "aucune"):
            problemes.append(f"matieres.json [{m.get('id')}] : devise doit valoir USD, EUR ou aucune")
    return problemes


if __name__ == "__main__":
    liste = valider()
    if liste:
        print(f"{len(liste)} problème(s) :")
        for p in liste:
            print(" -", p)
        raise SystemExit(1)
    print("Données valides.")
