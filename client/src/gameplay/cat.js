// Chat de gouttière des événements « chat perché » : modèle, pelage, squelette et allures. Tout est du code.
//
//   buildCatGeometry(far?)      tableaux typés du maillage (sans THREE : testable sous Node). Le corps est UN champ de
//                               distance (capsules et ellipsoïdes fondus) transformé en maillage (surface nets sur une
//                               grille à pas variable, plus fine à la tête et aux pattes), puis chaque sommet est ramené sur
//                               la surface exacte ; on ne calcule que la moitié droite, l'autre est son miroir.
//   POSES, G, trotFeet()        poses : un vecteur de réels par pose (hauteur et tangages du corps, points d'appui des quatre
//                               pattes, queue, oreilles, paupières, gueule) ; un fondu est une interpolation de vecteurs.
//   createCatKit(THREE, opts)   matériaux (un programme, quatre robes) et géométries partagés -> { make(robe), perch(…), … }
//   kit.make(robe) -> chat      { group, mode, set(mode), meow(), step(dt, o), look(…), dispose() } : un SkinnedMesh visible à
//                               la fois (détail proche ou lointain), même squelette ; appuis par cinématique inverse, donc
//                               les pattes ne glissent pas et ne traversent ni le sol ni la branche.
//   catPath, leapAt, chatWalk…  trajets purs (testés : cat.test.js)
//
// Repère du chat : origine au sol sous le corps, regard vers -Z, +Y vers le haut, gauche = -X. Corps ≈ 0,6 m (un tiers plus grand
// que nature, pour rester lisible depuis la rue).

// ------------------------------------------------------------------ squelette (positions au repos : chat debout)
export const COATS = ['roux', 'gris', 'pie', 'tricolore'];
const TAIL_N = 6, TAIL_Z = 0.25, TAIL_L = 0.07;
const B = { pelvis: 0, spine: 1, chest: 2, neck: 3, head: 4, jaw: 5, earL: 6, earR: 7, lidL: 8, lidR: 9, tail: 10, fl: 16, fr: 19, hl: 22, hr: 26 };
export const BONES = 30;
const J = {
  pelvis: [0, 0.275, 0.17], spine: [0, 0.285, 0.05], chest: [0, 0.28, -0.07], neck: [0, 0.31, -0.17], head: [0, 0.385, -0.25],
  jaw: [0, 0.404, -0.318], ear: [0.043, 0.468, -0.288], eye: [0.0288, 0.4375, -0.349],
  sh: [0.047, 0.285, -0.125], el: [0.052, 0.19, -0.088], wr: [0.048, 0.045, -0.115],
  hip: [0.043, 0.262, 0.165], kn: [0.062, 0.172, 0.108], hk: [0.054, 0.108, 0.222], toe: [0.052, 0.028, 0.186],
};
const EYE_R = 0.0168;
const PARENT = new Int8Array(BONES), REST = new Float32Array(BONES * 3);
{
  const put = (i, p, q, sx = 1) => { PARENT[i] = p; REST[i * 3] = q[0] * sx; REST[i * 3 + 1] = q[1]; REST[i * 3 + 2] = q[2]; };
  put(B.pelvis, -1, J.pelvis); put(B.spine, B.pelvis, J.spine); put(B.chest, B.spine, J.chest); put(B.neck, B.chest, J.neck); put(B.head, B.neck, J.head);
  put(B.jaw, B.head, J.jaw); put(B.earL, B.head, J.ear, -1); put(B.earR, B.head, J.ear); put(B.lidL, B.head, J.eye, -1); put(B.lidR, B.head, J.eye);
  for (let i = 0; i < TAIL_N; i++) put(B.tail + i, i ? B.tail + i - 1 : B.pelvis, [0, 0.295, TAIL_Z + i * TAIL_L]);
  for (const [b, s] of [[B.fl, -1], [B.fr, 1]]) { put(b, B.chest, J.sh, s); put(b + 1, b, J.el, s); put(b + 2, b + 1, J.wr, s); }
  for (const [b, s] of [[B.hl, -1], [B.hr, 1]]) { put(b, B.pelvis, J.hip, s); put(b + 1, b, J.kn, s); put(b + 2, b + 1, J.hk, s); put(b + 3, b + 2, J.toe, s); }
}

// ------------------------------------------------------------------ forme : capsules à deux rayons et ellipsoïdes fondus
// [ax, ay, az, bx, by, bz, ra, rb, largeur (x), fondu, os A, os B, t0, t1] ; os -1 : tronc, réparti le long du dos.
// Les pattes sont décrites à droite (x > 0) ; leurs os sont ceux de droite, le miroir passe à gauche.
const TORSO = -1;
const CAPS = [
  [0, 0.262, -0.13, 0, 0.266, 0.0, 0.085, 0.083, 0.88, 0.03, TORSO],            // cage thoracique
  [0, 0.266, 0.0, 0, 0.278, 0.13, 0.083, 0.071, 0.9, 0.04, TORSO],              // ventre creusé, dos souple
  [0, 0.277, 0.13, 0, 0.274, 0.195, 0.072, 0.061, 0.96, 0.04, TORSO],             // croupe
  [0, 0.262, -0.165, 0, 0.27, -0.13, 0.057, 0.07, 0.86, 0.03, TORSO],           // poitrail
  [0, 0.288, -0.15, 0, 0.394, -0.268, 0.069, 0.056, 0.96, 0.04, B.chest, B.neck, 0, 0.5, B.head], // cou
  [0, 0.284, 0.2, 0, 0.295, 0.262, 0.04, 0.0245, 1, 0.03, B.pelvis, B.tail, 0.3, 1], // attache de la queue
  [0.042, 0.282, -0.115, 0.050, 0.205, -0.098, 0.047, 0.0345, 0.8, 0.03, B.chest, B.fr, 0, 0.6],     // épaule, bras
  [0.052, 0.195, -0.09, 0.0485, 0.05, -0.114, 0.0275, 0.0188, 1, 0.018, B.fr, B.fr + 1, 0, 0.2],    // avant-bras
  [0.0485, 0.05, -0.114, 0.048, 0.024, -0.124, 0.0195, 0.022, 1, 0.012, B.fr + 1, B.fr + 2, 0, 0.7], // poignet
  [0.041, 0.257, 0.158, 0.058, 0.188, 0.12, 0.059, 0.0425, 0.82, 0.032, B.pelvis, B.hr, 0, 0.6],    // cuisse
  [0.060, 0.18, 0.115, 0.0545, 0.112, 0.214, 0.033, 0.0185, 1, 0.02, B.hr, B.hr + 1, 0, 0.25],      // jambe
  [0.054, 0.110, 0.219, 0.052, 0.034, 0.192, 0.0178, 0.0165, 1, 0.012, B.hr + 1, B.hr + 2, -0.25, 0.12], // jarret, canon (le talon suit le canon : il reste rond quand la patte se plie)
  [0, 0.452, -0.338, 0, 0.4195, -0.3725, 0.0165, 0.0112, 1, 0.017, B.head, B.head, 0, 1],            // arête du nez, d'entre les yeux à la truffe
];
const ELLS = [
  [0, 0.434, -0.298, 0.0735, 0.0615, 0.069, 0.02, B.head],        // crâne
  [0.036, 0.413, -0.312, 0.0385, 0.034, 0.037, 0.016, B.head],    // joues
  [0.0115, 0.4045, -0.3655, 0.0185, 0.0148, 0.0205, 0.009, B.head], // babines
  [0.048, 0.0175, -0.135, 0.0265, 0.0185, 0.0335, 0.012, B.fr + 2], // patte avant
  [0.052, 0.0175, 0.176, 0.025, 0.0182, 0.0355, 0.012, B.hr + 3],   // patte arrière
];
const NC = CAPS.length, NE = ELLS.length;
let _t = 0; // position le long de la dernière capsule évaluée
function capsD(c, x, y, z) {
  const w = c[8], ax = c[0], ay = c[1], az = c[2], ux = (c[3] - ax) / w, uy = c[4] - ay, uz = c[5] - az, px = (x - ax) / w, py = y - ay, pz = z - az;
  let t = (px * ux + py * uy + pz * uz) / (ux * ux + uy * uy + uz * uz);
  t = t < 0 ? 0 : t > 1 ? 1 : t; _t = t;
  const dx = px - ux * t, dy = py - uy * t, dz = pz - uz * t;
  return (Math.sqrt(dx * dx + dy * dy + dz * dz) - c[6] - (c[7] - c[6]) * t) * (w < 1 ? 0.5 + 0.5 * w : 1);
}
function ellD(e, x, y, z) {
  const px = (x - e[0]) / e[3], py = (y - e[1]) / e[4], pz = (z - e[2]) / e[5], k0 = Math.sqrt(px * px + py * py + pz * pz);
  const qx = px / e[3], qy = py / e[4], qz = pz / e[5], k1 = Math.sqrt(qx * qx + qy * qy + qz * qz);
  return k1 < 1e-6 ? -Math.min(e[3], e[4], e[5]) : k0 * (k0 - 1) / k1;
}
const smin = (a, b, k) => { const h = k - Math.abs(a - b); return h > 0 ? Math.min(a, b) - h * h / (4 * k) : Math.min(a, b); };
/** Distance signée au corps du chat au repos (moitié droite et son miroir). */
export function catField(x, y, z) {
  x = Math.abs(x);
  let d = 1;
  for (let i = 0; i < NC; i++) d = smin(d, capsD(CAPS[i], x, y, z), CAPS[i][9]);
  for (let i = 0; i < NE; i++) d = smin(d, ellD(ELLS[i], x, y, z), ELLS[i][6]);
  return d;
}
/** Lignes de grille : de a à b, pas h(position) variable. */
function lines(a, b, h) { const L = [a]; while (L[L.length - 1] < b) L.push(L[L.length - 1] + h(L[L.length - 1])); return Float32Array.from(L); }
const zone = (v, list, d) => { for (const [a, b, h] of list) if (v >= a && v < b) return h; return d; };

