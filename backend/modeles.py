"""Modèles des requêtes reçues par l'API et options du formulaire de profil.

OPTIONS est la source unique des valeurs possibles : le formulaire du navigateur
est construit à partir d'elle, et les conditions des leviers dans candidats.json
sont vérifiées contre elle au démarrage.
"""
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

OPTIONS: dict[str, dict[str, str]] = {
    "statut": {
        "salarie_prive": "Salarié du privé",
        "fonctionnaire": "Fonctionnaire ou agent public",
        "alternant": "Alternant ou apprenti",
        "auto_entrepreneur": "Auto-entrepreneur (micro-entreprise)",
        "independant": "Indépendant : artisan, commerçant, profession libérale",
        "chef_entreprise": "Chef d'entreprise",
        "demandeur_emploi": "Demandeur d'emploi",
        "retraite": "Retraité",
        "etudiant": "Étudiant",
    },
    # Seulement pour les chefs d'entreprise
    "taille_entreprise": {
        "tpe": "TPE : moins de 10 salariés",
        "pme": "PME : de 10 à 249 salariés",
        "eti": "ETI : de 250 à 4 999 salariés",
        "grande": "Grande entreprise ou multinationale : 5 000 salariés ou plus",
    },
    # Seulement pour les étudiants et les alternants
    "etudes": {
        "bts_but": "BTS ou BUT",
        "universite": "Université : licence, master, doctorat",
        "ecole_commerce": "École de commerce",
        "ecole_ingenieur": "École d'ingénieurs",
        "autre_etudes": "Autre : classe prépa, école spécialisée…",
    },
    "csp": {
        "agriculteur": "Agriculteur",
        "artisan_commercant_chef": "Artisan, commerçant, chef d'entreprise",
        "cadre": "Cadre, profession intellectuelle supérieure",
        "intermediaire": "Profession intermédiaire (technicien, infirmier, enseignant…)",
        "employe": "Employé",
        "ouvrier": "Ouvrier",
        "sans_activite": "Sans activité professionnelle",
    },
    "chauffage": {
        "electrique": "Électricité (radiateurs)",
        "pac": "Pompe à chaleur",
        "gaz": "Gaz",
        "fioul": "Fioul",
        "bois": "Bois",
        "collectif": "Chauffage collectif",
    },
    "logement": {
        "proprietaire": "Propriétaire sans crédit",
        "accedant": "Propriétaire avec un crédit en cours",
        "locataire": "Locataire",
        "heberge": "Hébergé gratuitement",
    },
    "patrimoine": {
        "faible": "Moins de 100 000 €",
        "moyen": "De 100 000 € à 1 million €",
        "eleve": "Plus de 1 million €",
    },
    "zone": {
        "urbaine": "Grande ville",
        "periurbaine": "Périurbain ou petite ville",
        "rurale": "Rural",
    },
}

STATUTS_ACTIFS = {"salarie_prive", "fonctionnaire", "alternant", "auto_entrepreneur", "independant",
                  "chef_entreprise", "demandeur_emploi"}
STATUTS_SALARIES = {"salarie_prive", "fonctionnaire", "alternant"}
STATUTS_EN_ETUDES = {"etudiant", "alternant"}
CHAMPS_FACULTATIFS = ("taille_entreprise", "etudes")   # demandés seulement pour certains statuts


class DemandeClassement(BaseModel):
    poids: dict[str, float] = Field(description="Poids de chaque thème, dans n'importe quelle unité (ils sont normalisés).")
    alpha: float = Field(0.5, ge=0, le=1, description="Part de l'intérêt pour les Français ; le reste est la faisabilité.")


