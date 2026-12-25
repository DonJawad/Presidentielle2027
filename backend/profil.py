"""Quel programme est le plus favorable à une situation donnée ?

Principe
--------
Chaque candidat a une liste de « leviers » dans candidats.json. Un levier est une
mesure, avec :
  - probabilite : chance estimée que la mesure s'applique vraiment (0 à 1),
  - effets      : règles « si le profil correspond à ces conditions, alors +N points »,
  - calcul      : facultatif, un chiffrage en euros quand l'arithmétique est simple.

Impact attendu d'un levier = somme des points des effets qui correspondent × probabilité.
Note personnelle /20       = 10 + échelle × somme des impacts attendus (bornée 0-20).
Note de vos idées /20     = accord moyen entre vos avis (sujets.json) et la position
                             de chaque candidat, pondéré par l'importance de chaque sujet.
                             Sans aucun avis : note nationale (poids par défaut des thèmes).
Note finale                = beta × note personnelle + (1 − beta) × note de vos idées.

Syntaxe des conditions (clé « si »)
-----------------------------------
  {"statut": ["retraite", "etudiant"]}  le champ vaut l'une de ces valeurs
  {"age": [45, 62]}                     45 ≤ âge < 62 (null = pas de borne)
  {"carriere_longue": true}             booléen
  {}                                    s'applique à tout le monde
Plusieurs clés dans un même « si » = toutes doivent être vraies.
Tous les effets d'un levier qui correspondent s'additionnent.

Types de calcul
---------------
  {"type": "smic", "cible_net": 1600} ou {"cible_brut": 2000}
  {"type": "tva_carburant", "taux": 0.055}
  {"type": "montant", "euros_an": 1000, "precision": "selon le candidat, …"}
"""
from . import donnees, matieres
from .modeles import OPTIONS, STATUTS_ACTIFS, STATUTS_SALARIES
from .notation import note_nationale

TYPES_CALCUL = ("smic", "tva_carburant", "montant")

# Champs utilisables dans les conditions : type et valeurs admises
CHAMPS: dict[str, tuple[str, set | None]] = {
    "age": ("num", None),
    "revenu_net": ("num", None),
    "revenu_smic": ("num", None),
    "debut_carriere": ("num", None),
    "km_an": ("num", None),
    "enfants": ("num", None),
    "voiture": ("cat", {"quotidienne", "occasionnelle", "non"}),
    "actif": ("bool", None),
    "salarie": ("bool", None),
    "carriere_longue": ("bool", None),
    "etudes_longues": ("bool", None),
    "primo_accedant": ("bool", None),
    **{nom: ("cat", set(valeurs)) for nom, valeurs in OPTIONS.items()},
}


def enrichir(profil: dict, params: dict) -> dict:
    """Ajoute au profil les champs calculés utilisés par les conditions."""
    e = dict(profil)
    smic = params["smic_net_mensuel"]
    e["revenu_smic"] = round(profil["revenu_net"] / smic, 3) if smic else 0.0
    e["actif"] = profil["statut"] in STATUTS_ACTIFS
    e["salarie"] = profil["statut"] in STATUTS_SALARIES
    debut = profil.get("debut_carriere")
    e["carriere_longue"] = debut is not None and debut < 20
    e["etudes_longues"] = debut is not None and debut >= 23
    km = profil.get("km_an") or 0
    e["voiture"] = (
        "quotidienne" if km >= params["seuil_voiture_quotidienne_km"]
        else "occasionnelle" if km > 0 else "non"
    )
    e["primo_accedant"] = profil["logement"] == "locataire" and 25 <= profil["age"] <= 45
    return e


def correspond(condition: dict, e: dict) -> bool:
    for champ, attendu in condition.items():
        genre, _ = CHAMPS[champ]
        valeur = e.get(champ)
        if genre == "bool":
            if bool(valeur) is not bool(attendu):
                return False
        elif genre == "num":
            if valeur is None:
                return False
            mini, maxi = attendu
            if mini is not None and valeur < mini:
                return False
            if maxi is not None and valeur >= maxi:
                return False
        else:
            if valeur not in attendu:
                return False
    return True


def _euros(n: float) -> str:
    return f"{n:,.0f}".replace(",", " ") + " €"


