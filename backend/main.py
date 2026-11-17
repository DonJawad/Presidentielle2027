"""Serveur de l'application.

Lancement :  uvicorn backend.main:app --reload --reload-include '*.json'
Puis ouvrir http://127.0.0.1:8000 (documentation de l'API : /docs).
"""
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from . import config, conso, donnees, enseignes, matieres, notation
from . import profil as moteur_profil
from .modeles import OPTIONS, DemandeClassement, DemandePanier, DemandeProfil
from .validation import valider

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s : %(message)s")
log = logging.getLogger("app")


@asynccontextmanager
async def cycle_de_vie(app: FastAPI):
    problemes = valider()
    if problemes:
        for p in problemes:
            log.error(p)
        raise RuntimeError(f"{len(problemes)} problème(s) dans les fichiers de données, voir ci-dessus.")
    log.info("Données valides : %d candidats.", len(donnees.candidats()))
    if config.COLLECTE_AU_DEMARRAGE:
        matieres.rafraichir_en_fond()
    yield


app = FastAPI(
    title="Présidentielle 2027 : comparateur économique",
    version="2.1",
    lifespan=cycle_de_vie,
)


@app.exception_handler(donnees.ErreurDonnees)
async def _erreur_donnees(request: Request, exc: donnees.ErreurDonnees):
    return JSONResponse(status_code=500, content={"detail": str(exc)})


# ------------------------------------------------------------ contenus

MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août",
        "septembre", "octobre", "novembre", "décembre"]


@app.get("/api/contexte", tags=["Contenus"])
def lire_contexte():
    """Le point du moment. Le chiffre marqué « auto »: « inflation » suit l'Insee
    dès qu'une collecte a eu lieu ; sinon la valeur saisie dans contexte.json reste."""
    ctx = donnees.contexte()
    try:
        e = conso.lire()["ensemble"]
    except Exception as err:   # cache absent ou illisible : on garde la saisie manuelle
        log.warning("Inflation automatique indisponible : %s", err)
        e = None
    if e:
        mois = MOIS[int(e["periode"][5:7]) - 1]
        valeur = f"{e['valeur']:.1f} %".replace(".", ",")
        ctx["inflation"] = {"valeur": valeur, "mois": mois, "periode": e["periode"]}
        for ch in ctx["chiffres"]:
            if ch.get("auto") == "inflation":
                ch["valeur"] = valeur
                ch["libelle"] = f"Inflation en {mois}"
                if e.get("precedent") is not None:
                    ch["detail"] = f"Sur un an, Insee ; {e['precedent']:.1f} % le mois précédent".replace(".", ",")
                else:
                    ch["detail"] = "Sur un an, Insee"
    return ctx


@app.get("/api/themes", tags=["Contenus"])
def lire_themes():
    return donnees.themes()


@app.get("/api/candidats", tags=["Contenus"])
def lire_candidats():
    return [{k: v for k, v in c.items() if k != "leviers"} for c in donnees.candidats()]


@app.get("/api/candidats/{identifiant}", tags=["Contenus"])
def lire_candidat(identifiant: str):
    c = donnees.candidat(identifiant)
    if c is None:
        raise HTTPException(404, f"Aucun candidat « {identifiant} »")
    return c


@app.get("/api/programmes", tags=["Contenus"])
def lire_programmes():
    return donnees.programmes()


# ------------------------------------------------------------ notation

@app.post("/api/classement", tags=["Notation"])
def calculer_classement(demande: DemandeClassement):
    try:
        return notation.classement(demande.poids, demande.alpha)
    except ValueError as e:
        raise HTTPException(422, str(e)) from e


# ------------------------------------------------------------ profil

@app.get("/api/profil/options", tags=["Profil"])
def options_profil():
    return {"options": OPTIONS, "themes": [{"id": t["id"], "nom": t["nom"]} for t in donnees.themes()],
            "beta_defaut": donnees.parametres()["beta_defaut"]}


@app.get("/api/profils-types", tags=["Profil"])
def lire_profils_types():
    return donnees.profils_types()


@app.post("/api/profil", tags=["Profil"])
def calculer_profil(demande: DemandeProfil):
    try:
        return moteur_profil.recommander(demande.profil.model_dump(), demande.beta)
    except ValueError as e:
        raise HTTPException(422, str(e)) from e


# ------------------------------------------------------------ matières premières

@app.get("/api/matieres", tags=["Matières premières"])
def lire_matieres(periode: str = Query("1a", pattern="^(1m|6m|1a|5a)$")):
    matieres.rafraichir_en_fond()   # ne fait rien si le cache est récent ou si une collecte tourne
    return matieres.lire(periode)


@app.get("/api/conso", tags=["Prix du quotidien"])
def lire_conso():
    matieres.rafraichir_en_fond()
    return conso.lire()


@app.post("/api/panier", tags=["Prix du quotidien"])
def calculer_panier(demande: DemandePanier):
    try:
        return conso.panier([l.model_dump() for l in demande.lignes])
    except ValueError as e:
        raise HTTPException(422, str(e)) from e


@app.get("/api/enseignes", tags=["Prix du quotidien"])
def lire_enseignes():
    """Prix en magasin par enseigne (Open Prices). Relancé une fois par jour, en arrière-plan."""
    enseignes.rafraichir_en_fond()
    return enseignes.lire()


@app.post("/api/matieres/rafraichir", tags=["Matières premières"])
def forcer_rafraichissement():
    enseignes.rafraichir_en_fond(force=True)
    lance = matieres.rafraichir_en_fond(force=True)
    return {"lance": lance, "en_cours": matieres.en_cours()}


# ------------------------------------------------------------ frontend (en dernier)

app.mount("/", StaticFiles(directory=config.FRONTEND, html=True), name="frontend")
