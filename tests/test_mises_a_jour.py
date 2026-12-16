"""Mises à jour automatiques : planification, indicateurs, synchronisation des données.

Aucun accès réseau : les réponses de la BCE et d'Eurostat sont des extraits au
format réel, et le dépôt distant est un dépôt git créé dans un dossier temporaire.
"""
import json
import os
import shutil
import subprocess
from datetime import datetime

os.environ["P2027_SANS_COLLECTE"] = "1"

import pytest

from backend import config, donnees, indicateurs, planification, synchro

CSV_BCE = """KEY,FREQ,REF_AREA,TIME_PERIOD,OBS_VALUE,OBS_STATUS
IRS.M.FR.L.L40.CI.0000.EUR.N.Z,M,FR,2026-08,4.02,A
IRS.M.FR.L.L40.CI.0000.EUR.N.Z,M,FR,2026-10,4.91,A
IRS.M.FR.L.L40.CI.0000.EUR.N.Z,M,FR,2026-09,4.35,A
"""

JSONSTAT = {
    "version": "2.0", "class": "dataset",
    "id": ["freq", "s_adj", "age", "unit", "sex", "geo", "time"], "size": [1, 1, 1, 1, 1, 1, 3],
    "value": {"0": 8.1, "1": 8.2, "2": 8.4},
    "dimension": {"time": {"category": {"index": {"2026-07": 0, "2026-08": 1, "2026-09": 2}}}},
}


# ---------------------------------------------------------------- planification

@pytest.mark.parametrize("maintenant, attendue", [
    ("2026-11-15T07:30", "2026-11-14T18:00"),
    ("2026-11-15T08:00", "2026-11-15T08:00"),
    ("2026-11-15T12:00", "2026-11-15T08:00"),
    ("2026-11-15T23:10", "2026-11-15T18:00"),
])
def test_echeance_precedente(maintenant, attendue):
    assert planification.echeance_precedente(datetime.fromisoformat(maintenant)) == datetime.fromisoformat(attendue)


def test_mise_a_jour_due():
    midi = datetime.fromisoformat("2026-11-15T12:00")
    assert planification.est_due(None, midi)                         # jamais faite
    assert planification.est_due("2026-11-15T07:59:00", midi)        # faite avant l'échéance de 8 h
    assert not planification.est_due("2026-11-15T08:05:00", midi)    # faite depuis
    assert planification.est_due("n'importe quoi", midi)
    assert planification.echeance_suivante(midi) == datetime.fromisoformat("2026-11-15T18:00")
    assert planification.echeance_suivante(datetime.fromisoformat("2026-11-15T19:00")) == datetime.fromisoformat("2026-11-16T08:00")


# ---------------------------------------------------------------- indicateurs

def test_lecture_des_formats():
    assert indicateurs.lire_csv_bce(CSV_BCE) == [("2026-08", 4.02), ("2026-09", 4.35), ("2026-10", 4.91)]
    assert indicateurs.lire_jsonstat(JSONSTAT)[-1] == ("2026-09", 8.4)
    with pytest.raises(RuntimeError):
        indicateurs.lire_csv_bce("KEY,TIME_PERIOD,OBS_VALUE\n")
    plusieurs_series = {**JSONSTAT, "size": [1, 1, 1, 1, 1, 2, 3]}
    with pytest.raises(RuntimeError):
        indicateurs.lire_jsonstat(plusieurs_series)


@pytest.fixture
def base_temporaire(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "CACHE", tmp_path)
    return tmp_path


