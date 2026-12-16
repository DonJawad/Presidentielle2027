"""Vérifie la cohérence des fichiers JSON avant de démarrer le serveur.

Lancer à la main :  python -m backend.validation
"""
import re

from . import config, donnees
from .modeles import Profil
from .profil import CHAMPS, TYPES_CALCUL

TYPES_LIEN = ("programme", "pdf", "campagne", "parti")
TYPES_JOURNAL = ("programme", "candidat", "contexte", "outil")

# Champs facultatifs de la fiche détaillée d'une proposition (programmes.json).
CHAMPS_DETAIL = ("icone", "probleme", "pourquoi", "comment", "cout", "juridique", "but")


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


def _verifier_programmes(prog: dict, ids_candidats: set) -> list[str]:
    """programmes.json : une photo, des sources et des propositions classées par thématique."""
    problemes = []
    ids_themes = {t.get("id") for t in prog.get("themes", [])}
    fiches = prog.get("candidats", {})
    for nom in ids_candidats - set(fiches):
        problemes.append(f"programmes.json : aucun programme pour le candidat « {nom} »")
    for nom, fiche in fiches.items():
        ou = f"programmes.json [{nom}]"
        hors_classement = nom not in ids_candidats
        if hors_classement:
            # Candidat présent seulement dans l'onglet Programmes : son identité est ici.
            for cle in ("nom", "parti", "couleur"):
                if not fiche.get(cle):
                    problemes.append(f"{ou} : « {cle} » obligatoire pour un candidat absent de candidats.json")
        photo = fiche.get("photo")
        if photo is None and not hors_classement:
            problemes.append(f"{ou} : photo obligatoire pour les candidats du classement")
        if photo is not None and (not photo.get("fichier") or not (config.FRONTEND / photo["fichier"]).is_file()):
            problemes.append(f"{ou} : photo introuvable dans frontend/ (« {photo.get('fichier')} »)")
        for s in fiche.get("sources", []):
            if not (s.get("titre") and str(s.get("url", "")).startswith("https://")):
                problemes.append(f"{ou} : source invalide (titre, url en https://)")
        if not fiche.get("themes") and not hors_classement:
            problemes.append(f"{ou} : aucune proposition")
        for bloc in fiche.get("themes", []):
            if bloc.get("id") not in ids_themes:
                problemes.append(f"{ou} : thématique inconnue « {bloc.get('id')} »")
            for i, p in enumerate(bloc.get("propositions", [])):
                if not (isinstance(p.get("titre"), str) and p["titre"].strip()
                        and isinstance(p.get("explication"), str) and p["explication"].strip()):
                    problemes.append(f"{ou} {bloc.get('id')}, proposition {i + 1} : titre et explication obligatoires")
                for cle in CHAMPS_DETAIL:
                    if cle in p and not (isinstance(p[cle], str) and p[cle].strip()):
                        problemes.append(f"{ou} {bloc.get('id')}, proposition {i + 1} : « {cle} » doit être un texte non vide")
    return problemes


