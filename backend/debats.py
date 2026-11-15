"""Débats et rencontres : la partie de l'application écrite par ses visiteurs.

Le format d'un débat, en trois temps :
  1. on se place sur une ligne, de « pas d'accord » (1) à « d'accord » (5),
     sans voir où sont les autres ;
  2. on lit les arguments, ceux du camp d'en face en premier, et on peut en écrire un ;
  3. on se replace. L'application mesure combien de personnes ont bougé.

Les affirmations viennent de data/debats.json (elles sont relues comme les
programmes). Les positions, les arguments et les rencontres sont dans
communaute/debats.sqlite.

Aucun compte : chaque navigateur tire un identifiant au hasard, envoyé dans
l'en-tête X-Participant. Le serveur n'en garde qu'une empreinte. Ni adresse
e-mail, ni nom réel, ni adresse IP ne sont enregistrés.
"""
import hashlib
import re
import secrets
import sqlite3
from datetime import datetime, timedelta

from . import config, donnees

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

def _connexion() -> sqlite3.Connection:
    config.COMMUNAUTE.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(config.BASE_DEBATS, timeout=30)
    con.row_factory = sqlite3.Row
    con.executescript("""
        CREATE TABLE IF NOT EXISTS positions (
            sujet TEXT NOT NULL, auteur TEXT NOT NULL, avant INTEGER NOT NULL, apres INTEGER,
            maj TEXT NOT NULL, PRIMARY KEY (sujet, auteur));
        CREATE TABLE IF NOT EXISTS arguments (
            id INTEGER PRIMARY KEY AUTOINCREMENT, sujet TEXT NOT NULL, auteur TEXT NOT NULL,
            pseudo TEXT NOT NULL, camp TEXT NOT NULL, texte TEXT NOT NULL, cree TEXT NOT NULL,
            masque INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS reactions (
            argument INTEGER NOT NULL, auteur TEXT NOT NULL, PRIMARY KEY (argument, auteur));
        CREATE TABLE IF NOT EXISTS signalements (
            cible TEXT NOT NULL, cible_id INTEGER NOT NULL, auteur TEXT NOT NULL,
            PRIMARY KEY (cible, cible_id, auteur));
        CREATE TABLE IF NOT EXISTS rencontres (
            id INTEGER PRIMARY KEY AUTOINCREMENT, auteur TEXT NOT NULL, pseudo TEXT NOT NULL,
            titre TEXT NOT NULL, sujet TEXT, mode TEXT NOT NULL, ville TEXT, lieu TEXT, lien TEXT,
            debut TEXT NOT NULL, duree_min INTEGER NOT NULL, places INTEGER NOT NULL,
            description TEXT, cree TEXT NOT NULL, masque INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS inscriptions (
            rencontre INTEGER NOT NULL, auteur TEXT NOT NULL, pseudo TEXT NOT NULL,
            PRIMARY KEY (rencontre, auteur));
        CREATE TABLE IF NOT EXISTS reglages (cle TEXT PRIMARY KEY, valeur TEXT);
    """)
    return con


def _sel(con) -> str:
    """Valeur secrète propre à cette installation, pour que les empreintes ne soient pas devinables."""
    ligne = con.execute("SELECT valeur FROM reglages WHERE cle = 'sel'").fetchone()
    if ligne:
        return ligne[0]
    sel = secrets.token_hex(16)
    con.execute("INSERT OR IGNORE INTO reglages VALUES ('sel', ?)", (sel,))
    con.commit()
    return con.execute("SELECT valeur FROM reglages WHERE cle = 'sel'").fetchone()[0]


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
    lignes = con.execute("SELECT auteur, avant, apres FROM positions WHERE sujet = ?", (sujet_id,)).fetchall()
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
    con = _connexion()
    try:
        auteur = empreinte(con, participant)
        nb_arguments = dict(con.execute(
            "SELECT sujet, COUNT(*) FROM arguments WHERE masque = 0 GROUP BY sujet").fetchall())
        sujets = [{**{k: s.get(k) for k in ("id", "theme", "affirmation", "pour", "contre", "candidats")},
                   **_synthese(con, s["id"], auteur), "arguments": nb_arguments.get(s["id"], 0)}
                  for s in conf["sujets"]]
    finally:
        con.close()
    return {"charte": conf["charte"], "positions": POSITIONS, "sujets": sujets}


