/* Lost in Frames · moteur de synchronisation (sans interface, sans service : testable seul).
 *
 * Chaque « collection » (coches, ajouts, corrections…) est vue comme un dictionnaire id → valeur.
 * Le moteur ne touche jamais au code de l'app : il compare l'état actuel avec ce qu'il a vu la dernière fois
 * pour savoir ce qui a changé sur l'appareil, et date chaque changement (u = horodatage, d = appareil).
 * Fusion entrée par entrée : le u le plus récent gagne ; à égalité, le plus grand identifiant d'appareil.
 * Une suppression devient une pierre tombale, gardée 90 jours.
 *
 * En ligne : des paquets chiffrés (un paquet = un morceau d'une collection) et un manifeste
 * qui ne contient que des numéros de version. Tout l'envoi se fait en une écriture groupée,
 * qui échoue si quelqu'un a écrit entre-temps : on relit, on refusionne, on renvoie.
 *
 *   const eng = LIFSyncEngine.create({kv, deviceId, collections, remote, seal, open});
 *   await eng.sync();   // → {pulled, pushed, applied}
 *   eng.pending();      // nombre de changements pas encore envoyés (après eng.scan())
 */
(function(root){
"use strict";
const META = 'lif_sync_meta', PACKS = 'lif_sync_packs';
const TOMB_DAYS = 90, SCHEMA = 1;

// petit hachage stable (cyrb53) : pour savoir si une valeur a changé, et pour répartir les ids en morceaux
function hash(str){
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++){ const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
const bucket = (id, n) => parseInt(hash(String(id)).slice(-6), 36) % n;
const wins = (a, b) => !b || a[0] > b[0] || (a[0] === b[0] && String(a[1]) > String(b[1]));   // a = [u, d, …]

function create(o){
  const kv = o.kv, now = o.now || (() => Date.now());
  const cols = new Map(o.collections.map(c => [c.name, c]));
  const load = (k, d) => { try{ return JSON.parse(kv.getItem(k) || 'null') || d; }catch(e){ return d; } };
  let meta = load(META, {});      // collection → id → [u, appareil, hachage, supprimé(0/1)]
  let packs = load(PACKS, {});    // paquet → {ver, at (updateTime), h (hachage du contenu envoyé ou reçu)}
  let manifestAt = load(PACKS + '_manifest', null);
  let pendingCount = 0;
  const save = () => { kv.setItem(META, JSON.stringify(meta)); kv.setItem(PACKS, JSON.stringify(packs)); kv.setItem(PACKS + '_manifest', JSON.stringify(manifestAt)); };
  // nom de paquet = « collection » ou « collection-morceau » (les noms de collection n'ont pas de tiret)
  const packOf = (c, id) => c.pack ? c.name + '-' + c.pack(id) : c.name + (c.parts > 1 ? '-' + String(bucket(id, c.parts)).padStart(2, '0') : '');
  const colOfPack = name => cols.get(name.split('-')[0]);

  // 1. ce qui a changé sur l'appareil depuis la dernière fois
  function scan(cur){
    const t = now(); let n = 0;
    cur = cur || {};
    for (const c of cols.values()){
      const data = cur[c.name] || (cur[c.name] = c.read() || {});
      // première fois sur cet appareil : ce qui existe déjà est daté « très ancien » (1), pour que ce qui est
      // déjà en ligne l'emporte en cas de désaccord ; ce qui n'existe qu'ici est quand même envoyé.
      const firstTime = !meta[c.name];
      const m = meta[c.name] || (meta[c.name] = {});
      for (const id of Object.keys(data)){
        const h = hash(JSON.stringify(data[id])), e = m[id];
        if (!e || e[3] || e[2] !== h){ m[id] = [firstTime ? 1 : Math.max(t, e ? e[0] + 1 : 0), o.deviceId, h, 0]; }
      }
      const gone = Object.keys(m).filter(id => !m[id][3] && !(id in data));
      // garde-fou : une collection qui se viderait d'un coup est sûrement mal lue, on n'envoie surtout pas ça
      if (gone.length > 20 && gone.length > (gone.length + Object.keys(data).length) / 2)
        throw Object.assign(new Error('Synchro arrêtée par sécurité : « ' + c.name + ' » perdrait ' + gone.length + ' entrées d\u2019un coup. Rien n\u2019a été envoyé.'), {code: 'MASS_DELETE'});
      for (const id of gone) m[id] = [Math.max(t, m[id][0] + 1), o.deviceId, '', 1];
      for (const id of Object.keys(m)) if (m[id][3] && t - m[id][0] > TOMB_DAYS * 864e5) delete m[id];
    }
    // changements pas encore en ligne : entrées des paquets modifiés, plus récentes que le dernier échange de ce paquet
    const g = groups();
    for (const [name, ids] of g){
      const p = packs[name], c = colOfPack(name);
      if (p && p.h === hash(JSON.stringify(payload(name, cur, ids)))) continue;
      for (const id of ids) if (meta[c.name][id][0] > ((p && p.t) || 0)) n++;
    }
    pendingCount = n;
    return cur;
  }
  // paquet → ids (une seule passe sur toutes les entrées)
  function groups(){
    const g = new Map();
    for (const name of Object.keys(packs)) if (colOfPack(name)) g.set(name, []);
    for (const c of cols.values()) for (const id of Object.keys(meta[c.name] || {})){
      const n = packOf(c, id); if (!g.has(n)) g.set(n, []); g.get(n).push(id);
    }
    return new Map([...g].sort((a, b) => a[0] < b[0] ? -1 : 1));
  }
  function payload(name, cur, ids){
    const c = colOfPack(name), m = meta[c.name] || {}, data = cur[c.name] || {}, entries = {};
    for (const id of ids.slice().sort()){
      const e = m[id];
      entries[id] = e[3] ? [e[0], e[1], null, 1] : [e[0], e[1], data[id]];
    }
    return {schema: SCHEMA, col: c.name, entries};
  }

  // 2. une passe complète : lire le manifeste, récupérer les paquets changés, fusionner, envoyer
  async function sync(){
    const stats = {pulled: 0, pushed: 0, applied: 0};
    let cur = scan();
    for (let attempt = 0; attempt < 4; attempt++){
      const man = await o.remote.getManifest();
      const changed = Object.keys(man.packs).filter(n => colOfPack(n) && (!packs[n] || packs[n].ver !== man.packs[n]));
      const got = changed.length ? await o.remote.getPacks(changed) : {};
      const dirty = new Set();
      for (const name of changed){
        const g = got[name]; if (!g) continue;
        const p = await o.open(name, g.ver, g.sealed);
        if (!p || p.schema !== SCHEMA) throw new Error('Paquet « ' + name + ' » d\u2019une version plus récente de l\u2019app : mets l\u2019app à jour.');
        const c = colOfPack(name), m = meta[c.name] || (meta[c.name] = {}), data = cur[c.name];
        for (const [id, r] of Object.entries(p.entries)){
          if (!wins(r, m[id])) continue;
          if (r[3]){ if (id in data){ delete data[id]; dirty.add(c.name); } m[id] = [r[0], r[1], '', 1]; }
          else { data[id] = r[2]; m[id] = [r[0], r[1], hash(JSON.stringify(r[2])), 0]; dirty.add(c.name); }
          stats.applied++;
        }
        packs[name] = {ver: g.ver, at: g.updateTime, h: hash(JSON.stringify(p)), t: now()};
        stats.pulled++;
      }
      for (const n of dirty) await cols.get(n).write(cur[n]);
      if (dirty.size){ cur = scan(cur); }     // l'app a pu normaliser ce qu'on lui a donné
      manifestAt = man.updateTime;
      save();
      // envoi : seulement les paquets dont le contenu a changé
      const writes = [], next = Object.assign({}, man.packs);
      for (const [name, ids] of groups()){
        const pl = payload(name, cur, ids), h = hash(JSON.stringify(pl));
        if (packs[name] && packs[name].h === h) continue;
        if (!Object.keys(pl.entries).length && !packs[name]) continue;
        const ver = (man.packs[name] || 0) + 1;
        writes.push({name, ver, h, sealed: await o.seal(name, ver, pl), updateTime: packs[name] ? packs[name].at : null});
        next[name] = ver;
      }
      if (!writes.length){ pendingCount = 0; return stats; }
      let res;
      try{ res = await o.remote.commit(writes, {packs: next, updateTime: man.updateTime}); }
      catch(e){ if (['FAILED_PRECONDITION', 'ALREADY_EXISTS', 'ABORTED'].includes(e.code)) continue; throw e; }   // quelqu'un a écrit entre-temps
      for (const w of writes) packs[w.name] = {ver: w.ver, at: res.packTimes[w.name], h: w.h, t: now()};
      manifestAt = res.manifestTime;
      stats.pushed += writes.length; pendingCount = 0;
      save();
      return stats;
    }
    throw Object.assign(new Error('Trop d\u2019écritures en même temps : réessaie dans un instant.'), {code: 'BUSY'});
  }
  // Oublier tout l'état de synchro (autre compte sur cet appareil) : la prochaine passe refusionne tout.
  function reset(){ meta = {}; packs = {}; manifestAt = null; save(); }
  return {sync, scan: () => { scan(); save(); return pendingCount; }, pending: () => pendingCount, reset, packOf: (n, id) => packOf(cols.get(n), id)};
}

const API = {create, hash, bucket, wins, SCHEMA, TOMB_DAYS};
if (typeof module !== 'undefined' && module.exports) module.exports = API;
root.LIFSyncEngine = API;
})(typeof window !== 'undefined' ? window : globalThis);
