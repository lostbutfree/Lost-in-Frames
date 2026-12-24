// Communauté (classements, répliques, cœurs) contre les émulateurs Firebase (jamais le vrai service) :
//   npx firebase emulators:exec --only auth,firestore --project demo-lif "node tests/community.emulator.test.js"
const assert = require('assert');
const AUTH = 'http://127.0.0.1:9099', FS = 'http://127.0.0.1:8080', PID = 'demo-lif';
globalThis.LIF_FIREBASE_EMULATOR = {auth: AUTH, firestore: FS};
require('../src/sync_firebase.js');
const S = globalThis.LIFSync; S.CONFIG.projectId = PID;
const json = r => r.json();
async function user(email, verified){
  let s = await S.signUp(email, 'mot-de-passe-de-test');
  if (!verified) return s;
  await S.sendVerifyEmail(s);
  const c = (await fetch(`${AUTH}/emulator/v1/projects/${PID}/oobCodes`).then(json)).oobCodes.filter(x => x.email === email).pop();
  await fetch(c.oobLink);
  return S.refresh(s);
}
const denied = e => e.code === 'PERMISSION_DENIED';
(async () => {
  const a = await user('comm-a@example.test', true), b = await user('comm-b@example.test', true), x = await user('comm-x@example.test', false);
  // classements
  await S.pushFollows(a, [{key: 'tv-1', on: true}, {key: 'tv-2', on: true}]); await S.pushFollows(b, [{key: 'tv-2', on: true}]);
  await S.pushSeen(a, [{key: 'movie-10', on: true}, {key: 'movie-11', on: true}]); await S.pushSeen(b, [{key: 'movie-11', on: true}]);
  await S.pushVotes(a, [{key: 'movie-11', n: 5}, {key: 'movie-10', n: 2}]); await S.pushVotes(b, [{key: 'movie-11', n: 4}]);
  const t = await S.communityTop(a);
  assert.deepStrictEqual(t.follows, {'tv-1': 1, 'tv-2': 2});
  assert.deepStrictEqual(t.seen, {'movie-10': 1, 'movie-11': 2});
  assert.deepStrictEqual(t.rated['movie-11'], {sum: 9, c: 2});
  await S.pushSeen(b, [{key: 'movie-11', on: false}]); assert.strictEqual((await S.communityTop(b)).seen['movie-11'], 1);
  await assert.rejects(S.communityTop(x), denied);
  await assert.rejects(S.pushSeen(x, [{key: 'movie-10', on: true}]), denied);
  await assert.rejects(S.pushSeen(Object.assign({}, a, {uid: b.uid}), [{key: 'movie-10', on: true}]), denied);
  // répliques
  await S.setQuote(a, 'movie-11', 'Je suis ton père.', 'Star Wars');
  await S.setQuote(b, 'movie-11', 'Que la force soit avec toi.', 'Star Wars');
  await S.setHeart(b, 'movie-11', a.uid);
  let q = await S.getQuotes(a, 'movie-11');
  assert.strictEqual(q.quotes.length, 2); assert.strictEqual(q.quotes[0].uid, a.uid); assert.strictEqual(q.quotes[0].hearts, 1);
  assert.strictEqual(q.quotes[0].mine, true); assert.strictEqual(q.myHeart, null);
  q = await S.getQuotes(b, 'movie-11'); assert.strictEqual(q.myHeart, a.uid);
  // un seul cœur : le déplacer, puis le retirer
  await S.setHeart(b, 'movie-11', b.uid); q = await S.getQuotes(a, 'movie-11');
  assert.strictEqual(q.quotes.find(z => z.uid === a.uid).hearts, 0); assert.strictEqual(q.quotes.find(z => z.uid === b.uid).hearts, 1);
  await S.setHeart(b, 'movie-11', null); q = await S.getQuotes(a, 'movie-11'); assert.ok(q.quotes.every(z => z.hearts === 0));
  // modifier puis retirer sa réplique
  await S.setQuote(a, 'movie-11', 'Non, je suis ton père.', 'Star Wars');
  q = await S.getQuotes(b, 'movie-11'); assert.strictEqual(q.quotes.find(z => z.uid === a.uid).t, 'Non, je suis ton père.');
  const all = await S.allQuotes(a); assert.strictEqual(all.length, 2); assert.ok(all.every(z => z.n === 'Star Wars'));
  await S.setQuote(b, 'movie-11', '', ''); assert.strictEqual((await S.getQuotes(a, 'movie-11')).quotes.length, 1);
  // refus : trop long, écrire chez un autre, adresse non vérifiée, champ en trop
  await assert.rejects(S.setQuote(a, 'movie-11', 'x'.repeat(201), 'T'), denied);
  await assert.rejects(S.setQuote(Object.assign({}, a, {uid: b.uid}), 'movie-11', 'Coucou', 'T'), denied);
  await assert.rejects(S.setQuote(x, 'movie-11', 'Coucou', 'T'), denied);
  await assert.rejects(S.getQuotes(x, 'movie-11'), denied);
  await assert.rejects(S.setDoc(a, 'ratings/movie-11/quotes/' + a.uid, {t: 'Coucou', n: 'T', at: 1, email: 'a@b.c'}), denied);
  await assert.rejects(S.setHeart(x, 'movie-11', a.uid), denied);
  await assert.rejects(S.pushVotes(a, [{key: 'pirate-1', n: 5}]), denied);   // pas une œuvre
  // signalements : la réplique disparaît pour qui la signale, puis pour tous à partir de 3 comptes
  await S.setQuote(a, 'movie-20', 'Réplique à signaler', 'Film');
  const c = await user('comm-c@example.test', true), d = await user('comm-d@example.test', true), z = await user('comm-z@example.test', true);
  const vues = async s => (await S.getQuotes(s, 'movie-20')).quotes.length;
  const at = (await S.getQuotes(b, 'movie-20')).quotes[0].at;
  await S.reportQuote(b, 'movie-20', a.uid, at);
  assert.strictEqual(await vues(b), 0); assert.strictEqual(await vues(z), 1);
  assert.ok(!(await S.allQuotes(b)).some(y => y.key === 'movie-20')); assert.ok((await S.allQuotes(z)).some(y => y.key === 'movie-20'));
  await S.reportQuote(b, 'movie-20', a.uid, at); assert.strictEqual(await vues(z), 1);   // deux fois le même compte = un seul
  await S.reportQuote(c, 'movie-20', a.uid, at); await S.reportQuote(d, 'movie-20', a.uid, at);
  assert.strictEqual(await vues(z), 0); assert.strictEqual(await vues(a), 1);   // l'auteur garde la main sur la sienne
  await S.setQuote(a, 'movie-20', 'Réplique corrigée', 'Film'); assert.strictEqual(await vues(z), 1);
  await assert.rejects(S.reportQuote(a, 'movie-20', a.uid, at), denied);        // la sienne
  await assert.rejects(S.reportQuote(b, 'movie-20', c.uid, at), denied);        // réplique qui n'existe pas
  await assert.rejects(S.reportQuote(x, 'movie-20', a.uid, at), denied);        // adresse non vérifiée
  await assert.rejects(S.setDoc(b, 'ratings/movie-20/reports/' + c.uid + '-' + a.uid, {q: a.uid, a: at}), denied);   // au nom d'un autre
  await S.deletePublic(b); assert.strictEqual((await S.scanGroup(z, 'reports')).filter(r => r.uid.startsWith(b.uid)).length, 0);
  await S.pushVotes(b, [{key: 'movie-11', n: 4}]); await S.pushFollows(b, [{key: 'tv-2', on: true}]);
  // suppression du compte : tout ce qui est public part aussi
  await S.setHeart(a, 'movie-11', a.uid);
  await S.deletePublic(a);
  const after = await S.communityTop(b);
  assert.deepStrictEqual(after.follows, {'tv-2': 1}); assert.deepStrictEqual(after.seen, {}); assert.deepStrictEqual(after.rated, {'movie-11': {sum: 4, c: 1}});
  q = await S.getQuotes(b, 'movie-11'); assert.strictEqual(q.quotes.length, 0);
  assert.strictEqual((await S.scanGroup(b, 'hearts')).length, 0);
  console.log('communauté : tous les tests passent');
})().catch(e => { console.error(e); process.exit(1); });
