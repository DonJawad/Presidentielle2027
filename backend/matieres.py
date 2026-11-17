"""Suivi quotidien des matières premières et des prix à la pompe.

Trois sources :
  - Yahoo Finance (via yfinance) pour les contrats à terme : pétrole, gaz, blé…
    L'historique est téléchargé une fois (5 ans), puis complété par petits morceaux.
  - Le flux officiel « prix des carburants » du ministère de l'Économie
    (data.economie.gouv.fr), qui ne donne que le prix du moment. L'historique
    se construit donc au fil des jours, une photo par jour dans la base SQLite.
  - L'Insee pour l'inflation et les prix de détail mensuels (voir conso.py).

Tout est stocké dans cache/prix.sqlite. Supprimer ce fichier repart de zéro.
"""
import json
import logging
import math
import sqlite3
import threading
from datetime import date, datetime, timedelta

import pandas as pd
import requests

from . import config, conso
from .donnees import matieres as conf_matieres

log = logging.getLogger("matieres")

PERIODES = {"1m": 31, "6m": 183, "1a": 366, "5a": 1830}
CHAMPS_CARBURANTS_DEFAUT = ["gazole_prix", "e10_prix", "sp95_prix", "sp98_prix", "e85_prix", "gplc_prix"]

_verrou = threading.Lock()
_etat = {"en_cours": False}


# ---------------------------------------------------------------- stockage

def _connexion() -> sqlite3.Connection:
    config.CACHE.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(config.BASE_PRIX, timeout=30)
    con.executescript("""
        CREATE TABLE IF NOT EXISTS cours (
            ticker TEXT NOT NULL, date TEXT NOT NULL, cloture REAL NOT NULL,
            PRIMARY KEY (ticker, date));
        CREATE TABLE IF NOT EXISTS pompe (
            date TEXT NOT NULL, carburant TEXT NOT NULL, prix REAL NOT NULL, stations INTEGER,
            PRIMARY KEY (date, carburant));
        CREATE TABLE IF NOT EXISTS meta (cle TEXT PRIMARY KEY, valeur TEXT);
    """)
    return con


def _meta(con, cle, valeur=None):
    if valeur is None:
        ligne = con.execute("SELECT valeur FROM meta WHERE cle = ?", (cle,)).fetchone()
        return ligne[0] if ligne else None
    con.execute("INSERT OR REPLACE INTO meta VALUES (?, ?)", (cle, valeur))
    con.commit()


# ---------------------------------------------------------------- sources

def _telecharger_yahoo(ticker: str, periode: str) -> pd.Series:
    import yfinance as yf  # import local : l'appli démarre même si yfinance pose problème

    hist = yf.Ticker(ticker).history(period=periode, interval="1d", auto_adjust=False)
    if hist is None or hist.empty or "Close" not in hist:
        raise RuntimeError("aucune donnée renvoyée par Yahoo Finance")
    serie = hist["Close"].dropna()
    index = serie.index
    if getattr(index, "tz", None) is not None:
        index = index.tz_localize(None)
    serie.index = pd.DatetimeIndex(index).strftime("%Y-%m-%d")
    return serie[~serie.index.duplicated(keep="last")]


def _champs_carburants(base: str, jeu: str) -> list[str]:
    reponse = requests.get(f"{base}/{jeu}", timeout=config.TIMEOUT_HTTP)
    reponse.raise_for_status()
    corps = reponse.json()
    champs = corps.get("fields") or corps.get("dataset", {}).get("fields") or []
    noms = [c.get("name", "") for c in champs if str(c.get("name", "")).endswith("_prix")]
    return noms or CHAMPS_CARBURANTS_DEFAUT


def _telecharger_pompe(conf: dict) -> list[tuple[str, float, int]]:
    """Prix moyen national de chaque carburant, en €/litre."""
    base = conf["api"].rstrip("/")
    jeu = conf["dataset"]
    champs = conf.get("champs") or _champs_carburants(base, jeu)
    resultats = []
    for champ in champs:
        # Filtre des valeurs aberrantes, que le prix soit publié en euros ou en millièmes d'euro
        filtre = f"({champ} > 0.5 and {champ} < 5) or ({champ} > 500 and {champ} < 5000)"
        reponse = requests.get(
            f"{base}/{jeu}/records",
            params={"select": f"avg({champ}) as moyenne, count({champ}) as stations", "where": filtre, "limit": 1},
            timeout=config.TIMEOUT_HTTP,
        )
        reponse.raise_for_status()
        lignes = reponse.json().get("results") or []
        if not lignes or lignes[0].get("moyenne") is None:
            continue
        moyenne = float(lignes[0]["moyenne"])
        if moyenne > 100:
            moyenne /= 1000
        nom = champ[:-5] if champ.endswith("_prix") else champ
        resultats.append((nom, round(moyenne, 4), int(lignes[0].get("stations") or 0)))
    if not resultats:
        raise RuntimeError("aucun prix exploitable dans le flux des carburants")
    return resultats


