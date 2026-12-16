"""Données éditoriales : des fichiers JSON du dépôt vers PostgreSQL.

Les programmes, les candidats et les parcours sont rédigés à la main dans
backend/data/*.json : c'est pratique à relire, à corriger et à versionner avec
git. Mais le site ne lit plus ces fichiers à chaque clic. Au démarrage (et
après une synchronisation), on les contrôle puis on les importe dans des tables
(voir schema.sql) ; le site interroge ensuite la base.

L'import n'a lieu que si les fichiers ont changé : on compare leur empreinte
SHA-256 à celle du dernier import, gardée dans la table meta. Les contrôles de
validation.py ne tournent donc qu'à ce moment-là, plus à chaque démarrage.

L'import se fait en une seule transaction : si une ligne est refusée (clé
étrangère, contrainte…), rien n'est changé et le site continue de servir
l'ancienne version.
"""
import hashlib
import json
import logging
from pathlib import Path

from psycopg.types.json import Jsonb

from . import base, donnees

log = logging.getLogger("editorial")

CLE_EMPREINTE = "editorial_empreinte"
CLES_META = (CLE_EMPREINTE, "programmes_entete", "parcours_entete")   # ce que l'import range dans meta
VERROU_IMPORT = 2027_02
CHAMPS_PROPOSITION = ("titre", "explication", "icone", "probleme", "pourquoi", "comment", "cout", "juridique", "but")
IDENTITE = ("id", "nom", "parti", "couleur")   # rangés dans personnalites, pas dans la fiche du candidat


class DonneesRefusees(RuntimeError):
    def __init__(self, problemes: list[str]):
        super().__init__(f"{len(problemes)} problème(s) dans les fichiers de données")
        self.problemes = problemes


# ---------------------------------------------------------------- import

def empreinte(dossier: Path) -> str:
    """SHA-256 de tous les fichiers éditoriaux : change dès qu'un caractère change."""
    h = hashlib.sha256()
    for nom in donnees.FICHIERS:
        h.update(nom.encode())
        try:
            h.update((Path(dossier) / nom).read_bytes())
        except OSError:
            h.update(b"<absent>")
    return h.hexdigest()


def preparer(dossier: Path | None = None) -> bool:
    """Importe les fichiers s'ils ont changé depuis le dernier import. Renvoie True si un import a eu lieu.

    Lève DonneesRefusees si les fichiers ne passent pas les contrôles : la base garde alors l'ancienne version.
    """
    dossier = Path(dossier or donnees.dossier_actif())
    signe = empreinte(dossier)
    with base.connexion() as con:
        if base.lire_meta(con, CLE_EMPREINTE) == signe:
            return False

    from .validation import valider   # import tardif : validation importe donnees

    with donnees.depuis(dossier):      # les contrôles portent sur les fichiers, pas sur la base
        problemes = valider()
        if problemes:
            raise DonneesRefusees(problemes)
        candidats, programmes, parcours = donnees.candidats(), donnees.programmes(), donnees.parcours()

    with base.connexion() as con:
        # Deux instances qui démarrent ensemble : la seconde attend, puis voit que c'est fait.
        con.execute("SELECT pg_advisory_xact_lock(%s)", (VERROU_IMPORT,))
        if base.lire_meta(con, CLE_EMPREINTE) == signe:
            return False
        _importer(con, candidats, programmes, parcours)
        base.ecrire_meta(con, CLE_EMPREINTE, signe)
    log.info("Données éditoriales importées : %d personnalités, %d propositions.",
             len(programmes["candidats"]),
             sum(len(t["propositions"]) for p in programmes["candidats"].values() for t in p["themes"]))
    return True


def _entete(contenu: dict, sauf: str) -> str:
    """Les champs de premier niveau autres que la liste principale (date de collecte, aide…)."""
    return json.dumps({k: v for k, v in contenu.items() if k not in sauf.split()}, ensure_ascii=False)


def _importer(con, candidats: list[dict], programmes: dict, parcours: dict) -> None:
    for table in ("parcours", "propositions", "candidats", "personnalites", "themes_programme"):
        con.execute(f"DELETE FROM {table}")
    notes = {c["id"]: c for c in candidats}

    with con.cursor() as cur:
        cur.executemany("INSERT INTO themes_programme (id, nom, ordre) VALUES (%s, %s, %s)",
                        [(t["id"], t["nom"], i) for i, t in enumerate(programmes["themes"])])

        # Le nom, le parti et la couleur des candidats notés sont dans candidats.json ;
        # ceux des autres personnalités, dans programmes.json. Dans la base : une seule fois.
        personnes = []
        for i, (pid, p) in enumerate(programmes["candidats"].items()):
            identite = notes.get(pid, p)
            personnes.append((pid, identite.get("nom"), identite.get("parti"), identite.get("couleur"), i,
                              p.get("note"), Jsonb(p["photo"]) if p.get("photo") is not None else None,
                              Jsonb(p.get("sources", []))))
        cur.executemany("""INSERT INTO personnalites (id, nom, parti, couleur, ordre, note, photo, sources)
                           VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""", personnes)

        cur.executemany("INSERT INTO candidats (id, ordre, fiche) VALUES (%s, %s, %s)",
                        [(c["id"], i, Jsonb({k: v for k, v in c.items() if k not in IDENTITE}))
                         for i, c in enumerate(candidats)])

        lignes = [(pid, t["id"], rang, *(prop.get(champ) for champ in CHAMPS_PROPOSITION))
                  for pid, p in programmes["candidats"].items()
                  for t in p["themes"]
                  for rang, prop in enumerate(t["propositions"])]
        cur.executemany(f"""INSERT INTO propositions (personnalite, theme, ordre, {", ".join(CHAMPS_PROPOSITION)})
                            VALUES (%s, %s, %s{", %s" * len(CHAMPS_PROPOSITION)})""", lignes)

        cur.executemany("INSERT INTO parcours (personnalite, fiche) VALUES (%s, %s)",
                        [(pid, Jsonb(fiche)) for pid, fiche in parcours["candidats"].items()])

    base.ecrire_meta(con, "programmes_entete", _entete(programmes, "themes candidats"))
    base.ecrire_meta(con, "parcours_entete", _entete(parcours, "candidats"))


