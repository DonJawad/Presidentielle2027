"""Profil : nouveaux statuts, précisions (taille d'entreprise, études) et avis sur les dix sujets."""
import pytest
from pydantic import ValidationError

from backend import donnees, profil
from backend.modeles import Profil

BASE = {"age": 30, "statut": "salarie_prive", "csp": "employe", "revenu_net": 1800, "km_an": 0,
        "chauffage": "gaz", "logement": "locataire", "enfants": 0, "patrimoine": "faible", "zone": "urbaine"}


@pytest.fixture(autouse=True)
def sans_prix_collecte(monkeypatch):
    monkeypatch.setattr(profil.matieres, "prix_gazole_recent", lambda: None)


def test_un_chef_d_entreprise_doit_preciser_la_taille():
    with pytest.raises(ValidationError, match="taille"):
        Profil(**{**BASE, "statut": "chef_entreprise"})
    assert Profil(**{**BASE, "statut": "chef_entreprise", "taille_entreprise": "pme"}).taille_entreprise == "pme"


def test_etudes_demandees_aux_etudiants_et_alternants_seulement():
    with pytest.raises(ValidationError, match="études"):
        Profil(**{**BASE, "statut": "alternant"})
    p = Profil(**{**BASE, "etudes": "universite", "taille_entreprise": "pme"})   # salarié : précisions ignorées
    assert p.etudes is None and p.taille_entreprise is None


def _mesures(r, cid):
    return {l["mesure"] for l in next(x for x in r["resultats"] if x["id"] == cid)["detail"]}


def test_les_mesures_suivent_le_statut_et_la_taille():
    alternant = profil.recommander(Profil(**{**BASE, "statut": "alternant", "etudes": "bts_but"}).model_dump())
    assert "Chèque-formation de 200 à 300 € par mois pour les apprentis" in _mesures(alternant, "rn")
    grande = profil.recommander(Profil(**{**BASE, "statut": "chef_entreprise", "taille_entreprise": "grande"}).model_dump())
    tpe = profil.recommander(Profil(**{**BASE, "statut": "chef_entreprise", "taille_entreprise": "tpe"}).model_dump())
    assert "Baisse de 40 Md€ des impôts de production, C3S supprimée, impôt sur les sociétés à 20 %" in _mesures(grande, "lisnard")
    assert "Baisse de 40 Md€ des impôts de production, C3S supprimée, impôt sur les sociétés à 20 %" not in _mesures(tpe, "lisnard")


def test_accord_parfait_avec_les_positions_d_un_candidat():
    sujets = donnees.sujets()["sujets"]
    avis = {s["id"]: {"position": s["positions"]["lfi"]["option"], "importance": "beaucoup"} for s in sujets}
    r = profil.recommander({**BASE, "avis": avis}, beta=0.0)
    lfi = next(x for x in r["resultats"] if x["id"] == "lfi")
    assert r["mode_pays"] == "idees" and r["nb_avis"] == len(sujets)
    assert lfi["note_idees"] == 20 and lfi["note_finale"] == 20
    assert r["resultats"][0]["id"] == "lfi"
    assert all(l["accord"] == 100 for l in lfi["accords"])


def test_sans_avis_la_note_nationale_reste_utilisee():
    r = profil.recommander({**BASE, "avis": {"impots": {"position": None, "importance": "beaucoup"}}})
    assert r["mode_pays"] == "national" and all(x["note_idees"] is None for x in r["resultats"])


def test_avis_inconnu_refuse():
    with pytest.raises(ValueError):
        profil.recommander({**BASE, "avis": {"impots": {"position": "rien", "importance": "moyen"}}})
    with pytest.raises(ValueError):
        profil.recommander({**BASE, "avis": {"astrologie": {"position": "x", "importance": "moyen"}}})


def test_swipe_des_idees_sans_situation():
    sujets = donnees.sujets()["sujets"]
    for cid in ("lfi", "rn", "horizons"):
        avis = {s["id"]: {"position": s["positions"][cid]["option"], "importance": "moyen"} for s in sujets}
        r = profil.par_idees(avis)
        assert next(x for x in r["resultats"] if x["id"] == cid)["note_finale"] == 20
        assert all(cid in p["candidats"] for p in r["porteurs"])
        assert all(x["detail"] == [] for x in r["resultats"])


def test_swipe_sans_aucun_like():
    with pytest.raises(ValueError, match="au moins une"):
        profil.par_idees({})


def test_chaque_idee_a_une_version_courte():
    for s in donnees.sujets()["sujets"]:
        for o in s["options"]:
            assert 0 < len(o["court"]) <= 60, (s["id"], o["id"])
