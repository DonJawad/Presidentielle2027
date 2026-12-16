"""Les « matchs » du profil : mesurer si la prédiction plaît vraiment.

Après le calcul du profil, le visiteur fait défiler les candidats façon appli
de rencontre, du plus compatible au moins compatible, et « like » celui qui lui
plaît. S'il like le premier proposé, la prédiction était bonne ; s'il like le
troisième, elle s'est trompée de deux rangs ; s'il n'en like aucun, elle a
raté.

On ne garde que l'ordre proposé et le candidat liké : ni les réponses au
profil, ni le revenu, ni rien qui identifie la personne. Les données sont dans
la table matchs de la base, avec la même empreinte anonyme du navigateur que
les débats.
"""
import re
from datetime import datetime

from psycopg.types.json import Jsonb

from . import base, debats, donnees
from .debats import Refus

SESSION = re.compile(r"^[A-Za-z0-9-]{8,64}$")


def enregistrer(participant: str | None, session: str, ordre: list[str], aime: str | None) -> dict:
    """Garde le verdict d'une série de swipes. Une même série peut être réécrite
    (le visiteur revient en arrière et like quelqu'un d'autre) : seul le dernier
    verdict compte."""
    if not SESSION.match(session or ""):
        raise Refus("Identifiant de série invalide.", 400)
    connus = {c["id"] for c in donnees.candidats()}
    if not ordre or len(ordre) != len(set(ordre)) or any(x not in connus for x in ordre):
        raise Refus("Ordre des candidats invalide.")
    if aime is not None and aime not in ordre:
        raise Refus("Ce candidat ne faisait pas partie de la série.")
    rang = ordre.index(aime) + 1 if aime else None
    with base.connexion() as con:
        auteur = debats.empreinte(con, participant)
        debats._exiger(auteur)
        con.execute("""INSERT INTO matchs (auteur, session, ordre, predit, aime, rang, cree)
                       VALUES (%s, %s, %s, %s, %s, %s, %s)
                       ON CONFLICT (auteur, session) DO UPDATE SET aime = EXCLUDED.aime, rang = EXCLUDED.rang""",
                    (auteur, session, Jsonb(ordre), ordre[0], aime, rang, datetime.now().replace(microsecond=0)))
    return precision()


def precision() -> dict:
    """La justesse des prédictions, sur toutes les séries terminées."""
    with base.connexion() as con:
        lignes = con.execute("SELECT rang FROM matchs").fetchall()
    total = len(lignes)
    rangs = [r["rang"] for r in lignes if r["rang"]]
    repartition: dict[str, int] = {}
    for r in rangs:
        repartition[str(r)] = repartition.get(str(r), 0) + 1
    pct = lambda n: round(100 * n / total) if total else None
    return {
        "series": total,
        "premier_choix_pct": pct(repartition.get("1", 0)),
        "aucun_pct": pct(total - len(rangs)),
        # Écart moyen entre le rang prédit (1) et le rang liké, parmi ceux qui ont liké.
        "ecart_moyen": round(sum(r - 1 for r in rangs) / len(rangs), 2) if rangs else None,
        "repartition": repartition,
    }
