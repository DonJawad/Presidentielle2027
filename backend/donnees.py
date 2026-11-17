"""Lecture des fichiers de données.

Les fichiers sont relus à chaque appel : une modification d'un JSON est visible
au rechargement de la page, sans redémarrer le serveur.
"""
import json

from . import config


class ErreurDonnees(Exception):
    """Fichier de données absent ou mal formé."""


def charger(nom: str):
    chemin = config.DATA / nom
    try:
        return json.loads(chemin.read_text(encoding="utf-8"))
    except FileNotFoundError as e:
        raise ErreurDonnees(f"Fichier manquant : {chemin}") from e
    except json.JSONDecodeError as e:
        raise ErreurDonnees(
            f"JSON invalide dans {nom}, ligne {e.lineno}, colonne {e.colno} : {e.msg}"
        ) from e


def themes():
    return charger("themes.json")


def candidats():
    return charger("candidats.json")


def candidat(identifiant: str):
    for c in candidats():
        if c["id"] == identifiant:
            return c
    return None


def programmes():
    """Propositions de chaque candidat classées par thématique, avec photo et sources."""
    return charger("programmes.json")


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
