"""Une base PostgreSQL jetable pour les tests.

Par ordre de préférence :
  1. P2027_TEST_DATABASE_URL : une base existante, VIDÉE à chaque test (jamais celle du site !) ;
  2. un serveur temporaire lancé dans un dossier temporaire, avec les programmes
     initdb et pg_ctl de PostgreSQL (dossier P2027_PG_BIN, ou trouvés dans le PATH,
     ou dans C:\\Program Files\\PostgreSQL\\<version>\\bin) ;
  3. sinon, les tests qui ont besoin de la base sont marqués « skipped ».

DATABASE_URL n'est jamais utilisée ici : les tests effacent les tables.
"""
import os
import shutil
import socket
import subprocess
import sys
from pathlib import Path

os.environ["P2027_SANS_COLLECTE"] = "1"

import pytest

from backend import base, config, editorial

# Tout sauf les tables éditoriales, réimportées seulement quand les fichiers changent.
TABLES_VIDEES = ("sondages", "intentions", "cours", "pompe", "insee", "enseignes", "indicateurs", "positions",
                 "arguments", "reactions", "rencontres", "inscriptions", "signalements", "matchs", "reglages")


def _binaires() -> Path | None:
    if os.environ.get("P2027_PG_BIN"):
        return Path(os.environ["P2027_PG_BIN"])
    trouve = shutil.which("initdb")
    if trouve:
        return Path(trouve).parent
    if sys.platform == "win32":
        versions = sorted(Path("C:/Program Files/PostgreSQL").glob("*/bin/initdb.exe"))
        if versions:
            return versions[-1].parent
    return None


def _port_libre() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture(scope="session")
def url_de_test(tmp_path_factory):
    url = os.environ.get("P2027_TEST_DATABASE_URL")
    if url:
        yield url
        return
    dossier_bin = _binaires()
    if dossier_bin is None:
        yield None
        return
    exe = ".exe" if sys.platform == "win32" else ""
    donnees = tmp_path_factory.mktemp("postgres") / "donnees"
    subprocess.run([str(dossier_bin / f"initdb{exe}"), "-D", str(donnees), "-U", "postgres", "-A", "trust",
                    "-E", "UTF8", "--no-locale"], check=True, capture_output=True)
    port = _port_libre()
    # Pas de capture_output ici : le serveur lancé hérite des canaux de sortie et les
    # garderait ouverts, et Python attendrait leur fermeture indéfiniment.
    subprocess.run([str(dossier_bin / f"pg_ctl{exe}"), "-D", str(donnees), "-l", str(donnees.parent / "journal.log"),
                    "-o", f"-p {port} -c listen_addresses=127.0.0.1 -c fsync=off", "-w", "start"],
                   check=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        yield f"postgresql://postgres@127.0.0.1:{port}/postgres"
    finally:
        base.fermer()
        subprocess.run([str(dossier_bin / f"pg_ctl{exe}"), "-D", str(donnees), "-m", "immediate", "stop"],
                       capture_output=True)


@pytest.fixture(autouse=True)
def base_de_test(url_de_test, monkeypatch):
    """Chaque test part de tables vides (sauf l'éditorial, importé depuis backend/data)."""
    monkeypatch.setattr(config, "DATABASE_URL", url_de_test or "")
    if url_de_test:
        with base.connexion() as con:
            con.execute(f"TRUNCATE {', '.join(TABLES_VIDEES)} RESTART IDENTITY CASCADE")
            con.execute("DELETE FROM meta WHERE cle <> ALL(%s)", (list(editorial.CLES_META),))
        editorial.preparer(config.DATA)
    yield


def _sauter_sans_base():
    try:
        return (yield)
    except base.BaseIndisponible:
        pytest.skip("pas de PostgreSQL pour les tests (voir tests/conftest.py)")


@pytest.hookimpl(wrapper=True)
def pytest_runtest_setup(item):     # une fixture qui a besoin de la base
    return (yield from _sauter_sans_base())


@pytest.hookimpl(wrapper=True)
def pytest_runtest_call(item):      # le test lui-même
    return (yield from _sauter_sans_base())
