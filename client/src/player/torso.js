// Haut du corps en une seule peau continue : la grille du buste s'ouvre aux emmanchures et la manche repart de la même
// boucle de points (aucune couture, aucune boule d'épaule). Colonnes : u = 0 dos, 0,25 côté +X, 0,5 devant, 0,75 côté −X.
import { sampleKeys, ringPoint, smooth, lerp } from './mesh.js';
import { BONE, TILE, COL, K, bell, range, WRIST_Y } from './rig.js';
import { garmentRing, torsoSkin, openHalf, pocketPoint, pocketDepth, clothNormal, g2 } from './cloth.js';

const { CH, AL, FL, HL, AR, FR, HR } = BONE;
const PIT = 1.3; // hauteur de l'aisselle
const P3 = [0, 0, 0];

/** Relief du buste sous un tissu fin : omoplates, sillon du dos, pectoraux ou poitrine. */
function relief(M, G, p) {
  const x = p[0], y = p[1], ax = Math.abs(x), k = Math.max(0, 1 - G.ease / 0.03);
  if (y < 1.0 && p[2] > 0) p[2] += (1 - 0.5 * M.old) * 0.0145 * g2(ax - 0.066, 0.055, y - 0.885, 0.06); // passe par-dessus les fessiers du pantalon (legs.js)
  if (y < 0.98 || y > 1.42) return;
  if (p[2] > 0) p[2] += k * (0.007 * g2(ax - 0.075, 0.035, y - 1.335, 0.055) - 0.007 * g2(x, 0.022, y - 1.2, 0.16));
  else p[2] -= (M.f * (1 - 0.3 * M.kid) * 0.017 * g2(ax - 0.052, 0.045, y - 1.285, 0.048) + (1 - M.f) * (1 - M.kid) * 0.005 * k * g2(ax - 0.065, 0.045, y - 1.33, 0.05)) * (0.4 + 0.6 * Math.max(0, 1 - G.ease / 0.05));
}

/**
 * Grille du buste. Rangées : du bas à l'aisselle, 4 rangées d'emmanchure, puis l'empiècement jusqu'à l'encolure.
 * Retourne { P, cols, rows, C, hw, jA, jS, surf } ; surf(x, y, dos) = z de la surface.
 */
