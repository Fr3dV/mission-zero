// Couleurs ajoutées à la palette du personnage (index 18 et plus, voir COL dans rig.js). put(index, couleur, facteur).
// skinDepth : 0 = peau la plus claire, 1 = la plus foncée ; sert aux lèvres, aux paumes, aux cheveux plausibles.
import { COL } from './rig.js';
import { skinDepth, luminance } from './look-tools.js';

const mix = (a, b, t) => { const x = parseInt(a.slice(1), 16), y = parseInt(b.slice(1), 16); let o = 0; for (const s of [16, 8, 0]) o |= Math.round((x >> s & 255) * (1 - t) + (y >> s & 255) * t) << s; return '#' + (o | 0x1000000).toString(16).slice(1); };
/** Teinte naturelle sous une coloration (rose, bleu, violet, rouge vif) : sourcils, barbe, cheveux ras et dégradés la gardent. */
function rootColor(hex, d) {
  const n = parseInt(String(hex).slice(1), 16), r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255, max = Math.max(r, g, b), min = Math.min(r, g, b), k = max - min;
  if (!Number.isFinite(n) || k < 26) return hex;
  const h = (max === r ? ((g - b) / k + 6) % 6 : max === g ? (b - r) / k + 2 : (r - g) / k + 4) * 60;
  return h > 9 && h < 56 ? hex : mix('#4a3222', '#17120f', Math.min(1, d * 1.4));
}
export function extendPalette(look, put) {
  const c = look.colors, d = skinDepth(c.skin), root = rootColor(c.hair, d), light = Math.min(1, Math.max(0, (luminance(root) - 80) / 90));
  // ---------------------------------------------------------------- lot TÊTE
  put(COL.LIP, mix(c.skin, mix(c.lip || c.skin, '#5a2c2a', 0.75 * d), look.g ? 0.8 : 0.52)); put(COL.HAIR2, mix(c.skin, root, 0.5)); // lèvres ; duvet, dégradés, tempes rases
  if (look.hair === 'rase') put(COL.HAIR, mix(c.skin, root, [0.8, 0.84, 0.86, 0.58][look.cut | 0])); // tondu : la peau se devine entre les cheveux
  put(COL.BROW, mix(root, '#4b2f1c', 0.5 * light), 0.62 + 0.2 * light);
  put(COL.GEM, c.gem || '#d9b45a'); put(COL.GLASS, c.frame || '#1b1b1f');
  // ---------------------------------------------------------------- lot CORPS
  put(COL.TOP2, c.top2 || c.top); put(COL.SHOE2, c.shoes2 || c.shoes); put(COL.PALM, c.skin, 1 + 0.5 * d); put(COL.SPARE, mix(c.skin, root, 0.42 * light), 1 + 0.3 * light); // barbe de trois jours : le poil est peint sombre (atlas-head.js), une barbe claire ou grise l'éclaircit
}
