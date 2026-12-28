// Apparence du CORPS (fichier du lot corps) : vêtements, chaussures, sac, écharpe, coupe, motif, couleurs.
// Valeurs connues des autres modules, à ne pas renommer — top : tshirt, shirt, pull, hoodie, blouson, veste, manteau, trench,
// doudoune, robe ; bottom : jean, pantalon, short, jupe, none ; shoes : baskets, bottines, derbies, talons ;
// bag : none, dos, bandouliere, tote. La variété vient de look.fit (0..2) et look.motif (0..3).
import { quantBuild, quantKid, ageBand } from './rig.js';
import { luminance } from './look-tools.js';
import { pocketOf } from './cloth.js';

// Teintes de ville d'aujourd'hui : un fond de neutres lisibles (jamais noir pur), des couleurs franches mais adoucies.
const NEUTRAL = ['#23293a', '#2e3138', '#474c56', '#7c8087', '#a9a599', '#d9d2c2', '#efeae0', '#f5f3ee', '#6d5a45', '#4a5240'];
const COLOR = ['#c8473c', '#d98a2b', '#e6c04a', '#4f8f6a', '#2f7f7a', '#3f78b5', '#5a6fc0', '#8a5aa0', '#c9627f', '#e08a6a', '#8fb4cf', '#a8bf8e'];
const DENIM = ['#22304c', '#2f4870', '#44648f', '#6284ad', '#86a3c4', '#22252c', '#3a3d44'];
// (les quatre premières : pantalons d'uniforme attendus par les équipes de secours — ne pas les retirer)
const TROUSER = ['#1c1e22', '#2c2f36', '#27364f', '#3c4048', '#5d5647', '#77694f', '#a08f6e', '#c8bb9d', '#46523f', '#6b3a34'];
const LEATHER = ['#1d1916', '#3a281b', '#5b3b22', '#7d5530', '#a9794a'];
const SNEAK = ['#f4f2ed', '#f4f2ed', '#e4dfd3', '#2b2d33', '#8d9096', '#3f5f8f', '#c8473c', '#4f8f6a', '#e6c04a'];
const INNER = ['#f5f3ee', '#e6ecf3', '#cfdcea', '#2b3140', '#d9d2c2', '#efe0c8', '#b9c9d8'];
const COATS = ['#23293a', '#2e3138', '#55585f', '#6d5a45', '#b08d5f', '#c9ae80', '#46523f', '#7b3036', '#8c8a83', '#2f5a63'];
const TRENCH = ['#c9ae80', '#b99c6b', '#a88a60', '#2b3550'];
const PUFF = ['#23293a', '#2e3138', '#c8473c', '#d98a2b', '#2f7f7a', '#3f78b5', '#46523f', '#d9d2c2', '#8a5aa0'];

