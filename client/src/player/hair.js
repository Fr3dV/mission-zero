// Coiffures : neuf familles (look.hair) × quatre coupes (look.cut). Chaque coupe assemble des nappes de mèches et des mèches
// posées par-dessus (outils : hairkit.js), taillées une fois puis gardées en cache ; barbe, chapeaux et lunettes : headgear.js.
import { boundedCache } from './parts.js';
import { TILE, COL } from './rig.js';
import { HairKit, at, smooth, lerp } from './hairkit.js';
import { buildGear, HAT_Y } from './headgear.js';

// ------------------------------------------------------------------------------------------------ implantation
const line = (tab) => (deg) => { let d = Math.abs(deg) % 360; if (d > 180) d = 360 - d; let i = 0; while (i < tab.length - 2 && tab[i + 1][0] < d) i++; const a = tab[i], b = tab[i + 1], t = (d - a[0]) / (b[0] - a[0]); return a[1] + (b[1] - a[1]) * t * t * (3 - 2 * t); };
const NAPE = [[92, 1.694], [104, 1.698], [115, 1.684], [125, 1.655], [137, 1.63], [156, 1.613], [180, 1.608]];
const HL = {
  ras: line([[0, 1.7335], [16, 1.735], [29, 1.7385], [39, 1.7375], [47, 1.727], [53, 1.711], [59, 1.7], [64, 1.691], [68, 1.676], [72, 1.655], [78, 1.647], [84, 1.651], [89, 1.664], ...NAPE]), // golfes des tempes, puis patte devant l'oreille
  m: line([[0, 1.74], [18, 1.739], [34, 1.734], [48, 1.717], [58, 1.697], [66, 1.673], [73, 1.651], [81, 1.646], [87, 1.66], ...NAPE]),
  f: line([[0, 1.742], [22, 1.739], [40, 1.729], [54, 1.707], [64, 1.682], [72, 1.661], [80, 1.656], [87, 1.668], ...NAPE]),
  recul: line([[0, 1.748], [14, 1.75], [30, 1.757], [44, 1.744], [55, 1.712], [66, 1.676], [73, 1.653], [81, 1.648], [87, 1.66], ...NAPE]),
};
const DENSE = [0, 13, 25, 35, 43, 50, 56, 62, 68, 73, 78, 83, 88, 93, 99, 107, 116, 125, 135, 146, 158, 169]; for (let i = DENSE.length - 1; i > 0; i--) DENSE.push(360 - DENSE[i]); DENSE.push(360); // colonnes serrées aux tempes et autour des oreilles
const ROUGH = [0, 26, 48, 60, 70, 80, 92, 110, 140, 180, 220, 250, 268, 280, 290, 300, 312, 334, 360]; // les mêmes, de loin
const RING = [58, 66, 74, 82, 91, 101, 112, 124, 140, 160, 180, 200, 220, 236, 248, 259, 269, 278, 286, 294, 302];
const LOOP = [-180, -156, -134, -116, -102, -90, -80, -70, -60, -48, -34, -17, 0, 17, 34, 48, 60, 70, 80, 90, 102, 116, 134, 156, 180];

