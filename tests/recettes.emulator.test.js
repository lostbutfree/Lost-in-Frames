// Recettes partagées (Lost in Sauce) contre les émulateurs Firebase (jamais le vrai service) :
//   npx firebase emulators:exec --only auth,firestore --project demo-lif "node tests/recettes.emulator.test.js"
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
(async () => {
  const a = await user('recette-a@example.test', true), b = await user('recette-b@example.test', true), n = await user('recette-n@example.test', false);
  const R = (o) => Object.assign({nom: 'Pâtes du col', temps: 15, pers: 1, ing: '130 g de pâtes\n1 oignon', etapes: 'Cuis les pâtes 10 min.\nMélange.', at: 1}, o);
  await S.setRecette(a, 'r1abc', R({pseudo: 'Alice'})); await S.setRecette(b, 'r2abc', R({nom: 'Riz du soir', at: 2}));
  // lecture sans compte, la plus récente d'abord
  assert.deepStrictEqual((await S.listRecettes()).map(x => x.nom), ['Riz du soir', 'Pâtes du col']);
  // modifier la sienne ne compte pas
  await S.setRecette(a, 'r1abc', R({temps: 20, at: 3})); assert.strictEqual((await S.listRecettes())[0].temps, 20);
  assert.strictEqual((await S.getDoc(a, 'quotas/' + a.uid)).data.recettes, 1);
  // refus : adresse non vérifiée, chez un autre, champ en trop, trop long, sans compteur, plafond
  await assert.rejects(S.setRecette(n, 'r3abc', R()), denied);
  await assert.rejects(S.setDoc(b, 'recettes/' + a.uid + '-r1abc', R({uid: b.uid})), denied);
  await assert.rejects(S.setRecette(a, 'r4abc', R({email: 'a@b.c'})), denied);
  await assert.rejects(S.setRecette(a, 'r4abc', R({pers: 3})), denied);
  await assert.rejects(S.setRecette(a, 'r4abc', R({nom: 'x'.repeat(61)})), denied);
  await assert.rejects(S.setRecette(a, 'r4abc', R({etapes: 'x'.repeat(4601)})), denied);
  await assert.rejects(S.setDoc(a, 'recettes/' + a.uid + '-rsans', R({uid: a.uid})), denied);
  await S.setDoc(b, 'quotas/' + b.uid, {recettes: 100}); await assert.rejects(S.setRecette(b, 'r9abc', R()), denied);
  await assert.rejects(S.setDoc(b, 'quotas/' + b.uid, {recettes: 0}), denied);
  // la boîte chiffrée de Mon espace
  await S.setDoc(a, 'users/' + a.uid + '/lbf/recettes', {ver: 1, iv: 'aa', ct: 'bb'});
  await assert.rejects(S.getDoc(b, 'users/' + a.uid + '/lbf/recettes'), denied);
  // retirer, puis tout retirer à la suppression du compte
  await S.deleteRecette(a, 'r1abc'); assert.strictEqual((await S.listRecettes()).length, 1);
  await S.setRecette(a, 'r5abc', R()); await S.deleteMine(a, 'recettes');
  assert.deepStrictEqual((await S.listRecettes()).map(x => x.nom), ['Riz du soir']);
  console.log('recettes : ok');
})().catch(e => { console.error(e); process.exit(1); });