def test_collecte_des_indicateurs(base_temporaire, monkeypatch):
    def faux(conf):
        if conf["id"] == "cac40":
            raise RuntimeError("serveur indisponible")
        if conf["id"] == "eurusd":
            return [("2026-11-12", 1.10), ("2026-11-13", 1.111)]
        return [("2026-09", 4.35), ("2026-10", 4.91)]

    monkeypatch.setattr(indicateurs, "telecharger", faux)
    resume = indicateurs.rafraichir(force=True)
    assert resume["statut"] == "ok" and list(resume["erreurs"]) == ["cac40"]

    lus = {i["id"]: i for i in indicateurs.lire()["indicateurs"]}
    assert lus["taux10"]["valeur"] == 4.91 and lus["taux10"]["precedent"] == 4.35
    assert lus["taux10"]["ecart"] == pytest.approx(0.56)             # un taux : écart en points
    assert lus["eurusd"]["ecart"] == pytest.approx(1.0)               # un cours : écart en pourcentage
    assert lus["cac40"]["disponible"] is False and "indisponible" in lus["cac40"]["erreur"]
    # Une collecte réussie n'est pas refaite avant la prochaine échéance
    assert indicateurs.rafraichir()["statut"] == "a_jour"


def test_ecart_entre_deux_series(monkeypatch):
    series = {"FR": [("2026-09", 4.35), ("2026-10", 4.91)], "DE": [("2026-10", 3.31)]}
    monkeypatch.setattr(indicateurs, "_bce", lambda flux, cle, n: series[cle])
    conf = {"source": "bce_ecart", "flux": "IRS", "cle": "FR", "cle_reference": "DE"}
    assert indicateurs.telecharger(conf) == [("2026-10", 1.6)]


# ---------------------------------------------------------------- synchronisation

def _git(dossier, *args):
    subprocess.run(["git", "-C", str(dossier), "-c", "user.name=Test", "-c", "user.email=test@exemple.fr", *args],
                   check=True, capture_output=True)


@pytest.fixture
def depot(tmp_path, monkeypatch):
    """Un dépôt « distant » et son clone, avec les vraies données du projet."""
    if not shutil.which("git"):
        pytest.skip("git absent")
    if not config.DATABASE_URL:
        pytest.skip("pas de PostgreSQL pour les tests (la synchro importe dans la base)")
    distant, clone = tmp_path / "distant", tmp_path / "clone"
    (distant / "backend").mkdir(parents=True)
    shutil.copytree(config.DATA, distant / "backend" / "data")
    _git(distant, "init", "-q", "-b", "main")
    _git(distant, "add", "-A")
    _git(distant, "commit", "-q", "-m", "départ")
    subprocess.run(["git", "clone", "-q", str(distant), str(clone)], check=True, capture_output=True)

    monkeypatch.setattr(config, "RACINE", clone)
    monkeypatch.setattr(config, "DATA", clone / "backend" / "data")
    monkeypatch.setattr(config, "CACHE", clone / "cache")
    monkeypatch.setattr(config, "DONNEES_SYNCHRO", clone / "cache" / "donnees")
    monkeypatch.setattr(config, "SYNCHRO_ACTIVE", True)
    monkeypatch.setattr(synchro, "ETAT", clone / "cache" / "synchro.json")
    return distant


def _publier(distant, numero, modifier=None):
    data = distant / "backend" / "data"
    version = json.loads((data / "version.json").read_text(encoding="utf-8"))
    (data / "version.json").write_text(json.dumps({**version, "numero": numero}), encoding="utf-8")
    if modifier:
        modifier(data)
    _git(distant, "commit", "-q", "-am", f"version {numero}")