export function torsoGrid(M, G, q, o = {}) {
  const C = 12 * (q + 1), cols = C + 1, hw = q + 1, nA = 2 * hw;
  const top = o.from ?? G.hem, ys = o.ys || (G.quilt ? quiltRows(G.hem, PIT, G.quilt, q) : G.long ? [...range(top, 0.86, q ? 0.09 : 0.18), ...range(q ? 0.915 : 1.0, PIT, q ? 0.055 : 0.15)] : range(top, PIT, q ? 0.053 : 0.135));
  if (G.rib && q) ys.splice(1, 0, G.hem + 0.034, G.hem + 0.042); // bord-côte net
  if (G.rib && q) { const s = [...new Set(ys)].sort((a, b) => a - b).filter((y, i, a) => !i || y - a[i - 1] > 0.006); ys.length = 0; ys.push(...s); }
  const jA = ys.length - 1, jS = jA + nA, yoke = q ? [0.3, 0.64, 1] : [0.5, 1], rows = jS + 1 + yoke.length;
  const P = new Float64Array(cols * rows * 3), r = {};
  const dr = G.drape || 0;
  for (let j = 0; j < jS; j++) {
    const y = j <= jA ? ys[j] : PIT + ((1.405 - PIT) * (j - jA)) / nA;
    garmentRing(M, G, y, r);
    for (let i = 0; i < cols; i++) {
      const u = i / C, n = (j * cols + i) * 3;
      ringPoint(r, u, P3);
      if (dr && y < G.hem + 0.3) { // le bas ondule doucement ; une longueur de manteau fait de grands plis
        const low = smooth(G.hem + (G.long ? 0.34 : 0.13), G.hem, y), a = u * Math.PI * 2, k = dr * low * (G.flare ? 0.05 * Math.cos(a * 8) : G.long ? 0.022 * Math.cos(a * 6 + 0.5) + 0.012 * Math.cos(a * 4) : 0.011 * Math.sin(a * 5 + 0.9));
        P3[0] *= 1 + k; P3[2] *= 1 + k;
      }
      relief(M, G, P3);
      if (G.bunch && j < 4) { const s = u > 0.5 ? 1 - u : u; if (G.bunch[u > 0.5 ? 0 : 1]) P3[1] += 0.062 * g2(s - 0.31, 0.085, 0, 1) * Math.pow(1 - j / 4, 1.3) * (y < 0.99 ? 1 : 0); } // la main dans la poche du pantalon retrousse le bas
      if (G.tail && j < 3) P3[1] += G.tail * (1 - j / 3) * Math.pow(Math.abs(Math.sin(u * Math.PI * 2)), 3); // pans de chemise
      P[n] = P3[0]; P[n + 1] = P3[1]; P[n + 2] = P3[2];
    }
  }
  // ligne d'épaule (S) puis encolure (N)
  const e = G.ease + (G.quilt ? 0.004 : 0), pad = G.pad || 0, sc = 1 - 0.1 * M.kid, fr = lerp(0.102, 0.09, M.f) + 0.006 * M.c, bk = lerp(0.106, 0.096, M.f) + 0.008 * M.c;
  const S = { rx: M.shx - 0.014 + pad * 0.6 + e * 0.5, rf: fr * sc + e * 0.8, rb: bk * sc + e * 0.8, n: 2.3, x: 0, y: 0, z: 0 };
  const N = { rx: M.neck + 0.017 + e * 0.35, rf: M.neck + 0.013 + e * 0.35, rb: M.neck + 0.018 + e * 0.3, n: 2, x: 0, y: 0, z: 0.013 };
  const nd = G.collar === 'scoop' ? 0.042 : 0, A3 = [0, 0, 0], B3 = [0, 0, 0];
  if (nd) { N.rx += 0.026; N.rf += 0.02; }
  for (let i = 0; i < cols; i++) {
    const u = i / C, a = Math.PI / 2 - u * Math.PI * 2, ca = Math.abs(Math.cos(a)), sa = Math.sin(a);
    ringPoint(S, u, A3); ringPoint(N, u, B3);
    A3[1] = lerp(sa > 0 ? 1.41 : 1.402, 1.442 + pad + e * 0.5, Math.pow(ca, 2.1));
    B3[1] = 1.4865 + 0.011 * sa + 0.007 * ca + e * 0.35 - nd * (sa < 0 ? -sa : 0) - (nd ? 0.006 : 0);
    for (let k = -1; k < yoke.length; k++) {
      const t = k < 0 ? 0 : yoke[k], n = ((jS + 1 + k) * cols + i) * 3, front = 1 - ca * ca, tz = lerp(t, Math.pow(t, 1.55), front);
      P[n] = lerp(A3[0], B3[0], t);
      P[n + 1] = lerp(A3[1], B3[1], t) + Math.sin(Math.PI * t) * (0.007 * front + (0.003 - 0.004 * M.f) * ca);
      P[n + 2] = lerp(A3[2], B3[2], tz);
    }
  }
  const T = { P, cols, rows, C, hw, jA, jS, ys, M, G };
  T.surf = (x, y, back) => surf(T, x, y, back);
  /** Hauteur du dessus de l'épaule à l'abscisse x (ligne du trapèze). */
  T.topY = (x) => { const c4 = C / 4; for (let j = jS; j < rows - 1; j++) { const a = (j * cols + c4) * 3, b = a + cols * 3; if (P[b] <= x || j === rows - 2) return lerp(P[a + 1], P[b + 1], Math.max(0, Math.min(1, (P[a] - x) / (P[a] - P[b] || 1)))); } return 1.46; };
  return T;
}
function quiltRows(a, b, pitch, q) { // couture, renflement, couture
  const out = [], n = Math.floor((b - a) / pitch - 0.35);
  for (let k = 0; k <= n; k++) { out.push(a + k * pitch); if (k < n && q) out.push(a + (k + 0.5) * pitch); }
  out.push(b);
  return out;
}
/** z de la surface du vêtement (devant ou dos) au droit de (x, y) : lecture de la grille, valable aussi sur les épaules. */
function surf(T, x, y, back) {
  const { P, cols, rows, C } = T, q4 = C / 4;
  let py = -1, pz = 0;
  for (let j = 0; j < rows; j++) {
    let yj = 0, zj = 0, ok = false;
    // demi-tour avant : colonnes C/4 (+X) → 3C/4 (−X) ; dos : de part et d'autre de la colonne 0
    for (let k = 0; k < C / 2; k++) {
      const i0 = back ? (C - q4 + k) % C : q4 + k, i1 = back ? (C - q4 + k + 1) % C : q4 + k + 1, a = (j * cols + i0) * 3, b = (j * cols + i1) * 3, xa = P[a], xb = P[b];
      if ((xa - x) * (xb - x) <= 0 && xa !== xb) { const t = (x - xa) / (xb - xa); yj = lerp(P[a + 1], P[b + 1], t); zj = lerp(P[a + 2], P[b + 2], t); ok = true; break; }
    }
    if (!ok) continue;
    if (yj >= y) return py < 0 ? zj : lerp(pz, zj, (y - py) / (yj - py || 1));
    py = yj; pz = zj;
  }
  return pz;
}

