# Comparateur des programmes économiques — présidentielle 2027

Application locale qui compare les programmes économiques des candidats à la
présidentielle française de 2027, avec trois entrées : une note nationale dont
**vous** fixez les priorités, une recommandation adaptée à votre situation
personnelle, et un suivi quotidien des matières premières qui pèsent sur le
budget des ménages.

Données arrêtées au **8 novembre 2026**. Premier tour le **18 avril 2027**.

## Démarrer

Python 3.10 ou plus récent requis (`python3 --version` pour vérifier), et une
base **PostgreSQL** (voir [Base de données](#base-de-données) pour en obtenir une).

**Mac / Linux**, depuis le dossier `presidentielle2027` :

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
export DATABASE_URL=postgresql://postgres:motdepasse@localhost:5432/presidentielle2027
python3 -m uvicorn backend.main:app --reload --reload-include '*.json'
```

**Windows** (PowerShell) :

```bash
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
$env:DATABASE_URL = "postgresql://postgres:motdepasse@localhost:5432/presidentielle2027"
python -m uvicorn backend.main:app --reload --reload-include "*.json"
```

Au premier démarrage, l'application crée ses tables et y importe les fichiers
de `backend/data`.

Puis ouvrir **http://127.0.0.1:8000**. Le terminal doit rester ouvert tant
qu'on utilise l'app.

Les fois suivantes, seules l'activation (`source .venv/bin/activate`) et la
dernière commande sont nécessaires.

> Pour partager le projet, n'envoyez pas les dossiers `.venv` et `cache` : ils
> sont propres à votre machine et se recréent avec les commandes ci-dessus.
> L'adresse de la base (`DATABASE_URL`) contient un mot de passe : ne la mettez
> pas dans un fichier du dépôt.

> N'ouvrez pas `frontend/index.html` directement : la page a besoin du serveur
> pour ses calculs. L'application le dit clairement si vous le faites.

Documentation interactive de l'API : http://127.0.0.1:8000/docs

## Les sections

| Section | Contenu |
|---|---|
| **Accueil** | Les candidats, les chiffres de l'économie mis à jour deux fois par jour, ce qui a changé récemment |
| **La situation** | L'état de l'économie française sans détour : taux, croissance, inflation, budget, choc pétrolier, et les deux grilles de lecture (keynésienne et néoclassique) |
| **Les programmes** | Un portrait par candidat ; un clic ouvre toutes ses propositions, rangées par thématique et expliquées simplement. Pour les sept principaux : les comptes du programme (fourchette basse, centrale, haute) et la projection du déficit et de la dette jusqu'en 2032 |
| **Histoire** | Un portrait par candidat, puis six rubriques : son parti, d'où il vient (milieu social), ses études, ses métiers, son parcours politique et son actualité, avec les sources. Factuel, sans jugement |
| **Le classement** | Notes sur 20, avec **vos** pondérations. Six curseurs, un arbitrage intérêt/faisabilité |
| **Mon profil** | Quatre étapes, ou un profil type (salarié, alternant, auto-entrepreneur, chef d'entreprise selon la taille…), puis votre avis sur les dix sujets qui inquiètent le plus les Français : le programme le plus favorable pour vous, mesure par mesure, et le plus proche de vos idées. Résultat partageable par lien |
| **Les sondages** | Un sous-onglet par institut (Ifop, Harris Interactive, Elabe) : classement des intentions de vote, plus fortes évolutions sur 1, 6 ou 12 mois, courbes, et projection si la tendance se poursuivait jusqu'au vote |
| **Débattre** | Se placer sur une affirmation, lire d'abord le camp d'en face, se replacer. Proposer ou rejoindre une rencontre, en vrai ou en ligne. Animer un débat autour d'une table |
| **Les prix** | L'inflation (Insee), votre panier et votre inflation personnelle, le prix de 26 produits selon l'enseigne (E.Leclerc, Carrefour, Intermarché, Super U, Lidl, Auchan, via Open Prices), les prix à la pompe, pétrole, gaz, blé, café, cacao, change |
| **La méthode** | Comment les notes sont construites, et surtout ce qu'elles ne disent pas |

Les mots techniques (spread, OAT, flat tax…) sont soulignés : un survol ou un
appui affiche leur définition. Un bouton bascule entre mode clair et sombre.

## Modifier les données

Tout ce qui est discutable est dans `backend/data/` :

| Fichier | Contenu |
|---|---|
| `candidats.json` | Candidats, mesures, « en bref », histoire, liens officiels, notes, leviers du moteur de profil |
| `themes.json` | Les six sujets et leur poids par défaut |
| `parametres.json` | SMIC, TVA, prix de repli du gazole, échelles de notation |
| `contexte.json` | Chiffres clés et trajectoire de dette |
| `profils_types.json` | Les quatre profils préremplis |
| `matieres.json` | Tickers, conversions, textes d'impact |
| `frontend/glossaire.json` | Les mots expliqués au survol |

Les fichiers JSON restent la source : on les modifie à la main et on les
versionne avec git. Au démarrage, le serveur compare leur empreinte à celle du
dernier import ; s'ils ont changé, il les contrôle puis importe
`candidats.json`, `programmes.json` et `parcours.json` dans PostgreSQL. Avec
`--reload-include '*.json'`, le serveur redémarre tout seul à chaque
enregistrement : **modifiez, rechargez la page, c'est pris en compte**. Les
petits fichiers de réglages (thèmes, paramètres, sujets…) restent lus en JSON.

Vérifier la cohérence après modification :

```bash
python3 -m backend.validation
```

Le serveur lance cette vérification avant chaque import et refuse de démarrer
sur des données incohérentes, en indiquant le fichier et la ligne en cause. La
base garde alors la version précédente.

## Mises à jour automatiques

Tant que le serveur tourne, tout se met à jour **deux fois par jour (8 h et
18 h)**, et à chaque ouverture de la page si une échéance a été manquée :

| Quoi | D'où | Comment |
|---|---|---|
| Indicateurs (taux, inflation, chômage, PIB, dette, CAC 40, euro) | BCE, Eurostat, Yahoo Finance | Automatique |
| Prix (carburants, énergie, alimentation) | Yahoo Finance, data.economie.gouv.fr | Automatique |
| Programmes, candidats, contexte, débats | Le dépôt du projet | Automatique dès qu'une nouvelle version y est publiée |

Les programmes ne sont pas réécrits par une machine : quelqu'un corrige
`backend/data`, augmente le numéro de `version.json` et pousse. Chaque
installation récupère alors la nouvelle version, la contrôle, et l'utilise.
Vos fichiers locaux ne sont jamais modifiés.

```bash
python3 -m backend.indicateurs   # vérifier chaque source d'indicateur
python3 -m backend.collecte      # tout mettre à jour maintenant
```

Pour désactiver : `P2027_SANS_SYNCHRO=1` (garder strictement les fichiers
locaux) ou `P2027_SANS_COLLECTE=1` (aucun téléchargement).

Si le serveur ne tourne pas en continu, une ligne de `crontab -e` garde
l'historique des prix à la pompe sans trou :

```
30 7 * * * cd /chemin/vers/presidentielle2027 && /usr/bin/python3 -m backend.collecte >> cache/collecte.log 2>&1
```

## Mettre en ligne

Lancée sur votre ordinateur, l'application n'est visible que par vous. Pour la
partager (une classe, des amis), on l'héberge sur Render, gratuitement.

### Sur Render (gratuit, une seule fois)

1. Créer un compte sur [render.com](https://render.com) avec « Sign in with GitHub ».
2. **New** → **Blueprint** → choisir le dépôt `Presidentielle2027` → **Apply**.
   Render lit `render.yaml`, construit l'image avec le `Dockerfile` (3 à 5 minutes)
   et donne une adresse du type `https://presidentielle2027.onrender.com`.
3. C'est tout : chaque push sur `main` redéploie l'appli automatiquement.

`render.yaml` déclare aussi une base PostgreSQL gratuite et passe son adresse
à l'application (`DATABASE_URL`). Le disque du serveur, lui, est effacé à
chaque réveil ou redéploiement : c'est pour cela que tout ce qui doit durer
(débats, rencontres, historique des prix) est dans la base, séparée de
l'application.

Limites de l'offre gratuite :
- après 15 minutes sans visite, le serveur s'endort ; la visite suivante attend
  environ une minute qu'il se réveille ;
- la base PostgreSQL gratuite de Render expire au bout de quelques semaines
  (voir leurs conditions). Pour la garder, créer une base gratuite chez
  [Neon](https://neon.tech) ou [Supabase](https://supabase.com) et coller son
  adresse dans **Environment** → `DATABASE_URL`, à la place de celle de Render.

Pour une séance en classe, ouvrez l'adresse une minute avant. Pour que le
serveur ne s'endorme pas, un service de surveillance gratuit (UptimeRobot,
par exemple) peut appeler `/api/themes` toutes les 10 minutes : les 750 heures
gratuites par mois couvrent un serveur allumé en permanence.

`P2027_JETON_ADMIN` (généré par Render, visible dans **Environment**) permet de
supprimer un contenu signalé. La modération est minimale (pas de liens, limite
par heure, masquage après trois signalements) : prévoyez quelqu'un pour relire
avant d'ouvrir à un large public.

### Avec Docker, sur n'importe quel serveur

```bash
docker build -t economie2027 .
docker run -p 8000:8000 -e DATABASE_URL=postgresql://... -e P2027_JETON_ADMIN=un-secret economie2027
```

Le conteneur ne garde rien : tout est dans la base désignée par `DATABASE_URL`.

## Base de données

Toutes les données servies par le site sont dans PostgreSQL. Le schéma complet,
commenté, est dans `backend/schema.sql` :

| Tables | Contenu | Rempli par |
|---|---|---|
| `personnalites`, `candidats`, `themes_programme`, `propositions`, `parcours` | Programmes (une ligne par proposition), fiches des candidats, parcours | Import des JSON de `backend/data` (`editorial.py`) |
| `sondages`, `intentions` | Un sondage par ligne, une intention de vote par candidat | Collecte quotidienne sur Wikipédia (`sondages.py`) |
| `cours`, `pompe`, `insee`, `enseignes`, `indicateurs`, `meta` | Prix et indicateurs économiques | Collectes deux fois par jour |
| `positions`, `arguments`, `reactions`, `rencontres`, `inscriptions`, `signalements`, `matchs` | Ce qu'écrivent les visiteurs | Le site |

Pourquoi une base plutôt que des fichiers JSON :
- **une requête ne lit que ce qu'il faut** : `/api/propositions?theme=retraites`
  passe par un index, au lieu de décoder les 800 Ko du programme complet ;
- **les données restent cohérentes** : clés étrangères (une proposition ne peut
  pas viser un candidat inexistant ; supprimer un argument supprime ses
  réactions), contraintes `CHECK` (couleur, note de 1 à 5…), transactions (un
  import qui échoue ne laisse rien à moitié écrit) ;
- **plusieurs visiteurs écrivent en même temps** sans se gêner, et deux
  personnes qui prennent la dernière place d'une rencontre passent l'une après
  l'autre (`SELECT … FOR UPDATE`) ;
- **la base survit aux redéploiements**, puisqu'elle est séparée de l'application.

Obtenir une base :
- **en local** : installer PostgreSQL ([postgresql.org/download](https://www.postgresql.org/download/)),
  puis créer une base : `createdb -U postgres presidentielle2027` ;
- **en ligne, gratuitement** : Neon ou Supabase donnent directement une adresse
  `postgresql://…` à mettre dans `DATABASE_URL`.

Reprendre les données d'une ancienne installation (fichiers `cache/prix.sqlite`,
`communaute/debats.sqlite` et `cache/sondages.json`), une seule fois :

```bash
python3 -m backend.migrer_sqlite
```

## Tests

```bash
pip install pytest httpx
python3 -m pytest
```

Aucun accès réseau : les sources externes sont simulées. Les tests lancent
leur propre serveur PostgreSQL temporaire, à condition que PostgreSQL soit
installé (`initdb` dans le PATH ou dans `C:\Program Files\PostgreSQL`, ou
dossier indiqué par `P2027_PG_BIN`). Ils peuvent aussi utiliser une base
**jetable** donnée par `P2027_TEST_DATABASE_URL` : elle est vidée à chaque test.
Sans PostgreSQL, les tests qui ont besoin de la base sont sautés.

## Documentation complète

`docs/ARBORESCENCE.md` décrit l'arborescence, chaque fichier, chaque fonction et
les parcours étape par étape (démarrage, calcul du classement, calcul du profil,
collecte des prix), avec des recettes de modification et un journal des mises à
jour de données.

## Ce que cet outil n'est pas

Un outil d'aide à la réflexion, pas un conseil de vote. Les notes sont des
jugements argumentés, appuyés sur des chiffrages publics (IFRAP, Institut
Montaigne, Institut de l'Entreprise, France Budget), la jurisprudence du Conseil
constitutionnel et le droit européen — mais elles restent contestables, et
modifiables. Seule l'économie est notée : institutions, sécurité, santé, école,
politique étrangère n'entrent pas dans le calcul.

Les prochaines échéances qui feront bouger ces données : chômage du troisième
trimestre mi-novembre, examen du budget au Sénat, verdict de S&P le 27 novembre,
comptes trimestriels révisés fin novembre, vote des Écologistes du 10 au 13
décembre, possible application du budget par ordonnance si le Parlement ne s'est
pas prononcé au 17 décembre à minuit, chiffrage complet du programme de LFI début
2027. Vérifiez les chiffres avant de les citer.
