// Tête nue : crâne, visage, haut du cou, oreilles, yeux, paupières, sourcils, lèvres. La surface de base vient de skull.js ;
// ici, les traits : une somme de reliefs (nez, orbites, pommettes, sourire…) dosés par visage. Cheveux, barbes, chapeaux : hair.js.
// Repère « nominal » (x, Y) : celui du visage de référence, dans lequel la texture est peinte (atlas-head.js) ; un visage plus
// étroit ou souriant déplace les points, la peinture suit.
import { MeshBuilder, smooth, lerp } from './mesh.js';
import { BONE, TILE, COL, NECK_Y, neckRing, neckSeg, neckSkin, neckUV } from './rig.js';
import { hairPiece } from './hair.js';
import { headShape } from './look-head.js';
import { CY, CHIN, DEG, REF_TAB, surface, faceSurface, lowTable, warp, unwarp, angleOf, nominal } from './skull.js';

const { HD, LID } = BONE;
export const HEAD_V0 = 1.535, HEAD_V1 = 1.79;
export const faceV = (y) => (y - HEAD_V0) / (HEAD_V1 - HEAD_V0);
// Tuiles partagées en deux dans la hauteur : HAIRC (boucles dessous, barbe au-dessus), BROW (sourire dessous, cheveux ras au-dessus).
export const BEARD_V = 0.48, CURL_V = 0.47, grainV = (g) => 0.61 + 0.3 * g; // (larges marges : vues de loin, les tuiles voisines bavent)
/** u (colonne de la tuile visage) du point d'abscisse x à la hauteur nominale Y. */
export const faceU = (x, Y = 1.66) => { let w = 0.5 - angleOf(x, Y) / (2 * Math.PI); return unwarp(w); };

// ------------------------------------------------------------------------------------------------ reliefs
const g2 = (dx, sx, dy, sy) => { const a = dx / sx, b = dy / sy; return Math.exp(-a * a - b * b); };
const g4 = (dx, sx, dy, sy) => { const a = dx / sx, b = dy / sy; return Math.exp(-a * a * a * a - b * b * b * b); };
const F_ = { NOSE: 0, TIP: 1, WING: 2, SOCKET: 3, BROW: 4, BONE: 5, BALL: 6, ULIP: 7, LLIP: 8, CREASE: 9, CHIN: 10, DIP: 11, HOLLOW: 12, CORNER: 13, TEMPLE: 14, MUZZLE: 15, OPEN: 16, JOWL: 17, FOLD: 18, FORE: 19 };
const NW = 20;
/** Poids des reliefs au point nominal (|x|, Y), écrits dans o à partir de k. */
function weights(ax, Y, o, k) {
  const d = 1.64 - Y, up = (Y - 1.64) / 0.046, wn = d > 0 ? 0.0104 : lerp(0.0098, 0.0064, smooth(1.642, 1.674, Y));
  const prof = d > 0 ? Math.exp(-(d / 0.0088) * (d / 0.0088)) : up < 1 ? 0.2 + 0.8 * Math.pow(1 - up, 1.15) : 0.2 * smooth(1.702, 1.686, Y);
  o[k] = prof * Math.exp(-(ax / wn) * (ax / wn));
  o[k + 1] = g2(ax, 0.0078, Y - 1.6405, 0.0072);
  o[k + 2] = g2(ax - 0.0118, 0.0052, Y - 1.633, 0.0058);
  o[k + 3] = g4(ax - 0.0296, 0.0176, Y - 1.668, 0.0125);
  o[k + 4] = g2(ax - 0.028, 0.022, Y - 1.6915, 0.0085);
  o[k + 5] = g2(ax - 0.05, 0.02, Y - 1.65, 0.014);
  o[k + 6] = g2(ax - 0.04, 0.017, Y - 1.63, 0.0145);
  o[k + 7] = g4(ax, 0.021, Y - 1.6085, 0.0048);
  o[k + 8] = g4(ax, 0.0185, Y - 1.5955, 0.006);
  o[k + 9] = g4(ax, 0.026, Y - 1.602, 0.0026);
  o[k + 10] = g2(ax, 0.017, Y - 1.557, 0.0115);
  o[k + 11] = g2(ax, 0.02, Y - 1.584, 0.006);
  o[k + 12] = g2(ax - 0.052, 0.016, Y - 1.602, 0.018);
  o[k + 13] = smooth(0.003, 0.025, ax) * (ax > 0.025 ? Math.exp(-(((ax - 0.025) / 0.013) ** 2)) : 1) * Math.exp(-(((Y - 1.6035) / 0.0135) ** 2));
  o[k + 14] = g2(ax - 0.064, 0.014, Y - 1.7, 0.022);
  o[k + 15] = g2(ax, 0.031, Y - 1.603, 0.0195);
  o[k + 16] = g4(ax, 0.026, 0, 1) * smooth(1.6045, 1.5975, Y) * smooth(1.55, 1.585, Y);
  o[k + 17] = g2(ax - 0.044, 0.014, Y - 1.562, 0.011);
  o[k + 18] = Y < 1.64 && Y > 1.585 ? g2(ax - 0.0185 - (1.633 - Y) * 0.45, 0.0055, Y - 1.613, 0.016) : 0;
  o[k + 19] = g2(ax, 0.045, Y - 1.722, 0.022);
}

