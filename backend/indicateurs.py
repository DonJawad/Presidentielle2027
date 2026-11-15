"""Indicateurs économiques et financiers, mis à jour automatiquement.

Trois sources publiques, sans clé ni inscription :
  - BCE (data-api.ecb.europa.eu)      taux d'emprunt à 10 ans, taux directeur ;
  - Eurostat (ec.europa.eu/eurostat)  inflation, chômage, croissance, dette ;
  - Yahoo Finance (via yfinance)      CAC 40, euro-dollar.

La liste des indicateurs est dans data/indicateurs.json : en ajouter un ne
demande aucune ligne de code. Les valeurs sont gardées dans cache/prix.sqlite
(table « indicateurs »). Une source en panne ne bloque pas les autres : on
garde alors la dernière valeur connue.

Diagnostic :  python -m backend.indicateurs   (affiche le résultat de chaque source)
"""
import csv
import io
import json
import logging
import sqlite3
import threading
from datetime import datetime, timedelta

import requests

from . import config, planification
from .donnees import indicateurs as conf_indicateurs

log = logging.getLogger("indicateurs")

URL_BCE = "https://data-api.ecb.europa.eu/service/data"
URL_EUROSTAT = "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data"
SOURCES = ("bce", "bce_ecart", "eurostat", "yahoo")

_verrou = threading.Lock()
_etat = {"en_cours": False}


# ---------------------------------------------------------------- stockage

def _connexion() -> sqlite3.Connection:
    config.CACHE.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(config.BASE_PRIX, timeout=30)
    con.executescript("""
        CREATE TABLE IF NOT EXISTS indicateurs (
            id TEXT NOT NULL, periode TEXT NOT NULL, valeur REAL NOT NULL,
            PRIMARY KEY (id, periode));
        CREATE TABLE IF NOT EXISTS meta (cle TEXT PRIMARY KEY, valeur TEXT);
    """)
    return con


def _meta(con, cle, valeur=None):
    if valeur is None:
        ligne = con.execute("SELECT valeur FROM meta WHERE cle = ?", (cle,)).fetchone()
        return ligne[0] if ligne else None
    con.execute("INSERT OR REPLACE INTO meta VALUES (?, ?)", (cle, valeur))
    con.commit()


# ---------------------------------------------------------------- lecture des formats

def lire_csv_bce(texte: str) -> list[tuple[str, float]]:
    """Réponse « csvdata » de la BCE → [(période, valeur)], du plus ancien au plus récent."""
    lignes = []
    for ligne in csv.DictReader(io.StringIO(texte)):
        periode, valeur = ligne.get("TIME_PERIOD"), ligne.get("OBS_VALUE")
        if not periode or valeur in (None, "", "NaN"):
            continue
        try:
            lignes.append((periode.strip(), float(valeur)))
        except ValueError:
            continue
    if not lignes:
        raise RuntimeError("réponse de la BCE sans observation exploitable")
    return sorted(lignes)


def lire_jsonstat(corps: dict) -> list[tuple[str, float]]:
    """Réponse JSON-stat d'Eurostat → [(période, valeur)].

    Les filtres de la requête ne doivent laisser varier que le temps : toutes
    les autres dimensions ont alors une seule modalité, et le rang d'une valeur
    est directement le rang de sa période.
    """
    try:
        tailles = corps["size"]
        rang_temps = corps["id"].index("time")
        index = corps["dimension"]["time"]["category"]["index"]
        valeurs = corps["value"]
    except (KeyError, ValueError, TypeError) as e:
        raise RuntimeError(f"réponse d'Eurostat inattendue ({e})") from e
    if any(t != 1 for i, t in enumerate(tailles) if i != rang_temps):
        raise RuntimeError("les filtres laissent plusieurs séries : préciser « filtres » dans indicateurs.json")
    if isinstance(valeurs, list):
        valeurs = {str(i): v for i, v in enumerate(valeurs)}
    lignes = []
    for periode, rang in index.items():
        v = valeurs.get(str(rang))
        if v is not None:
            lignes.append((periode, float(v)))
    if not lignes:
        raise RuntimeError("réponse d'Eurostat sans observation")
    return sorted(lignes)


