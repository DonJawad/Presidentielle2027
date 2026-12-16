"""Lecture des données éditoriales.

Les gros fichiers (candidats, programmes, parcours) sont importés dans PostgreSQL
(voir editorial.py) : en temps normal, candidats(), programmes() et parcours()
interrogent la base. Pendant un contrôle de fichiers (bloc « with depuis(dossier) »,
utilisé par validation.py avant chaque import), ils lisent les JSON eux-mêmes.

Les petits fichiers de réglages (thèmes, paramètres, sujets…) restent en JSON et
sont relus à chaque appel : une modification est visible au rechargement de la page.

Deux dossiers possibles :
  - backend/data            les fichiers du projet, ceux que l'on modifie à la main ;
  - cache/donnees           la copie la plus récente reçue du dépôt (voir synchro.py).
La copie reçue n'est utilisée que si son numéro de version est strictement plus
grand que celui du projet. Après un « git pull », le projet reprend donc la main.
"""
import contextvars
import json
from contextlib import contextmanager
from pathlib import Path

from . import config

# Fichiers éditoriaux : ce que la synchronisation a le droit de remplacer.
FICHIERS = ("version.json", "journal.json", "candidats.json", "themes.json", "contexte.json",
            "parametres.json", "profils_types.json", "matieres.json", "indicateurs.json", "debats.json",
            "programmes.json", "conso.json", "enseignes.json", "parcours.json", "sujets.json", "instituts.json",
            "chiffrage.json")

_dossier_force: contextvars.ContextVar = contextvars.ContextVar("dossier_force", default=None)


class ErreurDonnees(Exception):
    """Fichier de données absent ou mal formé."""


def _lire(chemin: Path, nom: str):
    try:
        return json.loads(chemin.read_text(encoding="utf-8"))
    except FileNotFoundError as e:
        raise ErreurDonnees(f"Fichier manquant : {chemin}") from e
    except json.JSONDecodeError as e:
        raise ErreurDonnees(
            f"JSON invalide dans {nom}, ligne {e.lineno}, colonne {e.colno} : {e.msg}"
        ) from e


def _numero(dossier: Path) -> int:
    try:
        return int(json.loads((dossier / "version.json").read_text(encoding="utf-8"))["numero"])
    except (OSError, ValueError, KeyError, TypeError):
        return -1


def dossier_actif() -> Path:
    """Le dossier d'où viennent les données servies en ce moment."""
    force = _dossier_force.get()
    if force is not None:
        return force
    if config.SYNCHRO_ACTIVE and _numero(config.DONNEES_SYNCHRO) > _numero(config.DATA):
        return config.DONNEES_SYNCHRO
    return config.DATA


@contextmanager
def depuis(dossier: Path):
    """Lit temporairement les données dans un autre dossier (contrôle d'une copie reçue)."""
    jeton = _dossier_force.set(Path(dossier))
    try:
        yield
    finally:
        _dossier_force.reset(jeton)


def charger(nom: str):
    return _lire(dossier_actif() / nom, nom)


def themes():
    return charger("themes.json")


def _controle_de_fichiers() -> bool:
    """Vrai dans un bloc « with depuis(dossier) » : on lit alors les JSON, pas la base."""
    return _dossier_force.get() is not None


def candidats():
    if _controle_de_fichiers():
        return charger("candidats.json")
    from . import editorial
    return editorial.candidats()


def candidat(identifiant: str):
    if _controle_de_fichiers():
        return next((c for c in candidats() if c["id"] == identifiant), None)
    from . import editorial
    return editorial.candidat(identifiant)


def programmes():
    """Propositions de chaque candidat classées par thématique, avec photo et sources."""
    if _controle_de_fichiers():
        return charger("programmes.json")
    from . import editorial
    return editorial.programmes()


def parcours():
    """Onglet Histoire : parti, origines, études, métiers, parcours politique et actualité."""
    if _controle_de_fichiers():
        return charger("parcours.json")
    from . import editorial
    return editorial.parcours()


def instituts():
    """Onglet Sondages : instituts suivis, source et dates du scrutin."""
    return charger("instituts.json")


def sujets():
    """Les dix sujets du profil : options d'avis et position de chaque candidat."""
    return charger("sujets.json")


def parametres():
    return charger("parametres.json")


def contexte():
    return charger("contexte.json")


def profils_types():
    return charger("profils_types.json")


def conso():
    """Séries Insee : inflation et prix de détail, catalogue du panier."""
    return charger("conso.json")


def enseignes():
    """Prix relevés en magasin par enseigne (Open Prices) : enseignes suivies et produits."""
    return charger("enseignes.json")


def matieres():
    return charger("matieres.json")


def indicateurs():
    return charger("indicateurs.json")


def debats():
    return charger("debats.json")


def journal():
    return charger("journal.json")


def version():
    return charger("version.json")
