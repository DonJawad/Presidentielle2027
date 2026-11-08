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
│   ├── donnees.py               # Lecture des JSON + erreur dédiée
│   ├── modeles.py               # Valeurs possibles du formulaire + validation des requêtes
│   ├── notation.py              # Note nationale sur 20 et classement
│   ├── profil.py                # Moteur de recommandation personnalisée
│   ├── matieres.py              # Collecte et lecture des prix (Yahoo + pompe)
│   ├── validation.py            # Contrôle de cohérence des JSON au démarrage
│   ├── collecte.py              # Script de collecte quotidienne (cron)
│   ├── main.py                  # Serveur FastAPI, définition des routes
│   │
│   └── data/                    # ← LES FICHIERS QUE VOUS MODIFIEREZ LE PLUS
│       ├── parametres.json      # SMIC, TVA, prix de repli du gazole, échelles
│       ├── themes.json          # Les 6 sujets et leur poids par défaut
│       ├── contexte.json        # Chiffres clés + trajectoire de dette
│       ├── candidats.json       # Candidats, mesures, notes, leviers  (le plus gros)
│       ├── profils_types.json   # Les 4 profils préremplis
│       └── matieres.json        # Tickers Yahoo, conversions, textes d'impact
│
├── frontend/                    # Tout l'affichage. Aucun calcul économique.
│   ├── index.html               # Structure des 6 onglets + texte éditorial
│   ├── style.css                # Identité visuelle, mode sombre, mobile
│   └── app.js                   # Interactions, appels à l'API, graphiques SVG
│
├── tests/
│   ├── test_notation_profil.py  # Notation, conditions, chiffrages, profils, validation
│   └── test_matieres_api.py     # Collecte hors-ligne + routes de l'API
│
├── docs/
│   └── ARBORESCENCE.md          # Ce document
│
├── cache/                       # Créé automatiquement
│   └── prix.sqlite              # Historique des prix. Supprimable sans risque.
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

Deux sources, un cache SQLite dans `cache/prix.sqlite` (trois tables : `cours`,
`pompe`, `meta`).

**Pourquoi un cache ?** Yahoo donne l'historique, mais l'API officielle des
carburants ne donne **que le prix de l'instant**. L'historique à la pompe
n'existe donc que si on le photographie chaque jour. D'où le script `collecte.py`.

| Fonction | Rôle |
|---|---|
| `_connexion()` | Ouvre SQLite et crée les tables si besoin |
| `_meta(con, cle, valeur=None)` | Lit ou écrit une clé technique (`derniere_maj`, `derniere_tentative`, `erreurs`) |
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
| `lire(periode)` | Assemble tout : conversion en euros, variations 1 jour / 1 mois / 1 an, min et max, points du graphique, état de la dernière collecte |

### `validation.py` — le garde-fou

| Fonction | Rôle |
|---|---|
| `_verifier_condition(condition, ou)` | Vérifie un `si` : champ connu, type correct, valeurs admises. `ou` décrit l'emplacement pour un message précis |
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

Six sections `role="tabpanel"` (`#t-situation`, `#t-programmes`, `#t-classement`,
`#t-profil`, `#t-matieres`, `#t-methode`), une barre d'onglets collante, et les
points d'ancrage que `app.js` remplit.

Le **texte éditorial** est écrit en dur ici. L'onglet Situation est organisé en
cinq blocs, dans cet ordre : *Octobre : les marchés ont décroché* →
*Le diagnostic intérieur* → *Le choc extérieur* → *Le contexte politique* →
*Deux façons de lire la même crise*. Le premier bloc change à chaque mise à jour
d'actualité ; les deux grilles de lecture sont stables.

Les nombres suivis de `%` ou `€` sont séparés par une **espace insécable** pour
éviter qu'un « 4,57 » se retrouve en fin de ligne et son « % » au début de la
suivante.

### `style.css`

- Variables CSS dans `:root`, redéfinies pour le mode sombre (préférence système,
  ou attribut `data-theme` forcé).
- Deux familles : Archivo pour l'interface, Source Serif 4 pour le texte long.
  Repli sur des polices système si Google Fonts est injoignable.
