// Surface de la tête, sans maillage : boîte crânienne (la même pour tout le monde : casques, chapeaux et coiffures s'y ajustent),
// bas du visage selon la morphologie, relief des traits. head.js en tire le visage, hair.js et headgear.js y posent leurs pièces.
// Direction horizontale : (hx, hz) unitaire, hz = −1 devant ; `s` : 1 au sommet, 0 au centre du crâne, puis −10 par mètre plus bas.
import { smooth, lerp, sampleKeys } from './mesh.js';
import { K } from './rig.js';

export const CY = 1.675, CZ = 0.006, AX = 0.0755, AY = 0.105, AF = 0.098, AB = 0.1;
const DEG = Math.PI / 180, SQ = 0.287, EGG = 0.05;

/** s correspondant à la hauteur y. */
export function sOf(y) {
  const v = (y - CY) / AY;
  if (v <= 0) return (y - CY) * 10;
  if (v >= 1) return 1;
  let s = v;
  for (let i = 0; i < 3; i++) { const q = s * s; s -= (s * (1 + SQ * (1 - q) * q) - v) / (1 + SQ * (3 * q - 5 * q * q)); }
  return s < 1 ? s : 1;
}
/** Point de la calotte (s ≥ 0). */
export function crown(hx, hz, s, out) {
  const h2 = Math.max(0, 1 - s * s), q = 1 + SQ * h2 * s * s, R = Math.sqrt(h2) * q * (1 + 0.098 * hx * hx * hz * hz);
  out[0] = hx * R * AX * (1 + EGG * hz); out[1] = CY + s * q * AY; out[2] = CZ + hz * R * (hz < 0 ? AF : AB);
  return out;
}

// ------------------------------------------------------------------------------------------------ bas de la tête
// y, demi-largeur, z devant, z derrière, z du plus large, « carrure »
const LOW = K([[1.528, 0.022, -0.06, 0.034, -0.034, 0.1], [1.543, 0.034, -0.0735, 0.042, -0.03, 0.16], [1.558, 0.0462, -0.0828, 0.049, -0.022, 0.21], [1.575, 0.0558, -0.0866, 0.055, -0.0145, 0.23],
  [1.595, 0.0636, -0.0888, 0.066, -0.008, 0.21], [1.615, 0.0696, -0.0898, 0.08, -0.002, 0.18], [1.635, 0.0734, -0.0905, 0.0935, 0.002, 0.14], [1.655, 0.0752, -0.0912, 0.103, 0.005, 0.11], [1.675, 0.0755, -0.092, 0.106, 0.006, 0.098]], ['y', 'rx', 'zf', 'zb', 'zc', 'bx']);
const T0 = 1.528, TN = 64, DT = (CY - T0) / (TN - 1), NF = 5;
export const REF_TAB = new Float64Array(TN * NF);
{ const o = {}; for (let i = 0; i < TN; i++) { sampleKeys(LOW, T0 + i * DT, o); REF_TAB.set([o.rx, o.zf, o.zb, o.zc, o.bx], i * NF); } }
const JAW_W = new Float64Array(TN), CHIN_W = new Float64Array(TN);
for (let i = 0; i < TN; i++) { const y = T0 + i * DT; JAW_W[i] = smooth(1.655, 1.585, y); CHIN_W[i] = smooth(1.582, 1.55, y); }
/** Table du bas du visage : jaw et chin = facteurs de largeur, box = carrure ajoutée. */
export function lowTable(jaw, chin, box, fwd = 0) {
  const t = new Float64Array(REF_TAB);
  for (let i = 0; i < TN; i++) { const k = i * NF; t[k] *= 1 + (jaw - 1) * JAW_W[i] + (chin - 1) * CHIN_W[i]; t[k + 1] -= fwd * CHIN_W[i]; t[k + 4] += box * JAW_W[i]; }
  return t;
}
/** Point du bas de la tête (y ≤ CY), table T. */
export function lower(T, hx, hz, y, out) {
  let f = (y - T0) / DT; if (f < 0) f = 0; if (f > TN - 1.0001) f = TN - 1.0001;
  const i = f | 0, w = f - i, a = i * NF, b = a + NF;
  const rx = T[a] + (T[b] - T[a]) * w, zf = T[a + 1] + (T[b + 1] - T[a + 1]) * w, zb = T[a + 2] + (T[b + 2] - T[a + 2]) * w, zc = T[a + 3] + (T[b + 3] - T[a + 3]) * w, bx = T[a + 4] + (T[b + 4] - T[a + 4]) * w;
  const q = 1 + bx * hx * hx * hz * hz;
  out[0] = hx * rx * q * (1 + EGG * hz); out[1] = y; out[2] = zc + hz * q * (hz < 0 ? zc - zf : zb - zc);
  return out;
}
export const surface = (T, hx, hz, y, out) => (y > CY ? crown(hx, hz, sOf(y), out) : lower(T, hx, hz, y, out));