/** Densité de la barbe (0..1) au point nominal (|x|, Y) : joues, mâchoire, moustache, menton ; rien sur les lèvres. */
export function beardAt(x, Y) {
  const bell = (v, s) => Math.exp(-(v / s) * (v / s)), line = 1.6 + 0.0465 * smooth(0.03, 0.073, x) + 0.003 * Math.sin(x * 210);
  const cheek = smooth(line + 0.0085, line - 0.018, Y) * (0.72 + 0.28 * smooth(1.6, 1.565, Y)) * smooth(0.012, 0.03, x + (Y < 1.592 ? 0.03 : 0));
  const lip = smooth(1.6285, 1.6205, Y) * smooth(1.606, 1.6115, Y) * smooth(0.037, 0.024, x) * (1 - 0.45 * bell(x, 0.0035)), chin = smooth(0.034, 0.012, x) * smooth(1.5915, 1.58, Y);
  const mouth = 1 - smooth(1.35, 0.85, Math.hypot(x / 0.0255, (Y - 1.6025) / 0.0088)), under = 1 - 0.5 * bell(x - 0.016, 0.008) * bell(Y - 1.588, 0.006);
  return Math.max(cheek, lip, chin * 0.98) * mouth * under;
}

/** Dosage des reliefs pour une apparence. f : 0 ovale, 1 rond, 2 carré, 3 long. */
export function features(M, look) {
  if (M.F && M.F.look === look) return M.F;
  const g = M.g, kid = M.kid, old = M.old, f = look.face | 0, nose = look.nose | 0, sm = look.smile | 0, c = M.c;
  const a = 1 - kid; // part d'adulte
  const cx = new Float64Array(NW), cy = new Float64Array(NW), cz = new Float64Array(NW), Z = (k, v) => { cz[k] += v; };
  Z(F_.NOSE, lerp((0.0198 - 0.0036 * g) * [0.88, 1, 1.12][nose] + 0.001 * old, 0.0092, kid)); cy[F_.NOSE] = [0.0028, 0.0005, -0.0012][nose] + 0.0012 * kid;
  Z(F_.TIP, [0.0036, 0.0022, 0.0034][nose] - 0.0004 * g + 0.001 * kid);
  Z(F_.WING, ([0.0058, 0.0052, 0.0076][nose] - 0.0012 * g) * (1 - 0.5 * kid));
  Z(F_.SOCKET, -0.0095 + 0.002 * kid + 0.001 * g);
  Z(F_.BROW, (0.0042 - 0.0032 * g + (f === 2 ? 0.0012 : 0)) * a); Z(F_.FORE, 0.001 + 0.0012 * g + 0.002 * kid);
  Z(F_.BONE, 0.0036 + 0.0014 * g * a - 0.0012 * kid + (f === 3 ? 0.001 : 0)); Z(F_.BALL, 0.0014 + (f === 1 ? 0.0022 : 0) + 0.0052 * kid + 0.0013 * sm + 0.001 * Math.max(0, c));
  cy[F_.BALL] = 0.0011 * sm; cx[F_.BALL] = 0.0007 * sm;
  Z(F_.ULIP, 0.0022 + 0.0006 * g); Z(F_.LLIP, 0.0026 + 0.0008 * g); Z(F_.CREASE, -0.0018);
  Z(F_.CHIN, 0.0058 - 0.0014 * g - 0.0034 * kid + (f === 2 ? 0.0015 * a : f === 1 ? -0.0012 : 0)); Z(F_.DIP, -0.0024 * (1 - 0.4 * kid));
  Z(F_.HOLLOW, -(0.0014 + (f === 3 ? 0.0016 : 0) + 0.0018 * old - 0.0012 * Math.max(0, c)) * a + 0.0022 * kid + (f === 1 ? 0.0016 : 0));
  cy[F_.CORNER] = 0.0036 + 0.0024 * sm; cx[F_.CORNER] = 0.0016 * sm; Z(F_.CORNER, -0.001 - 0.0007 * sm);
  Z(F_.TEMPLE, -0.0018 * a); Z(F_.MUZZLE, 0.0036 - 0.001 * kid);
  cy[F_.OPEN] = sm === 2 ? -0.0036 : 0; Z(F_.JOWL, 0.0022 * old + 0.0014 * Math.max(0, c)); Z(F_.FOLD, -(0.0012 * old + 0.0007 * sm) * a);
  const jaw = lerp((0.965 - 0.055 * g) * [0.985, 1.05, 1.075 - 0.035 * g, 0.93][f], [0.965, 1.0, 0.985, 0.94][f], kid) * (1 + 0.035 * Math.max(0, c));
  const chinW = lerp((0.93 - 0.1 * g) * [0.96, 1.08, 1.2 - 0.13 * g, 0.9][f], [0.8, 0.9, 0.88, 0.76][f], kid), box = lerp([-0.02, -0.04, 0.075, -0.03][f] - 0.045 * g, -0.06, kid);
  const F = { look, M, cx, cy, cz, chin: CHIN + lerp([0.0125, 0.0165, 0.0115, 0.0065][f] + 0.003 * g, [0.022, 0.025, 0.023, 0.02][f], kid), lift: 0.003 + 0.003 * g + 0.004 * kid - 0.004 * (f === 2) * a - 0.002 * old,
    T: lowTable(jaw, chinW, box, (f === 2 ? 0.001 : 0) - 0.0055 * kid), k: 1, W: new Float64Array(NW) };
  M.F = F;
  return F;
}
function relief(F, W, k, sgn, p) {
  const { cx, cy, cz } = F; let x = 0, y = 0, z = 0;
  for (let i = 0; i < NW; i++) { const w = W[k + i]; x += cx[i] * w; y += cy[i] * w; z += cz[i] * w; }
  p[0] += sgn * x; p[1] += y; p[2] -= z;
}
/** Point du visage de coordonnées nominales (x, Y) ; `off` : décalage vers l'avant (m), ox : décalage de hauteur. */
export function facePoint(F, x, Y, off, out, bare = false) {
  const a = angleOf(x, Y);
  faceSurface(F.T, Math.sin(a), -Math.cos(a), Math.abs(a) / DEG, Y, F.chin, F.lift, out);
  if (!bare) { weights(Math.abs(x), Y, F.W, 0); relief(F, F.W, 0, x < 0 ? -1 : 1, out); }
  if (off) { out[0] += Math.sin(a) * off; out[2] -= Math.cos(a) * off; }
  return out;
}

