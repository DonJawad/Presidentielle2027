"""Débats et rencontres : placement, arguments, signalements, inscriptions."""
import os
from datetime import datetime, timedelta

os.environ["P2027_SANS_COLLECTE"] = "1"

import pytest
from fastapi.testclient import TestClient

from backend import config, debats

ALICE, BOB, CHLOE, DAVID = ("alice-" + "a" * 20, "bob-" + "b" * 20, "chloe-" + "c" * 20, "david-" + "d" * 20)
SUJET = "smic-1700"
ARGUMENT = "Dans mon entreprise de douze salariés, la marge ne permet pas cette hausse."


@pytest.fixture(autouse=True)
def base_temporaire(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "COMMUNAUTE", tmp_path)
    monkeypatch.setattr(config, "BASE_DEBATS", tmp_path / "debats.sqlite")


def test_on_se_place_avant_de_voir_les_autres():
    debats.se_placer(SUJET, ALICE, 5, "avant")
    vu_par_bob = debats.detail(SUJET, BOB)
    assert vu_par_bob["participants"] == 1
    assert vu_par_bob["repartition_avant"] is None and vu_par_bob["liste_arguments"] == []
    vu_par_bob = debats.se_placer(SUJET, BOB, 1, "avant")
    assert vu_par_bob["repartition_avant"] == [1, 0, 0, 0, 1]
    assert vu_par_bob["ma_position"] == {"avant": 1, "apres": None}


def test_la_premiere_position_ne_se_reecrit_pas():
    debats.se_placer(SUJET, ALICE, 5, "avant")
    with pytest.raises(debats.Refus):
        debats.se_placer(SUJET, ALICE, 1, "avant")
    with pytest.raises(debats.Refus):
        debats.se_placer(SUJET, BOB, 3, "apres")          # pas de replacement sans placement
    with pytest.raises(debats.Refus):
        debats.se_placer("inexistant", ALICE, 3, "avant")


def test_mesure_de_ceux_qui_ont_bouge():
    for qui, position in ((ALICE, 5), (BOB, 1), (CHLOE, 2)):
        debats.se_placer(SUJET, qui, position, "avant")
    debats.se_placer(SUJET, ALICE, 4, "apres")            # a bougé
    r = debats.se_placer(SUJET, BOB, 1, "apres")          # n'a pas bougé
    assert r["replaces"] == 2 and r["ont_bouge"] == 1
    assert r["repartition_apres"] == [1, 0, 0, 1, 0]


def test_arguments_et_reactions():
    debats.se_placer(SUJET, ALICE, 1, "avant")
    debats.se_placer(SUJET, BOB, 5, "avant")
    with pytest.raises(debats.Refus):
        debats.argumenter(SUJET, CHLOE, "contre", ARGUMENT, "Chloé")       # pas encore placée
    with pytest.raises(debats.Refus):
        debats.argumenter(SUJET, ALICE, "contre", "Trop court", "Alice")
    with pytest.raises(debats.Refus):
        debats.argumenter(SUJET, ALICE, "contre", ARGUMENT + " Voir https://exemple.fr", "Alice")
    r = debats.argumenter(SUJET, ALICE, "contre", "  " + ARGUMENT.replace(" ", "   ") + " ", "Alice")
    arg = r["liste_arguments"][0]
    assert arg["texte"] == ARGUMENT and arg["de_moi"] is True

    with pytest.raises(debats.Refus):
        debats.reagir(arg["id"], ALICE)                   # pas sur son propre argument
    assert debats.reagir(arg["id"], BOB) == {"reflechir": 1, "j_ai_reagi": True}
    assert debats.reagir(arg["id"], BOB) == {"reflechir": 0, "j_ai_reagi": False}


def test_limite_d_arguments_par_heure(monkeypatch):
    monkeypatch.setattr(config, "ARGUMENTS_MAX_PAR_HEURE", 2)
    debats.se_placer(SUJET, ALICE, 1, "avant")
    debats.argumenter(SUJET, ALICE, "contre", ARGUMENT, "Alice")
    debats.argumenter(SUJET, ALICE, "contre", ARGUMENT + " Vraiment.", "Alice")
    with pytest.raises(debats.Refus) as e:
        debats.argumenter(SUJET, ALICE, "contre", ARGUMENT + " Encore.", "Alice")
    assert e.value.code == 429


def test_trois_signalements_masquent():
    debats.se_placer(SUJET, ALICE, 1, "avant")
    arg = debats.argumenter(SUJET, ALICE, "contre", ARGUMENT, "Alice")["liste_arguments"][0]
    for qui in (BOB, BOB, CHLOE):                          # un même participant ne compte qu'une fois
        debats.signaler("argument", arg["id"], qui)
    assert len(debats.detail(SUJET, ALICE)["liste_arguments"]) == 1
    debats.signaler("argument", arg["id"], DAVID)
    assert debats.detail(SUJET, ALICE)["liste_arguments"] == []


