/* Lost in Frames · compte et clés (logique seulement, sans interface).
 * Utilise LIFCrypto (chiffrement) et LIFSync (adaptateur du service en ligne), et KV (stockage de l'appareil).
 * Sur l'appareil : la session (jetons) dans KV, la clé de données comme CryptoKey NON extractible dans IndexedDB.
 * La phrase secrète et la clé de secours ne sont jamais enregistrées nulle part.
 */
(function(root){
"use strict";
const C = () => root.LIFCrypto, S = () => root.LIFSync, KV = () => root.KV;
const SESSION = 'lif_session', PENDING = 'lif_keyring_pending', LEFT = 'lif_sorti';   // LEFT : déconnexion voulue, donc pas de reconnexion automatique
const MIN_PHRASE = 12;

function session(){ try{ return JSON.parse(KV().getItem(SESSION) || 'null'); }catch(e){ return null; } }
function saveSession(s){ if (s){ KV().setItem(SESSION, JSON.stringify(s)); KV().removeItem(LEFT); } else KV().removeItem(SESSION); return s; }
async function freshSession(){
  const s = session(); if (!s) throw new Error('Pas de compte sur cet appareil.');
  const f = await S().fresh(s); if (f !== s) saveSession(f); return f;
}
function checkPhrase(p){
  const n = C().normPhrase(p);
  if (n.length < MIN_PHRASE) throw new Error('Phrase secrète trop courte : au moins ' + MIN_PHRASE + ' caractères (une petite phrase à toi, facile à retenir).');
  return n;
}
function checkEmail(e){
  const n = C().normEmail(e);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(n)) throw new Error('Adresse e-mail invalide.');
  return n;
}

// demander au navigateur de garder la session et la clé même s'il manque de place (sans elles, il faut se reconnecter)
function keepStorage(){ try{ if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); }catch(e){} }

async function status(){
  const s = session();
  const key = await KV().getKey('data');
  return {hasAccount: !!s, email: s && s.email, verified: !!(s && s.emailVerified), unlocked: !!key,
    pendingKeyring: !!KV().getItem(PENDING)};
}

/* 1. Inscription : compte créé, trousseau préparé sur l'appareil, e-mail de vérification envoyé.
      Renvoie la clé de secours à montrer une seule fois. Le trousseau part en ligne une fois l'e-mail vérifié. */
/* 0. Avant le compte : le trousseau est fabriqué sur l'appareil, pour montrer la clé de secours
      (et la faire recopier) AVANT de créer quoi que ce soit en ligne. */
async function prepare(email, phrase){ checkEmail(email); return C().createKeyring(checkPhrase(phrase)); }
async function create(email, phrase, prepared){
  email = checkEmail(email); phrase = checkPhrase(phrase);
  const password = await C().accountPassword(phrase, email);
  const ring = prepared || await C().createKeyring(phrase);
  const s = saveSession(await S().signUp(email, password));
  KV().setItem(PENDING, JSON.stringify(ring.keyring));
  await KV().putKey('data', ring.deviceKey);
  keepStorage();
  try{ await S().sendVerifyEmail(s, here()); }catch(e){ console.warn('e-mail de vérification', e); }
  return {recoveryCode: ring.recoveryCode};
}
// page d'où part l'e-mail : on y revient après le lien (sans paramètres ni ancre)
const here = () => (typeof location !== 'undefined' && location.protocol === 'https:') ? location.origin + location.pathname : '';
const resendVerify = async () => S().sendVerifyEmail(await freshSession(), here());

/* 2. Après le clic dans l'e-mail : jeton rafraîchi (e-mail vérifié), trousseau envoyé. */
async function finishSetup(){
  let s = session(); if (!s) throw new Error('Pas de compte sur cet appareil.');
  s = saveSession(await S().refresh(s));
  if (!s.emailVerified) throw Object.assign(new Error('Adresse pas encore vérifiée : clique sur le lien reçu par e-mail.'), {code: 'NOT_VERIFIED'});
  const pending = KV().getItem(PENDING);
  if (pending){
    const ring = JSON.parse(pending);
    try{ await S().createKeyring(s, ring); }
    catch(e){ if (e.code !== 'ALREADY_EXISTS') throw e; }
    KV().removeItem(PENDING);
  }
  return status();
}

/* 3. Nouvel appareil : connexion, puis déverrouillage avec la phrase. */
async function signIn(email, phrase){
  email = checkEmail(email); phrase = C().normPhrase(phrase);
  const s = saveSession(await S().signIn(email, await C().accountPassword(phrase, email)));
  if (!s.emailVerified) throw Object.assign(new Error('Adresse pas encore vérifiée : clique sur le lien reçu par e-mail, puis réessaie.'), {code: 'NOT_VERIFIED'});
  const ring = await S().getKeyring(s);
  if (!ring) throw Object.assign(new Error('Aucune clé en ligne pour ce compte : termine l\u2019inscription sur l\u2019appareil où tu l\u2019as commencée.'), {code: 'NO_KEYRING'});
  await KV().putKey('data', await C().unlockWithPhrase(ring, phrase, false));
  keepStorage();
  return status();
}