const under = (y) => 1 - 0.2 * smooth(1.2, 1.3, y) * smooth(1.42, 1.33, y);
/** Le tissu s'enfonce sous ce qui le recouvre (dessous visible d'un devant ouvert, robe par-dessus la peau) : rien ne perce. */
function sunk(T, o) {
  const { P, cols, rows, jS, G, C } = T;
  if (!o.open && !G.open && G.collar !== 'lapel') return P;
  const Q = P.slice();
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const n = (j * cols + i) * 3, x = P[n], y = P[n + 1], z = P[n + 2];
    if (o.open) { const t = Math.max(0, (j - jS) / (rows - 1 - jS)), k = 1 - 0.1 * (1 - t); Q[n] = x * k; Q[n + 1] = y - 0.005; Q[n + 2] = z * k; continue; }
    const w = openHalf(G, y); if (z > -0.03 || w < 0) continue;
    Q[n + 2] = z + (C > 12 ? 0.016 : 0.026 * (G.open ? smooth(1.03, 1.12, y) : 1)) * smooth(w + 0.04, w + 0.008, Math.abs(x)) * (G.open ? 1 : Math.min(1, w / 0.03));
  }
  return Q;
}
/** Buste du vêtement ; col et tile peuvent être imposés (peau visible dans un décolleté). */
export function emitTorso(mb, T, o = {}) {
  const { cols, rows, C, hw, jA, jS, M, G } = T, P = sunk(T, o), c4 = C / 4, v0 = G.hem, v1 = 1.5, col = o.col ?? COL.TOP;
  const hole = (i, j) => j >= jA && j < jS && (Math.abs(i + 0.5 - c4) < hw || Math.abs(i + 0.5 - 3 * c4) < hw);
  mb.sheet(P, cols, rows, {
    tile: o.tile ?? G.tile, col, skin: torsoSkin(M, G), skip: hole,
    uv: (i, j, w, x, y) => { w[0] = i / C; w[1] = (y - v0) / (v1 - v0); },
    tone: (i, j, x, y) => { const s = Math.abs(Math.cos((i / C - 0.25) * Math.PI * 2)); return 1 - (1 - under(y)) * Math.pow(s, 6) * (Math.abs(x) > 0.1 ? 1 : 0); },
  });
  if (o.open) return;
  // bord du bas retourné : une épaisseur de tissu, puis l'ombre à l'intérieur
  const L = new Float64Array(cols * 9);
  for (let i = 0; i < cols; i++) for (let k = 0; k < 3; k++) { const n = i * 3, u = n + cols * 3, h = k ? 0 : G.long ? 0.22 : 1, m = (k * cols + i) * 3, s = [0.93, 0.985, 1][k]; L[m] = lerp(P[n], P[u], h) * s; L[m + 1] = lerp(P[n + 1], P[u + 1], h) - (k === 1 ? 0.003 : 0); L[m + 2] = lerp(P[n + 2], P[u + 2], h) * s; }
  mb.sheet(L, cols, 3, { tile: TILE.COTTON, col, skin: torsoSkin(M, G), uv: (i, j, w) => { w[0] = i / C; w[1] = 0.5; }, tone: (i, j) => (j ? 0.85 : 0.45) });
}