# ---------------------------------------------------------------- collecte

def _tickers(conf: dict) -> list[str]:
    tickers = [m["ticker"] for m in conf["yahoo"]]
    change = conf["change"]["ticker"]
    if change not in tickers:
        tickers.append(change)
    return tickers


def rafraichir(force: bool = False) -> dict:
    """Télécharge ce qui manque. Renvoie un résumé ; ne lève pas d'exception réseau."""
    if not _verrou.acquire(blocking=False):
        return {"statut": "deja_en_cours"}
    _etat["en_cours"] = True
    con = None
    try:
        con = _connexion()
        maintenant = datetime.now()
        if not force:
            derniere = _meta(con, "derniere_maj")
            if derniere and maintenant - datetime.fromisoformat(derniere) < timedelta(hours=config.TTL_HEURES):
                return {"statut": "cache_recent", "derniere_maj": derniere}
            tentative = _meta(con, "derniere_tentative")
            if tentative and maintenant - datetime.fromisoformat(tentative) < timedelta(minutes=config.RELANCE_MIN_APRES_ECHEC):
                return {"statut": "attente_apres_echec", "derniere_tentative": tentative}

        conf = conf_matieres()
        erreurs: dict[str, str] = {}
        reussites = 0

        for ticker in _tickers(conf):
            deja = con.execute("SELECT COUNT(*) FROM cours WHERE ticker = ?", (ticker,)).fetchone()[0]
            periode = config.HISTORIQUE_INCREMENT if deja > 20 else config.HISTORIQUE_INITIAL
            try:
                serie = _telecharger_yahoo(ticker, periode)
                con.executemany(
                    "INSERT OR REPLACE INTO cours VALUES (?, ?, ?)",
                    [(ticker, d, float(v)) for d, v in serie.items() if not math.isnan(float(v))],
                )
                con.commit()
                reussites += 1
            except Exception as e:  # une source en panne ne doit pas bloquer les autres
                erreurs[ticker] = f"{type(e).__name__} : {e}"
                log.warning("Échec %s : %s", ticker, e)

        conf_carb = conf.get("carburants", {})
        if conf_carb.get("actif", True):
            try:
                jour = date.today().isoformat()
                lignes = _telecharger_pompe(conf_carb)
                con.executemany(
                    "INSERT OR REPLACE INTO pompe VALUES (?, ?, ?, ?)",
                    [(jour, nom, prix, n) for nom, prix, n in lignes],
                )
                con.commit()
                reussites += 1
            except Exception as e:
                erreurs["carburants"] = f"{type(e).__name__} : {e}"
                log.warning("Échec prix à la pompe : %s", e)

        try:
            conso.collecter(con)            # prix de détail et inflation (Insee, mensuel)
            reussites += 1
        except Exception as e:
            erreurs["insee"] = f"{type(e).__name__} : {e}"
            log.warning("Échec Insee : %s", e)

        horodatage = maintenant.isoformat(timespec="seconds")
        _meta(con, "derniere_tentative", horodatage)
        _meta(con, "erreurs", json.dumps(erreurs, ensure_ascii=False))
        if reussites:
            _meta(con, "derniere_maj", horodatage)
        return {"statut": "ok" if reussites else "echec", "derniere_maj": horodatage if reussites else None, "erreurs": erreurs}
    finally:
        if con is not None:
            con.close()
        _etat["en_cours"] = False
        _verrou.release()


def rafraichir_en_fond(force: bool = False) -> bool:
    """Lance la collecte dans un fil séparé. Renvoie False si une collecte tourne déjà."""
    if _etat["en_cours"]:
        return False
    threading.Thread(target=rafraichir, kwargs={"force": force}, daemon=True).start()
    return True


def en_cours() -> bool:
    return _etat["en_cours"]


def derniere_maj() -> str | None:
    try:
        con = _connexion()
        try:
            return _meta(con, "derniere_maj")
        finally:
            con.close()
    except sqlite3.Error:
        return None


# ---------------------------------------------------------------- lecture

def _variation(actuel: float, reference) -> float | None:
    if reference is None or reference == 0 or pd.isna(reference):
        return None
    return round((actuel / reference - 1) * 100, 2)


def _valeur_avant(serie: pd.Series, jour: pd.Timestamp):
    avant = serie[serie.index <= jour]
    return float(avant.iloc[-1]) if len(avant) else None


def _alleger(serie: pd.Series, decimales: int) -> list[list]:
    if len(serie) > config.POINTS_MAX_GRAPHIQUE:
        pas = math.ceil(len(serie) / config.POINTS_MAX_GRAPHIQUE)
        garde = serie.iloc[::pas]
        if garde.index[-1] != serie.index[-1]:
            garde = pd.concat([garde, serie.iloc[[-1]]])
        serie = garde
    return [[d.strftime("%Y-%m-%d"), round(float(v), decimales + 2)] for d, v in serie.items()]


