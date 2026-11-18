"""Tests hors-ligne des prix par enseigne : Open Prices est remplacé par des relevés fictifs."""
import os

os.environ["P2027_SANS_COLLECTE"] = "1"

import sqlite3

import pytest
from fastapi.testclient import TestClient

from backend import config, enseignes

PATES = {"id": "pates", "categorie": "en:dry-pastas", "mesure": "kg"}
BANANES = {"id": "bananes", "vrac": "en:bananas", "mesure": "kg"}


def _releve(prix, magasin, quantite=500, unite="g", pays="FR", **autres):
    return {"price": prix, "date": "2026-11-10",
            "location": {"osm_brand": magasin, "osm_name": magasin, "osm_address_country_code": pays},
            "product": {"product_quantity": quantite, "product_quantity_unit": unite, "labels_tags": []},
            **autres}


@pytest.fixture
def base_temporaire(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "CACHE", tmp_path)
    monkeypatch.setattr(config, "BASE_PRIX", tmp_path / "prix.sqlite")
    return tmp_path


def test_prix_ramene_au_kilo_et_au_litre():
    assert enseignes.prix_unitaire(_releve(1.0, "Lidl"), PATES) == pytest.approx(2.0)
    assert enseignes.prix_unitaire(_releve(3.0, "Lidl", 1.5, "kg"), PATES) == pytest.approx(2.0)
    lait = {"id": "lait", "categorie": "x", "mesure": "l"}
    assert enseignes.prix_unitaire(_releve(1.2, "Lidl", 100, "cl"), lait) == pytest.approx(1.2)


def test_bio_promotion_et_vrac():
    bio = _releve(1.0, "Lidl")
    bio["product"]["labels_tags"] = ["en:organic"]
    assert enseignes.prix_unitaire(bio, PATES) is None
    promo = _releve(0.5, "Lidl", price_is_discounted=True, price_without_discount=1.0)
    assert enseignes.prix_unitaire(promo, PATES) == pytest.approx(2.0)      # prix habituel
    sans_poids = _releve(1.0, "Lidl", None, None)
    assert enseignes.prix_unitaire(sans_poids, PATES) is None
    assert enseignes.prix_unitaire({"price": 1.9, "price_per": "KILOGRAM"}, BANANES) == 1.9
    assert enseignes.prix_unitaire({"price": 0.3, "price_per": "UNIT"}, BANANES) is None


def test_prix_a_l_unite_et_par_article():
    oeufs = {"id": "oeufs", "categorie": "x", "mesure": "unite"}
    for quantite, nom in [("12 pcs", ""), ("", "10 œufs frais"), ("6", "Oeufs")]:
        r = {"price": 3.0, "product": {"quantity": quantite, "product_name": nom, "labels_tags": []}}
        n = 12 if "12" in quantite else 10 if "10" in nom else 6
        assert enseignes.prix_unitaire(r, oeufs) == pytest.approx(3.0 / n)
    deo = {"id": "deo", "categorie": "x", "mesure": "article"}
    assert enseignes.prix_unitaire({"price": 3.2, "product": {}}, deo) == 3.2


def test_reconnaissance_des_enseignes():
    conf = enseignes.conf_enseignes()
    motifs = [(e["id"], __import__("re").compile(e["motif"], 2)) for e in conf["enseignes"]]
    cas = {"E.Leclerc": "leclerc", "Carrefour Market": "carrefour", "Intermarché Super": "intermarche",
           "Super U": "u", "U Express": "u", "Lidl": "lidl", "Auchan Supermarché": "auchan",
           "Biocoop": None, "Super Unic": None}
    for nom, attendu in cas.items():
        assert enseignes.enseigne_de({"osm_brand": nom}, motifs) == attendu, nom


def test_agregation_mediane_et_valeurs_aberrantes():
    conf = enseignes.conf_enseignes()
    releves = [_releve(1.0, "E.Leclerc"), _releve(1.2, "E.Leclerc"), _releve(1.1, "E.Leclerc"),
               _releve(1.5, "Carrefour"), _releve(50.0, "Carrefour"),            # erreur de saisie
               _releve(1.3, "Biocoop"), _releve(1.0, "Lidl", pays="BE")]
    r = enseignes.agreger(releves, PATES, conf)
    assert r["leclerc"][:2] == (2.2, 3)
    assert r["carrefour"][:2] == (3.0, 1)               # 100 €/kg écarté
    assert "lidl" not in r                               # relevé belge ignoré
    assert r["_toutes"][1] == 5                          # Biocoop compte pour la médiane France


def test_collecte_lecture_et_api(base_temporaire, monkeypatch):
    def faux_releves(conf, produit):
        if produit["id"] != "pates":
            return []
        return [_releve(1.0, "E.Leclerc")] * 3 + [_releve(1.5, "Carrefour")] * 3 + [_releve(1.25, "Super U")] * 3
    monkeypatch.setattr(enseignes, "_releves", faux_releves)
    con = sqlite3.connect(config.BASE_PRIX)
    enseignes.collecter(con)
    con.close()

    d = enseignes.lire()
    pates = next(p for p in d["produits"] if p["id"] == "pates")
    assert pates["moyenne"] == 2.5
    assert pates["moins_cher"] == "leclerc"
    assert pates["enseignes"]["carrefour"] == {"prix": 3.0, "releves": 3, "dernier": "2026-11-10", "fiable": True}
    assert d["disponible"] and d["jour"]

    from backend.main import app
    with TestClient(app) as client:
        r = client.get("/api/enseignes")
        assert r.status_code == 200
        assert any(p["id"] == "pates" and p["moyenne"] == 2.5 for p in r.json()["produits"])


def test_panier_magasin_halal_et_perso(base_temporaire, monkeypatch):
    from backend import conso

    def faux_releves(conf, produit):
        if produit["id"] == "pates":
            return [_releve(1.0, "E.Leclerc")] * 3 + [_releve(1.5, "Carrefour")] * 3
        if produit["id"].startswith("volaille"):
            halal = _releve(4.0, "Carrefour", 500, "g")
            halal["product"]["labels_tags"] = ["en:halal"]
            return [halal] * 3 + [_releve(3.0, "Carrefour", 500, "g")] * 3
        return []
    monkeypatch.setattr(enseignes, "_releves", faux_releves)
    con = sqlite3.connect(config.BASE_PRIX)
    enseignes.collecter(con)
    con.close()

    cat = {p["id"]: p for p in conso.catalogue_magasin()}
    assert cat["m:volaille-halal"]["prix"] == 8.0 and cat["m:volaille"]["prix"] == 6.0   # halal séparé du reste
    r = conso.panier([{"id": "m:pates", "quantite": 2}, {"id": "perso", "quantite": 3, "nom": "Couches", "prix": 12.5}])
    assert r["insee"] is None
    assert r["magasin"]["cout"] == 5.0 and r["perso"]["cout"] == 37.5 and r["cout_total"] == 42.5
    leclerc = next(e for e in r["magasin"]["par_enseigne"] if e["id"] == "leclerc")
    assert leclerc["cout"] == 4.0 and leclerc["complet"]
    with pytest.raises(ValueError):
        conso.panier([{"id": "perso", "quantite": 1, "nom": "", "prix": 2}])


def test_api_sans_donnees(base_temporaire):
    from backend.main import app
    with TestClient(app) as client:
        d = client.get("/api/enseignes").json()
        assert d["disponible"] is False and d["jour"] is None
