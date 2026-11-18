"""Tests hors-ligne : les sources Yahoo et data.economie.gouv.fr sont remplacées par des données fictives."""
import os

os.environ["P2027_SANS_COLLECTE"] = "1"

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from backend import config, conso, matieres


@pytest.fixture
def base_temporaire(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "CACHE", tmp_path)
    monkeypatch.setattr(config, "BASE_PRIX", tmp_path / "prix.sqlite")
    return tmp_path


def _serie_fictive(valeur_depart, jours=400):
    dates = pd.date_range(end=pd.Timestamp.today().normalize(), periods=jours, freq="D")
    return pd.Series([valeur_depart * (1 + i / 1000) for i in range(jours)],
                     index=dates.strftime("%Y-%m-%d"))


@pytest.fixture
def sources_fictives(monkeypatch):
    valeurs = {"EURUSD=X": 1.25, "BZ=F": 100.0, "TTF=F": 40.0}

    def yahoo(ticker, periode):
        return _serie_fictive(valeurs.get(ticker, 10.0))

    monkeypatch.setattr(matieres, "_telecharger_yahoo", yahoo)
    monkeypatch.setattr(matieres, "_telecharger_pompe", lambda conf: [("gazole", 2.38, 9000), ("e10", 2.15, 8500)])

    def insee(conf):
        # Prix fictifs : la baguette (4 €/kg) gagne 10 % en un an, le gazole 20 % ; inflation à 3 %
        lignes = []
        for a in (2025, 2026):
            for m in range(1, 13):
                per = f"{a}-{m:02d}"
                lignes.append(("000442423", per, 4.0 if a == 2025 else 4.4))
                lignes.append(("000442588", per, 2.0 if a == 2025 else 2.4))
                lignes.append(("011814632", per, 3.0))
        return lignes
    monkeypatch.setattr(conso, "_telecharger", insee)


def test_collecte_et_conversion(base_temporaire, sources_fictives):
    resume = matieres.rafraichir(force=True)
    assert resume["statut"] == "ok"
    assert resume["erreurs"] == {}

    donnees = matieres.lire("1a")
    brent = next(s for s in donnees["series"] if s["id"] == "brent")
    gaz = next(s for s in donnees["series"] if s["id"] == "gaz")
    # Le Brent et le change progressent pareil : le rapport reste 100 / 1,25 = 80 €/baril
    assert brent["dernier"] == pytest.approx(80.0, rel=1e-3)
    # Le TTF est déjà en euros : pas de conversion
    assert gaz["dernier"] == pytest.approx(40.0 * (1 + 399 / 1000), rel=1e-3)
    assert gaz["var_1a"] is not None and gaz["var_1a"] > 0
    # Série fictive en hausse de 0,1 % par jour : environ +0,5 % sur sept jours
    assert gaz["var_7j"] == pytest.approx((1 + 399 / 1000) / (1 + 392 / 1000) * 100 - 100, abs=0.01)
    assert len(brent["points"]) <= config.POINTS_MAX_GRAPHIQUE + 1

    assert [c["id"] for c in donnees["carburants"]] == ["gazole", "e10"]
    assert matieres.prix_gazole_recent() == pytest.approx(2.38)


def test_periode_restreint_la_fenetre(base_temporaire, sources_fictives):
    matieres.rafraichir(force=True)
    un_mois = next(s for s in matieres.lire("1m")["series"] if s["id"] == "brent")
    un_an = next(s for s in matieres.lire("1a")["series"] if s["id"] == "brent")
    assert len(un_mois["points"]) < len(un_an["points"])


def test_cache_recent_evite_un_second_telechargement(base_temporaire, sources_fictives):
    matieres.rafraichir(force=True)
    assert matieres.rafraichir()["statut"] == "cache_recent"


def test_une_source_en_panne_ne_bloque_pas_les_autres(base_temporaire, monkeypatch):
    def yahoo(ticker, periode):
        if ticker == "BZ=F":
            raise RuntimeError("serveur indisponible")
        return _serie_fictive(1.2 if ticker == "EURUSD=X" else 10.0)

    monkeypatch.setattr(matieres, "_telecharger_yahoo", yahoo)
    monkeypatch.setattr(matieres, "_telecharger_pompe", lambda conf: (_ for _ in ()).throw(RuntimeError("hors ligne")))
    resume = matieres.rafraichir(force=True)
    assert resume["statut"] == "ok"
    assert "BZ=F" in resume["erreurs"] and "carburants" in resume["erreurs"]
    brent = next(s for s in matieres.lire("1m")["series"] if s["id"] == "brent")
    assert brent["disponible"] is False


