# Documentation du projet, fichier par fichier

Ce document décrit **l'arborescence complète**, le rôle de **chaque fichier**, la
signature et le rôle de **chaque fonction**, puis les **parcours** (les étapes
enchaînées) qui traversent l'application.

Il est fait pour être modifié en même temps que le code. Quand vous changez une
fonction, changez la ligne correspondante ici.

Sommaire :

1. [Arborescence](#1-arborescence)
2. [Principe d'architecture](#2-principe-darchitecture)
3. [Les fichiers de données](#3-les-fichiers-de-données-backenddata)
4. [Les modules Python](#4-les-modules-python-backend)
5. [Le frontend](#5-le-frontend-frontend)
6. [Les tests](#6-les-tests-tests)
7. [Les parcours, étape par étape](#7-les-parcours-étape-par-étape)
8. [Recettes de modification](#8-recettes-de-modification)
9. [Journal des mises à jour de données](#9-journal-des-mises-à-jour-de-données)

---

## 1. Arborescence

```
presidentielle2027/
│
├── backend/                     # Tout le calcul. Python.
│   ├── __init__.py              # Fait de « backend » un paquet importable. Vide.
│   ├── config.py                # Chemins, durées de cache, variable d'environnement
│   ├── base.py                  # Connexion à PostgreSQL (pool), table meta
│   ├── schema.sql               # Toutes les tables, clés étrangères, contraintes et index (commenté)
│   ├── editorial.py             # Import des JSON (candidats, programmes, parcours) dans la base, et lecture
│   ├── migrer_sqlite.py         # Reprise unique des anciennes bases SQLite dans PostgreSQL
│   ├── donnees.py               # Lecture des données : base pour les gros fichiers, JSON pour les réglages
│   ├── modeles.py               # Valeurs possibles du formulaire + validation des requêtes
│   ├── notation.py              # Note nationale sur 20 et classement
│   ├── profil.py                # Moteur de recommandation personnalisée
│   ├── matieres.py              # Collecte et lecture des prix (Yahoo + pompe + Insee)
│   ├── conso.py                 # Inflation et prix de détail Insee, calcul du panier personnel
│   ├── enseignes.py             # Prix en magasin par enseigne (Open Prices), collecte quotidienne
│   ├── sondages.py              # Sondages : lecture de Wikipédia, classement, évolutions, projection
│   ├── chiffrage.py             # Comptes des programmes : soldes, projection du déficit et de la dette
│   ├── planification.py         # Mises à jour deux fois par jour et à la connexion
│   ├── indicateurs.py           # Indicateurs économiques en direct (BCE, Eurostat, Yahoo)
│   ├── synchro.py               # Récupère la dernière version des programmes et candidats
│   ├── debats.py                # Débats, arguments, rencontres (contenu des visiteurs)
│   ├── validation.py            # Contrôle de cohérence des JSON avant chaque import
│   ├── collecte.py              # Mise à jour complète à la main ou par cron
│   ├── main.py                  # Serveur FastAPI, définition des routes
│   │
│   └── data/                    # ← LES FICHIERS QUE VOUS MODIFIEREZ LE PLUS
│       ├── parametres.json      # SMIC, TVA, prix de repli du gazole, échelles
│       ├── themes.json          # Les 6 sujets et leur poids par défaut
│       ├── contexte.json        # Chiffres clés + trajectoire de dette
│       ├── candidats.json       # Candidats, mesures, notes, leviers  (le plus gros)
│       ├── programmes.json      # Propositions de chaque candidat par thématique, photo, sources
│       ├── profils_types.json   # Les 4 profils préremplis
│       ├── matieres.json        # Tickers Yahoo, conversions, textes d'impact
│       ├── conso.json           # Séries Insee : inflation par poste, prix de détail, panier type
│       ├── enseignes.json       # Enseignes suivies et produits comparés en magasin
│       ├── parcours.json        # Onglet Histoire : parti, origines, études, métiers, parcours, actualité
│       ├── sujets.json          # Profil : dix sujets, avis possibles et position de chaque candidat
│       ├── instituts.json       # Sondages : les trois instituts suivis, logos, dates du scrutin
│       ├── chiffrage.json       # Comptes des programmes : postes en Md€ (bas, central, haut), référence
│       ├── sondages_releve.json # Relevé des sondages livré avec l'application (hors ligne)
│       ├── indicateurs.json     # Indicateurs en direct : sources et explications
│       ├── debats.json          # Affirmations soumises au débat + charte
│       ├── journal.json         # « Ce qui a changé », affiché sur l'accueil
│       └── version.json         # Numéro de version des données (synchronisation)
│
├── frontend/                    # Tout l'affichage. Aucun calcul économique.
│   ├── index.html               # Les 9 sections, la barre latérale, le texte éditorial
│   ├── style.css                # Identité visuelle, thèmes clair et sombre, mobile
│   ├── app.js                   # Navigation, appels à l'API, profil en étapes, graphiques
│   ├── direct.js                # Indicateurs en direct, journal, fraîcheur, recherche
│   ├── debats.js                # Onglet Débattre : ligne, arguments, rencontres, animation
│   ├── engagement.js            # Quiz, progression de visite, « Et maintenant ? », nouveautés, animations
│   ├── tele.js                  # Débats télévisés : liste, bandeau d'accueil, fil vertical des moments forts
│   ├── debats_tele.json         # Débats télé, dates, moments forts sourcés, vidéos officielles  (modifiable)
│   ├── glossaire.json           # Les mots expliqués au survol  (modifiable)
│   ├── images/candidats/        # Un portrait par candidat (Wikimedia Commons, licences libres)
│   └── polices/                 # Polices Onest (texte) et Bricolage Grotesque (titres) + licences
│
├── tests/
│   ├── test_notation_profil.py  # Notation, conditions, chiffrages, profils, validation
│   ├── test_matieres_api.py     # Collecte hors-ligne + routes de l'API
│   ├── test_mises_a_jour.py     # Planification, indicateurs, synchronisation
│   ├── test_debats.py           # Placement, arguments, signalements, rencontres
│   ├── test_enseignes.py        # Prix par enseigne : conversion, filtres, moyenne, route
│   ├── test_parcours.py         # Onglet Histoire : contenu, validation, route
│   ├── test_profil_avis.py      # Profil : statuts, précisions, avis et accord
│   ├── test_sondages.py         # Sondages : lecture, moyennes, évolutions, projection, routes
│   └── test_chiffrage.py        # Comptes des programmes : soldes, trajectoires, validation
│
├── docs/
│   └── ARBORESCENCE.md          # Ce document
│
├── cache/                       # Créé automatiquement : état de la synchro, copie des données reçues
│
│
├── pytest.ini                   # Configuration des tests
└── README.md                    # Démarrage rapide
```

---

## 2. Principe d'architecture

Trois couches, avec une règle simple : **le calcul est en Python, l'affichage est
en JavaScript, et les chiffres discutables sont en JSON**.

```
   VOUS                 backend/data/*.json        ← modifiable sans savoir coder
    │                            │
    │                            ▼
    │                   backend/*.py               ← tous les calculs
    │                            │  HTTP / JSON
    │                            ▼
    └────────────────►  frontend/app.js            ← uniquement de l'affichage
         navigateur
```

Conséquences pratiques :

- **Changer une note ou une probabilité ne demande aucune compétence en
  programmation** : c'est une ligne dans `candidats.json`.
- Les JSON sont **relus à chaque appel**. Modifiez un fichier, rechargez la page,
  c'est pris en compte. Pas besoin de redémarrer le serveur.
- `app.js` ne calcule jamais une note. S'il affiche un nombre, ce nombre vient de
  Python. Cela évite d'avoir deux versions du même calcul qui divergent.

**Exception assumée :** le texte éditorial de l'onglet Situation (marchés, budget,
émeutes, primaires…) est écrit en dur dans `index.html`, parce que c'est de la
rédaction et non de la donnée. Seuls les quatre chiffres du haut et le graphique
viennent de `contexte.json`. Lors d'une mise à jour d'actualité, il faut donc
toucher **les deux** : voir la recette en section 8.

---

## 3. Les fichiers de données (`backend/data/`)

### `parametres.json`

Les constantes économiques. Les clés commençant par `_` sont des commentaires
ignorés par le code.

| Clé | Rôle |
|---|---|
| `smic_net_mensuel`, `smic_brut_mensuel` | Base du calcul « votre revenu en SMIC » et des chiffrages de hausse du SMIC |
| `prix_carburant_repli` | Prix du gazole utilisé tant qu'aucune collecte n'a réussi (2,21 € au 6 novembre 2026) |
| `consommation_l_100km` | Sert à convertir des kilomètres en litres |
| `tva_normale` | Taux de référence pour calculer une baisse de TVA |
| `seuil_voiture_quotidienne_km` | Au-dessus, le profil est classé « roule beaucoup » |
| `echelle_note_perso` | Amplitude des écarts entre candidats dans l'onglet profil |
| `beta_defaut` | Position initiale du curseur personnel / pays |
| `poids_priorite`, `poids_autre` | Poids donnés aux sujets cochés et aux autres |
| `alpha_profil` | Arbitrage intérêt / faisabilité utilisé dans l'onglet profil |

### `themes.json`

Liste de 6 objets : `id`, `nom`, `poids_defaut` (en %), `justification` (affichée
dans l'onglet Méthode). L'`id` sert de clé dans `scores` chez chaque candidat.

### `contexte.json`

- `date_arrete` : affichée en haut de page.
- `chiffres` : les 4 encadrés du haut (`valeur`, `libelle`, `detail`).
- `dette_pib` : les barres du graphique (`annee`, `valeur`, `prevision`).
- `sources` : ligne de sources sous les chiffres.

### `candidats.json` — le fichier central

Un tableau d'objets. Chaque candidat :

| Champ | Rôle |
|---|---|
| `id` | Identifiant technique, utilisé dans les URL |
| `nom`, `parti`, `couleur` | Affichage (la couleur sert aux barres et aux puces) |
| `remarque` | Ligne d'avertissement en orange (primaire, condamnation, date du plan…). Vide = masquée |
| `ligne` | Résumé en une phrase de la logique du programme |
| `mesures[]` | `titre`, `explication` (le quoi), `pour_vous` (le concret) |
| `lecture_keynes`, `lecture_neo` | Les deux grilles de lecture |
| `friction` | Ce qui bloque : droit, financement, jurisprudence |
| `scores` | Par thème : `[intérêt pour les Français, faisabilité]`, deux notes sur 20 |
| `leviers[]` | Le moteur du profil, décrit ci-dessous |
| `en_bref` | Facultatif. 1 à 4 phrases courtes : l'essentiel du programme, affiché en tête de fiche et dans la comparaison |
| `histoire` | Facultatif. L'onglet Histoire, décrit ci-dessous |
| `liens` | Facultatif. Liens officiels : `{"type", "titre", "url"}`, type parmi `programme`, `pdf`, `campagne`, `parti`, URL en `https://`. Affichés en bas de la fiche programme et dans l'onglet Histoire. Sans lien `programme` ni `pdf`, la page l'indique |

**Anatomie de `histoire` :**

```jsonc
{
  "positionnement": "Généralement classé à … ce que le parti conteste.", // classification la plus courante, contestation signalée
  "parti": ["Fondé en …", "Présidé par …"],      // 2 à 4 phrases courtes sur le parti
  "naissance": "Née le 5 août 1968 à Neuilly-sur-Seine.",
  "reperes": [["2004–2017", "Députée européenne."]],  // frise : paires [date, texte]
  "presidentielles": "Candidate en 2012 (17,90 %, 3e)…"
}
```

Règle de rédaction : **des faits datés et vérifiables, aucun adjectif de
jugement**. Le positionnement reprend la classification la plus courante chez
les politologues et dans la presse ; si le parti la conteste, on l'écrit.

**Anatomie d'un levier :**

```jsonc
{
  "mesure": "TVA à 5,5 % sur les carburants",   // libellé affiché
  "probabilite": 0.15,                          // 0 à 1 : chance d'être réellement appliquée
  "note": "Contraire au droit européen…",       // facultatif, affiché en petit
  "calcul": {"type": "tva_carburant", "taux": 0.055},  // facultatif, chiffrage en €
  "effets": [
    {
      "si": {"voiture": ["quotidienne"]},       // condition
      "points": 3,                              // positif = favorable, négatif = défavorable
      "pourquoi": "Vous roulez beaucoup : …"    // phrase affichée à l'utilisateur
    }
  ]
}
```

**Syntaxe des conditions (`si`)** — les champs disponibles sont définis dans
`profil.CHAMPS` et vérifiés au démarrage :

| Forme | Signification |
|---|---|
| `{}` | S'applique à tout le monde |
| `{"statut": ["retraite", "etudiant"]}` | Le champ vaut l'une de ces valeurs |
| `{"age": [45, 62]}` | 45 ≤ âge < 62 (borne basse incluse, haute exclue) |
| `{"age": [null, 50]}` | âge < 50 (pas de borne basse) |
| `{"carriere_longue": true}` | Booléen |
| `{"statut": ["retraite"], "revenu_net": [null, 1200]}` | Les deux doivent être vraies |

Plusieurs effets d'un même levier peuvent s'appliquer : **leurs points
s'additionnent**.

**Trois types de `calcul`** (liste dans `profil.TYPES_CALCUL`) :

| Type | Paramètres | Ce qui est affiché |
|---|---|---|
| `smic` | `cible_net` **ou** `cible_brut` | Écart entre votre salaire et le nouveau minimum, sur un an |
| `tva_carburant` | `taux` | Kilomètres → litres → économie annuelle au prix du gazole |
| `montant` | `euros_an`, `precision` (facultatif) | **Le montant annoncé par le candidat lui-même**, restitué tel quel avec sa précision. À utiliser quand le gain n'est pas calculable à partir du profil mais que le candidat l'a chiffré (ex. « ≈ 1 000 € par an pour un salarié au SMIC ») |

Le type `montant` est volontairement signalé comme une affirmation du candidat :
l'outil ne prétend pas l'avoir vérifié.

### `programmes.json` — les propositions par thématique

Alimente l'onglet « Les programmes ». Indépendant de `candidats.json`, qui
continue de servir au classement et au profil.

| Clé | Rôle |
|---|---|
| `date_collecte` | Date à laquelle les propositions ont été relevées sur les sources officielles |
| `candidats.<id>.nom`, `parti`, `couleur` | Seulement pour les candidats **hors classement** (absents de `candidats.json`) : ils apparaissent dans l'onglet Programmes, sous « Les autres candidatures », mais pas dans le classement ni le profil. `photo` peut valoir `null` (médaillon aux initiales) et `themes` être vide (« programme pas encore publié ») |
| `themes` | Les 17 thématiques (`id`, `nom`), dans l'ordre d'affichage |
| `candidats.<id>.photo` | `fichier` (chemin dans `frontend/`), `auteur`, `licence`, `source` (page Wikimedia Commons, pour le crédit) |
| `candidats.<id>.sources` | Liens officiels d'où viennent les propositions (`titre`, `url`) |
| `candidats.<id>.note` | Précision affichée sous le programme : périmètre de la collecte, limites |
| `candidats.<id>.themes` | Liste de blocs `{id, propositions}` ; chaque proposition a un `titre` et une `explication` simple, sans jugement ni comparaison |
| `…propositions[].icone` | Nom du pictogramme (clé de `ICONES` dans `app.js`) |
| `…propositions[].probleme`, `pourquoi`, `comment`, `cout`, `juridique`, `but` | Les six rubriques de la fiche détaillée : à quoi elle répond, pourquoi le candidat la propose, comment la mettre en place, combien ça coûte, obstacles juridiques, but final. Facultatives : une rubrique absente n'est pas affichée |

Les textes ont été relevés sur les sites et PDF officiels puis reformulés à la
main : il n'y a pas de collecte automatique à relancer. Les rubriques « coût » et
« juridique » sont une analyse indicative, signalée comme telle sous chaque fiche. Pour mettre à jour,
modifier le JSON. Le site du RN bloque les robots ; ses propositions viennent
d'un recensement tiers qui cite le site du parti.

### `conso.json` — inflation et prix du quotidien (Insee)

| Clé | Rôle |
|---|---|
| `source`, `debut` | Adresse de l'API de l'Insee (sans clé) et premier mois téléchargé |
| `inflation` | Les postes de l'indice des prix (`id`, `nom`, `idbank`) ; `ensemble` est le chiffre affiché en grand |
| `produits` | Prix moyens de vente au détail : `idbank`, `facteur` (conversion vers l'unité affichée), `unite`, `famille`, `icone`, `quantite_type` (quantité par mois dans le panier proposé par défaut) |

Les séries sont téléchargées en même temps que les matières premières et rangées
dans la base PostgreSQL (table `insee`). Les prix de produits courants comme le
lait ou le café ne sont plus publiés par l'Insee depuis 2019 et ne figurent donc pas :
ils viennent des relevés en magasin (`enseignes.json`, ci-dessous).

### `chiffrage.json` et `chiffrage.py` — les comptes des programmes

Pour chaque candidat du classement : `resume`, `sources`, et `postes`, chacun
avec un `libelle`, un `type` (`depense`, `baisse_impots`, `recette`,
`economie`) et trois montants en Md€ par an une fois appliqués (`bas`, `moyen`,
`haut`, avec bas ≤ moyen ≤ haut). La fourchette va en général de l'estimation
indépendante la plus prudente au montant annoncé par le candidat.

Solde = recettes + économies − dépenses − baisses d'impôts, en trois scénarios :
prudent (recettes et économies basses, dépenses hautes), central, favorable.
`reference` décrit la trajectoire sans programme (projet de budget 2027, puis
déficit de 5 % du PIB), le PIB de départ, la croissance nominale (2,7 %), le
taux d'intérêt de la dette supplémentaire (3,5 %) et la montée en charge
(40 % en 2028, 70 % en 2029, 100 % ensuite). Dette(n) = dette(n−1) ÷ (1 + g) +
déficit(n). Route : `/api/chiffrage`. Approximation, pas un chiffrage officiel.

### `instituts.json` et `sondages.py` — l'onglet Sondages

Les sondages viennent de la page Wikipédia qui recense toutes les intentions de
vote publiées pour 2027 (chaque ligne renvoie à la publication de l'institut).
Elle est relue une fois par jour ; `sondages_releve.json` sert tant qu'aucune
collecte n'a réussi. Une hypothèse dont le total est absurde est écartée. Si la
lecture de la page est corrigée, augmenter `VERSION_LECTURE` : les données déjà
en base sont alors remplacées tout de suite. Ifop, Harris Interactive et Elabe sont
les trois instituts qui en publient le plus ; `alias` liste leurs noms dans les
tableaux. Ajouter un institut : un bloc dans `instituts.json` et son logo dans
`frontend/images/instituts/`.

Calculs, par institut et période (1, 6 ou 12 mois) : un sondage testant
plusieurs hypothèses, on affiche la principale (le plus de candidats du
comparateur, puis la liste la plus longue), sans moyenne ; l'évolution compare au dernier sondage antérieur au début de la
période ; la projection prolonge la droite de tendance de la période jusqu'au
premier tour (au moins 3 sondages sur 45 jours, et au plus la moitié du
mouvement déjà observé, dans la limite de 5 points), puis celle des sondages de second tour du duel des deux
premiers (même institut si possible). Routes : `/api/sondages` et
`/api/sondages/{institut}?periode=6m`.

### `sujets.json` — vos avis dans le profil

Les dix préoccupations des Français d'après les sondages de 2026 (Ipsos
« Fractures françaises », baromètre Ipsos, CSA, Ipsos pour le CESE) : pouvoir
d'achat, insécurité, dette, immigration, santé, climat, impôts, retraites,
éducation, emploi. Chaque sujet a une `question`, des `options` rangées d'un
pôle à l'autre, et `positions` : l'option retenue pour chaque candidat du
classement, avec une phrase `pourquoi`. `importances` donne le poids de
« Beaucoup » (3), « Moyennement » (2) et « Un peu » (1).

Calcul : sur un sujet à n options, l'accord vaut 1 − écart / (n − 1). La note
« vos idées » est la moyenne des accords pondérée par l'importance, sur 20. Elle
remplace la note « pays » dès qu'au moins un avis est donné ; sans avis, la note
générale du classement est utilisée. Note finale = β × personnel + (1 − β) × idées.

Le profil accepte aussi `taille_entreprise` (obligatoire pour un chef
d'entreprise : tpe, pme, eti, grande) et `etudes` (obligatoire pour un étudiant
ou un alternant : bts_but, universite, ecole_commerce, ecole_ingenieur,
autre_etudes) ; ces champs sont utilisables dans les conditions des leviers.

### `parcours.json` — l'onglet Histoire

Une entrée par candidat, avec le même identifiant que `programmes.json` (photo
et identité viennent de là). Six rubriques : `parti` (`nom`, `positionnement`,
`histoire` en paires `[date, texte]`, ou `null` pour un candidat sans parti),
`origines` (`naissance`, `famille`, `milieu` en quelques mots, `milieu_detail`),
`formation`, `emplois` et `politique` (paires `[date, texte]`), `presidentielles`,
`actualite` (`date` AAAA-MM-JJ, `date_libelle` facultatif, `texte`, `source`)
et `sources`. Un candidat de `programmes.json` absent d'ici apparaît dans la
galerie avec « Parcours à venir ». Uniquement des faits sourcés ; l'actualité
judiciaire rappelle qu'une enquête ne préjuge pas de la culpabilité.

### `enseignes.json` — le prix selon l'enseigne (Open Prices)

Les sites des enseignes interdisent et bloquent l'aspiration de leurs prix. Les
prix viennent donc d'[Open Prices](https://prices.openfoodfacts.org), la base
ouverte d'Open Food Facts (licence ODbL) : des bénévoles y enregistrent leurs
tickets de caisse et les étiquettes en rayon, avec le magasin.

| Clé | Rôle |
|---|---|
| `fenetre_jours` | Âge maximal des relevés retenus (120 jours) |
| `pages_max` | Pages de 100 relevés lues au plus par produit |
| `releves_fiables` | En dessous de ce nombre de relevés, le prix est affiché en gris |
| `enseignes[]` | `id`, `nom`, `motif` : expression régulière reconnue dans le nom du magasin OpenStreetMap |
| `produits[]` | `id`, `nom`, `famille` (rayon), `icone`, `mesure` (`kg`, `l` ou `piece`) et soit `categorie` (catégorie Open Food Facts des produits à code-barres), soit `vrac` (fruits et légumes vendus au poids ou à la pièce) |

Calcul : relevés en France seulement, hors bio, prix habituel quand le relevé
est une promotion, ramenés au kilo ou au litre d'après le poids du paquet ;
valeurs à plus de 2,5 fois la médiane nationale écartées (erreurs de saisie).
Prix d'une enseigne = médiane de ses relevés ; moyenne = moyenne des enseignes
qui ont au moins un relevé. L'indice « plus ou moins cher » compare chaque
enseigne à la moyenne, sur les produits où elle a au moins trois relevés et où
trois enseignes au moins sont présentes. Collecte une fois par jour en arrière-plan
(table `enseignes` de la base, une ligne par jour, produit et enseigne).
Lidl a très peu de relevés : ses produits sont rarement enregistrés dans Open Food Facts.

Halal : un produit avec `"halal": true` ne garde que les relevés portant le label
halal (ou « halal » dans le nom du produit), `"halal": false` les exclut. Les
produits halal lisent un an de relevés (`"jours": 365`, `"pages": 15`), car ils
sont peu relevés dans les grandes enseignes.

Panier : `/api/panier` accepte trois sortes de lignes. Les produits Insee
(identifiant de `conso.json`) donnent l'inflation personnelle sur un an ; les
produits en magasin (`m:<id>` de `enseignes.json`) ont le prix moyen des
enseignes, ou le prix médian de toute la France s'il y a moins de dix relevés
dans les enseignes, et donnent le coût du panier chez chaque enseigne ; les
produits personnels (`perso`, avec `nom` et `prix`) comptent dans le coût
seulement. La réponse contient `cout_total`, `insee`, `magasin` et `perso`.

### `profils_types.json`

Les 4 boutons préremplis. Chaque entrée : `id`, `nom`, `description` (affichée
sous le nom), et `profil` (un objet identique à ce que le formulaire envoie).

### `matieres.json`

- `change.ticker` : la paire utilisée pour convertir les dollars en euros.
- `yahoo[]` : une entrée par matière première.
  `valeur affichée = cours × facteur`, divisée par EUR/USD si `devise = "USD"`.
  `hausse_defavorable` décide de la couleur : orange si la hausse pèse sur les
  ménages, vert sinon.
- `carburants` : configuration de l'API officielle. `champs: null` déclenche la
  détection automatique des colonnes finissant par `_prix`.

---

### `indicateurs.json`

Les indicateurs mis à jour tout seuls. Un bloc par indicateur :

| Champ | Rôle |
|---|---|
| `id`, `nom`, `unite`, `decimales`, `famille` | Affichage |
| `source` | `bce`, `bce_ecart`, `eurostat` ou `yahoo` |
| `flux`, `cle` (+ `cle_reference`) | Pour la BCE : le flux (`IRS`, `FM`) et la clé de série. `bce_ecart` soustrait `cle_reference` de `cle` |
| `jeu`, `filtres` | Pour Eurostat : le code du jeu de données et les filtres. Ils ne doivent laisser varier que le temps |
| `ticker` | Pour Yahoo Finance |
| `variation` | `points` (défaut, pour un taux) ou `pourcentage` (pour un cours) |
| `observations` | Nombre de points gardés pour la petite courbe (24 par défaut) |
| `hausse_defavorable` | Décide de la couleur : rouge si la hausse est une mauvaise nouvelle |
| `origine`, `explication` | Affichés sous la valeur |

### `debats.json`

`charte` : les règles affichées dans l'onglet. `sujets` : les affirmations.
Chaque sujet a un `id` (ne jamais le réutiliser : les votes y sont rattachés),
un `theme`, une `affirmation`, l'argument le plus courant `pour` et `contre`
(même longueur, même ton) et les `candidats` qui portent une mesure proche.

### `journal.json` et `version.json`

`journal.json` : liste d'entrées `{date, type, titre, detail, candidat?}`, type
parmi `programme`, `candidat`, `contexte`, `outil`. Affichée sur l'accueil
(« Ce qui a changé »).

`version.json` : `{"numero": 12, "date": "…"}`. **À augmenter d'une unité à
chaque modification des données.** C'est ce numéro que les autres installations
comparent pour savoir s'il y a du nouveau (voir `synchro.py`).

## 4. Les modules Python (`backend/`)

### `config.py` — réglages techniques

Pas de fonction, seulement des constantes.

| Constante | Valeur | Rôle |
|---|---|---|
| `DOSSIER_BACKEND`, `RACINE`, `DATA`, `FRONTEND`, `CACHE`, `BASE_PRIX` | chemins | Calculés depuis l'emplacement du fichier : le projet est déplaçable |
| `TTL_HEURES` | 6 | Âge maximal du cache avant de retélécharger |
| `RELANCE_MIN_APRES_ECHEC` | 5 | Minutes d'attente après un échec total, évite de marteler une source en panne |
| `HISTORIQUE_INITIAL` | `"5y"` | Profondeur du premier téléchargement |
| `HISTORIQUE_INCREMENT` | `"1mo"` | Profondeur des mises à jour suivantes |
| `TIMEOUT_HTTP` | 20 | Secondes |
| `POINTS_MAX_GRAPHIQUE` | 400 | Au-delà, la série est allégée avant envoi au navigateur |
| `COLLECTE_AU_DEMARRAGE` | déduit | `P2027_SANS_COLLECTE=1` empêche la collecte au démarrage |

### `donnees.py` — lecture des JSON

| Fonction | Rôle |
|---|---|
| `class ErreurDonnees(Exception)` | Fichier absent ou JSON mal formé. Attrapée par `main.py` qui renvoie un message lisible |
| `charger(nom)` | Lit et parse un fichier de `data/`. En cas de JSON invalide, l'erreur **donne la ligne et la colonne** |
| `themes()`, `candidats()`, `parametres()`, `contexte()`, `profils_types()`, `matieres()` | Raccourcis vers `charger()` |
| `candidat(identifiant)` | Un candidat par son `id`, ou `None` |

> Ces fonctions relisent le fichier **à chaque appel**. C'est ce qui permet de
> modifier un JSON sans redémarrer. Le coût est négligeable à cette échelle.

### `modeles.py` — vocabulaire et validation des requêtes

| Objet | Rôle |
|---|---|
| `OPTIONS` | **Source unique de vérité** des valeurs du formulaire : `statut`, `csp`, `chauffage`, `logement`, `patrimoine`, `zone`. Le formulaire du navigateur est construit à partir d'elle, et les conditions des leviers sont vérifiées contre elle |
| `STATUTS_ACTIFS` | Statuts considérés comme « en activité » |
| `STATUTS_SALARIES` | Statuts qui touchent un salaire (privé + fonction publique) |
| `DemandeClassement` | Corps de `POST /api/classement` : `poids`, `alpha` (0 à 1) |
| `Profil` | Le profil utilisateur. Chaque champ est borné (âge 16-110, revenu ≤ 200 000…) et les champs à choix sont vérifiés contre `OPTIONS` |
| `DemandeProfil` | `profil` + `beta` facultatif |

Ajouter une valeur dans `OPTIONS` la fait apparaître automatiquement dans le
formulaire : aucun changement dans le HTML.

### `notation.py` — la note nationale

| Fonction | Signature | Rôle |
|---|---|---|
| `note_nationale` | `(candidat, poids, alpha, themes) → (note, detail_par_theme)` | Pour chaque thème : `alpha × intérêt + (1−alpha) × faisabilité`, puis moyenne pondérée par les poids. Les poids sont normalisés, donc leur unité n'a aucune importance. Lève `ValueError` si tous les poids sont nuls |
| `classement` | `(poids, alpha) → dict` | Applique `note_nationale` à tous les candidats, trie par note décroissante, renvoie aussi les poids convertis en pourcentages |

### `profil.py` — le moteur de recommandation

La formule complète :

```
impact attendu d'un levier = (somme des points des effets qui correspondent) × probabilité
impact total               = somme des impacts attendus
note personnelle /20       = 10 + echelle_note_perso × impact total     (bornée 0-20)
note finale                = beta × note personnelle + (1 − beta) × note nationale
                             pondérée par les priorités déclarées
```

| Fonction / constante | Signature | Rôle |
|---|---|---|
| `TYPES_CALCUL` | constante | `("smic", "tva_carburant", "montant")`. Partagée avec `validation.py` |
| `CHAMPS` | constante | Les champs utilisables dans un `si`, avec leur type (`num`, `cat`, `bool`) et les valeurs admises. Sert au moteur **et** à la validation |
| `enrichir` | `(profil, params) → dict` | Ajoute les champs calculés : `revenu_smic`, `actif`, `salarie`, `carriere_longue` (premier emploi avant 20 ans), `etudes_longues` (à 23 ans ou plus), `voiture` (`quotidienne`/`occasionnelle`/`non`), `primo_accedant` (locataire de 25 à 45 ans) |
| `correspond` | `(condition, profil_enrichi) → bool` | Évalue un `si`. Toutes les clés doivent être vraies |
| `_euros` | `(n) → str` | Formate en euros avec une espace fine insécable |
| `chiffrer` | `(calcul, e, params, prix_carburant) → dict \| None` | Estimation en euros par an selon le type. `smic` : écart au nouveau minimum, proportionnel si temps partiel, `None` si le salaire est déjà au-dessus. `tva_carburant` : kilomètres → litres → économie. `montant` : restitue le chiffre du candidat avec sa précision. Lève `ValueError` sur un type inconnu |
| `evaluer` | `(candidat, e, params, prix) → (impact, lignes)` | Parcourt les leviers, additionne les points des effets qui correspondent, multiplie par la probabilité. Ignore les leviers à 0 point. Ne chiffre que les leviers favorables. Trie par impact absolu décroissant |
| `poids_depuis_priorites` | `(priorites, themes, params) → dict` | Transforme les cases cochées en poids. Sans priorité : les poids par défaut |
| `recommander` | `(profil, beta=None) → dict` | Orchestration complète. Lève `ValueError` si une priorité est inconnue |

Ce que renvoie `recommander` :

```jsonc
{
  "beta": 0.6,
  "profil_calcule": {            // transparence : ce que le moteur a déduit
    "revenu_en_smic": 1.049,
    "voiture": "quotidienne",
    "prix_carburant_utilise": 2.38,
    "prix_carburant_source": "valeur de repli (parametres.json)"
  },
  "resultats": [ { "nom": …, "note_finale": …, "note_perso": …,
                   "note_priorites": …, "impact_attendu": …, "detail": [ … ] } ],
  "ecart_premier_second": 0.14   // < 0,5 : le frontend refuse de désigner un vainqueur
}
```

### `matieres.py` — les prix

Deux sources, rangées dans la base PostgreSQL (tables `cours`, `pompe`, `meta`).

**Pourquoi les garder ?** Yahoo donne l'historique, mais l'API officielle des
carburants ne donne **que le prix de l'instant**. L'historique à la pompe
n'existe donc que si on le photographie chaque jour. D'où le script `collecte.py`.

| Fonction | Rôle |
|---|---|
| `_meta(cle, valeur=None)` | Lit ou écrit une clé technique (`derniere_maj`, `derniere_tentative`, `erreurs`) |
| `_telecharger_yahoo(ticker, periode)` | Appelle yfinance, renvoie les clôtures indexées par date. Import local : l'appli démarre même si yfinance casse |
| `_champs_carburants(base, jeu)` | Interroge le schéma du jeu de données et repère les colonnes `*_prix`. Évite de coder les noms en dur |
| `_telecharger_pompe(conf)` | Moyenne nationale par carburant. Filtre les valeurs aberrantes et gère les prix publiés en millièmes d'euro |
| `_tickers(conf)` | Liste des tickers à télécharger, en s'assurant que la paire de change y figure |
| `rafraichir(force=False)` | **Ne lève jamais d'exception réseau.** Verrou anti-concurrence, respect du TTL, téléchargement ticker par ticker, mémorisation des échecs par source. Une source en panne n'empêche pas les autres |
| `rafraichir_en_fond(force=False)` | Lance `rafraichir` dans un fil séparé pour ne pas bloquer la réponse HTTP |
| `en_cours()` | Une collecte tourne-t-elle ? Sert à l'indicateur du frontend |
| `_variation(actuel, reference)` | Variation en %, `None` si la référence manque |
| `_valeur_avant(serie, jour)` | Dernière valeur à cette date ou avant (les marchés sont fermés le week-end) |
| `_alleger(serie, decimales)` | Réduit la série à `POINTS_MAX_GRAPHIQUE` points en gardant toujours le dernier |
| `prix_gazole_recent()` | Dernier prix du gazole collecté. **N'accède jamais au réseau** : utilisée par `profil.py` pour les chiffrages |
| `lire(periode)` | Assemble tout : conversion en euros, variations 1 jour / 7 jours / 1 mois / 1 an, min et max, points du graphique, état de la dernière collecte |

### `planification.py` — quand mettre à jour

Une seule règle pour toutes les collectes : **une mise à jour est due si la
dernière réussie date d'avant la dernière échéance passée** (8 h ou 18 h,
`config.HEURES_MAJ`).

| Fonction | Rôle |
|---|---|
| `echeance_precedente(maintenant)` | Dernière heure de mise à jour déjà passée (la veille à 18 h s'il est 7 h) |
| `echeance_suivante(maintenant)` | La prochaine, affichée dans l'interface |
| `est_due(derniere_maj, maintenant)` | Applique la règle. Vrai aussi si rien n'a jamais été collecté |
| `tout_rafraichir()` | Lance en arrière-plan chaque collecte due (indicateurs, prix, données). Ne bloque jamais |
| `demarrer()` | Lance le planificateur : un fil qui appelle `tout_rafraichir()` toutes les dix minutes |

### `indicateurs.py` — les chiffres en direct

Stockage dans la base PostgreSQL, table `indicateurs(id, periode, valeur)`.

| Fonction | Rôle |
|---|---|
| `lire_csv_bce(texte)` | Réponse CSV de la BCE → `[(période, valeur)]` |
| `lire_jsonstat(corps)` | Réponse JSON-stat d'Eurostat → `[(période, valeur)]`. Refuse une réponse où les filtres laissent plusieurs séries |
| `_bce`, `_eurostat`, `_yahoo` | Les trois téléchargements |
| `telecharger(conf)` | Aiguille selon `source` ; calcule l'écart pour `bce_ecart` |
| `rafraichir(force)` | Télécharge tout. Une source en panne n'arrête pas les autres : la dernière valeur connue reste affichée |
| `rafraichir_en_fond(force)` | Idem dans un fil séparé, seulement si la mise à jour est due |
| `lire()` | Pour chaque indicateur : valeur, période, valeur précédente, écart, série courte |
| `python -m backend.indicateurs` | Diagnostic : teste chaque source et affiche OK ou ÉCHEC |

### `synchro.py` — programmes et candidats à jour partout

Les indicateurs sont des chiffres : ils se mettent à jour sans relecture. Un
programme ou une nouvelle candidature demande un jugement : ils sont corrigés
dans le dépôt, et chaque installation vient y chercher la dernière version.

| Fonction | Rôle |
|---|---|
| `_source()` | Clone git : `git fetch` puis lecture des fichiers de la branche distante (fonctionne avec un dépôt privé). Sinon : téléchargement depuis `config.URL_DONNEES` |
| `synchroniser(force)` | Compare `version.json` ; si la version publiée est plus grande, télécharge les fichiers dans un dossier provisoire, les **contrôle avec `valider()`**, puis les installe dans `cache/donnees/` |
| `_controler(dossier)` | Lance `valider()` sur un autre dossier grâce à `donnees.depuis()` |
| `version_active()`, `resume()` | Version servie, origine (`projet` ou `depot`), dernière vérification, dernière erreur |

Garanties : les fichiers de `backend/data` ne sont jamais modifiés ; une
version invalide est refusée et l'ancienne reste en place ; après un
`git pull`, les fichiers du projet reprennent la main (`donnees.dossier_actif()`).

### `debats.py` — débats et rencontres

Tables `positions`, `arguments`, `reactions`, `rencontres`, `inscriptions`,
`signalements` de la base PostgreSQL. Les réactions et les inscriptions sont
supprimées avec leur argument ou leur rencontre (clé étrangère `ON DELETE CASCADE`).
Pas de compte : le navigateur envoie un identifiant aléatoire dans l'en-tête
`X-Participant`, le serveur n'en garde qu'une empreinte.

| Fonction | Rôle |
|---|---|
| `empreinte(con, participant)` | SHA-256 de l'identifiant, avec un sel propre à l'installation |
| `_propre(texte, mini, maxi, quoi, liens)` | Nettoie un texte, contrôle sa longueur, refuse les liens |
| `lister(participant)` | Les affirmations, avec le nombre de participants et la position du visiteur |
| `detail(sujet, participant)` | Un débat. **La répartition et les arguments ne sont renvoyés qu'à ceux qui se sont placés** |
| `se_placer(sujet, participant, position, etape)` | `avant` : une seule fois, ne se réécrit pas. `apres` : modifiable |
| `argumenter(…)` | 20 à 400 caractères, sans lien, 5 par heure au plus |
| `reagir(argument, participant)` | Bascule « m'a fait réfléchir » (pas sur son propre argument) |
| `signaler(cible, id, participant)` | Trois signalements de personnes différentes masquent le contenu |
| `supprimer(cible, id, participant, jeton)` | Par l'auteur, ou par l'administrateur (`P2027_JETON_ADMIN`) |
| `rencontres`, `creer_rencontre`, `inscrire` | Rencontres à venir ; le lieu précis et le lien de visio ne sont renvoyés qu'aux inscrits |
| `Refus` | Exception dont le message est montré tel quel au visiteur |

### `validation.py` — le garde-fou

| Fonction | Rôle |
|---|---|
| `_verifier_condition(condition, ou)` | Vérifie un `si` : champ connu, type correct, valeurs admises. `ou` décrit l'emplacement pour un message précis |
| `_verifier_textes(c, nom)` | Vérifie `liens` (types connus, URL en https), `en_bref` (1 à 4 phrases) et `histoire` (champs texte présents, `reperes` en paires `[date, texte]`), seulement s'ils existent |
| `_verifier_calcul(calc, ou)` | Vérifie un `calcul` : type connu, et paramètres obligatoires présents pour ce type (`cible_net`/`cible_brut`, `taux`, `euros_an`) |
| `valider() → list[str]` | Contrôle tous les JSON : clés obligatoires, identifiants en double, scores dans 0-20, probabilités dans 0-1, calculs, priorités et devises valides. Renvoie la liste des problèmes, vide si tout va bien |

Appelée au démarrage par `main.py` : **le serveur refuse de démarrer sur des
données incohérentes**, avec un message qui pointe le fichier et la ligne fautive.

Utilisable seule : `python -m backend.validation`.

### `collecte.py` — la collecte quotidienne

`main()` force un rafraîchissement, affiche le statut et les échecs éventuels,
renvoie le code de sortie 0 (succès) ou 1 (échec) pour que cron puisse alerter.

### `main.py` — le serveur

| Élément | Rôle |
|---|---|
| `cycle_de_vie(app)` | Au démarrage : valide les JSON (et **arrête tout** si problème), puis lance la première collecte en tâche de fond |
| `_erreur_donnees(...)` | Transforme une `ErreurDonnees` en réponse HTTP 500 lisible |

| Route | Méthode | Renvoie |
|---|---|---|
| `/api/contexte` | GET | Chiffres clés et trajectoire de dette |
| `/api/themes` | GET | Les 6 sujets |
| `/api/candidats` | GET | Tous les candidats **sans les leviers** (allège la réponse) |
| `/api/candidats/{id}` | GET | Un candidat complet, leviers compris. 404 si inconnu |
| `/api/conso` | GET | Inflation (ensemble et par poste) et prix de détail Insee, avec trois ans d'historique |
| `/api/parcours` | GET | Onglet Histoire : parti, origines et milieu social, études, métiers, parcours politique et actualité de chaque candidat (`parcours.json`) |
| `/api/enseignes` | GET | Prix en magasin par enseigne et moyenne, indice par enseigne. Lance la collecte du jour en arrière-plan si besoin (`en_cours`) |
| `/api/panier` | POST | Coût mensuel d'un panier, il y a un an, et inflation personnelle comparée à l'officielle. 422 si produit inconnu ou panier vide |
| `/api/programmes` | GET | Propositions par thématique, photo et sources de chaque candidat (`programmes.json`) |
| `/api/classement` | POST | Classement selon `poids` et `alpha`. 422 si tous les poids sont nuls |
| `/api/profil/options` | GET | `OPTIONS`, la liste des thèmes et `beta_defaut` : de quoi construire le formulaire |
| `/api/profils-types` | GET | Les 4 profils préremplis |
| `/api/profil` | POST | La recommandation personnalisée. 422 si une valeur est invalide |
| `/api/matieres?periode=` | GET | Les prix. `periode` ∈ `1m`, `6m`, `1a`, `5a`. Déclenche une collecte en fond si le cache est vieux |
| `/api/matieres/rafraichir` | POST | Force une collecte immédiate |
| `/` | GET | Le frontend (`StaticFiles`, monté **en dernier** pour ne pas masquer les routes API) |

Documentation interactive générée automatiquement sur `/docs`.

---

## 5. Le frontend (`frontend/`)

### `index.html`

La page contient huit sections, une par entrée de navigation : `#t-accueil`,
`#t-situation`, `#t-programmes`, `#t-histoire`, `#t-classement`, `#t-profil`,
`#t-matieres`, `#t-methode`. Une seule est visible à la fois.

**La navigation** est une barre latérale (`<aside class="barre">`) avec une icône
et un libellé par section. Chaque bouton porte deux libellés : `.long` pour
l'ordinateur (« Le classement ») et `.court` pour la barre du bas sur mobile
(« Notes »). Les icônes sont des symboles SVG déclarés une fois en haut de la
page (`<symbol id="i-…">`) et réutilisés avec `<use href="#i-…">`.

**Sur mobile** (moins de 860 px), la barre latérale devient une barre d'onglets
fixée en bas de l'écran, et un en-tête `.entete-mobile` affiche le nom, un bouton
« Méthode » (la méthode n'a pas de place dans la barre du bas, classe
`.hors-mobile`) et le bouton de thème.

**Le profil** est un formulaire en quatre étapes : quatre `<fieldset class="etape">`
numérotés par `data-etape`, dont un seul est visible, et une liste `#etapes`
qui sert d'indicateur de progression.

**Lisibilité : pas de pavés.** Les textes sont découpés en trois formes
réutilisables :
- `ul.faits` : une liste de phrases courtes, une idée par ligne ;
- `.bloc.essentiel` : « L'essentiel en 30 secondes » en tête de la Situation ;
- `details.approfondir` : un bloc repliable « Pour aller plus loin », fermé par
  défaut, pour le détail qu'on peut sauter.

Règle à garder en modifiant : un paragraphe ne dépasse pas trois lignes ; au-delà,
on le transforme en liste ou on le replie.

**Le texte éditorial** est écrit en dur ici : onglet Situation (marchés,
diagnostic, choc extérieur, contexte politique, deux grilles de lecture) et
onglet Méthode. Les chiffres du haut de l'accueil et le graphique de la dette
viennent de `contexte.json`.

Les nombres suivis de `%` ou `€` sont séparés par une **espace insécable**, pour
qu'un « 4,57 » ne se retrouve pas en fin de ligne et son « % » au début de la
suivante.

### `style.css`

Organisé en dix parties numérotées.

- **Jetons de couleur** dans `:root` : `--fond`, `--surface`, `--encre`,
  `--doux`, `--pale`, `--trait`, `--accent` (bleu outremer `#3157D5`), `--ok`
  (vert), `--alerte` (orange brûlé), `--interet` et `--faisab` pour les deux
  barres de notes. Le thème sombre redéfinit les mêmes jetons, soit selon la
  préférence du système, soit quand `<html data-theme="dark">` est forcé par
  le bouton.
- **Une seule famille de caractères**, Onest, embarquée dans `frontend/polices/`
  pour fonctionner sans connexion (licence libre SIL OFL, voir `OFL.txt`).
- **Règle générale `[hidden] { display: none !important; }`** : l'attribut
  `hidden` l'emporte toujours, même sur un élément dont le style fixe un
  affichage (boutons, blocs). C'est ce qui masque proprement les étapes et les
  vues.
- **Histoire** : `.position` (encadré du positionnement), `.histoire-grille`
  (parti / candidat sur deux colonnes, une seule sur mobile), `ol.reperes`
  (frise verticale à pastilles), `.presidentielles`.
- **Fiches** : `.en-bref` (encadré bleu), `details.mesure-d` (une mesure
  repliable : titre visible, explication au clic).
- **Responsive** à 1100 px (grilles qui passent sur une colonne) et à 860 px
  (barre du bas, formulaire sur une colonne, profils types sans description).
  `prefers-reduced-motion` est respecté.

### `direct.js`

| Fonction | Rôle |
|---|---|
| `verifierEtat()` | Appelle `/api/etat` à l'ouverture, au retour sur l'onglet et toutes les 20 minutes. Tant qu'une mise à jour tourne, repasse toutes les 4 secondes puis recharge les chiffres |
| `afficherFraicheur(e)` | La pastille en bas de la barre : « Chiffres mis à jour il y a 2 h », « Mise à jour en cours… », ou « Programmes mis à jour : recharger » |
| `forcerMiseAJour()` | Clic sur la pastille : `/api/etat/rafraichir` |
| `afficherCompteARebours()` | « Premier tour dans N jours » |
| `libellePeriode(p)` | `2026-10` → octobre 2026, `2026-Q3` → 3e trimestre 2026 |
| `tuileIndicateur(i)`, `petiteCourbe(points, couleur)` | Une tuile : valeur, écart, courbe, source, explication repliée |
| `rendreIndicateurs(d)` | Quatre tuiles sur l'accueil, toutes sur la page Situation |
| `chargerJournal()` | « Ce qui a changé » |
| `indexRecherche()`, `rendreRecherche()`, `ouvrirRecherche()` | Recherche (Ctrl K ou ⌘ K) dans les sections, candidats, mesures, débats, mots du glossaire, indicateurs. Sur téléphone, elle sert aussi de menu |
| `brancherDirect()`, `demarrerDirect()` | Écouteurs, puis premier chargement |

### `debats.js`

| Fonction | Rôle |
|---|---|
| `participant()` | Identifiant aléatoire gardé dans le navigateur |
| `rendreListeDebats()` | Les cartes d'affirmations |
| `ligneHtml(nom, options)` | La ligne à cinq arrêts ; avec `repartition`, elle montre où sont les autres |
| `rendreDebat(s)` | Les trois temps : se placer, lire (le camp d'en face en premier), se replacer |
| `bilanHtml(s)` | « Vous avez bougé d'un cran… », avant et après côte à côte |
| `clicDebat`, `publierArgument` | Toutes les actions d'un débat |
| `rencontreHtml`, `chargerRencontres`, `publierRencontre`, `clicRencontres` | L'onglet « Se rencontrer » |
| `lancerAnimation`, `rendreScene`, `basculerChrono`, `clicScene` | L'écran d'animation : placement, parole chronométrée, replacement, bilan. Tout se passe dans le navigateur, rien n'est envoyé |
| `ouvrirDebats(params)`, `brancherDebats()` | Ouverture de l'onglet (`#debattre?d=smic-1700`, `#debattre?vue=rencontres`) |

### `glossaire.json`

La liste des mots expliqués au survol. Chaque entrée :

```json
{"terme": "Spread", "formes": ["spread", "écart de taux"], "definition": "La différence entre…"}
```

- `terme` : le titre affiché dans la bulle.
- `formes` : les façons dont le mot apparaît dans les textes (sans tenir compte
  des majuscules). La plus longue est cherchée en premier.
- `definition` : une ou deux phrases simples.

Seule la **première occurrence** de chaque terme est soulignée dans chaque zone
(la page Situation, une fiche candidat, une comparaison, la Méthode), pour ne
pas transformer le texte en champ de pointillés. Les titres, boutons, libellés
et légendes ne sont jamais soulignés.

### `polices/`

Les fichiers de la police Onest (`.woff2`, latin et latin étendu, graisses 400 à
700), leur déclaration `onest.css`, et la licence `OFL.txt`.

### `app.js`

Organisé en douze sections numérotées (plus une « 6 bis » pour l'Histoire). **Aucun calcul économique** : chaque note,
chaque montant en euros vient de Python.

**1. Outils**

| Fonction | Rôle |
|---|---|
| `$`, `$$` | Raccourcis de sélection |
| `esc(s)` | Échappe le HTML. Appliqué à **toute** donnée insérée dans la page |
| `nf(v, d)` | Nombre au format français (virgule décimale) |
| `signe(v, d)` | Ajoute `+` ou `−`, `—` si la valeur est absente |
| `dateDe`, `fmtDate`, `fmtDateCourt`, `fmtHeure` | Dates en français. Midi forcé pour éviter les décalages de fuseau |
| `debounce(fn, ms)` | Temporise : évite d'appeler l'API à chaque pixel de curseur |
| `erreurHtml(msg)`, `court(msg)` | Encadré d'erreur ; troncature des messages réseau trop longs |
| `api(chemin, options)` | Appel HTTP centralisé. Traduit une panne de connexion en message actionnable |
| `initiales(nom)` | « Jean-Luc Mélenchon » → « JLM » |
| `texteSur(couleur)` | Choisit un texte blanc ou sombre selon la clarté de la couleur du parti, pour rester lisible |
| `pastille(c, taille)` | La pastille ronde aux initiales et à la couleur du candidat |
| `candidat(id)` | Retrouve un candidat chargé par son identifiant |

**2. Thème**

| Fonction | Rôle |
|---|---|
| `themeEffectif()` | Le thème réellement affiché : celui forcé par le bouton, sinon celui du système |
| `majBoutonsTheme()` | Met à jour l'icône et le libellé des boutons (« Mode sombre » / « Mode clair ») |
| `brancherTheme()` | Bascule au clic, mémorise le choix dans le navigateur (`localStorage`) |

Un petit script en tête de `index.html` applique le thème mémorisé **avant**
l'affichage, pour éviter un flash de la mauvaise couleur au chargement.

**3. Navigation**

| Fonction | Rôle |
|---|---|
| `lireAdresse()` | Lit l'adresse de la page : `#section` ou `#section?cle=valeur&…` |
| `ecrireAdresse(nom, params)` | Met à jour l'adresse sans créer d'entrée d'historique |
| `ouvrir(nom, { params, memoriser })` | Affiche une section, marque l'entrée active (`aria-current`), et selon la section : applique les paramètres des programmes, initialise le profil (éventuellement depuis un lien partagé), charge les prix |
| `brancherNavigation()` | Clics dans la barre, logo vers l'accueil, changement d'adresse à la main |

Adresses reconnues :

| Adresse | Effet |
|---|---|
| `#programmes` | Galerie des portraits |
| `#programmes?c=lfi` | Domaines d'un candidat |
| `#programmes?c=lfi&t=retraites` | Propositions d'un domaine |
| `#programmes?c=lfi&t=retraites&p=1` | Fiche détaillée de la 1re proposition du domaine |
| `#profil?age=52&statut=…&prio=…&beta=60` | Résultat d'un profil (lien partagé) |

**4. Accueil**

| Fonction | Rôle |
|---|---|
| `rendreAccueil()` | Date d'arrêté dans la barre latérale, « Le point » (les quatre chiffres de `contexte.json` présentés en phrases), les sept candidats cliquables, et les trois grandes entrées |

**5. Situation**

| Fonction | Rôle |
|---|---|
| `grapheDette(points)` | Génère le SVG : grille, barres (translucides pour les prévisions), étiquettes. Les couleurs sont des variables CSS, donc le graphique suit le thème |
| `rendreSituation()` | Insère le graphique |

**6. Programmes**

| Fonction | Rôle |
|---|---|
| `rendreGalerie()` | Deux galeries : les sept candidats du classement, puis « Les autres candidatures » (triées par nombre de propositions) |
| `identite(id)`, `carteCandidat(id)`, `portraitImg()` | Nom, parti et couleur depuis `candidats.json` ou, à défaut, depuis `programmes.json` ; carte de la galerie ; photo ou médaillon aux initiales |
| `afficherGalerie()` | Montre la galerie, masque le programme |
| `afficherProgramme(id, themeId, propIndex)` | Trois vues : les domaines du candidat ; les propositions d'un domaine ; la fiche détaillée d'une proposition. Met l'adresse à jour |
| `domainesHtml(prog)` | Une tuile colorée par domaine : pictogramme, nom, nombre de propositions |
| `propositionsHtml(bloc)` | La liste des propositions d'un domaine : pictogramme et titre seulement |
| `detailHtml(bloc, i)` | La fiche d'une proposition : résumé, six rubriques (`RUBRIQUES`), boutons précédente / suivante |
| `ICONES` | La bibliothèque de pictogrammes SVG. Ajouter une entrée pour un nouveau pictogramme |
| `DOMAINES` | Pour chaque domaine : pictogramme et couleur. Ajouter une entrée quand on ajoute une thématique dans `programmes.json` |
| `sourcesHtml(prog)` | Bloc « À la source », date de collecte et crédit de la photo |
| `vignette(c)` | Petite photo ronde utilisée sur l'accueil (section Outils) |
| `brancherProgrammes()` | Remplit la galerie, branche les clics (portrait, retour, domaine, proposition) |
| `appliquerParamsProgrammes(params)` | `?c=…` : domaines ; `&t=…` : propositions du domaine ; `&p=…` : fiche de la proposition (numéro à partir de 1) |

**6 bis. Histoire**

| Fonction | Rôle |
|---|---|
| `brancherHistoire()` | Remplit la rangée de pastilles `#selecteur-histoire` et branche les clics |
| `appliquerParamsHistoire(params)` | Ouvre le candidat demandé par l'adresse (`#histoire?c=lfi`), sinon le premier |
| `choisirHistoire(id, memoriser)` | Construit la fiche : positionnement, « Le parti » (liste), « Le candidat » (naissance, frise des repères, présidentielles), bouton « Voir son programme » qui ouvre l'onglet Programmes sur ce candidat |

**7. Classement**

| Fonction | Rôle |
|---|---|
| `poidsParDefaut()`, `poidsExclusif(id)` | Jeux de poids des boutons de raccourci |
| `rendreCurseurs()`, `appliquerPoids(poids)`, `majEtiquettes()` | Curseurs et pourcentages affichés |
| `recalculerClassement()` | Temporisée à 120 ms. Numérote les requêtes pour **ignorer les réponses arrivées dans le désordre** |
| `rendreClassement(liste)` | Réordonne les lignes existantes plutôt que de les recréer : les barres glissent |

**8. Profil**

| Fonction / constante | Rôle |
|---|---|
| `CLES_PARTAGE` | Correspondance entre les champs du profil et les clés courtes du lien de partage (`revenu_net` → `revenu`…) |
| `initialiserProfil(params)` | Au premier passage, charge les options et les profils types et construit le formulaire. Si l'adresse contient un profil, le remplit et affiche directement le résultat |
| `construireFormulaire(options, types)` | Remplit les listes déroulantes **depuis le serveur**, crée les cases de priorités et les boutons de profils types |
| `afficherEtape(i)` | Affiche l'étape `i` (0 à 3), met à jour l'indicateur de progression et les boutons |
| `erreurEtape()` | Contrôle de l'étape en cours : âge à l'étape 1, revenu à l'étape 2 |
| `suivant()` | Passe à l'étape suivante, ou calcule le résultat à la dernière |
| `limiterPriorites()` | Désactive les cases au-delà de trois |
| `remplirFormulaire(profil, priorites)` | Remplit tous les champs d'un coup |
| `choisirProfilType(id)` | Remplit avec un profil type et affiche directement le résultat |
| `remplirDepuisLien(params)` | Remplit depuis un lien partagé |
| `lireFormulaire()` | Assemble l'objet envoyé à l'API |
| `paramsPartage(profil, beta)` | Construit les paramètres du lien de partage |
| `calculerProfil()`, `envoyerProfil(profil)` | Appelle `POST /api/profil`, affiche le résultat, met l'adresse à jour |
| `brancherResultat(params)` | Boutons « Modifier mes réponses » et « Copier le lien de ce résultat », curseur personnel / pays qui recalcule en direct |
| `rendreResultatProfil(r, params)` | Le verdict. **Si l'écart est inférieur à 0,5 point, affiche « Pas de vainqueur net »** plutôt que de désigner un gagnant fictif. Puis le détail dépliable de chaque candidat, levier par levier |

Le lien de partage contient les réponses **en clair** dans l'adresse ; c'est dit
sous le bouton. Il rouvre le résultat dans l'application, chez toute personne
qui l'a installée. Si le presse-papiers n'est pas accessible, le lien s'affiche
dans un champ à copier.

**9. Prix**

| Fonction | Rôle |
|---|---|
| `brancherMatieres()`, `planifierSondage()`, `chargerMatieres()` | Période des courbes, bouton de mise à jour, relecture toutes les 4 s pendant une collecte |
| `texteStatut(d)` | Phrase d'état : collecte en cours, dernière mise à jour, sources en panne |
| `classeVariation(v, defav)`, `variation(…)` | Orange quand la variation pèse sur le budget des ménages, vert quand elle le soulage |
| `rendreMouvements(d)` | Le bloc « Ce qui a le plus bougé en sept jours » : les trois plus fortes variations, carburants et marchés confondus. Masqué s'il n'y a pas d'historique |
| `rendreMatieres(d)`, `carteSerie(…)` | Cartes à la pompe, puis cartes de marché groupées par famille |
| `geometrie`, `courbeSvg`, `brancherCourbe` | Petites courbes, et lecture de la date et de la valeur au survol ou au toucher |

**10. Méthode** — `rendreMethode()` : le tableau des thèmes.

**11. Glossaire**

| Fonction | Rôle |
|---|---|
| `chargerGlossaire()` | Lit `glossaire.json` et prépare une expression de recherche par terme. Sans fichier, la page fonctionne normalement |
| `appliquerGlossaire(racine)` | Souligne la première occurrence de chaque terme dans une zone, en évitant titres, boutons et légendes (`HORS_GLOSSAIRE`) |
| `montrerBulle(bouton)`, `cacherBulle()` | Affiche la définition sous le mot, ou au-dessus s'il n'y a pas la place |
| `brancherGlossaire()` | Survol, focus clavier, clic (pour le mobile), touche Échap |

Chaque mot souligné est un vrai bouton : il est accessible au clavier, et la
bulle lui est reliée par `aria-describedby`.

**12. Démarrage** — `demarrer()` : branche le thème, la navigation, les prix et
le glossaire, charge en parallèle contexte, thèmes, candidats et glossaire,
remplit toutes les sections, puis ouvre celle demandée par l'adresse (l'accueil
par défaut).

---

## 6. Les tests (`tests/`)

Lancer : `python3 -m pytest`. **47 tests**, aucun ne touche au réseau.

### `test_notation_profil.py` (18 tests)

| Test | Ce qu'il garantit |
|---|---|
| `test_donnees_valides` | Les JSON livrés passent la validation |
| `test_poids_normalises` | L'unité des poids n'influence pas le résultat |
| `test_alpha_extremes` | À alpha = 1 la note vaut exactement l'intérêt, à 0 la faisabilité |
| `test_poids_tous_nuls_refuses` | Pas de division par zéro |
| `test_conditions` | Borne basse incluse, borne haute exclue, conjonction des clés |
| `test_enrichissement` | Les champs déduits (`carriere_longue`, `voiture`, `primo_accedant`…) |
| `test_chiffrage_smic` | Écart au nouveau SMIC, et rien au-dessus de la cible |
| `test_chiffrage_tva_carburant` | Arithmétique et format français, rien sans voiture |
| `test_chiffrage_montant_annonce` | Le montant du candidat est restitué avec sa précision |
| `test_validation_refuse_un_calcul_inconnu` | Un type de calcul inventé est bloqué au démarrage |
| `test_profils_types` (×4) | Pour chaque profil type : tri décroissant, notes dans 0-20 |
| `test_beta_extremes` | À bêta = 1 la note finale vaut la note personnelle, à 0 la note pays |
| `test_priorite_inconnue` | Une priorité qui n'existe pas est refusée |
| `test_validation_controle_les_liens` | Chaque candidat a des liens ; un lien en http ou d'un type inconnu est bloqué |
| `test_validation_controle_l_histoire` | Tous les candidats ont `en_bref` et `histoire` ; une frise mal formée ou un « en bref » vide est bloqué |

### `test_matieres_api.py` (7 tests)

Les sources externes sont remplacées par des données fictives (`monkeypatch`), et
le cache est écrit dans un dossier temporaire.

| Test | Ce qu'il garantit |
|---|---|
| `test_collecte_et_conversion` | Conversion dollar → euro, pas de conversion pour le TTF déjà en euros |
| `test_periode_restreint_la_fenetre` | Un mois affiche moins de points qu'un an |
| `test_cache_recent_evite_un_second_telechargement` | Respect du TTL |
| `test_une_source_en_panne_ne_bloque_pas_les_autres` | **Le plus important** : une panne Yahoo ne vide pas la page |
| `test_periode_inconnue` | Erreur claire |
| `test_api` | Toutes les routes, y compris les codes 404 et 422 attendus |

---

### `test_mises_a_jour.py` (13 tests)

Échéances et règle « est due » ; lecture des formats BCE et Eurostat ; collecte
avec une source en panne ; écart entre deux séries ; synchronisation contre un
vrai dépôt git créé dans un dossier temporaire (installation d'une nouvelle
version, refus de données invalides, retour aux fichiers du projet après un
`git pull`) ; routes `/api/etat`, `/api/journal`, `/api/indicateurs`.

### `test_debats.py` (10 tests)

On ne voit rien avant de se placer ; la première position ne se réécrit pas ;
mesure de ceux qui ont bougé ; arguments (longueur, liens, limite horaire) ;
réactions ; trois signalements masquent ; suppression par l'auteur ou
l'administrateur ; rencontres (lieu réservé aux inscrits, places, dates) ; routes.

### `test_enseignes.py` (6 tests)

Prix ramené au kilo et au litre ; bio écarté, prix habituel retenu pour une
promotion, fruits et légumes au kilo seulement ; reconnaissance des enseignes
(« Super Unic » n'est pas Super U) ; médiane par enseigne, valeur aberrante et
relevé étranger écartés ; collecte, lecture et route `/api/enseignes`, avec et
sans données.

## 7. Les parcours, étape par étape

### A. Démarrage du serveur

```
1.  uvicorn backend.main:app --reload
2.  main.py importe config, donnees, matieres, notation, profil, modeles
3.  cycle_de_vie() → valider()
      ├─ JSON illisible ou incohérent  → liste des problèmes dans la console,
      │                                   le serveur REFUSE de démarrer
      └─ tout va bien                   → « Données valides : 7 candidats. »
4.  Si COLLECTE_AU_DEMARRAGE : rafraichir_en_fond() part dans un fil séparé
5.  Le serveur écoute. La collecte continue en arrière-plan sans bloquer.
```

### B. Ouverture de la page

```
1.  Le navigateur charge index.html. Un petit script applique tout de suite le
    thème mémorisé (clair ou sombre), avant tout affichage.
2.  Chargement de polices/onest.css, style.css, app.js
3.  DOMContentLoaded → demarrer()
4.  Quatre chargements EN PARALLÈLE : /api/contexte, /api/themes, /api/candidats,
    glossaire.json
5.  rendreAccueil()        → le point du moment, les candidats, les trois entrées
    rendreSituation()      → graphique de dette
    brancherProgrammes()   → galerie des portraits
    rendreCurseurs()       → un curseur par thème, puis premier classement
    rendreMethode()        → tableau des thèmes
    appliquerGlossaire()   → mots soulignés dans Situation et Méthode
6.  lireAdresse() → ouvrir() la section demandée (l'accueil par défaut).
    Une adresse #profil?… rouvre directement un résultat partagé.
7.  Le profil et les prix ne chargent rien tant qu'on ne les ouvre pas.
```

### C. L'utilisateur déplace un curseur de pondération

```
1.  Événement « input » → etat.poids mis à jour
2.  majEtiquettes()            → les pourcentages bougent immédiatement
3.  recalculerClassement()     → temporisé 120 ms (un seul appel, pas cinquante)
4.  POST /api/classement { poids, alpha }
5.  notation.classement()
      ├─ pour chaque candidat : note_nationale()
      │     └─ par thème : alpha × intérêt + (1−alpha) × faisabilité
      │        puis moyenne pondérée (poids normalisés)
      └─ tri décroissant
6.  Réponse. Le numéro de requête est comparé : une réponse dépassée est ignorée.
7.  rendreClassement() réordonne les lignes → les barres glissent.
```

### D. L'utilisateur calcule son profil

```
1.  Premier affichage de la section → initialiserProfil()
      GET /api/profil/options   → construit les listes déroulantes
      GET /api/profils-types    → crée les 4 boutons de profils types
2.  Deux chemins :
      a. un profil type        → choisirProfilType() remplit tout et calcule
      b. l'assistant           → quatre étapes (Vous, Revenus et famille,
                                  Logement et trajets, Vos priorités) ;
                                  suivant() contrôle chaque étape (âge, revenu)
      (c. un lien partagé #profil?… → remplirDepuisLien() puis calcul direct)
3.  lireFormulaire() assemble l'objet
4.  POST /api/profil { profil, beta }
5.  Pydantic valide (valeurs connues, bornes respectées) → 422 si non
6.  profil.recommander()
      a. enrichir()               → revenu_smic, voiture, carriere_longue, primo_accedant…
      b. poids_depuis_priorites() → les cases cochées deviennent des poids
      c. prix_gazole_recent()     → dernier prix collecté, sinon valeur de repli
      d. pour chaque candidat :
           evaluer()  → pour chaque levier :
                          points des effets qui correspondent
                          × probabilité d'application
                          (+ chiffrer() si le levier est favorable et a un calcul :
                             smic, tva_carburant ou montant annoncé)
           note_perso  = 10 + echelle × impact total       (bornée 0-20)
           note_prio   = note_nationale(poids des priorités)
           note_finale = beta × perso + (1−beta) × prio
      e. tri + calcul de l'écart entre le 1er et le 2e
7.  rendreResultatProfil() remplace l'assistant ; l'adresse devient #profil?…
      écart < 0,5 → « Pas de vainqueur net »
      sinon       → « X arrive en tête » + les deux mesures les plus favorables
      puis le détail dépliable : chaque levier, ses points, sa probabilité,
      la phrase d'explication, et le chiffrage en euros s'il existe.
8.  Depuis le résultat : curseur personnel / pays (recalcul en direct),
    « Modifier mes réponses » (retour à l'étape 1, réponses conservées),
    « Copier le lien de ce résultat ».
```

### E. Collecte des prix

```
Déclencheurs : démarrage du serveur, ouverture de la page des prix (si le cache
a plus de 6 h), clic sur « Mettre à jour maintenant », ou cron quotidien.

1.  rafraichir_en_fond() → fil séparé, la page ne se bloque pas
2.  rafraichir()
      ├─ verrou : une collecte à la fois
      ├─ si non forcée et cache < 6 h            → « cache_recent », on s'arrête
      ├─ si échec il y a moins de 5 minutes      → « attente_apres_echec »
      ├─ pour chaque ticker :
      │     moins de 20 lignes en base → 5 ans d'historique
      │     sinon                      → le dernier mois seulement
      │     échec → mémorisé, ON CONTINUE AVEC LES AUTRES
      └─ prix à la pompe : moyenne nationale, une photo datée du jour
3.  Écriture dans PostgreSQL (INSERT … ON CONFLICT DO UPDATE : rejouer est sans risque)
4.  Le frontend interroge /api/matieres toutes les 4 s tant que en_cours = true
5.  lire(periode)
      ├─ conversion dollar → euro au taux du même jour
      ├─ variations 1 j / 1 mois / 1 an, min et max sur la période
      └─ allègement à 400 points maximum
6.  Affichage. Une source absente garde sa carte, avec le motif et le texte
    d'impact : la page reste lisible même hors connexion.
```

---

### F. Une mise à jour automatique

1. Au démarrage, `planification.demarrer()` lance un fil qui se réveille toutes
   les dix minutes.
2. À chaque réveil, et à chaque ouverture de la page (`/api/etat`),
   `tout_rafraichir()` demande à chaque collecte si elle est due.
3. Indicateurs et prix : téléchargement, enregistrement dans la base PostgreSQL.
4. Données : `synchro.synchroniser()` compare les numéros de version ; s'il y a
   du nouveau, télécharge, contrôle, installe dans `cache/donnees/`, puis
   `editorial.preparer()` l'importe dans la base.
5. La page, qui interroge `/api/etat` toutes les 4 secondes pendant la mise à
   jour, recharge les tuiles. Si les programmes ont changé, la pastille propose
   de recharger la page.

### G. Un débat

1. `GET /api/debats` : les affirmations. Rien sur les positions des autres.
2. Clic sur un arrêt de la ligne : `POST /api/debats/{id}/position` (`avant`).
3. La réponse contient alors la répartition et les arguments. La page affiche
   en premier le camp opposé à la position choisie.
4. Argument : `POST /api/debats/{id}/arguments`. Réaction :
   `POST /api/arguments/{id}/reflechir`.
5. Replacement : `POST …/position` (`apres`). Le bilan compare les deux.

## 8. Recettes de modification

### Mettre à jour l'actualité (la recette la plus fréquente)

C'est ce qui a été fait le 28 octobre puis le 8 novembre 2026. Dans l'ordre :

1. **`contexte.json`** : `date_arrete`, les 4 `chiffres`, la ligne `sources`.
2. **`parametres.json`** : `prix_carburant_repli` (prix moyen du gazole du jour),
   et le SMIC s'il a été revalorisé (au 1er janvier, ou en cours d'année si
   l'inflation dépasse 2 %).
3. **`candidats.json`** : pour chaque candidat dont le programme a bougé, mettre à
   jour `remarque`, `mesures`, `friction`, puis les `leviers` concernés. Ne
   toucher aux `scores` que si le programme a réellement changé, et le noter dans
   le journal ci-dessous.
4. **`themes.json`** : les justifications, si la hiérarchie des préoccupations a bougé.
5. **`matieres.json`** : les textes d'impact qui citent des chiffres (hausse du
   gazole sur un an, niveau du Brent).
6. **`index.html`** : le premier bloc de l'onglet Situation, le contexte politique,
   la note « Les autres candidatures » et la liste « Les programmes bougent ».
7. `python3 -m backend.validation`, puis `python3 -m pytest`.
8. Ajouter une ligne au journal (section 9).

### Ajouter un candidat

1. Copier un bloc entier de `backend/data/candidats.json`.
2. Changer `id`, `nom`, `parti`, `couleur`, `ligne`, `mesures`, les deux lectures
   et `friction`.
3. Renseigner `scores` pour **les six thèmes** (sinon la validation refuse).
4. Écrire les `leviers`. Commencer par deux ou trois, ajouter ensuite.
5. `python -m backend.validation` pour vérifier, puis recharger la page.

### Retirer un candidat (après une primaire, un retrait…)

Supprimer son bloc dans `candidats.json`. Rien d'autre à faire : le classement,
le profil et les puces s'adaptent. Penser à le mentionner dans la note
« Les autres candidatures » de `index.html`.

### Changer une note ou une probabilité

Une ligne dans `candidats.json`. Rechargez la page : c'est pris en compte.
Les probabilités sont le vrai levier de réglage — elles traduisent « cette mesure
a-t-elle une chance d'exister un jour ».

### Chiffrer une mesure que le candidat a lui-même chiffrée

Ajouter au levier :

```json
"calcul": {"type": "montant", "euros_an": 1000, "precision": "selon le candidat, pour un salarié au SMIC"}
```

La précision est importante : elle dit à l'utilisateur d'où vient le chiffre et
pour qui il est valable.

### Ajouter un thème

1. Une entrée dans `themes.json` (`id`, `nom`, `poids_defaut`, `justification`).
2. Ajouter ce même `id` dans le `scores` de **chaque** candidat.
3. La validation vous dira précisément qui manque.

### Ajouter une matière première

Copier un bloc de `matieres.json`, changer le ticker Yahoo, le `facteur` de
conversion et le texte d'impact. Une nouvelle `famille` crée automatiquement une
nouvelle section dans la page.

### Ajouter un champ au formulaire de profil

1. `modeles.py` : ajouter le champ à `OPTIONS` (pour un choix) et à la classe `Profil`.
2. `profil.py` : l'ajouter à `CHAMPS` avec son type.
3. `index.html` : un `<div class="champ">` avec `id="f-<nom>"` et `name="<nom>"`,
   dans l'étape (`<fieldset class="etape">`) qui lui correspond. Pour une liste
   déroulante, `app.js` la remplit toute seule.
4. `app.js` : l'ajouter à `lireFormulaire()` et à `CLES_PARTAGE` pour qu'il
   passe dans le lien de partage.
5. Utilisable immédiatement dans les `si` des leviers.

### Ajouter ou mettre à jour un lien officiel

Dans `candidats.json`, champ `liens` du candidat, ajouter
`{"type": "programme", "titre": "…", "url": "https://…"}`. Types : `programme`
(page web), `pdf`, `campagne`, `parti`. Le serveur refuse une URL qui ne
commence pas par `https://`. Vérifier que le lien vient bien du site officiel.

### Publier une mise à jour des programmes (reçue partout automatiquement)

1. Modifier `candidats.json` (ou `contexte.json`, `debats.json`…).
2. Ajouter une entrée en tête de `journal.json`.
3. **Augmenter `numero` de 1 dans `version.json`.**
4. `python -m backend.validation`, puis commit et push.

Toutes les installations la récupèrent à la prochaine échéance (8 h ou 18 h) ou
à la prochaine ouverture de la page. Sans l'étape 3, rien ne se propage.

### Ajouter un indicateur en direct

Copier un bloc de `indicateurs.json`, changer la source, puis vérifier :
`python -m backend.indicateurs`.

### Ajouter une affirmation à débattre

Ajouter un bloc dans `debats.json` : une phrase tranchée, et l'argument le plus
courant de chaque camp, de même longueur. Puis publier comme ci-dessus.

### Mettre en ligne (pour débattre à plusieurs)

Sur un ordinateur personnel, chacun est seul dans son installation. Pour que
des gens se rencontrent, il faut un serveur commun : le `Dockerfile` à la racine
suffit pour la plupart des hébergeurs. Définir `P2027_JETON_ADMIN` pour pouvoir
supprimer un contenu (`DELETE /api/arguments/{id}` avec l'en-tête `X-Admin`).

### Ajouter un mot au glossaire

Une entrée dans `frontend/glossaire.json` :

```json
{"terme": "Dette publique", "formes": ["dette publique"], "definition": "Ce que l'État, les collectivités et la Sécurité sociale doivent à leurs prêteurs."}
```

Rechargez la page : la première occurrence du mot est soulignée dans chaque
section. Mettez dans `formes` toutes les façons dont il apparaît dans les textes.

### Changer les couleurs ou la police

Tout passe par les jetons en haut de `frontend/style.css` (`--accent`,
`--fond`…), une fois pour le thème clair et une fois pour le sombre. Pour la
police, remplacer les fichiers de `frontend/polices/` et `onest.css`, puis la
variable `--police`.

### Ajouter un nouveau type de calcul

1. `profil.py` : ajouter le nom à `TYPES_CALCUL` et une branche dans `chiffrer()`.
2. `validation.py` : vérifier ses paramètres obligatoires dans `_verifier_calcul()`.
3. Un test dans `test_notation_profil.py`.

### Automatiser la collecte quotidienne (macOS)

```bash
crontab -e
# Tous les jours à 7 h 30 :
30 7 * * * cd /chemin/vers/presidentielle2027 && /usr/bin/python3 -m backend.collecte >> cache/collecte.log 2>&1
```

Sur un Mac qui dort à cette heure-là, `launchd` est plus fiable que `cron` :
il rattrape les exécutions manquées au réveil.

### En cas de problème

| Symptôme | Cause probable |
|---|---|
| Le serveur refuse de démarrer | JSON incohérent. Le message donne le fichier et la ligne |
| « Impossible de joindre le serveur » | Vous avez ouvert `index.html` directement. Passez par `http://127.0.0.1:8000` |
| Cartes « Données indisponibles » | Pas de connexion, ou Yahoo bloque. Le motif est affiché sur la carte |
| Prix à la pompe sans courbe | Normal au début : l'historique se construit un jour à la fois |
| Historique incohérent | Vider les tables concernées (`TRUNCATE cours, pompe;`) et relancer une collecte |

---

## 9. Journal des mises à jour de données

Chaque mise à jour d'actualité ajoute une entrée ici, avec ce qui a changé dans
les **notes** (le reste — textes, chiffres de contexte — n'a pas besoin d'être
tracé ligne à ligne).

### 17 novembre 2026 (nuit, suite) — un panier ouvert

Le panier accepte les produits relevés en magasin (35 produits, dont pâtes, riz,
lentilles, semoule, thon, volaille, bœuf et saucisses, halal ou non) et des
produits personnels ; il indique son coût total et son coût selon l'enseigne.
L'inflation personnelle reste calculée sur les produits suivis par l'Insee.
Version des données : 8.

### 17 novembre 2026 (nuit) — les comptes des programmes

Dans l'onglet Programmes : sur la fiche de chacun des sept principaux candidats,
recettes et dépenses approximatives (fourchette basse, centrale, haute), solde en
trois scénarios, et projection du déficit et de la dette jusqu'en 2032 ; sur la
galerie, la comparaison des sept programmes. Nouveaux `backend/chiffrage.py`,
`chiffrage.json`, `frontend/comptes.js`, `tests/test_chiffrage.py`. Version des
données : 7.

### 17 novembre 2026 (soir) — onglet Les sondages

Nouvel onglet : un sous-onglet par institut (Ifop, Harris Interactive, Elabe,
avec leur logo issu de Wikimedia Commons), périodes 1, 6 et 12 mois, classement,
plus fortes hausses et baisses, courbes, et projection jusqu'au premier puis au
second tour. Nouveaux `backend/sondages.py`, `instituts.json`,
`sondages_releve.json`, `frontend/sondages.js`, `tests/test_sondages.py`.
Version des données : 6.

### 17 novembre 2026 (fin) — Mon profil : statuts et avis

**Profil.** Nouveaux statuts « Alternant ou apprenti » et « Auto-entrepreneur » ;
taille de l'entreprise pour les chefs d'entreprise, type d'études pour les
étudiants et alternants. Les priorités sont remplacées par vos avis sur dix
sujets (`sujets.json`), comparés à la position de chaque candidat. Deux profils
types ajoutés (Léa, alternante ; Karim, auto-entrepreneur).

**Leviers.** Effets différenciés selon la taille de l'entreprise (impôts de
production, SMIC, aides) ; nouvelles mesures : chèque-formation des apprentis,
pas d'impôt avant 30 ans (RN), gratuité de l'université (LFI), « Auto-TPE » et
« test PME » (Renaissance), capital formation (PS), impôts des grandes
entreprises et universités (Écologistes), apprentissage et épargne retraite
(Horizons). Version des données : 5.

**Correctif.** La classe `.ligne` de l'onglet Débattre barrait le titre des
mesures dans le résultat du profil ; renommée `.raison` côté profil.

### 17 novembre 2026 (suite) — onglet Histoire refait

**Front.** Comme l'onglet Programmes : galerie de portraits, puis six tuiles par
candidat (son parti, d'où il vient, ses études, ses métiers, son parcours
politique, l'actualité), puis le détail de chaque rubrique avec précédente et
suivante. Adresse `#histoire?c=rn&r=origines`.

**Données.** Nouveau `parcours.json` pour les sept principaux candidats, avec le
milieu social d'origine et l'actualité de novembre 2026 sourcée. Route
`/api/parcours`, contrôle au démarrage, `tests/test_parcours.py` (3 tests).
Version des données : 3. Puis les 21 autres candidatures (version 4) : quand
aucune source fiable n'existe, la rubrique affiche « Pas d'information vérifiée »
au lieu d'être complétée au hasard.

### 17 novembre 2026 — le prix selon l'enseigne, panier réparé

**Correctif.** L'inflation et « Mon panier » restaient sur « Chargement… » :
le branchement des curseurs de lecture des marchés visait toutes les courbes de
la page, y compris celle de l'inflation encore vide, et plantait avant de
charger les données de l'Insee. Il ne vise plus que ses propres courbes, et
`brancherCourbe` ignore une courbe sans données et ne cumule plus les écouteurs.

**Nouveau.** Bloc « Le prix selon l'enseigne » : 26 produits (épicerie, crèmerie,
boissons, fruits et légumes) chez E.Leclerc, Carrefour, Intermarché, Super U,
Lidl et Auchan, au kilo ou au litre, avec la moyenne, l'enseigne la moins chère
en vert et un classement « plus ou moins cher que la moyenne ». Source :
Open Prices. Nouveaux `backend/enseignes.py`, `enseignes.json`, route
`/api/enseignes`, `tests/test_enseignes.py` (6 tests).

### 16 novembre 2026 (soir) — onglet Les prix

**Front.** Bande défilante façon bourse (prix du quotidien sur un an, pompe sur
30 jours, pétrole, gaz et blé), bloc inflation (chiffre du mois, courbe sur trois
ans, barres par poste), « Mon panier » (l'utilisateur compose ses achats du mois,
enregistrés dans le navigateur ; le calcul est fait par `/api/panier`), cartes
des prix du quotidien filtrables par famille. Les matières premières passent en
fin de page, sous « Les marchés mondiaux ».

**Données.** Nouveau `conso.json` : 11 postes d'inflation et 43 produits suivis
par l'Insee, mis à jour automatiquement (octobre 2026 : inflation 3,4 %).

### 16 novembre 2026 (fin) — jusqu'à 100 propositions par candidat

**Données.** `programmes.json` passe à environ 1 750 propositions : jusqu'à 100 par
candidat, ou toutes celles publiées quand il y en a moins. Les propositions
ajoutées ont un titre, une explication et un pictogramme ; seules les premières
de chaque candidat ont la fiche détaillée en six rubriques. Une proposition sans
fiche ouvre une page avec son explication seule.

### 16 novembre 2026 (suite) — toutes les candidatures

**Données.** 21 candidatures ajoutées à l'onglet Programmes, hors classement :
Zemmour, Dupont-Aignan, Roussel, Ruffin, Bertrand, Lisnard, Villepin, Asselineau,
Philippot, Branco, Mikolajczak, Kazib, Arthaud, Labib, Batho, Polony, Cazeneuve,
Bouamrane, Dubuisson, et sans programme publié Riner et Becht. 170 propositions
(les principales de chaque candidat, au plus douze), relevées à partir du
recensement de Votons 2027 qui cite les sources officielles, avec les mêmes
fiches détaillées. Pour Zemmour (programme européen 2024) et Roussel (programme
2022), le texte de référence est ancien : c'est indiqué sous leur programme.

### 16 novembre 2026 — onglet Programmes par portraits et thématiques

**Front.** L'onglet « Les programmes » devient une galerie de portraits ; un clic
ouvre les domaines du candidat (une tuile colorée et illustrée par domaine), un
clic sur un domaine affiche ses propositions (pictogramme et titre), et un clic
sur une proposition ouvre sa fiche détaillée : à quoi elle répond, pourquoi le
candidat la propose, comment la mettre en place, coût, obstacles juridiques, but. La comparaison de deux candidats, les notes et les deux
lectures économiques sont retirées de cet onglet (le classement et le profil
sont inchangés).

**Données.** Nouveau `programmes.json` : 563 propositions en 17 thématiques,
relevées sur les sites et PDF officiels (L'Avenir en commun, programme
d'Édouard Philippe, chantiers de Gabriel Attal, livrets LR, Acte I de Place
publique, programme des Écologistes ; RN via un recensement tiers). Portraits
dans `frontend/images/candidats/`, issus de Wikimedia Commons, crédités sous
chaque programme. Nouvelle route `/api/programmes`, contrôlée au démarrage.

### 15 novembre 2026 — version 3

**Mises à jour automatiques.** Deux fois par jour (8 h, 18 h) et à l'ouverture
de la page : indicateurs (BCE, Eurostat, Yahoo), prix, et dernière version des
programmes et candidats publiée dans le dépôt.

**Débattre.** Nouvel onglet : se placer sur une affirmation, lire le camp d'en
face, se replacer ; proposer ou rejoindre une rencontre, en vrai ou en ligne ;
animer un débat autour d'une table.

**Interface.** Titres en Bricolage Grotesque, candidats présentés comme sur des
panneaux électoraux (ordre tiré au sort), accueil en direct, recherche.

**Notes.** Aucune note ni aucun levier modifié.

### 8 novembre 2026 (soir, fin) — liens officiels

Ajout des liens vers les sites des partis, des campagnes et les programmes ou
PDF publiés (champ `liens`). Le Pen et Attal : pas de programme complet repéré
en ligne à cette date, seul le site du parti est indiqué. À compléter dès qu'ils
publient.

### 8 novembre 2026 (soir, suite) — onglet Histoire et textes allégés

**Nouveau.** Onglet « Histoire » : pour chaque candidat, le positionnement
généralement retenu (contestation signalée quand il y en a), quelques faits sur
le parti, une frise de la carrière, les présidentielles précédentes. Données
dans `candidats.json` (champ `histoire`), contrôlées au démarrage.

**Lisibilité.** Chaque fiche commence par trois lignes « En bref » ; les mesures
se déplient une par une ; « Ce qui coince » et « Deux lectures » sont repliés.
Situation et Méthode réécrites en listes courtes avec le détail replié.

**Notes.** Aucune note ni aucun levier modifié.

### 8 novembre 2026 (soir) — nouvelle interface

**Front.** Refonte complète en direction « appli guidée » : barre de navigation
verticale (barre d'onglets en bas sur mobile), page d'accueil avec trois entrées
et le point du moment, comparaison de deux candidats côte à côte, profil en
quatre étapes, lien de partage d'un résultat, glossaire au survol
(`glossaire.json`, 22 termes), bascule clair / sombre mémorisée, bloc « Ce qui a
le plus bougé en sept jours » sur la page des prix. Police Onest embarquée.

**Back.** Une seule addition : la variation sur sept jours (`var_7j`) des cours
mondiaux dans `matieres.lire()`, testée. Aucune donnée ni aucune note modifiée.

### 8 novembre 2026

**Contexte.** PIB du troisième trimestre à −0,1 % (première estimation Insee du
30 octobre), acquis de croissance 2026 ramené à 0,2 %. Inflation à 3,4 % en
octobre (estimation provisoire). BCE : taux de dépôt inchangé à 2,5 % le
29 octobre, Christine Lagarde annonce son départ au 7 février 2027. OAT 10 ans
redescendue à 4,76 % le 6 novembre après le pic de 5,14 % du 22 octobre. Partie
« recettes » du budget 2027 rejetée à l'unanimité (458 voix contre 0) le
4 novembre ; texte transmis au Sénat, ordonnance possible au 17 décembre à
minuit. Gazole à environ 2,21 €/L le 6 novembre (2,38 € fin octobre) : valeur de
repli mise à jour dans `parametres.json`.

Chiffres clés du haut de page : le spread avec l'Allemagne (160 pb au
21 octobre) est remplacé par le PIB du troisième trimestre, faute de valeur
récente fiable ; l'inflation passe de septembre (3,1 %) à octobre (3,4 %).

**Candidats.**
- *Mélenchon* : nouvelle version de « L'Avenir en commun » publiée le 6 novembre
  et présentée au Bourget le 7. SMIC porté de 1 600 à 1 700 € net (chiffrage
  `smic` mis à jour, probabilité 0,55 → 0,5), point d'indice et APL +10 %,
  garantie d'autonomie à 1 337 €, révision des traités pour la BCE, impôt à
  14 tranches, héritage plafonné à 12 M€, sortie progressive du nucléaire.
  Mesures, lectures et friction réécrites ; trois leviers ajoutés (point
  d'indice, APL, garantie d'autonomie) et seuils du levier SMIC décalés
  (1,08/1,35 SMIC → 1,15/1,4).
  Notes : pouvoir d'achat [16, 5] → [17, 4] (gain plus élevé, hausse de 15 %
  d'un coup plus difficile à tenir) ; industrie et énergie [14, 8] → [13, 7]
  (abandon du nouveau nucléaire en plein choc énergétique, sans chiffrage).
- Autres candidats : inchangés.

**Effet.** Mélenchon passe de 9,6 à 9,5 au classement national par défaut et
reste dernier. Pour le profil type Karine, le gain chiffré de la hausse du SMIC
passe d'environ 600 à 1 800 € par an.

### 28 octobre 2026

**Contexte.** OAT 10 ans au-dessus de 5 % (5,14 % le 22 octobre, plus haut depuis
2002), spread avec le Bund à 160 pb, la France emprunte ~40 pb plus cher que
l'Italie. Moody's maintient Aa3 perspective négative le 23 octobre, sous condition
de budget. Inflation 3,1 % en septembre (énergie +21,3 %, gazole +44,1 %).
Manifestations du 17 octobre (550 000 à 600 000 personnes, violences dans une
vingtaine de villes). Budget 2027 détricoté à l'Assemblée, première partie du
PLFSS rejetée. Brent au-dessus de 110 $. Gazole à 2,378 €/L. Premier tour fixé au
18 avril 2027.

**Candidats.**
- *Le Pen* : contre-budget publié le 6 octobre (125 mesures, déficit 3,7 % en 2027),
  contre-expertise de l'Institut de l'Entreprise intégrée à la friction et au
  levier « écart de financement » (probabilité 0,5 → 0,55). Calendrier de la
  cassation ajouté. Notes inchangées.
- *Philippe* : programme du 8 octobre intégré (retraite 65 ans et 45 annuités,
  250 000 postes, heures supplémentaires exonérées, réduction d'impôt familles,
  allocation familiale unique, PTZ). Six leviers ajoutés (la fonction publique, auparavant
  incluse dans l'assainissement, a désormais son propre levier).
  Notes : pouvoir d'achat [7, 14] → [9, 13] ; finances publiques [16, 15] → [16, 14] ;
  retraites [10, 12] → [8, 10].
- *Retailleau* : plan du 12 octobre intégré (197 Md€ d'ici 2032, 400 000 postes au
  lieu de 250 000-300 000, 51 Md€ rendus). Deux leviers ajoutés (42 Md€ sur les retraites,
  impôts de production) et « fin de la surtaxation du travail » remplacé par « 21 Md€ rendus aux ménages ».
  Notes : pouvoir d'achat [10, 9] → [11, 9] ; finances publiques [16, 8] → [17, 8] ;
  retraites [11, 14] → [10, 13] ; industrie [11, 11] → [12, 11].
- *Attal* : plan IA/quantique de 200 Md€ et « Constitution du travail » intégrés.
  Deux leviers ajoutés, écart de financement 0,2 → 0,3.
  Notes : finances publiques [12, 9] → [11, 9] ; industrie [12, 11] → [13, 10].
- *Glucksmann* : désigné le 11 octobre (66 %), candidat commun PS-Place
  publique-GRS. Notes inchangées.
- *Tondelier* : primaire unitaire enterrée, vote des adhérents écologistes du 10 au
  13 décembre, conditions de retrait du 26 octobre. Notes inchangées.
- *Mélenchon* : remarque mise à jour. Notes inchangées.

**Code.** Nouveau type de calcul `montant` (montant annoncé par le candidat),
validation des paramètres de chaque type de calcul, deux tests ajoutés (22 au
total), espaces insécables devant `%` et `€` dans le texte éditorial.

### 26 septembre 2026

Version initiale de l'architecture séparée (backend Python, frontend HTML/JS).