- Responsive à partir de 620 px, `safe-area-inset` pour les écrans à encoche,
  `prefers-reduced-motion` respecté.

### `app.js`

Organisé en neuf sections numérotées. **Aucun calcul économique** : chaque nombre
affiché vient de Python.

**1. Outils**

| Fonction | Rôle |
|---|---|
| `$`, `$$` | Raccourcis de sélection DOM |
| `esc(s)` | Échappe le HTML. Appliqué à **toute** donnée insérée dans la page |
| `nf(v, d)` | Nombre au format français (virgule décimale) |
| `signe(v, d)` | Ajoute `+` ou `−`, `—` si la valeur est absente |
| `dateDe`, `fmtDate`, `fmtDateCourt`, `fmtHeure` | Dates en français. Midi forcé pour éviter les décalages de fuseau |
| `debounce(fn, ms)` | Temporise : évite d'appeler l'API à chaque pixel de curseur |
| `erreurHtml(msg)` | Encadré d'erreur |
| `court(msg, max)` | Tronque les messages réseau interminables (coupe au « . See » des erreurs curl, puis à 130 caractères) |
| `api(chemin, options)` | Appel HTTP centralisé. Traduit une panne de connexion en message actionnable et déplie les erreurs de validation |

**2. Onglets**

| Fonction | Rôle |
|---|---|
| `ouvrir(nom, memoriser)` | Affiche une section, met à jour l'ancre de l'URL, déclenche le chargement paresseux du profil et des matières |
| `brancherOnglets()` | Clic, flèches gauche/droite au clavier, retour arrière du navigateur |

**3. Situation**

| Fonction | Rôle |
|---|---|
| `rendreSituation()` | Les 4 encadrés, la date d'arrêté, la ligne de sources |
| `grapheDette(points)` | Génère le SVG à la main : grille, barres (translucides pour les prévisions), étiquettes |

**4. Programmes**

| Fonction | Rôle |
|---|---|
| `rendrePuces()` | Les boutons de sélection, avec la couleur du parti |
| `choisirCandidat(id)` | Construit la fiche : remarque, mesures, deux lectures, frictions, barres de notes |

**5. Classement**

| Fonction | Rôle |
|---|---|
| `poidsParDefaut()`, `poidsExclusif(id)` | Jeux de poids pour les boutons de raccourci |
| `rendreCurseurs()` | Crée un curseur par thème et branche les écouteurs |
| `appliquerPoids(poids)` | Applique un jeu de poids et relance le calcul |
| `majEtiquettes()` | Convertit les poids en pourcentages lisibles |
| `recalculerClassement()` | Temporisée à 120 ms. Numérote les requêtes pour **ignorer les réponses arrivées dans le désordre** |
| `rendreClassement(liste)` | Réordonne les lignes existantes plutôt que de les recréer : les barres s'animent |

**6. Profil**

| Fonction | Rôle |
|---|---|
| `initialiserProfil()` | Au premier affichage : récupère les options, **construit le formulaire depuis le serveur**, crée les boutons de profils types |
| `brancherProfil()` | Soumission, changement de profil type, curseur bêta |
| `limiterPriorites()` | Désactive les cases au-delà de trois |
| `majBeta()` | Met à jour l'étiquette personnel / pays |
| `choisirProfilType(id)` | Remplit le formulaire et recalcule |
| `lireFormulaire()` | Assemble l'objet à envoyer. Lève une erreur lisible si âge ou revenu manquent |
| `calculerProfil()` | Valide puis envoie |
| `envoyerProfil(profil)` | Appelle `POST /api/profil` |
| `rendreResultatProfil(r)` | Le verdict. **Si l'écart est inférieur à 0,5 point, affiche « Pas de vainqueur net »** plutôt que de désigner un gagnant fictif. Puis le détail dépliable de chaque candidat, levier par levier, avec le chiffrage en euros |

**7. Matières premières**