// ------------------------------------------------------------------------------------------------ bras
// écarts à l'axe du bras : extérieur, intérieur, devant, dos
const ARM = K([[0.845, 0.0195, 0.0195, 0.026, 0.026], [0.885, 0.021, 0.021, 0.028, 0.027], [0.93, 0.025, 0.024, 0.033, 0.031], [1.0, 0.033, 0.029, 0.04, 0.036], [1.06, 0.038, 0.032, 0.044, 0.039], [1.1, 0.038, 0.033, 0.042, 0.039], [1.135, 0.036, 0.033, 0.039, 0.042],
  [1.17, 0.037, 0.034, 0.043, 0.042], [1.22, 0.041, 0.036, 0.051, 0.045], [1.28, 0.044, 0.038, 0.052, 0.049], [1.33, 0.047, 0.04, 0.052, 0.051]], ['y', 'o', 'i', 'f', 'b']);
export const armX = (M, y) => M.shx + 0.015 * smooth(1.425, WRIST_Y, y);
/** Pondération du bras (côté s) ; la rangée w impose la part du bras près de l'épaule. */
export const armSkin = (s) => { const U = s < 0 ? AL : AR, F = s < 0 ? FL : FR, Hd = s < 0 ? HL : HR; return (y, S) => {
  if (y > 1.19) { S.b0 = U; S.b1 = CH; S.w0 = 1; }
  else if (y > 1.07) { S.b0 = U; S.b1 = F; S.w0 = smooth(1.07, 1.19, y); }
  else if (y > 0.895) { S.b0 = F; S.b1 = F; S.w0 = 1; }
  else { S.b0 = F; S.b1 = Hd; S.w0 = smooth(0.84, 0.895, y); }
}; };
/** Départ de l'épaule : [extérieur x, y] [intérieur x, y] (écarts à l'os), demi-profondeurs, part du bras. */
const CAP = [[0.0185, 1.4315, -0.034, 1.294, 0.054, 0.055, 0.56], [0.035, 1.406, -0.0385, 1.285, 0.054, 0.055, 0.8], [0.045, 1.367, -0.04, 1.27, 0.053, 0.053, 0.95], [0.047, 1.318, -0.039, 1.25, 0.052, 0.052, 1]];

/**
 * Manches cousues à la grille T. o : cut (bas de la manche), e (aisance), cuff, col, tile.
 * Le même calcul sert aux deux bras (miroir).
 */