def test_suppression_par_l_auteur_ou_l_administrateur(monkeypatch):
    debats.se_placer(SUJET, ALICE, 1, "avant")
    arg = debats.argumenter(SUJET, ALICE, "contre", ARGUMENT, "Alice")["liste_arguments"][0]
    with pytest.raises(debats.Refus) as e:
        debats.supprimer("argument", arg["id"], BOB)
    assert e.value.code == 403
    with pytest.raises(debats.Refus):
        debats.supprimer("argument", arg["id"], BOB, "devine")            # aucun jeton défini
    monkeypatch.setattr(config, "JETON_ADMIN", "secret-de-test")
    assert debats.supprimer("argument", arg["id"], BOB, "secret-de-test") == {"supprime": True}


def _rencontre(**champs):
    base = {"titre": "Débat SMIC au café", "pseudo": "Alice", "mode": "en_vrai", "sujet": SUJET,
            "ville": "Lille", "lieu": "Café Le Central, place de la gare",
            "debut": (datetime.now() + timedelta(days=5)).isoformat(timespec="minutes"), "places": 3}
    return {**base, **champs}


def test_rencontre_en_vrai_et_lieu_reserve_aux_inscrits():
    r = debats.creer_rencontre(ALICE, _rencontre())
    assert r["j_organise"] and r["inscrits"] == 1 and r["lieu"].startswith("Café")
    vue = debats.rencontres(BOB)[0]
    assert vue["ville"] == "Lille" and vue["lieu"] is None                # le lieu précis reste caché
    vue = debats.inscrire(r["id"], BOB, "Bob")
    assert vue["je_participe"] and vue["lieu"].startswith("Café") and vue["participants"] == ["Alice", "Bob"]
    assert debats.inscrire(r["id"], CHLOE, "Chloé")["complet"] is True
    with pytest.raises(debats.Refus):
        debats.inscrire(r["id"], DAVID, "David")                          # trois places, trois personnes
    assert debats.inscrire(r["id"], BOB, None, quitter=True)["inscrits"] == 2
    assert debats.rencontres(BOB, "en_ligne") == []


def test_rencontre_refusee():
    with pytest.raises(debats.Refus):
        debats.creer_rencontre(ALICE, _rencontre(debut="2020-01-01T10:00"))
    with pytest.raises(debats.Refus):
        debats.creer_rencontre(ALICE, _rencontre(mode="en_ligne", lien="http://visio.exemple.fr/salle"))
    with pytest.raises(debats.Refus):
        debats.creer_rencontre(ALICE, _rencontre(lieu=""))
    en_ligne = debats.creer_rencontre(ALICE, _rencontre(mode="en_ligne", lien="https://visio.exemple.fr/salle"))
    assert en_ligne["ville"] is None and en_ligne["lien"].startswith("https://")


def test_api_debats():
    from backend.main import app

    with TestClient(app) as client:
        a, b = {"X-Participant": ALICE}, {"X-Participant": BOB}
        liste = client.get("/api/debats", headers=a).json()
        assert liste["charte"] and len(liste["sujets"]) >= 5
        assert client.post(f"/api/debats/{SUJET}/position", json={"position": 4}).status_code == 400   # sans identifiant
        assert client.post(f"/api/debats/{SUJET}/position", json={"position": 9}, headers=a).status_code == 422
        assert client.post(f"/api/debats/{SUJET}/position", json={"position": 4}, headers=a).status_code == 200
        assert client.post(f"/api/debats/{SUJET}/position", json={"position": 2}, headers=a).status_code == 409
        r = client.post(f"/api/debats/{SUJET}/arguments", headers=a,
                        json={"camp": "pour", "texte": ARGUMENT, "pseudo": "Alice"})
        arg = r.json()["liste_arguments"][0]["id"]
        client.post(f"/api/debats/{SUJET}/position", json={"position": 1}, headers=b)
        assert client.post(f"/api/arguments/{arg}/reflechir", headers=b).json()["reflechir"] == 1
        assert client.post(f"/api/arguments/{arg}/signaler", headers=b).json() == {"signale": True}
        assert client.delete(f"/api/arguments/{arg}", headers=b).status_code == 403
        assert client.delete(f"/api/arguments/{arg}", headers=a).status_code == 200
        assert client.get("/api/debats/inexistant", headers=a).status_code == 404

        r = client.post("/api/rencontres", json=_rencontre(), headers=a)
        assert r.status_code == 200
        identifiant = r.json()["id"]
        assert client.post(f"/api/rencontres/{identifiant}/inscription", json={"pseudo": "Bob"}, headers=b).json()["je_participe"]
        assert client.delete(f"/api/rencontres/{identifiant}/inscription", headers=b).json()["je_participe"] is False
        assert len(client.get("/api/rencontres?mode=en_vrai", headers=b).json()) == 1
        assert client.get("/api/rencontres?mode=ailleurs").status_code == 422