const N0 = [0, 0, 0], N1 = [0, 0, 0], N2 = [0, 0, 0], FN = [0, 0, 0];
/** Normale de la surface du visage au point nominal (x, Y) : celle que doit porter le bord d'une pièce posée dessus. */
export function faceNormal(F, x, Y, out) {
  const e = 0.0016; facePoint(F, x + e, Y - e * 0.6, 0, N0); facePoint(F, x - e, Y - e * 0.6, 0, N1); facePoint(F, x, Y + e, 0, N2);
  const ax = N0[0] - N1[0], ay = N0[1] - N1[1], az = N0[2] - N1[2], bx = N2[0] - N1[0], by = N2[1] - N1[1], bz = N2[2] - N1[2];
  let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx; const l = (nz > 0 ? -1 : 1) / (Math.hypot(nx, ny, nz) || 1);
  out[0] = nx * l; out[1] = ny * l; out[2] = nz * l; return out;
}

// ------------------------------------------------------------------------------------------------ yeux
/** Contour et surface de l'œil : a = −1 (coin intérieur) .. 1 (coin extérieur). */
function eyeShape(M, sm = 0) {
  const k = M.kid, g = M.g;
  const E = { x: 0.0328 + 0.0004 * k, w: 0.0185 + 0.0004 * g + 0.0014 * k, top: 1.6768 + 0.0007 * g + 0.0016 * k - 0.0009 * M.old, bot: 1.6578 - 0.0019 * k + 0.0009 * sm, y0: 1.6654, y1: 1.6671 + 0.0011 * g - 0.0006 * M.old, z: -0.0818 };
  E.yt = (a) => { const m = Math.max(0, 1 - Math.pow(Math.abs(a + 0.06), 2.3)); return lerp(E.y0, E.y1, (a + 1) / 2) * (1 - m) + E.top * m; };
  E.yb = (a) => { const m = Math.max(0, 1 - Math.pow(Math.abs(a - 0.08), 2.2)); return lerp(E.y0, E.y1, (a + 1) / 2) * (1 - m) + E.bot * m; };
  E.zs = (x, y) => { const d = x - E.x, e = y - 1.667; return E.z + (d > 0 ? 24 : 8) * d * d + 14 * e * e + (d > 0 ? 0.15 : 0.07) * d; }; // x = |x|
  return E;
}

// ------------------------------------------------------------------------------------------------ grille du visage (poids calculés une fois)
const ROWS = [1.543, 1.548, 1.5555, 1.564, 1.5725, 1.58, 1.5865, 1.592, 1.597, 1.602, 1.607, 1.6125, 1.6185, 1.6245, 1.6295, 1.6345, 1.6405, 1.648, 1.6555, 1.663, 1.671, 1.679, 1.6865, 1.694, 1.702, 1.712, 1.724, 1.738, 1.752, 1.764, 1.773, 1.7785, 1.78];
const ROWS_FAR = [1.543, 1.562, 1.585, 1.603, 1.626, 1.6405, 1.668, 1.692, 1.72, 1.745, 1.767, 1.78];
function makeGrid(rows, half) {
  const nc = half + 1, G = { rows, nc, cols: half * 2 + 1, n: rows.length, hx: [], hz: [], d: [], t: [], x: new Float64Array(rows.length * nc), W: new Float64Array(rows.length * nc * NW) }, P = [0, 0, 0];
  for (let i = 0; i < nc; i++) { const t = i / (2 * half), w = warp(t) * 2 * Math.PI; G.t.push(t); G.hx.push(Math.sin(w)); G.hz.push(Math.cos(w)); G.d.push(180 - w / DEG); }
  rows.forEach((Y, j) => { for (let i = 0; i < nc; i++) {
    surface(REF_TAB, G.hx[i], G.hz[i], nominal(G.d[i], Y, CHIN), P); G.x[j * nc + i] = P[0];
    if (G.d[i] < 88) weights(P[0], Y, G.W, (j * nc + i) * NW);
  } });
  return G;
}
let NEAR = null, FAR = null;
const PA = [0, 0, 0], PB = [0, 0, 0], RG = {}, HALF = new Float64Array(17 * 8), RIM = new Float64Array(4 * 19 * 6);

