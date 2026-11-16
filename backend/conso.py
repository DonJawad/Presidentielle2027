"""Prix de détail et inflation publiés chaque mois par l'Insee, et panier personnel.

Source : banque de données macroéconomiques de l'Insee (API SDMX, sans clé).
Une seule requête rapporte toutes les séries de conso.json ; elles sont rangées
dans la même base SQLite que les matières premières (table « insee »).

Tout le calcul du panier est fait ici : le navigateur n'envoie que la liste
des produits et des quantités, et reçoit les montants.
"""
import logging
import sqlite3
import xml.etree.ElementTree as ET

import requests

from . import config
from .donnees import conso as conf_conso

log = logging.getLogger("conso")

MOIS_HISTORIQUE = 37          # trois ans et le mois courant, pour les courbes


# ---------------------------------------------------------------- collecte

def _telecharger(conf: dict) -> list[tuple[str, str, float]]:
    """Renvoie [(idbank, période AAAA-MM, valeur)] pour toutes les séries configurées."""
    ids = [s["idbank"] for s in conf["inflation"]] + [p["idbank"] for p in conf["produits"]]
    url = f"{conf['source'].rstrip('/')}/{'+'.join(ids)}"
    reponse = requests.get(url, params={"startPeriod": conf.get("debut", "2019-01")}, timeout=config.TIMEOUT_HTTP * 3)
    reponse.raise_for_status()
    racine = ET.fromstring(reponse.content)
    lignes = []
    for serie in racine.iter():
        if not serie.tag.endswith("Series"):
            continue
        idbank = serie.get("IDBANK")
        for obs in serie:
            periode, valeur = obs.get("TIME_PERIOD"), obs.get("OBS_VALUE")
            if idbank and periode and valeur not in (None, "", "NaN"):
                lignes.append((idbank, periode, float(valeur)))
    if not lignes:
        raise RuntimeError("aucune observation dans la réponse de l'Insee")
    return lignes


def collecter(con: sqlite3.Connection) -> int:
    """Met à jour la table insee. Appelée par matieres.rafraichir ; lève en cas d'échec."""
    con.execute("CREATE TABLE IF NOT EXISTS insee (idbank TEXT NOT NULL, periode TEXT NOT NULL, "
                "valeur REAL NOT NULL, PRIMARY KEY (idbank, periode))")
    lignes = _telecharger(conf_conso())
    con.executemany("INSERT OR REPLACE INTO insee VALUES (?, ?, ?)", lignes)
    con.commit()
    return len(lignes)


# ---------------------------------------------------------------- lecture

def _series() -> dict[str, dict[str, float]]:
    """{idbank: {période: valeur}} depuis le cache, sans réseau."""
    config.CACHE.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(config.BASE_PRIX, timeout=30)
    try:
        con.execute("CREATE TABLE IF NOT EXISTS insee (idbank TEXT NOT NULL, periode TEXT NOT NULL, "
                    "valeur REAL NOT NULL, PRIMARY KEY (idbank, periode))")
        rangs = con.execute("SELECT idbank, periode, valeur FROM insee ORDER BY periode").fetchall()
    finally:
        con.close()
    out: dict[str, dict[str, float]] = {}
    for idbank, periode, valeur in rangs:
        out.setdefault(idbank, {})[periode] = valeur
    return out


def _mois_avant(periode: str, n: int) -> str:
    a, m = int(periode[:4]), int(periode[5:7])
    total = a * 12 + (m - 1) - n
    return f"{total // 12:04d}-{total % 12 + 1:02d}"


def _var(actuel, reference):
    if actuel is None or not reference:
        return None
    return round((actuel / reference - 1) * 100, 1)


