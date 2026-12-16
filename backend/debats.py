"""Débats et rencontres : la partie de l'application écrite par ses visiteurs.

Le format d'un débat, en trois temps :
  1. on se place sur une ligne, de « pas d'accord » (1) à « d'accord » (5),
     sans voir où sont les autres ;
  2. on lit les arguments, ceux du camp d'en face en premier, et on peut en écrire un ;
  3. on se replace. L'application mesure combien de personnes ont bougé.

Les affirmations viennent de data/debats.json. Les positions, les arguments
et les rencontres sont dans la base PostgreSQL (tables positions, arguments,
reactions, rencontres, inscriptions, signalements : voir schema.sql).

Aucun compte : chaque navigateur tire un identifiant au hasard, envoyé dans
l'en-tête X-Participant. Le serveur n'en garde qu'une empreinte. Ni adresse
e-mail, ni nom réel, ni adresse IP ne sont enregistrés.
"""
import hashlib
import re
import secrets
from datetime import datetime, timedelta

from . import base, config, donnees

POSITIONS = {1: "Pas d'accord", 2: "Plutôt pas d'accord", 3: "Partagé", 4: "Plutôt d'accord", 5: "D'accord"}
CAMPS = ("pour", "contre")
MODES = ("en_vrai", "en_ligne")
LIEN = re.compile(r"(https?://|www\.)", re.IGNORECASE)


class Refus(Exception):
    """Demande refusée, avec un message à montrer tel quel au visiteur."""

    def __init__(self, message: str, code: int = 422):
        super().__init__(message)
        self.code = code


# ---------------------------------------------------------------- stockage

def _connexion():
    """Une connexion PostgreSQL dans une transaction (validée en sortie de bloc « with »)."""
    return base.connexion()


def _maintenant() -> datetime:
    return datetime.now().replace(microsecond=0)


def _sel(con) -> str:
    """Valeur secrète propre à cette installation, pour que les empreintes ne soient pas devinables."""
    ligne = con.execute("SELECT valeur FROM reglages WHERE cle = 'sel'").fetchone()
    if ligne:
        return ligne["valeur"]
    # Deux premières visites simultanées : la seconde insertion est ignorée, et on relit la première.
    con.execute("INSERT INTO reglages VALUES ('sel', %s) ON CONFLICT (cle) DO NOTHING", (secrets.token_hex(16),))
    return con.execute("SELECT valeur FROM reglages WHERE cle = 'sel'").fetchone()["valeur"]


def empreinte(con, participant: str | None) -> str | None:
    if not participant or not 16 <= len(participant) <= 100:
        return None
    return hashlib.sha256((_sel(con) + participant).encode()).hexdigest()[:32]


def _exiger(auteur):
    if auteur is None:
        raise Refus("Identifiant de participant manquant. Rechargez la page.", 400)


# ---------------------------------------------------------------- textes

def _propre(texte, mini: int, maxi: int, quoi: str, liens: bool = False) -> str:
    texte = re.sub(r"\s+", " ", str(texte or "")).strip()
    if not mini <= len(texte) <= maxi:
        raise Refus(f"{quoi} : entre {mini} et {maxi} caractères (actuellement {len(texte)}).")
    if not liens and LIEN.search(texte):
        raise Refus(f"{quoi} : les liens ne sont pas acceptés.")
    return texte


def _pseudo(texte) -> str:
    return _propre(texte, 2, 24, "Le pseudo")


def _sujets() -> dict:
    return {s["id"]: s for s in donnees.debats()["sujets"]}


# ---------------------------------------------------------------- débats

def _repartition(lignes, champ: str) -> list[int]:
    compte = [0] * 5
    for l in lignes:
        if l[champ] is not None:
            compte[l[champ] - 1] += 1
    return compte