def detail(sujet_id: str, participant: str | None) -> dict:
    sujet = _sujets().get(sujet_id)
    if sujet is None:
        raise Refus("Ce débat n'existe pas.", 404)
    con = _connexion()
    try:
        auteur = empreinte(con, participant)
        synthese = _synthese(con, sujet_id, auteur)
        arguments = []
        if synthese["ma_position"]:   # on se place avant de lire les autres
            lignes = con.execute("""
                SELECT a.id, a.pseudo, a.camp, a.texte, a.cree, a.auteur,
                       (SELECT COUNT(*) FROM reactions r WHERE r.argument = a.id) AS reflechir,
                       EXISTS(SELECT 1 FROM reactions r WHERE r.argument = a.id AND r.auteur = ?) AS moi
                FROM arguments a WHERE a.sujet = ? AND a.masque = 0
                ORDER BY reflechir DESC, a.id DESC LIMIT 200""", (auteur, sujet_id)).fetchall()
            arguments = [{"id": l["id"], "pseudo": l["pseudo"], "camp": l["camp"], "texte": l["texte"],
                          "cree": l["cree"], "reflechir": l["reflechir"], "j_ai_reagi": bool(l["moi"]),
                          "de_moi": l["auteur"] == auteur} for l in lignes]
    finally:
        con.close()
    return {**{k: sujet.get(k) for k in ("id", "theme", "affirmation", "pour", "contre", "candidats")},
            **synthese, "liste_arguments": arguments}


def se_placer(sujet_id: str, participant: str | None, position: int, etape: str) -> dict:
    if sujet_id not in _sujets():
        raise Refus("Ce débat n'existe pas.", 404)
    if position not in POSITIONS:
        raise Refus("La position va de 1 (pas d'accord) à 5 (d'accord).")
    if etape not in ("avant", "apres"):
        raise Refus("Étape inconnue.")
    con = _connexion()
    try:
        auteur = empreinte(con, participant)
        _exiger(auteur)
        maintenant = datetime.now().isoformat(timespec="seconds")
        existe = con.execute("SELECT 1 FROM positions WHERE sujet = ? AND auteur = ?", (sujet_id, auteur)).fetchone()
        if etape == "avant":
            if existe:   # la première position ne se réécrit pas : c'est elle qui mesure le déplacement
                raise Refus("Vous vous êtes déjà placé sur ce débat. Vous pouvez vous replacer après avoir lu les arguments.", 409)
            con.execute("INSERT INTO positions VALUES (?, ?, ?, NULL, ?)", (sujet_id, auteur, position, maintenant))
        else:
            if not existe:
                raise Refus("Placez-vous une première fois avant de vous replacer.", 409)
            con.execute("UPDATE positions SET apres = ?, maj = ? WHERE sujet = ? AND auteur = ?",
                        (position, maintenant, sujet_id, auteur))
        con.commit()
    finally:
        con.close()
    return detail(sujet_id, participant)


def argumenter(sujet_id: str, participant: str | None, camp: str, texte: str, pseudo: str) -> dict:
    if sujet_id not in _sujets():
        raise Refus("Ce débat n'existe pas.", 404)
    if camp not in CAMPS:
        raise Refus("Un argument est « pour » ou « contre ».")
    texte = _propre(texte, 20, 400, "L'argument")
    pseudo = _pseudo(pseudo)
    con = _connexion()
    try:
        auteur = empreinte(con, participant)
        _exiger(auteur)
        if not con.execute("SELECT 1 FROM positions WHERE sujet = ? AND auteur = ?", (sujet_id, auteur)).fetchone():
            raise Refus("Placez-vous d'abord sur la ligne.", 409)
        limite = (datetime.now() - timedelta(hours=1)).isoformat(timespec="seconds")
        recents = con.execute("SELECT COUNT(*) FROM arguments WHERE auteur = ? AND cree > ?", (auteur, limite)).fetchone()[0]
        if recents >= config.ARGUMENTS_MAX_PAR_HEURE:
            raise Refus(f"Pas plus de {config.ARGUMENTS_MAX_PAR_HEURE} arguments par heure. Revenez un peu plus tard.", 429)
        con.execute("INSERT INTO arguments (sujet, auteur, pseudo, camp, texte, cree) VALUES (?, ?, ?, ?, ?, ?)",
                    (sujet_id, auteur, pseudo, camp, texte, datetime.now().isoformat(timespec="seconds")))
        con.commit()
    finally:
        con.close()
    return detail(sujet_id, participant)


