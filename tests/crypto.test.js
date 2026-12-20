// node tests/crypto.test.js — tests du chiffrement (aucune donnée réelle)
const assert = require('assert');
const C = require('../src/crypto.js');
(async () => {
  const t0 = Date.now();
  const {keyring, recoveryCode, deviceKey} = await C.createKeyring('une petite phrase de test');
  assert.match(recoveryCode, /^([0-9A-HJKMNP-TV-Z]{4}-){6}[0-9A-HJKMNP-TV-Z]{4}$/);
  const txt = JSON.stringify(keyring);
  assert(!txt.includes('phrase'), 'le trousseau ne contient pas la phrase');
  // aller-retour d'un paquet
  const data = {state: {'i-film-test-1999': {vu: true, note: 4}}, titre: 'Un titre secret'};
  const sealed = await C.sealPack(deviceKey, 'uid1', 'state-00', 3, data);
  assert(!JSON.stringify(sealed).includes('secret'), 'paquet chiffré illisible');
  assert.deepStrictEqual(await C.openPack(deviceKey, 'uid1', 'state-00', 3, sealed), data);
  // un paquet recollé ailleurs (autre nom, autre version, autre uid) est refusé
  for (const [u, n, v] of [['uid2', 'state-00', 3], ['uid1', 'state-01', 3], ['uid1', 'state-00', 4]])
    await assert.rejects(C.openPack(deviceKey, u, n, v, sealed), /illisible/);
  // mauvaise phrase
  await assert.rejects(C.unlockWithPhrase(keyring, 'une autre phrase'), /incorrecte/);
  // bonne phrase, espaces et casse Unicode normalisés
  const k2 = await C.unlockWithPhrase(keyring, '  une petite   phrase de test ');
  assert.deepStrictEqual(await C.openPack(k2, 'uid1', 'state-00', 3, sealed), data);
  // clé de secours : avec tirets, minuscules, O/0 confondus
  const k3 = await C.unlockWithRecovery(keyring, recoveryCode.toLowerCase().replace(/-/g, ' '), true);
  assert.deepStrictEqual(await C.openPack(k3, 'uid1', 'state-00', 3, sealed), data);
  // une faute de frappe dans la clé de secours est détectée par le contrôle
  const bad = recoveryCode.slice(0, 5) + (recoveryCode[5] === 'A' ? 'B' : 'A') + recoveryCode.slice(6);
  assert.throws(() => C.parseRecoveryCode(bad), /incorrecte|invalide/);
  // phrase oubliée : clé de secours → nouvelle phrase, les anciens paquets restent lisibles
  const ring2 = await C.rewrapForPhrase(keyring, k3, 'nouvelle phrase toute neuve');
  await assert.rejects(C.unlockWithPhrase(ring2, 'une petite phrase de test'), /incorrecte/);
  const k4 = await C.unlockWithPhrase(ring2, 'nouvelle phrase toute neuve');
  assert.deepStrictEqual(await C.openPack(k4, 'uid1', 'state-00', 3, sealed), data);
  assert.strictEqual(ring2.byRecovery, keyring.byRecovery, 'la clé de secours reste valable');
  // la clé de l'appareil n'est pas extractible
  await assert.rejects(globalThis.crypto.subtle.exportKey('raw', deviceKey));
  // mot de passe du compte : stable, dépend de l'e-mail, différent de la clé de la phrase
  const p1 = await C.accountPassword('une petite phrase de test', 'A@B.be'), p2 = await C.accountPassword('une petite phrase de test', 'a@b.be ');
  assert.strictEqual(p1, p2);
  assert.notStrictEqual(p1, await C.accountPassword('une petite phrase de test', 'c@d.be'));
  console.log('crypto : tous les tests passent (' + (Date.now() - t0) + ' ms)');
})().catch(e => { console.error('ÉCHEC', e); process.exit(1); });
