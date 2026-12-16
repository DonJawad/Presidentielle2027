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
CACHE = Path(os.environ.get("P2027_DOSSIER_CACHE", RACINE / "cache"))

# Base PostgreSQL : toutes les données servies par le site (voir base.py et schema.sql).
# Render, Neon, Supabase… donnent une adresse de la forme postgresql://utilisateur:motdepasse@hote/base
DATABASE_URL = os.environ.get("DATABASE_URL", "")
CONNEXIONS_MAX = int(os.environ.get("P2027_CONNEXIONS_MAX", "10"))   # taille du pool de connexions
TIMEOUT_BASE = 30              # secondes pour joindre la base au démarrage

# Matières premières
TTL_HEURES = 6                 # âge maximal du cache avant nouveau téléchargement
RELANCE_MIN_APRES_ECHEC = 5    # minutes d'attente avant de réessayer après un échec total
HISTORIQUE_INITIAL = "5y"      # profondeur du premier téléchargement Yahoo
HISTORIQUE_INCREMENT = "1mo"   # profondeur des mises à jour suivantes
TIMEOUT_HTTP = 20              # secondes
POINTS_MAX_GRAPHIQUE = 400     # au-delà, la série envoyée au navigateur est allégée

# Mises à jour automatiques : deux fois par jour, à ces heures (heure de la machine).
# Une mise à jour manquée (ordinateur éteint) est rattrapée au démarrage ou à la
# première visite : voir planification.py.
HEURES_MAJ = (8, 18)
PAUSE_PLANIFICATEUR_MIN = 10   # le planificateur regarde l'heure toutes les dix minutes

# Indicateurs économiques et financiers (BCE, Eurostat, Yahoo Finance)
OBSERVATIONS_INDICATEUR = 24   # nombre de points gardés pour la petite courbe

# Synchronisation des données éditoriales (programmes, candidats, contexte…)
DONNEES_SYNCHRO = CACHE / "donnees"        # copie la plus récente reçue du dépôt
DEPOT_DISTANT = "origin"
BRANCHE = "main"
# Si le projet n'est pas un clone git : adresse d'un dossier « backend/data » public, sans / final.
URL_DONNEES = os.environ.get("P2027_URL_DONNEES", "")
TIMEOUT_GIT = 40               # secondes

# Débats et rencontres : contenu écrit par les visiteurs (tables de la base PostgreSQL).
JETON_ADMIN = os.environ.get("P2027_JETON_ADMIN", "")   # vide = pas d'accès administrateur
SIGNALEMENTS_AVANT_MASQUAGE = 3
ARGUMENTS_MAX_PAR_HEURE = 5
RENCONTRES_MAX_PAR_JOUR = 3

# Mettre P2027_SANS_COLLECTE=1 pour ne lancer aucun téléchargement (tests, hors-ligne)
COLLECTE_AU_DEMARRAGE = os.environ.get("P2027_SANS_COLLECTE", "0") != "1"
# Mettre P2027_SANS_SYNCHRO=1 pour garder strictement les fichiers locaux de backend/data
SYNCHRO_ACTIVE = COLLECTE_AU_DEMARRAGE and os.environ.get("P2027_SANS_SYNCHRO", "0") != "1"
