# Assemble l'app : dist/index.html (un seul fichier) + les fichiers de l'app installable (web/)
import hashlib, os, pathlib, re, shutil
root = pathlib.Path(__file__).parent
logic = (root / 'src/scan_logic.js').read_text(encoding='utf-8')
seed = (root / 'src/seed_empty.json').read_text(encoding='utf-8').replace('</', '<\\/')
tpl = (root / 'src/app_template.html').read_text(encoding='utf-8')
src = lambda n: (root / 'src' / n).read_text(encoding='utf-8').replace('</script', '<\\/script')
out = (tpl.replace('__SCAN_LOGIC__', logic).replace('__CRYPTO__', src('crypto.js'))
       .replace('__SYNC__', src('sync_firebase.js') + '\n' + src('sync_engine.js')).replace('__ACCOUNT__', src('account.js')).replace('__SEED__', seed))
# clé TMDB commune : jamais dans le dépôt. Elle vient d'un secret GitHub (TMDB_KEY), tapé par le propriétaire du dépôt.
tmdb = os.environ.get('TMDB_KEY', '').strip()
if tmdb and not re.fullmatch(r'[A-Za-z0-9._-]{16,400}', tmdb):
    raise SystemExit('TMDB_KEY : format inattendu')
out = out.replace('__TMDB_COMMON__', tmdb)
# PROD = seulement le dépôt de prod (lostinframes/lostinframes.github.io).
# Tout le reste (dépôt lostinframes-dev, build local) est le site de TEST : base Firebase de test,
# stockage du navigateur séparé (noms en « -test »), nom « (test) », et invisible pour Google.
prod_repo = os.environ.get('GITHUB_REPOSITORY', '').lower() == 'lostinframes/lostinframes.github.io'
test = not prod_repo or os.environ.get('LIF_ENV') == 'test'
FIREBASE_TEST = '{apiKey: \'AIzaSyDbhi6UafDzjlzo38NEmaBD5WRjtBSOgjQ\', projectId: \'lost-in-frames-test\'}'  # clé web publique (pas un secret)
VERSION_APP = 'v2.2.9.1'  # affichée dans le pied de page (et dans la page à partager)
out = (out.replace('__LIF_ENV__', 'test' if test else 'prod')
          .replace('__LIF_VERSION__', VERSION_APP)
          .replace('__LIF_FIREBASE__', FIREBASE_TEST if test else 'null')
          .replace('__TITRE__', 'Lost in Frames (test)' if test else 'Lost in Frames · tes films, séries et animes'))
# l'ancien /dev/ du dépôt de prod (branche dev) et le site de test ne doivent pas apparaître dans Google
indexable = prod_repo and not test and os.environ.get('GITHUB_REF_NAME') == 'main'
out = out.replace('__ROBOTS__', '' if indexable else '<meta name="robots" content="noindex, nofollow">\n')
# Protection CSP : seuls les scripts de l'app (empreintes calculées ici) et les services utilisés
# (TMDB, Wikipédia pour les bios, connexion et base Firebase) sont permis ; tout script injecté ou tout autre envoi est bloqué.
import base64
empreintes = sorted({"'sha256-" + base64.b64encode(hashlib.sha256(m.encode('utf-8')).digest()).decode() + "'"
                     for m in re.findall(r'<script>(.*?)</script>', out, re.S)})
csp = ("default-src 'self'; script-src 'self' " + ' '.join(empreintes) + "; style-src 'self' 'unsafe-inline'; "
       "img-src 'self' data: blob: https://image.tmdb.org; font-src 'self'; "
       "connect-src 'self' https://api.themoviedb.org https://image.tmdb.org https://www.wikidata.org https://fr.wikipedia.org https://identitytoolkit.googleapis.com "
       "https://securetoken.googleapis.com https://firestore.googleapis.com; "
       "worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'")
out = out.replace('__CSP__', '<meta http-equiv="Content-Security-Policy" content="' + csp + '">\n', 1)
dist = root / 'dist'
if dist.exists():
    shutil.rmtree(dist)
shutil.copytree(root / 'web', dist)
if test:
    # l'app de test s'installe à côté de la vraie, avec un nom qui la distingue ; pas de robots.txt ni de plan du site
    m = dist / 'manifest.webmanifest'
    m.write_text(m.read_text(encoding='utf-8').replace('"name": "Lost in Frames"', '"name": "Lost in Frames (test)"')
                 .replace('"short_name": "Lost in Frames"', '"short_name": "LIF test"'), encoding='utf-8')
    for f in ('robots.txt', 'sitemap.xml'):
        (dist / f).unlink(missing_ok=True)
(dist / 'index.html').write_text(out, encoding='utf-8')
# la version du service worker change dès qu'un fichier de l'app change
h = hashlib.sha256()
for f in sorted(p for p in dist.rglob('*') if p.is_file() and p.name != 'sw.js'):
    h.update(f.relative_to(dist).as_posix().encode()); h.update(f.read_bytes())
version = h.hexdigest()[:12]
sw = dist / 'sw.js'
sw.write_text(sw.read_text(encoding='utf-8').replace('__VERSION__', version)
              .replace('__IDB_MEDIA__', 'mediatheque-test' if test else 'mediatheque'), encoding='utf-8')
print('dist/index.html :', len(out), 'octets · version', version)