/** Corps : surface nets sur une grille à pas variable, moitié droite puis miroir. Rend { pos, nor, idx } (tableaux simples). */
function bodyMesh(far) {
  const s = far ? 1.42 : 1, hx = far ? 0.0185 : 0.0158;
  const X = lines(-hx / 2, 0.1, () => hx);
  const Y = lines(-0.0255, 0.512, (y) => s * zone(y, [[-1, 0.05, 0.0135], [0.05, 0.19, 0.026], [0.19, 0.355, 0.024], [0.355, 1, 0.0135]], 0.02));
  const Z = lines(-0.402, 0.29, (z) => s * zone(z, [[-1, -0.235, 0.0135], [-0.235, -0.07, 0.019], [-0.07, 0.09, 0.032], [0.09, 1, 0.0195]], 0.02));
  const nx = X.length, ny = Y.length, nz = Z.length, F = new Float32Array(nx * ny * nz).fill(1), at = (i, j, k) => (k * ny + j) * nx + i;
  // chaque primitive n'est évaluée que dans sa boîte (au-delà, elle ne change pas le signe du champ)
  const splat = (d, p, k, x0, x1, y0, y1, z0, z1) => {
    const m = 0.045;
    for (let c = 0; c < nz; c++) { if (Z[c] < z0 - m || Z[c] > z1 + m) continue;
      for (let b = 0; b < ny; b++) { if (Y[b] < y0 - m || Y[b] > y1 + m) continue;
        for (let a = 0; a < nx; a++) { const ax = Math.abs(X[a]); if (ax < x0 - m || ax > x1 + m) continue; const q = at(a, b, c); F[q] = smin(F[q], d(p, ax, Y[b], Z[c]), k); } } }
  };
  for (const c of CAPS) { const r = Math.max(c[6], c[7]); splat(capsD, c, c[9], Math.min(c[0], c[3]) - r, Math.max(c[0], c[3]) + r, Math.min(c[1], c[4]) - r, Math.max(c[1], c[4]) + r, Math.min(c[2], c[5]) - r, Math.max(c[2], c[5]) + r); }
  for (const e of ELLS) splat(ellD, e, e[6], e[0] - e[3], e[0] + e[3], e[1] - e[4], e[1] + e[4], e[2] - e[5], e[2] + e[5]);
  // un sommet par cellule traversée
  const cell = new Int32Array(nx * ny * nz).fill(-1), P = [];
  for (let c = 0; c < nz - 1; c++) for (let b = 0; b < ny - 1; b++) for (let a = 0; a < nx - 1; a++) {
    let mask = 0; const q = at(a, b, c), O = [q, q + 1, q + nx, q + nx + 1, q + nx * ny, q + nx * ny + 1, q + nx * ny + nx, q + nx * ny + nx + 1];
    for (let i = 0; i < 8; i++) if (F[O[i]] < 0) mask |= 1 << i;
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (let i = 0; i < 8; i++) for (const bit of [1, 2, 4]) {
      if (i & bit) continue; const j = i | bit, fa = F[O[i]], fb = F[O[j]];
      if ((fa < 0) === (fb < 0)) continue;
      const t = fa / (fa - fb);
      sx += X[a + (i & 1)] + (bit === 1 ? t * (X[a + 1] - X[a]) : 0); sy += Y[b + ((i >> 1) & 1)] + (bit === 2 ? t * (Y[b + 1] - Y[b]) : 0); sz += Z[c + ((i >> 2) & 1)] + (bit === 4 ? t * (Z[c + 1] - Z[c]) : 0); n++;
    }
    cell[q] = P.length / 3; P.push(a === 0 ? 0 : sx / n, sy / n, sz / n);
  }
  const idx = [];
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d); };
  for (let c = 0; c < nz - 1; c++) for (let b = 0; b < ny - 1; b++) for (let a = 0; a < nx - 1; a++) {
    const q = at(a, b, c), f = F[q] < 0;
    if (a > 0) {
      if (f !== F[q + nx] < 0) quad(cell[q], cell[q - 1], cell[q - 1 - nx * ny], cell[q - nx * ny], !f);
      if (f !== F[q + nx * ny] < 0) quad(cell[q], cell[q - nx], cell[q - nx - 1], cell[q - 1], !f);
    }
    if (f !== F[q + 1] < 0) quad(cell[q], cell[q - nx * ny], cell[q - nx * ny - nx], cell[q - nx], !f);
  }
  // ramène les sommets sur la surface, normales = gradient du champ
  const n = P.length / 3, N = new Float32Array(P.length), e = 0.0025;
  for (let i = 0; i < n; i++) {
    let x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], gx = 0, gy = 0, gz = 0;
    for (let it = 0; it < 2; it++) {
      const d = catField(x, y, z); gx = x === 0 ? 0 : (catField(x + e, y, z) - d); gy = catField(x, y + e, z) - d; gz = catField(x, y, z + e) - d;
      const l = Math.hypot(gx, gy, gz) || 1; gx /= l; gy /= l; gz /= l;
      if (it === 0) { const m = Math.max(-0.008, Math.min(0.008, d)); x -= gx * m; y -= gy * m; z -= gz * m; if (P[i * 3] === 0) x = 0; }
    }
    P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z; N[i * 3] = gx; N[i * 3 + 1] = gy; N[i * 3 + 2] = gz;
  }
  // miroir
  const map = new Int32Array(n), pos = P, nor = Array.from(N);
  for (let i = 0; i < n; i++) { if (P[i * 3] === 0) { map[i] = i; continue; } map[i] = pos.length / 3; pos.push(-P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); nor.push(-N[i * 3], N[i * 3 + 1], N[i * 3 + 2]); }
  for (let i = 0, m = idx.length; i < m; i += 3) idx.push(map[idx[i]], map[idx[i + 2]], map[idx[i + 1]]);
  return { pos, nor, idx };
}

const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const _w = new Float64Array(BONES);
/** Poids d'un point du corps : chaque primitive tire vers ses os, d'autant plus que sa surface est proche. */
function bodyWeights(x, y, z, si, sw, o) {
  _w.fill(0);
  const right = x >= 0, X = Math.abs(x);
  let dm = 1e9;
  const D = bodyWeights.D || (bodyWeights.D = new Float64Array(NC + NE)), T = bodyWeights.T || (bodyWeights.T = new Float64Array(NC + NE));
  for (let i = 0; i < NC; i++) { D[i] = capsD(CAPS[i], X, y, z); T[i] = _t; if (D[i] < dm) dm = D[i]; }
  for (let i = 0; i < NE; i++) { D[NC + i] = ellD(ELLS[i], X, y, z); if (D[NC + i] < dm) dm = D[NC + i]; }
  const side = (b) => (right ? b : b >= B.hr ? b - 4 : b >= B.fr && b < B.hl ? b - 3 : b);
  for (let i = 0; i < NC + NE; i++) {
    const w = Math.exp(-(D[i] - dm) / 0.0125);
    if (w < 1e-4) continue;
    if (i >= NC) { _w[side(ELLS[i - NC][7])] += w * 1.6; continue; }
    const c = CAPS[i];
    if (c[10] === TORSO) { const p = ss(0.0, 0.15, z), h = ss(0.03, -0.11, z); _w[B.pelvis] += w * p; _w[B.chest] += w * h; _w[B.spine] += w * Math.max(0, 1 - p - h); continue; }
    const k = ss(c[12], c[13], T[i]);
    _w[side(c[10])] += w * (1 - k);
    if (c[14] !== undefined) { const h = ss(0.45, 0.95, T[i]); _w[side(c[11])] += w * k * (1 - h); _w[c[14]] += w * k * h; } else _w[side(c[11])] += w * k;
  }
  for (let q = 0, tot = 0; q < 4; q++) {
    let bi = 0, bw = -1; for (let i = 0; i < BONES; i++) if (_w[i] > bw) { bw = _w[i]; bi = i; }
    si[o + q] = bi; sw[o + q] = Math.max(0, bw); _w[bi] = -1; tot += Math.max(0, bw);
    if (q === 3) for (let r = 0; r < 4; r++) sw[o + r] /= tot;
  }
}

/**
 * Maillage complet du chat (corps, queue, oreilles, yeux, paupières, truffe, gueule, moustaches), au repos.
 * body : nombre de sommets du corps seul (les premiers) ; part : 0 pelage, 1 œil, 2 truffe, 3 intérieur d'oreille, 4 moustache, 5 langue, 6 paupière, 7 fond de la gueule, 8 joue, 9 dent. Rend des tableaux typés, sans THREE.
 */