# ---------------------------------------------------------------- lecture

_SELECT_CANDIDAT = """SELECT c.id, p.nom, p.parti, p.couleur, c.fiche
                      FROM candidats c JOIN personnalites p USING (id)"""


def _candidat(ligne) -> dict:
    return {"id": ligne["id"], "nom": ligne["nom"], "parti": ligne["parti"], "couleur": ligne["couleur"],
            **ligne["fiche"]}


def candidats() -> list[dict]:
    with base.connexion() as con:
        return [_candidat(l) for l in con.execute(_SELECT_CANDIDAT + " ORDER BY c.ordre")]


def candidat(identifiant: str) -> dict | None:
    with base.connexion() as con:
        ligne = con.execute(_SELECT_CANDIDAT + " WHERE c.id = %s", (identifiant,)).fetchone()
    return _candidat(ligne) if ligne else None


def _proposition(ligne) -> dict:
    return {champ: ligne[champ] for champ in CHAMPS_PROPOSITION if ligne[champ] is not None}


def programmes() -> dict:
    """Reconstitue exactement la structure de programmes.json (l'interface n'a pas à changer)."""
    with base.connexion() as con:
        entete = json.loads(base.lire_meta(con, "programmes_entete") or "{}")
        themes = con.execute("SELECT id, nom FROM themes_programme ORDER BY ordre").fetchall()
        personnes = con.execute("""
            SELECT p.*, c.id IS NOT NULL AS note_dans_candidats
            FROM personnalites p LEFT JOIN candidats c USING (id) ORDER BY p.ordre""").fetchall()
        props = con.execute(f"""
            SELECT pr.personnalite, pr.theme, {", ".join("pr." + c for c in CHAMPS_PROPOSITION)}
            FROM propositions pr JOIN themes_programme t ON t.id = pr.theme
            ORDER BY pr.personnalite, t.ordre, pr.ordre""").fetchall()

    par_personne: dict[str, dict[str, list]] = {}
    for l in props:
        par_personne.setdefault(l["personnalite"], {}).setdefault(l["theme"], []).append(_proposition(l))

    fiches = {}
    for p in personnes:
        fiche = {} if p["note_dans_candidats"] else {"nom": p["nom"], "parti": p["parti"], "couleur": p["couleur"]}
        fiche |= {"photo": p["photo"], "note": p["note"], "sources": p["sources"],
                  "themes": [{"id": t, "propositions": liste} for t, liste in par_personne.get(p["id"], {}).items()]}
        fiches[p["id"]] = fiche
    return {**entete, "themes": [dict(t) for t in themes], "candidats": fiches}


def propositions(theme: str | None = None, personnalite: str | None = None) -> list[dict]:
    """Les propositions d'un thème et/ou d'une personnalité, sans charger tout le reste.

    C'est le gain direct de la base : la requête passe par un index et ne lit que les lignes utiles.
    """
    conditions, valeurs = [], []
    if theme:
        conditions.append("pr.theme = %s")
        valeurs.append(theme)
    if personnalite:
        conditions.append("pr.personnalite = %s")
        valeurs.append(personnalite)
    where = ("WHERE " + " AND ".join(conditions)) if conditions else ""
    with base.connexion() as con:
        lignes = con.execute(f"""
            SELECT pr.id, pr.personnalite, p.nom, p.couleur, pr.theme, t.nom AS nom_theme,
                   {", ".join("pr." + c for c in CHAMPS_PROPOSITION)}
            FROM propositions pr
            JOIN personnalites p ON p.id = pr.personnalite
            JOIN themes_programme t ON t.id = pr.theme
            {where}
            ORDER BY p.ordre, t.ordre, pr.ordre""", valeurs).fetchall()
    return [{"id": l["id"], "personnalite": {"id": l["personnalite"], "nom": l["nom"], "couleur": l["couleur"]},
             "theme": {"id": l["theme"], "nom": l["nom_theme"]}, **_proposition(l)} for l in lignes]


def parcours() -> dict:
    with base.connexion() as con:
        entete = json.loads(base.lire_meta(con, "parcours_entete") or "{}")
        lignes = con.execute("""SELECT pa.personnalite, pa.fiche FROM parcours pa
                                JOIN personnalites p ON p.id = pa.personnalite ORDER BY p.ordre""").fetchall()
    return {**entete, "candidats": {l["personnalite"]: l["fiche"] for l in lignes}}
