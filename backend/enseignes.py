"""Prix relevés en magasin, enseigne par enseigne (Open Prices, Open Food Facts).

Les sites des enseignes interdisent l'aspiration automatique de leurs prix et
la bloquent. Open Prices est une base ouverte (licence ODbL) où des bénévoles
enregistrent les prix de leurs tickets de caisse et des étiquettes en rayon,
avec le magasin où ils ont été relevés. On en tire, pour chaque produit :
  - le prix médian de chaque enseigne sur les derniers mois ;
  - la moyenne de ces prix, toutes enseignes confondues.

Les prix sont ramenés à une même unité (kilo, litre ou pièce) pour comparer
des paquets de tailles différentes. Les produits bio et les prix promotionnels
sont écartés, ainsi que les valeurs aberrantes (erreurs de saisie).
"""
import logging
import os
import re
import sqlite3
import statistics
import threading
import time
from datetime import date, timedelta

import requests

from . import config
from .donnees import enseignes as conf_enseignes

log = logging.getLogger("enseignes")

LABELS_BIO = {"en:organic", "en:eu-organic", "fr:ab-agriculture-biologique"}
UNITES = {"kg": {"g": 0.001, "kg": 1.0}, "l": {"ml": 0.001, "cl": 0.01, "l": 1.0}}
PRIX_PAR = {"kg": "KILOGRAM", "piece": "UNIT"}
ECART_ABERRANT = 2.5            # au-delà de 2,5 fois (ou en deçà) la médiane nationale


def _table(con: sqlite3.Connection) -> None:
    con.execute("CREATE TABLE IF NOT EXISTS enseignes (jour TEXT NOT NULL, produit TEXT NOT NULL, "
                "enseigne TEXT NOT NULL, prix REAL NOT NULL, releves INTEGER NOT NULL, dernier TEXT, "
                "PRIMARY KEY (jour, produit, enseigne))")


# ---------------------------------------------------------------- normalisation

def enseigne_de(lieu: dict, motifs: list[tuple[str, re.Pattern]]) -> str | None:
    """Identifiant de l'enseigne d'un magasin OpenStreetMap, ou None si ce n'en est pas une suivie."""
    texte = f"{lieu.get('osm_brand') or ''} | {lieu.get('osm_name') or ''}".lower()
    for ident, motif in motifs:
        if motif.search(texte):
            return ident
    return None


def prix_unitaire(releve: dict, produit: dict) -> float | None:
    """Prix au kilo, au litre ou à la pièce d'un relevé ; None s'il ne convient pas."""
    prix = releve.get("price")
    if releve.get("price_is_discounted") and releve.get("price_without_discount"):
        prix = releve["price_without_discount"]          # prix habituel, pas la promotion
    if not isinstance(prix, (int, float)) or prix <= 0:
        return None
    article = releve.get("product") or {}
    labels = set(releve.get("labels_tags") or []) | set(article.get("labels_tags") or [])
    if labels & LABELS_BIO:
        return None
    mesure = produit["mesure"]
    if produit.get("vrac"):
        return float(prix) if releve.get("price_per") == PRIX_PAR.get(mesure) else None
    quantite, unite = article.get("product_quantity"), (article.get("product_quantity_unit") or "").lower()
    facteur = UNITES.get(mesure, {}).get(unite)
    if not facteur or not isinstance(quantite, (int, float)) or quantite <= 0:
        return None
    return prix / (quantite * facteur)


# ---------------------------------------------------------------- collecte

def _releves(conf: dict, produit: dict) -> list[dict]:
    debut = (date.today() - timedelta(days=conf.get("fenetre_jours", 120))).isoformat()
    params = {"currency": "EUR", "size": 100, "order_by": "-date", "date__gte": debut}
    if produit.get("vrac"):
        params["category_tag"] = produit["vrac"]
    else:
        params["product__categories_tags__contains"] = produit["categorie"]
    tous = []
    for page in range(1, conf.get("pages_max", 5) + 1):
        reponse = requests.get(conf["source"], params={**params, "page": page}, timeout=config.TIMEOUT_HTTP * 3,
                               headers={"User-Agent": "comparateur-presidentielle-2027 (projet etudiant)"})
        reponse.raise_for_status()
        corps = reponse.json()
        tous += corps.get("items", [])
        if page >= corps.get("pages", 1):
            break
        time.sleep(0.4)                       # service bénévole : on reste discret
    return tous


def agreger(releves: list[dict], produit: dict, conf: dict) -> dict[str, tuple[float, int, str]]:
    """{enseigne: (prix médian, nombre de relevés, date du plus récent)}, plus « _toutes »."""
    motifs = [(e["id"], re.compile(e["motif"], re.I)) for e in conf["enseignes"]]
    francais = []
    for r in releves:
        lieu = r.get("location") or {}
        if lieu.get("osm_address_country_code") != "FR":
            continue
        p = prix_unitaire(r, produit)
        if p is not None:
            francais.append((enseigne_de(lieu, motifs), p, r.get("date") or ""))
    if not francais:
        return {}
    mediane = statistics.median(p for _, p, _ in francais)
    francais = [x for x in francais if mediane / ECART_ABERRANT <= x[1] <= mediane * ECART_ABERRANT]
    groupes: dict[str, list] = {"_toutes": francais}
    for x in francais:
        if x[0]:
            groupes.setdefault(x[0], []).append(x)
    return {g: (round(statistics.median(p for _, p, _ in xs), 3), len(xs), max(d for _, _, d in xs))
            for g, xs in groupes.items() if xs}