// ------------------------------------------------------------------------------------------------ pièces communes
const ROOTS = [COL.HAIR, COL.HAIR, COL.HAIR, COL.HAIR2]; // le bord bas s'éclaircit : implantation fondue
/** Tour de tête court : tempes, dessus des oreilles, nuque. th = épaisseurs (mm) du haut vers le bas. */
function band(K, hl, th, o = {}) {
  const top = o.top ?? 1.75, F = [0, 0.34, 0.7, 1], ring = o.ring || RING;
  K.net(F.map((f, k) => ring.map((d) => { const e = d + (o.slant || 0) * (d < 180 ? 1 : -1) * f * Math.sin(Math.PI * Math.min(1, Math.max(0, (Math.abs(d - 180) < 122 ? 122 - Math.abs(d - 180) : 0) / 60))) ; return at(e, lerp(top, hl(e), f), th[k]); })), { clumps: o.clumps ?? 13, nf: o.nf || 5, amp: o.amp ?? 0.3, edge: o.edge ?? 0.76, na: 10, cols: K.q ? ROOTS : null, sides: true, ...o.net });
}
/** Dessus de la tête, en un tapis carré (aucun pôle) : th(p, z) de −1 à 1 ; flow : 'side' | 'back' | 'fwd'. */
function rug(K, th, flow, o = {}) {
  const ps = o.ps || [-1, -0.5, 0, 0.5, 1], qs = o.qs || [-1, -0.72, -0.25, 0.35, 1], ex = o.ex ?? 1.3, ez = o.ez ?? 1.46, pt = (p, z) => [p * ex * (1 - 0.1 * z * z), 1, (z < 0 ? ez : ez * 0.92) * z * (1 - 0.06 * p * p), th(p, z)];
  let rows = qs.map((z) => ps.map((p) => pt(p, z)));
  if (flow === 'fwd') rows = rows.reverse();
  if (flow === 'side') rows = ps.map((p) => qs.map((z) => pt(p, z)));
  K.net(rows, { clumps: 9, nf: 8, amp: 0.3, na: 5, ...o.net });
}
/** Dégradé peau → cheveux, plaqué sur le crâne : de lo(deg) (peau) à hi(deg) (cheveux). */
function fade(K, lo, hi, th = 0.9, cols = [COL.SKIN, COL.HAIR2, COL.HAIR2, COL.HAIR], ring = RING, nf = 3) {
  const n = K.q ? nf : 2, C = K.q ? cols : [cols[0], cols[1], cols[cols.length - 1]], g1 = cols[cols.length - 1] === COL.HAIR ? 0.9 : th > 0.5 ? 0.76 : 0.36, turn = ring[0] < 0 ? ring : ring.map((d) => (d > 180 ? d - 360 : d)).sort((a, b) => a - b).map((d) => (ring[0] >= 0 && d < 0 ? d + 360 : d)).sort((a, b) => a - b);
  K.scalp(Array.from({ length: n + 1 }, (_, j) => { const f = j / n; return [(d) => lerp(lo(d), hi(d), f), (d) => (j ? lerp(0.6, th < 0.5 ? 0.4 : Math.max(th, 0.9), f) + (th < 0.5 ? 0.9 : 1.7) * smooth(100, 140, Math.abs(d)) * smooth(0, 0.3, f) * smooth(1.02, 0.6, f) : 0) + (K.q ? 0 : 1.2), f * g1, C[Math.min(j, C.length - 1)]]; }), turn);
}
/** Lisière douce autour de l'implantation (duvet de 5 mm). */
const soft = (K, hl, ring) => K.q && fade(K, (d) => hl(d) - 0.0085, (d) => hl(d) + 0.0035, 0.3, [COL.SKIN, COL.HAIR2], ring, 1);
/** Rang de mèches qui tombent autour de la tête, de y0 à y1. */
function tier(K, n, d0, d1, y0, y1, th, o = {}) {
  for (let i = 0; i < n; i++) {
    const r = K.rnd() - 0.5, d = lerp(d0, d1, (i + 0.5) / n) + r * 6, sl = (o.slant || 0) * (o.fan ? Math.sin((d - 180) / 57.3) * -1 : 1) + r * 8, a = typeof y0 === 'function' ? y0(d) : y0, b = (typeof y1 === 'function' ? y1(d) : y1) + (K.rnd() - 0.5) * 0.008;
    K.lock([at(d, a, th * 0.55), at(d + sl * 0.45, lerp(a, b, 0.45), th * 1.12), at(d + sl, b, th * (o.end ?? 0.45))], { w: o.w || 10, h: o.h || 3.5, n: o.n || 3, tone: o.tone });
  }
}
/** Calotte fine couleur cheveux, sous des mèches tirées qui se croisent : entre deux mèches, on voit des cheveux et non l'intérieur de la tête. */
const under = (K, hl) => K.q && K.shell([0.03, 0.3, 0.62, 1].map((f) => [rise((d) => hl(d) + 0.003, f), () => 0.2, 1 - f, COL.HAIR, 0.8]), ROUGH);
/** Cheveux tirés vers une attache au point deg/y : anneau de mèches de toute l'implantation vers l'attache. */
function slick(K, hl, deg, y, th, o = {}) { K.tuck = true; under(K, hl);
  const T = at(deg, y), W = LOOP;
  const rows = [0, 0.1, 0.36, 0.7, 1].map((k, j) => W.map((d) => {
    const O = at(d, hl(d)), dx = O[0] - T[0], dy = O[1] - T[1], dz = O[2] - T[2], l = 0.09 / Math.hypot(dx, dy, dz), e = [T[0] + dx * l, T[1] + dy * l, T[2] + dz * l];
    const u = Math.abs(d), b = 4 * k * (1 - k) * (y < 1.7 ? lerp(0.46, 0.7, smooth(72, 22, u)) : lerp(0.17, 0.2, smooth(72, 22, u))) * smooth(122, 84, u); // les mèches du front passent par-dessus la tête
    return [lerp(O[0], e[0], k), lerp(O[1], e[1], k) + b, lerp(O[2], e[2], k) + b * 0.25, [0.4, th * 0.75, th * 1.1, th, th * 0.8][j]];
  }));
  K.net(rows, { clumps: 18, nf: 8, fnf: 4, amp: 0.26, edge: 0.78, na: 12, root: 0.9, ...o });
}
/** Une moitié de tête tirée vers une attache de côté T, depuis la raie du milieu, la nuque et l'implantation. */
function fan(K, hl, s, deg, y, th) { K.tuck = true; if (s > 0) under(K, hl);
  const T = at(s * deg, y), c = (K.q ? -0.035 : -0.14) * s, O = [[c, 1, -1.42], [c, 1, -0.95], [c, 1, -0.3], [c, 1, 0.4], at(s * 182, 1.752), at(s * 183, 1.7), at(s * 183, 1.65), at(s * 183, 1.609), ...[158, 136, 118, 103, 91, 80, 70, 59, 47, 33, 16].map((d) => at(s * d, hl(d))), [c, 1, -1.42]];
  K.net([0, 0.12, 0.4, 0.72, 1].map((k, j) => O.map((o, i) => { const b = 4 * k * (1 - k) * (y < 1.7 && i > 9 && i < 19 ? 0.44 * Math.sin(Math.PI * (i - 9) / 10) : 0), l = 0.08 / Math.hypot(o[0] - T[0], o[1] - T[1], o[2] - T[2]), e = [0, 1, 2].map((c) => T[c] + (o[c] - T[c]) * l); return [lerp(o[0], e[0], k), lerp(o[1], e[1], k) + b, lerp(o[2], e[2], k), [i > 0 && i < 8 ? 3 : 0.5, th * 0.75, th * 1.1, th, th * 0.8][j]]; })), { clumps: 10, nf: K.q ? 5 : 4, fnf: 4, amp: 0.24, edge: 0.78, na: K.hatY ? 8 : 11, root: 0.9 });
  if (K.q) K.blob(at(s * deg, y, th * 0.55), 13, { flat: 0.5 }); // le centre, sous l'attache
}
/** Deux rideaux de part et d'autre d'une raie (xp), jusqu'à la hauteur `end` ; th : volume (mm). */
function curtains(K, xp, end, th, o = {}) {
  K.hang = true;
  const face = o.face || 0, m1 = o.y1 ?? 1.735;
  for (const s of [-1, 1]) {
    const x = xp, P = (deg, y, t) => at(deg * s, y, t), v = o.flare || 0, side = s * xp < 0 ? 1.12 : 0.9; // côté large : un peu plus de volume
    const rows = [
      [[x, 1, -1.47, K.q ? 2 : 7], [x, 1, -0.95, K.q ? 7 : 12], [x, 1, -0.35, 9], [x * 0.9, 1, 0.3, 9], [x * 0.5, 1, 0.85, 9], [0, 1, 1.3, 10]],
      [P(26 - xp * 14 * s, m1 + 0.002, 5), P(44, m1, 14), P(72, m1, 16), P(104, m1, 16), P(142, m1, 16), P(180, m1, 15)].map((a) => (a[3] *= th / 16 * side, a)),
      [P(56 + face, 1.695, 5), P(66 + face, 1.694, 13), P(84, 1.692, 17), P(110, 1.692, 17), P(146, 1.692, 16), P(180, 1.692, 15)].map((a) => (a[3] *= th / 16, a)),
      [P(70 + face, 1.64, 6), P(78 + face, 1.638, 14), P(92, 1.636, 17), P(116, 1.635, 17), P(149, 1.634, 16), P(180, 1.634, 14)].map((a) => (a[3] = a[3] * th / 16 + v * 4, a)),
    ];
    const low = [72 + face, 80 + face, 95, 118, 150, 180], n = Math.max(1, Math.round((1.63 - end) / 0.075));
    for (let k = 1; k <= n; k++) { const f = k / n, y = lerp(1.634, end, f); rows.push(low.map((d, i) => P(d - (o.fwd || 0) * f * (i < 3 ? 1 : 0), y + (o.slope || 0) * f * (1 - i / 5), ([5, 12, 14, 14, 13, 12][i] * th / 16 + v * 6 * f) * (f === 1 ? o.endTh ?? 0.45 : 1)))); }
    K.net(rows, { clumps: 8, nf: o.nf ? o.nf + 1 : 8 + n * 2, fnf: Math.min(9, 5 + n), amp: 0.26, na: 6, tip: o.tip ?? 0.02, root: 0.86, tipTone: o.tipTone ?? 1.1, wave: o.wave });
  }
  K.hang = false;
}
/** Frange : mèches du dessus du front jusqu'à la hauteur y. */
function fringe(K, y, o = {}) {
  const D = [-46, -30, -14, 0, 14, 30, 46], sw = o.sweep || 0;
  K.net([D.map((d) => [d / 46 * 0.62 + (o.xp || 0), 1, -0.62, 5]), D.map((d) => [d / 46 * 0.98 + sw * 0.1, 1, -1.12, 12]), D.map((d) => at(d + sw * 6, 1.728, (o.th || 11))), D.map((d) => at(d + sw * 14, y + Math.abs(d) * (o.arc ?? -0.00012) + (d * sw) * (o.tilt || 0), (o.th || 11) * 0.62))],
    { clumps: 8, nf: 6, amp: 0.34, na: 4, tip: o.tip ?? 0.006, ends: false });
}
const zig = (K, a) => (K.rnd() - 0.5) * 2 * a;
const norm = (X) => { const l = 1 / Math.hypot(X[0], X[1], X[2]); return [X[0] * l, X[1] * l, X[2] * l, X[3]]; };
/** Une boucle en virgule enroulée autour de X = [x, s, z, th], rayon r (mm). De loin : une touffe. */
function curl(K, X, r) {
  if (!K.q) return K.blob(X, r * 1.25, { flat: 0.6 });
  const R = r * 0.01, a0 = K.rnd() * 6.283, sg = K.rnd() < 0.5 ? -1 : 1, up = X[1] > 0, h = Math.hypot(X[0], X[2]) || 1, ax = -X[2] / h, az = X[0] / h, nx = up ? -X[1] * X[0] / h : 0, ny = up ? h : 1, nz = up ? -X[1] * X[2] / h : 0, P = [];
  for (let k = 0; k < 5; k++) { const a = a0 + sg * k * 1.2, q = R * (1 - k * 0.09), u = Math.cos(a) * q, w = Math.sin(a) * q; P.push([X[0] + ax * u + nx * w, X[1] + ny * w, X[2] + az * u + nz * w, X[3] + [0, 5, 7, 6, 2][k]]); }
  K.lock(P, { w: r * 0.56, h: r * 0.5, n: 5, edge: 0.66, prof: (k) => 0.72 + 0.4 * Math.sin(Math.PI * k) - 0.35 * smooth(0.85, 1, k) });
}
/** Boucles posées sur tout le cuir chevelu au-dessus de la ligne `lo`. */
function curls(K, lo, n, r, th, o = {}) {
  const N = K.q ? n : Math.round(n * 0.3);
  for (let i = 0; i < N; i++) {
    const s = lerp(0.99, o.s1 ?? -0.6, Math.pow((i + 0.5) / N, 0.95)), d = i * 137.508 % 360, h = Math.sqrt(Math.max(0.02, 1 - Math.max(0, s) ** 2)), a = d / 57.2958, X = [Math.sin(a) * h, s, -Math.cos(a) * h, 0];
    const y = s > 0 ? 1.675 + s * 0.105 * (1 + 0.287 * h * h * s * s) : 1.675 + s * 0.1; if (y < lo(d) + (o.in ?? 0.007)) continue;
    X[3] = (typeof th === 'function' ? th(d, y) : th) * (0.86 + K.rnd() * 0.28);
    curl(K, X, r * (K.q ? 0.8 + K.rnd() * 0.5 : 1.7));
  }
}

