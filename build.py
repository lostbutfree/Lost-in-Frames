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
# le site de test (/dev/, branche dev, ou build local) ne doit pas apparaître dans Google
prod = os.environ.get('GITHUB_REF_NAME') == 'main'
out = out.replace('__ROBOTS__', '' if prod else '<meta name="robots" content="noindex, nofollow">\n')
dist = root / 'dist'
if dist.exists():
    shutil.rmtree(dist)
shutil.copytree(root / 'web', dist)
(dist / 'index.html').write_text(out, encoding='utf-8')
# la version du service worker change dès qu'un fichier de l'app change
h = hashlib.sha256()
for f in sorted(p for p in dist.rglob('*') if p.is_file() and p.name != 'sw.js'):
    h.update(f.relative_to(dist).as_posix().encode()); h.update(f.read_bytes())
version = h.hexdigest()[:12]
sw = dist / 'sw.js'
sw.write_text(sw.read_text(encoding='utf-8').replace('__VERSION__', version), encoding='utf-8')
print('dist/index.html :', len(out), 'octets · version', version)
