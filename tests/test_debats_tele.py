"""Contrôle de frontend/debats_tele.json : débats télévisés et moments forts.

Attrape les erreurs de saisie avant qu'elles n'arrivent à l'écran : adresse de vidéo
non reconnue, candidat inconnu, source absente, date mal écrite.
"""

import json
import re
from datetime import date
from pathlib import Path
from urllib.parse import parse_qs, urlparse

RACINE = Path(__file__).resolve().parent.parent
DEBATS = json.loads((RACINE / "frontend" / "debats_tele.json").read_text(encoding="utf-8"))
PROGRAMMES = json.loads((RACINE / "backend" / "data" / "programmes.json").read_text(encoding="utf-8"))
CANDIDATS_CONNUS = set(PROGRAMMES["candidats"])


def plateforme(video):
    """Même règle que analyserVideo() dans tele.js : renvoie la plateforme reconnue, ou None."""
    if video.get("youtube"):
        return "youtube"
    u = urlparse(video.get("url", ""))
    hote = re.sub(r"^(www\.|m\.|mobile\.)", "", u.hostname or "")
    if hote == "youtu.be" and len(u.path) > 1:
        return "youtube"
    if hote == "youtube.com" and (re.match(r"^/(shorts|live)/[\w-]+", u.path) or parse_qs(u.query).get("v")):
        return "youtube"
    if hote == "tiktok.com" and re.search(r"/video/\d+", u.path):
        return "tiktok"
    if hote in ("x.com", "twitter.com") and re.search(r"/status/\d+", u.path):
        return "x"
    return None


def test_reconnaissance_des_adresses():
    assert plateforme({"url": "https://www.youtube.com/watch?v=abc123&t=30"}) == "youtube"
    assert plateforme({"url": "https://youtu.be/abc123"}) == "youtube"
    assert plateforme({"url": "https://youtube.com/shorts/abc123"}) == "youtube"
    assert plateforme({"url": "https://www.tiktok.com/@lci/video/7312345678901234567"}) == "tiktok"
    assert plateforme({"url": "https://x.com/LCI/status/1857000000000000000"}) == "x"
    assert plateforme({"url": "https://twitter.com/LCI/status/1857000000000000000"}) == "x"
    assert plateforme({"youtube": "abc123"}) == "youtube"
    assert plateforme({"url": "https://www.tf1.fr/lci/video"}) is None
    assert plateforme({"url": "https://www.tiktok.com/@lci"}) is None


def test_debats_bien_formes():
    ids = [d["id"] for d in DEBATS["debats"]]
    assert len(ids) == len(set(ids)), "deux débats ont le même identifiant"
    for d in DEBATS["debats"]:
        date.fromisoformat(d["date"])
        assert d["chaines"], f"{d['id']} : aucune chaîne"
        assert d["sources"], f"{d['id']} : aucune source"
        inconnus = set(d["participants"]) - CANDIDATS_CONNUS
        assert not inconnus, f"{d['id']} : candidats inconnus {inconnus}"
        for s in d["sources"]:
            assert s["url"].startswith("https://"), f"{d['id']} : source sans adresse https"


def test_moments_bien_formes():
    for d in DEBATS["debats"]:
        for i, m in enumerate(d["moments"], 1):
            ou = f"{d['id']}, moment {i}"
            assert m["titre"] and m["texte"] and m["theme"], f"{ou} : titre, texte ou thème vide"
            assert m["candidats"], f"{ou} : aucun candidat"
            inconnus = set(m["candidats"]) - CANDIDATS_CONNUS
            assert not inconnus, f"{ou} : candidats inconnus {inconnus}"
            assert 0 <= m["source"] < len(d["sources"]), f"{ou} : la source n°{m['source']} n'existe pas"
            if m.get("auteur"):
                assert m["auteur"] in m["candidats"], f"{ou} : l'auteur de la citation n'est pas dans le moment"
            if m.get("video"):
                assert plateforme(m["video"]), f"{ou} : adresse de vidéo non reconnue ({m['video']})"


def test_prochains_debats():
    for p in DEBATS["prochains"]:
        assert date.fromisoformat(p["date"]) and p["titre"] and p["chaines"]
