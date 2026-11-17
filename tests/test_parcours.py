"""Onglet Histoire : contenu de parcours.json, contrôles de validation et route de l'API."""
import copy
import os

os.environ["P2027_SANS_COLLECTE"] = "1"

from fastapi.testclient import TestClient

from backend import donnees
from backend.validation import valider

RUBRIQUES = ("parti", "origines", "formation", "emplois", "politique", "actualite", "sources")


def test_les_sept_principaux_ont_un_parcours_complet():
    parc = donnees.parcours()["candidats"]
    for c in donnees.candidats():
        assert c["id"] in parc, c["id"]
        assert all(cle in parc[c["id"]] for cle in RUBRIQUES), c["id"]
        assert parc[c["id"]]["origines"]["milieu"]


def test_validation_refuse_un_parcours_mal_forme(monkeypatch):
    parc = copy.deepcopy(donnees.parcours())
    rn = parc["candidats"]["rn"]
    rn["formation"] = [["1992", "Une date", "en trop"]]
    rn["actualite"][0]["source"]["url"] = "http://non-securise.example"
    del rn["origines"]["milieu"]
    parc["candidats"]["inconnu"] = parc["candidats"]["lfi"]
    monkeypatch.setattr(donnees, "parcours", lambda: parc)
    problemes = valider()
    assert any("rn] : formation" in p for p in problemes)
    assert any("actualité 1" in p for p in problemes)
    assert any("origines.milieu" in p for p in problemes)
    assert any("[inconnu]" in p for p in problemes)


def test_api_parcours():
    from backend.main import app
    with TestClient(app) as client:
        d = client.get("/api/parcours").json()
        assert d["candidats"]["lr"]["parti"]["nom"] == "Les Républicains"