def chiffrer(calcul: dict | None, e: dict, params: dict, prix_carburant: float) -> dict | None:
    """Estimation en euros par an, quand elle est calculable simplement."""
    if not calcul:
        return None
    genre = calcul["type"]

    if genre == "smic":
        if not e["salarie"] or e["revenu_net"] <= 0:
            return None
        smic = params["smic_net_mensuel"]
        if "cible_net" in calcul:
            cible = calcul["cible_net"]
        else:
            cible = calcul["cible_brut"] * params["smic_net_mensuel"] / params["smic_brut_mensuel"]
        r = e["revenu_net"]
        if r < smic:            # temps partiel : hausse proportionnelle
            mensuel = r * (cible / smic - 1)
        elif r < cible:         # rattrapage jusqu'au nouveau minimum
            mensuel = cible - r
        else:
            return None
        annuel = mensuel * 12
        return {
            "euros_an": round(annuel),
            "libelle": f"≈ {_euros(annuel)} de salaire net en plus par an, "
                       f"avant la baisse probable de la prime d'activité",
        }

    if genre == "tva_carburant":
        km = e.get("km_an") or 0
        if km <= 0:
            return None
        litres = km * params["consommation_l_100km"] / 100
        baisse = 1 - (1 + calcul["taux"]) / (1 + params["tva_normale"])
        annuel = litres * prix_carburant * baisse
        litres_txt = f"{litres:,.0f}".replace(",", " ")
        prix_txt = f"{prix_carburant:.2f}".replace(".", ",")
        return {
            "euros_an": round(annuel),
            "libelle": f"≈ {_euros(annuel)} d'économie par an ({litres_txt} litres à {prix_txt} €, "
                       f"prix à la pompe baissé de {baisse * 100:.0f} %)",
        }

    if genre == "montant":
        # Montant annoncé par le candidat lui-même : on le restitue tel quel, avec sa précision.
        annuel = calcul["euros_an"]
        precision = calcul.get("precision")
        return {
            "euros_an": round(annuel),
            "libelle": f"≈ {_euros(annuel)} par an" + (f", {precision}" if precision else ""),
        }

    raise ValueError(f"Type de calcul inconnu : {genre}")


def evaluer(candidat: dict, e: dict, params: dict, prix_carburant: float) -> tuple[float, list[dict]]:
    impact = 0.0
    lignes = []
    for levier in candidat.get("leviers", []):
        points = 0
        raisons = []
        for effet in levier["effets"]:
            if correspond(effet["si"], e):
                points += effet["points"]
                raisons.append(effet["pourquoi"])
        if points == 0:
            continue
        attendu = points * levier["probabilite"]
        impact += attendu
        lignes.append({
            "mesure": levier["mesure"],
            "points": points,
            "probabilite": levier["probabilite"],
            "attendu": round(attendu, 2),
            "raisons": raisons,
            "chiffrage": chiffrer(levier.get("calcul"), e, params, prix_carburant) if points > 0 else None,
            "note": levier.get("note"),
        })
    lignes.sort(key=lambda l: abs(l["attendu"]), reverse=True)
    return impact, lignes


def avis_valides(avis: dict, sujets: dict) -> dict[str, dict]:
    """Garde les avis exprimés ; refuse un sujet ou une option inconnus."""
    retenus = {}
    for sid, a in (avis or {}).items():
        if sid not in sujets:
            raise ValueError(f"Sujet inconnu : {sid}")
        if a.get("position") is None:
            continue
        if a["position"] not in [o["id"] for o in sujets[sid]["options"]]:
            raise ValueError(f"Avis inconnu pour « {sujets[sid]['nom']} » : {a['position']}")
        retenus[sid] = a
    return retenus


def accord(candidat_id: str, avis: dict, sujets: dict, importances: dict) -> tuple[float | None, list[dict]]:
    """Note sur 20 de proximité entre vos avis et les positions du candidat, et le détail par sujet.

    Sur un sujet à n options rangées d'un pôle à l'autre, l'accord vaut
    1 − écart / (n − 1) : 100 % pour la même option, 0 % pour l'option opposée.
    """
    total, poids_total, lignes = 0.0, 0.0, []
    for sid, a in avis.items():
        s = sujets[sid]
        pos = s["positions"].get(candidat_id)
        if not pos:
            continue
        ids = [o["id"] for o in s["options"]]
        libelles = {o["id"]: o["libelle"] for o in s["options"]}
        part = 1 - abs(ids.index(a["position"]) - ids.index(pos["option"])) / (len(ids) - 1)
        poids = importances[a.get("importance", "moyen")]["poids"]
        total += poids * part
        poids_total += poids
        lignes.append({"sujet": s["nom"], "sujet_id": sid, "vous": libelles[a["position"]],
                       "candidat": libelles[pos["option"]], "pourquoi": pos["pourquoi"],
                       "accord": round(part * 100), "importance": a.get("importance", "moyen")})
    if not poids_total:
        return None, []
    lignes.sort(key=lambda l: (-importances[l["importance"]]["poids"], -l["accord"]))
    return round(20 * total / poids_total, 2), lignes