def test_periode_inconnue(base_temporaire):
    with pytest.raises(ValueError):
        matieres.lire("3j")


def test_api(base_temporaire, sources_fictives):
    from backend.main import app

    with TestClient(app) as client:
        candidats = client.get("/api/candidats")
        assert candidats.status_code == 200
        assert "leviers" not in candidats.json()[0]   # les leviers ne sortent pas par cette route
        assert client.get("/api/candidats/rn").json()["leviers"]
        assert client.get("/api/candidats/inconnu").status_code == 404

        prog = client.get("/api/programmes").json()
        ids_themes_prog = {t["id"] for t in prog["themes"]}
        ids_classement = {c["id"] for c in candidats.json()}
        assert ids_classement <= set(prog["candidats"])
        for cid, fiche in prog["candidats"].items():
            if cid not in ids_classement:   # candidat présent seulement dans l'onglet Programmes
                assert fiche["nom"] and fiche["parti"] and fiche["couleur"]
            if fiche["photo"]:
                assert client.get("/" + fiche["photo"]["fichier"]).status_code == 200
            assert all(b["id"] in ids_themes_prog and b["propositions"] for b in fiche["themes"])
            for b in fiche["themes"]:
                for p in b["propositions"]:
                    assert p["titre"] and p["explication"] and p["icone"]
                    detail = [p.get(k) for k in ("probleme", "pourquoi", "comment", "cout", "juridique", "but")]
                    assert all(detail) or not any(detail)   # fiche détaillée complète, ou absente

        themes = client.get("/api/themes").json()
        r = client.post("/api/classement", json={"poids": {t["id"]: 1 for t in themes}, "alpha": 0.5})
        assert r.status_code == 200 and len(r.json()["classement"]) == len(candidats.json())
        assert client.post("/api/classement", json={"poids": {t["id"]: 0 for t in themes}}).status_code == 422

        pt = client.get("/api/profils-types").json()[0]
        assert client.post("/api/profil", json={"profil": pt["profil"], "beta": 0.6}).status_code == 200
        mauvais = dict(pt["profil"], statut="astronaute")
        assert client.post("/api/profil", json={"profil": mauvais}).status_code == 422

        assert client.get("/api/matieres?periode=6m").status_code == 200
        assert client.get("/api/conso").status_code == 200
        ctx = client.get("/api/contexte").json()
        auto = next(ch for ch in ctx["chiffres"] if ch.get("auto") == "inflation")
        assert auto["valeur"] and auto["libelle"].startswith("Inflation en")
        assert client.post("/api/panier", json={"lignes": [{"id": "inconnu", "quantite": 1}]}).status_code == 422
        assert client.get("/api/matieres?periode=3j").status_code == 422
        assert client.get("/").status_code == 200


def test_inflation_et_panier(base_temporaire, sources_fictives):
    matieres.rafraichir(force=True)
    d = conso.lire()
    assert d["ensemble"]["valeur"] == 3.0
    baguette = next(p for p in d["produits"] if p["id"] == "baguette")
    assert baguette["prix"] == pytest.approx(1.1)          # 4,40 €/kg × 0,25 = la baguette
    assert baguette["var_1a"] == pytest.approx(10.0)
    assert not next(p for p in d["produits"] if p["id"] == "tomates")["disponible"]

    # 20 baguettes (22 € contre 20 €) et 50 L de gazole (120 € contre 100 €)
    p = conso.panier([{"id": "baguette", "quantite": 20}, {"id": "gazole", "quantite": 50}, {"id": "tomates", "quantite": 2}])
    r = p["insee"]
    assert p["cout_total"] == pytest.approx(142.0)
    assert r["cout"] == pytest.approx(142.0) and r["cout_ref"] == pytest.approx(120.0)
    assert r["inflation_perso"] == pytest.approx(18.3, abs=0.05)
    assert r["inflation_officielle"] == 3.0
    assert r["ecartes"] == ["Tomates"]                      # pas de prix collecté : écarté et signalé
    assert r["detail"][0]["id"] == "gazole"                 # la plus forte hausse en euros vient en tête

    with pytest.raises(ValueError):
        conso.panier([{"id": "inconnu", "quantite": 1}])
    with pytest.raises(ValueError):
        conso.panier([{"id": "baguette", "quantite": 0}])
