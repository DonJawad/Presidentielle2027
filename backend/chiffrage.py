"""Comptes approximatifs de chaque programme, et leur effet sur le déficit et la dette.

Données : chiffrage.json (montants en Md€ par an, une fois les mesures appliquées,
avec une valeur basse, centrale et haute pour chaque poste).

Solde du programme (positif = il améliore les comptes publics) :
    recettes nouvelles + économies − dépenses nouvelles − baisses d'impôts.
Trois scénarios :
    prudent   : recettes et économies basses, dépenses et baisses d'impôts hautes ;
    central   : valeurs centrales ;
    favorable : recettes et économies hautes, dépenses et baisses d'impôts basses.

Projection, année par année (en % du PIB) :
    déficit = déficit de référence − solde du programme × montée en charge
              + intérêts sur la dette supplémentaire (ou économisée) ;
    dette   = dette de l'année précédente ÷ (1 + croissance nominale) + déficit.
C'est un calcul comptable simple : il ignore les effets des mesures sur la
croissance, que chaque camp juge favorables à son programme.
"""
from .donnees import charger

TYPES = ("depense", "baisse_impots", "recette", "economie")
COUTS = ("depense", "baisse_impots")          # ce qui dégrade le solde
SCENARIOS = {
    "prudent": {"depense": "haut", "baisse_impots": "haut", "recette": "bas", "economie": "bas"},
    "central": {t: "moyen" for t in TYPES},
    "favorable": {"depense": "bas", "baisse_impots": "bas", "recette": "haut", "economie": "haut"},
}


def conf() -> dict:
    return charger("chiffrage.json")


def _totaux(postes: list[dict]) -> dict:
    return {t: {n: round(sum(p[n] for p in postes if p["type"] == t), 1) for n in ("bas", "moyen", "haut")} for t in TYPES}


def _solde(totaux: dict, scenario: str) -> float:
    choix = SCENARIOS[scenario]
    return round(sum((-1 if t in COUTS else 1) * totaux[t][choix[t]] for t in TYPES), 1)


def trajectoire(ref: dict, solde_md: float) -> dict:
    """Déficit et dette en % du PIB, de l'année de départ à l'horizon."""
    g = ref["croissance_nominale"] / 100
    depart, horizon = ref["annee_depart"], ref["horizon"]
    pib_plein = ref["pib_depart"] * (1 + g) ** (2030 - depart)    # les montants sont exprimés au niveau de 2030
    solde_pct = solde_md / pib_plein * 100
    annees, deficits, dettes, base = [depart], [ref["deficit"][str(depart)]], [ref["dette_depart"]], [ref["dette_depart"]]
    for a in range(depart + 1, horizon + 1):
        d_ref = ref["deficit"].get(str(a), ref["deficit_ensuite"])
        montee = ref["montee_en_charge"].get(str(a), 1.0)
        ecart_dette = dettes[-1] - base[-1]          # dette en plus (ou en moins) due au programme
        interets = ref["taux_interet_marginal"] / 100 * ecart_dette
        deficit = d_ref - solde_pct * montee + interets
        annees.append(a)
        deficits.append(round(deficit, 2))
        dettes.append(round(dettes[-1] / (1 + g) + deficit, 2))
        base.append(base[-1] / (1 + g) + d_ref)
    return {"annees": annees, "deficit": deficits, "dette": dettes, "solde_pct": round(solde_pct, 2)}


def calculer() -> dict:
    c = conf()
    ref = c["reference"]
    reference = trajectoire(ref, 0)
    sortie = {}
    for cid, prog in c["candidats"].items():
        totaux = _totaux(prog["postes"])
        scenarios = {}
        for s in SCENARIOS:
            solde = _solde(totaux, s)
            scenarios[s] = {"solde_md": solde, **trajectoire(ref, solde)}
        sortie[cid] = {"resume": prog["resume"], "postes": prog["postes"], "sources": prog["sources"],
                       "totaux": totaux, "scenarios": scenarios}
    return {"date": c["date"], "reference": {**reference, "sources": ref["sources"], "deficit_ensuite": ref["deficit_ensuite"],
            "croissance_nominale": ref["croissance_nominale"], "taux_interet_marginal": ref["taux_interet_marginal"],
            "pib_depart": ref["pib_depart"]}, "candidats": sortie}
