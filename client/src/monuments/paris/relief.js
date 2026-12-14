// Monuments de Paris sur le relief réel : compléments du calage de kit.js (fitGround, wing, pavilion, foot), sans
// modifier kit.js. Tout est sans effet visible sans relief (m.ground absent : sol plat à 0, sauf les socles de
// colonnes, qui comblent aussi le vide d'origine sous les colonnes avancées des pavillons).
//  - useGround(m)     : sol local B.gnd disponible pour un monument posé d'un bloc (sans activer le calage des ailes)
//  - pedestal(...)    : socle d'un objet posé (colonne, statue, porte) du sol (point bas) jusqu'à son dessus
//  - fillUnder(...)   : complète la jupe B.foot là où son bas (droit entre deux sommets espacés de 8 m, 30 m au loin)
//                       passe au-dessus d'un creux du terrain ; ne pose des faces QUE sous la jupe (pas de recouvrement)
//  - wingR / courtR / pavilionR : wing, court et pavilion du kit suivis de ces compléments
import { P, wing, pavilion } from '../kit.js';

/** Rend B.gnd utilisable (sol local relatif au groupe courant) sans activer le calage des ailes (B.fit). */
export function useGround(m) {
  if (typeof m.ground === 'function' && !m.B.groundFn) m.B.groundFn = m.ground;
  return m.B;
}
/** Point bas du sol sous le rectangle (demi-côtés hw × hd) centré en (x, z) du groupe courant ; 0 sans relief. */
export function lowGround(B, x, z, hw, hd, step = 1.5) {
  return B.groundFn ? B.gndRange(x, z, hw, hd, step).min : 0;
}
/** Socle w × d centré en (x, z) du groupe courant, du sol (point bas − dip, au plus 0 − dip) jusqu'à `top`. Rend son pied. */
export function pedestal(B, mat, x, z, w, d, top, o = {}) {
  const dip = o.dip ?? 0.1, g = Math.min(0, lowGround(B, x, z, w / 2, d / 2)) - dip;
  if (top - g > 0.02) B.box(mat, w, top - g, d, x, g, z, o.ry || 0, { jit: o.jit ?? 0.02 });
  return g;
}

// ---- jupe : complément sous le bas de B.foot ----
const FOOT_DIP = 0.35;
/** Mêmes sommets bas que B.foot(mat, hw, hd, top, o) (kit.js) ; ajoute, côté par côté, des faces verticales du bas de cette
 *  jupe (ou de `top` là où elle est omise) jusqu'à 0,35 m sous le sol, aux seuls endroits où le sol passe sous elle. */
export function fillUnder(B, mat, hw, hd, top = 0.05, o = {}) {
  if (!B.groundFn) return B;
  const step = o.step ?? (B.far ? 30 : 8), dip = o.dip ?? FOOT_DIP, fine = o.fine ?? 2;
  const C = [[-hw, hd], [hw, hd], [hw, -hd], [-hw, -hd]], t = [];
  for (let k = 0; k < 4; k++) {
    if (o.sides && !o.sides.includes(k)) continue;
    const [ax, az] = C[k], [bx, bz] = C[(k + 1) % 4], L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / step));
    const P2 = (s) => [ax + (bx - ax) * s, az + (bz - az) * s];
    const g = []; for (let i = 0; i <= 2 * n; i++) g.push(B.gnd(...P2(i / (2 * n))));
    const bot = []; for (let i = 0; i <= n; i++) bot.push(Math.min(top, g[2 * i], g[Math.max(0, 2 * i - 1)], g[Math.min(2 * n, 2 * i + 1)]) - dip);
    for (let i = 0; i < n; i++) {
      const skipped = bot[i] >= top - dip - 0.02 && bot[i + 1] >= top - dip - 0.02 && g[2 * i + 1] >= top;
      // bas de la jupe d'origine le long du segment (ou `top` si le segment n'a pas de jupe)
      const up = (u) => (skipped ? top : bot[i] + (bot[i + 1] - bot[i]) * u);
      const m = Math.max(1, Math.ceil(L / n / fine));
      for (let j = 0; j < m; j++) {
        const u0 = j / m, u1 = (j + 1) / m, s0 = (i + u0) / n, s1 = (i + u1) / n;
        const [x0, z0] = P2(s0), [x1, z1] = P2(s1), [xm, zm] = P2((s0 + s1) / 2);
        const lo = Math.min(B.gnd(x0, z0), B.gnd(x1, z1), B.gnd(xm, zm));
        const y0 = up(u0), y1 = up(u1);
        if (lo > Math.min(y0, y1) - 0.05) continue;                 // le sol est sous la jupe : rien à combler
        const b = lo - dip;
        t.push(x0, y0, z0, x0, b, z0, x1, b, z1, x0, y0, z0, x1, b, z1, x1, y1, z1);
      }
    }
  }
  if (t.length) B.tris(mat, t, 0, 0, 0, 0, { jit: 0.02 });
  return B;
}

