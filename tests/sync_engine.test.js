// Tests du moteur de synchro : deux (ou trois) appareils, un faux serveur en mémoire qui se comporte comme Firestore
// (versions, écriture groupée refusée si quelqu'un a écrit entre-temps), et le vrai chiffrement.
const assert = require('assert');
require('../src/crypto.js'); require('../src/sync_engine.js');
const C = globalThis.LIFCrypto, E = globalThis.LIFSyncEngine;

function fakeServer(){
  const docs = new Map(); let clock = 0; const tick = () => 't' + String(++clock).padStart(6, '0');
  const srv = {docs, commits: 0, hook: null,
    async getManifest(){ const d = docs.get('manifest'); return d ? {packs: Object.assign({}, d.data), updateTime: d.at} : {packs: {}, updateTime: null}; },
    async getPacks(names){ const o = {}; for (const n of names){ const d = docs.get('packs/' + n); if (d) o[n] = {ver: d.data.ver, sealed: d.data.sealed, updateTime: d.at}; } return o; },
    async commit(writes, man){
      if (srv.hook){ const h = srv.hook; srv.hook = null; await h(); }
      const check = (k, at) => { const d = docs.get(k); if (at ? (!d || d.at !== at) : !!d) throw Object.assign(new Error('conflit'), {code: at ? 'FAILED_PRECONDITION' : 'ALREADY_EXISTS'}); };
      for (const w of writes) check('packs/' + w.name, w.updateTime);
      check('manifest', man.updateTime);
      const at = tick(), packTimes = {};
      for (const w of writes){ docs.set('packs/' + w.name, {data: {ver: w.ver, sealed: w.sealed}, at}); packTimes[w.name] = at; }
      docs.set('manifest', {data: man.packs, at});
      srv.commits++;
      return {packTimes, manifestTime: at};
    }};
  return srv;
}
function kvMem(){ const m = new Map(); return {getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k)}; }
let fakeNow = 1_000_000;
async function device(name, srv, key, uid){
  const app = {state: {}, custom: [], catalog: {version: 3, films: [], animeMovies: [], shows: []}};
  const kv = kvMem();
  const eng = E.create({kv, deviceId: name, now: () => fakeNow, remote: srv,
    seal: (n, v, obj) => C.sealPack(key, uid, n, v, obj), open: (n, v, s) => C.openPack(key, uid, n, v, s),
    collections: [
      {name: 'state', parts: 16, read: () => app.state, write: m => { app.state = m; }},
      {name: 'custom', read: () => Object.fromEntries(app.custom.map(c => [c.id, c])), write: m => { app.custom = Object.values(m); }},
      {name: 'catalog', pack: id => id, read: () => app.catalog.films.length ? {films: app.catalog.films} : {},   // pas de catalogue tant qu'aucun scan
       write: m => { app.catalog.films = m.films || []; }}
    ]});
  return {app, eng, kv};
}
(async () => {
  const t0 = Date.now();
  const ring = await C.createKeyring('phrase de test commune');
  const key = ring.deviceKey, uid = 'u1', srv = fakeServer();
  const A = await device('A-msi', srv, key, uid), B = await device('B-a53', srv, key, uid);

  // 1. A coche, envoie ; B reçoit
  A.app.state['i-film-x-2000'] = {vu: true, at: 1};
  A.app.catalog.films = [{id: 'i-film-x-2000', title: 'X'}];
  assert.strictEqual(A.eng.scan(), 2, 'deux changements en attente (une coche + le catalogue)');
  let r = await A.eng.sync(); assert.strictEqual(r.pushed, 2);
  assert.strictEqual(A.eng.pending(), 0);
  r = await B.eng.sync(); assert(r.applied >= 2);
  assert.deepStrictEqual(B.app.state['i-film-x-2000'], {vu: true, at: 1});
  assert.strictEqual(B.app.catalog.films[0].title, 'X');
  assert.strictEqual((await B.eng.sync()).pushed, 0, 'rien à renvoyer après réception');
  // en ligne : rien de lisible
  const raw = JSON.stringify([...srv.docs.values()]);
  assert(!raw.includes('i-film-x') && !raw.includes('"X"'), 'paquets illisibles côté serveur');

  // 2. deux appareils hors ligne modifient des choses différentes : rien n'est perdu
  fakeNow += 1000;
  A.app.state['e-serie-s-1-1'] = {vu: true, at: 2};
  B.app.custom.push({id: 'wish-1', title: 'Envie', wish: true});
  B.app.state['e-serie-s-1-2'] = {vu: true, at: 3};
  assert.strictEqual(B.eng.scan(), 2, 'hors ligne : 2 changements en attente');
  await A.eng.sync(); await B.eng.sync(); await A.eng.sync();
  for (const D of [A, B]){
    assert(D.app.state['e-serie-s-1-1'] && D.app.state['e-serie-s-1-2'] && D.app.state['i-film-x-2000'], D.eng + ' a tout');
    assert.strictEqual(D.app.custom.length, 1);
  }

  // 3. même entrée modifiée des deux côtés : la plus récente gagne, partout
  fakeNow += 1000; A.app.state['i-film-x-2000'] = {vu: true, at: 1, note: 3}; A.eng.scan();
  fakeNow += 1000; B.app.state['i-film-x-2000'] = {vu: true, at: 1, note: 5}; B.eng.scan();
  await A.eng.sync(); await B.eng.sync(); await A.eng.sync();
  assert.strictEqual(A.app.state['i-film-x-2000'].note, 5); assert.strictEqual(B.app.state['i-film-x-2000'].note, 5);
  // égalité parfaite d'horodatage : le plus grand identifiant d'appareil gagne, des deux côtés
  fakeNow += 1000; A.app.state['tm-1'] = {vu: true, n: 'A'}; B.app.state['tm-1'] = {vu: true, n: 'B'};
  await A.eng.sync(); await B.eng.sync(); await A.eng.sync();
  assert.strictEqual(A.app.state['tm-1'].n, 'B'); assert.strictEqual(B.app.state['tm-1'].n, 'B');

  // 4. suppression : propagée, et pas ressuscitée par l'autre appareil
  fakeNow += 1000; delete B.app.state['tm-1']; B.app.custom = [];
  await B.eng.sync(); await A.eng.sync(); await B.eng.sync();
  assert(!('tm-1' in A.app.state) && !A.app.custom.length, 'suppression reçue');
  assert(!('tm-1' in B.app.state), 'pas ressuscitée');

  // 5. deux appareils écrivent au même moment : le second relit, refusionne, renvoie
  fakeNow += 1000; A.app.state['e-a'] = {vu: true}; B.app.state['e-b'] = {vu: true};
  srv.hook = () => B.eng.sync();             // B passe juste avant l'écriture de A
  const before = srv.commits; await A.eng.sync();
  assert.strictEqual(srv.commits, before + 2, 'B puis A (après nouvel essai)');
  await B.eng.sync();
  assert(A.app.state['e-b'] && B.app.state['e-a'], 'les deux écritures concurrentes sont gardées');

  // 6. un troisième appareil (nouveau téléphone) reçoit tout
  const N = await device('C-new', srv, key, uid); await N.eng.sync();
  assert.deepStrictEqual(Object.keys(N.app.state).sort(), Object.keys(A.app.state).sort());

  // 7. garde-fou : une collection lue vide d'un coup ne part pas en ligne
  for (let i = 0; i < 30; i++) A.app.state['e-x-' + i] = {vu: true};
  await A.eng.sync(); const snap = srv.commits;
  A.app.state = {};
  await assert.rejects(A.eng.sync(), e => e.code === 'MASS_DELETE');
  assert.strictEqual(srv.commits, snap, 'rien envoyé');
  await B.eng.sync(); assert(B.app.state['e-x-29'], 'les autres appareils gardent tout');
  A.app.state = JSON.parse(JSON.stringify(B.app.state));   // la vraie lecture revient
  assert.strictEqual((await A.eng.sync()).pushed, 0);

  // 8. mauvaise clé : erreur claire, rien d'écrasé
  const other = await C.createKeyring('une autre phrase de test');
  const X = await device('D-x', srv, other.deviceKey, uid);
  await assert.rejects(X.eng.sync(), /illisible/);

  // 9. les identifiants se répartissent sur les 16 morceaux
  const parts = new Set(); for (let i = 0; i < 2000; i++) parts.add(A.eng.packOf('state', 'e-serie-' + i)); assert.strictEqual(parts.size, 16);
  // 10. un appareil qui avait déjà des données avant sa première synchro : ce qui est en ligne gagne
  //     en cas de désaccord, ce qu'il est seul à avoir est quand même envoyé
  const P = await device('Z-old', srv, key, uid);
  P.app.state['e-a'] = {vu: false, ancien: true}; P.app.state['seulement-ici'] = {vu: true};
  fakeNow += 1000; await P.eng.sync(); await A.eng.sync();
  assert.deepStrictEqual(P.app.state['e-a'], A.app.state['e-a']); assert(!A.app.state['e-a'].ancien, 'l\u2019ancien n\u2019écrase pas');
  assert(A.app.state['seulement-ici'], 'le reste est envoyé');
  console.log('synchro : tous les tests passent (' + (Date.now() - t0) + ' ms)');
})().catch(e => { console.error('ÉCHEC', e); process.exit(1); });