def poids_depuis_priorites(priorites: list[str], themes: list[dict], params: dict) -> dict[str, float]:
    if not priorites:
        return {t["id"]: t["poids_defaut"] for t in themes}
    return {
        t["id"]: params["poids_priorite"] if t["id"] in priorites else params["poids_autre"]
        for t in themes
    }


def recommander(profil: dict, beta: float | None = None) -> dict:
    params = donnees.parametres()
    themes = donnees.themes()
    ids_themes = {t["id"] for t in themes}
    inconnues = [p for p in profil.get("priorites", []) if p not in ids_themes]
    if inconnues:
        raise ValueError(f"Priorités inconnues : {', '.join(inconnues)}")

    beta = params["beta_defaut"] if beta is None else beta
    e = enrichir(profil, params)
    poids = poids_depuis_priorites(profil.get("priorites", []), themes, params)
    conf_sujets = donnees.sujets()
    sujets = {s["id"]: s for s in conf_sujets["sujets"]}
    avis = avis_valides(profil.get("avis") or {}, sujets)

    prix_mesure = matieres.prix_gazole_recent()
    prix = prix_mesure or params["prix_carburant_repli"]

    resultats = []
    for c in donnees.candidats():
        impact, lignes = evaluer(c, e, params, prix)
        perso = min(20.0, max(0.0, 10 + params["echelle_note_perso"] * impact))
        prio, _ = note_nationale(c, poids, params["alpha_profil"], themes)
        note_idees, accords = accord(c["id"], avis, sujets, conf_sujets["importances"])
        pays = note_idees if note_idees is not None else prio
        resultats.append({
            "id": c["id"], "nom": c["nom"], "parti": c["parti"], "couleur": c["couleur"],
            "note_finale": round(beta * perso + (1 - beta) * pays, 2),
            "note_perso": round(perso, 2),
            "note_priorites": round(pays, 2),
            "note_idees": note_idees,
            "impact_attendu": round(impact, 2),
            "detail": lignes,
            "accords": accords,
        })
    resultats.sort(key=lambda r: r["note_finale"], reverse=True)
    ecart = resultats[0]["note_finale"] - resultats[1]["note_finale"] if len(resultats) > 1 else None

    return {
        "beta": beta,
        "profil_calcule": {
            "revenu_en_smic": e["revenu_smic"],
            "voiture": e["voiture"],
            "carriere_longue": e["carriere_longue"],
            "primo_accedant": e["primo_accedant"],
            "prix_carburant_utilise": round(prix, 3),
            "prix_carburant_source": "moyenne nationale collectée" if prix_mesure else "valeur de repli (parametres.json)",
        },
        "poids_priorites": poids,
        "mode_pays": "idees" if avis else "national",
        "nb_avis": len(avis),
        "resultats": resultats,
        "ecart_premier_second": round(ecart, 2) if ecart is not None else None,
    }


def par_idees(avis: dict) -> dict:
    """Le résultat du swipe des idées : seulement la proximité avec les positions des candidats.

    Aucune situation personnelle n'est demandée, donc aucun effet sur le porte-monnaie n'est calculé.
    « porteurs » : pour chaque idée likée, les candidats qui la défendent (révélés après coup).
    """
    conf = donnees.sujets()
    sujets = {s["id"]: s for s in conf["sujets"]}
    avis = avis_valides(avis, sujets)
    if not avis:
        raise ValueError("Likez au moins une idée.")
    resultats = []
    for c in donnees.candidats():
        note, accords = accord(c["id"], avis, sujets, conf["importances"])
        if note is None:
            continue
        resultats.append({"id": c["id"], "nom": c["nom"], "parti": c["parti"], "couleur": c["couleur"],
                          "note_finale": note, "note_idees": note, "detail": [], "accords": accords})
    resultats.sort(key=lambda r: r["note_finale"], reverse=True)
    porteurs = []
    for sid, a in avis.items():
        s = sujets[sid]
        option = next(o for o in s["options"] if o["id"] == a["position"])
        porteurs.append({"sujet": s["nom"], "icone": s["icone"], "idee": option.get("court") or option["libelle"],
                         "importance": a.get("importance", "moyen"),
                         "candidats": [r["id"] for r in resultats
                                       if s["positions"].get(r["id"], {}).get("option") == a["position"]]})
    return {"mode": "idees", "nb_avis": len(avis), "resultats": resultats, "porteurs": porteurs}