/** wing (kit.js) puis complément des jupes de ses tronçons et de ses porches. */
export function wingR(m, x, z, ry, o) {
  const B = m.B, H = wing(m, x, z, ry, o), lw = B.lastWing;
  if (!B.fit || o.fit === false || !lw) return H;
  B.group(x, 0, z, ry, () => {
    for (const [a, b, y] of lw.parts) B.group((a + b) / 2, y, 0, 0, () => { const e = B.hi && o.plinth !== false ? 0.25 : 0; fillUnder(B, o.footMat || P.stoneD, (b - a) / 2 + e, o.dep / 2 + e); });
    const gates = (o.gates || []).slice().sort((p, q) => p.x - q.x);
    gates.forEach((g, i) => B.group(g.x, lw.gates[i] || 0, 0, 0, () => fillUnder(B, o.wall || P.stone, g.w / 2, o.dep / 2)));
  });
  B.lastWing = lw;
  return H;
}
/** court (kit.js) avec wingR : quatre ailes autour d'un rectangle w × d centré en (cx, cz) ; rend { S, N, E, W }. */
export function courtR(m, cx, cz, w, d, o) {
  const dp = o.dep, r = {};
  wingR(m, cx, cz + d / 2 - dp / 2, 0, { ...o, len: w, gates: o.gatesS }); r.S = m.B.lastWing;
  wingR(m, cx, cz - d / 2 + dp / 2, 0, { ...o, len: w, gates: o.gatesN }); r.N = m.B.lastWing;
  wingR(m, cx + w / 2 - dp / 2, cz, Math.PI / 2, { ...o, len: d - 2 * dp + 0.4, gates: o.gatesE }); r.E = m.B.lastWing;
  wingR(m, cx - w / 2 + dp / 2, cz, Math.PI / 2, { ...o, len: d - 2 * dp + 0.4, gates: o.gatesW }); r.W = m.B.lastWing;
  return r;
}
/** Colonnes avancées d'un pavillon (kit.js : rayon 0,55, pied à 1,2 m, axe à 0,9 m de la façade, x = ± w·0,135 et
 *  ± w·0,195) : position des deux socles (un par paire) de chaque façade, dans le repère de la façade. */
export const PAVILION_COLS = (w) => ({ x: w * 0.165, w: w * 0.06 + 1.3, z: 0.925, d: 1.35, top: 1.2 });
/** pavilion (kit.js), socles sous ses colonnes avancées (de près) et complément de sa jupe ; rend son niveau.
 *  collide (m.collide, facultatif) : une boîte par paire de colonnes (socle + colonnes, jusqu'à d/2 + 1,6 m de la façade),
 *  au-delà de la boîte du corps du pavillon (d/2 + 0,6 m) que posent les appelants. sides : façades concernées (+1 : +z
 *  local, -1 : -z) ; une façade dont le pied est au bord du trottoir (Flore, Marsan) n'en reçoit pas, le trottoir reste libre. */
export function pavilionR(B, x, z, ry, o = {}, collide = null, sides = [1, -1]) {
  const L = pavilion(B, x, z, ry, o), w = o.w || 27, d = o.d || 25, fit = B.fit && o.fit !== false;
  if (collide) {
    const c = PAVILION_COLS(w), cs = Math.cos(ry), sn = Math.sin(ry);
    for (const sz of sides) for (const sx of [1, -1]) {
      const px = sx * c.x, pz = sz * (d / 2 + c.z);
      collide.box(x + px * cs + pz * sn, z - px * sn + pz * cs, c.w / 2, c.d / 2, ry);
    }
  }
  B.group(x, L, z, ry, () => {
    if (B.hi) {
      const c = PAVILION_COLS(w);
      for (const s of [1, -1]) B.group(0, 0, s * d / 2, s > 0 ? 0 : Math.PI, () => { for (const sx of [-1, 1]) pedestal(B, P.stoneD, sx * c.x, c.z, c.w, c.d, c.top); });
    }
    if (fit) fillUnder(B, P.stoneD, w / 2 + 0.25, d / 2 + 0.25);
  });
  return L;
}

/** Perron d'un seul tenant sur le relief : marches descendant vers +Z depuis un palier à yTop (groupe courant), nez du
 *  palier en z0, largeur w centrée en x. Contrairement à perron (kit.js, une volée par travée de 6 m), toutes les marches
 *  ont la même hauteur (≤ maxRise) sur toute la largeur : les nez restent alignés d'un bout à l'autre. Le nombre de marches
 *  rejoint le POINT BAS du sol au pied ; là où le sol est plus haut, les dernières marches s'enfoncent sous le pavé.
 *  Rend { n, rise, base } (base = pied des marches, 0,15 m sous le point bas). Sans relief : sol à 0. */
export function perronLine(B, mat, w, x, z0, yTop, o = {}) {
  const run = o.run ?? 0.4, maxRise = o.maxRise ?? 0.2;
  let g = 0, n = 0;
  for (let it = 0; it < 3; it++) {
    const len = Math.max(run, n * run);
    g = Math.min(0, ...(B.groundFn ? [B.gndRange(x, z0 + len / 2, w / 2, len / 2, 1.5).min] : []));
    n = Math.max(0, Math.ceil((yTop - g) / maxRise - 1e-6));
  }
  if (n <= 0) return { n: 0, rise: 0, base: yTop };
  const rise = (yTop - g) / n, base = g - 0.15;
  B.group(x, base, z0, 0, () => {
    const h = yTop - base, a = w / 2, d = n * run;
    if (B.far) { B.tris(mat, [-a, h, 0, -a, 0, d, a, 0, d, -a, h, 0, a, 0, d, a, h, 0, -a, 0, 0, -a, 0, d, -a, h, 0, a, 0, 0, a, h, 0, a, 0, d]); return; }
    for (let i = 0; i < n; i++) B.box(mat, w, h - rise * i, run, 0, 0, run * (i + 0.5), 0, { jit: 0.03 });
  });
  return { n, rise, base };
}