def _synthese(con, sujet_id: str, auteur) -> dict:
    """Chiffres d'un sujet. La répartition n'est dévoilée qu'à ceux qui se sont placés."""
    lignes = con.execute("SELECT auteur, avant, apres FROM positions WHERE sujet = %s", (sujet_id,)).fetchall()
    moi = next((l for l in lignes if l["auteur"] == auteur), None) if auteur else None
    replaces = [l for l in lignes if l["apres"] is not None]
    resultat = {
        "participants": len(lignes),
        "ma_position": {"avant": moi["avant"], "apres": moi["apres"]} if moi else None,
        "repartition_avant": None, "repartition_apres": None, "replaces": len(replaces), "ont_bouge": None,
    }
    if moi:
        resultat["repartition_avant"] = _repartition(lignes, "avant")
        resultat["repartition_apres"] = _repartition(replaces, "apres")
        resultat["ont_bouge"] = sum(1 for l in replaces if l["apres"] != l["avant"])
    return resultat


def lister(participant: str | None) -> dict:
    conf = donnees.debats()
    with _connexion() as con:
        auteur = empreinte(con, participant)
        nb_arguments = {l["sujet"]: l["n"] for l in con.execute(
            "SELECT sujet, COUNT(*) AS n FROM arguments WHERE NOT masque GROUP BY sujet")}
        sujets = [{**{k: s.get(k) for k in ("id", "theme", "affirmation", "pour", "contre", "candidats")},
                   **_synthese(con, s["id"], auteur), "arguments": nb_arguments.get(s["id"], 0)}
                  for s in conf["sujets"]]
    return {"charte": conf["charte"], "positions": POSITIONS, "sujets": sujets}


def detail(sujet_id: str, participant: str | None) -> dict:
    sujet = _sujets().get(sujet_id)
    if sujet is None:
        raise Refus("Ce débat n'existe pas.", 404)
    with _connexion() as con:
        auteur = empreinte(con, participant)
        synthese = _synthese(con, sujet_id, auteur)
        arguments = []
        if synthese["ma_position"]:   # on se place avant de lire les autres
            lignes = con.execute("""
                SELECT a.id, a.pseudo, a.camp, a.texte, a.cree, a.auteur,
                       (SELECT COUNT(*) FROM reactions r WHERE r.argument = a.id) AS reflechir,
                       EXISTS(SELECT 1 FROM reactions r WHERE r.argument = a.id AND r.auteur = %s) AS moi
                FROM arguments a WHERE a.sujet = %s AND NOT a.masque
                ORDER BY reflechir DESC, a.id DESC LIMIT 200""", (auteur, sujet_id)).fetchall()
            arguments = [{"id": l["id"], "pseudo": l["pseudo"], "camp": l["camp"], "texte": l["texte"],
                          "cree": l["cree"].isoformat(timespec="seconds"), "reflechir": l["reflechir"],
                          "j_ai_reagi": l["moi"], "de_moi": l["auteur"] == auteur} for l in lignes]
    return {**{k: sujet.get(k) for k in ("id", "theme", "affirmation", "pour", "contre", "candidats")},
            **synthese, "liste_arguments": arguments}


def se_placer(sujet_id: str, participant: str | None, position: int, etape: str) -> dict:
    if sujet_id not in _sujets():
        raise Refus("Ce débat n'existe pas.", 404)
    if position not in POSITIONS:
        raise Refus("La position va de 1 (pas d'accord) à 5 (d'accord).")
    if etape not in ("avant", "apres"):
        raise Refus("Étape inconnue.")
    with _connexion() as con:
        auteur = empreinte(con, participant)
        _exiger(auteur)
        maintenant = _maintenant()
        if etape == "avant":
            # La première position ne se réécrit pas : c'est elle qui mesure le déplacement.
            # ON CONFLICT DO NOTHING + RETURNING : deux clics simultanés ne créent pas deux lignes.
            cree = con.execute("""INSERT INTO positions (sujet, auteur, avant, apres, maj) VALUES (%s, %s, %s, NULL, %s)
                                  ON CONFLICT (sujet, auteur) DO NOTHING RETURNING sujet""",
                               (sujet_id, auteur, position, maintenant)).fetchone()
            if cree is None:
                raise Refus("Vous vous êtes déjà placé sur ce débat. Vous pouvez vous replacer après avoir lu les arguments.", 409)
        else:
            modifiee = con.execute("UPDATE positions SET apres = %s, maj = %s WHERE sujet = %s AND auteur = %s",
                                   (position, maintenant, sujet_id, auteur)).rowcount
            if not modifiee:
                raise Refus("Placez-vous une première fois avant de vous replacer.", 409)
    return detail(sujet_id, participant)


