"""Synchronisation des données éditoriales : programmes, candidats, contexte, débats.

Les indicateurs chiffrés se mettent à jour seuls (indicateurs.py). Un programme
ou une nouvelle candidature, eux, demandent une relecture : ils sont corrigés
dans le dépôt du projet, et chaque copie installée vient y chercher la dernière
version, deux fois par jour et à la connexion.

Fonctionnement :
  1. on regarde le numéro de version publié (backend/data/version.json) ;
  2. s'il est plus grand que le nôtre, on télécharge les fichiers de données
     dans un dossier provisoire ;
  3. on les contrôle avec les mêmes règles qu'au démarrage du serveur ;
  4. s'ils sont valides, ils remplacent la copie de cache/donnees, puis sont
     importés dans la base PostgreSQL (voir editorial.py).
Les fichiers de backend/data ne sont jamais modifiés. Supprimer cache/donnees
revient aux fichiers du projet.

Deux façons de joindre le dépôt :
  - le projet est un clone git : « git fetch », puis lecture des fichiers de la
    branche distante (fonctionne aussi avec un dépôt privé, avec vos accès) ;
  - sinon : téléchargement depuis l'adresse config.URL_DONNEES, si elle est renseignée.

À la main :  python -m backend.synchro
"""
import json
import logging
import os
import shutil
import subprocess
import tempfile
import threading
from datetime import datetime, timedelta
from pathlib import Path

import requests

from . import config, donnees, planification

log = logging.getLogger("synchro")
ETAT = config.CACHE / "synchro.json"

_verrou = threading.Lock()
_etat = {"en_cours": False}


# ---------------------------------------------------------------- état

def lire_etat() -> dict:
    try:
        return json.loads(ETAT.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _ecrire_etat(**champs):
    etat = {**lire_etat(), **champs}
    config.CACHE.mkdir(parents=True, exist_ok=True)
    ETAT.write_text(json.dumps(etat, ensure_ascii=False, indent=2), encoding="utf-8")


# ---------------------------------------------------------------- accès au dépôt

def _git(*arguments: str) -> str:
    resultat = subprocess.run(
        ["git", "-C", str(config.RACINE), *arguments],
        capture_output=True, text=True, timeout=config.TIMEOUT_GIT,
        env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},   # jamais de question posée dans le terminal
    )
    if resultat.returncode != 0:
        raise RuntimeError((resultat.stderr or resultat.stdout).strip().splitlines()[-1] if (resultat.stderr or resultat.stdout).strip() else "commande git en échec")
    return resultat.stdout


def _source():
    """Renvoie (nom, fonction de lecture d'un fichier de données) ou None si aucune source."""
    if (config.RACINE / ".git").exists() and shutil.which("git"):
        _git("fetch", "--quiet", config.DEPOT_DISTANT, config.BRANCHE)
        return "git", lambda nom: _git("show", f"FETCH_HEAD:backend/data/{nom}")
    if config.URL_DONNEES:
        def par_http(nom):
            reponse = requests.get(f"{config.URL_DONNEES.rstrip('/')}/{nom}", timeout=config.TIMEOUT_HTTP)
            reponse.raise_for_status()
            return reponse.text
        return "http", par_http
    return None


# ---------------------------------------------------------------- synchronisation

def _controler(dossier: Path) -> list[str]:
    from .validation import valider   # import tardif : validation importe donnees

    with donnees.depuis(dossier):
        return valider()


def synchroniser(force: bool = False) -> dict:
    """Récupère la dernière version publiée des données. Ne lève pas d'exception réseau."""
    if not _verrou.acquire(blocking=False):
        return {"statut": "deja_en_cours"}
    _etat["en_cours"] = True
    maintenant = datetime.now()
    horodatage = maintenant.isoformat(timespec="seconds")
    try:
        etat = lire_etat()
        if not force:
            if not planification.est_due(etat.get("derniere_verification"), maintenant):
                return {"statut": "a_jour"}
            tentative = etat.get("derniere_tentative")
            if tentative and maintenant - datetime.fromisoformat(tentative) < timedelta(minutes=config.RELANCE_MIN_APRES_ECHEC):
                return {"statut": "attente_apres_echec"}
        _ecrire_etat(derniere_tentative=horodatage)

        source = _source()
        if source is None:
            _ecrire_etat(derniere_verification=horodatage, erreur=None, source=None)
            return {"statut": "sans_source"}
        nom_source, lire_fichier = source

        publiee = int(json.loads(lire_fichier("version.json"))["numero"])
        actuelle = version_active()["numero"]
        if publiee <= actuelle:
            _ecrire_etat(derniere_verification=horodatage, erreur=None, source=nom_source)
            return {"statut": "a_jour", "version": actuelle}

        with tempfile.TemporaryDirectory(dir=_dossier_parent()) as provisoire:
            provisoire = Path(provisoire)
            for nom in donnees.FICHIERS:
                contenu = lire_fichier(nom)
                json.loads(contenu)   # un fichier illisible arrête tout avant l'installation
                (provisoire / nom).write_text(contenu, encoding="utf-8")
            problemes = _controler(provisoire)
            if problemes:
                raise RuntimeError(f"version {publiee} refusée, {len(problemes)} problème(s) : {problemes[0]}")
            ancien = config.DONNEES_SYNCHRO.with_name("donnees.ancien")
            shutil.rmtree(ancien, ignore_errors=True)
            if config.DONNEES_SYNCHRO.exists():
                config.DONNEES_SYNCHRO.rename(ancien)
            shutil.copytree(provisoire, config.DONNEES_SYNCHRO)
            shutil.rmtree(ancien, ignore_errors=True)

        from . import editorial   # import tardif : editorial importe validation, qui importe donnees
        editorial.preparer(config.DONNEES_SYNCHRO)
        _ecrire_etat(derniere_verification=horodatage, derniere_installation=horodatage, erreur=None, source=nom_source)
        log.info("Données mises à jour : version %s (au lieu de %s).", publiee, actuelle)
        return {"statut": "mis_a_jour", "version": publiee, "precedente": actuelle}
    except Exception as e:
        log.warning("Synchronisation des données impossible : %s", e)
        _ecrire_etat(erreur=f"{type(e).__name__} : {e}")
        return {"statut": "echec", "erreur": str(e)}
    finally:
        _etat["en_cours"] = False
        _verrou.release()


def _dossier_parent() -> Path:
    config.CACHE.mkdir(parents=True, exist_ok=True)
    return config.CACHE


def synchroniser_en_fond(force: bool = False) -> bool:
    if _etat["en_cours"] or not config.SYNCHRO_ACTIVE:
        return False
    if not force and not planification.est_due(lire_etat().get("derniere_verification")):
        return False
    threading.Thread(target=synchroniser, kwargs={"force": force}, daemon=True).start()
    return True


def en_cours() -> bool:
    return _etat["en_cours"]


def version_active() -> dict:
    """Numéro et date des données servies en ce moment."""
    try:
        v = donnees.version()
        return {"numero": int(v["numero"]), "date": v.get("date")}
    except (donnees.ErreurDonnees, KeyError, ValueError, TypeError):
        return {"numero": 0, "date": None}


def resume() -> dict:
    etat = lire_etat()
    return {
        **version_active(),
        "origine": "depot" if donnees.dossier_actif() == config.DONNEES_SYNCHRO else "projet",
        "active": config.SYNCHRO_ACTIVE,
        "en_cours": en_cours(),
        "derniere_verification": etat.get("derniere_verification"),
        "derniere_installation": etat.get("derniere_installation"),
        "erreur": etat.get("erreur"),
    }


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    print(synchroniser(force=True))
