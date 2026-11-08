import pytest

from backend import donnees, notation, profil
from backend.validation import valider


@pytest.fixture(autouse=True)
def sans_prix_collecte(monkeypatch):
    """Les tests ne dépendent pas d'un cache de prix existant."""
    monkeypatch.setattr(profil.matieres, "prix_gazole_recent", lambda: None)


def test_donnees_valides():
    assert valider() == []


def test_poids_normalises():
    themes = donnees.themes()
    c = donnees.candidats()[0]
    a, _ = notation.note_nationale(c, {t["id"]: 1 for t in themes}, 0.5, themes)
    b, _ = notation.note_nationale(c, {t["id"]: 10 for t in themes}, 0.5, themes)
    assert a == pytest.approx(b)


def test_alpha_extremes():
    themes = donnees.themes()
    c = donnees.candidats()[0]
    seul = {t["id"]: (1 if t["id"] == "pouvoir_achat" else 0) for t in themes}
    interet, _ = notation.note_nationale(c, seul, 1.0, themes)
    faisab, _ = notation.note_nationale(c, seul, 0.0, themes)
    assert interet == c["scores"]["pouvoir_achat"][0]
    assert faisab == c["scores"]["pouvoir_achat"][1]


def test_poids_tous_nuls_refuses():
    themes = donnees.themes()
    with pytest.raises(ValueError):
        notation.note_nationale(donnees.candidats()[0], {t["id"]: 0 for t in themes}, 0.5, themes)


def test_conditions():
    e = {"age": 45, "statut": "retraite", "carriere_longue": True}
    assert profil.correspond({}, e)
    assert profil.correspond({"age": [45, 62]}, e)          # borne basse incluse
    assert not profil.correspond({"age": [30, 45]}, e)      # borne haute exclue
    assert profil.correspond({"age": [None, 50]}, e)
    assert profil.correspond({"statut": ["retraite", "etudiant"]}, e)
    assert not profil.correspond({"statut": ["retraite"], "carriere_longue": False}, e)


def test_enrichissement():
    params = donnees.parametres()
    base = {"age": 30, "statut": "salarie_prive", "csp": "employe", "revenu_net": 2000,
            "km_an": 0, "chauffage": "gaz", "logement": "locataire", "enfants": 0,
            "patrimoine": "faible", "zone": "urbaine", "debut_carriere": 18}
    e = profil.enrichir(base, params)
    assert e["carriere_longue"] is True
    assert e["etudes_longues"] is False
    assert e["salarie"] is True and e["actif"] is True
    assert e["voiture"] == "non"
    assert e["primo_accedant"] is True          # locataire de 30 ans
    assert e["revenu_smic"] == pytest.approx(2000 / params["smic_net_mensuel"], abs=1e-3)

    roule = profil.enrichir({**base, "km_an": 15000}, params)
    assert roule["voiture"] == "quotidienne"
    assert profil.enrichir({**base, "km_an": 3000}, params)["voiture"] == "occasionnelle"


def test_chiffrage_smic():
    params = donnees.parametres()
    e = profil.enrichir({"age": 30, "statut": "salarie_prive", "csp": "employe",
                         "revenu_net": params["smic_net_mensuel"], "km_an": 0, "chauffage": "gaz",
                         "logement": "locataire", "enfants": 0, "patrimoine": "faible",
                         "zone": "urbaine"}, params)
    r = profil.chiffrer({"type": "smic", "cible_net": 1600}, e, params, 2.0)
    assert r["euros_an"] == round((1600 - params["smic_net_mensuel"]) * 12)
    # Au-dessus de la cible : aucun gain
    e["revenu_net"] = 2000
    assert profil.chiffrer({"type": "smic", "cible_net": 1600}, e, params, 2.0) is None


def test_chiffrage_tva_carburant():
    params = donnees.parametres()
    r = profil.chiffrer({"type": "tva_carburant", "taux": 0.055}, {"km_an": 10000}, params, 2.0)
    litres = 10000 * params["consommation_l_100km"] / 100
    assert r["euros_an"] == round(litres * 2.0 * (1 - 1.055 / 1.2))
    assert "€" in r["libelle"] and "," in r["libelle"]      # formatage français
    # Sans voiture, pas de chiffrage
    assert profil.chiffrer({"type": "tva_carburant", "taux": 0.055}, {"km_an": 0}, params, 2.0) is None


def test_chiffrage_montant_annonce():
    params = donnees.parametres()
    r = profil.chiffrer({"type": "montant", "euros_an": 3000, "precision": "selon le candidat"}, {}, params, 2.0)
    assert r["euros_an"] == 3000
    assert "selon le candidat" in r["libelle"]


def test_validation_refuse_un_calcul_inconnu(monkeypatch):
    candidats = donnees.candidats()
    candidats[0]["leviers"][0]["calcul"] = {"type": "magique"}
    monkeypatch.setattr(donnees, "candidats", lambda: candidats)
    assert any("type de calcul inconnu" in p for p in valider())


@pytest.mark.parametrize("pt", donnees.profils_types(), ids=lambda p: p["id"])
def test_profils_types(pt):
    r = profil.recommander(pt["profil"])
    assert len(r["resultats"]) == len(donnees.candidats())
    notes = [x["note_finale"] for x in r["resultats"]]
    assert notes == sorted(notes, reverse=True)
    assert all(0 <= n <= 20 for n in notes)


def test_beta_extremes():
    p = donnees.profils_types()[0]["profil"]
    perso_seul = profil.recommander(p, beta=1.0)["resultats"]
    pays_seul = profil.recommander(p, beta=0.0)["resultats"]
    for r in perso_seul:
        assert r["note_finale"] == r["note_perso"]
    for r in pays_seul:
        assert r["note_finale"] == r["note_priorites"]


def test_priorite_inconnue():
    p = dict(donnees.profils_types()[0]["profil"], priorites=["inexistant"])
    with pytest.raises(ValueError):
        profil.recommander(p)


def test_validation_controle_l_histoire(monkeypatch):
    candidats = donnees.candidats()
    assert all("histoire" in c and "en_bref" in c for c in candidats)
    candidats[0]["histoire"]["reperes"] = [["2004", "Une date sans texte", "en trop"]]
    candidats[1]["en_bref"] = []
    monkeypatch.setattr(donnees, "candidats", lambda: candidats)
    problemes = valider()
    assert any("histoire.reperes" in p for p in problemes)
    assert any("en_bref" in p for p in problemes)


def test_validation_controle_les_liens(monkeypatch):
    candidats = donnees.candidats()
    assert all(c.get("liens") for c in candidats)
    candidats[0]["liens"] = [{"type": "parti", "titre": "Site", "url": "http://non-securise.fr"}]
    candidats[1]["liens"] = [{"type": "inconnu", "titre": "X", "url": "https://x.fr"}]
    monkeypatch.setattr(donnees, "candidats", lambda: candidats)
    assert sum("lien 1 invalide" in p for p in valider()) == 2
