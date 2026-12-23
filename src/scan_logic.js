// ===== Médiathèque — logique de scan (v3) =====
// Transforme une liste de fichiers {path, type, size} en catalogue :
//   films, animeMovies, shows (séries/animes -> groupes/saisons -> épisodes)
// et rapproche deux catalogues (renommages / déplacements).
(function(root){
"use strict";

const VIDEO_EXT = /\.(mkv|avi|mp4|mov|m4v|wmv|mpg|mpeg|webm)$/i;
const QUALITY_RE = /\b(1080p|720p|2160p|480p|4k|bluray|blu-ray|bdrip|brrip|web(rip|-dl)?|hdlight|hdtv|x264|x265|h264|h265|hevc|av1|dcp|multi|vostfr|vff|vfq|vfi|vf2?|french|truefrench|dvdrip|ac3|flac|opus|aac|5\.1|5\.0|1\.0|10bits?|remux|hq|fhd|bd)\b/i;
const SCENE_TAGS_RE = /\b(FiNAL|FINAL|Final|PROPER|REPACK|CUSTOM|UNCENSORED|iNTERNAL)\b/g;
const BONUS_RE = /\b(bonus|extras?|specials?|sp[eé]ciaux|ova|oav|making[ -]?of)\b/i;

function stripAccents(s){ return String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, ''); }
function norm(t){
  return stripAccents(t).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function slugify(s){
  const t = stripAccents(s).replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
  return t || 'x';
}
function makeUidFactory(){
  const seen = new Set();
  return function uid(...parts){
    const base = 'i-' + parts.filter(p => p !== null && p !== undefined && p !== '').map(String).map(slugify).join('-');
    let u = base, n = 2;
    while (seen.has(u)){ u = `${base}-${n}`; n++; }
    seen.add(u);
    return u;
  };
}
function uniqueFactory(){
  const seen = new Set();
  return function(base){
    let u = base, n = 2;
    while (seen.has(u)){ u = `${base}-${n}`; n++; }
    seen.add(u);
    return u;
  };
}

function cleanTitle(rawName){
  let t = rawName.replace(VIDEO_EXT, '');
  t = t.replace(/^\[\s*Torrent911\.\w+\s*\]\s*/i, '');
  if ((t.match(/\./g) || []).length > 3) t = t.replace(/\./g, ' ');
  t = t.replace(/\s+/g, ' ').trim();
  const m = t.match(/\((19|20)\d{2}\)/);
  if (m){
    t = t.slice(0, t.indexOf(m[0]) + m[0].length);
  } else {
    const m2 = t.match(/\b(19|20)\d{2}\b/);
    if (m2){
      t = t.slice(0, t.indexOf(m2[0]) + m2[0].length);
    } else {
      const m3 = QUALITY_RE.exec(t);
      if (m3) t = t.slice(0, m3.index);
    }
  }
  t = t.replace(/[-_.]+$/, '');
  t = t.replace(/\s+/g, ' ').trim().replace(/^-|-$/g, '').trim();
  if (!t.includes(' ') && t.includes('.')) t = t.replace(/\./g, ' ');
  if ((t.match(/\(/g)||[]).length > (t.match(/\)/g)||[]).length) t = t + ')';
  return t.replace(/\s+/g, ' ').trim();
}
function extractYear(t){
  const m = String(t).match(/(19|20)\d{2}/);
  return m ? m[0] : null;
}

// ---------- Films ----------
function buildFilmsCatalog(entries){
  const films = [];
  for (const e of entries){
    if (e.type !== 'file' || !VIDEO_EXT.test(e.path)) continue;
    const parts = e.path.split('/');
    let genre = 'Non classés', franchise = null, name = parts[parts.length-1];
    if (parts.length === 2){ genre = parts[0]; }
    else if (parts.length >= 3){ genre = parts[0]; franchise = parts[1]; }
    const title = cleanTitle(name);
    films.push({genre, franchise, title, year: extractYear(title), size: e.size || 0, path: e.path});
  }
  return films;
}

// ---------- Episodes ----------
function romanToInt(s){
  const map = {I:1,V:5,X:10,L:50,C:100};
  let total = 0, prev = 0;
  for (const ch of s.toUpperCase().split('').reverse()){
    const v = map[ch] || 0;
    if (v < prev) total -= v; else { total += v; prev = v; }
  }
  return total || null;
}
function seasonNumberFromLabel(label){
  if (/\bspecials?\b|\bsp[eé]ciaux\b/i.test(label)) return 0;
  let m = label.match(/(?<![a-z])S\s?(\d{1,2})(?!\d)/i)
       || label.match(/\bsaison[\s._-]*(\d{1,2})(?!\d)/i)
       || label.match(/\bseason[\s._-]*(\d{1,2})(?!\d)/i);
  if (m) return parseInt(m[1], 10);
  m = label.match(/\blivre\s+([IVXLC]+)\b/i);
  if (m) return romanToInt(m[1]);
  return null;
}
function tidyEpisodeTitle(rest){
  if (!rest) return null;
  let t = rest.replace(/\[[^\]]*\]/g, ' ');
  t = t.replace(/(\w)_(\w)/g, "$1'$2");
  if ((t.match(/\./g) || []).length >= 2 && !/\s\w+\s\w+\s/.test(t)) t = t.replace(/\./g, ' ');
  const q = QUALITY_RE.exec(t);
  if (q) t = t.slice(0, q.index);
  t = t.replace(SCENE_TAGS_RE, ' ');
  t = t.replace(/^[\s\-–.:#]+/, '').replace(/[\s\-–.:#]+$/, '').replace(/\s+/g, ' ').trim();
  if (!t || /^[\d\s.]+$/.test(t)) return null;
  return t;
}
function parseEpisode(fileName){
  let base = fileName.replace(VIDEO_EXT, '');
  base = base.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
  let season = null, num = null, rest = null, m;
  const after = (str, mm) => str.slice(mm.index + mm[0].length);
  const spaced = base.replace(/[._]/g, ' ').replace(/\s+/g, ' ');
  if ((m = base.match(/(?<![a-z])S(\d{1,2})\s?[Ex](\d{1,4})(?!\d)/i))){
    season = +m[1]; num = m[2]; rest = after(base, m);
  } else if ((m = base.match(/(?<![a-z])S(\d{1,2})[ .](\d{1,3})(?=[ .]|$)/i))){
    season = +m[1]; num = m[2]; rest = after(base, m);
  } else if ((m = base.match(/(?<![a-z])S(\d{1,2})\b[^-–]*?[-–]\s*(\d{1,4}(?:\.\d)?)(?!\d)/i))){
    season = +m[1]; num = m[2]; rest = after(base, m);
  } else if ((m = base.match(/\b(?:ep(?:isode)?|[ée]pisode)\.?\s*(\d{1,4})(?!\d)/i))){
    num = m[1]; rest = after(base, m);
  } else if ((m = base.match(/(?:^|[ .])E(\d{1,4})(?=[ .]|$)/i))){
    num = m[1]; rest = after(base, m);
  } else if ((m = base.match(/^\s*(\d{1,4})(?=\s|-|\.|$)/))){
    num = m[1]; rest = after(base, m);
  } else {
    // Numéro "nu" : on prend le plus tôt entre "- 05" et un nombre isolé (Dragon.Ball.Z.183.Titre)
    const dash = base.match(/[-–]\s*(\d{1,4}(?:\.\d)?)(?=\s*[-–]|\s|$)/);
    const spacedNC = base.replace(/[._]/g, ' ');
    let gen = null;
    const re = /\b(\d{2,4})\b/g;
    let mm;
    while ((mm = re.exec(spacedNC))){
      const n = +mm[1];
      if ([1080, 720, 2160, 480].includes(n)) continue;
      if ((n === 264 || n === 265) && /[hx]\s?$/i.test(spacedNC.slice(0, mm.index))) continue;
      if (n >= 1900 && n <= 2099) continue;
      gen = mm; break;
    }
    if (dash && (!gen || dash.index <= gen.index)){
      num = dash[1]; rest = after(base, dash);
    } else if (gen){
      num = gen[1]; rest = spacedNC.slice(gen.index + gen[0].length);
    }
  }
  if (season === null){
    const ms = base.match(/\bsaison[\s._-]*(\d{1,2})(?!\d)/i);
    if (ms) season = +ms[1];
  }
  if (num !== null){
    num = String(num).includes('.') ? String(parseFloat(num)) : String(parseInt(num, 10));
  }
  let title = tidyEpisodeTitle(rest);
  if (num === null){
    title = tidyEpisodeTitle(base) || base;
  }
  return {season, num, title};
}

function canonicalShowName(topDirName){
  const m = topDirName.match(/^(.*?)\s+S(\d+)$/i);
  return m ? m[1].trim() : topDirName;
}

function epSortKey(ep){
  const n = ep.num !== null ? parseFloat(ep.num) : 1e9;
  return [ep.bonus ? 1 : 0, ep.season !== null ? ep.season : 0, n, ep.title || ''];
}
function cmpKeys(a, b){
  for (let i = 0; i < a.length; i++){
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return 0;
}
function groupSortKey(g){
  const extra = BONUS_RE.test(g.label) ? 1 : 0;
  const family = norm(g.label.replace(/(?<![a-z])S\s?\d{1,2}(?!\d)|\bsaison\s*\d+|\bseason\s*\d+|\blivre\s+[IVXLC]+\b|\([^)]*\)/gi, ''));
  return [extra, family, g.seasonNum !== null ? g.seasonNum : 999, g.label];
}

function isSeasonLike(label){
  return seasonNumberFromLabel(label) !== null || BONUS_RE.test(label) || /^(episodes?|[ée]pisodes?)$/i.test(label.trim());
}
function prettyGroupLabel(label, showName){
  let t = label;
  if ((t.match(/\./g) || []).length >= 2) t = t.replace(/[._]/g, ' ');
  const q = QUALITY_RE.exec(t);
  if (q && q.index > 0) t = t.slice(0, q.index);
  t = t.replace(/\s+/g, ' ').trim().replace(/[-–\s]+$/, '');
  const ns = norm(showName), nt = norm(t);
  if (ns && nt.startsWith(ns + ' ')){
    // retire le nom de la série en tête : "Game of Thrones S02" -> "S02"
    const words = showName.trim().split(/\s+/).length;
    t = t.split(/\s+/).slice(words).join(' ').replace(/^[-–:\s]+/, '');
  }
  const sn = seasonNumberFromLabel(label);
  if (sn === 0) return 'Spéciaux';
  if (sn > 0 && /(?<![a-z])S\s?\d{1,2}(?!\d)|saison|season/i.test(label)) return 'Saison ' + sn;
  if (/^episodes$/i.test(t)) t = 'Épisodes';
  return t || label;
}

function buildShows(entries, cat, rootName){
  const prefix = cat === 'series' ? 'serie' : 'anime';
  const full = p => (rootName ? rootName + '/' : '') + p;
  const standalone = [];
  const files = entries.filter(e => e.type === 'file' && VIDEO_EXT.test(e.path));

  // Licence : un dossier de premier niveau qui contient plusieurs séries
  // (ex. Game of Thrones/{Game of Thrones, House of the Dragon}, Dragon Ball/{Dragon Ball Z, ...})
  const subdirs = new Map(); // top -> Map(sub -> {hasSeasonSubdirs})
  for (const e of files){
    const parts = e.path.split('/');
    if (parts.length < 3) continue;
    if (!subdirs.has(parts[0])) subdirs.set(parts[0], new Map());
    const m = subdirs.get(parts[0]);
    if (!m.has(parts[1])) m.set(parts[1], {seasonSub: false});
    if (parts.length >= 4 && isSeasonLike(parts[2])) m.get(parts[1]).seasonSub = true;
  }
  const licenceSubs = new Map(); // top -> Set(sub) devenant des séries à part entière
  for (const [top, m] of subdirs){
    const candidates = [...m.entries()].filter(([sub]) => !isSeasonLike(sub));
    if (candidates.length >= 2 || (candidates.length === 1 && candidates[0][1].seasonSub)){
      licenceSubs.set(top, new Set(candidates.map(c => c[0])));
    }
  }

  const byShow = new Map();
  for (const e of files){
    let parts = e.path.split('/');
    const fileName = parts[parts.length-1];
    if (parts.length === 1){
      const title = cleanTitle(fileName);
      standalone.push({title, year: extractYear(title), size: e.size || 0, path: full(e.path)});
      continue;
    }
    let franchise = null;
    if (licenceSubs.has(parts[0]) && parts.length >= 3 && licenceSubs.get(parts[0]).has(parts[1])){
      franchise = parts[0];
      parts = parts.slice(1);
    }
    // dossier contenant un seul épisode portant le même nom que le fichier -> on l'ignore
    if (parts.length >= 3){
      const parent = parts[parts.length-2];
      if (norm(parent) === norm(fileName.replace(VIDEO_EXT, ''))) parts = parts.slice(0, -2).concat([fileName]);
    }
    const top = parts[0];
    const show = canonicalShowName(top);
    let groupLabel, section = null;
    if (parts.length === 2){
      const m = top.match(/\bS(\d+)\b/i);
      groupLabel = m ? `Saison ${parseInt(m[1],10)}` : 'Episodes';
    } else {
      groupLabel = parts[1];
      if (parts.length >= 4) section = parts[2];
    }
    const key = (franchise ? franchise + '\u0000' : '') + show;
    if (!byShow.has(key)) byShow.set(key, {show, franchise, rows: []});
    byShow.get(key).rows.push({groupLabel, section, fileName, size: e.size || 0, path: full(e.path)});
  }

  const shows = [];
  const showUniq = uniqueFactory();
  for (const {show, franchise, rows} of byShow.values()){
    const labels = new Set(rows.map(r => r.groupLabel));
    // Un dossier "à plat" où presque chaque fichier porte son année entre
    // parenthèses est une collection de films, pas une série.
    if (labels.size === 1 && labels.has('Episodes')){
      const withYear = rows.filter(r => /\((19|20)\d{2}\)/.test(r.fileName)).length;
      if (withYear / rows.length >= 0.8){
        for (const r of rows){
          const title = cleanTitle(r.fileName);
          standalone.push({title, year: extractYear(title), size: r.size, path: r.path});
        }
        continue;
      }
    }
    const showSlug = slugify(show);
    const showId = showUniq(`s-${prefix}-${showSlug}`);
    const groupsMap = new Map();
    const uniq = uniqueFactory();
    for (const r of rows){
      if (!groupsMap.has(r.groupLabel)){
        groupsMap.set(r.groupLabel, {
          key: slugify(r.groupLabel),
          label: r.groupLabel,
          title: prettyGroupLabel(r.groupLabel, show),
          seasonNum: seasonNumberFromLabel(r.groupLabel),
          legacyId: `i-${prefix}-${showSlug}-${slugify(r.groupLabel)}`,
          episodes: []
        });
      }
      const g = groupsMap.get(r.groupLabel);
      const p = parseEpisode(r.fileName);
      const bonus = !!(r.section && BONUS_RE.test(r.section));
      const epKey = p.num !== null
        ? (p.season !== null ? `s${p.season}e${p.num}` : `e${p.num}`)
        : slugify(p.title || r.fileName);
      const id = uniq(`e-${prefix}-${showSlug}-${g.key}${bonus ? '-bonus' : ''}-${slugify(epKey)}`);
      g.episodes.push({id, season: p.season, num: p.num, title: p.title, size: r.size, bonus, path: r.path});
    }
    const groups = [...groupsMap.values()];
    for (const g of groups) g.episodes.sort((a, b) => cmpKeys(epSortKey(a), epSortKey(b)));
    groups.sort((a, b) => cmpKeys(groupSortKey(a), groupSortKey(b)));
    shows.push({id: showId, cat, name: show, franchise, groups});
  }
  shows.sort((a, b) => (a.franchise || a.name).localeCompare(b.franchise || b.name, 'fr') || a.name.localeCompare(b.name, 'fr'));
  return {shows, standalone};
}

function dedupeByTitle(items){
  const seen = new Map();
  for (const it of items){
    const k = norm(it.title);
    const prev = seen.get(k);
    if (!prev || (it.size||0) > (prev.size||0)) seen.set(k, it);
  }
  return [...seen.values()];
}

// Années connues pour des fichiers sans année dans le nom : données PERSONNELLES de l'utilisateur,
// fournies à l'exécution (jamais dans le dépôt). Elles entrent dans les identifiants : ne pas les perdre.
// Lue à chaque scan (et non une seule fois au chargement) : Lost in Frames la charge depuis le stockage de l'appareil.
function knownYearsTable(){ return (typeof globalThis !== 'undefined' && globalThis.LIF_KNOWN_YEARS) || {}; }

function applyKnownYears(items){
  const KNOWN_YEARS = knownYearsTable();
  for (const it of items){
    if (!it.year){
      const y = KNOWN_YEARS[norm(it.title)];
      if (y) it.year = y;
    }
  }
}

// buckets: {films:[...], series:[...], animes:[...]} ; chemins relatifs à la catégorie
function assembleCatalog(buckets){
  const films = buildFilmsCatalog(buckets.films || []);
  applyKnownYears(films);
  const uidFilms = makeUidFactory();
  for (const it of films) it.id = uidFilms('film', it.title, it.year);

  const roots = Object.assign({films: 'Films', series: 'Séries', animes: 'Animes'}, buckets.roots || {});
  const seriesRes = buildShows(buckets.series || [], 'series', roots.series);
  const animesRes = buildShows(buckets.animes || [], 'animes', roots.animes);

  const uidMovies = makeUidFactory();
  // on garde tous les fichiers, même en double : l'onglet « doublons » les signale, sans rien supprimer
  const animeMovies = animesRes.standalone.concat(seriesRes.standalone);
  applyKnownYears(animeMovies);
  for (const it of animeMovies) it.id = uidMovies('animemovie', it.title, it.year);
  // chemins relatifs au dossier racine (pour la lecture et les doublons)
  for (const it of films) it.path = roots.films + '/' + it.path;

  return {
    version: 3,
    films,
    animeMovies,
    shows: seriesRes.shows.concat(animesRes.shows)
  };
}

// ---------- Similarité ----------
function levenshtein(a, b){
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = new Array(n+1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++){
    const cur = new Array(n+1);
    cur[0] = i;
    for (let j = 1; j <= n; j++){
      cur[j] = Math.min(prev[j]+1, cur[j-1]+1, prev[j-1] + (a[i-1] === b[j-1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}
function similarity(a, b){
  const na = norm(a), nb = norm(b);
  if (!na && !nb) return 1;
  let score = 1 - levenshtein(na, nb) / (Math.max(na.length, nb.length) || 1);
  const shorter = na.length < nb.length ? na : nb, longer = na.length < nb.length ? nb : na;
  if (shorter.length >= 4 && (' ' + longer + ' ').includes(' ' + shorter + ' ')) score = Math.max(score, 0.85);
  return score;
}
// même score que similarity(), sur des textes déjà passés par norm(), mais 0 dès qu'il est sûr que le score serait
// sous « min » : évite presque tous les calculs quand on compare un fichier à des centaines de titres d'épisodes
function similarAtLeast(na, nb, min){
  if (na === nb) return 1;
  const max = Math.max(na.length, nb.length), shorter = na.length < nb.length ? na : nb, longer = na.length < nb.length ? nb : na;
  const inside = shorter.length >= 4 && (' ' + longer + ' ').includes(' ' + shorter + ' ') ? 0.85 : 0;
  const limit = max * (1 - Math.max(min, inside)) + 1e-9;
  if (longer.length - shorter.length > limit) return inside >= min ? inside : 0;
  let prev = Array.from({length: nb.length + 1}, (_, j) => j);
  for (let i = 1; i <= na.length; i++){
    const cur = [i]; let low = i;
    for (let j = 1; j <= nb.length; j++){
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (na[i - 1] === nb[j - 1] ? 0 : 1));
      cur[j] = v; if (v < low) low = v;
    }
    if (low > limit) return inside >= min ? inside : 0;
    prev = cur;
  }
  const score = Math.max(inside, 1 - prev[nb.length] / max);
  return score >= min ? score : 0;
}

// ---------- Rapprochement ancien / nouveau catalogue ----------
function flattenItems(cat){
  const out = [];
  const noYear = t => String(t).replace(/\(?\b(19|20)\d{2}\b\)?/g, ' ').trim();
  for (const it of cat.films || []) out.push({kind: 'movie', id: it.id, size: it.size || 0, label: noYear(it.title)});
  for (const it of cat.animeMovies || []) out.push({kind: 'movie', id: it.id, size: it.size || 0, label: noYear(it.title)});
  for (const sh of cat.shows || []){
    for (const g of sh.groups){
      for (const ep of g.episodes){
        out.push({
          kind: 'ep', id: ep.id, size: ep.size || 0, showId: sh.id,
          label: `${sh.name} ${g.label} ${ep.num !== null ? 'E' + ep.num : ''} ${ep.title || ''}`
        });
      }
    }
  }
  return out;
}

// isPrecious(id) -> true si l'élément porte des infos à conserver (coches, titre modifié…)
function reconcile(oldCat, newCat, isPrecious){
  const oldItems = flattenItems(oldCat), newItems = flattenItems(newCat);
  const oldIds = new Set(oldItems.map(x => x.id));
  const newIds = new Set(newItems.map(x => x.id));
  const disappeared = oldItems.filter(x => !newIds.has(x.id));
  const appeared = newItems.filter(x => !oldIds.has(x.id));

  const bySize = new Map();
  for (const a of appeared){
    if (!a.size) continue;
    const k = a.kind + ':' + a.size;
    if (!bySize.has(k)) bySize.set(k, []);
    bySize.get(k).push(a);
  }
  const oldBySize = new Map();
  for (const d of disappeared){
    if (!d.size) continue;
    const k = d.kind + ':' + d.size;
    oldBySize.set(k, (oldBySize.get(k) || 0) + 1);
  }

  const claimed = new Set();
  const autoMoves = [];
  const pending = [];
  for (const d of disappeared){
    if (d.size){
      const k = d.kind + ':' + d.size;
      const cands = (bySize.get(k) || []).filter(a => !claimed.has(a.id));
      if (cands.length === 1 && oldBySize.get(k) === 1){
        claimed.add(cands[0].id);
        autoMoves.push({oldId: d.id, newId: cands[0].id, kind: d.kind, oldLabel: d.label, newLabel: cands[0].label});
        continue;
      }
    }
    pending.push(d);
  }

  const suggestions = [];
  for (const d of pending){
    if (!isPrecious(d.id)) continue;
    let best = null, bestScore = 0;
    for (const a of appeared){
      if (a.kind !== d.kind || claimed.has(a.id)) continue;
      const s = similarity(d.label, a.label);
      if (s > bestScore){ bestScore = s; best = a; }
    }
    if (best && bestScore >= 0.6){
      claimed.add(best.id);
      suggestions.push({oldId: d.id, newId: best.id, kind: d.kind, oldLabel: d.label, newLabel: best.label, score: bestScore});
    }
  }
  suggestions.sort((a, b) => b.score - a.score);

  // Séries renommées : on suit la majorité de leurs épisodes
  const oldShowOf = new Map(oldItems.filter(x => x.kind === 'ep').map(x => [x.id, x.showId]));
  const newShowOf = new Map(newItems.filter(x => x.kind === 'ep').map(x => [x.id, x.showId]));
  const newShowIds = new Set((newCat.shows || []).map(s => s.id));
  const votes = {};
  for (const mv of autoMoves.concat(suggestions)){
    if (mv.kind !== 'ep') continue;
    const os = oldShowOf.get(mv.oldId), ns = newShowOf.get(mv.newId);
    if (!os || !ns || os === ns || newShowIds.has(os)) continue;
    votes[os] = votes[os] || {};
    votes[os][ns] = (votes[os][ns] || 0) + 1;
  }
  const showMoves = [];
  for (const os of Object.keys(votes)){
    const best = Object.entries(votes[os]).sort((a, b) => b[1] - a[1])[0];
    showMoves.push({oldId: os, newId: best[0]});
  }

  return {
    autoMoves, suggestions, showMoves,
    added: appeared.length - claimed.size,
    removed: disappeared.length - autoMoves.length - suggestions.length
  };
}

const EXPORTS = {
  VIDEO_EXT, stripAccents, norm, slugify, makeUidFactory, cleanTitle, extractYear,
  parseEpisode, seasonNumberFromLabel, buildFilmsCatalog, buildShows, assembleCatalog,
  dedupeByTitle, similarity, similarAtLeast, reconcile, flattenItems,
  get KNOWN_YEARS(){ return knownYearsTable(); }
};
if (typeof module !== 'undefined' && module.exports) module.exports = EXPORTS;
root.ScanLogic = EXPORTS;
})(typeof window !== 'undefined' ? window : globalThis);
