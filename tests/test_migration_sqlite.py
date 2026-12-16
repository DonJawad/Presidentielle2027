"""Reprise des anciennes bases SQLite : les lignes arrivent, les orphelins sont écartés,
et la reprise peut être relancée sans doublon."""
import sqlite3

from backend import base, migrer_sqlite


def _anciennes_bases(dossier):
    prix = sqlite3.connect(dossier / "prix.sqlite")
    prix.executescript("""
        CREATE TABLE cours (ticker TEXT, date TEXT, cloture REAL);
        CREATE TABLE pompe (date TEXT, carburant TEXT, prix REAL, stations INTEGER);
        CREATE TABLE meta (cle TEXT PRIMARY KEY, valeur TEXT);
        INSERT INTO cours VALUES ('BZ=F', '2026-11-20', 80.5);
        INSERT INTO pompe VALUES ('2026-11-20', 'gazole', 1.82, 9000), ('2026-11-21', 'gazole', 1.84, 9010);
        INSERT INTO meta VALUES ('derniere_maj', '2026-11-21T08:00:00');
    """)
    prix.commit()
    prix.close()
    deb = sqlite3.connect(dossier / "debats.sqlite")
    deb.executescript("""
        CREATE TABLE positions (sujet TEXT, auteur TEXT, avant INTEGER, apres INTEGER, maj TEXT);
        CREATE TABLE arguments (id INTEGER PRIMARY KEY AUTOINCREMENT, sujet TEXT, auteur TEXT, pseudo TEXT,
                                camp TEXT, texte TEXT, cree TEXT, masque INTEGER DEFAULT 0);
        CREATE TABLE reactions (argument INTEGER, auteur TEXT);
        INSERT INTO positions VALUES ('smic-1700', 'a1', 5, NULL, '2026-11-17T11:00:00');
        INSERT INTO arguments VALUES (7, 'smic-1700', 'a1', 'Alice', 'pour', 'Un argument assez long pour passer.', '2026-11-17T11:05:00', 0);
        INSERT INTO reactions VALUES (7, 'b2'), (99, 'b2');   -- la seconde vise un argument supprimé
    """)
    deb.commit()
    deb.close()


def test_reprise(tmp_path, monkeypatch):
    _anciennes_bases(tmp_path)
    monkeypatch.setattr(migrer_sqlite, "PRIX", tmp_path / "prix.sqlite")
    monkeypatch.setattr(migrer_sqlite, "DEBATS", tmp_path / "debats.sqlite")
    monkeypatch.setattr(migrer_sqlite, "SONDAGES", tmp_path / "absent.json")
    migrer_sqlite.migrer()
    migrer_sqlite.migrer()   # relancée : aucun doublon
    with base.connexion() as con:
        assert con.execute("SELECT COUNT(*) AS n FROM pompe").fetchone()["n"] == 2
        assert base.lire_meta(con, "derniere_maj") == "2026-11-21T08:00:00"
        assert con.execute("SELECT argument FROM reactions").fetchall() == [{"argument": 7}]   # orphelin écarté
        arg = con.execute("SELECT id, masque FROM arguments").fetchone()
        assert arg == {"id": 7, "masque": False}
        # le prochain argument ne réutilise pas l'identifiant 7
        nouveau = con.execute("""INSERT INTO arguments (sujet, auteur, pseudo, camp, texte, cree)
                                 VALUES ('s', 'x', 'X', 'pour', 't', now()) RETURNING id""").fetchone()["id"]
        assert nouveau > 7
