/* Lost in Frames · chiffrement de bout en bout (Web Crypto uniquement, aucune bibliothèque).
 *
 *  - Clé de données : AES-GCM 256 bits, tirée au hasard sur l'appareil à l'inscription. Elle chiffre tous les paquets.
 *  - Clé de la phrase : PBKDF2-SHA256 (600 000 itérations, sel aléatoire) → AES-KW. Elle « emballe » la clé de données.
 *  - Clé de secours : 128 bits aléatoires, montrés une fois (XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX) → HKDF → AES-KW.
 *  - Mot de passe du compte : PBKDF2-SHA256 de la même phrase, sel « auth:<e-mail> », autre chemin.
 *    Le service de comptes reçoit ce dérivé, jamais la phrase, et il ne permet pas de retrouver la clé de la phrase.
 *  - Paquets : JSON → gzip (CompressionStream) → AES-GCM, IV aléatoire 96 bits, données associées « uid|nom|version ».
 */
(function(root){
"use strict";
const subtle = (root.crypto || globalThis.crypto).subtle;
const rnd = n => (root.crypto || globalThis.crypto).getRandomValues(new Uint8Array(n));
const enc = new TextEncoder(), dec = new TextDecoder();
const ITER = 600000;

function b64(u8){ let s = ''; const a = new Uint8Array(u8); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); }
function unb64(s){ const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
const b64url = u8 => b64(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// phrase : espaces normalisés, Unicode NFC (même phrase tapée sur deux appareils = même clé)
const normPhrase = p => String(p || '').normalize('NFC').trim().replace(/\s+/g, ' ');
const normEmail = e => String(e || '').trim().toLowerCase();

async function pbkdf2Bits(secret, salt, iter){
  const base = await subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter}, base, 256));
}
async function phraseKek(phrase, salt, iter){
  const bits = await pbkdf2Bits(normPhrase(phrase), salt, iter || ITER);
  return subtle.importKey('raw', bits, 'AES-KW', false, ['wrapKey', 'unwrapKey']);
}
// mot de passe du compte, dérivé par un autre chemin (sel différent) : ne révèle pas la clé de la phrase
async function accountPassword(phrase, email){
  const bits = await pbkdf2Bits(normPhrase(phrase), enc.encode('auth:' + normEmail(email)), ITER);
  return 'lif1.' + b64url(bits);
}