def _verifier_parcours(parc: dict, ids_connus: set) -> list[str]:
    """parcours.json : six rubriques par candidat, des listes [date, texte] et des sources en https."""
    problemes = []
    est_liste = lambda l: isinstance(l, list) and all(
        isinstance(x, list) and len(x) == 2 and all(isinstance(y, str) and y.strip() for y in x) for x in l)
    for nom, p in parc.get("candidats", {}).items():
        ou = f"parcours.json [{nom}]"
        if nom not in ids_connus:
            problemes.append(f"{ou} : candidat absent de candidats.json et de programmes.json")
        parti = p.get("parti")
        if parti is not None and not (parti.get("nom") and parti.get("positionnement") and est_liste(parti.get("histoire"))):
            problemes.append(f"{ou} : parti incomplet (nom, positionnement, histoire en paires [date, texte])")
        o = p.get("origines") or {}
        for cle in ("naissance", "famille", "milieu", "milieu_detail"):
            if not (isinstance(o.get(cle), str) and o[cle].strip()):
                problemes.append(f"{ou} : origines.{cle} manquant")
        for cle in ("formation", "emplois", "politique"):
            if not est_liste(p.get(cle)):
                problemes.append(f"{ou} : {cle} doit être une liste de paires [date, texte]")
        for i, a in enumerate(p.get("actualite", [])):
            src = a.get("source") or {}
            if not (isinstance(a.get("date"), str) and len(a["date"]) == 10 and a.get("texte")
                    and src.get("titre") and str(src.get("url", "")).startswith("https://")):
                problemes.append(f"{ou} : actualité {i + 1} incomplète (date AAAA-MM-JJ, texte, source en https)")
        if not p.get("sources") or any(not str(s.get("url", "")).startswith("https://") for s in p["sources"]):
            problemes.append(f"{ou} : au moins une source, adresses en https://")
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
        conf_c = donnees.conso()
        conf_e = donnees.enseignes()
        prog = donnees.programmes()
        parc = donnees.parcours()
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
        try:
            Profil(**p["profil"])
        except Exception as err:   # le profil type doit passer la même validation qu'un formulaire
            detail = err.errors()[0]["msg"] if hasattr(err, "errors") else str(err)
            problemes.append(f"profils_types.json [{p['id']}] : profil invalide ({detail})")
    problemes += _verifier_sujets(vus)
    problemes += _verifier_instituts()
    problemes += _verifier_chiffrage(vus)

    problemes += _verifier_mises_a_jour(ids_themes, vus)

    for m in conf_m.get("yahoo", []):
        if m.get("devise") not in ("USD", "EUR", "aucune"):
            problemes.append(f"matieres.json [{m.get('id')}] : devise doit valoir USD, EUR ou aucune")
    problemes += _verifier_programmes(prog, vus)
    problemes += _verifier_parcours(parc, vus | set(prog.get("candidats", {})))
    vus_c = set()
    for groupe in ("inflation", "produits"):
        for s in conf_c.get(groupe, []):
            ou = f"conso.json [{s.get('id', '?')}]"
            if s.get("id") in vus_c:
                problemes.append(f"{ou} : identifiant en double")
            vus_c.add(s.get("id"))
            if not (isinstance(s.get("idbank"), str) and s["idbank"].isdigit() and len(s["idbank"]) == 9):
                problemes.append(f"{ou} : idbank doit faire 9 chiffres, entre guillemets")
            if groupe == "produits":
                for cle in ("nom", "unite", "famille", "icone"):
                    if not s.get(cle):
                        problemes.append(f"{ou} : « {cle} » manquant")
                if not isinstance(s.get("facteur"), (int, float)) or s["facteur"] <= 0:
                    problemes.append(f"{ou} : facteur doit être un nombre positif")
    problemes += _verifier_enseignes(conf_e)
    return problemes


def _verifier_sujets(ids_candidats: set) -> list[str]:
    """sujets.json : options d'avis, importances, et une position valable pour chaque candidat du classement."""
    try:
        conf = donnees.sujets()
    except donnees.ErreurDonnees as e:
        return [str(e)]
    problemes = []
    imp = conf.get("importances", {})
    if set(imp) != {"beaucoup", "moyen", "peu"} or any(not isinstance(v.get("poids"), (int, float)) or v["poids"] <= 0 for v in imp.values()):
        problemes.append("sujets.json : importances beaucoup, moyen et peu, chacune avec un poids positif")
    vus = set()
    for s in conf.get("sujets", []):
        ou = f"sujets.json [{s.get('id', '?')}]"
        if not s.get("id") or s["id"] in vus:
            problemes.append(f"{ou} : identifiant manquant ou en double")
        vus.add(s.get("id"))
        for cle in ("nom", "question", "icone"):
            if not s.get(cle):
                problemes.append(f"{ou} : « {cle} » manquant")
        options = [o.get("id") for o in s.get("options", [])]
        if len(options) < 2 or len(set(options)) != len(options) or not all(o.get("libelle") for o in s.get("options", [])):
            problemes.append(f"{ou} : au moins deux options, chacune avec un identifiant unique et un libellé")
        positions = s.get("positions", {})
        for c in ids_candidats - set(positions):
            problemes.append(f"{ou} : pas de position pour le candidat « {c} »")
        for c, pos in positions.items():
            if c not in ids_candidats:
                problemes.append(f"{ou} : candidat inconnu « {c} »")
            if pos.get("option") not in options or not pos.get("pourquoi"):
                problemes.append(f"{ou} [{c}] : option inconnue ou « pourquoi » manquant")
    return problemes