def test_synchro_installe_une_nouvelle_version(depot):
    depart = synchro.version_active()["numero"]
    assert synchro.synchroniser(force=True)["statut"] == "a_jour"

    def ajouter_candidat(data):
        candidats = json.loads((data / "candidats.json").read_text(encoding="utf-8"))
        candidats.append({**candidats[0], "id": "nouveau", "nom": "Camille Exemple"})
        (data / "candidats.json").write_text(json.dumps(candidats, ensure_ascii=False), encoding="utf-8")
        # Tout candidat du classement a aussi son programme
        prog = json.loads((data / "programmes.json").read_text(encoding="utf-8"))
        prog["candidats"]["nouveau"] = prog["candidats"][candidats[0]["id"]]
        (data / "programmes.json").write_text(json.dumps(prog, ensure_ascii=False), encoding="utf-8")
        # … et une position sur chacun des sujets du profil
        sujets = json.loads((data / "sujets.json").read_text(encoding="utf-8"))
        for s in sujets["sujets"]:
            s["positions"]["nouveau"] = s["positions"][candidats[0]["id"]]
        (data / "sujets.json").write_text(json.dumps(sujets, ensure_ascii=False), encoding="utf-8")
        # … et ses comptes
        chif = json.loads((data / "chiffrage.json").read_text(encoding="utf-8"))
        chif["candidats"]["nouveau"] = chif["candidats"][candidats[0]["id"]]
        (data / "chiffrage.json").write_text(json.dumps(chif, ensure_ascii=False), encoding="utf-8")

    _publier(depot, depart + 1, ajouter_candidat)
    resume = synchro.synchroniser(force=True)
    assert resume["statut"] == "mis_a_jour" and resume["version"] == depart + 1
    assert donnees.dossier_actif() == config.DONNEES_SYNCHRO
    assert donnees.candidat("nouveau")["nom"] == "Camille Exemple"
    # Les fichiers du projet ne sont pas touchés
    assert "Camille Exemple" not in (config.DATA / "candidats.json").read_text(encoding="utf-8")
    assert synchro.resume()["origine"] == "depot"


def test_synchro_refuse_des_donnees_invalides(depot):
    depart = synchro.version_active()["numero"]

    def casser(data):
        candidats = json.loads((data / "candidats.json").read_text(encoding="utf-8"))
        candidats[0]["scores"]["pouvoir_achat"] = [35, 2]            # note hors de l'échelle
        (data / "candidats.json").write_text(json.dumps(candidats, ensure_ascii=False), encoding="utf-8")

    _publier(depot, depart + 1, casser)
    resume = synchro.synchroniser(force=True)
    assert resume["statut"] == "echec" and "refusée" in resume["erreur"]
    assert synchro.version_active()["numero"] == depart
    assert donnees.dossier_actif() == config.DATA
    assert "refusée" in synchro.resume()["erreur"]


def test_le_projet_reprend_la_main_apres_un_git_pull(depot, monkeypatch):
    depart = synchro.version_active()["numero"]
    _publier(depot, depart + 1)
    synchro.synchroniser(force=True)
    assert donnees.dossier_actif() == config.DONNEES_SYNCHRO
    # « git pull » : les fichiers du projet atteignent la même version, ils redeviennent la référence
    (config.DATA / "version.json").write_text(json.dumps({"numero": depart + 1}), encoding="utf-8")
    assert donnees.dossier_actif() == config.DATA


def test_sans_depot_ni_adresse(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "RACINE", tmp_path)
    monkeypatch.setattr(config, "CACHE", tmp_path / "cache")
    monkeypatch.setattr(config, "URL_DONNEES", "")
    monkeypatch.setattr(synchro, "ETAT", tmp_path / "cache" / "synchro.json")
    assert synchro.synchroniser(force=True)["statut"] == "sans_source"


# ---------------------------------------------------------------- API

def test_api_etat_et_journal(base_temporaire, monkeypatch):
    from fastapi.testclient import TestClient

    from backend.main import app

    monkeypatch.setattr(synchro, "ETAT", base_temporaire / "synchro.json")
    with TestClient(app) as client:
        etat = client.get("/api/etat").json()
        assert etat["heures_maj"] == [8, 18] and etat["donnees"]["numero"] >= 1
        assert etat["lance"] == {"indicateurs": False, "prix": False, "donnees": False}   # collecte coupée en test
        journal = client.get("/api/journal?limite=3").json()
        dates = [e["date"] for e in journal["entrees"]]
        assert len(dates) <= 3 and dates == sorted(dates, reverse=True)
        indic = client.get("/api/indicateurs").json()
        assert {i["id"] for i in indic["indicateurs"]} >= {"taux10", "inflation", "cac40"}
        assert all(i["disponible"] is False for i in indic["indicateurs"])   # rien de collecté
