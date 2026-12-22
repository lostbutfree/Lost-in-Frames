// Prises de pêche partagées contre les émulateurs Firebase (jamais le vrai service) :
//   npx firebase emulators:exec --only auth,firestore --project demo-lif "node tests/prises.emulator.test.js"
const assert = require('assert');
const AUTH = 'http://127.0.0.1:9099', FS = 'http://127.0.0.1:8080', PID = 'demo-lif';
globalThis.LIF_FIREBASE_EMULATOR = {auth: AUTH, firestore: FS};
require('../src/sync_firebase.js');
const S = globalThis.LIFSync; S.CONFIG.projectId = PID;
const json = r => r.json();
async function user(email, verified){
  let s = await S.signUp(email, 'mot-de-passe-de-test');
  if (verified){ await S.sendVerifyEmail(s); const c = (await fetch(`${AUTH}/emulator/v1/projects/${PID}/oobCodes`).then(json)).oobCodes.filter(x => x.email === email).pop(); await fetch(c.oobLink); }
  return S.refresh(s);
}
const denied = e => e.code === 'PERMISSION_DENIED';
const photo = 'data:image/jpeg;base64,' + 'A'.repeat(1000);
(async () => {
  // n'importe quel compte Lost but Free (pas besoin d'être invité à Lost in Frames)
  const a = await user('prise-a@example.test', true), b = await user('prise-b@example.test', true), n = await user('prise-n@example.test', false);
  await S.setPrise(a, 'p1abc', {esp: 'Brochet', ta: 72, po: 3200, date: '2026-12-20', pseudo: 'Alice', lac: 'Lac de test', lat: 50.1, lon: 4.2, photo, at: 1});
  await S.setPrise(b, 'p2abc', {esp: 'Perche commune', ta: 24.5, date: '2026-12-21', at: 2});
  // lecture sans compte
  let l = await S.listPrises();
  assert.deepStrictEqual(l.map(x => x.esp), ['Perche commune', 'Brochet']);
  assert.strictEqual(l[1].lac, 'Lac de test'); assert.strictEqual(l[0].lat, undefined);
  // modifier la sienne
  await S.setPrise(a, 'p1abc', {esp: 'Brochet', ta: 75, date: '2026-12-20', at: 3});
  l = await S.listPrises(); assert.strictEqual(l[0].ta, 75); assert.strictEqual(l[0].photo, undefined);
  // refus : adresse non vérifiée, chez un autre, champ en trop, photo pas jpeg, trop grande taille
  await assert.rejects(S.setPrise(n, 'p3abc', {esp: 'Carpe', date: '2026-12-21', at: 4}), denied);
  await assert.rejects(S.setDoc(b, 'prises/' + a.uid + '-p1abc', {uid: b.uid, esp: 'X', date: '2026-12-21', at: 5}), denied);
  await assert.rejects(S.setDoc(b, 'prises/' + a.uid + '-p1abc', {uid: a.uid, esp: 'X', date: '2026-12-21', at: 5}), denied);
  await assert.rejects(S.setPrise(a, 'p4abc', {esp: 'Carpe', date: '2026-12-21', at: 6, email: 'a@b.c'}), denied);
  await assert.rejects(S.setPrise(a, 'p4abc', {esp: 'Carpe', date: '2026-12-21', at: 6, photo: 'data:text/html;base64,AAAA'}), denied);
  await assert.rejects(S.setPrise(a, 'p4abc', {esp: 'Carpe', date: '2026-12-21', at: 6, ta: 900}), denied);
  await assert.rejects(S.deletePrise(Object.assign({}, b, {uid: a.uid}), 'p1abc'), denied);
  // compteur : une création = +1, une modification ne compte pas ; sans compteur, création refusée ; plafond à 300
  assert.strictEqual((await S.getDoc(a, 'quotas/' + a.uid)).data.prises, 1);
  await assert.rejects(S.setDoc(a, 'prises/' + a.uid + '-psanscompte', {uid: a.uid, esp: 'Carpe', date: '2026-12-21', at: 6}), denied);
  await S.setDoc(b, 'quotas/' + b.uid, {prises: 300});
  await assert.rejects(S.setPrise(b, 'p9abc', {esp: 'Carpe', date: '2026-12-21', at: 6}), denied);
  await S.setPrise(b, 'p2abc', {esp: 'Perche commune', ta: 25, date: '2026-12-21', at: 2});   // modifier reste possible
  // retirer, puis tout retirer à la suppression du compte
  await S.setPrise(a, 'p5abc', {esp: 'Gardon', date: '2026-12-22', at: 7});
  await S.deletePrise(a, 'p5abc'); assert.strictEqual((await S.listPrises()).length, 2);
  await S.deletePrises(a);
  l = await S.listPrises(); assert.deepStrictEqual(l.map(x => x.esp), ['Perche commune']);
  // livre d'or : badge membre
  const h1 = 'a'.repeat(64), h2 = 'b'.repeat(64);
  await S.setMembreLivre(a, h1); await S.setMembreLivre(b, h2);
  assert.deepStrictEqual((await S.listMembresLivre()).sort(), [h1, h2]);
  await assert.rejects(S.setMembreLivre(b, h1), e => e.code === 'ALREADY_EXISTS' || denied(e));
  await assert.rejects(S.setMembreLivre(n, 'c'.repeat(64)), denied);
  await assert.rejects(S.setMembreLivre(a, 'pas-une-empreinte'), denied);
  await S.deleteMine(a, 'livre_membres');
  assert.deepStrictEqual(await S.listMembresLivre(), [h2]);
  console.log('prises partagées et badge du livre d\u2019or : tous les tests passent');
})().catch(e => { console.error(e); process.exit(1); });
