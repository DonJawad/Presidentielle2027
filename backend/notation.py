"""Note nationale sur 20.

Pour chaque thème, la note mélange deux valeurs sur 20 lues dans candidats.json :
  - l'intérêt pour les Français (première valeur de « scores »),
  - la faisabilité (seconde valeur).
note_theme = alpha × intérêt + (1 − alpha) × faisabilité
note finale = moyenne des note_theme pondérée par les poids choisis.
"""
from . import donnees


def note_nationale(candidat: dict, poids: dict[str, float], alpha: float, themes: list[dict]) -> tuple[float, dict[str, float]]:
    positifs = {t["id"]: max(0.0, float(poids.get(t["id"], 0))) for t in themes}
    total = sum(positifs.values())
    if total <= 0:
        raise ValueError("Au moins un thème doit avoir un poids positif.")

    note = 0.0
    detail = {}
    for t in themes:
        interet, faisabilite = candidat["scores"][t["id"]]
        valeur = alpha * interet + (1 - alpha) * faisabilite
        detail[t["id"]] = round(valeur, 2)
        note += positifs[t["id"]] / total * valeur
    return note, detail


def classement(poids: dict[str, float], alpha: float) -> dict:
    themes = donnees.themes()
    total = sum(max(0.0, float(poids.get(t["id"], 0))) for t in themes)
    lignes = []
    for c in donnees.candidats():
        note, detail = note_nationale(c, poids, alpha, themes)
        lignes.append({
            "id": c["id"], "nom": c["nom"], "parti": c["parti"], "couleur": c["couleur"],
            "note": round(note, 2), "par_theme": detail,
        })
    lignes.sort(key=lambda l: l["note"], reverse=True)
    return {
        "alpha": alpha,
        "poids_normalises": {t["id"]: round(max(0.0, float(poids.get(t["id"], 0))) / total * 100, 1) for t in themes},
        "classement": lignes,
    }
