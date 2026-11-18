"""Comptes des programmes : totaux, soldes par scénario, trajectoire du déficit et de la dette."""
import os

os.environ["P2027_SANS_COLLECTE"] = "1"

import copy

import pytest
from fastapi.testclient import TestClient

from backend import chiffrage, donnees
from backend.validation import valider


def test_chaque_candidat_du_classement_a_ses_comptes():
    r = chiffrage.calculer()
    assert {c["id"] for c in donnees.candidats()} == set(r["candidats"])


def test_soldes_ordonnes_et_coherents():
    for cid, c in chiffrage.calculer()["candidats"].items():
        s = c["scenarios"]
        assert s["prudent"]["solde_md"] <= s["central"]["solde_md"] <= s["favorable"]["solde_md"], cid
        t = c["totaux"]
        attendu = t["recette"]["moyen"] + t["economie"]["moyen"] - t["depense"]["moyen"] - t["baisse_impots"]["moyen"]
        assert s["central"]["solde_md"] == pytest.approx(attendu, abs=0.2), cid
        # Un programme qui coûte creuse le déficit par rapport à la référence, et inversement
        ref = chiffrage.calculer()["reference"]
        ecart = s["central"]["deficit"][-1] - ref["deficit"][-1]
        assert (ecart > 0) == (s["central"]["solde_md"] < 0), cid


def test_trajectoire_de_reference():
    ref = donnees.charger("chiffrage.json")["reference"]
    t = chiffrage.trajectoire(ref, 0)
    assert t["annees"][0] == ref["annee_depart"] and t["annees"][-1] == ref["horizon"]
    assert t["dette"][0] == ref["dette_depart"]
    # Déficit de 5 % et croissance nominale de 2,7 % : la dette monte chaque année
    assert all(b > a for a, b in zip(t["dette"], t["dette"][1:]))
    # Un solde de +100 Md€ par an fait baisser la dette par rapport à la référence
    t2 = chiffrage.trajectoire(ref, 100)
    assert t2["dette"][-1] < t["dette"][-1] - 10


def test_validation_refuse_une_fourchette_inversee(monkeypatch):
    conf = copy.deepcopy(donnees.charger("chiffrage.json"))
    conf["candidats"]["rn"]["postes"][0].update(bas=50, moyen=20, haut=35)
    original = donnees.charger
    monkeypatch.setattr(donnees, "charger", lambda nom: conf if nom == "chiffrage.json" else original(nom))
    assert any("bas ≤ moyen ≤ haut" in p for p in valider())


def test_route():
    from backend.main import app
    with TestClient(app) as client:
        d = client.get("/api/chiffrage").json()
        assert "lfi" in d["candidats"] and len(d["reference"]["annees"]) == 7
