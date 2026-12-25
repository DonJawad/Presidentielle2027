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


def test_classement_hypothese_principale_et_evolution(releve):
    r = sondages.calculer("ifop", "6m")
    assert r["dernier"]["date"] == "2026-11-06" and r["dernier"]["hypotheses"] == 2
    scores = {c["nom"]: c for c in r["classement"]}
    # Deux listes de même taille : on garde la première, telle quelle, sans moyenne
    assert scores["Marine Le Pen"]["valeur"] == 36 and "Gabriel Attal" not in scores
    assert scores["Marine Le Pen"]["fourchette"] == [35, 36]
    assert r["reference"] == {"date": "2026-05-03", "absents": []}   # le plus proche avant le début de la période (7 mai)
    assert scores["Jean-Luc Mélenchon"]["evolution"] == 8.0           # 20 % contre 12 % en mai
    assert r["hausses"][0]["nom"] == "Jean-Luc Mélenchon"
    assert [b["nom"] for b in r["baisses"][:2]] == ["Bruno Retailleau", "Édouard Philippe"]


def test_colonne_abstention_ne_decale_pas_les_scores():
    """Décembre 2026 : Wikipédia ajoute une colonne « Abs. », parfois vide, avant les candidats."""
    wiki = (WIKI.replace('! rowspan="2"| Sample size', '! rowspan="2"| Sample size\n! rowspan="2"| Abs.')
                .replace('| rowspan="2"|1,500\n', '| rowspan="2"|1,500\n| rowspan="2"|33%\n')
                .replace("| 1,000\n", "| 1,000\n|\n").replace("| 1,200\n", "| 1,200\n|28%\n"))
    assert "33%" in wiki and "28%" in wiki
    assert sondages.analyser(wiki)["premier_tour"] == sondages.analyser(WIKI)["premier_tour"]


def test_sondage_au_total_absurde_ecarte():
    assert len(sondages.analyser(WIKI.replace("36%", "96%"))["premier_tour"]) == 4


def test_echantillon():
    lus = [sondages._echantillon(x) for x in ("1,527", "1 527", "1.527", "12,490", "–", "1")]
    assert lus == [1527, 1527, 1527, 12490, None, None]


def test_releve_livre_coherent():
    livre = __import__("json").loads(sondages.RELEVE.read_text(encoding="utf-8"))
    for s in livre["premier_tour"]:
        assert 90 <= sum(s["resultats"].values()) <= 110, s
        assert s["echantillon"] is None or s["echantillon"] >= 100, s
    for s in livre["second_tour"]:
        assert sum(s["resultats"].values()) == pytest.approx(100, abs=1), s


def test_base_mal_lue_par_une_ancienne_version_est_remplacee(releve):
    from backend.base import ecrire_meta
    with base.connexion() as con:
        ecrire_meta(con, "sondages_lecture", "1")
    livre = __import__("json").loads(sondages.RELEVE.read_text(encoding="utf-8"))
    assert sondages.releve() == livre


def test_projection_avec_garde_fous_et_second_tour(releve):
    r = sondages.calculer("ifop", "6m")
    pr = r["projection"]
    proj = {p["nom"]: p for p in pr["premier_tour"]}
    # Mouvement projeté : la moitié de celui observé, 5 points au plus (et la somme est conservée)
    assert sondages._tendance([(0, 5), (50, 15), (100, 25)], 1000) == 30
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