export function emitSleeves(mb, T, q, o) {
  const { P, cols, C, hw, jA, jS, M, G } = T, Ks = 8 * (q + 1), kc = Ks + 1, c4 = C / 4, nA = 2 * hw, k = {};
  const caps = q ? [0, 1, 2, 3] : [1, 3], ys = o.ys, rows = 1 + caps.length + ys.length + 1, A = new Float64Array(kc * rows * 3), W = new Float64Array(rows);
  // boucle de l'emmanchure, du bas (sous l'aisselle) vers le dos, le dessus de l'épaule, le devant
  const put = (kk, i, j) => { const n = (j * cols + i) * 3, m = kk * 3; A[m] = P[n]; A[m + 1] = P[n + 1]; A[m + 2] = P[n + 2]; };
  for (let a = 0; a <= hw; a++) put(a, c4 - a, jA);
  for (let a = 1; a <= nA; a++) put(hw + a, c4 - hw, jA + a);
  for (let a = 1; a <= nA; a++) put(hw + nA + a, c4 - hw + a, jS);
  for (let a = 1; a <= nA; a++) put(hw + 2 * nA + a, c4 + hw, jS - a);
  for (let a = 1; a <= hw; a++) put(hw + 3 * nA + a, c4 + hw - a, jA);
  const e = o.e, am = M.arm, dk = 1 - 0.1 * M.kid;
  const ring = (row, ox, oy, ix, iy, f, b, z = 0) => {
    const cx = (ox + ix) / 2, cy = (oy + iy) / 2, hx = (ox - ix) / 2, hy = (oy - iy) / 2;
    for (let i = 0; i < kc; i++) { const ph = (i / Ks) * Math.PI * 2, d = -Math.cos(ph), s = Math.sin(ph), n = (row * kc + i) * 3; A[n] = cx + hx * d; A[n + 1] = cy + hy * d; A[n + 2] = z + (s > 0 ? b : f) * s; }
  };
  caps.forEach((c, i) => { const [ox, oy, ix, iy, f, b, w] = CAP[c], pd = (G.pad || 0) * (1 - c * 0.3); ring(1 + i, M.shx + ox * (0.35 + 0.65 * am) + e + pd * 0.5, oy + e * [0.55, 0.35, 0.1, 0][c] + pd, M.shx + ix * (0.5 + 0.5 * am) - e * 0.55, iy - e * 0.7, f * (0.45 + 0.55 * am) * dk + e, b * (0.45 + 0.55 * am) * dk + e); W[1 + i] = w; });
  const j0 = 1 + caps.length;
  ys.forEach((y, a) => {
    sampleKeys(ARM, y, k);
    const ex = o.ease(y, e), xa = armX(M, y);
    ring(j0 + a, xa + k.o * am + ex, y, xa - k.i * am - ex * 0.8, y, k.f * am + ex, k.b * am + ex); W[j0 + a] = 2;
  });
  // bord de manche retourné
  const last = j0 + ys.length - 1, yl = ys[ys.length - 1], ml = armX(M, yl);
  for (let i = 0; i < kc; i++) { const n = (last * kc + i) * 3, m = n + kc * 3; A[m] = ml + (A[n] - ml) * 0.82; A[m + 1] = A[n + 1] + 0.012; A[m + 2] = A[n + 2] * 0.82; } W[last + 1] = 2;
  const vv = new Float64Array(rows); // abscisse le long de la manche : 1 à l'épaule, 0 au poignet
  for (let j = 0; j < rows; j++) vv[j] = Math.max(0, (Math.min(1.47, (A[(j * kc + Ks / 2) * 3 + 1] + A[j * kc * 3 + 1]) / 2 + (j ? 0 : 0.03)) - 0.865) / 0.61);
  const ts = torsoSkin(M, G), fn = o.uv;
  for (const s of [1, -1]) {
    const sk = armSkin(s), U = s < 0 ? AL : AR;
    mb.sheet(A, kc, rows, {
      sx: s, tile: o.tile, col: o.col ?? COL.TOP,
      skin: (x, y, z, S, i, j) => { if (!j) ts(x, y, z, S); else if (W[j] <= 1) { S.b0 = U; S.b1 = CH; S.w0 = W[j]; } else sk(y, S); },
      uv: fn ? (i, j, w, x, y) => fn(i / Ks, y, w) : (i, j, w) => { w[0] = i / Ks; w[1] = vv[j]; },
      tone: (i, j, x, y) => (j === rows - 1 ? 0.5 : 1 - (1 - under(y)) * Math.pow(Math.abs(Math.cos((i / Ks) * Math.PI)), 3) * (j ? 1 : 0.7)),
    });
  }
}
/** Bras nus, du poignet jusque dans la manche courte. */
export function emitBareArms(mb, M, q, top) {
  const Ks = q ? 12 : 6, kc = Ks + 1, ys = q ? [0.85, 0.88, 0.925, 0.975, 1.03, 1.075, 1.105, 1.135, 1.165, 1.2, 1.235, top] : [0.86, 1.0, 1.13, top], k = {}, A = new Float64Array(kc * ys.length * 3);
  ys.forEach((y, j) => { sampleKeys(ARM, y, k); const xa = armX(M, y), am = M.arm * (1 - 0.24 * smooth(1.19, 1.235, y)); for (let i = 0; i < kc; i++) { const ph = (i / Ks) * Math.PI * 2, c = -Math.cos(ph), s = Math.sin(ph), n = (j * kc + i) * 3; A[n] = xa + c * (c > 0 ? k.o : k.i) * am; A[n + 1] = y; A[n + 2] = s * (s > 0 ? k.b : k.f) * am; } });
  for (const s of [1, -1]) { const sk = armSkin(s); mb.sheet(A, kc, ys.length, { sx: s, tile: TILE.SKIN, col: COL.SKIN, skin: (x, y, z, S) => sk(y, S), uv: (i, j, w, x, y) => { w[0] = i / Ks; w[1] = (y - 0.84) / 0.5; }, tone: (i, j, x, y) => (y > 1.19 ? 1 - 0.35 * smooth(1.19, 1.25, y) : 1) }); }
}
/** Manches du vêtement selon sa coupe (longue, courte), avec bras nus si besoin. */
export function buildSleeves(mb, T, look, q) {
  const { M, G } = T, long = look.sleeve === 'long', e = G.quilt ? 0.03 : G.ease * 0.8 + (G.drop ? 0.004 : 0.001);
  const col = G.sleeve2 ? COL.TOP2 : COL.TOP;
  if (!long) {
    const cut = G.drop ? 1.175 : 1.205;
    emitSleeves(mb, T, q, { e, ys: q ? [1.245, (cut + 1.245) / 2, cut + 0.004, cut] : [cut], tile: G.sl, col, ease: (y, b) => b + 0.004 + (G.drop ? 0.012 : 0.006) * smooth(1.28, cut, y) });
    emitBareArms(mb, M, q, 1.27);
    return;
  }
  const c0 = 0.878, ys = q ? [1.235, 1.175, 1.14, 1.105, 1.065, 1.0, 0.93, c0 + 0.016, c0] : [1.2, 1.13, 1.05, c0];
  let ease = (y, b) => b + (G.cuff ? (G.cuff - b) * smooth(0.93, 0.9, y) + 0.004 * bell(y, 0.94, 0.03) : 0.002 * smooth(1.0, 0.88, y)) + 0.003 * bell(y, 1.105, 0.018) + 0.002 * bell(y, 1.165, 0.015);
  let rows = ys, uv = null;
  if (G.quilt) {
    const p = 0.0745, n = 5; rows = [];
    for (let i = n; i >= 0; i--) { const y = c0 + 0.02 + i * p; rows.push(y); if (i && q) rows.push(y - 0.5 * p); }
    rows.push(c0);
    ease = (y, b) => (y < c0 + 0.019 ? 0.008 : b + 0.013 * Math.pow(Math.abs(Math.sin((Math.PI * (y - c0 - 0.02)) / p)), 0.6) - 0.01);
    uv = (u, y, w) => { w[0] = u; w[1] = Math.max(0, (y - c0 - 0.02) / (p * 8)); };
    if (!q) { rows = [1.2, 1.13, 1.05, c0]; ease = (y, b) => (y > 0.9 ? b : 0.01); }
  }
  emitSleeves(mb, T, q, { e, ys: rows, tile: G.sl, col, ease, uv });
}

