// Tests du compte contre les émulateurs Firebase (jamais le vrai service) :
//   npx firebase emulators:exec --only auth,firestore --project demo-lif "node tests/account.emulator.test.js"
const assert = require('assert');
const AUTH = 'http://127.0.0.1:9099', FS = 'http://127.0.0.1:8080', PID = 'demo-lif';
globalThis.LIF_FIREBASE_EMULATOR = {auth: AUTH, firestore: FS};
// KV minimal en mémoire, comme sur un appareil
function makeKV(){ const m = new Map(), keys = new Map(); return {getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k),
  putKey: async (n, k) => keys.set(n, k), getKey: async n => keys.get(n) || null, delKey: async n => keys.delete(n), _m: m}; }
require('../src/crypto.js'); require('../src/sync_firebase.js'); require('../src/account.js');
globalThis.LIFSync.CONFIG.projectId = PID;
const A = globalThis.LIFAccount, S = globalThis.LIFSync, C = globalThis.LIFCrypto;
const json = r => r.json();
const oob = async (email, type) => (await fetch(`${AUTH}/emulator/v1/projects/${PID}/oobCodes`).then(json)).oobCodes.filter(c => c.email === email && c.requestType === type).pop();
const verifyLink = async email => { const c = await oob(email, 'VERIFY_EMAIL'); await fetch(c.oobLink); };
const invite = email => fetch(`${FS}/v1/projects/${PID}/databases/(default)/documents/invites/${encodeURIComponent(email)}`, {method: 'PATCH', headers: {Authorization: 'Bearer owner', 'Content-Type': 'application/json'}, body: JSON.stringify({fields: {nom: {stringValue: 'test'}}})});
const adminGet = path => fetch(`${FS}/v1/projects/${PID}/databases/(default)/documents/${path}`, {headers: {Authorization: 'Bearer owner'}}).then(json);
(async () => {
  const email = 'alice@example.test', phrase = 'phrase de test pour alice';
  // --- appareil 1 : inscription ---
  globalThis.KV = makeKV();
  await assert.rejects(A.create(email, 'court'), /trop courte/);
  const {recoveryCode} = await A.create(email, phrase);
  assert.match(recoveryCode, /^(\w{4}-){6}\w{4}$/);
  let st = await A.status(); assert(st.hasAccount && st.unlocked && st.pendingKeyring && !st.verified);
  await assert.rejects(A.finishSetup(), /pas encore vérifiée/);
  await verifyLink(email);
  // e-mail vérifié, PAS invitée : le compte Lost but Free s'ouvre (trousseau en ligne)…
  st = await A.finishSetup(); assert(st.verified && !st.pendingKeyring);
  {
    const s = await A.freshSession();
    // … son espace Lost but Free est à elle…
    const P = 'users/' + s.uid + '/lbf/', pk = n => ({ver: n, iv: 'aXY=', ct: 'Y3Q' + n});
    const w1 = await S.setDoc(s, P + 'profil', pk(1), {mustNotExist: true});
    // écriture « seulement si personne n'a écrit entre-temps » (mes spots) : passe avec la bonne date, refusée sinon
    const w2 = await S.setDoc(s, P + 'profil', pk(2), {updateTime: w1.updateTime});
    assert(w2.updateTime && w2.updateTime !== w1.updateTime);
    await assert.rejects(S.setDoc(s, P + 'profil', pk(3), {updateTime: w1.updateTime}), e => e.code === 'FAILED_PRECONDITION');
    assert.strictEqual((await S.getDoc(s, P + 'profil')).data.ver, 2);
    // limites de l'espace perso : seulement les documents prévus, des paquets, et pas trop gros
    // une nouvelle photo passe par le compteur (setCounted) ; sans lui, refusée
    await assert.rejects(S.setDoc(s, P + 'piece-pnocount1', pk(1)), e => e.code === 'PERMISSION_DENIED');
    await S.setCounted(s, P + 'piece-pabc123xyz', pk(1), 'pieces');
    await S.setCounted(s, P + 'piece-pabc123xyz', pk(2), 'pieces');   // nouvel essai : simple mise à jour, pas recomptée
    await S.setDoc(s, P + 'piece-pabc123xyz', {vide: true});
    assert.strictEqual((await S.getDoc(s, 'quotas/' + s.uid)).data.pieces, 1);
    // plafond atteint : plus de nouvelle photo
    await S.setDoc(s, 'quotas/' + s.uid, {pieces: 300});
    await assert.rejects(S.setCounted(s, P + 'piece-ptropxyz1', pk(1), 'pieces'), e => e.code === 'PERMISSION_DENIED');
    await assert.rejects(S.setDoc(s, 'quotas/' + s.uid, {pieces: 0}), e => e.code === 'PERMISSION_DENIED');   // le compteur ne redescend pas
    await assert.rejects(S.setDoc(s, P + 'n-importe-quoi', pk(1)), e => e.code === 'PERMISSION_DENIED');
    await assert.rejects(S.setDoc(s, P + 'spots', {ver: 1, iv: 'x', ct: 'y', pub: 'texte en clair'}), e => e.code === 'PERMISSION_DENIED');
    await assert.rejects(S.setDoc(s, P + 'carnet', {ver: 1, iv: 'x', ct: 'x'.repeat(600001)}), e => e.code === 'PERMISSION_DENIED');
    await assert.rejects(S.setDoc(s, P + 'spots/sous/dossier', pk(1)), e => e.code === 'PERMISSION_DENIED');
    await assert.rejects(S.setDoc(s, 'users/' + s.uid + '/meta/keyring', {v: 1, cadeau: 'x'.repeat(1000)}), e => e.code === 'PERMISSION_DENIED');
    // … mais Lost in Frames reste fermée tant qu'elle n'est pas invitée
    await assert.rejects(S.setDoc(s, 'users/' + s.uid + '/packs/state-00', {ver: 1}), e => e.code === 'PERMISSION_DENIED');
    await assert.rejects(S.getManifest(s), e => e.code === 'PERMISSION_DENIED');
  }
  await invite(email);
  await S.getManifest(await A.freshSession());
  // ce que le service stocke : rien de lisible
  const raw = JSON.stringify(await adminGet(`users/${A.session().uid}/meta/keyring`));
  assert(!raw.includes(phrase) && !raw.includes(recoveryCode), 'trousseau illisible en ligne');
  // un paquet chiffré écrit en ligne puis relu
  const s1 = A.session(), k1 = await A.dataKey();
  const sealed = await C.sealPack(k1, s1.uid, 'test', 1, {titre: 'Titre très secret'});
  await S.setDoc(s1, `users/${s1.uid}/packs/test`, Object.assign({v: 1}, sealed));
  assert(!JSON.stringify(await adminGet(`users/${s1.uid}/packs/test`)).includes('secret'), 'paquet illisible dans la console');
  // --- appareil 2 : connexion avec la phrase ---
  const kvA = globalThis.KV; globalThis.KV = makeKV();
  await assert.rejects(A.signIn(email, 'mauvaise phrase de test'), /incorrecte/);
  st = await A.signIn(email, phrase); assert(st.unlocked);
  const d = await S.getDoc(A.session(), `users/${A.session().uid}/packs/test`);
  assert.strictEqual((await C.openPack(await A.dataKey(), A.session().uid, 'test', 1, d.data)).titre, 'Titre très secret');
  // --- un autre utilisateur invité ne lit pas le tiroir d'Alice ---
  globalThis.KV = makeKV();
  await A.create('bob@example.test', 'phrase de test pour bob'); await verifyLink('bob@example.test'); await invite('bob@example.test'); await A.finishSetup();
  await assert.rejects(S.getDoc(A.session(), `users/${s1.uid}/packs/test`), e => e.code === 'PERMISSION_DENIED');
  await assert.rejects(S.setDoc(A.session(), `users/${s1.uid}/packs/pirate`, {x: 'y'}), e => e.code === 'PERMISSION_DENIED');
  // --- appareil 3 : phrase oubliée → e-mail → clé de secours → nouvelle phrase ---
  globalThis.KV = makeKV();
  await A.forgotPhrase(email);
  const code = (await oob(email, 'PASSWORD_RESET')).oobCode;
  await assert.rejects(A.resetPhrase(code, email, 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA', 'nouvelle phrase pour alice'), /incorrecte/);   // refusée AVANT de toucher au compte
  st = await A.resetPhrase(code, email, recoveryCode, 'nouvelle phrase pour alice'); assert(st.unlocked);
  assert.strictEqual((await C.openPack(await A.dataKey(), A.session().uid, 'test', 1, d.data)).titre, 'Titre très secret');
  await assert.rejects(A.signIn(email, phrase), /incorrecte/);           // l'ancienne phrase ne marche plus
  globalThis.KV = makeKV(); st = await A.signIn(email, 'nouvelle phrase pour alice'); assert(st.unlocked);
  // --- changer de phrase, puis verrouiller ---
  st = await A.changePhrase('nouvelle phrase pour alice', 'troisième phrase pour alice'); assert(st.unlocked);
  globalThis.KV = makeKV(); st = await A.signIn(email, 'troisième phrase pour alice'); assert(st.unlocked);
  st = await A.lock(); assert(!st.unlocked && !st.hasAccount);
  // --- supprimer le compte : tout part, y compris Lost in Frames, et le compte n'existe plus ---
  globalThis.KV = makeKV(); st = await A.signIn(email, 'troisième phrase pour alice');
  const uidA = A.session().uid;
  await S.setDoc(A.session(), `users/${uidA}/lbf/spots`, {ver: 1, iv: 'aXY=', ct: 'Y3Q='});
  await assert.rejects(A.deleteEverything('mauvaise phrase pour alice'), /incorrecte/);
  st = await A.deleteEverything('troisième phrase pour alice'); 
  assert(!A.session());
  for (const p of [`users/${uidA}/lbf/spots`, `users/${uidA}/packs/test`, `users/${uidA}/meta/keyring`]) assert((await adminGet(p)).error, p + ' encore là');
  await assert.rejects(A.signIn(email, 'troisième phrase pour alice'), /incorrecte/);
  void kvA;
  console.log('compte (émulateurs) : tous les tests passent');
})().catch(e => { console.error('ÉCHEC', e); process.exit(1); });