// ----- clé de secours : 128 bits, en 26 caractères Crockford + 2 de contrôle -----
const ALPH = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function toCrockford(u8){
  let bits = '', out = '';
  for (const b of u8) bits += b.toString(2).padStart(8, '0');
  while (bits.length % 5) bits += '0';
  for (let i = 0; i < bits.length; i += 5) out += ALPH[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}
function fromCrockford(s, nBytes){
  let bits = '';
  for (const ch of s){ const v = ALPH.indexOf(ch); if (v < 0) throw new Error('caractère invalide'); bits += v.toString(2).padStart(5, '0'); }
  const u = new Uint8Array(nBytes);
  for (let i = 0; i < nBytes; i++) u[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  return u;
}
function checksum(u8){ let a = 7; for (const b of u8) a = (a * 31 + b) % 1024; return ALPH[a >> 5] + ALPH[a & 31]; }
function newRecoveryCode(){
  const raw = rnd(16);
  const s = toCrockford(raw) + checksum(raw);           // 26 + 2 = 28 caractères
  return {raw, text: s.match(/.{4}/g).join('-')};
}
function parseRecoveryCode(text){
  const s = String(text || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (s.length !== 28) throw new Error('La clé de secours doit avoir 28 caractères (7 groupes de 4).');
  const raw = fromCrockford(s.slice(0, 26), 16);
  if (checksum(raw) !== s.slice(26)) throw new Error('Clé de secours incorrecte : vérifie chaque groupe.');
  return raw;
}
async function recoveryKek(raw, salt){
  const base = await subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey({name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('lif-recovery-v1')}, base, {name: 'AES-KW', length: 256}, false, ['wrapKey', 'unwrapKey']);
}

// ----- clé de données -----
const newDataKey = () => subtle.generateKey({name: 'AES-GCM', length: 256}, true, ['encrypt', 'decrypt']);
async function wrap(dataKey, kek){ return b64(await subtle.wrapKey('raw', dataKey, kek, 'AES-KW')); }
async function unwrap(wrapped, kek, extractable){
  return subtle.unwrapKey('raw', unb64(wrapped), kek, 'AES-KW', {name: 'AES-GCM', length: 256}, !!extractable, ['encrypt', 'decrypt']);
}

/* Inscription : crée la clé de données et le « trousseau » à stocker en ligne (rien de lisible dedans).
   Renvoie aussi la clé de secours à montrer UNE fois, et la clé de données non extractible pour l'appareil. */
async function createKeyring(phrase){
  const dataKey = await newDataKey();
  const saltP = rnd(16), saltR = rnd(16);
  const rec = newRecoveryCode();
  const keyring = {v: 1, alg: 'AES-GCM-256/AES-KW', kdf: 'PBKDF2-SHA256', iter: ITER,
    saltPhrase: b64(saltP), byPhrase: await wrap(dataKey, await phraseKek(phrase, saltP, ITER)),
    saltRecovery: b64(saltR), byRecovery: await wrap(dataKey, await recoveryKek(rec.raw, saltR))};
  const deviceKey = await unwrap(keyring.byPhrase, await phraseKek(phrase, saltP, ITER), false);
  return {keyring, recoveryCode: rec.text, deviceKey};
}
async function unlockWithPhrase(keyring, phrase, extractable){
  try{ return await unwrap(keyring.byPhrase, await phraseKek(phrase, unb64(keyring.saltPhrase), keyring.iter), extractable); }
  catch(e){ throw new Error('Phrase secrète incorrecte.'); }
}
async function unlockWithRecovery(keyring, code, extractable){
  const raw = parseRecoveryCode(code);
  try{ return await unwrap(keyring.byRecovery, await recoveryKek(raw, unb64(keyring.saltRecovery)), extractable); }
  catch(e){ throw new Error('Clé de secours incorrecte.'); }
}
// nouvelle phrase : on ré-emballe la même clé de données (aucun paquet à rechiffrer)
async function rewrapForPhrase(keyring, extractableDataKey, newPhrase){
  const saltP = rnd(16);
  return Object.assign({}, keyring, {iter: ITER, saltPhrase: b64(saltP), byPhrase: await wrap(extractableDataKey, await phraseKek(newPhrase, saltP, ITER))});
}

// ----- paquets -----
async function gzip(u8){ return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()); }
async function gunzip(u8){ return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); }
const aad = (uid, name, version) => enc.encode(uid + '|' + name + '|' + version);
async function sealPack(dataKey, uid, name, version, obj){
  const iv = rnd(12);
  const ct = await subtle.encrypt({name: 'AES-GCM', iv, additionalData: aad(uid, name, version)}, dataKey, await gzip(enc.encode(JSON.stringify(obj))));
  return {iv: b64(iv), ct: b64(new Uint8Array(ct))};
}
async function openPack(dataKey, uid, name, version, sealed){
  let pt;
  try{ pt = await subtle.decrypt({name: 'AES-GCM', iv: unb64(sealed.iv), additionalData: aad(uid, name, version)}, dataKey, unb64(sealed.ct)); }
  catch(e){ throw new Error('Paquet « ' + name + ' » illisible (mauvaise clé, ou paquet déplacé ou modifié).'); }
  return JSON.parse(dec.decode(await gunzip(new Uint8Array(pt))));
}

const API = {ITER, normPhrase, normEmail, accountPassword, newRecoveryCode, parseRecoveryCode, createKeyring,
  unlockWithPhrase, unlockWithRecovery, rewrapForPhrase, sealPack, openPack, b64, unb64};
if (typeof module !== 'undefined' && module.exports) module.exports = API;
root.LIFCrypto = API;
})(typeof window !== 'undefined' ? window : globalThis);