def prix_gazole_recent() -> float | None:
    """Dernier prix moyen du gazole collecté, ou None. N'accède jamais au réseau."""
    try:
        con = _connexion()
        try:
            ligne = con.execute(
                "SELECT prix FROM pompe WHERE carburant = 'gazole' ORDER BY date DESC LIMIT 1"
            ).fetchone()
        finally:
            con.close()
        return float(ligne[0]) if ligne else None
    except sqlite3.Error:
        return None


def lire(periode: str = "1a") -> dict:
    if periode not in PERIODES:
        raise ValueError(f"Période inconnue : {periode}. Valeurs possibles : {', '.join(PERIODES)}")
    conf = conf_matieres()
    con = _connexion()
    try:
        cours = pd.read_sql_query("SELECT ticker, date, cloture FROM cours", con)
        pompe = pd.read_sql_query("SELECT date, carburant, prix, stations FROM pompe ORDER BY date", con)
        derniere = _meta(con, "derniere_maj")
        tentative = _meta(con, "derniere_tentative")
        erreurs = json.loads(_meta(con, "erreurs") or "{}")
    finally:
        con.close()

    series = []
    if not cours.empty:
        table = cours.pivot(index="date", columns="ticker", values="cloture").sort_index()
        table.index = pd.to_datetime(table.index)
        change_t = conf["change"]["ticker"]
        change = table[change_t].ffill().bfill() if change_t in table else None
    else:
        table, change = None, None

    for m in conf["yahoo"]:
        base = {k: m[k] for k in ("id", "ticker", "nom", "famille", "unite", "decimales", "impact", "hausse_defavorable")}
        if table is None or m["ticker"] not in table:
            series.append({**base, "disponible": False, "erreur": erreurs.get(m["ticker"])})
            continue
        brut = table[m["ticker"]].dropna()
        if m["devise"] == "USD":
            if change is None:
                series.append({**base, "disponible": False, "erreur": "taux de change EUR/USD indisponible"})
                continue
            valeurs = brut * m["facteur"] / change.reindex(brut.index)
        else:
            valeurs = brut * m["facteur"]
        valeurs = valeurs.dropna()
        if valeurs.empty:
            series.append({**base, "disponible": False, "erreur": erreurs.get(m["ticker"])})
            continue

        dernier_jour = valeurs.index[-1]
        actuel = float(valeurs.iloc[-1])
        fenetre = valeurs[valeurs.index >= dernier_jour - timedelta(days=PERIODES[periode])]
        dec = m["decimales"]
        series.append({
            **base,
            "disponible": True,
            "dernier": round(actuel, dec),
            "date": dernier_jour.strftime("%Y-%m-%d"),
            "var_1j": _variation(actuel, float(valeurs.iloc[-2]) if len(valeurs) > 1 else None),
            "var_7j": _variation(actuel, _valeur_avant(valeurs, dernier_jour - timedelta(days=7))),
            "var_1m": _variation(actuel, _valeur_avant(valeurs, dernier_jour - timedelta(days=30))),
            "var_1a": _variation(actuel, _valeur_avant(valeurs, dernier_jour - timedelta(days=365))),
            "var_periode": _variation(actuel, float(fenetre.iloc[0])),
            "min_periode": round(float(fenetre.min()), dec),
            "max_periode": round(float(fenetre.max()), dec),
            "points": _alleger(fenetre, dec),
            "erreur": erreurs.get(m["ticker"]),
        })

    conf_carb = conf.get("carburants", {})
    libelles = conf_carb.get("libelles", {})
    ordre = conf_carb.get("ordre", [])
    carburants = []
    if not pompe.empty:
        pompe["date"] = pd.to_datetime(pompe["date"])
        for nom, groupe in pompe.groupby("carburant"):
            s = groupe.set_index("date")["prix"].sort_index()
            jour = s.index[-1]
            actuel = float(s.iloc[-1])
            carburants.append({
                "id": nom,
                "nom": libelles.get(nom, nom.upper()),
                "prix": round(actuel, 3),
                "date": jour.strftime("%Y-%m-%d"),
                "stations": int(groupe.iloc[-1]["stations"] or 0),
                "var_7j": _variation(actuel, _valeur_avant(s, jour - timedelta(days=7))),
                "var_30j": _variation(actuel, _valeur_avant(s, jour - timedelta(days=30))),
                "jours_historique": int(len(s)),
                "points": [[d.strftime("%Y-%m-%d"), round(float(v), 4)] for d, v in s.items()],
            })
        carburants.sort(key=lambda c: ordre.index(c["id"]) if c["id"] in ordre else 99)

    return {
        "periode": periode,
        "derniere_maj": derniere,
        "derniere_tentative": tentative,
        "en_cours": en_cours(),
        "erreurs": erreurs,
        "series": series,
        "carburants": carburants,
        "erreur_carburants": erreurs.get("carburants"),
    }
