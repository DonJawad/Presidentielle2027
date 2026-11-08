"""Collecte des prix, à lancer une fois par jour (cron ou launchd).

    python -m backend.collecte

Utile surtout pour les prix à la pompe : la source officielle ne donne que le
prix du moment, donc l'historique n'existe que si l'on photographie chaque jour.
"""
import logging

from .matieres import rafraichir


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    resume = rafraichir(force=True)
    print(f"Statut : {resume.get('statut')}")
    if resume.get("derniere_maj"):
        print(f"Données enregistrées le {resume['derniere_maj']}")
    for source, message in (resume.get("erreurs") or {}).items():
        print(f"  échec {source} : {message}")
    return 0 if resume.get("statut") == "ok" else 1


if __name__ == "__main__":
    raise SystemExit(main())
