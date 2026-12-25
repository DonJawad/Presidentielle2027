"""Serveur de l'application.

Lancement :  uvicorn backend.main:app --reload --reload-include '*.json'
Puis ouvrir http://127.0.0.1:8000 (documentation de l'API : /docs).
"""
import logging
from contextlib import asynccontextmanager

import psycopg

from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from . import (base, chiffrage, config, conso, debats, donnees, editorial, enseignes, indicateurs, matchs, matieres,
               notation, planification, sondages, synchro)
from . import profil as moteur_profil
from .modeles import (OPTIONS, DemandeArgument, DemandeClassement, DemandeInscription, DemandeMatch, DemandePanier,
                      DemandePosition, DemandeIdees, DemandeProfil, DemandeRencontre)

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s : %(message)s")
log = logging.getLogger("app")


@asynccontextmanager
async def cycle_de_vie(app: FastAPI):
    # Contrôle puis import des fichiers JSON dans PostgreSQL, seulement s'ils ont changé.
    try:
        editorial.preparer()
    except editorial.DonneesRefusees as e:
        for p in e.problemes:
            log.error(p)
        raise RuntimeError(f"{e}, voir ci-dessus.") from None
    log.info("Données prêtes : %d candidats.", len(donnees.candidats()))
    planification.demarrer()   # deux mises à jour par jour, et rattrapage immédiat si l'une a été manquée
    yield
    base.fermer()


app = FastAPI(
    title="Présidentielle 2027 : comparateur économique",
    version="3.0",
    lifespan=cycle_de_vie,
)


@app.exception_handler(donnees.ErreurDonnees)
async def _erreur_donnees(request: Request, exc: donnees.ErreurDonnees):
    return JSONResponse(status_code=500, content={"detail": str(exc)})


@app.exception_handler(base.BaseIndisponible)
@app.exception_handler(psycopg.OperationalError)
async def _base_injoignable(request: Request, exc: Exception):
    log.error("Base de données : %s", exc)
    return JSONResponse(status_code=503, content={"detail": "Base de données momentanément injoignable. Réessayez dans un instant."})


@app.exception_handler(debats.Refus)
async def _refus(request: Request, exc: debats.Refus):
    return JSONResponse(status_code=exc.code, content={"detail": str(exc)})


# ------------------------------------------------------------ mises à jour

@app.get("/api/etat", tags=["Mises à jour"])
def lire_etat():
    """Appelée à chaque ouverture de la page : lance les mises à jour dues et dit où l'on en est."""
    lance = planification.tout_rafraichir()
    return {
        "lance": lance,
        "en_cours": indicateurs.en_cours() or matieres.en_cours() or synchro.en_cours(),
        "heures_maj": sorted(config.HEURES_MAJ),
        "indicateurs": {"derniere_maj": indicateurs.derniere_maj(), "en_cours": indicateurs.en_cours()},
        "prix": {"derniere_maj": matieres.derniere_maj(), "en_cours": matieres.en_cours()},
        "donnees": synchro.resume(),
    }


@app.post("/api/etat/rafraichir", tags=["Mises à jour"])
def tout_mettre_a_jour():
    """Bouton « Mettre à jour maintenant » : force les trois collectes."""
    if not config.COLLECTE_AU_DEMARRAGE:
        return {"lance": False}
    return {"lance": any([indicateurs.rafraichir_en_fond(force=True), matieres.rafraichir_en_fond(force=True),
                          synchro.synchroniser_en_fond(force=True)])}


@app.get("/api/indicateurs", tags=["Mises à jour"])
def lire_indicateurs():
    return indicateurs.lire()


@app.get("/api/journal", tags=["Mises à jour"])
def lire_journal(limite: int = Query(8, ge=1, le=50)):
    entrees = sorted(donnees.journal(), key=lambda e: e["date"], reverse=True)
    return {"version": synchro.version_active(), "entrees": entrees[:limite]}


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


@app.get("/api/propositions", tags=["Contenus"])
def chercher_propositions(theme: str | None = Query(None, max_length=60),
                          candidat: str | None = Query(None, max_length=60)):
    """Les propositions d'un thème (tous candidats confondus) et/ou d'un candidat.

    Exemple : /api/propositions?theme=retraites. Une requête SQL indexée : seules
    les lignes utiles sont lues, au lieu de tout le programme."""
    return editorial.propositions(theme, candidat)


# ------------------------------------------------------------ notation

@app.get("/api/chiffrage", tags=["Contenus"])
def lire_chiffrage():
    """Recettes et dépenses approximatives de chaque programme, et projection du déficit et de la dette."""
    return chiffrage.calculer()


@app.get("/api/sondages", tags=["Sondages"])
def lire_sondages():
    """Les trois instituts suivis. Relit la page des sondages une fois par jour, en arrière-plan."""
    sondages.rafraichir_en_fond()
    return {"instituts": sondages.resume(), "releve": sondages.releve().get("releve")}


