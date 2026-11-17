# Comparateur des programmes économiques — présidentielle 2027

Application locale qui compare les programmes économiques des candidats à la
présidentielle française de 2027, avec trois entrées : une note nationale dont
**vous** fixez les priorités, une recommandation adaptée à votre situation
personnelle, et un suivi quotidien des matières premières qui pèsent sur le
budget des ménages.

Données arrêtées au **8 novembre 2026**. Premier tour le **18 avril 2027**.

## Démarrer

Python 3.10 ou plus récent requis (`python3 --version` pour vérifier).

**Mac / Linux**, depuis le dossier `presidentielle2027` :

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python3 -m uvicorn backend.main:app --reload --reload-include '*.json'
```

**Windows** :

```bash
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
python -m uvicorn backend.main:app --reload --reload-include "*.json"
```

Puis ouvrir **http://127.0.0.1:8000**. Le terminal doit rester ouvert tant
qu'on utilise l'app.

Les fois suivantes, seules l'activation (`source .venv/bin/activate`) et la
dernière commande sont nécessaires.

> Pour partager le projet, n'envoyez pas les dossiers `.venv` et `cache` : ils
> sont propres à votre machine et se recréent avec les commandes ci-dessus.

> N'ouvrez pas `frontend/index.html` directement : la page a besoin du serveur
> pour ses calculs. L'application le dit clairement si vous le faites.

Documentation interactive de l'API : http://127.0.0.1:8000/docs

## Les sections

| Section | Contenu |
|---|---|
| **Accueil** | Trois entrées selon ce qu'on cherche, le point du moment en quatre chiffres, les sept candidats |
| **La situation** | L'état de l'économie française sans détour : taux, croissance, inflation, budget, choc pétrolier, et les deux grilles de lecture (keynésienne et néoclassique) |
| **Les programmes** | Un portrait par candidat ; un clic ouvre toutes ses propositions, rangées par thématique et expliquées simplement |
| **Histoire** | En quelques lignes, d'où vient chaque candidat et son parti : positionnement, dates clés, présidentielles précédentes. Factuel, sans jugement |
| **Le classement** | Notes sur 20, avec **vos** pondérations. Six curseurs, un arbitrage intérêt/faisabilité |
| **Mon profil** | Quatre étapes, ou un profil type, pour savoir quel programme vous serait le plus favorable, mesure par mesure, chiffré en euros quand c'est calculable. Résultat partageable par lien |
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

Les fichiers sont relus à chaque appel : **modifiez, rechargez la page, c'est
pris en compte**. Aucun redémarrage nécessaire.

Vérifier la cohérence après modification :

```bash
python3 -m backend.validation
```

Le serveur lance cette vérification au démarrage et refuse de démarrer sur des
données incohérentes, en indiquant le fichier et la ligne en cause.

## Collecte quotidienne des prix

L'API officielle des carburants ne donne que le prix de l'instant : l'historique
à la pompe n'existe que si on le photographie chaque jour.

```bash
python3 -m backend.collecte
```

En tâche planifiée :

```bash
crontab -e
30 7 * * * cd /chemin/vers/presidentielle2027 && /usr/bin/python3 -m backend.collecte >> cache/collecte.log 2>&1
```

Les cours Yahoo (pétrole, gaz, blé…) ont leur propre historique et se rattrapent
tout seuls. Le cache vit dans `cache/prix.sqlite`, supprimable sans risque.

## Tests

```bash
pip install pytest httpx
python3 -m pytest
```

24 tests, aucun accès réseau : les sources externes sont simulées.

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