# ---------------------------------------------------------------- sources

def _bce(flux: str, cle: str, observations: int) -> list[tuple[str, float]]:
    reponse = requests.get(
        f"{URL_BCE}/{flux}/{cle}",
        params={"lastNObservations": observations, "format": "csvdata"},
        headers={"Accept": "text/csv"}, timeout=config.TIMEOUT_HTTP,
    )
    reponse.raise_for_status()
    return lire_csv_bce(reponse.text)


def _eurostat(jeu: str, filtres: dict, observations: int) -> list[tuple[str, float]]:
    reponse = requests.get(
        f"{URL_EUROSTAT}/{jeu}",
        params={"format": "JSON", "lang": "FR", "lastTimePeriod": observations, **filtres},
        timeout=config.TIMEOUT_HTTP,
    )
    reponse.raise_for_status()
    return lire_jsonstat(reponse.json())


def _yahoo(ticker: str, observations: int) -> list[tuple[str, float]]:
    from .matieres import _telecharger_yahoo

    serie = _telecharger_yahoo(ticker, "3mo").tail(observations)
    return [(str(d), float(v)) for d, v in serie.items()]


def telecharger(conf: dict) -> list[tuple[str, float]]:
    """Les dernières observations d'un indicateur, selon sa source."""
    n = int(conf.get("observations") or config.OBSERVATIONS_INDICATEUR)
    source = conf["source"]
    if source == "bce":
        return _bce(conf["flux"], conf["cle"], n)
    if source == "bce_ecart":
        # Écart entre deux séries (France moins Allemagne), exprimé en points de pourcentage.
        reference = dict(_bce(conf["flux"], conf["cle_reference"], n))
        return [(p, round(v - reference[p], 4)) for p, v in _bce(conf["flux"], conf["cle"], n) if p in reference]
    if source == "eurostat":
        return _eurostat(conf["jeu"], conf.get("filtres", {}), n)
    if source == "yahoo":
        return _yahoo(conf["ticker"], n)
    raise RuntimeError(f"source inconnue « {source} »")


# ---------------------------------------------------------------- collecte

def rafraichir(force: bool = False) -> dict:
    """Télécharge tous les indicateurs. Renvoie un résumé ; ne lève pas d'exception réseau."""
    if not _verrou.acquire(blocking=False):
        return {"statut": "deja_en_cours"}
    _etat["en_cours"] = True
    con = None
    try:
        con = _connexion()
        maintenant = datetime.now()
        if not force:
            derniere = _meta(con, "indicateurs_maj")
            if not planification.est_due(derniere, maintenant):
                return {"statut": "a_jour", "derniere_maj": derniere}
            tentative = _meta(con, "indicateurs_tentative")
            if tentative and maintenant - datetime.fromisoformat(tentative) < timedelta(minutes=config.RELANCE_MIN_APRES_ECHEC):
                return {"statut": "attente_apres_echec", "derniere_tentative": tentative}

        erreurs: dict[str, str] = {}
        reussites = 0
        for conf in conf_indicateurs()["indicateurs"]:
            try:
                lignes = telecharger(conf)
                con.executemany("INSERT OR REPLACE INTO indicateurs VALUES (?, ?, ?)",
                                [(conf["id"], p, v) for p, v in lignes])
                con.commit()
                reussites += 1
            except Exception as e:   # une source en panne ne doit pas bloquer les autres
                erreurs[conf["id"]] = f"{type(e).__name__} : {e}"
                log.warning("Échec %s : %s", conf["id"], e)

        horodatage = maintenant.isoformat(timespec="seconds")
        _meta(con, "indicateurs_tentative", horodatage)
        _meta(con, "indicateurs_erreurs", json.dumps(erreurs, ensure_ascii=False))
        if reussites:
            _meta(con, "indicateurs_maj", horodatage)
        return {"statut": "ok" if reussites else "echec",
                "derniere_maj": horodatage if reussites else None, "erreurs": erreurs}
    finally:
        if con is not None:
            con.close()
        _etat["en_cours"] = False
        _verrou.release()


