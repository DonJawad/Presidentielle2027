"""Import des fichiers JSON dans PostgreSQL : la base rend exactement les mêmes données,
et ses contraintes refusent des données incohérentes."""
import json

import psycopg
import pytest

from backend import base, config, donnees, editorial


def _fichier(nom):
    return json.loads((config.DATA / nom).read_text(encoding="utf-8"))


def test_la_base_rend_les_fichiers_a_l_identique():
    assert donnees.candidats() == _fichier("candidats.json")
    assert donnees.programmes() == _fichier("programmes.json")
    assert donnees.parcours() == _fichier("parcours.json")
    premier = _fichier("candidats.json")[0]
    assert donnees.candidat(premier["id"]) == premier
    assert donnees.candidat("inconnu") is None


def test_pas_de_nouvel_import_si_rien_n_a_change():
    assert editorial.preparer(config.DATA) is False


def test_recherche_par_theme_tous_candidats_confondus():
    prog = _fichier("programmes.json")
    attendu = [p["titre"] for c in prog["candidats"].values() for t in c["themes"] if t["id"] == "retraites"
               for p in t["propositions"]]
    trouve = editorial.propositions(theme="retraites")
    assert [p["titre"] for p in trouve] == attendu
    assert {p["theme"]["id"] for p in trouve} == {"retraites"}
    un = editorial.propositions(theme="retraites", personnalite="rn")
    assert un and all(p["personnalite"]["id"] == "rn" for p in un)


def test_contraintes_de_la_base():
    with pytest.raises(psycopg.errors.ForeignKeyViolation):     # candidat inexistant
        with base.connexion() as con:
            con.execute("INSERT INTO propositions (personnalite, theme, ordre, titre) "
                        "VALUES ('personne', 'retraites', 99, 'Mesure orpheline')")
    with pytest.raises(psycopg.errors.CheckViolation):          # couleur mal écrite
        with base.connexion() as con:
            con.execute("UPDATE personnalites SET couleur = 'rouge' WHERE id = 'rn'")
    assert donnees.programmes() == _fichier("programmes.json")   # rien n'a été écrit


def test_fichiers_invalides_refuses_et_base_inchangee(tmp_path):
    import shutil
    copie = tmp_path / "data"
    shutil.copytree(config.DATA, copie)
    candidats = json.loads((copie / "candidats.json").read_text(encoding="utf-8"))
    candidats[0]["scores"]["pouvoir_achat"] = [35, 2]            # note hors de l'échelle
    (copie / "candidats.json").write_text(json.dumps(candidats, ensure_ascii=False), encoding="utf-8")
    with pytest.raises(editorial.DonneesRefusees):
        editorial.preparer(copie)
    assert donnees.candidats() == _fichier("candidats.json")


def test_api_propositions():
    from fastapi.testclient import TestClient

    from backend.main import app

    with TestClient(app) as client:
        r = client.get("/api/propositions", params={"theme": "retraites"})
        assert r.status_code == 200 and r.json() and all(p["theme"]["id"] == "retraites" for p in r.json())
        assert client.get("/api/propositions", params={"theme": "inexistant"}).json() == []
        assert client.get("/api/programmes").json() == _fichier("programmes.json")
