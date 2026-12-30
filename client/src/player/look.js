// Tirage déterministe de l'apparence d'un personnage : ici l'identité (sexe, âge, taille, peau, démarche) et l'assemblage.
// La tête (coiffure, barbe, chapeau, lunettes, traits) est tirée par look-head.js, la tenue par look-body.js.
// Même nom + mêmes options = même personnage chez tous les joueurs.
import { dice, hashStr, mulberry } from './look-tools.js';
import { drawHead, headKey } from './look-head.js';
import { drawBody, bodyKey } from './look-body.js';

export { headKey, bodyKey };
/** Peaux proposées au hasard, de la plus claire à la plus foncée (tons chauds, jamais gris). */
const SKIN_W = [12, 16, 15, 13, 11, 10, 8, 6, 5, 4]; // poids de tirage
export const SKINS = ['#f7dbc8', '#f1c9ad', '#e9b893', '#dda57c', '#cb9068', '#b27a50', '#96623f', '#784a2f', '#5e3925', '#47291b'];

let anon = 0;
/**
 * @param opts { name, color, skin, gender: 'm'|'f', age, height (m), build (-1..1), outfit: {top, bottom, shoes, hair, ...},
 *               colors: {clé de look.colors: '#rrggbb'} (remplace la couleur tirée), attitude, weather }
 */
export function makeLook(opts = {}) {
  const unnamed = opts.name == null;
  const name = String(opts.name ?? 'anonyme#' + (anon++));
  const rnd = mulberry(hashStr(name) || 1), D = dice(name, 'age');
  const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) / 1.15; // ≈ N(0, 0.5)
  const g = opts.gender ? (opts.gender === 'f' ? 1 : 0) : rnd() < 0.5 ? 1 : 0;
  const age = opts.age ?? drawAge(D, unnamed, opts.skin != null);
  const kid = age < 18 ? Math.max(0, Math.min(1, (18 - age) / 12)) : 0; // 0 adulte .. 1 enfant de 6 ans
  const height = opts.height ?? (kid > 0 ? Math.max(1.1, (g ? 1.65 : 1.74) - kid * 0.62 + gauss() * 0.05) : Math.min(1.95, Math.max(1.55, (g ? 1.66 : 1.78) + gauss() * 0.13)));
  const build = Math.max(-1, Math.min(1, opts.build ?? gauss() * 0.9 + (age > 45 ? 0.2 : -0.05)));
  const skinRoll = rnd() * 100;
  const skin = opts.skin ?? SKINS[SKIN_W.findIndex((w, i) => skinRoll < SKIN_W.slice(0, i + 1).reduce((a, b) => a + b, 0))] ?? SKINS[2];

  const base = { name, g, age, height, build, kid, skin, old: age > 60, young: age < 30, rain: opts.weather === 'rain' };
  const body = drawBody(base, opts, dice(name, 'corps'));
  const head = drawHead(base, body, opts, dice(name, 'tete'));
  const formal = body.top === 'veste' || body.top === 'manteau' || body.top === 'trench', old = age > 58;
  const ATT = kid > 0.4 ? ['relax'] : formal ? ['relax', 'relax', 'relax', 'pockets', 'phone'] /* 'behind' retiré du tirage : poignets qui dépassent des hanches */ : ['relax', 'relax', 'relax', 'pockets', 'pockets', 'phone', 'crossed', 'hip'];
  return {
    name, g, age, height, build, kid,
    attitude: opts.attitude || ATT[Math.floor(rnd() * ATT.length)],
    ...body, ...head,
    colors: { skin, ...body.colors, ...head.colors, ...(opts.colors || {}) },
    // --- démarche et attitude (pour que les piétons ne marchent pas tous pareil)
    gait: {
      phase: rnd() * 6.283, cadence: 0.93 + rnd() * 0.14 - (old ? 0.04 : 0), arm: 0.7 + rnd() * 0.6, sway: 0.7 + rnd() * 0.7 + g * 0.25,
      bounce: 0.8 + rnd() * 0.5, stoop: old ? 0.04 + rnd() * 0.08 : rnd() * 0.025, toeOut: 0.04 + rnd() * 0.1,
      look: 0.6 + rnd() * 0.8, side: rnd() < 0.5 ? -1 : 1, hurry: rnd(),
    },
  };
}

/**
 * Âges tirés au hasard :
 *  - passant sans nom : 14-17 ans 7 %, 18-29 ans 34 %, 30-44 ans 29 %, 45-60 ans 17 %, 61-78 ans 13 % (jamais d'enfant de moins de
 *    14 ans dans la circulation : ils n'apparaissent que là où un module les demande, avec age) ;
 *  - nommé sans couleur de peau imposée (joueurs, clients) : 18 à 45 ans surtout ; conducteurs nommés avec peau : 18 à 78 ans.
 */
function drawAge(D, unnamed, driver) {
  const k = D.weighted(unnamed ? { 14: 7, 18: 34, 30: 29, 45: 17, 61: 13 } : driver ? { 18: 30, 30: 35, 45: 22, 61: 13 } : { 18: 62, 30: 33, 45: 5 });
  const span = { 14: 4, 18: 12, 30: 15, 45: 16, 61: 18 }[k];
  return +k + D.int(span);
}

/** Clé de cache de la géométrie entière : tout ce qui influe sur la forme, moitié par moitié. */
export function shapeKey(l, lod) { return headKey(l, lod) + '#' + bodyKey(l, lod); }
