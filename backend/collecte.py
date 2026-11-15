"""Mise à jour complète, à la main ou par une tâche planifiée du système.

    python -m backend.collecte

Le serveur fait déjà ce travail tout seul, deux fois par jour, tant qu'il est
allumé (voir planification.py). Cette commande sert quand il ne tourne pas en
continu : la lancer chaque jour par cron ou launchd garde l'historique des prix
à la pompe sans trou, la source officielle ne donnant que le prix du moment.
"""
import logging

from . import indicateurs, matieres, synchro


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    echecs = 0
    for nom, action in (("Prix", lambda: matieres.rafraichir(force=True)),
                        ("Indicateurs", lambda: indicateurs.rafraichir(force=True)),
                        ("Programmes et candidats", lambda: synchro.synchroniser(force=True))):
        resume = action()
        statut = resume.get("statut")
        print(f"{nom} : {statut}" + (f" (version {resume['version']})" if resume.get("version") else ""))
        for source, message in (resume.get("erreurs") or {}).items():
            print(f"  échec {source} : {message}")
        if resume.get("erreur"):
            print(f"  {resume['erreur']}")
        echecs += statut == "echec"
    return 1 if echecs else 0


if __name__ == "__main__":
    raise SystemExit(main())
