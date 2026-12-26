# Lost in Frames · ancienne adresse

**L'app a déménagé** dans le site Lost but Free (dossier `source-lost-in-frames/` du dépôt du site).
Ce dépôt ne publie plus que la page de renvoi (`renvoi/`, assemblée par `build.py`). Elle propose un fichier avec toutes les données gardées
sur l'appareil, pour les personnes sans compte. La suite de ce document décrit l'ancien code, gardé pour mémoire.

# Lost in Frames · code de départ (= Ma Médiathèque V2.1, 20/12/2026)

Ce dossier contient le code de « Ma Médiathèque » tel qu'il tourne chez son premier utilisateur, **sans aucune donnée personnelle**.
Le plan complet est dans le document « Lost in Frames · plan de développement ».

## Fichiers
- `src/app_template.html` : toute l'interface et la logique (HTML + CSS + JavaScript, sans framework).
- `src/scan_logic.js` : analyse des noms de fichiers et assemblage du catalogue (identifiants des films, séries, épisodes).
- `src/seed_empty.json` : catalogue de départ vide.
- `web/` : fichiers de l'app installable (manifeste, service worker `sw.js`, icônes provisoires).
- `build.py` : `python3 build.py` produit `dist/` : `index.html` (un seul fichier autonome) + le contenu de `web/`, avec une version de service worker recalculée à chaque changement.

## À savoir avant de toucher au code
- `__SCAN_LOGIC__` et `__SEED__` dans le gabarit sont remplacés par `build.py`.
- Les identifiants viennent du nom de fichier et de l'année (`i-film-<titre>-<année>`, `e-<type>-<série>-<saison>-<épisode>`)
  ou de TMDB (`v-<idTMDB>-<s>-<e>`, `tm-<id>`). **Ne jamais changer leur fabrication** : les coches de l'utilisateur y sont accrochées.
- `KNOWN_YEARS` (dans `scan_logic.js`) est vide dans le dépôt. Les années connues de l'utilisateur sont des données personnelles,
  livrées à part (`known_years_PRIVE.json`), à importer dans le compte de l'utilisateur et à exposer via `globalThis.LIF_KNOWN_YEARS`
  **avant** tout scan. Sans elles, une centaine de ses films changent d'identifiant et perdent leurs coches.
- Stockage : les clés `mediatheque_*` passent par `KV` (même usage que localStorage), gardé dans IndexedDB `lostinframes`/`kv`.
  Au premier lancement, les clés présentes dans localStorage sont copiées (jamais effacées). IndexedDB `mediatheque` (handles, posters, cache) est inchangé.
  La page à partager générée pour les amis garde son propre localStorage.
- Compte et chiffrement (étape 4) : `src/crypto.js` (phrase secrète, clé de secours, paquets chiffrés, Web Crypto),
  `src/account.js` (compte, sans interface), `src/sync_firebase.js` (seul fichier qui parle au service en ligne, par REST).
  Tout est chiffré sur l'appareil : le service ne reçoit jamais la phrase, la clé de secours ni des données lisibles.
  Règles de sécurité du service : `firestore.rules` (copie de celles publiées dans la console).
- Synchro (étape 5) : `src/sync_engine.js` (fusion entrée par entrée, le plus récent gagne, pierres tombales 90 jours,
  envoi groupé qui échoue si un autre appareil a écrit entre-temps). Paquets en ligne : `state-00..15`, `custom`, `overrides`,
  `added`, `knownyears`, `prefs`, `catalog-*`, plus un manifeste de numéros de version. Jamais synchronisés : caches TMDB,
  affiches, chemin du disque, dossier de données, clé de l'appareil.
- Tests : `node tests/crypto.test.js`, `node tests/sync_engine.test.js`, puis contre les émulateurs Firebase (jamais le vrai service) :
  `npx firebase-tools@14 emulators:exec --only auth,firestore --project demo-lif "node tests/account.emulator.test.js"`.
- Connexion partagée avec le site Lost but Free : `shareWithOpener` (app) et `compte/partage.js` (site) s'échangent session et clé par postMessage,
  entre ces deux adresses exactes seulement. Ouvert à tous : aucune invitation, limites dans `firestore.rules` (à publier dans la console Firebase).
- Clé TMDB commune : jamais dans le dépôt. Le workflow la lit dans le secret GitHub `TMDB_KEY`
  (Settings → Secrets and variables → Actions) et `build.py` la place dans `dist/index.html`. Une clé personnelle tapée dans l'app reste prioritaire.
- Police Fraunces (`web/polices/`, licence SIL Open Font License), reprise du site Lost but Free.
- Ne jamais committer : données, sauvegardes, `known_years_PRIVE.json`, captures avec de vrais titres.

## Deux dépôts : test et prod
- **Test** : dépôt `lostinframes/lostinframes-dev`, branche `main`, publié sur https://lostinframes.github.io/lostinframes-dev/.
  On y travaille ensemble : chaque changement arrive par une pull request, que seul le propriétaire fusionne.
- **Prod** : dépôt `lostinframes/lostinframes.github.io`, branche `main`, publiée sur https://lostinframes.github.io/.
  Rien n'y arrive sans avoir été testé sur le site de test, toujours par une pull request que seul le propriétaire fusionne.
- `build.py` choisit seul d'après le nom du dépôt (`GITHUB_REPOSITORY`). Hors dépôt de prod (dont un build local), c'est le **test** :
  base Firebase de test (`lost-in-frames-test`), stockage du navigateur séparé (`lostinframes-test`, `mediatheque-test`,
  `lif_view-test`), nom « Lost in Frames (test) » pour l'app installée, et invisible pour Google.
  Le test et la prod sont à la même adresse de base (même navigateur, même origine) : ces noms séparés évitent tout mélange.
- Le service worker de la prod ignore `/lostinframes-dev/` et `/dev/`.
- Ancien site de test : branche `dev` du dépôt de prod (https://lostinframes.github.io/dev/), branché sur la base de prod.
  Gardé tel quel jusqu'à la mise en prod, puis retiré.
- Le workflow `.github/workflows/pages.yml` lance `build.py` et copie `dist/` dans la branche `gh-pages`.
  Réglage à faire une fois : Settings → Pages → Source « Deploy from a branch », branche `gh-pages`, dossier `/ (root)`.
