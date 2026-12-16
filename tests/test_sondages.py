"""Onglet Sondages : lecture du wikitext, calculs par institut et routes (sans réseau)."""
import os

os.environ["P2027_SANS_COLLECTE"] = "1"

import pytest
from fastapi.testclient import TestClient

from backend import base, sondages

WIKI = """
== First round ==
=== November 2026 ===
{| class="wikitable"
! rowspan="2"| Polling firm
! rowspan="2"| Fieldwork date
! rowspan="2"| Sample size
! {{vert header|stp=1|[[Jean-Luc Mélenchon]]}}
! {{vert header|stp=1|[[Édouard Philippe]]}}
! {{vert header|stp=1|[[Gabriel Attal]]}}
! {{vert header|stp=1|[[Bruno Retailleau]]}}
! {{vert header|stp=1|[[Marine Le Pen]]}}
|-
! style="background:red;"|
|-
| rowspan=2 style="background:#FFCCCC;" |[https://exemple.fr/ifop-nov Ifop]
| rowspan="2" {{Opdrts|5|6|Nov|2026|year}}
| rowspan="2"|1,500
|20%
|15%
|–
|<0.5%
| style="background:#C1CCE1;" | '''36%'''
|-
|22%
|–
|11%
|5%
|'''35%'''
|-
| [https://exemple.fr/ifop-mai Ifop]
| {{Opdrts|1|3|May|2026|year}}
| 1,000
|12%
|20%
|10%
|8%
|32%
|-
| [https://exemple.fr/ifop-juil Ifop]
| {{Opdrts|1|3|July|2026|year}}
| 1,000
|16%
|18%
|9%
|7%
|34%
|-
| [https://exemple.fr/elabe Elabe]
| {{Opdrts|1|2|Nov|2026|year}}
| 1,200
|18%
|14%
|8%
|6%
|33%
|}
== Second round ==
=== Mélenchon vs. Le Pen ===
{| class="wikitable"
! Polling firm !! date !! Sample
|-
| [https://exemple.fr/duel Ifop]
| {{Opdrts|5|6|Nov|2026|year}}
| 1,500
|35%
|'''65%'''
|}
== Scenario polling ==
"""


@pytest.fixture
def releve():
    donnees = sondages.analyser(WIKI)
    donnees["releve"] = "2026-11-17T10:00:00"
    with base.connexion() as con:
        sondages._enregistrer(con, donnees)
    return donnees


def test_la_base_rend_le_releve_tel_quel(releve):
    assert sondages.releve() == releve


def test_base_neuve_amorcee_avec_le_releve_livre():
    livre = __import__("json").loads(sondages.RELEVE.read_text(encoding="utf-8"))
    assert sondages.releve() == livre


def test_lecture_des_tableaux(releve):
    premier = releve["premier_tour"]
    assert len(premier) == 5
    nov = [s for s in premier if s["date"] == "2026-11-06"]
    assert len(nov) == 2 and all(s["institut"] == "Ifop" and s["echantillon"] == 1500 for s in nov)   # rowspan recopié
    assert nov[0]["resultats"]["Bruno Retailleau"] == 0.25                                             # « <0,5 % »
    assert "Gabriel Attal" not in nov[0]["resultats"]                                                  # « – » = non testé
    duel = releve["second_tour"][0]
    assert duel["resultats"] == {"Jean-Luc Mélenchon": 35.0, "Marine Le Pen": 65.0}


def test_classement_moyenne_des_hypotheses_et_evolution(releve):
    r = sondages.calculer("ifop", "6m")
    assert r["dernier"]["date"] == "2026-11-06" and r["dernier"]["hypotheses"] == 2
    lepen = next(c for c in r["classement"] if c["nom"] == "Marine Le Pen")
    melenchon = next(c for c in r["classement"] if c["nom"] == "Jean-Luc Mélenchon")
    assert lepen["valeur"] == 35.5 and r["classement"][0]["nom"] == "Marine Le Pen"
    assert r["reference"]["date"] == "2026-05-03"         # le plus proche avant le début de la période (7 mai)
    assert melenchon["evolution"] == 9.0                      # 21 % (moyenne) − 12 % en mai
    assert r["hausses"][0]["nom"] == "Jean-Luc Mélenchon"
    # Retailleau : moyenne (0,25 + 5) / 2 = 2,6 % contre 8 % en mai, soit −5,4 ; Philippe : 15 − 20 = −5
    assert [b["nom"] for b in r["baisses"][:2]] == ["Bruno Retailleau", "Édouard Philippe"]


def test_projection_avec_garde_fous_et_second_tour(releve):
    r = sondages.calculer("ifop", "6m")
    pr = r["projection"]
    proj = {p["nom"]: p for p in pr["premier_tour"]}
    # La hausse projetée ne dépasse pas celle déjà observée sur la période (et la somme est conservée)
    assert proj["Jean-Luc Mélenchon"]["valeur"] > proj["Jean-Luc Mélenchon"]["actuel"]
    assert abs(sum(p["valeur"] for p in pr["premier_tour"]) - sum(c["valeur"] for c in r["classement"])) < 0.5
    assert pr["qualifies"] == ["Marine Le Pen", "Jean-Luc Mélenchon"]
    assert pr["second_tour"]["resultats"][0]["nom"] == "Marine Le Pen"
    # Un seul sondage Elabe : pas de tendance, la projection garde les scores actuels
    e = sondages.calculer("elabe", "6m")["projection"]["premier_tour"]
    assert all(p["valeur"] == pytest.approx(p["actuel"], abs=0.1) for p in e)


def test_routes(releve):
    from backend.main import app
    with TestClient(app) as client:
        liste = client.get("/api/sondages").json()["instituts"]
        assert [i["id"] for i in liste] == ["ifop", "harris", "elabe"]
        assert client.get("/api/sondages/ifop?periode=1m").json()["disponible"] is True
        assert client.get("/api/sondages/harris").json()["disponible"] is False
        assert client.get("/api/sondages/inconnu").status_code == 404
        assert client.get("/api/sondages/ifop?periode=3a").status_code == 422
