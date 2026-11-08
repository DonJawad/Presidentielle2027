"""Réglages techniques de l'application.

Les paramètres économiques (SMIC, prix de repli du carburant, échelles de notation)
sont dans data/parametres.json, pas ici.
"""
import os
from pathlib import Path

DOSSIER_BACKEND = Path(__file__).resolve().parent
RACINE = DOSSIER_BACKEND.parent
DATA = DOSSIER_BACKEND / "data"
FRONTEND = RACINE / "frontend"
CACHE = RACINE / "cache"
BASE_PRIX = CACHE / "prix.sqlite"

# Matières premières
TTL_HEURES = 6                 # âge maximal du cache avant nouveau téléchargement
RELANCE_MIN_APRES_ECHEC = 5    # minutes d'attente avant de réessayer après un échec total
HISTORIQUE_INITIAL = "5y"      # profondeur du premier téléchargement Yahoo
HISTORIQUE_INCREMENT = "1mo"   # profondeur des mises à jour suivantes
TIMEOUT_HTTP = 20              # secondes
POINTS_MAX_GRAPHIQUE = 400     # au-delà, la série envoyée au navigateur est allégée

# Mettre P2027_SANS_COLLECTE=1 pour ne pas lancer de téléchargement au démarrage (tests, hors-ligne)
COLLECTE_AU_DEMARRAGE = os.environ.get("P2027_SANS_COLLECTE", "0") != "1"