export const faceTile = (M) => (M.band === 0 ? TILE.FACE_K : M.old ? (M.g ? TILE.FACE_FO : TILE.FACE_MO) : M.g ? TILE.FACE_F : TILE.FACE_M);
const RIN = 0.0215, ROUT = 0.0275, RY = 1.6665, RH = 0.0182; // ellipse extérieure du contour de l'œil : demi-largeurs vers le nez et vers la tempe, centre, demi-hauteur

/** Les points du crâne cachés sous les cheveux ou un chapeau (cover) ne sont pas construits. */
export function buildHead(mb, M, look, q) {
  const piece = hairPiece(look, q), cover = piece ? piece.cover : look.hat !== 'none' ? (d, y) => y > 1.735 : null;
  const F = features(M, look), E = eyeShape(M, look.smile | 0);
  const G = q ? NEAR ||= makeGrid(ROWS, 16) : FAR ||= makeGrid(ROWS_FAR, 6), { nc, cols } = G, last = cols - 1;
  const tile = faceTile(M), bd = look.beard === 1 || look.beard === 2, JB = bd ? (q ? 17 : 5) : -1; // rangs du bas peints « barbe » (jusqu'à JB) : le visage lui-même, sans pièce posée dessus
  const skinAt = (x, y, z, k, sd, v, j, col) => (j <= JB ? mb.vert(x, y, z, TILE.HAIRC, M.old ? 1 - G.t[k] : G.t[k], BEARD_V + v, col, bd && j >= 0 && G.d[k] < 88 && beardAt(G.x[j * nc + k], G.rows[j]) > 0.55 ? COL.SPARE : COL.SKIN) : mb.vert(x, y, z, tile, sd < 0 ? 1 - G.t[k] : G.t[k], v, col, COL.SKIN));
  // --- dessous de la mâchoire : deux rangs qui rejoignent le cou
  const base = mb.count, hid = [];
  for (let r = 0; r < 2; r++) for (let i = 0; i < cols; i++) {
    const k = i < nc ? i : last - i, s = i < nc ? 1 : -1, d = G.d[k], y = nominal(d, CHIN, F.chin, F.lift);
    faceSurface(F.T, G.hx[k], G.hz[k], d, CHIN, F.chin, F.lift, PA);
    neckRing(M, y + 0.012, RG); const bk = smooth(94, 138, d), w = r ? lerp(0.42, 0.5, bk) : 1, nk = lerp(0.94, 1.012, bk); // derrière l'oreille, le crâne descend en pente douce dans la nuque
    if (bk) neckRing(M, y + lerp(0.012, -0.045, bk), RG);
    const nx = G.hx[k] * RG.rx * nk, nz = RG.z + G.hz[k] * (G.hz[k] < 0 ? RG.rf : RG.rb) * nk;
    mb.tone = lerp(r ? 0.88 : 0.8, 0.97, smooth(66, 112, d));
    skinAt(s * lerp(PA[0], nx, w), y + lerp(r ? 0.0005 : 0.013, r ? -0.018 : -0.052, bk), lerp(PA[2], nz, w), k, s, bd ? (r ? 0.002 : 0.016) : faceV(y), bd ? -1 : 0, r || !bk ? [HD] : neckSkin);
    if (bk) mb.setNormal(mb.count - 1, s * G.hx[k], r ? -0.35 : 0, G.hz[k], bk * (r ? 0.6 : 1));
    hid.push(false);
  }
  mb.tone = 1;
  for (let j = 0; j < G.n; j++) for (let i = 0; i < cols; i++) {
    const k = i < nc ? i : last - i, s = i < nc ? 1 : -1, d = G.d[k], Y = G.rows[j], h = k * 8;
    if (i >= nc) { // le visage est symétrique : l'autre moitié se recopie
      skinAt(-HALF[h], HALF[h + 1], HALF[h + 2], k, -1, faceV(Y), j, [HD]);
      if (HALF[h + 3]) mb.setNormal(mb.count - 1, -HALF[h + 4], HALF[h + 5], HALF[h + 6], HALF[h + 3]);
      hid.push(HALF[h + 7] === 1); continue;
    }
    HALF[h + 3] = 0;
    faceSurface(F.T, G.hx[k], G.hz[k], d, Y, F.chin, F.lift, PA);
    if (j === 0) { const e = 1 - smooth(118, 152, d); PA[0] *= 1 - 0.035 * e; PA[2] *= 1 - 0.025 * e; }
    if (d < 88) {
      relief(F, G.W, (j * nc + k) * NW, 1, PA);
      const ax = G.x[j * nc + k];
      if (q && ax > 0.008 && ax < 0.062 && Y > 1.646 && Y < 1.688) { // la peau passe derrière l'œil
        const m = smooth(0.9, 0.62, Math.hypot((ax - E.x) / (ax < E.x ? RIN : ROUT), (Y - RY) / RH));
        if (m > 0) PA[2] = Math.max(PA[2], lerp(PA[2], E.zs(ax, Y) + 0.0022, m));
      }
    }
    const under = !!cover && cover(d, PA[1]); if (!q && piece) { const e = 1 - 0.115 * smooth(0, 0.03, piece.over(d, PA[1])) * (1 - 0.75 * smooth(46, 58, d) * smooth(112, 94, d) * smooth(1.735, 1.715, PA[1])); /* moins à la tempe, où l'on verrait le jour devant l'oreille */ PA[0] *= e; PA[1] = CY + (PA[1] - CY) * e; PA[2] = 0.006 + (PA[2] - 0.006) * e; } // de loin, sous des cheveux plus grossiers, le crâne rentre peu à peu : rien ne perce, aucun jour à la racine
    skinAt(PA[0], PA[1], PA[2], k, 1, faceV(Y), j, [HD]); HALF[h] = PA[0]; HALF[h + 1] = PA[1]; HALF[h + 2] = PA[2]; HALF[h + 7] = under ? 1 : 0;
    if (q && d < 70 && Y > 1.62 && Y < 1.71 && !under) { // autour de l'œil, la peau a les mêmes normales que l'anneau : aucun bord ne se lit
      const ax = G.x[j * nc + k], r = Math.hypot((ax - E.x) / ROUT, (Y - RY) / RH);
      if (r < 1.99) { const w = smooth(2, 1.35, r); faceNormal(F, ax, Y, FN); mb.setNormal(mb.count - 1, FN[0], FN[1], FN[2], w); HALF[h + 3] = w; HALF[h + 4] = FN[0]; HALF[h + 5] = FN[1]; HALF[h + 6] = FN[2]; }
    }
    hid.push(under);
  }
  let twin = 0;
  if (bd) { // le rang suivant est doublé : même point, même normale, une copie par tuile
    const r = base + (JB + 3) * cols, f = mb.nf, nf = f.length; twin = mb.count - r;
    for (let i = 0; i < cols; i++) { const k = i < nc ? i : last - i, p = (r + i) * 3; mb.vert(mb.p[p], mb.p[p + 1], mb.p[p + 2], TILE.HAIRC, M.old ? 1 - G.t[k] : G.t[k], BEARD_V + faceV(G.rows[JB + 1]), [HD], COL.SKIN); }
    for (let t = 0; t < nf; t += 5) if (f[t] >= r && f[t] < r + cols) mb.setNormal(f[t] + twin, f[t + 1], f[t + 2], f[t + 3], f[t + 4]);
  }
  for (let j = 0; j < G.n + 1; j++) for (let i = 0; i < cols - 1; i++) {
    // derrière l'oreille, sous le crâne, un rang sur trois suffit (les sommets communs restent cousus)
    const r0 = q && j > 1 && j < 21 ? 2 + 3 * Math.floor((j - 2) / 3) : j, r1 = q && j + 1 > 1 && j + 1 < 21 ? 2 + 3 * Math.floor((j - 1) / 3) : j + 1, bi = G.d[i < nc ? i : last - i] > 104, bn = G.d[i + 1 < nc ? i + 1 : last - i - 1] > 104;
    const a = (bi ? r0 : j) * cols + i, b = (bn ? r0 : j) * cols + i + 1, c = (bi ? r1 : j + 1) * cols + i, e = (bn ? r1 : j + 1) * cols + i + 1;
    if (hid[a] && hid[b] && hid[c] && hid[e]) continue;
    const up = bd && Math.min(a, b) < (JB + 3) * cols && Math.max(c, e) >= (JB + 3) * cols ? twin : 0;
    if (a !== c) mb.idx.push(base + a, base + b, base + c + up); // mêmes sens que quadGrid, vers l'extérieur
    if (b !== e) mb.idx.push(base + b, base + e + up, base + c + up);
  }
  // --- haut du cou, du raccord NECK_Y (le bas : body.js) jusque dans la mâchoire, dans l'ombre du menton
  mb.tone = (x, y) => (y < NECK_Y + 0.004 ? 1 : lerp(1, 0.8, smooth(1.508, 1.56, y)));
  mb.tube((q ? [NECK_Y, 1.518, 1.54, 1.565, 1.6, 1.625] : [NECK_Y, 1.545, 1.62]).map((y) => neckRing(M, y)), { seg: neckSeg(q), tile: TILE.SKIN, col: COL.SKIN, skin: neckSkin, uv: neckUV });
  mb.tone = 1;
  buildEyes(mb, M, F, E, look, q, tile);
  if (q) buildMouth(mb, M, F, look);
  else { // de loin : la bouche, une tache de couleur
    const row = (Y, o1) => (a, o) => { facePoint(F, a * 0.021, Y - 0.0048 * (1 - a * a) * o1, 0.0034 - 0.0026 * a * a, o); };
    faceFront(mb, strip(mb, [row(1.6, 1), row(1.6055, 0.5)], 2, TILE.SKIN, COL.LIP, [HD]), 3, 2);
  }
  if (!(piece && piece.noEars) && look.hat !== 'bonnet') mb.append(ear(q, M.old, !!(piece && piece.tuck)));
}
export const uvFace = (x, Y, sgn) => { const t = faceU(x, Y); return sgn < 0 ? 1 - t : t; };
/** Bande entre deux courbes : rows = [fn(a, out)] ; a de −1 à 1. */
function strip(mb, rows, nu, tile, col, skin, uv, tones, span = 1) {
  const base = mb.count, n = rows.length;
  for (let j = 0; j < n; j++) for (let i = 0; i <= nu; i++) {
    const a = (-1 + 2 * i / nu) * span; rows[j](a, PB); mb.tone = tones ? tones[j] : 1;
    const [u, v] = uv ? uv(a, j / (n - 1), PB) : [0.5, 0.5];
    mb.vert(PB[0], PB[1], PB[2], tile, u, v, skin, Array.isArray(col) ? col[j] : col);
  }
  mb.tone = 1; return base;
}
/** Triangles d'une bande, tournés vers l'avant (−Z). */
function faceFront(mb, base, cols, rows) {
  const p = mb.p; let s = 0; const i0 = mb.idx.length;
  mb.quadGrid(base, cols, rows);
  for (let t = i0; t < mb.idx.length; t += 3) { const a = mb.idx[t] * 3, b = mb.idx[t + 1] * 3, c = mb.idx[t + 2] * 3; s += (p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[b + 1] - p[a + 1]) * (p[c] - p[a]); }
  if (s > 0) for (let t = i0; t < mb.idx.length; t += 3) { const k = mb.idx[t + 1]; mb.idx[t + 1] = mb.idx[t + 2]; mb.idx[t + 2] = k; }
}
const LID_T = [0, 0.17, 0.5, 1], LID_W = [0, 0.14, 0.74, 1], LID_TOP = [0.76, 0.95, 0.98, 1], LID_BOT = [0.9, 1, 1, 1];
function buildEyes(mb, M, F, E, look, q, tile) {
  const g = M.g, kid = M.kid, P = [0, 0, 0], hs = headShape(look.face | 0, g, kid), IX = hs[0] / hs[1] / (0.0418 * (1 + 0.1 * kid)), IY = 1 / (0.0273 * (1 + 0.1 * kid)); // iris rond malgré l'échelle de la tête, plus grand chez l'enfant
  const U0 = (look.eye | 0) / 3;
  for (const s of [-1, 1]) {
    const put = (x, y, z, o) => { o[0] = s * x; o[1] = y; o[2] = z; };
    if (!q) { // de loin : l'œil et le sourcil, deux taches nettes
      let b = strip(mb, [...[-1, 1].map((v) => (a, o) => { const x = E.x + a * E.w * 1.06, y = 1.6672 + v * 0.0108 * (1 - 0.86 * a * a) + 0.0008 * a; facePoint(F, x, 1.668 + v * 0.007, 0.004, P); put(x, y, P[2], o); })], 2, TILE.EYES, COL.EYE, [HD], (a, v) => [U0 + (0.5 + a * 0.41) / 3, 0.5 + (v - 0.5) * 0.76 * (1 - 0.86 * a * a)]); // en amande
      faceFront(mb, b, 3, 2);
      b = strip(mb, [(a, o) => { const x = 0.032 + a * 0.019; facePoint(F, x, 1.6885, 0.007, P); put(x, 1.691 + 0.0022 * (1 - a * a) - 0.0012 * a, P[2], o); }, (a, o) => { const x = 0.032 + a * 0.019; facePoint(F, x, 1.696, 0.007, P); put(x, 1.6945 + 0.0032 * (1 - a * a) - 0.0022 * a, P[2], o); }], 2, TILE.STUBBLE, COL.BROW, [HD]);
      faceFront(mb, b, 3, 2);
      continue;
    }
    const X = (a) => E.x + a * E.w, uvF = (a, v, p) => [uvFace(Math.abs(p[0]), p[1], s), faceV(p[1])];
    // globe : iris rond quelle que soit l'ouverture (uv à plat)
    let b = strip(mb, [0, 0.33, 0.67, 1].map((v) => (a, o) => { const x = X(a), y = lerp(E.yb(a), E.yt(a), v); put(x, y, E.zs(x, y), o); }), 8, TILE.EYES, COL.EYE, [HD],
      (a, v, p) => [U0 + Math.min(0.995, Math.max(0.005, 0.5 + (p[0] - s * E.x) * IX)) / 3, 0.5 + (p[1] - 1.6669) * IY]);
    faceFront(mb, b, 9, 4);
    // contour de l'œil : un anneau de peau de la paupière au visage, aux normales du visage sur son bord ; puis le liseré de cils
    const NA = 18, ringBase = mb.count;
    for (let j = 0; j < 4; j++) for (let i = 0; i <= NA; i++) {
      const th = i / NA * 2 * Math.PI, c = Math.cos(th), sn = Math.sin(th), up = sn >= 0, t = LID_T[j], x0 = X(c), y0 = i % (NA / 2) ? (up ? E.yt(c) : E.yb(c)) : lerp(E.y0, E.y1, (c + 1) / 2), x = lerp(x0, E.x + c * (c < 0 ? RIN : ROUT), t), y = lerp(y0, RY + sn * RH, t);
      const n = (j * (NA + 1) + i) * 6, w = LID_W[j]; // calculé pour l'œil gauche, relu pour le droit
      if (s < 0) { facePoint(F, x, y, 0, P); RIM.set(P, n); if (j > 1) RIM.set(faceNormal(F, x, y, FN), n + 3); } else { P[0] = RIM[n]; P[1] = RIM[n + 1]; P[2] = RIM[n + 2]; }
      put(lerp(x, P[0], w), lerp(y, P[1], w), lerp(E.zs(x, y) - (up ? 0.0021 : 0.0013), P[2] - (j === 3 ? 0.0003 : 0), w), PB);
      if (j < 3 && up) PB[2] = Math.min(PB[2], E.zs(x, y) - 0.0019); // la paupière mobile relevée reste cachée derrière
      mb.tone = up ? LID_TOP[j] : LID_BOT[j]; mb.vert(PB[0], PB[1], PB[2], tile, uvFace(x, y, s), faceV(y), [HD], COL.SKIN);
      if (j > 1) mb.setNormal(mb.count - 1, s * RIM[n + 3], RIM[n + 4], RIM[n + 5], j === 3 ? 1 : 0.6);
    }
    mb.tone = 1; faceFront(mb, ringBase, NA + 1, 4);
    const lash = (0.0014 + 0.0006 * g - 0.0003 * kid * g), flick = g * (1 - 0.5 * kid) * 0.0022;
    const lashRow = (k) => (a, o) => { const x = X(a) + (a > 0.6 ? flick * (a - 0.6) * 2 * (1 - k * 0.3) : 0), y = E.yt(Math.max(-1, Math.min(1, a))) + (k ? lash * 0.55 : -lash * (0.6 + 0.5 * a)) + (a > 0.6 ? flick * (a - 0.6) * 1.6 : 0); put(x, y, E.zs(x, y) - 0.0024 - 0.0006 * g, o); };
    b = strip(mb, [lashRow(0), lashRow(1)], 8, TILE.STUBBLE, COL.DARK, [HD], null, null, 1); faceFront(mb, b, 9, 2);
    // paupière mobile (os LID) : construite fermée, écrasée au repos derrière la paupière fixe
    const lid = (v) => (a, o) => { const x = X(a), y = lerp(1.6805, E.yb(a) - 0.0012, v); put(x, y, E.zs(x, y) - (v === 1 ? 0.0004 : 0.0009), o); }; // le bord passe derrière le globe quand elle est relevée
    b = strip(mb, [lid(1), lid(0.88), lid(0.45), lid(0)], 6, tile, [COL.DARK, COL.SKIN, COL.SKIN, COL.SKIN], [LID], uvF, [1, 0.8, 0.86, 0.86], 1.02); faceFront(mb, b, 7, 4);
    // sourcil : une forme pleine, plus épaisse vers le nez, en léger relief
    const f = look.face | 0, th = (g ? 0.0021 : 0.0031) * (1 - 0.25 * kid) * [1, 0.95, 1.18, 1.05][f] * (M.old && !g ? 1.12 : 1), arch = [0.0046, 0.0036, 0.0026, 0.0052][f] + 0.0014 * g, y0 = 1.6926 + 0.001 * g + 0.0009 * (look.smile | 0) + 0.0006 * kid;
    const brow = (v) => (a, o) => {
      const k = (a + 1) / 2, x = 0.0128 + 0.0365 * k + (v === 0 && k === 0 ? 0.001 : 0), yc = y0 + arch * Math.sin(Math.PI * (0.04 + 0.76 * Math.pow(k, 1.15))) - 0.0016 * k * k + 0.0029 * (1 - k) * (1 - k), h = th * (k < 0.2 ? 0.72 + k * 1.4 : lerp(1, 0.22, smooth(0.45, 1, k)));
      const y = yc + (v - 1) * h; facePoint(F, x, y, v === 1 ? 0.0022 : 0.0003, P); put(x + (P[0] - x) * 0.6, P[1] , P[2], o);
    };
    b = strip(mb, [brow(0), brow(1), brow(2)], 6, TILE.HAIR, COL.BROW, [HD], (a, v) => [0.35 + 0.12 * v, 0.35 + 0.35 * (a + 1) / 2], [0.88, 1.1, 0.95]); faceFront(mb, b, 7, 3);
  }
}
function buildMouth(mb, M, F, look) {
  const g = M.g, kid = M.kid, sm = look.smile | 0, W = 0.0238 - 0.0006 * g - 0.0032 * kid, hU = 0.0048 + 0.0013 * g - 0.001 * M.old - 0.0006 * kid, hL = 0.0064 + 0.0012 * g - 0.0012 * M.old - 0.0008 * kid;
  const open = sm === 2 ? 0.0056 - 0.001 * kid : 0, lk = g ? 1 : 0.88, P = [0, 0, 0], Y0 = 1.6025;
  const at = (a, Y, off, dy, o) => { facePoint(F, a * W, Y, off, P); o[0] = P[0]; o[1] = P[1] + dy; o[2] = P[2]; };
  const e = (a, p) => Math.max(0, 1 - Math.pow(Math.abs(a), p)), bow = (a) => hU * e(a, 2.1) * (1 - 0.2 * Math.exp(-((a / 0.14) ** 2))), gap = (a) => open * Math.pow(e(a, 2), 0.7);
  const uv = (a, v) => [0.5 + a * 0.1, 0.5];
  let b = strip(mb, [(a, o) => at(a, Y0 + 0.0003, open ? 0.0021 : -0.0008, gap(a) * 0.12, o), (a, o) => at(a, Y0 + bow(a) * 0.42, open ? 0.0024 : 0.0017, gap(a) * 0.12, o), (a, o) => at(a, Y0 + bow(a) + 0.0002, 0.0002, gap(a) * 0.1, o)], 12, TILE.SKIN, COL.LIP, [HD], uv, [0.72, 0.94, 0.97].map((k) => k * lk)); faceFront(mb, b, 13, 3);
  b = strip(mb, [(a, o) => at(a, Y0 - hL * e(a, 1.9), 0.0001, -gap(a) * 0.35, o), (a, o) => at(a, Y0 - hL * 0.52 * e(a, 1.9), open ? 0.0031 : 0.0024, -gap(a) * 0.7, o), (a, o) => at(a, Y0 - 0.0002, open ? 0.0024 : -0.0006, -gap(a) * 0.95, o)], 12, TILE.SKIN, COL.LIP, [HD], uv, [0.94, 1.03, 0.8].map((k) => k * lk)); faceFront(mb, b, 13, 3);
  if (open) { b = strip(mb, [(a, o) => at(a, Y0 - 0.0001, 0.0018, -gap(a) * 1.0, o), (a, o) => at(a, Y0 + 0.0004, 0.0014, gap(a) * 0.2, o)], 10, TILE.BROW, COL.WHITE, [HD], (a, v) => [0.5 + a * 0.46, 0.03 + v * 0.44], null, 0.97); faceFront(mb, b, 11, 2); }
}

