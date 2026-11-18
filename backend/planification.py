"""Mises à jour automatiques : deux fois par jour, et à la connexion.

Règle unique, partagée par toutes les collectes : une mise à jour est due si la
dernière réussie date d'avant la dernière échéance passée (8 h ou 18 h, voir
config.HEURES_MAJ). Conséquences :
  - serveur allumé en continu : deux mises à jour par jour ;
  - ordinateur éteint la nuit : rattrapage au démarrage ;
  - visite après une échéance manquée : la page déclenche la mise à jour
    (route /api/etat), sans attendre le planificateur.
"""
import logging
import threading
from datetime import datetime, timedelta

from . import config

log = logging.getLogger("planification")
_lance = threading.Event()


def echeance_precedente(maintenant: datetime) -> datetime:
    """Dernière heure de mise à jour déjà passée."""
    heures = sorted(config.HEURES_MAJ)
    passees = [h for h in heures if maintenant.hour >= h]
    if passees:
        return maintenant.replace(hour=passees[-1], minute=0, second=0, microsecond=0)
    veille = maintenant - timedelta(days=1)
    return veille.replace(hour=heures[-1], minute=0, second=0, microsecond=0)


def echeance_suivante(maintenant: datetime) -> datetime:
    heures = sorted(config.HEURES_MAJ)
    a_venir = [h for h in heures if maintenant.hour < h]
    if a_venir:
        return maintenant.replace(hour=a_venir[0], minute=0, second=0, microsecond=0)
    demain = maintenant + timedelta(days=1)
    return demain.replace(hour=heures[0], minute=0, second=0, microsecond=0)


def est_due(derniere_maj: str | None, maintenant: datetime | None = None) -> bool:
    """Vrai si la dernière mise à jour réussie est antérieure à la dernière échéance."""
    if not derniere_maj:
        return True
    maintenant = maintenant or datetime.now()
    try:
        return datetime.fromisoformat(derniere_maj) < echeance_precedente(maintenant)
    except ValueError:
        return True


def tout_rafraichir() -> dict:
    """Lance en arrière-plan chaque collecte qui est due. Ne bloque jamais."""
    from . import indicateurs, matieres, sondages, synchro   # imports tardifs : évite une boucle d'imports

    if not config.COLLECTE_AU_DEMARRAGE:
        return {"indicateurs": False, "prix": False, "donnees": False}
    return {
        "indicateurs": indicateurs.rafraichir_en_fond(),
        "prix": matieres.rafraichir_en_fond(),
        "donnees": synchro.synchroniser_en_fond(),
        "sondages": sondages.rafraichir_en_fond(),
    }


def demarrer():
    """Démarre le planificateur (un seul fil, même si la fonction est appelée deux fois)."""
    if _lance.is_set() or not config.COLLECTE_AU_DEMARRAGE:
        return
    _lance.set()

    def boucle():
        attente = threading.Event()
        while True:
            try:
                tout_rafraichir()
            except Exception:   # le planificateur ne doit jamais s'arrêter
                log.exception("Erreur dans le planificateur")
            attente.wait(config.PAUSE_PLANIFICATEUR_MIN * 60)

    threading.Thread(target=boucle, daemon=True, name="planificateur").start()
    log.info("Mises à jour automatiques à %s.", " et ".join(f"{h} h" for h in sorted(config.HEURES_MAJ)))