def _verifier_chiffrage(ids_candidats: set) -> list[str]:
    """chiffrage.json : un chiffrage par candidat du classement, postes typés, bas ≤ moyen ≤ haut, sources en https."""
    try:
        conf = donnees.charger("chiffrage.json")
    except donnees.ErreurDonnees as e:
        return [str(e)]
    problemes = []
    ref = conf.get("reference", {})
    for cle in ("annee_depart", "pib_depart", "croissance_nominale", "deficit", "deficit_ensuite", "dette_depart",
                "taux_interet_marginal", "montee_en_charge", "horizon"):
        if cle not in ref:
            problemes.append(f"chiffrage.json : référence, clé manquante « {cle} »")
    if str(ref.get("annee_depart")) not in ref.get("deficit", {}):
        problemes.append("chiffrage.json : le déficit de l'année de départ est obligatoire")
    cands = conf.get("candidats", {})
    for c in ids_candidats - set(cands):
        problemes.append(f"chiffrage.json : pas de chiffrage pour le candidat « {c} »")
    for cid, prog in cands.items():
        ou = f"chiffrage.json [{cid}]"
        if cid not in ids_candidats:
            problemes.append(f"{ou} : candidat inconnu")
        if not prog.get("resume") or not prog.get("sources"):
            problemes.append(f"{ou} : résumé et sources obligatoires")
        for s in prog.get("sources", []):
            if not str(s.get("url", "")).startswith("https://"):
                problemes.append(f"{ou} : source sans adresse https")
        for i, p in enumerate(prog.get("postes", [])):
            valeurs = [p.get(n) for n in ("bas", "moyen", "haut")]
            if p.get("type") not in ("depense", "baisse_impots", "recette", "economie") or not p.get("libelle"):
                problemes.append(f"{ou}, poste {i + 1} : type inconnu ou libellé manquant")
            elif not all(isinstance(v, (int, float)) and v >= 0 for v in valeurs) or not valeurs[0] <= valeurs[1] <= valeurs[2]:
                problemes.append(f"{ou}, poste {i + 1} : il faut 0 ≤ bas ≤ moyen ≤ haut")
    return problemes


def _verifier_instituts() -> list[str]:
    """instituts.json : trois instituts au plus, avec alias, logo présent dans frontend/ et dates du scrutin."""
    try:
        conf = donnees.instituts()
    except donnees.ErreurDonnees as e:
        return [str(e)]
    problemes = []
    for cle in ("date_premier_tour", "date_second_tour"):
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(conf.get(cle, ""))):
            problemes.append(f"instituts.json : « {cle} » au format AAAA-MM-JJ")
    if not str(conf.get("source", "")).startswith("https://"):
        problemes.append("instituts.json : « source » doit être une adresse https")
    vus = set()
    for i in conf.get("instituts", []):
        ou = f"instituts.json [{i.get('id', '?')}]"
        if not i.get("id") or i["id"] in vus:
            problemes.append(f"{ou} : identifiant manquant ou en double")
        vus.add(i.get("id"))
        if not i.get("nom") or not i.get("alias"):
            problemes.append(f"{ou} : nom et alias obligatoires")
        logo = i.get("logo") or {}
        if not logo.get("fichier") or not (config.FRONTEND / logo["fichier"]).is_file():
            problemes.append(f"{ou} : logo introuvable dans frontend/ (« {logo.get('fichier')} »)")
    return problemes


def _verifier_enseignes(conf: dict) -> list[str]:
    problemes, vus = [], set()
    for e in conf.get("enseignes", []):
        ou = f"enseignes.json [{e.get('id', '?')}]"
        if not e.get("id") or not e.get("nom") or e["id"] in vus:
            problemes.append(f"{ou} : identifiant ou nom manquant, ou identifiant en double")
        vus.add(e.get("id"))
        try:
            re.compile(e.get("motif") or "")
        except re.error as err:
            problemes.append(f"{ou} : motif invalide ({err})")
        if not e.get("motif"):
            problemes.append(f"{ou} : motif manquant")
    vus = set()
    for p in conf.get("produits", []):
        ou = f"enseignes.json [{p.get('id', '?')}]"
        if p.get("id") in vus:
            problemes.append(f"{ou} : identifiant en double")
        vus.add(p.get("id"))
        for cle in ("nom", "famille", "icone"):
            if not p.get(cle):
                problemes.append(f"{ou} : « {cle} » manquant")
        if bool(p.get("categorie")) == bool(p.get("vrac")):
            problemes.append(f"{ou} : indiquez soit « categorie » (produit emballé), soit « vrac »")
        mesures = ("kg", "piece") if p.get("vrac") else ("kg", "l", "unite", "article")
        if "facteur" in p and not (isinstance(p["facteur"], (int, float)) and p["facteur"] > 0):
            problemes.append(f"{ou} : facteur doit être un nombre positif")
        if "halal" in p and not isinstance(p["halal"], bool):
            problemes.append(f"{ou} : halal vaut true ou false")
        if p.get("mesure") not in mesures:
            problemes.append(f"{ou} : mesure doit valoir {' ou '.join(mesures)}")
    return problemes


if __name__ == "__main__":
    with donnees.depuis(donnees.dossier_actif()):   # contrôle des fichiers JSON, sans base de données
        liste = valider()
    if liste:
        print(f"{len(liste)} problème(s) :")
        for p in liste:
            print(" -", p)
        raise SystemExit(1)
    print("Données valides.")