// ------------------------------------------------------------------------------------------------ mâchoire : hauteur du bord selon l'angle
const JAW = [[0, 1.543], [18, 1.5442], [36, 1.5495], [55, 1.5585], [70, 1.5685], [84, 1.5815], [95, 1.599], [107, 1.609], [125, 1.611], [150, 1.605], [180, 1.6]];
const JT = new Float64Array(181);
{ const o = {}, keys = JAW.map(([y, v]) => ({ y, v })); for (let d = 0; d <= 180; d++) JT[d] = sampleKeys(keys, d, o).v; }
/** Bord inférieur de la tête à `d` degrés du nez. */
export const jawY = (d) => { const i = Math.min(179, d | 0); return JT[i] + (JT[i + 1] - JT[i]) * (d - i); };
export const CHIN = 1.543, KEEP = 1.668; // au-dessus de KEEP (milieu de l'œil), hauteur nominale = hauteur réelle : seul le bas du visage raccourcit

// ------------------------------------------------------------------------------------------------ colonnes de la tuile visage
const WARP = 0.76;
/** t : colonne de la tuile (0 dos, 0,25 = +X, 0,5 devant) → fraction de tour. */
export const warp = (t) => t + (WARP * Math.sin(2 * Math.PI * t)) / (2 * Math.PI);
export function unwarp(w) { let t = w; for (let i = 0; i < 6; i++) t -= (warp(t) - w) / (1 + WARP * Math.cos(2 * Math.PI * t)); return t; }
/** Angle (rad, 0 devant, signe de x) du point d'abscisse x à la hauteur nominale Y du visage de référence. */
export function angleOf(x, Y) {
  const ax = Math.abs(x), at = (a) => { surface(REF_TAB, Math.sin(a), -Math.cos(a), nominal(a / DEG, Y, CHIN), AP); return AP[0]; };
  let a = Math.asin(Math.min(0.98, ax / 0.0755));
  for (let i = 0; i < 5; i++) { const x0 = at(a); if (Math.abs(ax - x0) < 2e-6) break; const d = (at(a + 0.02) - x0) / 0.02; a = Math.min(1.5, Math.max(0, a + (ax - x0) / Math.max(0.01, d))); }
  return x < 0 ? -a : a;
}
const AP = [0, 0, 0];
/** Hauteur réelle du point de hauteur nominale Y dans la colonne située à `d` degrés du nez (chin : bas du menton). */
export function nominal(d, Y, chin, lift = 0) {
  if (Y >= KEEP) return Y;
  const j = jawY(d) + (chin - CHIN) * (d < 90 ? 1 - d / 90 : 0) + lift * smooth(25, 80, d);
  return j + (Y - CHIN) * (KEEP - j) / (KEEP - CHIN);
}
/** Normale du crâne de référence à `deg` degrés du nez, hauteur y : mesurée sur la surface, pour poser dessus sans que la lumière saute. */
export function skullNormal(deg, y, out) {
  const at = (d, h, P) => surface(REF_TAB, Math.sin(d * DEG), -Math.cos(d * DEG), Math.min(1.7795, h), P), e = 0.003;
  at(deg + 3, y, Q0); at(deg - 3, y, Q1); at(deg, y + e, Q2); at(deg, y - e, Q3);
  const ax = Q0[0] - Q1[0], ay = Q0[1] - Q1[1], az = Q0[2] - Q1[2], bx = Q2[0] - Q3[0], by = Q2[1] - Q3[1], bz = Q2[2] - Q3[2];
  const x = ay * bz - az * by, yy = az * bx - ax * bz, z = ax * by - ay * bx, l = (x * Math.sin(deg * DEG) - z * Math.cos(deg * DEG) < 0 ? -1 : 1) / (Math.hypot(x, yy, z) || 1);
  out[0] = x * l; out[1] = yy * l; out[2] = z * l; return out;
}
const Q0 = [0, 0, 0], Q1 = [0, 0, 0], Q2 = [0, 0, 0], Q3 = [0, 0, 0];
/** Point du visage en hauteur nominale Y : le bas du visage de référence, resserré en hauteur (menton remonté) sans être coupé. */
export function faceSurface(T, hx, hz, d, Y, chin, lift, out) {
  surface(T, hx, hz, nominal(d, Y, CHIN), out); out[1] = nominal(d, Y, chin, lift);
  return out;
}
export { lerp, smooth, DEG };