export function buildCatGeometry(far = false) {
  const { pos, nor, idx } = bodyMesh(far), n0 = pos.length / 3, si = [], sw = [], part = new Array(n0).fill(0);
  for (let i = 0; i < n0; i++) bodyWeights(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], si, sw, i * 4);
  const vert = (x, y, z, nx, ny, nz, p, b0, b1 = 0, w1 = 0) => { const l = Math.hypot(nx, ny, nz) || 1; pos.push(x, y, z); nor.push(nx / l, ny / l, nz / l); part.push(p); si.push(b0, b1, 0, 0); sw.push(1 - w1, w1, 0, 0); return part.length - 1; };
  /** Grille (nu+1) × (nv+1) de sommets f(u, v) -> vert(…), u et v dans [0, 1]. */
  const patch = (nu, nv, f, flip) => { const b = part.length; for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) f(i / nu, j / nv); for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = b + j * (nu + 1) + i, c = a + nu + 1; if (flip) idx.push(a, c, a + 1, a + 1, c, c + 1); else idx.push(a, a + 1, c, a + 1, c + 1, c); } };
  const TAU = Math.PI * 2;
  // queue : longue, fine, à peine effilée, bout rond
  const zEnd = TAIL_Z + TAIL_N * TAIL_L, z0 = TAIL_Z - 0.012, nr = far ? 7 : 15;
  patch(far ? 5 : 8, nr, (u, v) => {
    const nc = far ? 2 : 4, j = Math.round(v * nr) - (nr - nc), e = Math.max(0, j / nc) * Math.PI / 2; // (les derniers anneaux forment une demi-sphère)
    v = j <= 0 ? v / (1 - nc / nr) * 0.955 : 0.955 + 0.045 * Math.sin(e);
    const cap = Math.cos(e), r = (0.0238 - 0.0085 * Math.min(1, v * 1.15) + 0.0022 * Math.sin(v * 3)) * Math.max(0.02, cap), z = z0 + (zEnd - z0) * v, a = u * TAU;
    const s = (z - TAIL_Z) / TAIL_L - 0.5, i = Math.max(0, Math.min(TAIL_N - 2, Math.floor(s))), k = Math.max(0, Math.min(1, s - i));
    vert(Math.cos(a) * r, 0.295 + Math.sin(a) * r, z, Math.cos(a) * cap, Math.sin(a) * cap, Math.sin(e) + 0.02, 0, B.tail + i, B.tail + i + 1, k);
  }, true);
  for (const sx of [-1, 1]) {
    // oreille : cornet triangulaire, dos arrondi, creux rose tourné vers l'avant et un peu vers le dehors
    const ear = sx < 0 ? B.earL : B.earR, bx = 0.0405, by = 0.4565, bz = -0.287, H = 0.068, W = 0.0335, nu = far ? 4 : 6, nv = far ? 3 : 6;
    for (const inner of [0, 1]) patch(nu, nv, (u, v) => {
      const a = (u * 2 - 1), wv = W * Math.pow(1 - v, 0.62), cup = (1 - a * a) * 0.021 * (1 - v * 0.85) - (inner ? 0.0045 * (1 - v) : 0);
      const lx = a * wv, ly = v * H, lz = cup; // (creux vers l'avant : le milieu recule)
      const c = Math.cos(0.45), s = -Math.sin(0.45); // tournée de 26° vers le dehors
      const tx = lx * c + lz * s + 0.16 * ly, tz = -lx * s + lz * c + 0.08 * ly;
      const nx = a * 0.75, nz = 1; const g = inner ? -1 : 1, nxr = nx * c + nz * s, nzr = -nx * s + nz * c;
      vert(sx * (bx + tx), by + ly - 0.005 - (1 - v) * (0.004 * a * a + Math.max(0, tx) * 0.3), bz + tz, sx * nxr * g, 0.15 * g, nzr * g, inner ? 3 : 0, ear);
    }, (sx < 0) === !!inner);
    // œil : calotte avant d'une sphère ; paupière : coquille de la couleur du pelage, repliée dans l'orbite quand l'œil est ouvert
    const e = J.eye;
    if (!far) patch(9, 6, (u, v) => { const a = u * TAU, t = v * 1.75, x = Math.sin(t) * Math.cos(a), y = Math.sin(t) * Math.sin(a), z = -Math.cos(t); vert(sx * e[0] + x * EYE_R, e[1] + y * EYE_R, e[2] + z * EYE_R, x, y, z, 1, B.head); }, false);
    else patch(6, 2, (u, v) => { const a = u * TAU, t = v * 1.4, x = Math.sin(t) * Math.cos(a), y = Math.sin(t) * Math.sin(a), z = -Math.cos(t); vert(sx * e[0] + x * EYE_R, e[1] + y * EYE_R, e[2] + z * EYE_R, x, y, z, 1, B.head); }, false);
    if (!far) patch(8, 5, (u, v) => { const a = u * Math.PI, t = (v - 0.5) * Math.PI * 0.98, r = EYE_R * 1.06, x = Math.cos(a) * Math.cos(t), y = Math.sin(a) * Math.cos(t), z = Math.sin(t); /* demi-sphère du haut, éclairée presque comme la joue */ vert(sx * e[0] + x * r, e[1] + y * r, e[2] + z * r, x * 0.45, y * 0.45 + 0.12, z * 0.45 - 0.55, 6, sx < 0 ? B.lidL : B.lidR); }, false);
    // moustaches
    if (!far) for (let i = 0; i < 5; i++) {
      const y0 = 0.4085 - i * 0.0036, x0 = 0.02 + (i & 1) * 0.004, z1 = -0.3755 + (i & 1) * 0.004, up = 0.022 - i * 0.012, L = 0.078 - Math.abs(i - 2) * 0.008, b = part.length;
      for (let k = 0; k <= 3; k++) { const t = k / 3, w = 0.0009 * (1 - t * 0.75), x = x0 + L * t, y = y0 + up * t - 0.022 * t * t, z = z1 + 0.035 * t * t - 0.004 * t; vert(sx * x, y + w, z, 0, 0.6, -0.8, 4, B.head); vert(sx * x, y - w, z, 0, 0.6, -0.8, 4, B.head); }
      for (let k = 0; k < 3; k++) { const a = b + k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2, a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    }
  }
  // truffe : petit triangle aplati, enfoncé de moitié dans le bout du nez
  patch(far ? 5 : 10, far ? 2 : 4, (u, v) => { const a = u * TAU, t = v * 1.7, x = Math.sin(t) * Math.cos(a), y = Math.sin(t) * Math.sin(a), z = -Math.cos(t), k = 1 + 0.42 * y; vert(x * 0.0086 * k, 0.4172 + y * 0.0058, -0.3832 + z * 0.0036, x, y, z * 1.4, 2, B.head); }, false);
  // mâchoire du bas : dessous en pelage, dessus rose (deux nappes : la couleur change net), et soufflet sombre qui ferme la gueule
  const JR = (a, k) => [Math.cos(a) * 0.0205 * k * (1 + Math.sin(a) * 0.25), -0.3515 + Math.sin(a) * 0.0285 * k];
  patch(far ? 6 : 12, far ? 2 : 4, (u, v) => { const a = u * TAU, t = v * Math.PI / 2, [x, z] = JR(a, Math.sin(t)); vert(x, 0.3978 - Math.cos(t) * 0.0145, z, Math.cos(a) * Math.sin(t), -Math.cos(t), Math.sin(a) * Math.sin(t), 0, B.jaw); }, false);
  patch(far ? 6 : 12, far ? 1 : 2, (u, v) => { const a = u * TAU, [x, z] = JR(a, v); vert(x, 0.3978 - (1 - v * v) * 0.0035 + (v < 0.9 && Math.abs(Math.cos(a)) < 0.6 ? 0.002 : 0), z, 0, 1, 0, 5, B.jaw); }, false);
  if (!far) {
    for (const inner of [1, 0]) patch(10, 2, (u, v) => { // du coin des lèvres gauche au droit en passant par le fond
      const a = -0.5 + u * (Math.PI + 1), [x, z] = JR(a, inner ? 0.9 : 0.94), y = 0.401 - 0.0035 * v; vert(x, y, z, (inner ? -1 : 1) * Math.cos(a), 0, (inner ? -1 : 1) * Math.sin(a), inner ? 7 : 8, B.head, B.jaw, v);
    }, false);
    for (const sx of [-1, 1]) patch(5, 2, (u, v) => { const a = u * TAU, r = 0.0021 * (1 - v * 0.95); vert(sx * 0.0098 + Math.cos(a) * r, 0.3975 - v * 0.0098, -0.3705 + Math.sin(a) * r - v * 0.0008, Math.cos(a), -0.2, Math.sin(a), 9, B.head); }, false); // canines
  }
  // sens des triangles : toujours vers la normale (les moustaches sont des deux côtés)
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    if (part[idx[i]] === 4) continue;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    if ((uy * vz - uz * vy) * (nor[a] + nor[b] + nor[c]) + (uz * vx - ux * vz) * (nor[a + 1] + nor[b + 1] + nor[c + 1]) + (ux * vy - uy * vx) * (nor[a + 2] + nor[b + 2] + nor[c + 2]) < 0) { const q = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = q; }
  }
  return { body: n0, position: Float32Array.from(pos), normal: Float32Array.from(nor), part: Float32Array.from(part), skinIndex: Uint8Array.from(si), skinWeight: Float32Array.from(sw), index: Uint16Array.from(idx) };
}

// ------------------------------------------------------------------ poses
// Indices du vecteur de pose. Longueurs en m, angles en rad ; tangage > 0 : nez vers le haut.
let _n = 0;
const K = (names) => Object.fromEntries(names.split(' ').map((s) => [s, _n++]));
/** Bassin (hauteur, avant-arrière, tangage), dos, cou (tangages relatifs), tête (tangage absolu), appuis x/y/z/tangage, queue, visage. */
export const G = K('py pz pp sp cp sy sr np hp hy hr ny flx fly flz flp frx fry frz frp hlx hly hlz hlp hlm hrx hry hrz hrp hrm t0 t1 t2 ty tw ear earo lid jaw sq');
export const POSE_N = _n;
const FLAT = 1.06; // canon couché au sol (assis, tapi)
const BASE = {
  py: J.pelvis[1], pz: J.pelvis[2], pp: 0, sp: 0, cp: 0, sy: 0, sr: 0, np: -0.22, hp: 0, hy: 0, hr: 0, ny: 0,
  flx: -0.045, fly: 0, flz: -0.115, flp: 0, frx: 0.045, fry: 0, frz: -0.115, frp: 0,
  hlx: -0.05, hly: 0, hlz: 0.186, hlp: 0, hlm: 0, hrx: 0.05, hry: 0, hrz: 0.186, hrp: 0, hrm: 0,
  t0: -0.7, t1: 0.02, t2: 0.3, ty: 0, tw: 0, ear: 0, earo: 0, lid: 0, jaw: 0, sq: 1,
};
const pose = (o) => { const v = new Float32Array(POSE_N), m = { ...BASE, ...o }; for (const k in G) v[G[k]] = m[k]; return v; };
export const POSES = {
  debout: pose({}),
  // assis : croupe au sol, dos en pente douce, pattes avant droites, queue enroulée au sol
  assis: pose({ py: 0.1, pz: 0.125, pp: 0.8, sp: 0.1, cp: -0.52, np: 0.06, hp: 0.0, flx: -0.034, frx: 0.034, flz: -0.084, frz: -0.084,
    hlx: -0.072, hrx: 0.072, hlz: 0.02, hrz: 0.02, hlm: FLAT, hrm: FLAT, t0: -0.42, t1: 0.21, t2: 0, ty: 0.55, tw: 0.5 }),
  // tapi sur la branche : ventre bas, pattes serrées, tête basse
  tapi: pose({ py: 0.112, pz: 0.15, pp: 0.02, sp: -0.02, cp: 0.05, np: -0.3, hp: -0.36, flx: -0.034, frx: 0.034, flz: -0.3, frz: -0.272,
    hlx: -0.046, hrx: 0.046, hlz: 0.05, hrz: 0.085, hlm: FLAT, hrm: FLAT, t0: -0.62, t1: -0.1, t2: 0.3, ear: 0.55, earo: 0.35 }),
  // élan avant le saut
  elan: pose({ py: 0.15, pz: 0.16, pp: -0.02, sp: 0.02, cp: 0.1, np: -0.05, hp: 0.05, flz: -0.13, frz: -0.12, hlz: 0.13, hrz: 0.13, hlm: 0.75, hrm: 0.75, t0: -0.2, t1: 0, t2: 0.1, ear: 0.25 }),
  // en l'air : corps étiré, pattes avant tendues, arrière allongées
  vol: pose({ py: 0.26, pz: 0.19, pp: 0.02, sp: 0.06, cp: 0.05, np: -0.3, hp: 0.0, flx: -0.036, frx: 0.036, fly: 0.13, fry: 0.15, flz: -0.33, frz: -0.32, flp: 0.6, frp: 0.6,
    hly: 0.105, hry: 0.075, hlz: 0.475, hrz: 0.45, hlm: -1.5, hrm: -1.4, hlp: -1.9, hrp: -1.8, t0: 0.1, t1: 0.06, t2: 0.1, ear: 0.5 }),
  // réception : avant-main basse, l'arrière suit
  recep: pose({ py: 0.235, pz: 0.14, pp: -0.16, sp: -0.05, cp: 0.12, np: 0.05, hp: 0.05, flz: -0.15, frz: -0.13, hlz: 0.06, hrz: 0.08, hly: 0.03, hry: 0.02, hlm: 0.3, hrm: 0.3, t0: 0.45, t1: 0.05, t2: 0.1, ear: 0.2 }),
  // plaqué contre le tronc : pattes écartées qui l'embrassent
  tronc: pose({ py: 0.102, pz: 0.16, pp: 0.0, sp: 0.0, cp: 0.03, np: -0.62, hp: -0.3, flx: -0.085, frx: 0.085, flz: -0.21, frz: -0.17, hlx: -0.09, hrx: 0.09, hlz: 0.2, hrz: 0.16, hlm: 0.55, hrm: 0.55,
    t0: 0.1, t1: 0.04, t2: 0.16, ear: 0.55, earo: 0.2 }),
  // allures : corps porté, queue basse (trot) ou dressée en crosse (frottement)
  trot: pose({ py: 0.262, pp: 0.0, np: -0.36, hp: -0.04, flx: -0.03, frx: 0.03, hlx: -0.036, hrx: 0.036, t0: 0.12, t1: 0.1, t2: 0.12, ear: 0.05 }),
  frotte: pose({ py: 0.27, pp: 0.02, np: -0.15, hp: 0.1, flx: -0.03, frx: 0.03, hlx: -0.036, hrx: 0.036, t0: 1.25, t1: 0.06, t2: -0.42, lid: 0.55 }),
};

