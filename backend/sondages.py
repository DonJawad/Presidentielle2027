"""Intentions de vote pour la présidentielle de 2027, institut par institut.

Source : la page Wikipédia qui recense tous les sondages publiés (avec, pour
chacun, le lien vers la publication de l'institut). On la relit une fois par
jour et on range chaque sondage dans la base (tables sondages et intentions).
Un relevé est livré avec l'application (data/sondages_releve.json) : il remplit
la base au tout premier lancement, avant la première collecte.

Pour un institut et une période (1, 6 ou 12 mois) :
  - classement du dernier sondage : un sondage teste souvent plusieurs
    hypothèses (avec ou sans Attal, par exemple). On n'en fait pas la moyenne :
    les scores ne sont comparables qu'au sein d'une même liste. On affiche
    l'hypothèse principale, celle qui réunit le plus de candidats du
    comparateur (puis la liste la plus longue) ; le total fait donc 100 % ;
  - évolution : écart avec l'hypothèse principale du sondage le plus proche du
    début de la période ;
  - projection : la droite de tendance de chaque candidat sur la période est
    prolongée jusqu'au premier tour, avec un plafond (voir _tendance) ; les deux
    premiers sont départagés avec la tendance des sondages du même duel.
Une projection de ce type n'est pas une prévision : elle dit seulement où
mènerait la tendance récente si elle se poursuivait.
"""
import json
import logging
import os
import re
import statistics
import threading
from datetime import date, datetime, timedelta

import requests

from . import config
from .base import connexion, ecrire_meta, lire_meta
from .donnees import candidats as conf_candidats, instituts as conf_instituts, programmes as conf_programmes

log = logging.getLogger("sondages")