// ------------------------------------------------------------------------------------------------ coupes
const S = {}, BLUNT = (k) => (0.62 + 0.42 * Math.sin(Math.PI * Math.min(1, k * 0.8))) * (1 - 0.5 * smooth(0.8, 1, k));
/** Base courte : tour de tête, dessus, lisière ; renvoie la ligne d'implantation. */
S.court = (K, cut, f, fr) => {
  const hl = f ? HL.f : HL.m, q = K.q; K.top = 0.018;
  if (cut === 0) { // raie sur le côté, balayé
    soft(K, hl);
    band(K, hl, f ? [11, 11, 8, 0.6] : [9, 8, 4.5, 0.5], { slant: 10, clumps: 12 });
    const g = [[-1, 9], [-0.62, 9], [-0.44, 3.5], [-0.3, 15], [0.12, 21], [0.56, 19], [1, 11]], th = (p, z) => { const b = g.find((e) => e[0] === p)[1]; return z === -1 ? (p < -0.4 ? 0.6 : 2) : b * (z < -0.5 ? 1.08 : z > 0.9 ? 0.72 : 1); };
    rug(K, th, 'side', { ps: g.map((e) => e[0]), net: { clumps: 9, nf: 10, amp: 0.24, na: 5 } });
    for (let i = 0; i < 8; i++) { const z = -1.12 + i * 0.27, j = zig(K, 0.06); K.lock([[-0.42, 1, z + 0.05, 8], [0.05, 1, z - 0.06 + j, 23], [0.8, 1, z + 0.08, 22], [1.45, 0.86, z * 0.8 + 0.3, 14], [1.6, 0.42, z * 0.7 + 0.45, 8]], { w: 13, h: 5, n: 5 }); }
    for (let i = 0; i < 4; i++) { const z = -0.85 + i * 0.42; K.lock([[-0.55, 1, z, 7], [-1.1, 0.95, z + 0.12, 12], [-1.5, 0.5, z + 0.3, 7]], { w: 11, h: 4, n: 3 }); }
    K.lock([[-0.2, 1, -1.22, 8], [0.35, 1, -1.42, 17], [1.0, 0.86, -1.2, 14], [1.5, 0.6, -0.75, 6]], { w: 12, h: 6, n: 5 });
  } else if (cut === 1) { // dégradé, dessus texturé
    if (!f) { fade(K, hl, (d) => lerp(hl(d), 1.752, 0.72), 1.6); band(K, (d) => lerp(hl(d), 1.752, 0.6), [7, 5, 2.6, 1], { nf: 3, amp: 0.22, top: 1.754 }); } else { soft(K, hl); band(K, hl, [9, 7, 4, 0.5], { slant: 12 }); }
    rug(K, (p, z) => (z === -1 ? 3 : (z < -0.5 ? 17 : 14) * (1 - 0.42 * p * p) * (z > 0.9 ? 0.6 : 1)), 'fwd', { net: { clumps: 9, nf: 7 } });
    for (let r = 0; r < 4; r++) for (let i = 0; i < 6; i++) { const p = (i - 2.5) / 2.9 + zig(K, 0.05), z = 0.95 - r * 0.62, sw = zig(K, 0.16); K.lock([[p * 0.9, 1, z, 9], [p * 1.05 + sw * 0.5, 1, z - 0.32, 19 + zig(K, 3)], [p * 1.12 + sw, 1, z - 0.68, r === 3 ? 9 : 11]], { w: 10, h: 5, n: 3 }); }
  } else if (cut === 2) { // court texturé vers l'avant, petite frange
    if (!f) { fade(K, (d) => hl(d) - 0.004, (d) => lerp(hl(d), 1.752, 0.17), 0.9, [COL.SKIN, COL.HAIR2, COL.HAIR2, COL.HAIR2]); band(K, (d) => lerp(hl(d), 1.752, 0.05), [9, 7.5, 5.4, 1.8], { amp: 0.28, slant: -8 }); } else { soft(K, hl); band(K, hl, [11, 11, 8, 0.8], { slant: -14 }); }
    rug(K, (p, z) => (z === -1 ? 9 : 14) * (1 - 0.34 * p * p), 'fwd', { net: { clumps: 9, nf: 7 } });
    for (let r = 0; r < 3; r++) for (let i = 0; i < 6; i++) { const p = (i - 2.5) / 2.8 + (r % 2 ? 0.1 : -0.06), z = 1.0 - r * 0.66; K.lock([[p * 0.95, 1, z, 9], [p * 1.08, 1, z - 0.4, 18], [p * 1.14 + zig(K, 0.1), 1, z - 0.85, 12]], { w: 11, h: 4.5, n: 3 }); }
    const y = f ? 1.71 : 1.722; for (let i = 0; i < 9; i++) { const d = (i - 4) * 10.5; K.lock([[d / 60, 1, -0.75, 13], [d / 46, 1, -1.22, 15], at(d * 1.05 + zig(K, 3), y + zig(K, 0.004) + Math.abs(d) * 0.00006, 6.5)], { w: 11.5, h: 3.5, n: 4, prof: BLUNT }); }
  } else { // brosse souple / banane : tout part vers le haut et l'arrière
    if (!f) { fade(K, (d) => hl(d) - 0.004, (d) => lerp(hl(d), 1.752, 0.19), 0.9, [COL.SKIN, COL.HAIR2, COL.HAIR2, COL.HAIR2]); band(K, (d) => lerp(hl(d), 1.752, 0.06), [10, 8, 5.4, 1.8], { slant: 16, amp: 0.26 }); } else { soft(K, hl); band(K, hl, [12, 10, 6, 0.6], { slant: 20 }); }
    rug(K, (p, z) => (z === -1 ? 2 : z < -0.5 ? 27 : z < 0 ? 24 : z < 0.5 ? 17 : 9) * (1 - 0.36 * p * p), 'back', { qs: [-1, -0.8, -0.3, 0.35, 1], net: { clumps: 9, nf: 8 } });
    for (let i = 0; i < 7; i++) { const p = (i - 3) / 3.5; K.lock([[p * 1.02, 1, -1.42, 3], [p * 1.02, 1, -1.22, 23], [p * 1.0 + 0.04, 1, -0.72, 31 - Math.abs(p) * 9], [p * 0.98 + 0.08, 1, 0.1, 21], [p * 0.95 + 0.1, 0.9, 0.95, 9]], { w: 12, h: 5.5, n: 6 }); }
    for (let i = 0; i < 5; i++) { const p = (i - 2) / 2.4; K.lock([[p, 1, 0.1, 14], [p * 1.02, 1, 0.75, 16], at(180 - p * 48, 1.722, 7)], { w: 12, h: 4.5, n: 3 }); }
  }
  // arrière : deux étages de mèches qui se recouvrent, puis la nuque
  const fan = cut === 0 ? 10 : cut === 3 ? 4 : 0, full = f || cut === 0;
  tier(K, full ? 9 : 8, 106, 254, (d) => 1.768, (d) => (full ? 1.7 : 1.722), full ? 13 : 9, { w: 13, fan: 1, slant: fan, h: 4 });
  if (full) { tier(K, 9, 112, 248, 1.728, 1.664, 11, { w: 12, h: 4, slant: fan, fan: 1 }); tier(K, 8, 132, 228, 1.68, (d) => hl(d) + 0.006, 7, { w: 10, h: 3, end: 0.2 }); }
  if (f && cut !== 3) for (const s of [-1, 1]) for (let i = 0; i < 2; i++) K.lock([at(s * 58, 1.73, 10), at(s * (66 + i * 8), 1.69, 10), at(s * (72 + i * 7), 1.638 - i * 0.004, 5)], { w: 9, h: 3.5, n: 3 });
  return hl;
};
/** Rangs d'une calotte au-dessus de la hauteur lo(deg), jusqu'au sommet. */
const rise = (lo, f) => (d) => { const a = lo(d); return lerp(a, 1.78, 1 - Math.pow(1 - f, 1.6)); };
const sidew = (d) => smooth(48, 74, Math.abs(d) > 180 ? 360 - Math.abs(d) : Math.abs(d));
S.rase = (K, cut) => { // tondu : uni, dégradé à blanc, contour net, très court — un voile grené qui se fond dans la peau
  const hl = (d) => HL.ras(d) + 0.0011 * Math.sin(d * 0.9) + 0.0008 * Math.sin(d * 0.37 + 1), q = K.q, th = [2.6, 3.2, 2.8, 1.6][cut] + (q ? 0 : 3), ab = (d) => Math.abs(d > 180 ? 360 - d : d), behind = (d) => 2 * smooth(84, 112, ab(d)) + 0.8 * smooth(125, 150, ab(d)); K.top = 0.004;
  const w = (d) => [1, 1, 0.6, 1.15][cut] * lerp(0.011, 0.02, smooth(36, 62, ab(d))), hi = cut === 1 ? (d) => lerp(hl(d) + w(d), lerp(hl(d), 1.752, 0.78), sidew(d)) : (d) => hl(d) + w(d), E = (f) => (d) => lerp(hl(d) - 0.006 * [1, 1, 0.5, 1][cut], hi(d), f);
  const t = (k) => (d) => k * th + behind(d) * Math.min(1, k * 1.6) + (q ? 0 : 1.5 * (1 - k)), full = cut === 3 ? COL.HAIR2 : COL.HAIR;
  K.scalp([[E(0), (d) => (q ? -0.15 : 1.5), 0, COL.SKIN], [E(0.3), t(0.2), 0.2, COL.SKIN], [E(0.62), t(0.5), 0.45, COL.HAIR2], [E(1), t(0.85), 0.7, full],
    ...(q ? [0.15, 0.31, 0.47, 0.63, 0.78, 0.91, 1] : [0.45, 0.8, 1]).map((k, j) => [rise(hi, k), t(1), j % 2 ? 0.7 : 0.98, full])], q ? DENSE : ROUGH, 4);
  return hl;
};
/** Masse frisée : calotte bosselée. th(d, f) mm. */
function fro(K, lo, th, o = {}) {
  const q = K.q, nu = q ? 28 : 12, F = q ? [0, 0.05, 0.13, 0.26, 0.42, 0.6, 0.78, 0.92, 1] : [0, 0.15, 0.45, 0.75, 1], N = F.map(() => Array.from({ length: nu }, () => K.rnd() - 0.5));
  K.tile = TILE.HAIRC;
  K.shell(F.map((f, j) => [rise(lo, f), (d, i) => th(d, f) * (1 + (f < 1 && q ? (o.bump ?? 0.16) * N[j][i] : 0)), f, COL.HAIR, lerp(0.8, 1.04, smooth(0, 0.3, f))]), nu, o.wrap || 4);
}
S.afro = (K, cut, f) => {
  const hl = f ? HL.f : HL.m, t = K.tile; K.round = 0.4;
  if (cut === 0) { K.top = 0.05; const R = f ? 50 : 37; fro(K, hl, (d, k) => R * (0.16 + 0.84 * Math.pow(smooth(-0.02, 0.24, k), 0.7)) * (1 - 0.18 * (1 - Math.cos(d / 57.3)) * 0.5 * smooth(0.4, 0, k))); } // boule ronde
  else if (cut === 1) { // dessus haut, côtés dégradés
    K.top = 0.032; const up = (d) => lerp(hl(d), 1.752, lerp(0, 0.74, sidew(d))); fade(K, hl, (d) => lerp(hl(d), 1.752, 0.86), 2.6);
    fro(K, up, (d, k) => lerp(lerp(3.5, 2, sidew(d)), 28, smooth(0, 0.3, k)) * lerp(1, 0.93, smooth(0.5, 1, k)), { bump: 0.2 });
    if (K.q) for (let i = 0; i < 30; i++) { const a = i * 2.39996, r = Math.sqrt((i + 0.5) / 30) * 1.12; curl(K, norm([Math.sin(a) * r * 0.9, 1, -Math.cos(a) * r, 25 - r * r * 4 + zig(K, 2)]), 12); }
  } else if (cut === 2) { // vanilles courtes
    K.top = 0.02; soft(K, hl); fro(K, hl, (d, k) => (K.q ? 5 : 15) * smooth(-0.05, 0.1, k) + 0.5, { bump: 0 });
    K.tile = TILE.HAIR;
    const N = K.q ? 68 : 0; for (let i = 0; i < N; i++) {
      const s = lerp(0.98, -0.35, Math.pow((i + 0.5) / N, 0.9)), d = i * 137.508 % 360, h = Math.sqrt(1 - Math.max(0, s) ** 2), a = d / 57.2958, y = s > 0 ? 1.675 + s * 0.11 : 1.675 + s * 0.1; if (y < hl(d) + 0.012) continue;
      const x = Math.sin(a) * h, z = -Math.cos(a) * h, j = zig(K, 0.12), g = K.q ? 1 : 2;
      K.lock([[x, s, z, 4], [x * 1.08 + j * 0.4, s - 0.08, z * 1.08, 12], [x * 1.12 + j, s - (f ? 0.5 : 0.3), z * 1.12 + j, f ? 13 : 10]], { w: 7 * g, h: 7, n: 4, prof: (k) => 0.8 + 0.3 * Math.sin(k * 12) * (1 - k) - 0.4 * smooth(0.82, 1, k) });
    }
  } else { // boucles souples
    K.top = 0.024; soft(K, hl); fro(K, hl, (d, k) => lerp(2, 14, smooth(0, 0.22, k)), { bump: 0.25 });
    curls(K, hl, 78, 14.3, (d, y) => lerp(3, 11, smooth(1.62, 1.73, y)), { flat: 0.72, in: 0.0 });
  }
  K.tile = t; return hl;
};
S.milong = (K, cut, f, fr) => {
  const hl = f ? HL.f : HL.m, end = f ? [1.565, 1.555, 1.525, 1.545][cut] : [1.6, 1.6, 1.585, 1.59][cut], xp = [0.0, 0.18, -0.34, 0.3][cut]; K.top = 0.018; K.noEars = true;
  if (cut === 1) { // boucles au carré
    curtains(K, xp, end + 0.012, 19, { tip: 0.004, endTh: 0.8, flare: 1 }); K.hang = true;
    const coil = (d, a, b, th) => { const P = [], ph = K.rnd() * 6; for (let k = 0; k < 8; k++) { const f = k / 7, w = smooth(0, 0.25, f); P.push(at(d + 4.6 * Math.sin(ph + k * 1.9) * w, lerp(a, b, f), th + 4.5 * Math.cos(ph + k * 1.9) * w)); } K.lock(P, { w: 15, h: 6, n: 5, prof: (k) => 0.62 + 0.4 * Math.sin(Math.PI * Math.min(1, k * 1.05 + 0.05)) }); };
    if (K.q) { for (let i = 0; i < 10; i++) coil(lerp(62, 298, (i + 0.5) / 10) + zig(K, 4), 1.752 + zig(K, 0.006), 1.645 + zig(K, 0.014), 21); for (let i = 0; i < 11; i++) coil(lerp(76, 284, (i + 0.5) / 11) + zig(K, 4), 1.688, end - 0.004 + zig(K, 0.012), 19); for (let i = 0; i < 8; i++) { const s = i % 2 ? 1 : -1, z = -1.05 + (i >> 1) * 0.55; K.lock([[xp + s * 0.03, 1, z, 7], [xp + s * 0.3, 1, z + 0.08, 20], [xp + s * 0.55, 1, z - 0.05, 16], [xp + s * 0.85, 1, z + 0.08, 23], at(s * (44 + (i >> 1) * 30), 1.738, 19), at(s * (50 + (i >> 1) * 30), 1.71, 21)], { w: 13, h: 6, n: 5 }); } }
    K.hang = false; K.tile = TILE.HAIR;
  } else {
    curtains(K, xp, end, cut === 0 ? 17 : 18, { tip: [0.004, 0, 0.012, 0.02][cut], endTh: cut === 0 ? 0.75 : 0.5, flare: cut === 2 ? 0.8 : 0, wave: cut === 2 ? [7, 2.2, 0, 0.35, 0.13] : cut === 3 ? [2, 1.2, 0, 0.7, 0.05] : null, fwd: cut === 0 ? 5 : 0, slope: cut === 0 ? -0.014 : 0 });
    K.hang = true;
    if (cut !== 0) tier(K, 13, 96, 264, 1.742, (d) => lerp(1.63, end + 0.03, K.rnd()), 19, { w: 13, h: 4, n: 4, end: 0.8 });
    else tier(K, 9, 104, 256, 1.752, 1.66, 18.5, { w: 14, h: 2.5, n: 4, end: 0.7 });
    if (cut === 3) tier(K, 9, 100, 260, 1.665, end - 0.012, 17, { w: 11, h: 4, n: 4 });
    K.hang = false;
  }
  if (fr) fringe(K, 1.702, { th: 13, xp });
  else topLocks(K, xp, cut === 0 ? 4 : 5, 1.68);
  return hl;
};
/** Mèches du dessus, de part et d'autre de la raie, qui cachent la jonction derrière. */
function topLocks(K, xp, n, y1 = 1.67) {
  K.hang = true;
  for (const s of [-1, 1]) for (let i = 0; i < n; i++) { const z = -1.2 + i * (1.9 / n), d = 40 + i * (112 / n) + zig(K, 4); K.lock([[xp + s * 0.03, 1, z, 7], [xp * 0.6 + s * 0.6, 1, z * 0.95, 16], at(s * d, 1.728, 19), at(s * (d + 12), y1 + zig(K, 0.01), 16)], { w: 13, h: 4, n: 5 }); }
  for (let i = 0; i < 3; i++) K.lock([[xp * 0.5 + (i - 1) * 0.24, 1, 0.35, 11], [(i - 1) * 0.3, 1, 1.05, 17], at(180 - (i - 1) * 20, 1.71, 19), at(180 - (i - 1) * 24, 1.65, 16)], { w: 14, h: 4.5, n: 5 });
  K.hang = false;
}
S.long = (K, cut, f, fr) => {
  const hl = f ? HL.f : HL.m, xp = [0.0, 0.32, 0.0, -0.26][cut]; K.top = 0.016;
  if (cut < 2) { // raide / ondulé, dans le dos
    const end = 1.6 - (1.6 - (f ? 1.32 : 1.42)) * K.short; K.noEars = true;
    curtains(K, xp, end, 17, { tip: 0.05, nf: K.q ? 13 : 5, wave: cut ? [7.5, 3.1, 0, 0.35, 0.12] : null, flare: cut ? 1 : 0, tipTone: 1.16, endTh: 0.3 });
    K.hang = true;
    const w = (d, y, k) => at(d + (cut ? 5 * Math.sin(k * 5.5 + d) : 0), y, 17 + (cut ? 3 * Math.sin(k * 6 + d * 0.3) : 0));
    const m = cut ? 8 : 7; for (let i = 0; i < m; i++) { const d = lerp(118, 242, (i + 0.5) / m) + zig(K, 5), a = 1.7 + zig(K, 0.03), b = end + 0.03 + zig(K, 0.05); K.lock([w(d, a, 0), w(d, lerp(a, b, 0.33), 1), w(d, lerp(a, b, 0.66), 2), w(d, b, 3)], { w: 15, h: 4, n: cut ? 8 : 6 }); }
    for (const s of [-1, 1]) for (let i = 0; i < 2; i++) K.lock([at(s * (72 + i * 12), 1.68, 17), at(s * (76 + i * 12), 1.6, 17), at(s * (80 + i * 12), 1.52, 15), at(s * (86 + i * 10), 1.43 - i * 0.02, 9)], { w: 11, h: 4, n: 5 });
    K.hang = false; topLocks(K, xp, 4, 1.665);
  } else { // tresses : deux derrière les épaules, ou une seule dans le dos
    soft(K, hl, LOOP);
    if (cut === 2) {
      if (!K.q) slick(K, hl, 180, 1.655, 8); // de loin, une seule nappe : aucun jour à la raie
      for (const s of [-1, 1]) {
        if (K.q) fan(K, hl, s, 138, 1.64, 8);
        const c = [s * 0.072, 1.628, 0.068]; K.tail([[s * 0.05, 1.638, 0.052, 9], [...c, 16], [s * 0.084, 1.58, 0.088, 17], [s * 0.086, 1.5, 0.132, 17], [s * 0.082, 1.42, 0.158, 15.5], [s * 0.075, 1.33, 0.164, 12]], { braid: 7, n: 21, seg: 6, tilt: 1 });
        K.ring([s * 0.075, 1.33, 0.164], 0.007, 0.004, [0, 1, 0], COL.TOP); K.tail([[s * 0.075, 1.332, 0.164, 7], [s * 0.074, 1.31, 0.165, 13], [s * 0.073, 1.265, 0.165, 3]], { clumps: 4, n: 3, far: 2, tip: 0.012 });
      }
    } else {
      slick(K, hl, 180, 1.642, 9); const c = [0, 1.64, 0.112];
      K.tail([[0, 1.655, 0.1, 20], [0, 1.6, 0.128, 18], [0.004, 1.52, 0.148, 17.5], [0, 1.42, 0.168, 16], [-0.004, 1.32, 0.17, 13], [0, 1.24, 0.168, 10.5]], { braid: 9, n: 28, seg: 6 });
      K.ring([0, 1.24, 0.168], 0.008, 0.004, [0, 1, 0], COL.TOP); K.tail([[0, 1.242, 0.168, 8], [0, 1.215, 0.169, 13], [0, 1.165, 0.169, 3]], { clumps: 5, n: 3, tip: 0.016 });
    }
  }
  if (fr) fringe(K, 1.7, { th: 13, xp });
  return hl;
};
const strands = (K) => { for (const s of [-1, 1]) K.lock([at(s * 50, 1.722, 3), at(s * 60, 1.69, 9), at(s * 68, 1.65, 12), at(s * 72, 1.612, 8)], { w: 5, h: 2.5, n: 5 }); };
S.chignon = (K, cut, f, fr) => {
  const hl = f ? HL.f : HL.m; soft(K, hl, LOOP); K.top = 0.012;
  if (cut === 0) { slick(K, hl, 180, 1.752, 7); const c = [0, 1.8, 0.068]; K.bun(c, 0.037, { axis: [0, 0.8, 0.6], swirl: 0.42 }); K.ring([0, 1.779, 0.055], 0.017, 0.0045, [0, 0.8, 0.6], COL.TOP); }
  else if (cut === 1) { slick(K, hl, 180, 1.652, 8, { amp: 0.2 }); K.bun([0, 1.64, 0.126], 0.039, { axis: [0, 0.05, 1], swirl: 0.5, flat: 0.72 }); }
  else if (cut === 2) {
    slick(K, hl, 180, 1.73, 11, { amp: 0.36 }); K.bun([0, 1.768, 0.102], 0.042, { axis: [0, 0.6, 0.8], swirl: 0.7, amp: 0.16, messy: 0.12 });
    if (K.q) for (let i = 0; i < 9; i++) { const a = i * 0.7, c = [Math.cos(a) * 0.042, Math.sin(a) * 0.036]; K.tail([[c[0] * 0.5, 1.768 + c[1] * 0.5, 0.115, 4], [c[0] * 1.15, 1.772 + c[1] * 1.15, 0.125 - Math.sin(a) * 0.02, 6], [c[0] * 1.35 + zig(K, 0.01), 1.77 + c[1] * 1.4, 0.095 - Math.sin(a) * 0.02, 1.2]], { clumps: 2, seg: 4, n: 3 }); }
    strands(K);
  } else { // deux macarons
    for (const s of [-1, 1]) {
      fan(K, hl, s, 118, 1.757, 8);
      K.bun([s * 0.062, 1.781, 0.048], 0.031, { axis: [s * 0.62, 0.7, 0.35], swirl: 0.45 }); K.ring([s * 0.05, 1.768, 0.041], 0.0145, 0.004, [s * 0.62, 0.7, 0.35], COL.TOP);
    }
  }
  if (fr) fringe(K, 1.704, { th: 10 });
  return hl;
};
S.queue = (K, cut, f, fr) => {
  const hl = f ? HL.f : HL.m, low = cut === 1; soft(K, hl, LOOP); K.top = 0.012;
  slick(K, hl, 180, low ? 1.648 : 1.732, cut === 3 ? 10 : 8, { amp: cut === 3 ? 0.32 : 0.24 });
  const T = low ? [0, 1.646, 0.118] : [0, 1.742, 0.112], ax = low ? [0, -0.35, 1] : [0, 0.45, 0.9];
  K.ring([T[0], T[1], T[2]], low ? 0.0135 : 0.015, 0.0052, ax, COL.TOP);
  if (cut === 2) { K.tail([[0, 1.733, 0.098, 23], [0, 1.753, 0.138, 21], [0.002, 1.70, 0.182, 18], [0.004, 1.6, 0.184, 17], [0, 1.5, 0.18, 15], [0, 1.41, 0.176, 11]], { braid: 9, n: 28, seg: 6 }); K.ring([0, 1.41, 0.176], 0.009, 0.004, [0, 1, 0], COL.TOP); K.tail([[0, 1.412, 0.176, 9], [0, 1.38, 0.176, 13], [0, 1.335, 0.174, 3]], { clumps: 5, n: 3, tip: 0.015 }); }
  else if (low) K.tail([[0, 1.648, 0.104, 14], [0, 1.632, 0.142, 18], [0.002, 1.56, 0.158, 24], [0.004, 1.46, 0.166, 23], [0, 1.37, 0.168, 12], [0, 1.33, 0.168, 3]], { clumps: 7, n: 10, tip: 0.04, amp: 0.17 });
  else K.tail([[0, 1.736, 0.1, 15], [0, 1.766, 0.14, 21], [0.003, 1.735, 0.183, 27], [0.006, 1.64, 0.196, 30], [0.004, 1.54, 0.188, 27], [0, 1.45, 0.178, 14], [0, 1.41, 0.174, 3]], { clumps: 8, n: 11, tip: 0.05, amp: 0.18, wave: cut === 3 ? [13, 2.1] : null, twist: cut === 3 ? 0.35 : 0.1 });
  if (cut === 3 || cut === 1) strands(K);
  if (fr) fringe(K, 1.704, { th: 10 });
  return hl;
};
S.calvitie = (K, cut, f) => { // couronne, front dégarni ou dessus clairsemé
  K.top = 0.006;
  if (cut === 1 || cut === 3) {
    const hl = HL.recul; soft(K, hl); band(K, hl, [6, 6, 4, 0.5], { slant: 10, clumps: 12 });
    rug(K, (p, z) => (z === -1 ? 0.5 : 7) * (1 - 0.2 * p * p), cut === 3 ? 'side' : 'back', { ez: 1.2, net: { clumps: 9, nf: 7, edge: 0.8 } });
    tier(K, 8, 110, 250, 1.755, 1.69, 8, { w: 12 }); tier(K, 10, 116, 244, 1.7, (d) => HL.m(d) + 0.004, 6.5, { w: 11, end: 0.2 });
    if (cut === 3) for (let i = 0; i < 5; i++) K.lock([[-0.6, 1, -0.95 + i * 0.4, 5], [0.1, 1, -0.95 + i * 0.4, 12], [0.95, 1, -0.7 + i * 0.4, 9]], { w: 12, h: 4 });
    return hl;
  }
  const hi = line([[0, 1.7], [70, 1.69], [80, 1.712], [95, 1.731], [130, 1.737], [180, 1.73]]), hl = HL.m, ring = RING.filter((d) => d > 70 && d < 290);
  const hf = cut === 2; fade(K, (d) => hi(d) + 0.014, (d) => hi(d) - 0.004, 1, [COL.SKIN, COL.HAIR2], ring, 1); soft(K, hl, ring);
  K.net([hi, (d) => lerp(hi(d), hl(d), 0.3), (d) => lerp(hi(d), hl(d), 0.72), hl].map((fn, k) => ring.map((d) => at(d, Math.max(hl(d), fn(d)), (hf ? (K.q ? [0.8, 3, 3, 0.5] : [2, 8, 8, 2]) : [0.8, 8, 7, 0.5])[k]))), { clumps: 12, nf: 5, amp: 0.3, edge: 0.78, na: 10 });
  if (!hf) { tier(K, 9, 100, 260, 1.732, 1.678, 8, { w: 11 }); tier(K, 8, 128, 232, 1.692, (d) => hl(d) + 0.006, 6, { w: 10, end: 0.2 }); }
  return (d) => (d >= 0 ? 9 : 9); // crâne nu : rien n'est caché
};

