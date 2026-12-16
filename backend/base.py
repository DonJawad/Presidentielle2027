"""Connexion à la base PostgreSQL.

L'adresse de la base est lue dans la variable d'environnement DATABASE_URL, par
exemple :  postgresql://utilisateur:motdepasse@hote:5432/nom_de_la_base

La base vit en dehors de l'application : on peut redéployer, redémarrer ou
changer d'hébergeur sans rien perdre (sur Render, le disque d'un service
gratuit est effacé à chaque déploiement : un fichier SQLite y disparaîtrait).

Un « pool » garde quelques connexions ouvertes et les prête aux requêtes : en
ouvrir une nouvelle à chaque clic coûterait plusieurs dizaines de millisecondes.

Utilisation :
    with base.connexion() as con:
        con.execute("INSERT ...", (valeur,))
    # en sortie du bloc : COMMIT si tout s'est bien passé, ROLLBACK sinon.
"""
import atexit
import logging
import threading
from contextlib import contextmanager
from pathlib import Path

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from . import config

log = logging.getLogger("base")

SCHEMA = Path(__file__).with_name("schema.sql")
VERROU_SCHEMA = 2027_01   # numéro arbitraire, partagé par toutes les instances de l'application

_pool: ConnectionPool | None = None
_url_du_pool: str | None = None
_verrou = threading.Lock()


class BaseIndisponible(RuntimeError):
    """Pas d'adresse de base configurée."""


# Erreurs à attraper quand la base est facultative (un petit encart de la page, par exemple)
ERREURS = (psycopg.Error, BaseIndisponible)


def _ouvrir(url: str) -> ConnectionPool:
    pool = ConnectionPool(url, min_size=1, max_size=config.CONNEXIONS_MAX, open=False,
                          kwargs={"row_factory": dict_row}, name="presidentielle2027")
    pool.open(wait=True, timeout=config.TIMEOUT_BASE)
    with pool.connection() as con:
        # Plusieurs instances peuvent démarrer en même temps : une seule crée les tables.
        con.execute("SELECT pg_advisory_xact_lock(%s)", (VERROU_SCHEMA,))
        con.execute(SCHEMA.read_text(encoding="utf-8"))
    log.info("Base PostgreSQL prête.")
    return pool


def pool() -> ConnectionPool:
    global _pool, _url_du_pool
    url = config.DATABASE_URL
    if not url:
        raise BaseIndisponible(
            "La variable DATABASE_URL n'est pas définie : l'application a besoin d'une base PostgreSQL. "
            "Voir « Base de données » dans le README.")
    if _pool is None or _url_du_pool != url:
        with _verrou:
            if _pool is None or _url_du_pool != url:
                if _pool is not None:
                    _pool.close()
                _pool = _ouvrir(url)
                _url_du_pool = url
    return _pool


@contextmanager
def connexion():
    """Une connexion du pool, dans une transaction : COMMIT à la sortie, ROLLBACK en cas d'exception."""
    with pool().connection() as con:
        yield con


def fermer() -> None:
    global _pool, _url_du_pool
    with _verrou:
        if _pool is not None:
            _pool.close()
        _pool = _url_du_pool = None


atexit.register(fermer)   # scripts en ligne de commande (collecte, migration) : sortie propre


# ---------------------------------------------------------------- table meta

def lire_meta(con, cle: str) -> str | None:
    ligne = con.execute("SELECT valeur FROM meta WHERE cle = %s", (cle,)).fetchone()
    return ligne["valeur"] if ligne else None


def ecrire_meta(con, cle: str, valeur: str | None) -> None:
    con.execute("""INSERT INTO meta (cle, valeur) VALUES (%s, %s)
                   ON CONFLICT (cle) DO UPDATE SET valeur = EXCLUDED.valeur""", (cle, valeur))
