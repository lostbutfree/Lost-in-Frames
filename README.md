# Lost in Frames · code de départ (= Ma Médiathèque V2.1, 20/12/2026)

Ce dossier contient le code de « Ma Médiathèque » tel qu'il tourne chez Tito, **sans aucune donnée personnelle**.
Le plan complet est dans le document « Lost in Frames · plan de développement ».

## Fichiers
- `src/app_template.html` : toute l'interface et la logique (HTML + CSS + JavaScript, sans framework).
- `src/scan_logic.js` : analyse des noms de fichiers et assemblage du catalogue (identifiants des films, séries, épisodes).
- `src/seed_empty.json` : catalogue de départ vide.
- `build.py` : `python3 build.py` produit `dist/index.html` (un seul fichier autonome).

## À savoir avant de toucher au code
- `__SCAN_LOGIC__` et `__SEED__` dans le gabarit sont remplacés par `build.py`.
- Les identifiants viennent du nom de fichier et de l'année (`i-film-<titre>-<année>`, `e-<type>-<série>-<saison>-<épisode>`)
  ou de TMDB (`v-<idTMDB>-<s>-<e>`, `tm-<id>`). **Ne jamais changer leur fabrication** : les coches de l'utilisateur y sont accrochées.
- `KNOWN_YEARS` (dans `scan_logic.js`) est vide dans le dépôt. Les années connues de Tito sont des données personnelles,
  livrées à part (`known_years_PRIVE.json`), à importer dans SON compte et à exposer via `globalThis.LIF_KNOWN_YEARS`
  **avant** tout scan. Sans elles, une centaine de ses films changent d'identifiant et perdent leurs coches.
- Stockage actuel : localStorage (`mediatheque_*`) + IndexedDB `mediatheque` (handles, posters, cache). Voir le plan, section « L'existant ».
- Ne jamais committer : données, sauvegardes, `known_years_PRIVE.json`, captures avec de vrais titres.

## Branches et adresses
- `dev` : site de test, publié automatiquement sur https://lostbutfree.github.io/lost-in-frames/dev/
- `main` : prod, publiée sur https://lostbutfree.github.io/lost-in-frames/ — **seul Tito fusionne vers `main`**.
- Le workflow `.github/workflows/pages.yml` lance `build.py` et copie `dist/` dans la branche `gh-pages`.
  Réglage à faire une fois : Settings → Pages → Source « Deploy from a branch », branche `gh-pages`, dossier `/ (root)`.
