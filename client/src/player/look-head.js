// Apparence de la TÊTE (fichier du lot tête) : coiffure, barbe, chapeau, lunettes, casque audio, traits, couleurs.
// Familles de coiffures (look.hair, valeurs connues des autres modules, à ne pas renommer) : court, rase, afro, milong, long,
// chignon, queue, calvitie, chauve. La variété vient de look.cut (0..3), propre à chaque famille.
import { skinDepth, luminance } from './look-tools.js';
import { quantBuild, quantKid, ageBand } from './rig.js';

// cheveux naturels du plus foncé au plus clair, puis roux
const DARKS = ['#17120f', '#241813', '#33211a'], BROWNS = ['#3f2919', '#543720', '#6f4c2c'], FAIRS = ['#976a38', '#c08c4a', '#d9b06c'], REDS = ['#8a3a1d', '#ad5227'];
const DYED = ['#b8577a', '#3f7d92', '#6a4f98', '#b4332e'];
const GREYS = ['#77777a', '#9a9996', '#bdbab4', '#dcd9d2'];
const HATS = ['#1b2333', '#14161a', '#3a3f47', '#7b3036', '#c08a2c', '#2f6f63', '#d8d2c4', '#4a5f86', '#a8875c'];
const LIPS = ['#b4605c', '#a94f55', '#c26a63', '#9c3d47'];

export function drawHead(b, body, opts, D) {
  const o = opts.outfit || {}, depth = skinDepth(b.skin), { g, age } = b, kid = age < 14;
  // --- coiffure
  const curly = depth > 0.5 ? 1 : depth > 0.3 ? 0.35 : 0.08; // cheveux très frisés
  const hair = o.hair || D.weighted(g
    ? { long: kid ? 34 : 32, milong: 24, queue: 20, chignon: kid ? 4 : 11, court: b.old ? 20 : 7, afro: 20 * curly }
    : { court: 58, rase: kid ? 5 : 13, milong: b.old ? 2 : 9, queue: b.old || kid ? 0 : 3, calvitie: age > 55 ? 16 : age > 42 ? 9 : 0, chauve: age > 40 ? 7 : age > 28 ? 2 : 0, afro: b.old ? 5 * curly : 16 * curly });
  let cut = o.cut ?? D.int(4);
  const grey = age > 66 ? D.chance(0.88) : age > 58 ? D.chance(0.55) : age > 45 ? D.chance(0.18) : false;
  const natural = depth > 0.55 ? { DARKS: 90, BROWNS: 10 } : depth > 0.32 ? { DARKS: 62, BROWNS: 34, FAIRS: 4 } : { DARKS: 22, BROWNS: 42, FAIRS: 27, REDS: 9 };
  const hairColor = grey ? D.pick(GREYS) : age > 14 && age < 36 && D.chance(0.045) ? D.pick(DYED) : D.pick({ DARKS, BROWNS, FAIRS, REDS }[D.weighted(natural)]);
  if (hair === 'rase' && o.cut == null && luminance(hairColor) > 150) cut = 3; // cheveux clairs tondus : un voile, pas un bonnet
  const fringe = o.fringe ?? (g === 1 && (hair === 'long' || hair === 'milong') && D.chance(0.35));
  // --- barbe : 1 = trois jours, 2 = pleine, 3 = moustache ou bouc
  const beard = o.beard ?? (g || age < 20 ? 0 : +D.weighted({ 0: 62, 1: 19, 2: 14, 3: 5 }));
  // --- accessoires : lunettes rares (~11 % de vue, 5 % de soleil)
  const coat = body.top === 'manteau' || body.top === 'trench' || body.top === 'doudoune';
  const roll = D.rnd(), hatFree = hair !== 'chignon' && hair !== 'queue' && hair !== 'afro';
  const hat = o.hat ?? (!hatFree ? 'none' : roll < (b.rain ? 0.24 : coat ? 0.14 : 0.03) ? 'bonnet' : roll > (b.young ? 0.9 : 0.96) ? 'casquette' : 'none');
  const pGlasses = D.rnd(), pSun = D.rnd();
  const glasses = o.glasses ?? (pGlasses < (b.old ? 0.26 : age > 44 ? 0.13 : 0.08) ? 1 : !kid && !b.rain && pSun < 0.055 ? 2 : 0); // 1 = vue, 2 = soleil
  const phones = (o.headphones ?? (age > 13 && age < 40 && D.chance(0.06))) && hat === 'none';
  // --- traits : forme du visage (0 ovale, 1 rond, 2 carré, 3 long), nez (0..2), expression (0 paisible, 1 sourire, 2 grand sourire)
  const face = D.int(4), nose = D.int(3), smile = opts.smile ?? +D.weighted({ 0: 12, 1: 58, 2: 30 });
  const earring = g === 1 && !kid && D.chance(0.45);
  // casque de pompier posé par d'autres modules : cheveux aplatis dessous (REF.skull). Les noms couvrent les équipes existantes.
  const helmet = !!(o.helmet ?? /^(nacelle|secours:pompiers)/.test(b.name));
  return {
    hair, cut, fringe, beard, hat, glasses, phones, helmet, eye: +D.weighted(depth > 0.45 ? { 0: 92, 2: 8 } : { 0: 58, 1: 24, 2: 18 }), face, nose, smile, earring,
    colors: { hair: hairColor, hair2: hairColor, hat: D.pick(HATS), lip: D.pick(LIPS), gem: D.chance(0.6) ? '#d9b45a' : '#d5d8dc', frame: D.pick(['#1b1b1f', '#1b1b1f', '#4a2f1a', '#7b3036', '#27364f']) },
    shape: headShape(face, g, b.kid, D.rnd() - 0.5), // proportions de la tête : échelle [x, y, z] de l'os HD (character.js)
  };
}

/** Facteurs [x, y, z] de l'os de la tête, selon la forme du visage (0 ovale, 1 rond, 2 carré, 3 fin). */
export function headShape(face, g, kid, r = 0) {
  const w = [1.05, 1.125, 1.1, 1.015][face] - 0.012 * g, h = [0.985, 0.955, 0.965, 1.005][face], d = [1.02, 1.05, 1.045, 1][face];
  return [w + (1.13 - w) * kid + 0.03 * r, h + (1.01 - h) * kid - 0.03 * r, d + (1.06 - d) * kid];
}
const FALL = { long: 1, milong: 1, queue: 1, chignon: 1 }; // cheveux qui rencontrent col, capuche, écharpe et sac
/** Tout ce qui change la FORME de la tête. Ajouter ici chaque nouveau champ qui influe sur la géométrie. */
export function headKey(l, lod) {
  return [l.g, quantBuild(l), quantKid(l), ageBand(l.age), l.hair, l.cut, l.fringe ? 1 : 0, l.beard, l.hat, l.helmet ? 1 : 0, FALL[l.hair] ? [l.top === 'hoodie' || l.top === 'doudoune' ? l.top : ['manteau', 'trench', 'veste'].includes(l.top) ? 'v' : '', l.scarf ? 1 : 0, l.bag === 'dos' ? 1 : 0].join('') : '',
    lod ? 'L' + (l.face * 3 + l.nose + '.' + l.eye + '.' + (l.smile === 2 ? 1 : 0) + (l.glasses === 2 ? 's' : '')) : [l.glasses, l.phones ? 1 : 0, l.eye, l.face, l.nose, l.smile, l.earring ? 1 : 0].join('.')].join('|');
}
