// Bas du corps : bassin et jambes d'une seule peau (la grille du bassin se partage en deux boucles à l'entrejambe),
// coupes de pantalon, short, jupe, jambes nues et chaussettes.
import { sampleKeys, ringPoint, smooth, lerp } from './mesh.js';
import { BONE, TILE, COL, K, bell, range, HIPX } from './rig.js';
import { garmentRing, torsoSkin, g2, BT } from './cloth.js';

const { H, TL, SL, FTL, TR, SR, FTR } = BONE;
const P3 = [0, 0, 0];
// écarts à l'axe de la jambe (x = 0,09) : extérieur, intérieur, devant, dos
const LEG = K([[0.05, 0.034, 0.034, 0.04, 0.04], [0.1, 0.031, 0.031, 0.034, 0.038], [0.18, 0.036, 0.034, 0.037, 0.046], [0.27, 0.047, 0.044, 0.041, 0.061], [0.34, 0.051, 0.049, 0.044, 0.066], [0.42, 0.047, 0.047, 0.047, 0.056], [0.47, 0.048, 0.048, 0.055, 0.047],
  [0.5, 0.05, 0.05, 0.059, 0.046], [0.54, 0.052, 0.052, 0.058, 0.05], [0.62, 0.061, 0.06, 0.067, 0.064], [0.72, 0.071, 0.072, 0.08, 0.079], [0.8, 0.076, 0.08, 0.087, 0.092], [0.95, 0.075, 0.082, 0.088, 0.098]], ['y', 'o', 'i', 'f', 'b']);
// coupes : demi-largeur du tissu selon la hauteur ; e = aisance de la cuisse ; hem = bas ; cuff = resserré ; brk = plis sur la chaussure
const CUTS = {
  slim: { w: [[0.05, 0.045], [0.25, 0.05], [0.5, 0.055], [0.65, 0.064], [0.9, 0.07]], e: 0.006, hem: 0.082, brk: 0.5 },
  droit: { w: [[0.05, 0.063], [0.25, 0.064], [0.5, 0.067], [0.65, 0.074], [0.9, 0.078]], e: 0.009, hem: 0.066, brk: 1 },
  ample: { w: [[0.05, 0.086], [0.25, 0.083], [0.5, 0.081], [0.65, 0.085], [0.9, 0.085]], e: 0.013, hem: 0.05, brk: 1.2 },
  carotte: { w: [[0.05, 0.05], [0.25, 0.058], [0.5, 0.067], [0.65, 0.078], [0.9, 0.082]], e: 0.011, hem: 0.092, brk: 0.4 },
  jogging: { w: [[0.05, 0.046], [0.1, 0.047], [0.14, 0.06], [0.25, 0.064], [0.5, 0.071], [0.65, 0.08], [0.9, 0.084]], e: 0.013, hem: 0.088, brk: 0, cuff: 1 },
  short: { w: [[0.5, 0.082], [0.65, 0.086], [0.9, 0.086]], e: 0.013, hem: 0.56, brk: 0 },
};
const CUT_KEYS = {}; for (const k in CUTS) CUT_KEYS[k] = K(CUTS[k].w, ['y', 'w']);
/** Coupe du pantalon, déduite du modèle, de l'ampleur et du reste de la tenue. */
export function trouserCut(look) {
  if (look.bottom === 'short') return 'short';
  const f = look.fit ?? 1;
  if (look.bottom === 'jean') return ['slim', 'droit', 'ample'][f];
  if (look.shoes === 'baskets' && (look.top === 'hoodie' || look.top === 'tshirt' || look.top === 'blouson') && (look.motif ?? 0) % 2 === 0 && f > 0) return 'jogging';
  return ['slim', 'carotte', 'droit'][f];
}

const legSkin = (s, hem = 0) => { const T = s < 0 ? TL : TR, Sh = s < 0 ? SL : SR, F = s < 0 ? FTL : FTR; return (x, y, z, S) => {
  if (y > 0.72) { const t = 0.62 + 0.38 * smooth(0.845, 0.74, y); S.b0 = T; S.b1 = H; S.w0 = t * Math.min(1, Math.abs(x) / 0.055 + smooth(0.8, 0.74, y)); }
  else if (y > 0.565) { S.b0 = T; S.b1 = T; S.w0 = 1; }
  else if (y > 0.435) { S.b0 = T; S.b1 = Sh; S.w0 = smooth(0.435, 0.565, y); }
  else if (y > 0.13) { S.b0 = Sh; S.b1 = Sh; S.w0 = 1; }
  else { S.b0 = Sh; S.b1 = F; S.w0 = lerp(hem, 1, smooth(0.05, 0.13, y)); }
}; };