def rafraichir_en_fond(force: bool = False) -> bool:
    """Lance la collecte dans un fil séparé si elle est due. Renvoie True si elle démarre."""
    if _etat["en_cours"]:
        return False
    if not force and not planification.est_due(derniere_maj()):
        return False
    threading.Thread(target=rafraichir, kwargs={"force": force}, daemon=True).start()
    return True


def en_cours() -> bool:
    return _etat["en_cours"]


def derniere_maj() -> str | None:
    try:
        con = _connexion()
        try:
            return _meta(con, "indicateurs_maj")
        finally:
            con.close()
    except sqlite3.Error:
        return None


# ---------------------------------------------------------------- lecture

def lire() -> dict:
    """Tous les indicateurs avec leur dernière valeur, la précédente et la série courte."""
    conf = conf_indicateurs()
    con = _connexion()
    try:
        lignes = con.execute("SELECT id, periode, valeur FROM indicateurs ORDER BY id, periode").fetchall()
        maj = _meta(con, "indicateurs_maj")
        tentative = _meta(con, "indicateurs_tentative")
        erreurs = json.loads(_meta(con, "indicateurs_erreurs") or "{}")
    finally:
        con.close()

    series: dict[str, list] = {}
    for identifiant, periode, valeur in lignes:
        series.setdefault(identifiant, []).append([periode, valeur])

    resultat = []
    for c in conf["indicateurs"]:
        base = {k: c.get(k) for k in ("id", "nom", "unite", "decimales", "origine", "explication",
                                      "hausse_defavorable", "famille")}
        points = series.get(c["id"], [])[-int(c.get("observations") or config.OBSERVATIONS_INDICATEUR):]
        if not points:
            resultat.append({**base, "disponible": False, "erreur": erreurs.get(c["id"])})
            continue
        dec = int(c.get("decimales", 1))
        dernier = points[-1][1]
        precedent = points[-2][1] if len(points) > 1 else None
        # Pour un taux, l'écart se lit en points ; pour un cours, en pourcentage.
        if precedent is None:
            ecart = None
        elif c.get("variation") == "pourcentage":
            ecart = round((dernier / precedent - 1) * 100, 2) if precedent else None
        else:
            ecart = round(dernier - precedent, dec + 1)
        resultat.append({
            **base, "disponible": True,
            "valeur": round(dernier, dec), "periode": points[-1][0],
            "precedent": None if precedent is None else round(precedent, dec),
            "periode_precedente": points[-2][0] if len(points) > 1 else None,
            "ecart": ecart, "type_ecart": c.get("variation", "points"),
            "points": [[p, round(v, dec + 1)] for p, v in points],
            "erreur": erreurs.get(c["id"]),
        })

    return {
        "derniere_maj": maj, "derniere_tentative": tentative, "en_cours": en_cours(),
        "prochaine_maj": planification.echeance_suivante(datetime.now()).isoformat(timespec="minutes"),
        "indicateurs": resultat,
    }


if __name__ == "__main__":
    logging.basicConfig(level=logging.WARNING)
    for c in conf_indicateurs()["indicateurs"]:
        try:
            obs = telecharger(c)
            print(f"OK     {c['id']:<16} {obs[-1][0]:<10} {obs[-1][1]:>10}   ({len(obs)} observations)")
        except Exception as e:
            print(f"ÉCHEC  {c['id']:<16} {type(e).__name__} : {e}")