| Fonction | Rôle |
|---|---|
| `brancherMatieres()` | Sélecteur de période, bouton de rafraîchissement |
| `majPeriode()` | Marque la période active |
| `planifierSondage()` | Programme une relecture dans 4 secondes |
| `chargerMatieres(depuisSondage)` | Charge et, si une collecte tourne, redemande jusqu'à 40 fois |
| `texteStatut(d)` | Phrase d'état : collecte en cours, date de dernière mise à jour, sources en panne |
| `variation(libelle, v, hausseDefavorable)` | Colorie la variation selon qu'elle soulage ou pèse sur les ménages |
| `rendreMatieres(d)` | Cartes à la pompe, puis cartes de marché groupées par famille |
| `carteSerie(s, courbes)` | Une carte. Si la donnée manque, affiche le motif (tronqué) et quand même le texte d'impact |
| `geometrie(points)` | Calcule les coordonnées. **Partagée** entre le tracé et le curseur, pour qu'ils ne divergent jamais |
| `courbeSvg(points, hausseDefavorable, titre)` | Le sparkline : aire, ligne, point final, curseur caché |
| `brancherCourbe(el, courbe)` | Au survol ou au toucher, affiche date et valeur sous la courbe |

**8-9. Méthode et démarrage**

| Fonction | Rôle |
|---|---|
| `rendreMethode()` | Le tableau des thèmes et de leurs justifications |
| `demarrer()` | Branche les onglets, charge contexte + thèmes + candidats **en parallèle**, remplit tout. En cas d'échec, affiche un message unique en haut de page |

---

## 6. Les tests (`tests/`)

Lancer : `python3 -m pytest`. **22 tests**, aucun ne touche au réseau.

### `test_notation_profil.py` (16 tests)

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

### `test_matieres_api.py` (6 tests)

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
1.  Le navigateur charge index.html, style.css, app.js
2.  DOMContentLoaded → demarrer()
3.  Trois appels EN PARALLÈLE : /api/contexte, /api/themes, /api/candidats
4.  rendreSituation()   → encadrés + graphique de dette
    rendrePuces()       → boutons candidats
    choisirCandidat()   → première fiche
    rendreCurseurs()    → un curseur par thème
    appliquerPoids()    → premier classement
    rendreMethode()     → tableau des thèmes
5.  Les onglets Profil et Matières ne chargent rien tant qu'on ne les ouvre pas.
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
1.  Premier affichage de l'onglet → initialiserProfil()
      GET /api/profil/options   → construit les listes déroulantes
      GET /api/profils-types    → crée les 4 boutons
      puis sélectionne le premier profil type et calcule
2.  L'utilisateur modifie un champ ou clique « Calculer »
3.  lireFormulaire() assemble l'objet ; âge et revenu manquants → message clair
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
7.  rendreResultatProfil()
      écart < 0,5 → « Pas de vainqueur net »
      sinon       → « X arrive en tête » + les deux mesures les plus favorables
      puis le détail dépliable : chaque levier, ses points, sa probabilité,
      la phrase d'explication, et le chiffrage en euros s'il existe.
```

### E. Collecte des prix

```
Déclencheurs : démarrage du serveur, ouverture de l'onglet Matières (si le cache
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
3.  Écriture dans cache/prix.sqlite (INSERT OR REPLACE : rejouer est sans risque)
4.  Le frontend interroge /api/matieres toutes les 4 s tant que en_cours = true
5.  lire(periode)
      ├─ conversion dollar → euro au taux du même jour
      ├─ variations 1 j / 1 mois / 1 an, min et max sur la période
      └─ allègement à 400 points maximum
6.  Affichage. Une source absente garde sa carte, avec le motif et le texte
    d'impact : la page reste lisible même hors connexion.
```

---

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
3. `index.html` : un `<div class="field">` avec `id="f-<nom>"` et `name="<nom>"`.
   Pour une liste déroulante, `app.js` la remplit toute seule.
4. Utilisable immédiatement dans les `si` des leviers.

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
| Historique incohérent | Supprimer `cache/prix.sqlite` et relancer une collecte |

---

## 9. Journal des mises à jour de données

Chaque mise à jour d'actualité ajoute une entrée ici, avec ce qui a changé dans
les **notes** (le reste — textes, chiffres de contexte — n'a pas besoin d'être
tracé ligne à ligne).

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