// ------------------------------------------------------------------------------------------------ bandes, encolures
/** Boucles autour de l'encolure (dernière rangée de la grille) : L = [[écart radial, écart de hauteur, écart devant], …]. */
export function neckBand(mb, T, L, o = {}) {
  const { P, cols, rows, C, M } = T, base = (rows - 1) * cols * 3, a = o.i0 ?? 0, b = o.i1 ?? C, step = o.step || 1, n = Math.round((b - a) / step) + 1, A = new Float64Array(n * L.length * 3), cz = 0.013;
  L.forEach(([dr, dy, df = 0], j) => { for (let i = 0; i < n; i++) {
    const ii = (a + i * step + C) % C, m = base + ii * 3, x = P[m], z = P[m + 2] - cz, l = Math.hypot(x, z) || 1, k = 1 + dr / l, f = z < 0 ? Math.pow(-z / l, 2) : 0, t = (j * n + i) * 3;
    A[t] = x * k; A[t + 1] = P[m + 1] + dy + df * f; A[t + 2] = z * k + cz;
    if (o.disp) o.disp(A, t, ii / C, j);
  } });
  mb.sheet(A, n, L.length, { tile: o.tile ?? TILE.COTTON, col: o.col ?? COL.TOP, skin: o.skin || collarSkin, tone: o.tone, orient: o.i0 != null ? 'radial' : 'vol', uv: (i, j, w) => { w[0] = (i / (n - 1)) * (o.ru || 1); w[1] = L.length > 1 ? (o.v0 ?? 0) + ((o.v1 ?? 1) - (o.v0 ?? 0)) * (j / (L.length - 1)) : 0.5; } });
}
export const collarSkin = (x, y, z, S) => { S.b0 = CH; S.b1 = BONE.NK; S.w0 = 1 - 0.55 * smooth(1.462, 1.53, y); };