class Profil(BaseModel):
    age: int = Field(ge=16, le=110)
    statut: str
    csp: str
    revenu_net: float = Field(ge=0, le=200_000, description="Revenu net mensuel individuel : salaire, pension ou revenu d'activité.")
    debut_carriere: int | None = Field(None, ge=14, le=45, description="Âge du premier emploi.")
    km_an: int = Field(0, ge=0, le=150_000)
    chauffage: str
    logement: str
    enfants: int = Field(0, ge=0, le=15)
    patrimoine: str
    zone: str
    taille_entreprise: str | None = Field(None, description="Pour un chef d'entreprise : tpe, pme, eti ou grande.")
    etudes: str | None = Field(None, description="Pour un étudiant ou un alternant : type d'études.")
    avis: dict[str, "Avis"] = Field(default_factory=dict, description="Avis sur chaque sujet de sujets.json.")
    priorites: list[str] = Field(default_factory=list, max_length=3, description="Ancien format, encore accepté.")

    @field_validator("statut", "csp", "chauffage", "logement", "patrimoine", "zone", "taille_entreprise", "etudes")
    @classmethod
    def _valeur_connue(cls, v, info):
        if v is None and info.field_name in CHAMPS_FACULTATIFS:
            return v
        possibles = OPTIONS[info.field_name]
        if v not in possibles:
            raise ValueError(f"valeur inconnue « {v} » ; valeurs possibles : {', '.join(possibles)}")
        return v

    @model_validator(mode="after")
    def _precisions(self):
        # Les précisions ne valent que pour le statut qui les demande.
        if self.statut == "chef_entreprise":
            if not self.taille_entreprise:
                raise ValueError("Précisez la taille de votre entreprise.")
        else:
            self.taille_entreprise = None
        if self.statut in STATUTS_EN_ETUDES:
            if not self.etudes:
                raise ValueError("Précisez le type d'études que vous suivez.")
        else:
            self.etudes = None
        return self


class Avis(BaseModel):
    position: str | None = Field(None, description="Identifiant de l'option choisie ; null = pas d'avis.")
    importance: Literal["beaucoup", "moyen", "peu"] = "moyen"


Profil.model_rebuild()


class DemandeMatch(BaseModel):
    session: str = Field(max_length=64, description="Identifiant tiré au hasard pour une série de swipes.")
    ordre: list[str] = Field(max_length=30, description="Candidats dans l'ordre proposé, du plus compatible au moins compatible.")
    aime: str | None = Field(None, max_length=60, description="Candidat liké, ou rien si aucun ne plaît.")


class DemandePosition(BaseModel):
    position: int = Field(ge=1, le=5, description="1 = pas d'accord, 5 = d'accord.")
    etape: str = Field("avant", pattern="^(avant|apres)$")


class DemandeArgument(BaseModel):
    camp: str = Field(pattern="^(pour|contre)$")
    texte: str = Field(max_length=2000)
    pseudo: str = Field(max_length=100)


class DemandeRencontre(BaseModel):
    titre: str = Field(max_length=300)
    pseudo: str = Field(max_length=100)
    mode: str
    sujet: str | None = None
    ville: str | None = Field(None, max_length=300)
    lieu: str | None = Field(None, max_length=300)
    lien: str | None = Field(None, max_length=600)
    debut: str = Field(max_length=40)
    duree_min: int = 90
    places: int = 8
    description: str | None = Field(None, max_length=2000)


class DemandeInscription(BaseModel):
    pseudo: str = Field(max_length=100)


class LignePanier(BaseModel):
    id: str = Field(max_length=60, description="Produit Insee, produit en magasin (« m:pates ») ou « perso ».")
    quantite: float = Field(ge=0, le=10_000, description="Quantité achetée par mois, dans l'unité du produit.")
    nom: str | None = Field(None, max_length=80, description="Pour un produit « perso » : son nom.")
    prix: float | None = Field(None, ge=0, le=10_000, description="Pour un produit « perso » : son prix unitaire en euros.")


class DemandePanier(BaseModel):
    lignes: list[LignePanier] = Field(max_length=60)


class DemandeIdees(BaseModel):
    avis: dict[str, Avis] = Field(max_length=30, description="Les idées likées, par sujet.")


class DemandeProfil(BaseModel):
    profil: Profil
    beta: float | None = Field(None, ge=0, le=1, description="Part de l'intérêt personnel dans la note finale.")
