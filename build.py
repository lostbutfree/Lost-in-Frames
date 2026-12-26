# Lost in Frames vit maintenant dans le site Lost but Free (dépôt du site, dossier source-lost-in-frames/).
# Ici, on publie seulement la page « a déménagé » : dist/index.html, un service worker qui efface l'ancienne copie
# hors ligne, et les images. L'ancien code (src/, tests/) reste là pour mémoire : il n'est plus publié.
import base64, hashlib, os, pathlib, re, shutil
root = pathlib.Path(__file__).parent
# PROD = seulement lostinframes/lostinframes.github.io ; tout le reste est le site de TEST (stockage du navigateur en « -test »)
test = os.environ.get('GITHUB_REPOSITORY', '').lower() != 'lostinframes/lostinframes.github.io' or os.environ.get('LIF_ENV') == 'test'
NOUVELLE = 'https://lostbutfree.github.io/' + ('lostbutfree-claude/' if test else '') + 'lost-in-frames/'
REGLAGES = "['mediatheque_sortmode', 'mediatheque_sortorder', 'mediatheque_cardsize', 'lif_anti_spoil', 'lif_share_notes', 'mediatheque_share_name']"
out = ((root / 'renvoi/index.html').read_text(encoding='utf-8').replace('__NOUVELLE__', NOUVELLE)
       .replace('__SUFFIXE__', '-test' if test else '').replace('__REGLAGES__', REGLAGES)
       .replace('__ROBOTS__', '<meta name="robots" content="noindex, nofollow">\n' if test else ''))
empreintes = ' '.join("'sha256-" + base64.b64encode(hashlib.sha256(m.encode('utf-8')).digest()).decode() + "'"
                      for m in re.findall(r'<script>(.*?)</script>', out, re.S))
out = out.replace('__CSP__', '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src ' + empreintes +
                  "; style-src 'unsafe-inline'; img-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'\">", 1)
assert not re.search(r'__[A-Z]+__', out), 'repère oublié'
dist = root / 'dist'
if dist.exists():
    shutil.rmtree(dist)
shutil.copytree(root / 'web', dist)
(dist / 'sitemap.xml').unlink(missing_ok=True)
if test:
    (dist / 'robots.txt').unlink(missing_ok=True)
(dist / 'index.html').write_text(out, encoding='utf-8')
shutil.copy(root / 'renvoi/sw.js', dist / 'sw.js')
print('dist/index.html :', len(out), 'octets · vers', NOUVELLE)
