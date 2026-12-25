/* Lost in Frames · adaptateur de synchro « Firebase ».
 * TOUT ce qui parle à Firebase vit ici, par les API REST publiques (aucune bibliothèque) :
 *   comptes (Identity Toolkit), jetons (Secure Token), documents (Firestore).
 * Passer un jour à un autre service (plan B Cloudflare) = réécrire ce seul fichier, avec la même interface.
 * Les identifiants ci-dessous sont publics par nature (ils sont dans toute app web Firebase) :
 * la protection vient des règles de sécurité côté serveur, pas du secret de ces valeurs.
 */
(function(root){
"use strict";
// base de prod ; le site de test fournit la sienne (LIF_FIREBASE, injectée par build.py, ou par la page du hub de test)
const CONFIG = (typeof LIF_FIREBASE !== 'undefined' && LIF_FIREBASE) || {apiKey: 'AIzaSyB4-t2piHYyJA267NwIBHfAlIMwAjr-Kvo', projectId: 'lost-in-frames'};
// tests uniquement : root.LIF_FIREBASE_EMULATOR = {auth: 'http://127.0.0.1:9099', firestore: 'http://127.0.0.1:8080'}
const emu = () => root.LIF_FIREBASE_EMULATOR || null;
const authUrl = m => (emu() ? emu().auth + '/' : 'https://') + 'identitytoolkit.googleapis.com/v1/accounts:' + m + '?key=' + CONFIG.apiKey;
const tokenUrl = () => (emu() ? emu().auth + '/' : 'https://') + 'securetoken.googleapis.com/v1/token?key=' + CONFIG.apiKey;
const docsBase = () => (emu() ? emu().firestore : 'https://firestore.googleapis.com') + '/v1/projects/' + CONFIG.projectId + '/databases/(default)/documents';

// messages d'erreur lisibles
const MSG = {
  EMAIL_EXISTS: 'Un compte existe déjà avec cette adresse. Utilise « Se connecter ».',
  EMAIL_NOT_FOUND: 'Adresse e-mail ou phrase secrète incorrecte.',
  INVALID_PASSWORD: 'Adresse e-mail ou phrase secrète incorrecte.',
  INVALID_LOGIN_CREDENTIALS: 'Adresse e-mail ou phrase secrète incorrecte.',
  USER_DISABLED: 'Ce compte est désactivé.',
  TOO_MANY_ATTEMPTS_TRY_LATER: 'Trop d\u2019essais : attends quelques minutes.',
  INVALID_EMAIL: 'Adresse e-mail invalide.',
  EXPIRED_OOB_CODE: 'Ce lien a expiré : redemande un e-mail.',
  INVALID_OOB_CODE: 'Ce lien n\u2019est plus valable : redemande un e-mail.',
  OPERATION_NOT_ALLOWED: 'La connexion par e-mail n\u2019est pas activée sur le service.',
  FAILED_PRECONDITION: 'Quelqu\u2019un a écrit en même temps : nouvel essai.',
  TOKEN_EXPIRED: 'Session expirée (phrase changée sur un autre appareil ?) : reconnecte-toi.',
  INVALID_REFRESH_TOKEN: 'Session expirée : reconnecte-toi.',
  USER_NOT_FOUND: 'Ce compte n\u2019existe plus.',
    PERMISSION_DENIED: 'Accès refusé : ton adresse n\u2019est peut-être pas encore vérifiée.'
};
class SyncError extends Error{ constructor(code, msg){ super(msg || MSG[code] || code); this.code = code; } }
async function call(url, body, token, method){
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new SyncError('OFFLINE', 'Pas de réseau pour l\u2019instant.');
  let r;
  try{
    r = await fetch(url, {method: method || 'POST', headers: Object.assign({'Content-Type': 'application/json'}, token ? {Authorization: 'Bearer ' + token} : {}, /accounts:sendOobCode/.test(url) ? {'X-Firebase-Locale': 'fr'} : {}),
      body: body === undefined ? undefined : JSON.stringify(body)});
  }catch(e){ throw new SyncError('NETWORK', 'Service injoignable (réseau ?).'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok){
    // Auth : le code est en tête du message (« EMAIL_EXISTS », « WEAK_PASSWORD : ... »).
    // Firestore : le message est du texte libre, le code est dans status (« PERMISSION_DENIED »).
    const e = j.error || {}, first = String(e.message || '').trim().split(/[ :]/)[0];
    const code = /^[A-Z][A-Z_]+$/.test(first) ? first : (e.status || ('HTTP_' + r.status));
    throw new SyncError(code);
  }
  return j;
}

// ----- session (propre à l'appareil, jamais synchronisée) -----
function sessionFrom(j, prev){
  const s = Object.assign({}, prev || {});
  s.uid = j.localId || j.user_id || s.uid;
  s.email = j.email || s.email;
  s.idToken = j.idToken || j.id_token;
  s.refreshToken = j.refreshToken || j.refresh_token || s.refreshToken;
  s.expiresAt = Date.now() + (parseInt(j.expiresIn || j.expires_in || '3600', 10) - 120) * 1000;
  try{ s.emailVerified = !!JSON.parse(atob(s.idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).email_verified; }catch(e){}
  return s;
}
const signUp = async (email, password) => sessionFrom(await call(authUrl('signUp'), {email, password, returnSecureToken: true}));
const signIn = async (email, password) => sessionFrom(await call(authUrl('signInWithPassword'), {email, password, returnSecureToken: true}));
async function refresh(s){
  const j = await call(tokenUrl(), {grant_type: 'refresh_token', refresh_token: s.refreshToken});
  return sessionFrom(j, s);
}
const fresh = async s => (s.idToken && Date.now() < s.expiresAt) ? s : refresh(s);
// continueUrl : la page standard de Firebase propose ensuite « Continuer » vers cette adresse (domaine autorisé)
const withContinue = (body, url) => (url && /^https:\/\//.test(url) ? Object.assign(body, {continueUrl: url}) : body);
const sendVerifyEmail = (s, url) => call(authUrl('sendOobCode'), withContinue({requestType: 'VERIFY_EMAIL', idToken: s.idToken}, url));
const applyVerifyCode = oobCode => call(authUrl('update'), {oobCode});
const sendPasswordReset = (email, url) => call(authUrl('sendOobCode'), withContinue({requestType: 'PASSWORD_RESET', email}, url));
const confirmPasswordReset = (oobCode, newPassword) => call(authUrl('resetPassword'), {oobCode, newPassword});
async function changePassword(s, newPassword){ return sessionFrom(await call(authUrl('update'), {idToken: s.idToken, password: newPassword, returnSecureToken: true}), s); }

// ----- documents Firestore (valeurs simples : chaînes, entiers, booléens) -----
function toFields(o){
  const f = {};
  for (const [k, v] of Object.entries(o)){
    if (typeof v === 'string') f[k] = {stringValue: v};
    else if (typeof v === 'boolean') f[k] = {booleanValue: v};
    else if (Number.isInteger(v)) f[k] = {integerValue: String(v)};
    else if (typeof v === 'number') f[k] = {doubleValue: v};
    else if (v === null) f[k] = {nullValue: null};
    else throw new Error('type non pris en charge : ' + k);
  }
  return {fields: f};
}
function fromFields(doc){
  const o = {};
  for (const [k, v] of Object.entries((doc && doc.fields) || {})){
    if ('stringValue' in v) o[k] = v.stringValue;
    else if ('integerValue' in v) o[k] = parseInt(v.integerValue, 10);
    else if ('doubleValue' in v) o[k] = v.doubleValue;
    else if ('booleanValue' in v) o[k] = v.booleanValue;
    else o[k] = null;
  }
  return o;
}
async function getDoc(s, path){
  try{ const d = await call(docsBase() + '/' + path, undefined, s.idToken, 'GET'); return {data: fromFields(d), updateTime: d.updateTime}; }
  catch(e){ if (e.code === 'NOT_FOUND') return null; throw e; }
}
// mustExist : false = création seulement ; une date = modification seulement si personne n'a écrit entre-temps
async function setDoc(s, path, data, precondition){
  // « seulement si personne n'a écrit entre-temps » passe par :commit (le paramètre d'URL updateTime n'est pas
  // respecté partout : l'émulateur le lit comme « version 0 » et refuse toujours).
  if (precondition && precondition.updateTime){
    const r = await call(docsBase() + ':commit', {writes: [{update: Object.assign({name: docName(path)}, toFields(data)),
      currentDocument: {updateTime: precondition.updateTime}}]}, s.idToken);
    return {updateTime: ((r.writeResults || [])[0] || {}).updateTime || r.commitTime};
  }
  let q = '';
  if (precondition && precondition.mustNotExist) q = '?currentDocument.exists=false';
  else if (precondition && precondition.updateTime) q = '?currentDocument.updateTime=' + encodeURIComponent(precondition.updateTime);
  const d = await call(docsBase() + '/' + path + q, toFields(data), s.idToken, 'PATCH');
  return {updateTime: d.updateTime};
}

// Écriture « comptée » : à la création, le compteur du compte (quotas/<uid>) monte de 1 dans la même écriture.
// Les règles plafonnent ce compteur, pour que personne ne puisse remplir la base gratuite. Si le document existe
// déjà (nouvel essai, modification), c'est une simple mise à jour, sans compter.
async function setCounted(s, path, data, field){
  try{
    const r = await call(docsBase() + ':commit', {writes: [
      {update: Object.assign({name: docName(path)}, toFields(data)), currentDocument: {exists: false}},
      {transform: {document: docName('quotas/' + s.uid), fieldTransforms: [{fieldPath: field, increment: {integerValue: '1'}}]}}]}, s.idToken);
    return {updateTime: ((r.writeResults || [])[0] || {}).updateTime || r.commitTime};
  }catch(e){
    // déjà là (ou compteur au plafond pour un document existant) : simple mise à jour ;
    // un document nouveau sans compteur reste refusé par les règles.
    if (!['ALREADY_EXISTS', 'FAILED_PRECONDITION', 'PERMISSION_DENIED'].includes(e.code)) throw e;
    return setDoc(s, path, data);
  }
}

async function deleteDoc(s, path){
  try{ await call(docsBase() + '/' + path, undefined, s.idToken, 'DELETE'); }
  catch(e){ if (e.code !== 'NOT_FOUND') throw e; }
}
// noms des documents d'une collection (ids seulement, par pages de 300)
async function listDocs(s, path){
  const out = []; let page = '';
  do{
    const r = await call(docsBase() + '/' + path + '?pageSize=300&mask.fieldPaths=ver' + (page ? '&pageToken=' + encodeURIComponent(page) : ''), undefined, s.idToken, 'GET');
    for (const d of (r.documents || [])) out.push(d.name.split('/').pop());
    page = r.nextPageToken || '';
  }while(page);
  return out;
}
// supprime le compte lui-même (après avoir effacé ses documents : ensuite, plus aucun droit pour le faire)
const deleteAccount = s => call(authUrl('delete'), {idToken: s.idToken});

// trousseau : la clé de données emballée deux fois (phrase, clé de secours) + sels. Rien de lisible.
const keyringPath = uid => 'users/' + uid + '/meta/keyring';
const getKeyring = async s => { const d = await getDoc(s, keyringPath(s.uid)); return d ? d.data : null; };
const createKeyring = (s, keyring) => setDoc(s, keyringPath(s.uid), keyring, {mustNotExist: true});
const updateKeyring = (s, keyring) => setDoc(s, keyringPath(s.uid), keyring);

// ----- synchro : un manifeste (numéros de version seulement) + des paquets chiffrés -----
// users/{uid}/meta/manifest : {<paquet>: version, …}   users/{uid}/packs/<paquet> : {ver, iv, ct}
const docName = p => 'projects/' + CONFIG.projectId + '/databases/(default)/documents/' + p;
const MAX_CT = 900000;   // ~ 675 Ko chiffrés : bien sous la limite de 1 Mio d'un document
async function getManifest(s){
  const d = await getDoc(s, 'users/' + s.uid + '/meta/manifest');
  return d ? {packs: d.data, updateTime: d.updateTime} : {packs: {}, updateTime: null};
}
async function getPacks(s, names){
  const r = await call(docsBase() + ':batchGet', {documents: names.map(n => docName('users/' + s.uid + '/packs/' + n))}, s.idToken);
  const out = {};
  for (const x of r) if (x.found){
    const n = x.found.name.split('/').pop(), d = fromFields(x.found);
    out[n] = {ver: d.ver, sealed: {iv: d.iv, ct: d.ct}, updateTime: x.found.updateTime};
  }
  return out;
}
// Une seule écriture groupée : tout passe, ou rien (si quelqu'un a écrit entre-temps → FAILED_PRECONDITION / ALREADY_EXISTS).
async function commitPacks(s, writes, manifest){
  const pre = at => at ? {updateTime: at} : {exists: false};
  const body = {writes: writes.map(w => {
    if (w.sealed.ct.length > MAX_CT) throw new SyncError('TOO_BIG', 'Le paquet « ' + w.name + ' » est trop gros pour être envoyé.');
    return {update: Object.assign({name: docName('users/' + s.uid + '/packs/' + w.name)}, toFields({ver: w.ver, iv: w.sealed.iv, ct: w.sealed.ct})), currentDocument: pre(w.updateTime)};
  })};
  body.writes.push({update: Object.assign({name: docName('users/' + s.uid + '/meta/manifest')}, toFields(manifest.packs)), currentDocument: pre(manifest.updateTime)});
  const r = await call(docsBase() + ':commit', body, s.idToken);
  const times = (r.writeResults || []).map(x => x.updateTime || r.commitTime), packTimes = {};
  writes.forEach((w, i) => { packTimes[w.name] = times[i]; });
  return {packTimes, manifestTime: times[writes.length]};
}

// ----- notes de la communauté : ratings/<movie-123|tv-456>/votes/<uid> = {n: 1..5} -----
// Seule la note part, en clair (pas de nom, pas d'e-mail, pas de titre) ; la moyenne est calculée par Firestore.
async function pushVotes(s, changes){   // changes : [{key, n}] ; n = 0 retire la note
  return pushPublic(s, changes.map(c => ({coll: 'votes', key: c.key, data: c.n ? {n: c.n} : null})));
}
// suivi d'une série : ratings/<tv-456>/follows/<uid> = {f: 1} ; seulement pour compter combien de comptes la suivent
async function pushFollows(s, changes){   // changes : [{key, on}]
  return pushPublic(s, changes.map(c => ({coll: 'follows', key: c.key, data: c.on ? {f: 1} : null})));
}
async function pushPublic(s, list){
  for (let i = 0; i < list.length; i += 400){
    const writes = list.slice(i, i + 400).map(c => c.data
      ? {update: Object.assign({name: docName('ratings/' + c.key + '/' + c.coll + '/' + s.uid)}, toFields(c.data))}
      : {delete: docName('ratings/' + c.key + '/' + c.coll + '/' + s.uid)});
    await call(docsBase() + ':commit', {writes}, s.idToken);
  }
}
async function getRating(s, key){
  const r = await call(docsBase() + '/ratings/' + key + ':runAggregationQuery', {structuredAggregationQuery: {
    structuredQuery: {from: [{collectionId: 'votes'}]},
    aggregations: [{alias: 'avg', avg: {field: {fieldPath: 'n'}}}, {alias: 'c', count: {}}]}}, s.idToken);
  const f = ((r[0] || {}).result || {}).aggregateFields || {};
  const c = parseInt((f.c || {}).integerValue || '0', 10);
  const avg = f.avg && 'doubleValue' in f.avg ? f.avg.doubleValue : f.avg && 'integerValue' in f.avg ? +f.avg.integerValue : null;
  const out = {count: c, avg: c ? avg : null};
  if (/^movie-/.test(key)){
    const rs = await call(docsBase() + '/ratings/' + key + ':runAggregationQuery', {structuredAggregationQuery: {
      structuredQuery: {from: [{collectionId: 'seen'}]}, aggregations: [{alias: 'c', count: {}}]}}, s.idToken);
    out.seen = parseInt(((((rs[0] || {}).result || {}).aggregateFields || {}).c || {}).integerValue || '0', 10);
  }
  if (/^tv-/.test(key)){
    const rf = await call(docsBase() + '/ratings/' + key + ':runAggregationQuery', {structuredAggregationQuery: {
      structuredQuery: {from: [{collectionId: 'follows'}]}, aggregations: [{alias: 'c', count: {}}]}}, s.idToken);
    out.followers = parseInt(((((rf[0] || {}).result || {}).aggregateFields || {}).c || {}).integerValue || '0', 10);
  }
  return out;
}

// ----- vus (films) : ratings/<movie-123>/seen/<uid> = {s: 1} ; seulement pour compter combien de comptes l'ont vu -----
async function pushSeen(s, changes){   // changes : [{key, on}]
  return pushPublic(s, changes.map(c => ({coll: 'seen', key: c.key, data: c.on ? {s: 1} : null})));
}
// Tous les documents d'un type (votes, follows, seen, quotes, hearts), toutes œuvres confondues : pour les classements
// de la communauté. Lecture par pages de 1000, plafonnée (la communauté est petite).
async function scanGroup(s, coll, max){
  const out = []; let last = null;
  max = max || 5000;
  while (out.length < max){
    const q = {structuredQuery: {from: [{collectionId: coll, allDescendants: true}], orderBy: [{field: {fieldPath: '__name__'}}], limit: 1000}};
    if (last) q.structuredQuery.startAt = {values: [{referenceValue: last}], before: false};
    const r = await call(docsBase() + ':runQuery', q, s.idToken);
    const docs = (r || []).map(x => x.document).filter(Boolean);
    for (const d of docs){
      const parts = d.name.split('/');   // …/ratings/<key>/<coll>/<uid>
      out.push({key: parts[parts.length - 3], uid: parts[parts.length - 1], data: fromFields(d), time: d.updateTime});
    }
    if (docs.length < 1000) break;
    last = docs[docs.length - 1].name;
  }
  return out;
}
// classements : combien suivent, combien ont vu, moyenne et nombre d'avis, par œuvre
async function communityTop(s){
  const [fol, seen, votes] = await Promise.all([scanGroup(s, 'follows'), scanGroup(s, 'seen'), scanGroup(s, 'votes')]);
  const count = list => { const m = {}; for (const d of list) m[d.key] = (m[d.key] || 0) + 1; return m; };
  const rated = {};
  for (const d of votes){ const r = rated[d.key] || (rated[d.key] = {sum: 0, c: 0}); r.sum += d.data.n || 0; r.c++; }
  return {follows: count(fol), seen: count(seen), rated};
}
// ----- répliques : ratings/<key>/quotes/<uid> = {t: texte, n: titre de l'œuvre, at: date} ; une par personne et par œuvre -----
// ratings/<key>/hearts/<uid> = {q: <uid de la réplique préférée>} : un seul cœur par personne et par œuvre
async function getQuotes(s, key){
  const list = async coll => {
    const out = []; let page = '';
    do{
      const r = await call(docsBase() + '/ratings/' + key + '/' + coll + '?pageSize=300' + (page ? '&pageToken=' + encodeURIComponent(page) : ''), undefined, s.idToken, 'GET');
      for (const d of (r.documents || [])) out.push({uid: d.name.split('/').pop(), data: fromFields(d)});
      page = r.nextPageToken || '';
    }while(page);
    return out;
  };
  const [quotes, hearts, reports] = await Promise.all([list('quotes'), list('hearts'), list('reports').catch(() => [])]);
  const hide = hiddenQuotes(s, reports.map(r => ({key, uid: r.uid, data: r.data})));
  const h = {}; let mine = null;
  for (const x of hearts){ h[x.data.q] = (h[x.data.q] || 0) + 1; if (x.uid === s.uid) mine = x.data.q; }
  return {quotes: quotes.filter(q => !hide(key, q.uid, q.data.at || 0)).map(q => ({uid: q.uid, t: q.data.t, at: q.data.at || 0, hearts: h[q.uid] || 0, mine: q.uid === s.uid}))
    .sort((a, b) => b.hearts - a.hearts || b.at - a.at), myHeart: mine};
}
async function setQuote(s, key, text, title){
  const path = 'ratings/' + key + '/quotes/' + s.uid;
  if (!text) return deleteDoc(s, path);
  return setDoc(s, path, {t: text, n: String(title || '').slice(0, 150), at: Date.now()});
}
async function setHeart(s, key, quoteUid){
  const path = 'ratings/' + key + '/hearts/' + s.uid;
  if (!quoteUid) return deleteDoc(s, path);
  return setDoc(s, path, {q: quoteUid});
}
// ----- signalements : ratings/<key>/reports/<uid>-<uid de l'auteur> = {q: <uid de l'auteur>, a: date de la réplique} -----
// Une réplique signalée disparaît tout de suite pour la personne qui la signale, et pour tout le monde à partir de
// REPORT_MAX comptes. Si l'auteur la modifie (nouvelle date), les anciens signalements ne comptent plus.
const REPORT_MAX = 3;
function hiddenQuotes(s, reports){
  const n = {}, mine = {};
  for (const r of reports){
    const id = r.key + '|' + r.data.q + '|' + r.data.a;
    n[id] = (n[id] || 0) + 1;
    if (r.uid.startsWith(s.uid + '-')) mine[id] = true;
  }
  return (key, uid, at) => { const id = key + '|' + uid + '|' + at; return !!mine[id] || (n[id] >= REPORT_MAX && uid !== s.uid); };
}
const reportQuote = (s, key, quoteUid, at) => setDoc(s, 'ratings/' + key + '/reports/' + s.uid + '-' + quoteUid, {q: quoteUid, a: at});
// toutes les répliques visibles (pour « la réplique du jour » sur l'accueil)
async function allQuotes(s){
  const [quotes, reports] = await Promise.all([scanGroup(s, 'quotes', 3000), scanGroup(s, 'reports', 3000).catch(() => [])]);
  const hide = hiddenQuotes(s, reports);
  return quotes.map(d => ({key: d.key, uid: d.uid, t: d.data.t, n: d.data.n, at: d.data.at || 0})).filter(q => !hide(q.key, q.uid, q.at));
}
// à la suppression du compte : retirer aussi ses notes, suivis, vus, répliques, cœurs et signalements
async function deletePublic(s){
  for (const coll of ['votes', 'follows', 'seen', 'quotes', 'hearts']){
    const mine = (await scanGroup(s, coll, 20000)).filter(d => d.uid === s.uid);
    for (const d of mine) await deleteDoc(s, 'ratings/' + d.key + '/' + coll + '/' + s.uid);
  }
  const reports = await scanGroup(s, 'reports', 20000).catch(e => { if (e.code !== 'PERMISSION_DENIED') throw e; return []; });
  for (const d of reports) if (d.uid.startsWith(s.uid + '-')) await deleteDoc(s, 'ratings/' + d.key + '/reports/' + d.uid);
}

// ----- prises de pêche partagées (Météo-pêche, compte Lost but Free) : prises/<uid>-<id> -----
// Une copie publique, à part du carnet chiffré : lisible par tous, même sans compte. Jamais de position précise :
// au plus le milieu d'un plan d'eau connu, et seulement si la personne l'a choisi.
async function listPrises(max){
  const r = await call(docsBase() + ':runQuery?key=' + CONFIG.apiKey, {structuredQuery: {from: [{collectionId: 'prises'}],
    orderBy: [{field: {fieldPath: 'at'}, direction: 'DESCENDING'}], limit: max || 60}});
  return (r || []).map(x => x.document).filter(Boolean).map(d => Object.assign({id: d.name.split('/').pop()}, fromFields(d)));
}
const setPrise = (s, id, data) => setCounted(s, 'prises/' + s.uid + '-' + id, Object.assign({}, data, {uid: s.uid}), 'prises');
const deletePrise = (s, id) => deleteDoc(s, 'prises/' + s.uid + '-' + id);
// à la suppression du compte : toutes ses prises partagées
const deletePrises = s => deleteMine(s, 'prises');

// ----- recettes partagées (Lost in Sauce, compte Lost but Free) : recettes/<uid>-<id> -----
// Une copie publique, à part de la recette gardée chez soi : lisible par tous, même sans compte.
async function listRecettes(max){
  const r = await call(docsBase() + ':runQuery?key=' + CONFIG.apiKey, {structuredQuery: {from: [{collectionId: 'recettes'}],
    orderBy: [{field: {fieldPath: 'at'}, direction: 'DESCENDING'}], limit: max || 60}});
  return (r || []).map(x => x.document).filter(Boolean).map(d => Object.assign({id: d.name.split('/').pop()}, fromFields(d)));
}
const setRecette = (s, id, data) => setCounted(s, 'recettes/' + s.uid + '-' + id, Object.assign({}, data, {uid: s.uid}), 'recettes');
const deleteRecette = (s, id) => deleteDoc(s, 'recettes/' + s.uid + '-' + id);

// ----- livre d'or : badge « membre » -----
// Un mot signé avec un compte laisse une empreinte : livre_membres/<sha256(pseudo|texte)> = {uid, at}.
// Le mot lui-même reste dans le classeur (modéré par Tito) ; l'empreinte dit seulement « écrit par un membre ».
async function listMembresLivre(){
  const out = []; let page = '';
  do{
    const r = await call(docsBase() + '/livre_membres?pageSize=300&mask.fieldPaths=at&key=' + CONFIG.apiKey + (page ? '&pageToken=' + encodeURIComponent(page) : ''), undefined, null, 'GET');
    for (const d of (r.documents || [])) out.push(d.name.split('/').pop());
    page = r.nextPageToken || '';
  }while(page);
  return out;
}
const setMembreLivre = (s, h) => setDoc(s, 'livre_membres/' + h, {uid: s.uid, at: Date.now()}, {mustNotExist: true});
async function deleteMine(s, coll){
  const r = await call(docsBase() + ':runQuery', {structuredQuery: {from: [{collectionId: coll}],
    where: {fieldFilter: {field: {fieldPath: 'uid'}, op: 'EQUAL', value: {stringValue: s.uid}}}}}, s.idToken);
  for (const d of (r || []).map(x => x.document).filter(Boolean)) await deleteDoc(s, coll + '/' + d.name.split('/').pop());
}

const API = {name: 'firebase', CONFIG, SyncError, signUp, signIn, refresh, fresh, sendVerifyEmail, applyVerifyCode,
  sendPasswordReset, confirmPasswordReset, changePassword, getDoc, setDoc, setCounted, deleteDoc, listDocs, deleteAccount, getKeyring, createKeyring, updateKeyring,
  getManifest, getPacks, commitPacks, pushVotes, pushFollows, getRating,
  pushSeen, scanGroup, communityTop, getQuotes, setQuote, setHeart, reportQuote, allQuotes, deletePublic,
  listPrises, setPrise, deletePrise, deletePrises, listRecettes, setRecette, deleteRecette, listMembresLivre, setMembreLivre, deleteMine};
if (typeof module !== 'undefined' && module.exports) module.exports = API;
root.LIFSync = API;
})(typeof window !== 'undefined' ? window : globalThis);
