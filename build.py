# Assemble l'app en un seul fichier : dist/index.html
import pathlib
root = pathlib.Path(__file__).parent
logic = (root / 'src/scan_logic.js').read_text(encoding='utf-8')
seed = (root / 'src/seed_empty.json').read_text(encoding='utf-8').replace('</', '<\\/')
tpl = (root / 'src/app_template.html').read_text(encoding='utf-8')
out = tpl.replace('__SCAN_LOGIC__', logic).replace('__SEED__', seed)
(root / 'dist').mkdir(exist_ok=True)
(root / 'dist/index.html').write_text(out, encoding='utf-8')
print('dist/index.html :', len(out), 'octets')