/** Un pied dans son cycle : phase 0..1, `duty` = part au sol. Écrit { z (recul depuis le milieu de l'appui), y (levée 0..1), p (bascule) }. */
export function footCycle(ph, duty, stance, out) {
  ph -= Math.floor(ph);
  if (ph < duty) { const k = ph / duty; out.z = -stance / 2 + stance * k; out.y = 0; out.p = -0.5 * ss(0.8, 1, k); return out; }
  const k = (ph - duty) / (1 - duty), e = k * k * (3 - 2 * k);
  out.z = stance / 2 - stance * e; out.y = Math.sin(Math.PI * Math.pow(k, 0.9)); out.p = -0.9 * Math.sin(Math.PI * k) + 0.25 * ss(0.6, 1, k) * (1 - ss(0.94, 1, k));
  return out;
}
/** Ordre des posers à quatre temps (arrière gauche, avant droit, arrière droit, avant gauche), presque par diagonales. */
export const GAIT = { hl: 0, fr: 0.1, hr: 0.5, fl: 0.6 };
/** Foulée (m parcourus par cycle) et part d'appui selon la vitesse. */
export const strideOf = (v) => 0.3 + 0.2 * Math.min(1, v / 1.5);
export const dutyOf = (v) => 0.62 - 0.14 * Math.min(1, v / 1.5);

// ------------------------------------------------------------------ trajets (fonctions pures)
export const yawOf = (dx, dz) => Math.atan2(-dx, -dz);
const wrapA = (a) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;
/**
 * Saut de a vers b, k = 0..1 : { x, y, z, yaw, pitch }. L'arc dépasse le point le plus haut de `rise` m ; pitch suit la pente.
 * T : durée du vol (s) d'une chute libre passant par ce sommet.
 */
export function leapTime(dy, rise) { const g = 9.81, up = Math.max(0, dy) + rise, dn = up - dy; return Math.sqrt(2 * up / g) + Math.sqrt(2 * dn / g); }
export function leapAt(k, a, b, rise, out) {
  const g = 9.81, dy = b.y - a.y, up = Math.max(0, dy) + rise, t1 = Math.sqrt(2 * up / g), T = t1 + Math.sqrt(2 * (up - dy) / g), t = k * T, v0 = Math.sqrt(2 * g * up);
  out.x = a.x + (b.x - a.x) * k; out.z = a.z + (b.z - a.z) * k; out.y = a.y + v0 * t - g * t * t / 2;
  const d = Math.hypot(b.x - a.x, b.z - a.z), vh = Math.max(0.6, d / T), vy = v0 - g * t;
  out.pitch = Math.max(-0.95, Math.min(0.8, Math.atan2(vy, vh) * 0.8)); if (d > 0.05) out.yaw = yawOf(b.x - a.x, b.z - a.z);
  return out;
}

const WALK_V = 0.55, TRUNK_V = 1.15, TROT_V = 1.5, RUB_V = 0.5, TURN_V = 4.2;
/**
 * Retour au sol, t s après le sauvetage. Le chat fait demi-tour sur sa branche, la longe jusqu'au tronc, s'y agrippe, descend
 * à reculons griffes plantées (comme un vrai chat), se tourne, trotte jusqu'à l'enfant, se frotte à ses jambes puis s'assoit.
 * P : { ax, ay, az (branche), tx, tz (tronc), ty (pied), r (rayon du tronc), bo (azimut de la branche), go (azimut de descente),
 *       kx, kz (enfant), gy (sol près de lui), br (rayon de la branche), top(r) (dessus de la branche à r m du tronc), ground: { x, z, yaw } (déjà au sol : saut depuis la nacelle, on saute le tronc) }.
 * out : { x, y, z, yaw, pitch, roll, mode, v (vitesse), surf (rayon sous les pattes, 0 au sol), k (avancée sur le tronc), end }. Aucune allocation.
 */
export function catPath(t, P, out) {
  out.end = false; out.pitch = 0; out.roll = 0; out.v = 0; out.surf = 0; out.k = 0;
  let sx, sz, sy0, yaw0;
  const top = P.top || ((r) => P.ay);
  if (!P.ground) {
    const cb = Math.cos(P.bo), sb = Math.sin(P.bo), rA = Math.hypot(P.ax - P.tx, P.az - P.tz), rN = P.r + 0.3, inY = yawOf(-cb, -sb);
    const T0 = 0.75, T1 = Math.max(0.1, (rA - rN) / WALK_V);
    if (t < T0) { out.x = P.ax; out.y = P.ay; out.z = P.az; out.yaw = yawOf(cb, sb) + Math.PI * ss(0, 1, t / T0); out.mode = 'marche'; out.v = 0.25; out.surf = P.br || 0; return out; }
    t -= T0;
    if (t < T1) { const r = rA + (rN - rA) * (t / T1); out.x = P.tx + cb * r; out.z = P.tz + sb * r; out.y = top(r); out.yaw = inY; out.pitch = -Math.atan((top(r + 0.12) - top(r - 0.12)) / 0.24); out.mode = 'marche'; out.v = WALK_V; out.surf = P.br || 0; return out; }
    t -= T1;
    const yb = top(rN), pb = -Math.atan((top(rN + 0.12) - top(rN - 0.12)) / 0.24), yT = yb - 0.42, dA = wrapA(P.go - P.bo), T2 = 0.85 + 0.25 * Math.abs(dA);
    if (t < T2) { // il s'agrippe au tronc et tourne autour en passant sous la branche
      const k = t / T2, e = ss(0, 1, k), a = P.bo + dA * ss(0.15, 1, k), r = rN + (P.r + 0.01 - rN) * e;
      out.x = P.tx + Math.cos(a) * r; out.z = P.tz + Math.sin(a) * r; out.y = yb + (yT - yb) * ss(0.1, 1, k); out.yaw = yawOf(-Math.cos(a), -Math.sin(a)); out.pitch = pb + (Math.PI / 2 - pb) * ss(0, 0.8, k); out.mode = 'tronc'; out.v = 0.4; out.surf = P.r; out.k = k; return out;
    }
    t -= T2;
    const cg = Math.cos(P.go), sg = Math.sin(P.go), y1 = P.ty + 0.3, T3 = Math.max(0.3, (yT - y1) / TRUNK_V), tw = yawOf(-cg, -sg);
    if (t < T3) { // à reculons, par petites glissades
      const n = Math.max(1, Math.round(T3 / 0.42)), q = t / T3 * n, i = Math.floor(q), k = (i + ss(0.12, 0.95, q - i)) / n;
      out.x = P.tx + cg * (P.r + 0.01); out.z = P.tz + sg * (P.r + 0.01); out.y = yT + (y1 - yT) * k; out.yaw = tw; out.pitch = Math.PI / 2; out.mode = 'tronc'; out.v = TRUNK_V; out.surf = P.r; out.k = 1 + q; return out;
    }
    t -= T3;
    const T4 = 0.55, rG = P.r + 0.36;
    if (t < T4) { const k = t / T4, e = ss(0, 1, k); const r = P.r + 0.01 + (rG - P.r - 0.01) * e; out.x = P.tx + cg * r; out.z = P.tz + sg * r; out.y = y1 + (P.ty - y1) * ss(0, 0.9, k); out.yaw = tw; out.pitch = Math.PI / 2 * (1 - e); out.mode = 'recep'; return out; }
    t -= T4;
    sx = P.tx + cg * rG; sz = P.tz + sg * rG; sy0 = P.ty; yaw0 = tw;
  } else { sx = P.ground.x; sz = P.ground.z; sy0 = P.ground.y ?? P.gy; yaw0 = P.ground.yaw; }
  // au sol : il se tourne, puis trotte vers le point où il commence à se frotter (tangent aux jambes de l'enfant)
  const RUB = 0.25, dx = P.kx - sx, dz = P.kz - sz, d = Math.hypot(dx, dz) || 1e-3, side = P.side || 1;
  const L = Math.sqrt(Math.max(0.0025, d * d - RUB * RUB)), off = Math.asin(Math.min(1, RUB / d)) * side, ca = Math.cos(off), sa = Math.sin(off);
  const ux = (dx * ca - dz * sa) / d, uz = (dx * sa + dz * ca) / d, dir = yawOf(ux, uz), dy = wrapA(dir - yaw0), T5 = Math.abs(dy) / TURN_V, T6 = Math.max(0.15, L / TROT_V);
  if (t < T5) { out.x = sx; out.y = sy0; out.z = sz; out.yaw = yaw0 + dy * ss(0, 1, t / T5); out.mode = 'marche'; out.v = 0.45; return out; }
  t -= T5;
  if (t < T6) { const k = t / T6; out.x = sx + ux * L * k; out.z = sz + uz * L * k; out.y = sy0 + (P.gy - sy0) * k; out.yaw = dir; out.mode = 'trot'; out.v = L / T6; return out; }
  t -= T6;
  // frottement : un tour des jambes, penché contre elles, puis il s'écarte et s'assoit en regardant l'enfant
  const px = sx + ux * L - P.kx, pz = sz + uz * L - P.kz, a0 = Math.atan2(pz, px), spin = (px * uz - pz * ux) >= 0 ? 1 : -1, ARC = 4.3, T7 = ARC * RUB / RUB_V;
  out.y = P.gy;
  if (t < T7) { const a = a0 + spin * ARC * (t / T7); out.x = P.kx + Math.cos(a) * RUB; out.z = P.kz + Math.sin(a) * RUB; out.yaw = yawOf(-Math.sin(a) * spin, Math.cos(a) * spin); out.mode = 'frotte'; out.v = RUB_V; out.roll = 0.16 * spin * Math.min(1, t * 3, (T7 - t) * 3); return out; }
  t -= T7;
  const a1 = a0 + spin * ARC, qx = Math.cos(a1), qz = Math.sin(a1), wx = -Math.sin(a1) * spin, wz = Math.cos(a1) * spin, SIT = 0.42, T8 = SIT / 0.6, y1 = yawOf(wx, wz);
  const gx = P.kx + qx * RUB + (wx * 0.85 + qx * 0.52) * SIT, gz = P.kz + qz * RUB + (wz * 0.85 + qz * 0.52) * SIT, yk = yawOf(P.kx - gx, P.kz - gz);
  if (t < T8) { const k = t / T8; out.x = P.kx + qx * RUB + (gx - P.kx - qx * RUB) * k; out.z = P.kz + qz * RUB + (gz - P.kz - qz * RUB) * k; out.yaw = y1 + wrapA(yawOf(wx * 0.85 + qx * 0.52, wz * 0.85 + qz * 0.52) - y1) * ss(0, 0.4, k); out.mode = 'frotte'; out.v = 0.6; return out; }
  t -= T8;
  const y2 = yawOf(wx * 0.85 + qx * 0.52, wz * 0.85 + qz * 0.52), dk = wrapA(yk - y2), T9 = Math.abs(dk) / TURN_V + 0.05;
  out.x = gx; out.z = gz;
  if (t < T9) { out.yaw = y2 + dk * ss(0, 1, t / T9); out.mode = 'marche'; out.v = 0.4; return out; }
  out.yaw = yk; out.mode = 'assis'; out.end = true;
  return out;
}