/* 4. Phrase oubliée : e-mail de réinitialisation, puis lien → clé de secours + nouvelle phrase. */
const forgotPhrase = email => S().sendPasswordReset(checkEmail(email), here());
/* Le lien de réinitialisation pose directement le mot de passe dérivé de la nouvelle phrase. */
async function resetPhrase(oobCode, email, recoveryCode, newPhrase){
  C().parseRecoveryCode(recoveryCode);
  email = checkEmail(email); newPhrase = checkPhrase(newPhrase);
  const pwd = await C().accountPassword(newPhrase, email);
  const info = await S().confirmPasswordReset(oobCode, pwd);
  if (info.email && C().normEmail(info.email) !== email) throw new Error('Ce lien a été envoyé à une autre adresse (' + info.email + ').');
  const s = saveSession(await S().signIn(email, pwd));
  return recoverAndRewrap(s, recoveryCode, newPhrase);
}
async function recoverAndRewrap(s, recoveryCode, newPhrase){
  s = s || await freshSession();
  const ring = await S().getKeyring(s);
  if (!ring) throw new Error('Aucune clé en ligne pour ce compte.');
  const key = await C().unlockWithRecovery(ring, recoveryCode, true);
  const ring2 = await C().rewrapForPhrase(ring, key, newPhrase);
  await S().updateKeyring(s, ring2);
  await KV().putKey('data', await C().unlockWithPhrase(ring2, newPhrase, false));
  return status();
}

/* 5. Changer de phrase (connecté) : on ré-emballe la clé de données et on change le mot de passe dérivé. */
async function changePhrase(oldPhrase, newPhrase){
  newPhrase = checkPhrase(newPhrase);
  let s = await freshSession();
  const ring = await S().getKeyring(s);
  const key = await C().unlockWithPhrase(ring, oldPhrase, true);
  const ring2 = await C().rewrapForPhrase(ring, key, newPhrase);
  await S().updateKeyring(s, ring2);
  s = saveSession(await S().changePassword(s, await C().accountPassword(newPhrase, s.email)));
  await KV().putKey('data', await C().unlockWithPhrase(ring2, newPhrase, false));
  return status();
}

/* 6. Verrouiller cet appareil : efface la clé et la session (les données locales restent). */
async function lock(){ await KV().delKey('data'); saveSession(null); KV().removeItem(PENDING); KV().setItem(LEFT, '1'); return status(); }

/* 7. Supprimer le compte : tout ce qui est en ligne (espace perso, données Lost in Frames, trousseau), puis le compte.
      La phrase est redemandée : personne ne supprime le compte d'un appareil laissé ouvert. */
async function deleteEverything(phrase){
  let s = session(); if (!s) throw new Error('Pas de compte sur cet appareil.');
  s = saveSession(await S().signIn(s.email, await C().accountPassword(C().normPhrase(phrase), s.email)));
  const tryAll = async (coll) => {
    let names = [];
    try{ names = await S().listDocs(s, 'users/' + s.uid + '/' + coll); }
    catch(e){ if (e.code !== 'PERMISSION_DENIED') throw e; }   // collection inconnue des règles : rien à effacer
    for (const n of names) await S().deleteDoc(s, 'users/' + s.uid + '/' + coll + '/' + n);
  };
  // notes, suivis, vus, répliques, cœurs
  try{ await S().deletePublic(s); }catch(e){ if (e.code !== 'PERMISSION_DENIED') throw e; }
  await S().deletePrises(s);   // prises de pêche partagées (Météo-pêche)
  try{ await S().deleteMine(s, 'recettes'); }catch(e){ if (e.code !== 'PERMISSION_DENIED') throw e; }   // recettes partagées (Lost in Sauce)
  await S().deleteMine(s, 'livre_membres');   // badges « membre » du livre d'or (le mot reste au classeur)
  await tryAll('lbf');
  await tryAll('packs');
  try{ await S().deleteDoc(s, 'users/' + s.uid + '/meta/manifest'); }catch(e){ if (e.code !== 'PERMISSION_DENIED') throw e; }
  await S().deleteDoc(s, 'users/' + s.uid + '/meta/keyring');
  await S().deleteAccount(s);
  await lock();
}

const dataKey = () => KV().getKey('data');

/* 8. Une seule connexion pour le site Lost but Free et Lost in Frames : la session et la clé passent de l'un à l'autre
      par postMessage, d'une fenêtre à l'autre du même navigateur (jamais dans une adresse, jamais par un serveur).
      La clé reste une CryptoKey non extractible. La phrase secrète ne voyage pas. */
const hasLeft = () => !!KV().getItem(LEFT);
async function share(){
  const st = await status();
  return st.hasAccount && st.verified && st.unlocked && !st.pendingKeyring ? {session: session(), key: await dataKey()} : null;
}
async function adopt(a){
  const s = a && a.session, k = a && a.key;
  if (!s || !s.uid || !s.refreshToken || !(k instanceof CryptoKey) || k.algorithm.name !== 'AES-GCM') throw new Error('Connexion reçue illisible.');
  const f = await S().refresh({uid: s.uid, email: s.email, refreshToken: s.refreshToken});
  if (f.uid !== s.uid || !f.emailVerified) throw new Error('Connexion reçue refusée.');
  await S().getManifest(f);   // la base accepte bien cette connexion, avant de garder quoi que ce soit
  if (session()) throw new Error('Un compte est déjà ouvert ici.');
  await KV().putKey('data', k);
  saveSession(f); keepStorage();
  return status();
}

const API = {MIN_PHRASE, status, prepare, session, freshSession, create, resendVerify, finishSetup, signIn, forgotPhrase, resetPhrase, recoverAndRewrap, changePhrase, lock, deleteEverything, dataKey, hasLeft, share, adopt};
root.LIFAccount = API;
})(typeof window !== 'undefined' ? window : globalThis);