export function buildBottom(mb, M, look, q) {
  const kind = look.bottom;
  if (kind === 'jupe' && look.top !== 'manteau' && look.top !== 'trench') skirt(mb, M, look, q); // sous un long manteau elle ne se voit pas
  const bare = kind === 'jupe' || kind === 'none';
  if (!bare) trousers(mb, M, look, q);
  if (bare || kind === 'short') bareLegs(mb, M, look, q, bare ? 0.88 : 0.62, bare);
  else if (q) socks(mb, M, look);
}

function trousers(mb, M, look, q) {
  const cutName = trouserCut(look), cut = CUTS[cutName], W = CUT_KEYS[cutName], jean = look.bottom === 'jean', jog = cutName === 'jogging';
  const C = 12 * (q + 1), cols = C + 1, half = C / 2, nb = q ? 3 : 1, Ks = half + nb + 1; // boucle d'une jambe : demi-tour du bassin + entrejambe
  const G = { ease: Math.min(0.012, cut.e), hem: 0.8 }, ys = q ? (look.top === 'doudoune' ? [0.97] : !look.tucked ? [0.9, 0.96, 1.03] : [0.895, 0.93, 0.965, 1.0, 1.03]) : [0.94, 1.02], rows = ys.length + 1, P = new Float64Array(cols * rows * 3), r = {};
  const old = 1 - 0.5 * M.old;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const u = i / C, ca = Math.abs(Math.sin(u * Math.PI * 2)), back = Math.cos(u * Math.PI * 2) > 0, y = j ? ys[j - 1] : lerp(back ? 0.838 : 0.848, 0.868, Math.pow(ca, 1.5));
    if (!i || !j) garmentRing(M, G, y, r);
    ringPoint(r, u, P3);
    // fessiers et creux médian, ventre plat devant
    if (P3[2] > 0) P3[2] += old * (0.014 * g2(Math.abs(P3[0]) - 0.066, 0.045, y - 0.885, 0.05) - 0.012 * g2(P3[0], 0.02, y - 0.865, 0.05));
    if (!q && j && !look.tucked) { P3[0] *= 0.93; P3[2] *= 0.9; } // corps lointain : la taille rentre sous le haut, dont les facettes sont plus larges
    const n = (j * cols + i) * 3; P[n] = P3[0]; P[n + 1] = y; P[n + 2] = P3[2];
  }
  const hipTile = jean ? TILE.JEANHIP : TILE.CHINOHIP, legTile = jean ? TILE.DENIM : jog ? BT.JOG : TILE.CHINO, tskin = torsoSkin(M, null);
  mb.sheet(P, cols, rows, { tile: hipTile, col: COL.BOTTOM, skin: tskin, uv: (i, j, w, x, y) => { w[0] = i / C; w[1] = (y - 0.8) / 0.23; } });

  // --- jambe droite (miroir pour la gauche) : colonnes de l'entrejambe vers le dos, l'extérieur, le devant
  const hem = look.shoes === 'bottines' && cut.w[0][1] < 0.06 && cutName !== 'short' ? 0.15 : cut.hem, yl = q ? (cutName === 'short' ? [0.7, 0.645, 0.6, hem + 0.012, hem] : [0.7, 0.63, 0.575, 0.535, 0.5, 0.465, 0.4, 0.29, 0.19, ...(hem > 0.12 ? [hem + 0.015] : cut.cuff ? [0.145, 0.128] : [0.145, 0.11]), hem]) : cutName === 'short' ? [0.68, hem] : [0.66, 0.5, 0.3, hem];
  const caps = q ? 2 : 1, kc = Ks + 1, R = 1 + caps + yl.length + 1, A = new Float64Array(kc * R * 3), k = {}, wk = {}, c = {};
  const zf = P[half * 3 + 2], yf = P[half * 3 + 1], zb = P[2], yb = P[1], m0 = (nb + 1) / 2; // l'indice 0 est au milieu de l'entrejambe
  for (let i = 0; i < kc; i++) {
    const kk = i - m0; let n; const m = i * 3;
    if (kk >= 0 && kk <= half) { n = kk * 3; A[m] = P[n]; A[m + 1] = P[n + 1]; A[m + 2] = P[n + 2]; }
    else { const tt = kk < 0 ? (nb + 1 + kk) / (nb + 1) : (kk - half) / (nb + 1); A[m] = 0; A[m + 1] = lerp(yf, yb, tt) - 0.034 * Math.sin(Math.PI * tt); A[m + 2] = lerp(zf, zb, tt); } // du devant (0) vers le dos (1)
  }
  const ringAt = (row, y, o, i, f, b, dyo, dyi, x0) => { for (let a = 0; a < kc; a++) { const ph = (a / Ks) * Math.PI * 2, d = -Math.cos(ph), s = Math.sin(ph), n = (row * kc + a) * 3; A[n] = x0 + d * (d > 0 ? o : i); A[n + 1] = y + lerp(dyi, dyo, (d + 1) / 2); A[n + 2] = 0.004 + s * (s > 0 ? b : f); } };
  const sec = (y) => {
    sampleKeys(LEG, y, k); sampleKeys(W, y, wk);
    const lg = y > 0.55 ? M.leg * (1 + 0.03 * M.f) : lerp(1, M.leg, 0.6) * (1 - 0.06 * M.f), w = wk.w * lerp(1, M.leg, 0.7) * (1 - 0.05 * M.f), e = 0.005;
    // plis : tassement sur la chaussure, tension au genou
    const br = cut.brk ? cut.brk * (0.007 * bell(y, 0.11, 0.016) + 0.005 * bell(y, 0.19, 0.018) - 0.003 * bell(y, 0.145, 0.014)) : 0;
    c.o = Math.max(k.o * lg + e, w) + br * 0.6; c.i = Math.min(Math.max(k.i * lg + e, w), 0.086) + br * 0.4; c.f = Math.max(k.f * lg + e, w * 1.1) + br * 1.2 + (cut.brk ? 0.013 * smooth(0.13, 0.07, y) : 0); c.b = Math.max(k.b * lg + e, w * 1.06) + br + (cut.brk ? 0.018 * smooth(0.17, 0.09, y) : 0);
    if (hem > 0.12 && hem < 0.2 && y < 0.24) { const t = smooth(0.24, 0.17, y); c.o = lerp(c.o, Math.max(c.o, 0.058), t); c.i = lerp(c.i, Math.max(c.i, 0.055), t); c.f = lerp(c.f, Math.max(c.f, 0.06), t); c.b = lerp(c.b, Math.max(c.b, 0.058), t); } // la tige de la bottine tient dessous
    if (cut.cuff && y < 0.13 && hem < 0.12) { c.o = c.i = 0.044; c.f = 0.05; c.b = 0.049; }
    return c;
  };
  const e = cut.e;
  sec(0.8); if (q) { ringAt(1, 0.8, Math.max(c.o, 0.076 + e), c.i, c.f, c.b + 0.004, 0.022, -0.018, HIPX); sec(0.755); ringAt(2, 0.753, c.o, c.i, c.f, c.b, 0.004, -0.004, HIPX); } else ringAt(1, 0.785, c.o, c.i, c.f, c.b, 0.01, -0.012, HIPX);
  yl.forEach((y, j) => { sec(y); ringAt(1 + caps + j, y, c.o, c.i, c.f, c.b, 0, 0, HIPX); });
  const last = caps + yl.length; for (let a = 0; a < kc; a++) { const n = (last * kc + a) * 3, m = n + kc * 3; A[m] = HIPX + (A[n] - HIPX) * 0.86; A[m + 1] = A[n + 1] + 0.03; A[m + 2] = 0.004 + (A[n + 2] - 0.004) * 0.86; }
  for (const s of [1, -1]) {
    const lk = legSkin(s, 0.3);
    mb.sheet(A, kc, R, { sx: s, tile: legTile, col: COL.BOTTOM, skin: (x, y, z, S, i, j) => { if (!j) tskin(Math.abs(x) < 1e-6 ? 0 : x, y, z, S); else lk(x, y, z, S); }, uv: (i, j, w, x, y) => { w[0] = i / Ks; w[1] = (y - 0.05) / 0.85; } });
  }
}