// ------------------------------------------------------------------ branche du chat
// Une branche basse partagée, dans le repère de l'arbre (échelle 1, tronc de 5,2 m) : elle part du tronc vers +X, sous le houppier.
const BR = { r0: 0.1, r1: 1.74, y0: 4.2, cat: 1.32 };
export const PERCH = {
  r: BR.cat,
  /** Axe de la branche à la distance r du tronc (échelle 1). */
  axis: (r) => BR.y0 + 0.44 * ss(0, 1.2, r) + 0.035 * Math.max(0, r - 1),
  radius: (r) => 0.088 - 0.022 * r,
  top: (r) => PERCH.axis(r) + PERCH.radius(r),
  /** Bout de la branche, feuilles comprises. */
  end: 1.95,
};
/** Rayon du tronc (échelle 1) à la hauteur y (échelle 1) : cylindre de vegetation.js. */
export const trunkR = (y) => 0.27 - 0.11 * Math.max(0, Math.min(1, y / 5.2));

/** Tableaux de la branche : bois (alpha 0) et quelques feuilles au bout (alpha 1), au format des arbres du monde. */
function branchArrays(leafTint) {
  const pos = [], nor = [], col = [], uv = [], idx = [];
  const tube = (pts, rad, seg) => {
    const base = pos.length / 3;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], t = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...t); for (let k = 0; k < 3; k++) t[k] /= l;
      const h = Math.hypot(t[0], t[2]) || 1, sx = -t[2] / h, sz = t[0] / h, u = [-(t[1] * t[0]) / h, h, -(t[1] * t[2]) / h];
      for (let k = 0; k <= seg; k++) { const q = k / seg * Math.PI * 2, c = Math.cos(q), s = Math.sin(q), nx = sx * c + u[0] * s, ny = u[1] * s, nz = sz * c + u[2] * s; pos.push(pts[i][0] + nx * rad[i], pts[i][1] + ny * rad[i], pts[i][2] + nz * rad[i]); nor.push(nx, ny, nz); col.push(1, 1, 1, 0); uv.push(k / seg * 3, i * 0.4); }
    }
    for (let i = 0; i < pts.length - 1; i++) for (let k = 0; k < seg; k++) { const a = base + i * (seg + 1) + k, c = a + seg + 1; idx.push(a, c, a + 1, a + 1, c, c + 1); }
  };
  const main = [], mr = [];
  for (let i = 0; i <= 12; i++) { const r = BR.r0 + (BR.r1 - BR.r0) * i / 12; main.push([r, PERCH.axis(r), 0]); mr.push((PERCH.radius(r) + (i === 0 ? 0.05 : i === 1 ? 0.012 : 0)) * (i > 10 ? (i > 11 ? 0.35 : 0.8) : 1)); }
  tube(main, mr, 8);
  const twig = (r, dx, dy, dz, r0) => { const y = PERCH.axis(r), p = [], q = []; for (let i = 0; i <= 4; i++) { const t = i / 4; p.push([r + dx * t, y + dy * t * (0.6 + 0.4 * t), dz * t]); q.push(r0 * (1 - 0.75 * t)); } tube(p, q, 5); return p[4]; };
  const tips = [twig(1.52, 0.26, -0.05, 0.27, 0.022), twig(1.6, 0.24, -0.1, -0.24, 0.02), [BR.r1 + 0.1, PERCH.axis(BR.r1) - 0.03, 0], twig(0.55, 0.3, 0.42, -0.35, 0.026)];
  // feuilles : petites palmes de deux triangles pliées sur leur nervure (deux faces), semées au bout des rameaux, loin du chat
  let sd = 5; const rnd = () => { sd = (sd * 16807) % 2147483647; return sd / 2147483647; };
  const leaf = (x, y, z) => {
    const a = rnd() * 6.283, tilt = -0.25 - rnd() * 0.7, L = 0.08 + rnd() * 0.06, W = L * 0.42, dx = Math.cos(a) * Math.cos(tilt), dz = Math.sin(a) * Math.cos(tilt), dy = Math.sin(tilt), sx = -Math.sin(a), sz = Math.cos(a), roll = (rnd() - 0.5) * 0.9;
    const P = [[0, 0, 0], [dx * L * 0.45 + sx * W, dy * L * 0.45 + 0.02 + roll * W, dz * L * 0.45 + sz * W], [dx * L, dy * L, dz * L], [dx * L * 0.45 - sx * W, dy * L * 0.45 + 0.02 - roll * W, dz * L * 0.45 - sz * W]], s = 0.75 + rnd() * 0.5;
    for (const f of [1, -1]) { const base = pos.length / 3; for (const q of P) { pos.push(x + q[0], y + q[1], z + q[2]); nor.push(-dx * 0.3 * f, f, -dz * 0.3 * f); col.push(0.95 * s * leafTint[0], s * leafTint[1], 0.74 * s * leafTint[2], 1); uv.push(0, 0); } if (f > 0) idx.push(base, base + 1, base + 2, base, base + 2, base + 3); else idx.push(base, base + 2, base + 1, base, base + 3, base + 2); }
  };
  for (const [c, n, r, r0] of [[tips[0], 9, 0.13, 1.64], [tips[1], 8, 0.12, 1.68], [tips[2], 5, 0.08, 1.74], [tips[3], 8, 0.12, 0.75]]) for (let i = 0; i < n; i++) {
    const t = Math.sqrt(rnd()), bx = r0 + (c[0] - r0) * t, by = PERCH.axis(r0) + (c[1] - PERCH.axis(r0)) * t, bz = c[2] * t; leaf(bx + (rnd() - 0.5) * r, by + (rnd() - 0.4) * r * 0.7, bz + (rnd() - 0.5) * r);
  }
  return { pos, nor, col, uv, idx };
}