def argumenter(sujet_id: str, participant: str | None, camp: str, texte: str, pseudo: str) -> dict:
    if sujet_id not in _sujets():
        raise Refus("Ce débat n'existe pas.", 404)
    if camp not in CAMPS:
        raise Refus("Un argument est « pour » ou « contre ».")
    texte = _propre(texte, 20, 400, "L'argument")
    pseudo = _pseudo(pseudo)
    with _connexion() as con:
        auteur = empreinte(con, participant)
        _exiger(auteur)
        if not con.execute("SELECT 1 FROM positions WHERE sujet = %s AND auteur = %s", (sujet_id, auteur)).fetchone():
            raise Refus("Placez-vous d'abord sur la ligne.", 409)
        limite = _maintenant() - timedelta(hours=1)
        recents = con.execute("SELECT COUNT(*) AS n FROM arguments WHERE auteur = %s AND cree > %s",
                              (auteur, limite)).fetchone()["n"]
        if recents >= config.ARGUMENTS_MAX_PAR_HEURE:
            raise Refus(f"Pas plus de {config.ARGUMENTS_MAX_PAR_HEURE} arguments par heure. Revenez un peu plus tard.", 429)
        con.execute("INSERT INTO arguments (sujet, auteur, pseudo, camp, texte, cree) VALUES (%s, %s, %s, %s, %s, %s)",
                    (sujet_id, auteur, pseudo, camp, texte, _maintenant()))
    return detail(sujet_id, participant)


def reagir(argument_id: int, participant: str | None) -> dict:
    """Bascule « m'a fait réfléchir ». On ne peut pas réagir à son propre argument."""
    with _connexion() as con:
        auteur = empreinte(con, participant)
        _exiger(auteur)
        arg = con.execute("SELECT auteur FROM arguments WHERE id = %s AND NOT masque", (argument_id,)).fetchone()
        if arg is None:
            raise Refus("Cet argument n'existe plus.", 404)
        if arg["auteur"] == auteur:
            raise Refus("C'est votre argument.", 409)
        deja = con.execute("DELETE FROM reactions WHERE argument = %s AND auteur = %s",
                           (argument_id, auteur)).rowcount > 0
        if not deja:
            con.execute("INSERT INTO reactions VALUES (%s, %s) ON CONFLICT DO NOTHING", (argument_id, auteur))
        total = con.execute("SELECT COUNT(*) AS n FROM reactions WHERE argument = %s", (argument_id,)).fetchone()["n"]
    return {"reflechir": total, "j_ai_reagi": not deja}


def signaler(cible: str, cible_id: int, participant: str | None) -> dict:
    """Trois signalements de personnes différentes masquent un contenu."""
    table = {"argument": "arguments", "rencontre": "rencontres"}.get(cible)
    if table is None:
        raise Refus("Cible inconnue.")
    with _connexion() as con:
        auteur = empreinte(con, participant)
        _exiger(auteur)
        if not con.execute(f"SELECT 1 FROM {table} WHERE id = %s", (cible_id,)).fetchone():
            raise Refus("Ce contenu n'existe plus.", 404)
        con.execute("INSERT INTO signalements VALUES (%s, %s, %s) ON CONFLICT DO NOTHING", (cible, cible_id, auteur))
        total = con.execute("SELECT COUNT(*) AS n FROM signalements WHERE cible = %s AND cible_id = %s",
                            (cible, cible_id)).fetchone()["n"]
        if total >= config.SIGNALEMENTS_AVANT_MASQUAGE:
            con.execute(f"UPDATE {table} SET masque = TRUE WHERE id = %s", (cible_id,))
    return {"signale": True}