def reagir(argument_id: int, participant: str | None) -> dict:
    """Bascule « m'a fait réfléchir ». On ne peut pas réagir à son propre argument."""
    con = _connexion()
    try:
        auteur = empreinte(con, participant)
        _exiger(auteur)
        arg = con.execute("SELECT auteur FROM arguments WHERE id = ? AND masque = 0", (argument_id,)).fetchone()
        if arg is None:
            raise Refus("Cet argument n'existe plus.", 404)
        if arg["auteur"] == auteur:
            raise Refus("C'est votre argument.", 409)
        deja = con.execute("SELECT 1 FROM reactions WHERE argument = ? AND auteur = ?", (argument_id, auteur)).fetchone()
        if deja:
            con.execute("DELETE FROM reactions WHERE argument = ? AND auteur = ?", (argument_id, auteur))
        else:
            con.execute("INSERT INTO reactions VALUES (?, ?)", (argument_id, auteur))
        con.commit()
        total = con.execute("SELECT COUNT(*) FROM reactions WHERE argument = ?", (argument_id,)).fetchone()[0]
    finally:
        con.close()
    return {"reflechir": total, "j_ai_reagi": not deja}


def signaler(cible: str, cible_id: int, participant: str | None) -> dict:
    """Trois signalements de personnes différentes masquent un contenu."""
    table = {"argument": "arguments", "rencontre": "rencontres"}.get(cible)
    if table is None:
        raise Refus("Cible inconnue.")
    con = _connexion()
    try:
        auteur = empreinte(con, participant)
        _exiger(auteur)
        if not con.execute(f"SELECT 1 FROM {table} WHERE id = ?", (cible_id,)).fetchone():
            raise Refus("Ce contenu n'existe plus.", 404)
        con.execute("INSERT OR IGNORE INTO signalements VALUES (?, ?, ?)", (cible, cible_id, auteur))
        total = con.execute("SELECT COUNT(*) FROM signalements WHERE cible = ? AND cible_id = ?",
                            (cible, cible_id)).fetchone()[0]
        if total >= config.SIGNALEMENTS_AVANT_MASQUAGE:
            con.execute(f"UPDATE {table} SET masque = 1 WHERE id = ?", (cible_id,))
        con.commit()
    finally:
        con.close()
    return {"signale": True}


def supprimer(cible: str, cible_id: int, participant: str | None, jeton_admin: str | None = None) -> dict:
    """Suppression par l'auteur, ou par l'administrateur s'il a défini P2027_JETON_ADMIN."""
    table = {"argument": "arguments", "rencontre": "rencontres"}.get(cible)
    if table is None:
        raise Refus("Cible inconnue.")
    con = _connexion()
    try:
        auteur = empreinte(con, participant)
        ligne = con.execute(f"SELECT auteur FROM {table} WHERE id = ?", (cible_id,)).fetchone()
        if ligne is None:
            raise Refus("Ce contenu n'existe plus.", 404)
        admin = bool(config.JETON_ADMIN) and secrets.compare_digest(jeton_admin or "", config.JETON_ADMIN)
        if not admin and ligne["auteur"] != auteur:
            raise Refus("Seul son auteur peut supprimer ce contenu.", 403)
        con.execute(f"DELETE FROM {table} WHERE id = ?", (cible_id,))
        if cible == "argument":
            con.execute("DELETE FROM reactions WHERE argument = ?", (cible_id,))
        else:
            con.execute("DELETE FROM inscriptions WHERE rencontre = ?", (cible_id,))
        con.execute("DELETE FROM signalements WHERE cible = ? AND cible_id = ?", (cible, cible_id))
        con.commit()
    finally:
        con.close()
    return {"supprime": True}


