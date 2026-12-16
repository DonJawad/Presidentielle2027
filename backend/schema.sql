-- Schéma PostgreSQL de l'application.
--
-- Exécuté au démarrage du serveur (base.py) : chaque instruction est idempotente
-- (IF NOT EXISTS), on peut donc le relancer sans rien perdre.
--
-- Trois familles de tables :
--   1. Données éditoriales : programmes, candidats, parcours. Rédigées à la main
--      dans backend/data/*.json (versionnés avec git), puis importées ici par
--      editorial.py. Les JSON sont la source ; la base est ce que le site sert.
--   2. Données collectées : sondages, prix, indicateurs. Remplies par les collectes
--      automatiques (API publiques).
--   3. Données des visiteurs : débats, rencontres, matchs du profil.


-- =========================================================== 1. éditorial

-- Toute personnalité qui a un programme : les candidats notés et les autres.
CREATE TABLE IF NOT EXISTS personnalites (
    id       TEXT PRIMARY KEY,
    nom      TEXT NOT NULL CHECK (nom <> ''),
    parti    TEXT NOT NULL,
    couleur  TEXT NOT NULL CHECK (couleur ~ '^#[0-9A-Fa-f]{6}$'),
    ordre    SMALLINT NOT NULL,
    note     TEXT,
    photo    JSONB,                        -- fichier, auteur, licence, source
    sources  JSONB NOT NULL DEFAULT '[]'   -- [{titre, url}]
);

-- Les candidats du classement : une personnalité, plus sa fiche de notation
-- (scores, leviers, mesures phares…), gardée telle quelle en JSONB.
CREATE TABLE IF NOT EXISTS candidats (
    id     TEXT PRIMARY KEY REFERENCES personnalites (id) ON DELETE CASCADE,
    ordre  SMALLINT NOT NULL,
    fiche  JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS themes_programme (
    id     TEXT PRIMARY KEY,
    nom    TEXT NOT NULL,
    ordre  SMALLINT NOT NULL
);

-- Une ligne par proposition : c'est la table qui remplace programmes.json.
CREATE TABLE IF NOT EXISTS propositions (
    id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    personnalite  TEXT NOT NULL REFERENCES personnalites (id) ON DELETE CASCADE,
    theme         TEXT NOT NULL REFERENCES themes_programme (id),
    ordre         SMALLINT NOT NULL,       -- rang dans le thème, chez ce candidat
    titre         TEXT NOT NULL CHECK (titre <> ''),
    explication   TEXT,
    icone         TEXT,
    probleme      TEXT,
    pourquoi      TEXT,
    comment       TEXT,
    cout          TEXT,
    juridique     TEXT,
    but           TEXT,
    UNIQUE (personnalite, theme, ordre)    -- sert aussi d'index pour « un candidat, un thème »
);
-- « Toutes les mesures sur un thème, tous candidats confondus »
CREATE INDEX IF NOT EXISTS propositions_par_theme ON propositions (theme);

-- Onglet Histoire : parti, origines, études, métiers, parcours politique.
CREATE TABLE IF NOT EXISTS parcours (
    personnalite  TEXT PRIMARY KEY REFERENCES personnalites (id) ON DELETE CASCADE,
    fiche         JSONB NOT NULL
);


-- =========================================================== 2. collectes

-- Sondages d'intention de vote (relevés sur Wikipédia, une fois par jour)
CREATE TABLE IF NOT EXISTS sondages (
    id           INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tour         SMALLINT NOT NULL CHECK (tour IN (1, 2)),
    institut     TEXT NOT NULL,
    date         DATE NOT NULL,
    url          TEXT,
    echantillon  INTEGER CHECK (echantillon > 0)
);
CREATE INDEX IF NOT EXISTS sondages_par_institut ON sondages (tour, institut, date);

CREATE TABLE IF NOT EXISTS intentions (
    sondage   INTEGER NOT NULL REFERENCES sondages (id) ON DELETE CASCADE,
    candidat  TEXT NOT NULL,               -- nom tel qu'écrit par l'institut
    ordre     SMALLINT NOT NULL,
    valeur    DOUBLE PRECISION NOT NULL CHECK (valeur BETWEEN 0 AND 100),
    PRIMARY KEY (sondage, candidat)
);

-- Cours des matières premières (Yahoo Finance), un point par jour
CREATE TABLE IF NOT EXISTS cours (
    ticker   TEXT NOT NULL,
    date     DATE NOT NULL,
    cloture  DOUBLE PRECISION NOT NULL,
    PRIMARY KEY (ticker, date)
);

-- Prix moyens à la pompe (ministère de l'Économie) : une photo par jour
CREATE TABLE IF NOT EXISTS pompe (
    date       DATE NOT NULL,
    carburant  TEXT NOT NULL,
    prix       DOUBLE PRECISION NOT NULL CHECK (prix > 0),
    stations   INTEGER,
    PRIMARY KEY (date, carburant)
);

-- Séries mensuelles de l'Insee (inflation, prix de détail)
CREATE TABLE IF NOT EXISTS insee (
    idbank   TEXT NOT NULL,
    periode  TEXT NOT NULL CHECK (periode ~ '^\d{4}-\d{2}$'),   -- AAAA-MM
    valeur   DOUBLE PRECISION NOT NULL,
    PRIMARY KEY (idbank, periode)
);

-- Prix médians en magasin par enseigne (Open Prices)
CREATE TABLE IF NOT EXISTS enseignes (
    jour      DATE NOT NULL,
    produit   TEXT NOT NULL,
    enseigne  TEXT NOT NULL,
    prix      DOUBLE PRECISION NOT NULL CHECK (prix > 0),
    releves   INTEGER NOT NULL,
    dernier   TEXT,
    PRIMARY KEY (jour, produit, enseigne)
);

-- Indicateurs économiques (BCE, Eurostat, Yahoo) ; la période peut être un mois,
-- un trimestre ou une année selon la série, d'où le type TEXT.
CREATE TABLE IF NOT EXISTS indicateurs (
    id       TEXT NOT NULL,
    periode  TEXT NOT NULL,
    valeur   DOUBLE PRECISION NOT NULL,
    PRIMARY KEY (id, periode)
);

-- Petites valeurs de fonctionnement : date de dernière collecte, erreurs,
-- empreinte des données éditoriales importées…
CREATE TABLE IF NOT EXISTS meta (
    cle     TEXT PRIMARY KEY,
    valeur  TEXT
);


-- =========================================================== 3. visiteurs

-- Les auteurs sont des empreintes anonymes du navigateur (voir debats.py).

CREATE TABLE IF NOT EXISTS positions (
    sujet   TEXT NOT NULL,
    auteur  TEXT NOT NULL,
    avant   SMALLINT NOT NULL CHECK (avant BETWEEN 1 AND 5),
    apres   SMALLINT CHECK (apres BETWEEN 1 AND 5),
    maj     TIMESTAMP NOT NULL,
    PRIMARY KEY (sujet, auteur)
);

CREATE TABLE IF NOT EXISTS arguments (
    id      INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sujet   TEXT NOT NULL,
    auteur  TEXT NOT NULL,
    pseudo  TEXT NOT NULL,
    camp    TEXT NOT NULL CHECK (camp IN ('pour', 'contre')),
    texte   TEXT NOT NULL,
    cree    TIMESTAMP NOT NULL,
    masque  BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS arguments_par_sujet ON arguments (sujet);
CREATE INDEX IF NOT EXISTS arguments_par_auteur ON arguments (auteur, cree);

-- « M'a fait réfléchir » : supprimées avec leur argument
CREATE TABLE IF NOT EXISTS reactions (
    argument  INTEGER NOT NULL REFERENCES arguments (id) ON DELETE CASCADE,
    auteur    TEXT NOT NULL,
    PRIMARY KEY (argument, auteur)
);

CREATE TABLE IF NOT EXISTS rencontres (
    id           INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    auteur       TEXT NOT NULL,
    pseudo       TEXT NOT NULL,
    titre        TEXT NOT NULL,
    sujet        TEXT,
    mode         TEXT NOT NULL CHECK (mode IN ('en_vrai', 'en_ligne')),
    ville        TEXT,
    lieu         TEXT,
    lien         TEXT,
    debut        TIMESTAMP NOT NULL,
    duree_min    SMALLINT NOT NULL CHECK (duree_min BETWEEN 30 AND 240),
    places       SMALLINT NOT NULL CHECK (places BETWEEN 2 AND 50),
    description  TEXT,
    cree         TIMESTAMP NOT NULL,
    masque       BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS rencontres_a_venir ON rencontres (debut) WHERE NOT masque;

CREATE TABLE IF NOT EXISTS inscriptions (
    rencontre  INTEGER NOT NULL REFERENCES rencontres (id) ON DELETE CASCADE,
    auteur     TEXT NOT NULL,
    pseudo     TEXT NOT NULL,
    inscrit    TIMESTAMP NOT NULL DEFAULT clock_timestamp(),   -- ordre d'arrivée
    PRIMARY KEY (rencontre, auteur)
);

-- Signalements : la cible est un argument ou une rencontre (deux tables
-- différentes, donc pas de clé étrangère possible ; nettoyés par le code).
CREATE TABLE IF NOT EXISTS signalements (
    cible     TEXT NOT NULL CHECK (cible IN ('argument', 'rencontre')),
    cible_id  INTEGER NOT NULL,
    auteur    TEXT NOT NULL,
    PRIMARY KEY (cible, cible_id, auteur)
);

-- Une série de « swipes » du profil : l'ordre proposé et le candidat liké
CREATE TABLE IF NOT EXISTS matchs (
    auteur   TEXT NOT NULL,
    session  TEXT NOT NULL,
    ordre    JSONB NOT NULL,               -- liste des identifiants, du plus au moins compatible
    predit   TEXT NOT NULL,
    aime     TEXT,
    rang     SMALLINT CHECK (rang >= 1),
    cree     TIMESTAMP NOT NULL,
    PRIMARY KEY (auteur, session)
);

-- Réglages propres à l'installation (le sel des empreintes anonymes)
CREATE TABLE IF NOT EXISTS reglages (
    cle     TEXT PRIMARY KEY,
    valeur  TEXT
);
