// Notes de la communauté contre les émulateurs Firebase (jamais le vrai service) :
//   npx firebase emulators:exec --only auth,firestore --project demo-lif "node tests/ratings.emulator.test.js"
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
(async () => {
  const a = await user('note-a@example.test', true), b = await user('note-b@example.test', true), x = await user('note-x@example.test', false);
  await S.pushVotes(a, [{key: 'movie-603', n: 5}, {key: 'tv-1399', n: 3}]);
  await S.pushVotes(b, [{key: 'movie-603', n: 4}]);
  let r = await S.getRating(a, 'movie-603'); assert.strictEqual(r.count, 2); assert.strictEqual(r.avg, 4.5);
  r = await S.getRating(b, 'tv-1399'); assert.strictEqual(r.count, 1); assert.strictEqual(r.avg, 3);
  r = await S.getRating(b, 'movie-1'); assert.strictEqual(r.count, 0); assert.strictEqual(r.avg, null);
  // changer puis retirer sa note
  await S.pushVotes(a, [{key: 'movie-603', n: 2}]); r = await S.getRating(a, 'movie-603'); assert.strictEqual(r.avg, 3);
  await S.pushVotes(a, [{key: 'movie-603', n: 0}]); r = await S.getRating(a, 'movie-603'); assert.strictEqual(r.count, 1);
  // refus : note hors 1..5, note d'un autre, compte non invité
  await assert.rejects(S.pushVotes(a, [{key: 'movie-603', n: 9}]), e => e.code === 'PERMISSION_DENIED');
  await assert.rejects(S.pushVotes(Object.assign({}, a, {uid: b.uid}), [{key: 'movie-603', n: 1}]), e => e.code === 'PERMISSION_DENIED');
  await assert.rejects(S.pushVotes(x, [{key: 'movie-603', n: 5}]), e => e.code === 'PERMISSION_DENIED');
  await assert.rejects(S.getRating(x, 'movie-603'), e => e.code === 'PERMISSION_DENIED');
  // en ligne : seulement {n}, rien d'autre
  const raw = await fetch(`${FS}/v1/projects/${PID}/databases/(default)/documents/ratings/movie-603/votes/${b.uid}`, {headers: {Authorization: 'Bearer owner'}}).then(json);
  assert.deepStrictEqual(Object.keys(raw.fields), ['n']);
  // séries suivies : on compte les comptes, rien d'autre
  await S.pushFollows(a, [{key: 'tv-1399', on: true}]); await S.pushFollows(b, [{key: 'tv-1399', on: true}]);
  r = await S.getRating(a, 'tv-1399'); assert.strictEqual(r.followers, 2); assert.strictEqual(r.count, 1);
  await S.pushFollows(b, [{key: 'tv-1399', on: false}]); r = await S.getRating(a, 'tv-1399'); assert.strictEqual(r.followers, 1);
  await assert.rejects(S.pushFollows(Object.assign({}, a, {uid: b.uid}), [{key: 'tv-1399', on: true}]), e => e.code === 'PERMISSION_DENIED');
  await assert.rejects(S.pushFollows(x, [{key: 'tv-1399', on: true}]), e => e.code === 'PERMISSION_DENIED');
  console.log('notes de la communauté : tous les tests passent');
})().catch(e => { console.error(e); process.exit(1); });