# ---------------------------------------------------------------- rencontres

def _rencontre(con, ligne, auteur) -> dict:
    inscrits = con.execute("SELECT auteur, pseudo FROM inscriptions WHERE rencontre = ? ORDER BY rowid",
                           (ligne["id"],)).fetchall()
    organisateur = ligne["auteur"] == auteur
    inscrit = any(i["auteur"] == auteur for i in inscrits) if auteur else False
    sujet = _sujets().get(ligne["sujet"]) if ligne["sujet"] else None
    r = {
        "id": ligne["id"], "titre": ligne["titre"], "mode": ligne["mode"], "ville": ligne["ville"],
        "debut": ligne["debut"], "duree_min": ligne["duree_min"], "places": ligne["places"],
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
    con = _connexion()
    try:
        auteur = empreinte(con, participant)
        depuis = (datetime.now() - timedelta(hours=3)).isoformat(timespec="minutes")
        requete = "SELECT * FROM rencontres WHERE masque = 0 AND debut >= ?"
        params: list = [depuis]
        if mode in MODES:
            requete += " AND mode = ?"
            params.append(mode)
        lignes = con.execute(requete + " ORDER BY debut LIMIT 100", params).fetchall()
        return [_rencontre(con, l, auteur) for l in lignes]
    finally:
        con.close()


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
    debut = debut.replace(tzinfo=None)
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

    con = _connexion()
    try:
        auteur = empreinte(con, participant)
        _exiger(auteur)
        limite = (datetime.now() - timedelta(days=1)).isoformat(timespec="seconds")
        recentes = con.execute("SELECT COUNT(*) FROM rencontres WHERE auteur = ? AND cree > ?", (auteur, limite)).fetchone()[0]
        if recentes >= config.RENCONTRES_MAX_PAR_JOUR:
            raise Refus(f"Pas plus de {config.RENCONTRES_MAX_PAR_JOUR} rencontres créées par jour.", 429)
        curseur = con.execute(
            """INSERT INTO rencontres (auteur, pseudo, titre, sujet, mode, ville, lieu, lien, debut, duree_min, places, description, cree)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (auteur, pseudo, titre, sujet, mode, ville, lieu, lien, debut.isoformat(timespec="minutes"),
             duree, places, description, datetime.now().isoformat(timespec="seconds")))
        con.commit()
        ligne = con.execute("SELECT * FROM rencontres WHERE id = ?", (curseur.lastrowid,)).fetchone()
        return _rencontre(con, ligne, auteur)
    finally:
        con.close()


def inscrire(rencontre_id: int, participant: str | None, pseudo: str | None, quitter: bool = False) -> dict:
    con = _connexion()
    try:
        auteur = empreinte(con, participant)
        _exiger(auteur)
        ligne = con.execute("SELECT * FROM rencontres WHERE id = ? AND masque = 0", (rencontre_id,)).fetchone()
        if ligne is None:
            raise Refus("Cette rencontre n'existe plus.", 404)
        if quitter:
            con.execute("DELETE FROM inscriptions WHERE rencontre = ? AND auteur = ?", (rencontre_id, auteur))
        else:
            if ligne["auteur"] == auteur:
                raise Refus("Vous organisez cette rencontre : vous y êtes déjà.", 409)
            nb = con.execute("SELECT COUNT(*) FROM inscriptions WHERE rencontre = ?", (rencontre_id,)).fetchone()[0]
            deja = con.execute("SELECT 1 FROM inscriptions WHERE rencontre = ? AND auteur = ?", (rencontre_id, auteur)).fetchone()
            if not deja and nb + 1 >= ligne["places"]:
                raise Refus("Cette rencontre est complète.", 409)
            con.execute("INSERT OR REPLACE INTO inscriptions VALUES (?, ?, ?)", (rencontre_id, auteur, _pseudo(pseudo)))
        con.commit()
        return _rencontre(con, ligne, auteur)
    finally:
        con.close()