def supprimer(cible: str, cible_id: int, participant: str | None, jeton_admin: str | None = None) -> dict:
    """Suppression par l'auteur, ou par l'administrateur s'il a défini P2027_JETON_ADMIN."""
    table = {"argument": "arguments", "rencontre": "rencontres"}.get(cible)
    if table is None:
        raise Refus("Cible inconnue.")
    with _connexion() as con:
        auteur = empreinte(con, participant)
        ligne = con.execute(f"SELECT auteur FROM {table} WHERE id = %s", (cible_id,)).fetchone()
        if ligne is None:
            raise Refus("Ce contenu n'existe plus.", 404)
        admin = bool(config.JETON_ADMIN) and secrets.compare_digest(jeton_admin or "", config.JETON_ADMIN)
        if not admin and ligne["auteur"] != auteur:
            raise Refus("Seul son auteur peut supprimer ce contenu.", 403)
        # Les réactions et les inscriptions partent avec lui (clé étrangère ON DELETE CASCADE).
        con.execute(f"DELETE FROM {table} WHERE id = %s", (cible_id,))
        con.execute("DELETE FROM signalements WHERE cible = %s AND cible_id = %s", (cible, cible_id))
    return {"supprime": True}


# ---------------------------------------------------------------- rencontres

def _rencontre(con, ligne, auteur) -> dict:
    inscrits = con.execute("SELECT auteur, pseudo FROM inscriptions WHERE rencontre = %s ORDER BY inscrit",
                           (ligne["id"],)).fetchall()
    organisateur = ligne["auteur"] == auteur
    inscrit = any(i["auteur"] == auteur for i in inscrits) if auteur else False
    sujet = _sujets().get(ligne["sujet"]) if ligne["sujet"] else None
    r = {
        "id": ligne["id"], "titre": ligne["titre"], "mode": ligne["mode"], "ville": ligne["ville"],
        "debut": ligne["debut"].isoformat(timespec="minutes"), "duree_min": ligne["duree_min"], "places": ligne["places"],
        "description": ligne["description"], "organisateur": ligne["pseudo"],
        "sujet": {"id": sujet["id"], "affirmation": sujet["affirmation"]} if sujet else None,
        "inscrits": len(inscrits) + 1,   # l'organisateur compte
        "participants": [ligne["pseudo"]] + [i["pseudo"] for i in inscrits],
        "je_participe": inscrit, "j_organise": organisateur,
        "complet": len(inscrits) + 1 >= ligne["places"],
        # Le lieu précis et le lien ne sont montrés qu'aux inscrits.
        "lieu": ligne["lieu"] if (inscrit or organisateur) else None,
        "lien": ligne["lien"] if (inscrit or organisateur) else None,
    }
    return r


def rencontres(participant: str | None, mode: str | None = None) -> list[dict]:
    """Rencontres à venir (et celles commencées depuis moins de trois heures)."""
    with _connexion() as con:
        auteur = empreinte(con, participant)
        depuis = _maintenant() - timedelta(hours=3)
        requete = "SELECT * FROM rencontres WHERE NOT masque AND debut >= %s"
        params: list = [depuis]
        if mode in MODES:
            requete += " AND mode = %s"
            params.append(mode)
        lignes = con.execute(requete + " ORDER BY debut LIMIT 100", params).fetchall()
        return [_rencontre(con, l, auteur) for l in lignes]


