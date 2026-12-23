// similarAtLeast doit donner exactement le même résultat que similarity au-dessus du seuil, et 0 en dessous
const assert = require('assert');
const SL = require('../src/scan_logic.js');
let g = 7; const rnd = n => (g = (g * 48271) % 2147483647) % n;
const mots = ['le', 'retour', 'du', 'roi', 'ombre', 'nuit', 'partie', '1', '2', 'final', 'the', 'end', 'é', 'dragon'];
const phrase = () => Array.from({length: rnd(6)}, () => mots[rnd(mots.length)]).join(' ');
const abime = t => { const a = [...t]; for (let i = rnd(4); i > 0; i--) a.splice(rnd(a.length + 1), rnd(2), 'abc'[rnd(3)]); return a.join(''); };
let hauts = 0;
for (let i = 0; i < 40000; i++){
  const a = phrase(), b = i % 2 ? abime(a) : phrase(), s = SL.similarity(a, b), f = SL.similarAtLeast(SL.norm(a), SL.norm(b), 0.8);
  if (s >= 0.8) hauts++;
  assert(Math.abs(f - (s >= 0.8 ? s : 0)) < 1e-9, JSON.stringify([a, b, s, f]));
}
assert(hauts > 1000);
console.log('similarAtLeast : identique à similarity (' + hauts + ' scores au-dessus du seuil sur 40000)');
