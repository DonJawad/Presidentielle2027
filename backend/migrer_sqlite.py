"""Reprise des anciennes bases SQLite dans PostgreSQL (à lancer une fois).

Avant la migration, les données collectées et celles des visiteurs étaient dans
deux fichiers SQLite :
  - cache/prix.sqlite         cours, prix à la pompe, Insee, enseignes, indicateurs ;
  - communaute/debats.sqlite  positions, arguments, réactions, rencontres, matchs…
et le dernier relevé des sondages dans cache/sondages.json.

Ce script recopie tout dans la base désignée par DATABASE_URL. On peut le
relancer sans risque : une ligne déjà présente est ignorée. Les fichiers SQLite
ne sont pas modifiés (on peut les supprimer ensuite).

    DATABASE_URL=postgresql://... python -m backend.migrer_sqlite
"""
import json
import logging
import os
import sqlite3
from datetime import date, datetime
from pathlib import Path

from psycopg.types.json import Jsonb

from . import base, config, sondages

log = logging.getLogger("migration")

PRIX = Path(os.environ.get("P2027_DOSSIER_CACHE", config.RACINE / "cache")) / "prix.sqlite"
DEBATS = Path(os.environ.get("P2027_DOSSIER_COMMUNAUTE", config.RACINE / "communaute")) / "debats.sqlite"
SONDAGES = Path(os.environ.get("P2027_DOSSIER_CACHE", config.RACINE / "cache")) / "sondages.json"


def _jour(texte):
    return date.fromisoformat(texte[:10]) if texte else None


def _instant(texte):
    return datetime.fromisoformat(texte) if texte else None


def _lignes(sqlite: sqlite3.Connection, table: str) -> list[sqlite3.Row]:
    try:
        return sqlite.execute(f"SELECT * FROM {table}").fetchall()
    except sqlite3.OperationalError:   # table jamais créée dans cette installation
        return []


# Pour chaque table : requête PostgreSQL, et conversion d'une ligne SQLite en paramètres
PRIX_TABLES = {
    "cours": ("INSERT INTO cours VALUES (%s, %s, %s) ON CONFLICT DO NOTHING",
              lambda l: (l["ticker"], _jour(l["date"]), l["cloture"])),
    "pompe": ("INSERT INTO pompe VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING",
              lambda l: (_jour(l["date"]), l["carburant"], l["prix"], l["stations"])),
    "insee": ("INSERT INTO insee VALUES (%s, %s, %s) ON CONFLICT DO NOTHING",
              lambda l: (l["idbank"], l["periode"], l["valeur"])),
    "enseignes": ("INSERT INTO enseignes VALUES (%s, %s, %s, %s, %s, %s) ON CONFLICT DO NOTHING",
                  lambda l: (_jour(l["jour"]), l["produit"], l["enseigne"], l["prix"], l["releves"], l["dernier"])),
    "indicateurs": ("INSERT INTO indicateurs VALUES (%s, %s, %s) ON CONFLICT DO NOTHING",
                    lambda l: (l["id"], l["periode"], l["valeur"])),
    "meta": ("INSERT INTO meta VALUES (%s, %s) ON CONFLICT DO NOTHING",
             lambda l: (l["cle"], l["valeur"])),
}

# Les identifiants des arguments et des rencontres sont gardés (OVERRIDING SYSTEM VALUE) :
# les réactions et les inscriptions y font référence.
DEBATS_TABLES = {
    "reglages": ("INSERT INTO reglages VALUES (%s, %s) ON CONFLICT DO NOTHING",
                 lambda l: (l["cle"], l["valeur"])),
    "positions": ("INSERT INTO positions VALUES (%s, %s, %s, %s, %s) ON CONFLICT DO NOTHING",
                  lambda l: (l["sujet"], l["auteur"], l["avant"], l["apres"], _instant(l["maj"]))),
    "arguments": ("""INSERT INTO arguments (id, sujet, auteur, pseudo, camp, texte, cree, masque)
                     OVERRIDING SYSTEM VALUE VALUES (%s, %s, %s, %s, %s, %s, %s, %s) ON CONFLICT DO NOTHING""",
                  lambda l: (l["id"], l["sujet"], l["auteur"], l["pseudo"], l["camp"], l["texte"],
                             _instant(l["cree"]), bool(l["masque"]))),
    "rencontres": ("""INSERT INTO rencontres (id, auteur, pseudo, titre, sujet, mode, ville, lieu, lien, debut,
                                              duree_min, places, description, cree, masque)
                      OVERRIDING SYSTEM VALUE VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                      ON CONFLICT DO NOTHING""",
                   lambda l: (l["id"], l["auteur"], l["pseudo"], l["titre"], l["sujet"], l["mode"], l["ville"],
                              l["lieu"], l["lien"], _instant(l["debut"]), l["duree_min"], l["places"],
                              l["description"], _instant(l["cree"]), bool(l["masque"]))),
    "reactions": ("""INSERT INTO reactions SELECT %s, %s WHERE EXISTS (SELECT 1 FROM arguments WHERE id = %s)
                     ON CONFLICT DO NOTHING""",
                  lambda l: (l["argument"], l["auteur"], l["argument"])),
    "inscriptions": ("""INSERT INTO inscriptions (rencontre, auteur, pseudo)
                        SELECT %s, %s, %s WHERE EXISTS (SELECT 1 FROM rencontres WHERE id = %s)
                        ON CONFLICT DO NOTHING""",
                     lambda l: (l["rencontre"], l["auteur"], l["pseudo"], l["rencontre"])),
    "signalements": ("INSERT INTO signalements VALUES (%s, %s, %s) ON CONFLICT DO NOTHING",
                     lambda l: (l["cible"], l["cible_id"], l["auteur"])),
    "matchs": ("INSERT INTO matchs VALUES (%s, %s, %s, %s, %s, %s, %s) ON CONFLICT DO NOTHING",
               lambda l: (l["auteur"], l["session"], Jsonb(json.loads(l["ordre"])), l["predit"], l["aime"],
                          l["rang"], _instant(l["cree"]))),
}


def _recopier(chemin: Path, tables: dict) -> dict[str, int]:
    if not chemin.exists():
        log.info("%s absent : rien à reprendre.", chemin)
        return {}
    source = sqlite3.connect(chemin)
    source.row_factory = sqlite3.Row
    comptes = {}
    try:
        with base.connexion() as con, con.cursor() as cur:   # une seule transaction par fichier
            for table, (requete, convertir) in tables.items():
                lignes = [convertir(l) for l in _lignes(source, table)]
                if lignes:
                    cur.executemany(requete, lignes)
                comptes[table] = len(lignes)
            for table in ("arguments", "rencontres"):
                if table in tables:   # les prochains identifiants repartent après les anciens
                    cur.execute(f"""SELECT setval(pg_get_serial_sequence('{table}', 'id'),
                                                  COALESCE((SELECT MAX(id) FROM {table}), 0) + 1, false)""")
    finally:
        source.close()
    return comptes


def migrer() -> dict:
    resultat = {"prix": _recopier(PRIX, PRIX_TABLES), "debats": _recopier(DEBATS, DEBATS_TABLES)}
    if SONDAGES.exists():
        rel = json.loads(SONDAGES.read_text(encoding="utf-8"))
        with base.connexion() as con:
            sondages._enregistrer(con, rel)
        resultat["sondages"] = len(rel["premier_tour"]) + len(rel["second_tour"])
    return resultat


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    for partie, detail in migrer().items():
        print(partie, detail)