// ------------------------------------------------------------------------------------------------ oreilles
const EARS = new Map();
/** Pavillon : conque creuse, ourlet, lobe ; de loin, simple volume. Pièce mise en cache. */
function ear(q, old, tuck) {
  const key = q * 2 + old + (tuck ? 4 : 0), hit = EARS.get(key); if (hit) return hit;
  const mb = new MeshBuilder(), seg = q ? 11 : 5, R = q ? [[0.12, -0.001, 0.62], [0.5, 0.0015, 0.68], [0.8, 0.0078, 0.98], [1, 0.0052, 1], [0.86, -0.003, 0.8]] : [[0, 0.007, 0.85], [1, 0.005, 1], [0.7, -0.004, 0.8]];
  const H = 0.0295 * (1 + 0.07 * old), D = 0.0172;
  for (const s of [-1, 1]) {
    const base = mb.count, i0 = mb.idx.length;
    for (const [r, out, tone] of R) for (let i = 0; i <= seg; i++) {
      const a = i / seg * 2 * Math.PI, c = Math.cos(a), n = Math.sin(a); // c > 0 : vers l'arrière
      const wide = n > 0 ? 1 + 0.12 * n * (1 - n) : 1 - 0.34 * n * n, z = c * D * r * wide, y = n * H * r, front = smooth(0.2, -0.8, c);
      const o = 0.0715 + (z + D) * 0.34 + out * (1 - 0.75 * front) - (n < -0.6 ? 0.0015 : 0);
      mb.tone = q && r < 0.6 ? tone : q ? lerp(tone, 1, front * 0.5) : tone;
      const over = tuck ? Math.max(0, y - 0.0195) : 0; // le haut de l'oreille disparaît sous les cheveux tirés
      mb.vert(s * (o - over * 0.8), 1.6635 + y - over * 0.75 + z * -0.05, 0.012 + z + y * 0.22, TILE.SKIN, 0.3 + 0.3 * r * c, 0.5 + 0.3 * r * n, [HD], COL.SKIN);
    }
    mb.quadGrid(base, seg + 1, R.length);
    const p = mb.p; let sum = 0;
    for (let t = i0; t < mb.idx.length; t += 3) { const a = mb.idx[t] * 3, b = mb.idx[t + 1] * 3, c = mb.idx[t + 2] * 3; const nx = (p[b + 1] - p[a + 1]) * (p[c + 2] - p[a + 2]) - (p[b + 2] - p[a + 2]) * (p[c + 1] - p[a + 1]); if (t < i0 + seg * 6 * 2) sum += nx * s; }
    if (sum < 0) for (let t = i0; t < mb.idx.length; t += 3) { const k = mb.idx[t + 1]; mb.idx[t + 1] = mb.idx[t + 2]; mb.idx[t + 2] = k; }
  }
  EARS.set(key, mb); return mb;
}
