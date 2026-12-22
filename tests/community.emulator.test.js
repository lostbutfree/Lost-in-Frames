// Communauté (classements, répliques, cœurs) contre les émulateurs Firebase (jamais le vrai service) :
//   npx firebase emulators:exec --only auth,firestore --project demo-lif "node tests/community.emulator.test.js"
const assert = require('assert');
const AUTH = 'http://127.0.0.1:9099', FS = 'http://127.0.0.1:8080', PID = 'demo-lif';
globalThis.LIF_FIREBASE_EMULATOR = {auth: AUTH, firestore: FS};
require('../src/sync_firebase.js');
const S = globalThis.LIFSync; S.CONFIG.projectId = PID;
const json = r => r.json();
const invite = email => fetch(`${FS}/v1/projects/${PID}/databases/(default)/documents/invites/${encodeURIComponent(email)}`, {method: 'PATCH', headers: {Authorization: 'Bearer owner', 'Content-Type': 'application/json'}, body: JSON.stringify({fields: {nom: {stringValue: 'test'}}})});
async function user(email, invited){
  let s = await S.signUp(email, 'mot-de-passe-de-test');
  await S.sendVerifyEmail(s);
  const c = (await fetch(`${AUTH}/emulator/v1/projects/${PID}/oobCodes`).then(json)).oobCodes.filter(x => x.email === email).pop();
  await fetch(c.oobLink);
  if (invited) await invite(email);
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
  // refus : trop long, écrire chez un autre, non invité, champ en trop
  await assert.rejects(S.setQuote(a, 'movie-11', 'x'.repeat(201), 'T'), denied);
  await assert.rejects(S.setQuote(Object.assign({}, a, {uid: b.uid}), 'movie-11', 'Coucou', 'T'), denied);
  await assert.rejects(S.setQuote(x, 'movie-11', 'Coucou', 'T'), denied);
  await assert.rejects(S.getQuotes(x, 'movie-11'), denied);
  await assert.rejects(S.setDoc(a, 'ratings/movie-11/quotes/' + a.uid, {t: 'Coucou', n: 'T', at: 1, email: 'a@b.c'}), denied);
  await assert.rejects(S.setHeart(x, 'movie-11', a.uid), denied);
  // suppression du compte : tout ce qui est public part aussi
  await S.setHeart(a, 'movie-11', a.uid);
  await S.deletePublic(a);
  const after = await S.communityTop(b);
  assert.deepStrictEqual(after.follows, {'tv-2': 1}); assert.deepStrictEqual(after.seen, {}); assert.deepStrictEqual(after.rated, {'movie-11': {sum: 4, c: 1}});
  q = await S.getQuotes(b, 'movie-11'); assert.strictEqual(q.quotes.length, 0);
  assert.strictEqual((await S.scanGroup(b, 'hearts')).length, 0);
  console.log('communauté : tous les tests passent');
})().catch(e => { console.error(e); process.exit(1); });