export function drawBody(b, opts, D) {
  const o = opts.outfit || {}, { g, age, rain, young, old } = b, child = age < 14;
  const top = o.top || D.weighted(child
    ? { tshirt: rain ? 4 : 34, hoodie: 28, pull: 14, blouson: 8, doudoune: rain ? 34 : 10, robe: g && !rain ? 12 : 0 }
    : g
      ? { tshirt: rain ? 3 : 19, shirt: rain ? 3 : 12, pull: old ? 18 : 12, hoodie: old ? 1 : young ? 15 : 7, blouson: 12, veste: 8, manteau: rain ? 16 : old ? 10 : 4, trench: rain ? 18 : 4, doudoune: rain ? 18 : 5, robe: rain ? 3 : 14 }
      : { tshirt: rain ? 4 : 23, shirt: rain ? 4 : 15, pull: old ? 20 : 12, hoodie: old ? 1 : young ? 24 : 11, blouson: 15, veste: 9, manteau: rain ? 12 : old ? 8 : 3, trench: rain ? 8 : 1, doudoune: rain ? 20 : 6 });
  const coat = top === 'manteau' || top === 'trench' || top === 'doudoune', formal = top === 'veste' || top === 'manteau' || top === 'trench';
  const light = top === 'tshirt' || top === 'hoodie' || top === 'shirt';
  let bottom = o.bottom || (g
    ? D.weighted({ jean: 46, pantalon: 26, jupe: top === 'doudoune' ? 4 : 15, short: light && !old && !rain ? 10 : 0 })
    : D.weighted({ jean: 50, pantalon: 36, short: light && !old && !rain ? (child ? 26 : 12) : 0 }));
  if (top === 'robe') bottom = 'none';
  if (bottom === 'short' && (coat || top === 'veste')) bottom = 'jean';
  const skirt = bottom === 'jupe' || top === 'robe';
  const shoes = o.shoes || (child ? 'baskets' : D.weighted(g
    ? { baskets: skirt ? 44 : 60, bottines: 26, talons: skirt || formal ? 14 : 3 }
    : { baskets: formal ? 38 : 72, bottines: 16, derbies: formal ? 40 : 8 }));
  const sleeve = top === 'tshirt' || (top === 'robe' && D.chance(0.6)) ? 'short' : 'long';
  const tights = skirt && !child && D.chance(0.45), tucked = top === 'shirt' && D.chance(0.35);
  const scarf = !!(o.scarf ?? (!child && D.chance(top === 'manteau' || top === 'trench' ? 0.28 : top === 'doudoune' ? 0.16 : 0.02)));
  const bag = o.bag ?? (child ? D.weighted({ none: 40, dos: 60 }) : D.weighted(g ? { none: 48, dos: 16, bandouliere: 20, tote: 16 } : { none: 62, dos: 25, bandouliere: 10, tote: 3 }));

  // --- couleurs : un haut coloré une fois sur deux, le reste s'accorde (bas plus sobre)
  const neutral = () => D.pick(NEUTRAL), color = () => D.pick(COLOR), vivid = child ? 0.75 : old ? 0.32 : 0.5;
  const topColor = opts.color ?? (top === 'trench' ? D.pick(TRENCH) : top === 'doudoune' ? D.pick(PUFF) : top === 'manteau' || top === 'veste' ? D.pick(COATS)
    : top === 'blouson' ? (D.chance(0.45) ? D.pick(LEATHER) : D.pick(COATS)) : D.chance(vivid) ? color() : neutral());
  const bottomColor = bottom === 'jean' || (bottom === 'short' && D.chance(0.5)) ? D.pick(DENIM) : bottom === 'jupe' && D.chance(0.4) ? color() : D.pick(TROUSER);
  const legs = tights ? D.pick(['#23232a', '#23232a', '#4a3530']) : b.skin;
  // un haut d'uniforme demandé par un module (secours, police) reste uni ; un second ton toujours lisible sur le premier
  const plain = o.top === 'blouson' && o.motif == null;
  const contrast = (c) => (Math.abs(luminance(c) - luminance(topColor)) > 55 ? c : luminance(topColor) > 130 ? '#23293a' : '#f5f3ee');
  return {
    top, bottom, shoes, sleeve, tights, tucked, scarf, bag, turtleneck: top === 'pull' && D.chance(0.25),
    fit: o.fit ?? (plain ? (D.int(3), 1) : D.int(3)),                                          // 0 ajusté, 1 droit, 2 ample
    motif: o.motif ?? (plain ? 0 : 1) * +D.weighted({ 0: 62, 1: 14, 2: 14, 3: 10 }),   // 0 uni, 1 rayures, 2 bicolore, 3 dessin (sans marque)
    colors: {
      top: topColor, top2: contrast(D.chance(0.5) ? '#f5f3ee' : D.chance(0.5) ? '#23293a' : color()), bottom: top === 'robe' ? topColor : bottomColor,
      shoes: shoes === 'baskets' ? D.pick(SNEAK) : D.pick(LEATHER), shoes2: D.chance(0.5) ? '#2b2d33' : color(),
      sole: shoes === 'baskets' ? (D.chance(0.85) ? '#ecebe6' : '#2a2a2c') : '#1a1816',
      bag: D.chance(0.4) ? color() : D.chance(0.5) ? D.pick(LEATHER) : neutral(), inner: D.pick(INNER), scarf: D.chance(0.6) ? color() : neutral(),
      legs, belt: D.pick(LEATHER),
    },
  };
}

/** Tout ce qui change la FORME du corps. Ajouter ici chaque nouveau champ qui influe sur la géométrie. */
export function bodyKey(l, lod) {
  return [l.g, quantBuild(l), quantKid(l), ageBand(l.age), l.fit, l.motif, l.top, l.bottom, l.shoes, l.sleeve, l.tucked ? 1 : 0, l.scarf ? 1 : 0, l.bag,
    l.turtleneck ? 1 : 0, l.tights ? 1 : 0, l.attitude === 'phone' ? 1 : pocketOf(l) ? 2 : 0, lod ? 'L' : 0].join('|');
}