// ------------------------------------------------------------------ pelage (nuanceur : motif lu sur la position au repos)
const FUR_COMMON = `
varying vec3 vRP; varying vec3 vRN; varying float vPart;
uniform vec3 uBase, uDark, uPale, uPatch, uIris; uniform vec4 uCoat; uniform float uPupil, uJaw, uLid;
float mzH(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float mzN(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(mzH(i), mzH(i + vec3(1,0,0)), f.x), mix(mzH(i + vec3(0,1,0)), mzH(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(mzH(i + vec3(0,0,1)), mzH(i + vec3(1,0,1)), f.x), mix(mzH(i + vec3(0,1,1)), mzH(i + vec3(1,1,1)), f.x), f.y), f.z); }
float mzS(float a, float b, float x) { return smoothstep(a, b, x); }
float mzHair; // mèches (relief du pelage), lu aussi par la normale
vec3 mzFur(vec3 p, out float rough) {
  vec3 n = normalize(vRN); float ax = abs(p.x); rough = 0.86;
  float n1 = mzN(p * 34.0), n2 = mzN(p * vec3(15.0, 15.0, 11.0) + 7.0);
  float tail = mzS(0.255, 0.27, p.z) * step(0.24, p.y), head = mzS(-0.215, -0.25, p.z) * mzS(0.345, 0.375, p.y);
  float leg = mzS(0.205, 0.165, p.y) * (1.0 - tail), body = (1.0 - head) * (1.0 - tail) * (1.0 - leg);
  // mèches : bruit étiré dans le sens du poil (le long du corps, vers le bas sur les pattes)
  vec3 hs = mix(vec3(430.0, 430.0, 85.0), vec3(430.0, 95.0, 430.0), leg); hs = mix(hs, vec3(400.0, 260.0, 130.0), head);
  float fw = max(length(fwidth(p)), 1e-6), fine = 1.0 - mzS(0.0016, 0.0055, fw);
  mzHair = fine > 0.01 ? (mzN(p * hs) * 0.65 + mzN(p * hs * 2.1 + 3.1) * 0.35 - 0.5) * fine : 0.0;
  // rayures
  float s1 = sin(6.2832 * (p.z / 0.047 + (p.y - 0.28) * -2.2 + (n2 - 0.5) * 0.75)) + mzHair * 0.4; // flancs
  float th = mix(0.95, 0.1, mzS(0.2, 0.335, p.y)) + (n1 - 0.5) * 0.9; // larges sur le dos, elles s'effilent vers le ventre
  float fl = mzS(th, th + 0.42, s1) * mzS(0.19, 0.24, p.y);
  float dors = mzS(0.021, 0.009, ax + (n1 - 0.5) * 0.008) * step(0.0, n.y) * mzS(-0.19, -0.14, p.z);
  float lg = mzS(0.0, 0.5, sin(6.2832 * (p.y / 0.036 + n2 * 0.5))) * mzS(0.03, 0.06, p.y) * mzS(0.02, 0.05, ax) * 0.8;
  float tl = max(mzS(-0.15, 0.35, sin(6.2832 * (p.z / 0.062))), mzS(0.615, 0.63, p.z));
  float m = mzS(0.1, 0.65, cos(6.2832 * (ax / 0.0205 + 0.5 * mzS(-0.33, -0.27, p.z)))) * mzS(0.452, 0.468, p.y) * mzS(-0.235, -0.3, p.z - (ax * 0.2)); // front : le « M »
  float ck = mzS(0.1, 0.6, sin(6.2832 * ((p.y - 0.4) / 0.0265 + (p.z + 0.3) * 6.0))) * mzS(0.045, 0.055, ax) * mzS(0.47, 0.452, p.y); // joues
  float st = body * max(fl, dors) + leg * lg + tail * tl + head * max(m, ck);
  // zones claires : ventre, poitrail, museau, menton, tour des yeux, bout des pattes
  float muz = 1.0 - mzS(0.026, 0.041, length((p - vec3(0.0, 0.3985, -0.372)) * vec3(0.85, 1.05, 0.8)));
  float chin = head * mzS(0.405, 0.392, p.y) * mzS(-0.3, -0.33, p.z);
  vec3 e = vec3(ax, p.yz) - vec3(${J.eye.join(', ')}); float de = length(e);
  float ringE = (1.0 - mzS(0.021, 0.0285, length(e * vec3(1.15, 0.9, 1.0) + vec3(0.0, 0.0, 0.0)))) * head * (0.35 + 0.65 * mzS(0.004, 0.012, abs(e.y)));
  float belly = body * mzS(-0.15, -0.75, n.y) * mzS(0.27, 0.225, p.y);
  float bib = (1.0 - head) * (1.0 - tail) * mzS(-0.1, -0.7, n.z + 0.35 * n.y) * mzS(-0.13, -0.17, p.z) * mzS(0.055, 0.03, ax) * mzS(0.17, 0.21, p.y);
  float inleg = leg * mzS(0.044, 0.03, ax) * 0.5;
  float sock = (1.0 - tail) * mzS(0.055, 0.03, p.y + (n1 - 0.5) * 0.02);
  vec3 c = mix(uBase, uBase * 1.22, mzS(0.3, 0.8, n2) * 0.4);
  c = mix(c, uBase * 0.8, body * mzS(0.3, 1.0, n.y) * 0.35);   // dos un peu plus soutenu
  c = mix(c, uDark, clamp(st, 0.0, 1.0) * uCoat.x);
  float pale = clamp(max(max(max(belly, bib * 0.85), max(muz, chin)), max(ringE * 0.5, max(sock * 0.9, inleg))), 0.0, 1.0);
  c = mix(c, uPale, pale * uCoat.w);
  // pie (noir et blanc) et tricolore : grandes plages nettes
  float blaze = head * mzS(-0.31, -0.34, p.z) * mzS(0.0, 0.006, 0.008 + (0.452 - p.y) * 0.62 - ax);
  float wh = max(max(blaze, max(muz, chin)), max(mzS(0.35, 0.6, bib + belly), (1.0 - tail) * mzS(0.0, 0.012, (p.z < 0.0 ? 0.075 : 0.1) + (n2 - 0.5) * 0.05 - p.y)));
  if (uCoat.z > 0.5) {
    float a = mzN(p * vec3(13.0, 13.0, 12.0) + vec3(1.7 * sign(p.x + 1e-4), 3.0, 9.4)), b = mzN(p * vec3(12.0, 12.0, 11.0) + vec3(5.0 - sign(p.x + 1e-4), 13.0, 2.0));
    a += (n1 - 0.5) * 0.12; b += (n1 - 0.5) * 0.12;
    vec3 q = uPale; q = mix(q, uBase * mix(1.0, 0.72, st * 0.7), mzS(0.47, 0.5, a)); q = mix(q, uPatch, mzS(0.5, 0.53, b)); q = mix(q, uBase, tail * mzS(0.4, 0.43, a)); c = mix(q, uPale, wh);
  } else c = mix(c, uPale, wh * uCoat.y);
  // tour de l'œil et commissure foncés, doigts marqués, séparation des babines
  c *= mix(1.0, 0.16, 0.6 * (1.0 - 0.9 * uLid) * (1.0 - mzS(0.0172, 0.0186, de)) * head);
  float mouth = head * mzS(-0.362, -0.37, p.z) * (mzS(0.0022, 0.0008, ax) * mzS(0.416, 0.41, p.y) + 0.0);
  c *= 1.0 - 0.6 * mouth;
  c = mix(c, vec3(0.16, 0.03, 0.035), mzS(0.05, 0.3, uJaw) * head * mzS(0.3955, 0.3925, p.y) * mzS(-0.328, -0.338, p.z) * mzS(-0.378, -0.373, p.z) * mzS(0.0165, 0.013, ax));  // palais (caché tant que la gueule est fermée)
  float toe = p.y < 0.03 ? mzS(0.0016, 0.0006, abs(abs(ax - (p.z < 0.0 ? 0.048 : 0.052)) - 0.0085)) * mzS(p.z < 0.0 ? -0.142 : 0.17, p.z < 0.0 ? -0.152 : 0.16, p.z) * mzS(0.006, 0.012, p.y) : 0.0;
  c *= 1.0 - 0.55 * toe * (1.0 - mzS(0.002, 0.005, fw));
  return c * (1.0 + mzHair * 0.42);
}
vec3 mzSkin(out float rough, out vec3 glow) {
  glow = vec3(0.0); vec3 p = vRP;
  if (vPart < 0.5 || (vPart > 7.5 && vPart < 8.5)) return mzFur(p, rough);
  if (vPart > 8.5) { rough = 0.3; return vec3(0.93, 0.9, 0.82); }
  if (vPart > 6.5) { rough = 0.7; return vec3(0.17, 0.03, 0.035); }
  if (vPart < 1.5) { // œil : iris, pupille en amande, reflet
    float s = p.x < 0.0 ? -1.0 : 1.0; vec3 d = (vec3(abs(p.x), p.yz) - vec3(${J.eye.join(', ')})) / ${EYE_R.toFixed(4)};
    vec2 q = vec2(d.x * 0.97 - (-d.z) * 0.24, d.y); float r = length(q); rough = 0.12;
    float fib = mzN(vec3(atan(q.y, q.x) * 7.0, r * 3.0, 1.0));
    vec2 al = vec2(q.x * 0.968 + q.y * 0.25, q.y * 0.968 - q.x * 0.25); float open = 0.8 * (1.0 - al.x * al.x * 0.98) * (al.y > 0.0 ? 0.92 : 0.86) - abs(al.y) - uLid * 1.1; // fente en amande, coin externe relevé
    vec3 c = mix(uIris * (0.75 + 0.5 * fib), uIris * vec3(1.35, 1.3, 0.8), mzS(0.75, 0.3, r)); c *= mix(1.0, 0.3, mzS(0.72, 0.92, r));
    float pu = length(q / vec2(mix(0.17, 0.52, uPupil), 0.62)); c = mix(vec3(0.004), c, mzS(0.85, 1.05, pu));
    vec2 h = vec2(q.x * s, q.y) - vec2(-0.3, 0.36); float hi = 1.0 - mzS(0.13, 0.22, length(h)); hi = max(hi, 0.6 * (1.0 - mzS(0.06, 0.12, length(vec2(q.x * s, q.y) - vec2(0.32, -0.34)))));
    c *= 1.0 - 0.45 * mzS(0.25, 0.75, al.y); // ombre de la paupière
    float in_ = mzS(0.0, 0.07, open); if (in_ < 0.99) rough = mix(0.7, rough, in_);
    glow = (c * 0.2 + vec3(0.85) * hi * 0.6) * in_; return mix(mix(mix(uBase, uPale, 0.3) * 0.75, vec3(0.016, 0.011, 0.01), mzS(-0.24, -0.1, open) * (1.0 - uLid)), mix(c, vec3(0.95), hi), in_);
  }
  if (vPart < 2.5) { rough = 0.42; vec3 c = mix(vec3(0.62, 0.23, 0.2), vec3(0.09, 0.05, 0.05), uCoat.y); return c * (1.0 - 0.6 * mzS(0.0016, 0.0005, abs(p.x)) * step(p.y, 0.4155)); }
  if (vPart < 3.5) { rough = 0.8; float v = (p.y - 0.455) / 0.068; float ed = abs(abs(p.x) - 0.046 - v * 0.015) / max(0.004, 0.032 * pow(max(0.0, 1.0 - v), 0.62)); vec3 fur; float r2; fur = mix(uBase, uPale, 0.55);
    vec3 c = mix(vec3(0.62, 0.27, 0.23), vec3(0.4, 0.15, 0.13), mzS(0.5, 0.05, v)); return mix(c, fur, clamp(mzS(0.55, 0.95, ed) + mzS(0.32, 0.05, v) * mzS(0.35, 0.65, mzN(p * vec3(500.0, 60.0, 300.0))), 0.0, 1.0)); }
  if (vPart < 4.5) { rough = 0.5; glow = vec3(0.12); return vec3(0.92); }
  if (vPart > 5.5) { // paupière : le pelage voisin (lu un peu hors de l'orbite), et la ligne des cils au bord
    vec3 e = vec3(p.x < 0.0 ? -${J.eye[0]} : ${J.eye[0]}, ${J.eye[1]}, ${J.eye[2]}); vec3 c = mzFur(e + (p - e) * 1.42, rough); return mix(vec3(0.02, 0.014, 0.012), c, mzS(0.0016, 0.0034, p.y - e.y)); }
  rough = 0.45; return vec3(0.62, 0.24, 0.24) * (1.0 - 0.35 * mzS(0.0016, 0.0004, abs(p.x)));
}`;