/** Jambes nues ou collants, du sol à la mi-cuisse (ou sous la jupe), avec chaussettes de sport dans les baskets. */
function bareLegs(mb, M, look, q, top, cap) {
  const Ks = q ? 12 : 6, kc = Ks + 1, sock = look.shoes === 'baskets' && !look.tights, boot = look.shoes === 'bottines', ys = q ? [0.06, 0.1, 0.14, 0.1402, 0.18, 0.225, 0.27, 0.32, 0.37, 0.42, 0.46, 0.5, 0.54, ...(cap ? [0.6] : []), top] : [0.07, 0.14, 0.3, 0.5, top], k = {};
  if (q && cap) ys.splice(ys.length - 1, 0, 0.72);
  const B = new Float64Array(kc * ys.length * 3);
  ys.forEach((y, j) => { sampleKeys(LEG, y, k); const lg = y > 0.55 ? M.leg * (1 + 0.03 * M.f) : lerp(1, M.leg, 0.6) * (1 - 0.07 * M.f), e = sock && j < 3 ? (y < 0.08 ? -0.012 : y < 0.12 ? -0.001 : 0.002) : boot && y < 0.15 ? -0.01 : 0; for (let i = 0; i < kc; i++) { const ph = (i / Ks) * Math.PI * 2, c = -Math.cos(ph), s = Math.sin(ph), n = (j * kc + i) * 3; B[n] = HIPX + c * ((c > 0 ? k.o : k.i) * lg + e); B[n + 1] = y; B[n + 2] = 0.004 + s * ((s > 0 ? k.b : k.f) * lg + e); } });
  for (const s of [1, -1]) mb.sheet(B, kc, ys.length, { sx: s, tile: TILE.SKIN, col: (i, j) => (sock && (q ? j < 3 : ys[j] < 0.14) ? COL.WHITE : COL.LEGS), skin: legSkin(s), uv: (i, j, w, x, y) => { w[0] = i / Ks; w[1] = y % 1; }, tone: (i, j, x, y) => (cap ? 1 - 0.35 * smooth(0.5, 0.62, y) : 1 - 0.3 * smooth(0.55, 0.6, y)) });
}
/** Chaussettes entre le bas du pantalon et la chaussure (visibles assis ou en courant). */
function socks(mb, M, look) {
  const A = new Float64Array(7 * 3 * 3); [0.07, 0.12, 0.2].forEach((y, j) => { for (let i = 0; i < 7; i++) { const a = (i / 6) * Math.PI * 2, n = (j * 7 + i) * 3; A[n] = HIPX - Math.cos(a) * [0.024, 0.032, 0.034][j]; A[n + 1] = y; A[n + 2] = 0.004 + Math.sin(a) * [0.03, 0.037, 0.039][j]; } });
  for (const s of [1, -1]) mb.sheet(A, 7, 3, { sx: s, tile: TILE.COTTON, col: look.shoes === 'baskets' ? COL.WHITE : COL.DARK, skin: legSkin(s), uv: (i, j, w) => { w[0] = i / 6; w[1] = 0.4 + j * 0.1; } });
}