def collecter(con: sqlite3.Connection) -> int:
    """Relève tous les produits configurés. Appelée par matieres.rafraichir ; lève si tout échoue."""
    _table(con)
    conf = conf_enseignes()
    jour = date.today().isoformat()
    lignes, echecs = [], []
    for produit in conf["produits"]:
        try:
            resultat = agreger(_releves(conf, produit), produit, conf)
        except Exception as e:  # un produit en échec ne bloque pas les autres
            echecs.append(produit["id"])
            log.warning("Open Prices, %s : %s", produit["id"], e)
            continue
        lignes += [(jour, produit["id"], ens, prix, n, dernier) for ens, (prix, n, dernier) in resultat.items()]
    if echecs and len(echecs) == len(conf["produits"]):
        raise RuntimeError("Open Prices injoignable")
    con.execute("DELETE FROM enseignes WHERE jour = ?", (jour,))
    con.executemany("INSERT INTO enseignes VALUES (?, ?, ?, ?, ?, ?)", lignes)
    con.commit()
    return len(lignes)


# Collecte indépendante de celle des marchés : une fois par jour, dans un fil séparé
# (une trentaine de requêtes espacées, soit une à deux minutes).
_verrou = threading.Lock()
_etat = {"en_cours": False, "erreur": None}


def _rafraichir(force: bool) -> None:
    if not _verrou.acquire(blocking=False):
        return
    _etat["en_cours"] = True
    con = None
    try:
        config.CACHE.mkdir(parents=True, exist_ok=True)
        con = sqlite3.connect(config.BASE_PRIX, timeout=30)
        _table(con)
        dernier = con.execute("SELECT MAX(jour) FROM enseignes").fetchone()[0]
        if force or dernier != date.today().isoformat():
            collecter(con)
        _etat["erreur"] = None
    except Exception as e:
        _etat["erreur"] = f"{type(e).__name__} : {e}"
        log.warning("Échec de la collecte Open Prices : %s", e)
    finally:
        if con is not None:
            con.close()
        _etat["en_cours"] = False
        _verrou.release()


def rafraichir_en_fond(force: bool = False) -> None:
    """Lance la collecte si elle n'a pas eu lieu aujourd'hui (ou si force). Ne bloque jamais."""
    if _etat["en_cours"] or os.environ.get("P2027_SANS_COLLECTE") == "1":
        return
    threading.Thread(target=_rafraichir, args=(force,), daemon=True).start()


# ---------------------------------------------------------------- lecture

def lire() -> dict:
    conf = conf_enseignes()
    config.CACHE.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(config.BASE_PRIX, timeout=30)
    try:
        _table(con)
        jour = con.execute("SELECT MAX(jour) FROM enseignes").fetchone()[0]
        rangs = con.execute("SELECT produit, enseigne, prix, releves, dernier FROM enseignes WHERE jour = ?",
                            (jour,)).fetchall() if jour else []
    finally:
        con.close()

    par_produit: dict[str, dict] = {}
    for produit, ens, prix, n, dernier in rangs:
        par_produit.setdefault(produit, {})[ens] = {"prix": prix, "releves": n, "dernier": dernier}

    fiables = conf.get("releves_fiables", 3)
    ids_ens = [e["id"] for e in conf["enseignes"]]
    produits = []
    for p in conf["produits"]:
        brut = par_produit.get(p["id"], {})
        prix = {e: brut[e] for e in ids_ens if e in brut}
        for v in prix.values():
            v["fiable"] = v["releves"] >= fiables
        valeurs = [v["prix"] for v in prix.values()]
        moins_cher = min(prix, key=lambda e: prix[e]["prix"]) if len(prix) > 1 else None
        produits.append({
            "id": p["id"], "nom": p["nom"], "famille": p["famille"], "icone": p["icone"], "mesure": p["mesure"],
            "enseignes": prix,
            "moyenne": round(statistics.fmean(valeurs), 2) if valeurs else None,
            "nb_enseignes": len(valeurs),
            "moins_cher": moins_cher,
            "france": brut.get("_toutes"),
        })

    # Indice par enseigne : écart moyen à la moyenne, sur les produits qu'elle a (relevés fiables seulement)
    indices = []
    for e in conf["enseignes"]:
        ecarts = [p["enseignes"][e["id"]]["prix"] / p["moyenne"] - 1 for p in produits
                  if e["id"] in p["enseignes"] and p["enseignes"][e["id"]]["fiable"] and p["nb_enseignes"] >= 3]
        indices.append({"id": e["id"], "nom": e["nom"], "produits": len(ecarts),
                        "ecart": round(statistics.fmean(ecarts) * 100, 1) if len(ecarts) >= 3 else None})
    return {
        "source": "Open Prices (Open Food Facts), prix relevés par les consommateurs, licence ODbL",
        "jour": jour,
        "fenetre_jours": conf.get("fenetre_jours", 120),
        "enseignes": [{"id": e["id"], "nom": e["nom"]} for e in conf["enseignes"]],
        "indices": indices,
        "produits": produits,
        "disponible": any(p["nb_enseignes"] for p in produits),
        "en_cours": _etat["en_cours"],
        "erreur": _etat["erreur"],
    }
