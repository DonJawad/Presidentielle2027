# Présidentielle 2027 : le comparateur économique

**Site en ligne : https://presidentielle2027.onrender.com/**
(après un moment sans visite, la première ouverture prend environ une minute)

Une application web qui compare les programmes économiques des candidats à la
présidentielle française de 2027, sans dire pour qui voter. Elle répond à trois
questions :

- **Que proposent-ils ?** Les mesures expliquées simplement, avec leurs sources et leur coût estimé.
- **Que valent ces programmes ?** Une note sur 20, dont vous choisissez les priorités.
- **Qu'est-ce que ça change pour moi ?** Un calcul selon votre situation et vos idées.

Données à jour au **25 décembre 2026**. Premier tour le **11 avril 2027**, second tour le **25 avril**.

**Sommaire** : [Lancer l'application](#lancer-lapplication) ·
[Ce qu'on y trouve](#ce-quon-y-trouve) ·
[Comment ça marche](#comment-ça-marche) ·
[Les calculs](#les-calculs) ·
[Modifier les données](#modifier-les-données) ·
[Mises à jour automatiques](#mises-à-jour-automatiques) ·
[Base de données](#base-de-données) ·
[Mettre en ligne](#mettre-en-ligne) ·
[Tests](#tests) ·
[En cas de problème](#en-cas-de-problème) ·
[Limites](#limites)

## Lancer l'application

Il faut **Python 3.10 ou plus récent** et l'adresse d'une base **PostgreSQL**.
Dans l'équipe, c'est celle de la branche **dev** du projet Neon (bouton
**Connect**). **Pour la correction, l'adresse de la base Neon est envoyée par
mail au professeur** : elle contient un mot de passe, elle ne figure donc pas
dans ce dépôt. C'est une ligne qui commence par `postgresql://`, à coller dans
le fichier `.env` (étape 2 ci-dessous). Sinon, voir [Obtenir une base](#obtenir-une-base).

### 1. Installer (une seule fois)

Depuis le dossier du projet, sur Mac ou Linux :

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Sur Windows (PowerShell) :

```powershell
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
```

Si Windows refuse d'activer l'environnement, lancer d'abord
`Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass`.

### 2. Indiquer la base (une seule fois)

Créer un fichier nommé `.env` à la racine du projet, avec cette seule ligne :

```
DATABASE_URL="postgresql://utilisateur:motdepasse@hote/base?sslmode=require"
```

Garder les guillemets et ne mettre aucun espace autour du `=`. Cette adresse
contient un mot de passe : `.env` est ignoré par git, il ne doit jamais être
envoyé sur GitHub.

### 3. Démarrer

```bash
source .venv/bin/activate        # Windows : .venv\Scripts\activate
python -m uvicorn backend.main:app --reload --reload-include '*.json' --env-file .env
```

Ouvrir **http://127.0.0.1:8000** et laisser le terminal ouvert. Au premier
démarrage, l'application crée ses tables et y importe les données.

Les fois suivantes, l'étape 3 suffit. Après un `git pull`, relancer aussi
`pip install -r requirements.txt` si `requirements.txt` a changé.

## Ce qu'on y trouve

| Onglet | Contenu |
|---|---|
| **À la une** | Les candidats, les chiffres clés de l'économie, ce qui a changé récemment |
| **La situation** | L'état de l'économie française, lu avec deux grilles : keynésienne et néoclassique |
| **Les programmes** | Les propositions de 28 personnalités, par thème. Pour les candidats du classement : le coût du programme et son effet sur le déficit et la dette jusqu'en 2032 |
| **Portraits** | Origines, études, métiers, parcours politique et actualité de chacun, avec les sources |
| **Le classement** | Les notes sur 20, avec vos propres priorités |
| **Pour moi** | Votre situation et votre avis sur dix sujets, puis le programme le plus favorable, mesure par mesure |
| **Sondages** | Les intentions de vote de l'Ifop, de Harris Interactive et d'Elabe, et leur évolution |
| **Débats** | Se placer sur une affirmation, lire le camp d'en face, se replacer ; organiser une rencontre ; revoir les débats télévisés |
| **Les prix** | L'inflation, votre panier, les prix par enseigne, les carburants et les matières premières |
| **Méthode** | Comment les notes sont construites, et ce qu'elles ne disent pas |

Sept candidats sont notés et comparés : Gabriel Attal, Raphaël Glucksmann,
Marine Le Pen, David Lisnard, Jean-Luc Mélenchon, Édouard Philippe et Bruno
Retailleau.

## Comment ça marche

```
Sources publiques ──► collecte ──┐
(BCE, Eurostat, Insee…)          ├──► PostgreSQL ──► API FastAPI ──► navigateur
backend/data/*.json ──► contrôle ┘                   (calculs)       (affichage)
```

- **Le navigateur affiche** : HTML, CSS et JavaScript, sans framework.
- **Python calcule** : notes, profil, chiffrage et tendances des sondages.
- **PostgreSQL conserve** : programmes, prix, sondages et messages des visiteurs.

| Dossier | Rôle |
|---|---|
| `backend/main.py` | Le serveur et toutes les adresses de l'API |
| `backend/notation.py`, `profil.py`, `chiffrage.py` | Les calculs |
| `backend/indicateurs.py`, `matieres.py`, `conso.py`, `enseignes.py`, `sondages.py` | La collecte, une source par module |
| `backend/editorial.py`, `validation.py` | Le contrôle des fichiers JSON et leur import dans la base |
| `backend/data/` | Les données écrites à la main |
| `frontend/` | L'interface |
| `tests/` | Les tests |
| `docs/ARBORESCENCE.md` | La documentation détaillée, fichier par fichier |

L'API se teste directement dans le navigateur : http://127.0.0.1:8000/docs.

## Les calculs

**Note du classement.** Chaque candidat a deux notes sur 20 pour chacun des six
thèmes : l'intérêt pour les Français et la faisabilité.

```
note du thème = α × intérêt + (1 − α) × faisabilité
note finale   = moyenne des thèmes, pondérée par vos priorités
```

**Note « Pour moi ».** Chaque mesure rapporte ou coûte des points selon votre
situation, multipliés par la probabilité qu'elle soit appliquée. Le résultat est
combiné avec la proximité entre vos idées et celles du candidat.

```
note personnelle = 10 + échelle × somme (points × probabilité), entre 0 et 20
note finale      = β × note personnelle + (1 − β) × proximité des idées
```

**Coût des programmes.** Trois scénarios (prudent, central, favorable), puis une
projection du déficit et de la dette. Ce calcul ignore l'effet des mesures sur la
croissance.

**Sondages.** La projection prolonge la tendance récente. Ce n'est pas une prévision.

Les notes d'intérêt et de faisabilité, les points et les probabilités sont des
**jugements** : ils sont tous dans `candidats.json`, où chacun peut les lire et
les discuter.

## Modifier les données

Tout se passe dans `backend/data/` :

| Pour changer… | Fichier |
|---|---|
| Un candidat du classement : mesures, notes, effets selon le profil | `candidats.json` |
| Les propositions détaillées, par thème | `programmes.json` |
| Le coût d'un programme | `chiffrage.json` |
| Un portrait | `parcours.json` |
| La position des candidats sur les dix sujets | `sujets.json` |
| Les chiffres clés de l'économie | `contexte.json` |
| Les thèmes et leur poids par défaut | `themes.json` |
| Le SMIC, la TVA, les échelles de notation | `parametres.json` |
| Les affirmations à débattre | `debats.json` |

Les définitions affichées au survol sont dans `frontend/glossaire.json`, les
débats télévisés dans `frontend/debats_tele.json`.

Pour publier une modification :

1. Modifier le fichier. Avec la commande de démarrage ci-dessus, le serveur
   redémarre seul : il suffit de recharger la page.
2. Ajouter une entrée dans `journal.json` et augmenter `numero` dans `version.json`.
3. Vérifier : `python -m backend.validation`, puis `python -m pytest`.
4. Pousser sur `main`. Le site en ligne se met à jour tout seul.

Si les données sont incohérentes, le serveur refuse de démarrer et indique ce
qu'il faut corriger. La base garde la version précédente.

Les étapes pour ajouter ou retirer un candidat sont dans
[`docs/ARBORESCENCE.md`](docs/ARBORESCENCE.md).

## Mises à jour automatiques

Les chiffres se mettent à jour **à 8 h et à 18 h** tant que le serveur tourne.
Une mise à jour manquée est rattrapée à l'ouverture de la page.

| Données | Source |
|---|---|
| Taux, inflation, chômage, croissance, dette | BCE, Eurostat |
| CAC 40, euro, pétrole, gaz, blé, café, cacao | Yahoo Finance |
| Prix à la pompe | data.economie.gouv.fr |
| Prix de détail et inflation | Insee |
| Prix par enseigne | Open Prices (Open Food Facts) |
| Sondages | Wikipédia |

Si une source tombe en panne, les autres continuent et la dernière valeur connue
reste affichée.

**Les programmes et les candidats ne se mettent pas à jour seuls** : quelqu'un
les relit et les corrige dans `backend/data`. Les autres copies du projet
récupèrent ensuite la nouvelle version automatiquement.

Pour lancer une collecte à la main, sur Mac ou Linux :

```bash
set -a; source .env; set +a      # charge l'adresse de la base
python -m backend.indicateurs    # teste chaque source d'indicateur
python -m backend.collecte       # met tout à jour maintenant
```

## Base de données

Le schéma complet et commenté est dans `backend/schema.sql`.

| Contenu | Tables |
|---|---|
| Programmes et portraits | `personnalites`, `candidats`, `themes_programme`, `propositions`, `parcours` |
| Sondages | `sondages`, `intentions` |
| Prix et indicateurs | `cours`, `pompe`, `insee`, `enseignes`, `indicateurs`, `meta` |
| Messages des visiteurs | `positions`, `arguments`, `reactions`, `rencontres`, `inscriptions`, `signalements`, `matchs` |

Les fichiers JSON restent la référence pour les programmes : au démarrage, ils
sont réimportés s'ils ont changé.

> **Ne pas travailler en local sur la base du site en ligne.** Le démarrage
> importe vos fichiers JSON dans la base : une copie en retard pourrait remplacer les
> données du site. Utiliser la branche **dev** de Neon ou une base locale.

### Obtenir une base

- **En ligne et gratuitement** : créer un projet sur [Neon](https://neon.tech) et
  copier l'adresse donnée par le bouton **Connect**.
- **Sur Mac**, avec Homebrew :

  ```bash
  brew install postgresql@16
  brew services start postgresql@16
  /opt/homebrew/opt/postgresql@16/bin/createdb presidentielle2027
  ```

  L'adresse est alors `postgresql://localhost/presidentielle2027`.
- **Ailleurs** : installer [PostgreSQL](https://www.postgresql.org/download/),
  puis lancer `createdb -U postgres presidentielle2027`.

Pour reprendre les données d'une installation antérieure à PostgreSQL (fichiers
SQLite), charger `.env` comme ci-dessus, puis lancer une seule fois
`python -m backend.migrer_sqlite`.

## Mettre en ligne

Le site est hébergé sur [Render](https://render.com) et sa base sur Neon, avec
leurs offres gratuites. **Chaque push sur `main` met le site à jour.**

Pour refaire l'installation :

1. Se connecter à Render avec GitHub.
2. **New** → **Blueprint** → choisir le dépôt → **Apply**. Render lit `render.yaml`.
3. Dans **Environment**, coller l'adresse de la base dans `DATABASE_URL`.

Après 15 minutes sans visite, le serveur gratuit s'endort et la visite suivante
attend environ une minute. Avant une présentation, ouvrir le site un peu en avance.

La modération des débats est minimale : pas de liens, nombre de messages limité,
masquage après trois signalements. Le mot de passe `P2027_JETON_ADMIN`, visible
dans **Environment**, permet de supprimer un contenu.

Avec Docker, sur un autre serveur :

```bash
docker build -t presidentielle2027 .
docker run -p 8000:8000 -e DATABASE_URL="postgresql://..." presidentielle2027
```

### Réglages

| Variable | Effet |
|---|---|
| `DATABASE_URL` | Adresse de la base (obligatoire) |
| `P2027_JETON_ADMIN` | Mot de passe de modération ; vide, la suppression est désactivée |
| `P2027_SANS_COLLECTE=1` | Aucun téléchargement (travail hors ligne) |
| `P2027_SANS_SYNCHRO=1` | Garde strictement les programmes locaux |
| `P2027_CONNEXIONS_MAX` | Nombre de connexions à la base (10 par défaut) |

## Tests

```bash
pip install pytest httpx
python -m pytest
```

Les sources externes sont simulées. Si PostgreSQL est installé, les tests lancent
leur propre base temporaire ; sinon, ceux qui en ont besoin sont ignorés. Si
PostgreSQL n'est pas trouvé, indiquer son dossier `bin` dans `P2027_PG_BIN`.

`P2027_TEST_DATABASE_URL` permet d'utiliser une autre base, mais elle est **vidée
à chaque test** : ne jamais y mettre celle du site.

## En cas de problème

| Message ou symptôme | Solution |
|---|---|
| `No module named 'psycopg'` | Activer `.venv`, puis `pip install -r requirements.txt` |
| `La variable DATABASE_URL n'est pas définie` | Créer `.env` et démarrer avec `--env-file .env` |
| `missing "=" after …` | L'adresse n'est pas la bonne : elle doit commencer par `postgresql://` |
| `not a valid identifier` | Il y a un espace après le `=` dans la commande `export` |
| `createdb` demande un mot de passe | Un autre PostgreSQL est installé : utiliser le chemin complet indiqué dans [Obtenir une base](#obtenir-une-base) |
| Rien ne change après un `git pull` | Arrêter le serveur (Ctrl + C), le relancer, puis recharger la page |
| La page s'ouvre sans données | Passer par http://127.0.0.1:8000, pas par le fichier `index.html` |

## Limites

- C'est un outil de réflexion, pas un conseil de vote.
- Les notes et les probabilités sont des jugements argumentés, donc contestables.
- Les coûts sont des ordres de grandeur : tous les candidats ne chiffrent pas leur programme.
- Seule l'économie est notée, pas la sécurité, l'école ni la politique étrangère.
- La campagne évolue vite : vérifier un chiffre à sa source avant de le citer.