// ------------------------------------------------------------------------------------------------ poches
/** Sac de tissu par-dessus la main (attitude « pockets ») : l'ouverture bâille, le fond rejoint le vêtement. Mêmes uv que le vêtement : les plis et rayures continuent. */
export function buildPockets(mb, M, G, K, o) {
  const nu = G.quilt && !K.pant ? 4 : 6, ts = G.quilt && !K.pant ? [0, 0, 0.45, 0.985, 1] : [0, 0, 0.3, 0.65, 0.985, 1], cols = nu + 1, A = new Float64Array(cols * ts.length * 3), U = new Float64Array(cols * ts.length), N = [0, 0, 0];
  for (let i = 0; i <= nu; i++) {
    const s = i / nu, arc = Math.pow(Math.sin(Math.PI * s), K.pant ? 0.85 : 0.55), dep = pocketDepth(K, s);
    ts.forEach((t, j) => {
      const u = pocketPoint(M, G, K, s, t * dep + (j ? 0 : 0.018), P3), n = (j * cols + i) * 3; clothNormal(M, G, K, u, P3[1], N);
      const e = (K.pant ? 0.0036 : 0.0022) + arc * K.lift * (1 - smooth(0.1, 0.95, t)) - (j ? 0 : 0.003 + arc * 0.004) - (t === 1 && K.end !== 0.5 ? 0.006 : 0);
      A[n] = P3[0] + N[0] * e; A[n + 1] = P3[1]; A[n + 2] = P3[2] + N[2] * e; U[j * cols + i] = u;
    });
  }
  for (const s of [1, -1]) {
    if (!K.hands[s < 0 ? 0 : 1]) continue;
    mb.sheet(A, cols, ts.length, { sx: s, tile: o.tile, col: o.col, skin: o.skin, orient: 'radial', uv: (i, j, w, x, y) => { const u = U[j * cols + i]; w[0] = s < 0 ? 1 - u : u; w[1] = o.v(y); }, tone: o.plain ? null : (i, j) => (j ? 1 : 0.35) });
  }
}