def creer_rencontre(participant: str | None, d: dict) -> dict:
    titre = _propre(d.get("titre"), 5, 80, "Le titre")
    pseudo = _pseudo(d.get("pseudo"))
    mode = d.get("mode")
    if mode not in MODES:
        raise Refus("Une rencontre a lieu « en vrai » ou « en ligne ».")
    sujet = d.get("sujet") or None
    if sujet and sujet not in _sujets():
        raise Refus("Ce débat n'existe pas.")
    description = _propre(d.get("description"), 0, 400, "La description") or None
    try:
        debut = datetime.fromisoformat(str(d.get("debut")))
    except ValueError as e:
        raise Refus("La date n'est pas lisible.") from e
    debut = debut.replace(tzinfo=None, second=0, microsecond=0)
    if not datetime.now() < debut < datetime.now() + timedelta(days=365):
        raise Refus("La date doit être dans le futur, à moins d'un an.")
    duree = int(d.get("duree_min") or 90)
    places = int(d.get("places") or 8)
    if not 30 <= duree <= 240:
        raise Refus("La durée va de 30 minutes à 4 heures.")
    if not 2 <= places <= 50:
        raise Refus("De 2 à 50 participants.")
    ville = lieu = lien = None
    if mode == "en_vrai":
        ville = _propre(d.get("ville"), 2, 60, "La ville")
        lieu = _propre(d.get("lieu"), 5, 120, "Le lieu")
    else:
        lien = _propre(d.get("lien"), 12, 300, "Le lien de visio", liens=True)
        if not lien.startswith("https://") or " " in lien:
            raise Refus("Le lien de visio doit commencer par https://")

    with _connexion() as con:
        auteur = empreinte(con, participant)
        _exiger(auteur)
        limite = _maintenant() - timedelta(days=1)
        recentes = con.execute("SELECT COUNT(*) AS n FROM rencontres WHERE auteur = %s AND cree > %s",
                               (auteur, limite)).fetchone()["n"]
        if recentes >= config.RENCONTRES_MAX_PAR_JOUR:
            raise Refus(f"Pas plus de {config.RENCONTRES_MAX_PAR_JOUR} rencontres créées par jour.", 429)
        ligne = con.execute(
            """INSERT INTO rencontres (auteur, pseudo, titre, sujet, mode, ville, lieu, lien, debut, duree_min, places, description, cree)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING *""",
            (auteur, pseudo, titre, sujet, mode, ville, lieu, lien, debut,
             duree, places, description, _maintenant())).fetchone()
        return _rencontre(con, ligne, auteur)


def inscrire(rencontre_id: int, participant: str | None, pseudo: str | None, quitter: bool = False) -> dict:
    with _connexion() as con:
        auteur = empreinte(con, participant)
        _exiger(auteur)
        # FOR UPDATE verrouille la rencontre jusqu'à la fin de la transaction : deux personnes
        # qui prennent la dernière place au même instant passent l'une après l'autre.
        ligne = con.execute("SELECT * FROM rencontres WHERE id = %s AND NOT masque FOR UPDATE",
                            (rencontre_id,)).fetchone()
        if ligne is None:
            raise Refus("Cette rencontre n'existe plus.", 404)
        if quitter:
            con.execute("DELETE FROM inscriptions WHERE rencontre = %s AND auteur = %s", (rencontre_id, auteur))
        else:
            if ligne["auteur"] == auteur:
                raise Refus("Vous organisez cette rencontre : vous y êtes déjà.", 409)
            nb = con.execute("SELECT COUNT(*) AS n FROM inscriptions WHERE rencontre = %s", (rencontre_id,)).fetchone()["n"]
            deja = con.execute("SELECT 1 FROM inscriptions WHERE rencontre = %s AND auteur = %s",
                               (rencontre_id, auteur)).fetchone()
            if not deja and nb + 1 >= ligne["places"]:
                raise Refus("Cette rencontre est complète.", 409)
            con.execute("""INSERT INTO inscriptions (rencontre, auteur, pseudo) VALUES (%s, %s, %s)
                           ON CONFLICT (rencontre, auteur) DO UPDATE SET pseudo = EXCLUDED.pseudo""",
                        (rencontre_id, auteur, _pseudo(pseudo)))
        return _rencontre(con, ligne, auteur)
