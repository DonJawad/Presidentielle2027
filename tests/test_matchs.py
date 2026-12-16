"""Matchs du profil : on mesure si le premier candidat proposé est celui qui plaît."""
import os

os.environ["P2027_SANS_COLLECTE"] = "1"

import pytest
from fastapi.testclient import TestClient

from backend import donnees, matchs
from backend.debats import Refus

ALICE, BOB, CHLOE = ("alice-" + "a" * 20, "bob-" + "b" * 20, "chloe-" + "c" * 20)


@pytest.fixture
def ordre():
    return [c["id"] for c in donnees.candidats()]


def test_base_vide():
    p = matchs.precision()
    assert p["series"] == 0 and p["premier_choix_pct"] is None and p["ecart_moyen"] is None


def test_rangs_et_precision(ordre):
    matchs.enregistrer(ALICE, "serie-alice-1", ordre, ordre[0])     # la prédiction était bonne
    matchs.enregistrer(BOB, "serie-bob-01", ordre, ordre[2])        # trompée de deux rangs
    p = matchs.enregistrer(CHLOE, "serie-chloe1", ordre, None)      # aucun ne plaît
    assert p["series"] == 3
    assert p["premier_choix_pct"] == 33 and p["aucun_pct"] == 33
    assert p["ecart_moyen"] == 1.0
    assert p["repartition"] == {"1": 1, "3": 1}


def test_une_serie_se_reecrit_sans_compter_deux_fois(ordre):
    matchs.enregistrer(ALICE, "serie-alice-1", ordre, ordre[1])
    p = matchs.enregistrer(ALICE, "serie-alice-1", ordre, ordre[0])
    assert p["series"] == 1 and p["premier_choix_pct"] == 100


def test_refus(ordre):
    with pytest.raises(Refus):
        matchs.enregistrer(None, "serie-anonyme", ordre, ordre[0])           # pas d'identifiant
    with pytest.raises(Refus):
        matchs.enregistrer(ALICE, "serie-alice-1", ordre + ["inconnu"], None)
    with pytest.raises(Refus):
        matchs.enregistrer(ALICE, "serie-alice-1", ordre[:3], ordre[5])      # hors de la série
    with pytest.raises(Refus):
        matchs.enregistrer(ALICE, "x", ordre, None)                          # session trop courte


def test_api(ordre):
    from backend.main import app
    client = TestClient(app)
    r = client.post("/api/profil/match", json={"session": "serie-api-01", "ordre": ordre, "aime": ordre[0]},
                    headers={"X-Participant": ALICE})
    assert r.status_code == 200 and r.json()["premier_choix_pct"] == 100
    assert client.get("/api/profil/precision").json()["series"] == 1
    assert client.post("/api/profil/match", json={"session": "serie-api-02", "ordre": ordre}).status_code == 400