// ------------------------------------------------------------------------------------------------ cache et assemblage
const PIECES = boundedCache(120);
/** Épaisseur (m) du vêtement que les cheveux longs doivent contourner : capuche, col, écharpe. */
const hairBulk = (l) => (l.top === 'hoodie' ? 0.041 : l.scarf ? 0.022 : l.top === 'doudoune' ? 0.02 : l.top === 'manteau' || l.top === 'trench' || l.top === 'veste' ? 0.008 : 0);
/** Coiffure terminée pour cette apparence : { mb, cover, top, noEars }. */
export function hairPiece(look, q) {
  const hat = look.hat || 'none', hatted = hat !== 'none' || look.helmet;
  let hair = look.hair; if (!S[hair]) return null;
  if (hatted) { if (hair === 'chignon' && (look.cut | 0) !== 1) hair = 'chignon'; }
  const cut = hatted && (hair === 'chignon' || hair === 'queue') ? 1 : look.cut | 0, fr = !!look.fringe && !hatted, mir = ((look.face | 0) + (look.nose | 0)) % 2 ? -1 : 1;
  const falls = hair === 'long' || hair === 'milong' || hair === 'queue' || hair === 'chignon' && cut === 1, bulk = falls ? hairBulk(look) : 0, short = look.bag === 'dos' && hair !== 'milong' && falls ? 0.55 : 1;
  const key = [hair, cut, look.g, fr ? 1 : 0, hat, look.helmet ? 1 : 0, mir, q, bulk, short].join(), hit = PIECES.get(key); if (hit) return hit;
  const K = new HairKit({ q, seed: 11 + cut * 7 + hair.length * 31 + look.g, mir, hatY: hat !== 'none' ? HAT_Y[hat] : 0, helmet: look.helmet, bulk, short }), hl = S[hair](K, cut, look.g === 1, fr);
  if (hat !== 'none') { // rien de ce que le bonnet ou la casquette cache entièrement n'est gardé
    const { idx, p } = K.mb; let n = 0;
    for (let t = 0; t < idx.length; t += 3) if (Math.min(p[idx[t] * 3 + 1], p[idx[t + 1] * 3 + 1], p[idx[t + 2] * 3 + 1]) < 1.732) { idx[n++] = idx[t]; idx[n++] = idx[t + 1]; idx[n++] = idx[t + 2]; }
    idx.length = n;
  }
  const inset = q ? 0.0085 : 0.045, cover = (deg, y) => y > hl(deg) + inset + (q && deg < 66 ? 0.009 : 0), over = (deg, y) => y - hl(deg);
  const out = { mb: K.mb, cover, over, top: hatted ? 0.005 : K.top, noEars: !!K.noEars, tuck: !!K.tuck };
  PIECES.set(key, out); return out;
}
export function buildHair(mb, M, look, q) {
  const piece = hairPiece(look, q);
  if (piece) mb.append(piece.mb);
  buildGear(mb, M, look, q, piece);
}