function skirt(mb, M, look, q) {
  const straight = (look.fit ?? 1) === 0, C = 12 * (q + 1), cols = C + 1, hem = (straight ? 0.52 : 0.55) + 0.03 * M.kid, G = { ease: 0.011, hem, long: true, flare: straight ? 0 : 1 };
  const ys = q ? [...range(hem, 0.88, 0.055), 0.92, 0.96, 1.0, 1.035] : [hem, 0.75, 0.92, 1.03], P = new Float64Array(cols * (ys.length + 1) * 3), r = {};
  ys.forEach((y, j) => { garmentRing(M, G, y, r); for (let i = 0; i < cols; i++) { const u = i / C, a = u * Math.PI * 2, n = ((j + 1) * cols + i) * 3, k = straight ? 0 : 0.05 * smooth(0.95, hem, y) * Math.cos(a * 8); ringPoint(r, u, P3); P[n] = P3[0] * (1 + k); P[n + 1] = y; P[n + 2] = P3[2] * (1 + k); } });
  for (let i = 0; i < cols; i++) { const n = i * 3, m = n + cols * 3; P[n] = P[m] * 0.95; P[n + 1] = hem + 0.012; P[n + 2] = P[m + 2] * 0.95; }
  mb.sheet(P, cols, ys.length + 1, { tile: straight ? (look.motif === 1 ? BT.CHECK : TILE.PLAIN) : TILE.DRESS, col: COL.BOTTOM, skin: torsoSkin(M, G), uv: (i, j, w, x, y) => { w[0] = i / C; w[1] = (y - hem) / (1.5 - hem); } });
}