@app.get("/api/sondages/{institut}", tags=["Sondages"])
def lire_sondages_institut(institut: str, periode: str = Query("6m", pattern="^(1m|6m|12m)$")):
    """Classement, évolutions, courbes et projection pour un institut et une période."""
    try:
        return sondages.calculer(institut, periode)
    except ValueError as e:
        raise HTTPException(404, str(e)) from e


@app.get("/api/parcours", tags=["Contenus"])
def lire_parcours():
    return donnees.parcours()


@app.post("/api/classement", tags=["Notation"])
def calculer_classement(demande: DemandeClassement):
    try:
        return notation.classement(demande.poids, demande.alpha)
    except ValueError as e:
        raise HTTPException(422, str(e)) from e


# ------------------------------------------------------------ profil

@app.get("/api/profil/options", tags=["Profil"])
def options_profil():
    s = donnees.sujets()
    return {"options": OPTIONS, "themes": [{"id": t["id"], "nom": t["nom"]} for t in donnees.themes()],
            "sujets": [{k: v for k, v in x.items() if k != "positions"} for x in s["sujets"]],
            "importances": s["importances"], "sources_sujets": s["sources"],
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


@app.post("/api/profil/idees", tags=["Profil"])
def calculer_idees(demande: DemandeIdees):
    """Compatibilité à partir des seules idées swipées, sans situation personnelle."""
    try:
        return moteur_profil.par_idees({k: a.model_dump() for k, a in demande.avis.items()})
    except ValueError as e:
        raise HTTPException(422, str(e)) from e


@app.get("/api/profil/precision", tags=["Profil"])
def lire_precision():
    """Part des visiteurs qui likent le candidat que le calcul leur a présenté en premier."""
    return matchs.precision()


@app.post("/api/profil/match", tags=["Profil"])
def enregistrer_match(demande: DemandeMatch, participant: str | None = Header(None, alias="X-Participant", max_length=100)):
    return matchs.enregistrer(participant, demande.session, demande.ordre, demande.aime)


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


# ------------------------------------------------------------ débats et rencontres

Participant = Header(None, alias="X-Participant", max_length=100)


@app.get("/api/debats", tags=["Débats"])
def lister_debats(participant: str | None = Participant):
    return debats.lister(participant)


@app.get("/api/debats/{sujet}", tags=["Débats"])
def lire_debat(sujet: str, participant: str | None = Participant):
    return debats.detail(sujet, participant)


@app.post("/api/debats/{sujet}/position", tags=["Débats"])
def se_placer(sujet: str, demande: DemandePosition, participant: str | None = Participant):
    return debats.se_placer(sujet, participant, demande.position, demande.etape)


@app.post("/api/debats/{sujet}/arguments", tags=["Débats"])
def argumenter(sujet: str, demande: DemandeArgument, participant: str | None = Participant):
    return debats.argumenter(sujet, participant, demande.camp, demande.texte, demande.pseudo)


@app.post("/api/arguments/{identifiant}/reflechir", tags=["Débats"])
def reagir(identifiant: int, participant: str | None = Participant):
    return debats.reagir(identifiant, participant)


@app.post("/api/{cible}s/{identifiant}/signaler", tags=["Débats"])
def signaler(cible: str, identifiant: int, participant: str | None = Participant):
    return debats.signaler(cible, identifiant, participant)


@app.delete("/api/{cible}s/{identifiant}", tags=["Débats"])
def supprimer(cible: str, identifiant: int, participant: str | None = Participant,
              jeton: str | None = Header(None, alias="X-Admin")):
    return debats.supprimer(cible, identifiant, participant, jeton)


@app.get("/api/rencontres", tags=["Rencontres"])
def lister_rencontres(mode: str | None = Query(None, pattern="^(en_vrai|en_ligne)$"),
                      participant: str | None = Participant):
    return debats.rencontres(participant, mode)


@app.post("/api/rencontres", tags=["Rencontres"])
def creer_rencontre(demande: DemandeRencontre, participant: str | None = Participant):
    return debats.creer_rencontre(participant, demande.model_dump())


@app.post("/api/rencontres/{identifiant}/inscription", tags=["Rencontres"])
def rejoindre(identifiant: int, demande: DemandeInscription, participant: str | None = Participant):
    return debats.inscrire(identifiant, participant, demande.pseudo)


@app.delete("/api/rencontres/{identifiant}/inscription", tags=["Rencontres"])
def quitter(identifiant: int, participant: str | None = Participant):
    return debats.inscrire(identifiant, participant, None, quitter=True)


# ------------------------------------------------------------ frontend (en dernier)

@app.middleware("http")
async def toujours_la_derniere_version(request: Request, appel_suivant):
    """Le navigateur doit redemander les fichiers de l'interface à chaque visite.

    Sans cela, Safari garde parfois l'ancien JavaScript après un « git pull » et la page
    mélange deux versions. Le fichier n'est renvoyé en entier que s'il a changé (ETag).
    """
    reponse = await appel_suivant(request)
    if not request.url.path.startswith("/api/"):
        reponse.headers["Cache-Control"] = "no-cache"
    return reponse


app.mount("/", StaticFiles(directory=config.FRONTEND, html=True), name="frontend")
