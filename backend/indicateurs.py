"""Indicateurs économiques et financiers, mis à jour automatiquement.

Trois sources publiques, sans clé ni inscription :
  - BCE (data-api.ecb.europa.eu)      taux d'emprunt à 10 ans, taux directeur ;
  - Eurostat (ec.europa.eu/eurostat)  inflation, chômage, croissance, dette ;
  - Yahoo Finance (via yfinance)      CAC 40, euro-dollar.

La liste des indicateurs est dans data/indicateurs.json : en ajouter un ne
demande aucune ligne de code. Les valeurs sont gardées dans la base PostgreSQL
(table « indicateurs »). Une source en panne ne bloque pas les autres : on
garde alors la dernière valeur connue.

Diagnostic :  python -m backend.indicateurs   (affiche le résultat de chaque source)
"""
import csv
import io
import json
import logging
import threading
from datetime import datetime, timedelta

import requests

from . import base, config, planification
from .donnees import indicateurs as conf_indicateurs

log = logging.getLogger("indicateurs")

URL_BCE = "https://data-api.ecb.europa.eu/service/data"
URL_EUROSTAT = "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data"
SOURCES = ("bce", "bce_ecart", "eurostat", "yahoo")

_verrou = threading.Lock()
_etat = {"en_cours": False}


# ---------------------------------------------------------------- stockage

def _meta(cle):
    with base.connexion() as con:
        return base.lire_meta(con, cle)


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
    try:
        maintenant = datetime.now()
        if not force:
            derniere = _meta("indicateurs_maj")
            if not planification.est_due(derniere, maintenant):
                return {"statut": "a_jour", "derniere_maj": derniere}
            tentative = _meta("indicateurs_tentative")
            if tentative and maintenant - datetime.fromisoformat(tentative) < timedelta(minutes=config.RELANCE_MIN_APRES_ECHEC):
                return {"statut": "attente_apres_echec", "derniere_tentative": tentative}

        erreurs: dict[str, str] = {}
        reussites = 0
        for conf in conf_indicateurs()["indicateurs"]:
            try:
                lignes = telecharger(conf)
                with base.connexion() as con, con.cursor() as cur:
                    cur.executemany("""INSERT INTO indicateurs (id, periode, valeur) VALUES (%s, %s, %s)
                                       ON CONFLICT (id, periode) DO UPDATE SET valeur = EXCLUDED.valeur""",
                                    [(conf["id"], p, v) for p, v in lignes])
                reussites += 1
            except Exception as e:   # une source en panne ne doit pas bloquer les autres
                erreurs[conf["id"]] = f"{type(e).__name__} : {e}"
                log.warning("Échec %s : %s", conf["id"], e)

        horodatage = maintenant.isoformat(timespec="seconds")
        with base.connexion() as con:
            base.ecrire_meta(con, "indicateurs_tentative", horodatage)
            base.ecrire_meta(con, "indicateurs_erreurs", json.dumps(erreurs, ensure_ascii=False))
            if reussites:
                base.ecrire_meta(con, "indicateurs_maj", horodatage)
        return {"statut": "ok" if reussites else "echec",
                "derniere_maj": horodatage if reussites else None, "erreurs": erreurs}
    finally:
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
        return _meta("indicateurs_maj")
    except base.ERREURS:
        return None


# ---------------------------------------------------------------- lecture

def lire() -> dict:
    """Tous les indicateurs avec leur dernière valeur, la précédente et la série courte."""
    conf = conf_indicateurs()
    with base.connexion() as con:
        lignes = con.execute("SELECT id, periode, valeur FROM indicateurs ORDER BY id, periode COLLATE \"C\"").fetchall()
        maj = base.lire_meta(con, "indicateurs_maj")
        tentative = base.lire_meta(con, "indicateurs_tentative")
        erreurs = json.loads(base.lire_meta(con, "indicateurs_erreurs") or "{}")

    series: dict[str, list] = {}
    for l in lignes:
        series.setdefault(l["id"], []).append([l["periode"], l["valeur"]])

    resultat = []
    for c in conf["indicateurs"]:
        fiche = {k: c.get(k) for k in ("id", "nom", "unite", "decimales", "origine", "explication",
                                      "hausse_defavorable", "famille")}
        points = series.get(c["id"], [])[-int(c.get("observations") or config.OBSERVATIONS_INDICATEUR):]
        if not points:
            resultat.append({**fiche, "disponible": False, "erreur": erreurs.get(c["id"])})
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
            **fiche, "disponible": True,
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