RELEVE = config.DATA / "sondages_releve.json"
VERROU_SONDAGES = 2027_03
# À augmenter quand on corrige la lecture de la page ou le relevé livré : les sondages déjà
# rangés dans la base par une ancienne version sont alors remplacés sans attendre le lendemain.
VERSION_LECTURE = "2"
PERIODES = {"1m": 31, "6m": 183, "12m": 365}
MOIS = {m: i + 1 for i, m in enumerate("Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split())}


TOTAL_PLAUSIBLE = (60, 110)   # somme des scores d'une hypothèse, en % (arrondis, petits candidats omis)


# ---------------------------------------------------------------- lecture du wikitext

def _nettoyer(cell: str) -> str:
    cell = re.sub(r"<ref[^>]*/>", "", cell)
    cell = re.sub(r"<ref[^>]*>.*?</ref>", "", cell, flags=re.S)
    cell = re.sub(r"\{\{efn[^}]*\}\}", "", cell)
    return cell.strip()


def _attributs_et_texte(cell: str) -> tuple[str, str]:
    """Sépare « rowspan="4" style="…" | texte » ; tolère l'attribut collé au texte."""
    prof, coupe = 0, None
    for i, ch in enumerate(cell):
        if ch in "[{":
            prof += 1
        elif ch in "]}":
            prof -= 1
        elif ch == "|" and prof == 0:
            coupe = i
    if coupe is not None and re.search(r"(rowspan|colspan|style|class)\s*=", cell[:coupe]):
        return cell[:coupe], cell[coupe + 1:].strip()
    m = re.match(r'\s*((?:(?:rowspan|colspan)\s*=\s*"?\d+"?\s*)+)(.*)$', cell, re.S)
    if m:
        return m.group(1), m.group(2).strip()
    return "", cell.strip()


def _date(texte: str) -> str | None:
    m = re.search(r"\{\{Opdrts\|([^}]*)\}\}", texte)
    if not m:
        return None
    p = [x.strip() for x in m.group(1).split("|") if x.strip() and x.strip() != "year"]
    mois = [x for x in p if x[:3] in MOIS]
    jours = [x for x in p if x.isdigit() and len(x) <= 2]
    if not mois or not jours or not p[-1].isdigit():
        return None
    return f"{int(p[-1]):04d}-{MOIS[mois[-1][:3]]:02d}-{int(jours[-1]):02d}"   # dernier jour du terrain


def _valeur(texte: str) -> float | None:
    t = re.sub(r"'''?", "", texte)
    t = re.sub(r"\{\{[^}]*\}\}", "", t).strip()
    m = re.match(r"^(<)?\s*(\d+(?:\.\d+)?)", t)
    if not m:
        return None
    return float(m.group(2)) / 2 if m.group(1) else float(m.group(2))   # « <0,5 % » compté 0,25 %


def _institut(texte: str) -> tuple[str, str | None]:
    m = re.search(r"\[(https?://\S+)\s+([^\]]+)\]", texte)
    if m:
        return m.group(2).strip(), m.group(1)
    m = re.search(r"\[\[(?:[^|\]]*\|)?([^\]]+)\]\]", texte)
    return (m.group(1).strip() if m else re.sub(r"[\[\]']", "", texte).strip()), None


def _lignes_tableau(tab: str, nb_colonnes: int) -> list[list[str]]:
    """Lignes d'un tableau wiki, cellules fusionnées verticalement (rowspan) recopiées."""
    sortie, en_cours = [], {}
    for bloc in re.split(r"\n\|-[^\n]*", tab):
        if not bloc.strip() or bloc.lstrip().startswith("!"):
            continue
        cellules = []
        for l in bloc.strip("\n").split("\n"):
            if l.startswith("|") and not l.startswith("|}"):
                cellules += l[1:].split("||")
            elif cellules and not l.startswith("!"):
                cellules[-1] += "\n" + l
        ligne, col, i = [], 0, 0
        while col < nb_colonnes:
            if en_cours.get(col, ("", 0))[1] > 0:
                texte, reste = en_cours[col]
                en_cours[col] = (texte, reste - 1)
                ligne.append(texte)
                col += 1
                continue
            if i >= len(cellules):
                break
            attrs, texte = _attributs_et_texte(_nettoyer(cellules[i]))
            i += 1
            rs = re.search(r'rowspan\s*=\s*"?(\d+)', attrs)
            cs = re.search(r'colspan\s*=\s*"?(\d+)', attrs)
            for _ in range(int(cs.group(1)) if cs else 1):
                if rs and int(rs.group(1)) > 1:
                    en_cours[col] = (texte, int(rs.group(1)) - 1)
                ligne.append(texte)
                col += 1
        if len(ligne) == nb_colonnes:
            sortie.append(ligne)
    return sortie


def _a_colonne_abstention(tab: str) -> bool:
    """Depuis décembre 2026, certains tableaux ont une colonne « Abs. » avant les candidats.

    Sans en tenir compte, tous les scores glissent d'une colonne : l'abstention va au
    premier candidat, son score au deuxième, etc.
    """
    entete = tab.split("vert header", 1)[0]
    return any(re.search(r"\bAbs(\.|tention\b)", l) for l in entete.split("\n") if l.lstrip().startswith("!"))


def _echantillon(texte: str) -> int | None:
    """« 1,605 », « 1 605 » ou « 1.605 » → 1605."""
    m = re.match(r"\s*\d[\d\s.,\u00a0\u202f]*", re.sub(r"\{\{[^}]*\}\}|&nbsp;", " ", texte))
    n = int(re.sub(r"\D", "", m.group(0))) if m else 0
    return n if n >= 100 else None


def _enregistrement(ligne: list[str], noms: list[str], minimum: int, abstention: bool = False) -> dict | None:
    if abstention:
        ligne = ligne[:3] + ligne[4:]
    nom_inst, url = _institut(ligne[0])
    d = _date(ligne[1])
    if not d:
        return None
    res = {n: v for n, v in zip(noms, (_valeur(x) for x in ligne[3:])) if v is not None}
    if len(res) < minimum:
        return None
    total = sum(res.values())
    if not TOTAL_PLAUSIBLE[0] <= total <= TOTAL_PLAUSIBLE[1]:   # colonnes décalées ou cellule illisible
        log.warning("Sondage écarté (%s, %s) : total de %.1f %%", nom_inst, d, total)
        return None
    return {"institut": nom_inst, "url": url, "date": d, "echantillon": _echantillon(ligne[2]), "resultats": res}


def analyser(wikitext: str) -> dict:
    """{"premier_tour": [scénarios], "second_tour": [duels]} à partir du wikitext de la page."""
    t = wikitext
    i1, i2 = t.index("== First round =="), t.index("== Second round ==")
    i3 = t.find("== Scenario polling ==")
    premier, second = t[i1:i2], t[i2:i3 if i3 > 0 else len(t)]

    scenarios = []
    for m in re.finditer(r"\{\|(.*?)\n\|\}", premier, re.S):
        tab = m.group(1)
        noms = re.findall(r"vert header\|[^}]*?\[\[(?:[^|\]]*\|)?([^\]]+)\]\]", tab)
        if noms:
            abst = _a_colonne_abstention(tab)
            scenarios += [e for l in _lignes_tableau(tab, 3 + abst + len(noms)) if (e := _enregistrement(l, noms, 4, abst))]

    # Noms complets d'après les en-têtes du premier tour, pour les titres « Philippe vs. Le Pen »
    complets = {n for s in scenarios for n in s["resultats"]}
    par_nom = {}
    for n in complets:
        par_nom.setdefault(n.split(" ", 1)[-1], n)
        par_nom.setdefault(n, n)
    duels = []
    for m in re.finditer(r"=+\s*([^=\n]+?)\s+vs\.?\s+([^=\n]+?)\s*=+\s*\n\{\|(.*?)\n\|\}", second, re.S):
        a, b = (par_nom.get(x.strip(), x.strip()) for x in (m.group(1), m.group(2)))
        abst = _a_colonne_abstention(m.group(3))
        duels += [e for l in _lignes_tableau(m.group(3), 5 + abst) if (e := _enregistrement(l, [a, b], 2, abst))]
    return {"premier_tour": scenarios, "second_tour": duels}


# ---------------------------------------------------------------- collecte

_verrou = threading.Lock()
_etat = {"en_cours": False, "erreur": None}


def collecter() -> dict:
    conf = conf_instituts()
    r = requests.get(conf["source"], timeout=config.TIMEOUT_HTTP * 3,
                     headers={"User-Agent": "comparateur-presidentielle-2027 (projet etudiant)"})
    r.raise_for_status()
    donnees = analyser(r.json()["parse"]["wikitext"])
    if len(donnees["premier_tour"]) < 20:
        raise RuntimeError(f"seulement {len(donnees['premier_tour'])} sondages lus : la page a dû changer de forme")
    donnees["releve"] = datetime.now().isoformat(timespec="seconds")
    with connexion() as con:
        con.execute("SELECT pg_advisory_xact_lock(%s)", (VERROU_SONDAGES,))
        _enregistrer(con, donnees)
    return donnees


def _enregistrer(con, rel: dict) -> None:
    """Remplace tous les sondages par ceux du relevé, en une transaction (les lecteurs ne
    voient jamais une table à moitié remplie)."""
    con.execute("DELETE FROM sondages")   # les intentions partent avec (ON DELETE CASCADE)
    with con.cursor() as cur:
        sondages = [(tour, s["institut"], date.fromisoformat(s["date"]), s.get("url"), s.get("echantillon"))
                    for tour, cle in ((1, "premier_tour"), (2, "second_tour")) for s in rel[cle]]
        ids = []
        if sondages:
            cur.executemany("""INSERT INTO sondages (tour, institut, date, url, echantillon)
                               VALUES (%s, %s, %s, %s, %s) RETURNING id""", sondages, returning=True)
            while True:
                ids.append(cur.fetchone()["id"])
                if not cur.nextset():
                    break
        tous = rel["premier_tour"] + rel["second_tour"]
        cur.executemany("INSERT INTO intentions (sondage, candidat, ordre, valeur) VALUES (%s, %s, %s, %s)",
                        [(sid, nom, i, valeur) for sid, s in zip(ids, tous)
                         for i, (nom, valeur) in enumerate(s["resultats"].items())])
    ecrire_meta(con, "sondages_releve", rel.get("releve"))
    ecrire_meta(con, "sondages_lecture", VERSION_LECTURE)


def _a_amorcer(con) -> bool:
    """Base neuve, ou remplie par une version qui lisait mal la page."""
    return lire_meta(con, "sondages_releve") is None or lire_meta(con, "sondages_lecture") != VERSION_LECTURE


def _rafraichir() -> None:
    if not _verrou.acquire(blocking=False):
        return
    _etat["en_cours"] = True
    try:
        collecter()
        _etat["erreur"] = None
    except Exception as e:
        _etat["erreur"] = f"{type(e).__name__} : {e}"
        log.warning("Échec de la collecte des sondages : %s", e)
    finally:
        _etat["en_cours"] = False
        _verrou.release()


def rafraichir_en_fond() -> bool:
    """Relit la page une fois par jour au plus. Ne bloque jamais."""
    if _etat["en_cours"] or os.environ.get("P2027_SANS_COLLECTE") == "1":
        return False
    try:
        with connexion() as con:
            if not _a_amorcer(con) and (lire_meta(con, "sondages_releve") or "")[:10] == date.today().isoformat():
                return False
    except Exception as e:   # base injoignable : on n'ajoute pas une collecte qui échouerait aussi
        log.warning("Sondages : base indisponible (%s)", e)
        return False
    threading.Thread(target=_rafraichir, daemon=True).start()
    return True


def _amorcer(con) -> None:
    """On range dans la base le relevé livré avec l'application."""
    con.execute("SELECT pg_advisory_xact_lock(%s)", (VERROU_SONDAGES,))
    if not _a_amorcer(con):   # une autre requête l'a fait entre-temps
        return
    try:
        livre = json.loads(RELEVE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    _enregistrer(con, livre)


def releve() -> dict:
    """Le relevé le plus récent, lu dans la base."""
    with connexion() as con:
        if _a_amorcer(con):
            _amorcer(con)
        quand = lire_meta(con, "sondages_releve")
        sondages = con.execute("SELECT id, tour, institut, url, date, echantillon FROM sondages ORDER BY id").fetchall()
        intentions = con.execute("SELECT sondage, candidat, valeur FROM intentions ORDER BY sondage, ordre").fetchall()
    resultats: dict[int, dict] = {}
    for i in intentions:
        resultats.setdefault(i["sondage"], {})[i["candidat"]] = i["valeur"]
    rel = {"premier_tour": [], "second_tour": [], "releve": quand}
    for s in sondages:
        rel["premier_tour" if s["tour"] == 1 else "second_tour"].append({
            "institut": s["institut"], "url": s["url"], "date": s["date"].isoformat(),
            "echantillon": s["echantillon"], "resultats": resultats.get(s["id"], {})})
    return rel


# ---------------------------------------------------------------- calculs

def _jour(d: str) -> int:
    return date.fromisoformat(d).toordinal()


def _identites() -> dict[str, dict]:
    """Nom complet → identifiant et couleur, d'après candidats.json et programmes.json."""
    out = {}
    for c in conf_candidats():
        out[c["nom"]] = {"id": c["id"], "couleur": c["couleur"], "parti": c["parti"]}
    for cid, p in conf_programmes()["candidats"].items():
        if p.get("nom") and p["nom"] not in out:
            out[p["nom"]] = {"id": cid, "couleur": p.get("couleur", "#8D96A8"), "parti": p.get("parti", "")}
    return out


def _principale(hyps: list[dict], suivis: set[str]) -> dict:
    """L'hypothèse la plus complète : le plus de candidats du comparateur, puis la liste la plus longue."""
    return max(hyps, key=lambda h: (len(suivis & set(h["resultats"])), len(h["resultats"])))


def sondages_institut(rel: dict, inst: dict, suivis: set[str]) -> list[dict]:
    """Un enregistrement par sondage (institut + date) : son hypothèse principale, et pour
    chaque candidat la fourchette de ses scores sur toutes les hypothèses testées."""
    groupes = {}
    for s in rel["premier_tour"]:
        if s["institut"] in inst["alias"]:
            groupes.setdefault(s["date"], []).append(s)
    sortie = []
    for d, hyps in sorted(groupes.items()):
        resultats = dict(_principale(hyps, suivis)["resultats"])
        scores = {n: [h["resultats"][n] for h in hyps if n in h["resultats"]] for n in resultats}
        sortie.append({
            "date": d, "url": next((h["url"] for h in hyps if h["url"]), None),
            "echantillon": max((h["echantillon"] or 0) for h in hyps) or None, "hypotheses": len(hyps),
            "testes": sorted({n for h in hyps for n in h["resultats"]}),   # toutes hypothèses confondues
            "resultats": resultats, "fourchettes": {n: [min(v), max(v)] for n, v in scores.items()},
        })
    return sortie


POINTS_MIN, DUREE_MIN = 3, 45   # en dessous : pas de tendance, on garde la dernière valeur
PART_MAX, POINTS_MAX = 0.5, 5   # plafond de la projection (voir _tendance)


def _tendance(points: list[tuple[int, float]], cible: int) -> float:
    """Prolonge la droite des moindres carrés jusqu'à « cible », avec deux garde-fous.

    - Il faut au moins 3 sondages couvrant 45 jours, sinon on garde la dernière valeur.
    - D'ici la cible, la tendance déplace le candidat d'au plus la moitié de ce qu'elle l'a
      déjà déplacé pendant la période, et jamais de plus de 5 points : une percée ou un
      recul ne continue pas au même rythme pendant des mois.
    """
    dernier = points[-1][1]
    if len(points) < POINTS_MIN or points[-1][0] - points[0][0] < DUREE_MIN:
        return dernier
    mx = statistics.fmean(x for x, _ in points)
    my = statistics.fmean(y for _, y in points)
    pente = sum((x - mx) * (y - my) for x, y in points) / sum((x - mx) ** 2 for x, _ in points)
    plafond = min(POINTS_MAX, PART_MAX * abs(pente * (points[-1][0] - points[0][0])))
    ajout = pente * (cible - points[-1][0])
    return dernier + max(-plafond, min(plafond, ajout))


def _second_tour(rel: dict, a: str, b: str, inst: dict, debut: int, cible: int) -> dict | None:
    duels = [d for d in rel["second_tour"] if set(d["resultats"]) == {a, b}]
    if not duels:
        return None
    memes = [d for d in duels if d["institut"] in inst["alias"]]
    choisis, origine = (memes, inst["nom"]) if memes else (duels, "tous instituts")
    recents = [d for d in choisis if _jour(d["date"]) >= debut] or [max(choisis, key=lambda d: d["date"])]
    pts = sorted((_jour(d["date"]), d["resultats"][a] / (d["resultats"][a] + d["resultats"][b]) * 100) for d in recents)
    va = min(100.0, max(0.0, _tendance(pts, cible)))
    dernier = max(choisis, key=lambda d: d["date"])
    return {"origine": origine, "nb_sondages": len(recents), "dernier": {"date": dernier["date"], "url": dernier["url"],
            "institut": dernier["institut"], a: dernier["resultats"][a], b: dernier["resultats"][b]},
            "resultats": [{"nom": a, "valeur": round(va, 1)}, {"nom": b, "valeur": round(100 - va, 1)}]}


def calculer(institut_id: str, periode: str) -> dict:
    conf = conf_instituts()
    inst = next((i for i in conf["instituts"] if i["id"] == institut_id), None)
    if not inst:
        raise ValueError(f"Institut inconnu : {institut_id}")
    if periode not in PERIODES:
        raise ValueError(f"Période inconnue : {periode}")
    rel = releve()
    polls = sondages_institut(rel, inst, {c["nom"] for c in conf_candidats()})
    ident = _identites()
    habiller = lambda nom: {"nom": nom, **ident.get(nom, {"id": None, "couleur": "#8D96A8", "parti": ""})}
    base = {"institut": {k: inst[k] for k in ("id", "nom", "couleur", "description", "site", "logo")},
            "periode": periode, "releve": rel.get("releve"), "page": conf["page"],
            "en_cours": _etat["en_cours"], "erreur": _etat["erreur"]}
    if not polls:
        return {**base, "disponible": False}

    dernier = polls[-1]
    fin = _jour(dernier["date"])
    debut = fin - PERIODES[periode]
    avant = [p for p in polls if _jour(p["date"]) <= debut]
    fenetre = [p for p in polls if _jour(p["date"]) > debut]
    # Point de comparaison : le dernier sondage avant la période, s'il n'est pas trop ancien
    # (une demi-période au plus) ; sinon le premier sondage de la période.
    if avant and debut - _jour(avant[-1]["date"]) <= PERIODES[periode] // 2:
        reference = avant[-1]
        serie = [reference] + fenetre
    else:
        reference = fenetre[0] if len(fenetre) > 1 else None
        serie = fenetre

    classement = []
    for nom, v in sorted(dernier["resultats"].items(), key=lambda x: -x[1]):
        evo = round(v - reference["resultats"][nom], 1) if reference and nom in reference["resultats"] else None
        classement.append({**habiller(nom), "valeur": v, "evolution": evo, "fourchette": dernier["fourchettes"][nom],
                           # testé à l'époque, mais pas dans la liste affichée : aucun écart à donner
                           "autre_liste": bool(reference and evo is None and nom in reference["testes"])})
    evols = [c for c in classement if c["evolution"] is not None]
    hausses = sorted([c for c in evols if c["evolution"] > 0], key=lambda c: -c["evolution"])[:3]
    baisses = sorted([c for c in evols if c["evolution"] < 0], key=lambda c: c["evolution"])[:3]

    # Courbes : les six premiers du dernier sondage
    courbes = []
    for c in classement[:6]:
        pts = [[p["date"], p["resultats"][c["nom"]]] for p in serie if c["nom"] in p["resultats"]]
        courbes.append({**habiller(c["nom"]), "points": pts})

    # Projection au premier tour
    t1 = _jour(conf["date_premier_tour"])
    projetes = []
    for c in classement:
        pts = [(_jour(p["date"]), p["resultats"][c["nom"]]) for p in serie if c["nom"] in p["resultats"]]
        projetes.append({**habiller(c["nom"]), "actuel": c["valeur"], "valeur": max(0.0, _tendance(pts, t1))})
    total_actuel = sum(c["valeur"] for c in classement)
    total_proj = sum(p["valeur"] for p in projetes) or 1
    for p in projetes:
        p["valeur"] = round(p["valeur"] * total_actuel / total_proj, 1)
    projetes.sort(key=lambda p: -p["valeur"])
    a, b = projetes[0]["nom"], projetes[1]["nom"] if len(projetes) > 1 else None
    duel = _second_tour(rel, a, b, inst, debut, _jour(conf["date_second_tour"])) if b else None
    if duel:
        duel["resultats"] = [{**habiller(r["nom"]), "valeur": r["valeur"]} for r in duel["resultats"]]
        duel["resultats"].sort(key=lambda r: -r["valeur"])

    return {**base, "disponible": True,
            "dernier": {k: dernier[k] for k in ("date", "url", "echantillon", "hypotheses")},
            # « absents » : les principaux candidats d'aujourd'hui qui n'étaient pas dans la liste de référence
            "reference": {"date": reference["date"], "absents": [c["nom"] for c in classement[:6] if c["evolution"] is None]}
                         if reference else None,
            "nb_sondages_periode": len(fenetre), "nb_sondages_total": len(polls),
            "classement": classement, "hausses": hausses, "baisses": baisses, "courbes": courbes,
            "projection": {"premier_tour": projetes, "date_premier_tour": conf["date_premier_tour"],
                           "date_second_tour": conf["date_second_tour"], "nb_points": len(serie),
                           "qualifies": [a, b], "second_tour": duel}}


def resume() -> list[dict]:
    """Les instituts avec leur nombre de sondages et la date du dernier."""
    rel = releve()
    suivis = {c["nom"] for c in conf_candidats()}
    sortie = []
    for inst in conf_instituts()["instituts"]:
        p = sondages_institut(rel, inst, suivis)
        sortie.append({k: inst[k] for k in ("id", "nom", "couleur", "logo")} | {"nb_sondages": len(p), "dernier": p[-1]["date"] if p else None})
    return sortie