const COAT = {
  roux: { base: '#cf7a30', dark: '#8a3c12', pale: '#f6e3c8', patch: '#201a18', iris: '#c98a16', coat: [0.78, 0, 0, 1] },
  gris: { base: '#8f8474', dark: '#332c26', pale: '#efe8dc', patch: '#201a18', iris: '#7fae2c', coat: [0.8, 0, 0, 0.85] },
  pie: { base: '#373230', dark: '#1d1a19', pale: '#f7f4ee', patch: '#201a18', iris: '#8fbf3a', coat: [0.25, 1, 0, 0] },
  tricolore: { base: '#d0752c', dark: '#8a3c12', pale: '#f8f3e9', patch: '#26201e', iris: '#c9a21a', coat: [0.6, 0, 1, 0] },
};
/** Robe d'un événement : stable pour un même identifiant et un même lieu. */
export const coatOf = (id, x = 0, z = 0) => { let h = 2166136261; for (const c of `${id}|${Math.round(x)}|${Math.round(z)}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return COATS[((h ^ (h >>> 15)) >>> 0) % COATS.length]; };

// ------------------------------------------------------------------ le chat en jeu
/** Matériaux et géométries partagés. opts : { low (qualité basse), renderer, treeMat (matériau des arbres du monde) }. */
export function createCatKit(THREE, opts = {}) {
  const low = !!opts.low, S = { mats: {}, near: null, far: null, branch: null, branchMat: null, inv: null };
  const LOD = low ? 9 : 24;
  const boneInv = () => S.inv || (S.inv = Array.from({ length: BONES }, (_, i) => new THREE.Matrix4().makeTranslation(-REST[i * 3], -REST[i * 3 + 1], -REST[i * 3 + 2])));
  function geometry(far) {
    const k = far ? 'far' : 'near';
    if (S[k]) return S[k];
    const a = buildCatGeometry(far), g = new THREE.BufferGeometry(), A = (n, arr, s) => g.setAttribute(n, new THREE.BufferAttribute(arr, s));
    A('position', a.position, 3); A('normal', a.normal, 3); A('part', a.part, 1); A('skinIndex', a.skinIndex, 4); A('skinWeight', a.skinWeight, 4);
    g.setIndex(new THREE.BufferAttribute(a.index, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.25, 0.1), 0.95);
    return (S[k] = g);
  }
  function material(coat) {
    if (S.mats[coat]) return S.mats[coat];
    const c = COAT[coat] || COAT.roux, m = new THREE.MeshStandardMaterial({ roughness: 0.86, metalness: 0 });
    const U = { uBase: { value: new THREE.Color(c.base) }, uDark: { value: new THREE.Color(c.dark) }, uPale: { value: new THREE.Color(c.pale) }, uPatch: { value: new THREE.Color(c.patch) }, uIris: { value: new THREE.Color(c.iris) }, uCoat: { value: new THREE.Vector4(...c.coat) }, uPupil: { value: 0.6 }, uJaw: { value: 0 }, uLid: { value: 0 } };
    m.userData.u = U; m.name = 'chat:' + coat;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float part;\nvarying vec3 vRP; varying vec3 vRN; varying float vPart;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRP = position; vRN = normal; vPart = part;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + FUR_COMMON)
        .replace('#include <color_fragment>', 'float mzRough; vec3 mzGlow; diffuseColor.rgb = mzSkin(mzRough, mzGlow);')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mzRough;')
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
if (vPart < 0.5) {
  ${low ? '' : `vec3 gx = dFdx(-vViewPosition), gy = dFdy(-vViewPosition), r1 = cross(gy, normal), r2 = cross(normal, gx); float det = dot(gx, r1);
  vec3 grd = sign(det) * (dFdx(mzHair) * r1 + dFdy(mzHair) * r2) * 0.0011; vec3 nn = abs(det) * normal - grd; if (dot(nn, nn) > 1e-18) normal = normalize(nn);`}
  float fz = 1.0 - max(0.0, dot(normal, normalize(vViewPosition))); diffuseColor.rgb *= 1.0 + 0.55 * fz * fz; // duvet : le bord du pelage accroche la lumière
}`)
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += mzGlow;');
    };
    m.customProgramCacheKey = () => 'mz-chat' + (low ? '-b' : '');
    return (S.mats[coat] = m);
  }

  /** Branche posée sur un arbre : tr { x, y, z, scale }, az : azimut (direction (cos, sin) dans le plan x, z). */
  function perch(tr, az, treeMat, tint) {
    if (!S.branch) {
      const a = branchArrays(tint || [0.115, 0.185, 0.06]), g = new THREE.BufferGeometry(), A = (n, arr, s) => g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(arr), s));
      A('position', a.pos, 3); A('normal', a.nor, 3); A('color', a.col, 4); A('uv', a.uv, 2); g.setIndex(a.idx); g.computeBoundingSphere(); S.branch = g;
      S.branchMat = treeMat || new THREE.MeshStandardMaterial({ color: '#5a4c3b', roughness: 0.9 });
    }
    // une seule instance, blanche : même programme que les arbres du monde (InstancedMesh), rien à compiler à l'apparition
    const m = new THREE.InstancedMesh(S.branch, S.branchMat, 1);
    m.setMatrixAt(0, m.matrix.identity()); m.setColorAt(0, new THREE.Color(1, 1, 1));
    m.name = 'evenement:branche'; m.castShadow = !low; m.receiveShadow = true;
    m.position.set(tr.x, tr.y, tr.z); m.rotation.y = -az; m.scale.setScalar(tr.scale);
    return m;
  }

  // brouillons (aucune allocation par image)
  const Q = () => new THREE.Quaternion(), V = () => new THREE.Vector3(), AX = new THREE.Vector3(1, 0, 0), AY = new THREE.Vector3(0, 1, 0), AZ = new THREE.Vector3(0, 0, 1);
  const q1 = Q(), q2 = Q(), q3 = Q(), qP = Q(), qS = Q(), qC = Q(), qN = Q(), qH = Q(), qA = Q(), qB = Q(), v1 = V(), v2 = V(), v3 = V(), pP = V(), pS = V(), pC = V(), pH = V(), foot = { x: 0, y: 0, z: 0, p: 0 };
  const L2 = (a, b) => Math.hypot(a[1] - b[1], a[2] - b[2]), ang = (a, b) => Math.atan2(-(b[2] - a[2]), -(b[1] - a[1]));
  const LF = { l1: L2(J.sh, J.el), l2: L2(J.el, J.wr), a1: ang(J.sh, J.el), a2: ang(J.el, J.wr), sg: -1 };
  const LH = { l1: L2(J.hip, J.kn), l2: L2(J.kn, J.hk), a1: ang(J.hip, J.kn), a2: ang(J.kn, J.hk), sg: 1 };
  const off = (i, o) => o.set(REST[i * 3] - REST[PARENT[i] * 3], REST[i * 3 + 1] - REST[PARENT[i] * 3 + 1], REST[i * 3 + 2] - REST[PARENT[i] * 3 + 2]);

  function make(coat = 'roux') {
    const group = new THREE.Group(); group.name = 'evenement:chat'; group.rotation.order = 'YXZ';
    const bones = Array.from({ length: BONES }, () => new THREE.Bone());
    for (let i = 0; i < BONES; i++) { if (PARENT[i] < 0) { group.add(bones[i]); bones[i].position.fromArray(REST, 0); } else { bones[PARENT[i]].add(bones[i]); off(i, bones[i].position); } }
    const skeleton = new THREE.Skeleton(bones, boneInv()), mat = material(coat), U = mat.userData.u;
    const mesh = (far) => { const m = new THREE.SkinnedMesh(geometry(far), mat); m.bind(skeleton, new THREE.Matrix4()); m.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.25, 0.1), 1.0); m.castShadow = !low && !far; m.receiveShadow = !low; m.name = far ? 'chat:loin' : 'chat:pres'; group.add(m); return m; };
    const near = mesh(false), far = mesh(true); far.visible = false;
    const cur = Float32Array.from(POSES.tapi), tgt = new Float32Array(POSE_N), f = { z: 0, y: 0, p: 0 };
    let mode = 'tapi', t = Math.random() * 10, ph = 0, meowT = 0, blinkT = 1 + Math.random() * 3, earT = 2, earK = 0, earS = 1, lookY = 0, lookP = 0, gaze = 0, gazeT = 0, tapT = 0;

    /** Patte : pied visé (repère du chat) -> os b (racine), b+1, b+2. par : repère du parent (qPar, posé en pPar). */
    function limb(I, b, side, qPar, pPar, x, y, z, p, m, hind) {
      const root = hind ? J.hip : J.sh, par = hind ? J.pelvis : J.chest;
      // cible du poignet (ou du jarret) dans le repère du chat
      qA.setFromAxisAngle(AX, p);
      if (hind) { v1.set(0, J.toe[1], 0).applyQuaternion(qA); qB.setFromAxisAngle(AX, m); v2.set(side * (J.hk[0] - J.toe[0]), J.hk[1] - J.toe[1], J.hk[2] - J.toe[2]).applyQuaternion(qB); v1.add(v2); } else v1.set(0, J.wr[1], 0).applyQuaternion(qA);
      v1.x += x; v1.y += y + (p < 0 ? -Math.sin(p) * (hind ? 0.024 : 0.048) : Math.sin(p) * 0.012); v1.z += z;
      // -> repère du parent, depuis l'épaule (ou la hanche)
      q3.copy(qPar).invert(); v1.sub(pPar).applyQuaternion(q3); v2.set(side * (root[0] - par[0]), root[1] - par[1], root[2] - par[2]);
      if (!hind) { const r = v1.z - v2.z; v2.z += Math.max(-0.02, Math.min(0.02, r * 0.16)); v2.y -= Math.max(-0.012, Math.min(0.012, Math.abs(r) * 0.05)); } // l'omoplate accompagne la foulée
      bones[b].position.copy(v2); v1.sub(v2);
      const ab = Math.atan2(v1.x - side * (hind ? J.hk[0] - J.hip[0] : J.wr[0] - J.sh[0]), -Math.min(-0.03, v1.y)); // écartement
      q1.setFromAxisAngle(AZ, ab); v3.copy(v1).applyQuaternion(q2.copy(q1).invert());
      const lo = Math.abs(I.l1 - I.l2) + 0.004, hi = I.l1 + I.l2 - 0.002, D = Math.max(lo, Math.min(hi, Math.hypot(v3.y, v3.z))), aT = Math.atan2(-v3.z, -v3.y);
      const be = Math.acos(Math.max(-1, Math.min(1, (I.l1 * I.l1 + D * D - I.l2 * I.l2) / (2 * I.l1 * D)))), a1 = aT + I.sg * be;
      const ey = -Math.cos(a1) * I.l1, ez = -Math.sin(a1) * I.l1, ty = -Math.cos(aT) * D, tz = -Math.sin(aT) * D, a2 = Math.atan2(-(tz - ez), -(ty - ey));
      const r1 = a1 - I.a1, r2 = a2 - I.a2;
      bones[b].quaternion.setFromAxisAngle(AX, r1).premultiply(q1);
      bones[b + 1].quaternion.setFromAxisAngle(AX, r2 - r1);
      // extrémités : orientation voulue dans le repère du chat
      q2.copy(qPar).multiply(bones[b].quaternion).multiply(bones[b + 1].quaternion).invert();
      if (hind) { bones[b + 2].quaternion.copy(q2).multiply(qB); q2.copy(qB).invert(); bones[b + 3].quaternion.copy(q2).multiply(qA); } else bones[b + 2].quaternion.copy(q2).multiply(qA);
    }
    function solve() {
      const c = cur, br = 1 + Math.sin(t * 2.3) * 0.012;
      pP.set(0, c[G.py] + Math.sin(t * 2.3) * 0.0012, c[G.pz]);
      qP.setFromAxisAngle(AX, c[G.pp]).multiply(q1.setFromAxisAngle(AZ, c[G.sr] * 0.6)).premultiply(q2.setFromAxisAngle(AY, -c[G.sy] * 0.5));
      bones[B.pelvis].position.copy(pP); bones[B.pelvis].quaternion.copy(qP);
      const chain = (i, qPar, pPar, qOut, pOut) => { pOut.copy(off(i, v1)).applyQuaternion(qPar).add(pPar); qOut.copy(qPar).multiply(bones[i].quaternion); };
      bones[B.spine].quaternion.setFromAxisAngle(AX, c[G.sp]).multiply(q1.setFromAxisAngle(AY, c[G.sy] * 0.5)); chain(B.spine, qP, pP, qS, pS);
      bones[B.chest].quaternion.setFromAxisAngle(AX, c[G.cp]).multiply(q1.setFromAxisAngle(AY, c[G.sy] * 0.5)); chain(B.chest, qS, pS, qC, pC);
      bones[B.spine].scale.set(br, br, 1);
      bones[B.chest].scale.set(1 / br, 1 / br, 1);
      bones[B.neck].quaternion.setFromAxisAngle(AY, c[G.ny] + c[G.hy] * 0.35).multiply(q1.setFromAxisAngle(AX, c[G.np])); chain(B.neck, qC, pC, qN, pH);
      // tête : tangage absolu (le regard reste stable quand le corps bouge)
      qH.setFromAxisAngle(AY, c[G.hy] + c[G.ny]).multiply(q1.setFromAxisAngle(AX, c[G.hp])).multiply(q2.setFromAxisAngle(AZ, c[G.hr]));
      bones[B.head].quaternion.copy(q3.copy(qN).invert()).multiply(qH);
      bones[B.head].scale.setScalar(1.06);
      bones[B.jaw].rotation.x = -c[G.jaw] * 0.44;
      for (let s = -1; s <= 1; s += 2) { const e = bones[s < 0 ? B.earL : B.earR], tw = earK * (s === earS ? 1 : 0); e.rotation.set(c[G.ear] * 0.55 + tw * 0.25, -s * (c[G.ear] * 0.5 + tw * 0.5), -s * (c[G.earo] * 0.6 + c[G.ear] * 0.25)); }
      const lid = Math.min(1, c[G.lid]);
      bones[B.lidL].rotation.x = bones[B.lidR].rotation.x = 0.75 - lid * 1.12;
      bones[B.lidL].scale.setScalar(lid < 0.03 ? 0.9 : 1); bones[B.lidR].scale.setScalar(lid < 0.03 ? 0.9 : 1);
      limb(LF, B.fl, -1, qC, pC, c[G.flx], c[G.fly], c[G.flz], c[G.flp], 0, false);
      limb(LF, B.fr, 1, qC, pC, c[G.frx], c[G.fry], c[G.frz], c[G.frp], 0, false);
      limb(LH, B.hl, -1, qP, pP, c[G.hlx], c[G.hly], c[G.hlz], c[G.hlp], c[G.hlm], true);
      limb(LH, B.hr, 1, qP, pP, c[G.hrx], c[G.hry], c[G.hrz], c[G.hrp], c[G.hrm], true);
      // queue : première vertèbre orientée dans le repère du chat, les autres s'enroulent
      bones[B.tail].quaternion.copy(q3.copy(qP).invert()).multiply(q1.setFromAxisAngle(AY, c[G.ty])).multiply(q2.setFromAxisAngle(AX, -c[G.t0]));
      for (let i = 1; i < TAIL_N; i++) bones[B.tail + i].quaternion.setFromAxisAngle(AX, -(i < 3 ? c[G.t1] : c[G.t2])).multiply(q1.setFromAxisAngle(AY, c[G.tw]));
    }

    /** Pieds d'une allure à la vitesse v : appuis fixes au sol (la phase avance avec la distance parcourue). */
    function gait(v, dt, lift, surf) {
      const st = strideOf(v), du = dutyOf(v), stance = st * du; ph += v * dt / st;
      const put = (k, pf, z0, x) => { footCycle(ph + pf, du, stance, f); tgt[G[k + 'z']] = z0 + f.z; tgt[G[k + 'y']] = f.y * lift; tgt[G[k + 'p']] = f.p; if (surf) { tgt[G[k + 'x']] = x; tgt[G[k + 'y']] += Math.sqrt(Math.max(0, surf * surf - x * x)) - surf; } };
      put('hl', GAIT.hl, 0.175, -0.034); put('fr', GAIT.fr, -0.125, 0.03); put('hr', GAIT.hr, 0.175, 0.034); put('fl', GAIT.fl, -0.125, -0.03);
      const hm = (k) => { const z = tgt[G[k + 'z']] - 0.175; tgt[G[k + 'm']] = 0.1 - z * 1.6 + (tgt[G[k + 'y']] > 0.002 ? 0.35 : 0); };
      hm('hl'); hm('hr');
      const w = ph * Math.PI * 2, a = Math.min(1, v / 1.2);
      tgt[G.py] += Math.cos(w * 2) * 0.006 * a; tgt[G.pp] += Math.sin(w * 2 + 0.6) * 0.03 * a; tgt[G.sy] = Math.sin(w) * 0.09; tgt[G.sr] = Math.sin(w) * 0.05; tgt[G.cp] -= Math.sin(w * 2 + 0.6) * 0.03 * a;
    }

    const api = {
      group, coat, bones, near, far, get mode() { return mode; },
      /** Nouvelle allure : tapi (sur la branche), assis, marche, trot, frotte, tronc, elan, vol, recep, debout. */
      set(m) { if (m !== mode) { mode = m; tapT = 0; } },
      /** Miaulement : la gueule s'ouvre un instant (à appeler avec la bulle). */
      meow() { meowT = 0.95; },
      /** Regard : lacet et tangage voulus de la tête (ajoutés à la pose). */
      look(yaw, pitch) { lookY = Math.max(-1.1, Math.min(1.1, yaw)); lookP = pitch; },
      /** Une image. o : { v (m/s), surf (rayon de la branche ou du tronc sous les pattes), k (avancée sur le tronc), roll, snap, dist (m, caméra), night (0..1) }. */
      step(dt, o = {}) {
        const d = o.dist || 0, useFar = d > (near.visible ? LOD * 1.08 : LOD);
        near.visible = !useFar; far.visible = useFar;
        t += dt; tapT += dt;
        const P = POSES[mode === 'marche' ? 'trot' : mode] || POSES.debout;
        tgt.set(P);
        const surf = o.surf || 0, v = o.v || 0;
        if (mode === 'trot') gait(v, dt, 0.05, surf);
        else if (mode === 'marche') { gait(v, dt, 0.038, surf); if (surf) { tgt[G.py] -= 0.035; tgt[G.hp] = -0.35; tgt[G.np] = -0.3; tgt[G.t0] = -0.1; tgt[G.ear] = 0.35; } }
        else if (mode === 'frotte') { gait(v, dt, 0.03, 0); tgt[G.hr] = (o.roll || 0) * 2.6; tgt[G.t0] += Math.sin(t * 2.6) * 0.1; tgt[G.ty] = Math.sin(t * 2.1) * 0.22; }
        else if (mode === 'tronc') {
          // il descend une patte après l'autre : les pieds restent plantés pendant que le corps glisse, puis se reprennent
          const k = o.k || 0, R = surf || 0.2, grip = (key, pf, x) => { const u = k + pf - Math.floor(k + pf), up = u > 0.62 ? Math.sin((u - 0.62) / 0.38 * Math.PI) : 0; tgt[G[key + 'z']] += (u < 0.62 ? u / 0.62 - 0.5 : 0.5 - ss(0.62, 1, u)) * -0.11; tgt[G[key + 'x']] = x; tgt[G[key + 'y']] = Math.sqrt(Math.max(0.0004, R * R - x * x)) - R + up * 0.035; };
          const X = Math.min(0.105, R * 0.62); grip('fl', 0, -X); grip('fr', 0.5, X); grip('hl', 0.5, -X); grip('hr', 0, X);
           tgt[G.sy] = Math.sin(k * 6.2832) * 0.1; tgt[G.t0] += Math.sin(t * 3) * 0.12;
          tgt[G.ny] = 0.35 * Math.sin(t * 0.9); tgt[G.hy] = 0.45 * Math.sin(t * 0.9);
        }
        else if (mode === 'tapi') {
          if (surf) for (const [k, x] of [['fl', -0.03], ['fr', 0.03], ['hl', -0.036], ['hr', 0.036]]) { tgt[G[k + 'x']] = x; tgt[G[k + 'y']] = Math.sqrt(Math.max(0, surf * surf - x * x)) - surf; }
          if ((gazeT -= dt) <= 0) { gazeT = 1.2 + Math.random() * 2.6; gaze = (Math.random() - 0.5) * 1.5; }
          tgt[G.hy] = gaze; tgt[G.hp] += -0.12 * Math.abs(gaze); tgt[G.t2] += Math.sin(t * 2.4) * 0.16; tgt[G.tw] = Math.sin(t * 1.7) * 0.13; tgt[G.ty] = 0.25;
          tgt[G.py] += Math.sin(t * 9) * 0.0008; // il tremble un peu
        }
        else if (mode === 'assis') {
          tgt[G.tw] += Math.sin(t * 1.5) * 0.05; tgt[G.t2] += Math.max(0, Math.sin(t * 1.5)) * 0.1; // le bout de la queue bat
          tgt[G.hy] = lookY; tgt[G.hp] += lookP; tgt[G.np] += lookP * 0.2; tgt[G.hr] = Math.sin(t * 0.55) * 0.07;
        }
        if (mode !== 'assis' && mode !== 'tapi') tgt[G.hy] += lookY * 0.0;
        // miaou : gueule grande ouverte, tête levée ; clignement ; oreille qui tressaille
        if (meowT > 0) { meowT -= dt; const m = Math.sin(Math.PI * Math.min(1, Math.max(0, meowT / 0.95))); tgt[G.jaw] = Math.min(1, m * 1.5); tgt[G.hp] += m * 0.28; tgt[G.lid] += m * 0.3; }
        if ((blinkT -= dt) <= 0) blinkT = 2 + Math.random() * 3.5;
        if ((earT -= dt) <= 0) { earT = 1.5 + Math.random() * 3; earS = Math.random() < 0.5 ? -1 : 1; }
        earK = Math.max(0, Math.sin(Math.min(1, Math.max(0, (0.35 - earT) / 0.35)) * Math.PI));
        // fondu : rapide pour les allures (les appuis doivent suivre), plus doux pour les poses
        const legs = mode === 'trot' || mode === 'marche' || mode === 'frotte' || mode === 'tronc', rate = mode === 'vol' || mode === 'recep' || mode === 'elan' ? 15 : 7;
        const kb = o.snap ? 1 : 1 - Math.exp(-rate * dt), kl = o.snap ? 1 : legs ? Math.min(1, Math.max(1 - Math.exp(-16 * dt), tapT * 3.5)) : 1 - Math.exp(-(rate + 3) * dt);
        for (let i = 0; i < POSE_N; i++) cur[i] += (tgt[i] - cur[i]) * (i >= G.flx && i <= G.hrm ? kl : i === G.jaw ? Math.min(1, dt * 22) || kb : kb);
        const bl = Math.max(0, 1 - Math.abs(blinkT - 0.09) / 0.09), keep = cur[G.lid];
        cur[G.lid] = Math.max(keep, bl);
        solve();
        const wide = mode === 'tapi' || mode === 'tronc' || mode === 'vol' || mode === 'elan' ? 0.75 : 0.25; // pupilles : grandes quand il a peur, ou la nuit
        U.uJaw.value = cur[G.jaw]; U.uLid.value = ss(0.7, 1, cur[G.lid]); U.uPupil.value += (Math.max(wide, (o.night || 0) * 0.95) - U.uPupil.value) * Math.min(1, dt * 3);
        cur[G.lid] = keep;
      },
      get cur() { return cur; },
      dispose() { group.removeFromParent(); skeleton.dispose(); },
    };
    api.step(0, { snap: true });
    return api;
  }
  return {
    make, perch, geometry, material,
    /** Construit d'avance une partie (0 : détail proche, 1 : détail lointain) : à étaler sur deux images. Rend false quand tout est prêt. */
    prepare() { if (!S.near) { geometry(false); return true; } if (!S.far) { geometry(true); return true; } return false; },
    dispose() { S.near?.dispose(); S.far?.dispose(); S.branch?.dispose(); for (const k in S.mats) S.mats[k].dispose(); if (!opts.treeMat) S.branchMat?.dispose(); },
  };
}