def lire() -> dict:
    conf = conf_conso()
    series = _series()

    inflation = []
    for s in conf["inflation"]:
        points = sorted(series.get(s["idbank"], {}).items())
        if not points:
            inflation.append({"id": s["id"], "nom": s["nom"], "disponible": False})
            continue
        inflation.append({
            "id": s["id"], "nom": s["nom"], "disponible": True,
            "valeur": points[-1][1], "periode": points[-1][0],
            "precedent": points[-2][1] if len(points) > 1 else None,
            "points": [[p, v] for p, v in points[-MOIS_HISTORIQUE:]],
        })

    produits = []
    for p in conf["produits"]:
        brut = series.get(p["idbank"], {})
        base = {k: p[k] for k in ("id", "nom", "unite", "famille", "icone")}
        if not brut:
            produits.append({**base, "disponible": False})
            continue
        points = sorted((per, v * p["facteur"]) for per, v in brut.items())
        periode, prix = points[-1]
        d = dict(points)
        produits.append({
            **base, "disponible": True,
            "prix": round(prix, 2), "periode": periode,
            "var_1m": _var(prix, d.get(_mois_avant(periode, 1))),
            "var_1a": _var(prix, d.get(_mois_avant(periode, 12))),
            "var_3a": _var(prix, d.get(_mois_avant(periode, 36))),
            "points": [[per, round(v, 3)] for per, v in points[-MOIS_HISTORIQUE:]],
        })

    ensemble = next((i for i in inflation if i["id"] == "ensemble" and i["disponible"]), None)
    return {
        "source": "Insee, indice des prix à la consommation et prix moyens de vente au détail",
        "inflation": inflation,
        "ensemble": ensemble,
        "produits": produits,
        "panier_type": [{"id": p["id"], "quantite": p["quantite_type"]} for p in conf["produits"] if p.get("quantite_type")],
        "disponible": bool(ensemble or any(p["disponible"] for p in produits)),
    }


# ---------------------------------------------------------------- panier

def panier(lignes: list[dict]) -> dict:
    """Coût mensuel d'un panier aujourd'hui, il y a un an, et son « inflation personnelle ».

    Chaque produit est valorisé au dernier mois publié, et au même mois un an
    plus tôt. Les produits sans prix sur l'une des deux dates sont écartés et
    signalés, pour comparer des paniers identiques.
    """
    conf = conf_conso()
    catalogue = {p["id"]: p for p in conf["produits"]}
    series = _series()
    inconnus = [l["id"] for l in lignes if l["id"] not in catalogue]
    if inconnus:
        raise ValueError(f"Produit inconnu : {', '.join(inconnus)}")
    lignes = [l for l in lignes if l["quantite"] > 0]
    if not lignes:
        raise ValueError("Le panier est vide : ajoutez au moins un produit avec une quantité.")

    # Mois de référence : le plus récent publié pour tous les produits du panier
    derniers = [max(series[catalogue[l["id"]]["idbank"]]) for l in lignes if series.get(catalogue[l["id"]]["idbank"])]
    if not derniers:
        raise ValueError("Pas encore de prix collectés : lancez une mise à jour des prix.")
    periode = min(derniers)
    reference = _mois_avant(periode, 12)

    def prix(pid: str, per: str):
        brut = series.get(catalogue[pid]["idbank"], {}).get(per)
        return None if brut is None else brut * catalogue[pid]["facteur"]

    detail, ecartes = [], []
    cout, cout_ref = 0.0, 0.0
    for l in lignes:
        p, p_ref = prix(l["id"], periode), prix(l["id"], reference)
        if p is None or p_ref is None:
            ecartes.append(catalogue[l["id"]]["nom"])
            continue
        c, c_ref = p * l["quantite"], p_ref * l["quantite"]
        cout += c
        cout_ref += c_ref
        detail.append({"id": l["id"], "nom": catalogue[l["id"]]["nom"], "quantite": l["quantite"],
                       "unite": catalogue[l["id"]]["unite"], "prix": round(p, 2), "cout": round(c, 2),
                       "cout_ref": round(c_ref, 2), "ecart": round(c - c_ref, 2), "var": _var(p, p_ref)})
    if not detail:
        raise ValueError("Aucun produit du panier n'a de prix sur les douze derniers mois.")

    # Évolution du coût du même panier, mois par mois, sur trois ans
    historique = []
    for k in range(MOIS_HISTORIQUE - 1, -1, -1):
        per = _mois_avant(periode, k)
        valeurs = [prix(d["id"], per) for d in detail]
        if all(v is not None for v in valeurs):
            historique.append([per, round(sum(v * d["quantite"] for v, d in zip(valeurs, detail)), 2)])

    officielle = None
    ens = next((s for s in conf["inflation"] if s["id"] == "ensemble"), None)
    if ens:
        officielle = series.get(ens["idbank"], {}).get(periode)

    for d in detail:
        d["part_hausse"] = round(d["ecart"] / (cout - cout_ref) * 100, 1) if abs(cout - cout_ref) > 0.005 else None
    detail.sort(key=lambda d: -abs(d["ecart"]))
    return {
        "periode": periode, "reference": reference,
        "cout": round(cout, 2), "cout_ref": round(cout_ref, 2),
        "ecart_mois": round(cout - cout_ref, 2), "ecart_an": round((cout - cout_ref) * 12, 2),
        "inflation_perso": _var(cout, cout_ref),
        "inflation_officielle": officielle,
        "detail": detail, "ecartes": ecartes, "historique": historique,
    }
