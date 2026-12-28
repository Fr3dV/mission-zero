// Barbe, bonnet, casquette, casque audio, lunettes, boucles d'oreilles : posés sur le crâne commun (skull.js) et sur le visage.
import { BONE, TILE, COL } from './rig.js';
import { smooth, lerp } from './mesh.js';
import { facePoint, features } from './head.js';
import { HairKit, at } from './hairkit.js';

const { HD } = BONE, SK = [HD];
/** Bord inférieur des couvre-chefs sur la nuque et au front : au-dessus, les cheveux sont plaqués (hairkit.js). */
export const HAT_Y = { bonnet: 1.683, casquette: 1.715 };

const c = (v) => () => v, front = (d) => 0.5 + 0.5 * Math.cos(d / 57.2958);

function hats(mb, look, q) {
  const K = new HairKit({ q }), k = look.cut | 0;
  if (look.hat === 'bonnet') {
    const lo = (d) => lerp(1.667, 1.716, front(d)), up = (h) => (d) => lo(d) + h, nu = q ? 22 : 10, pull = k % 2 ? 9 : 4;
    // revers, puis la calotte un peu haute et penchée vers l'arrière
    K.tile = TILE.KNITS; K.shell([[lo, c(6), 0], [lo, c(15.5), 0], [up(0.014), c(17.5), 0.03], [up(0.028), c(16.5), 0.065], [up(0.0295), c(11), 0.07]], nu);
    const y = (f) => (d) => { const a = up(0.028)(d); return lerp(a, 1.7799, 1 - Math.pow(1 - f, 1.5)); };
    K.tile = TILE.KNITS; K.shell([[y(0), c(10), 0.1], [y(0.16), c(14.5), 0.25], [y(0.34), (d) => 16 + pull * 0.4 * (1 - front(d)), 0.45], [y(0.55), (d) => 18 + pull * (1 - front(d)), 0.65], [y(0.78), (d) => 19 + pull, 0.85], [c(1.78), (d) => 18 + pull, 1]], nu);
    if (k === 1 && q) { K.tile = TILE.KNITS; K.bun([0, 1.819, 0.014], 0.021, { axis: [0, 1, 0.1], amp: 0.12, swirl: 0.3, flat: 0.9 }); }
  } else if (look.hat === 'casquette') {
    const lo = (d) => lerp(1.7, 1.722, front(d)), y = (f) => (d) => lerp(lo(d), 1.7799, 1 - Math.pow(1 - f, 1.55)), nu = q ? 24 : 10;
    K.tile = TILE.GLASSES; K.shell([[lo, c(4), 0], [lo, c(9.5), 0], [y(0.14), (d) => 11.5 + 3 * front(d), 0.18], [y(0.34), (d) => 12.5 + 6.5 * front(d), 0.4], [y(0.56), (d) => 13 + 6 * front(d), 0.62], [y(0.8), c(14.5), 0.85], [c(1.78), c(14), 1]], nu);
    // visière bombée, avec une épaisseur
    const nx = q ? 10 : 4, nz = q ? 3 : 1, P = K.P, N = K.N;
    for (const [dy, sgn] of q ? [[0, 1], [-0.0032, -1]] : [[0, 1]]) {
      const base = K.mb.count;
      for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
        const a = (-1 + 2 * i / nx), v = j / nz, ang = a * 1.02, out = 0.066 * Math.pow(Math.max(0, 1 - a * a), 0.45);
        const w = Math.pow(Math.max(0, 1 - a * a), 0.45), e = at(ang * 57.3, lo(ang * 57.3) + 0.0035); K.surf(e[0], e[1], e[2], 9.2); const x0 = P[0], z0 = P[2], yb = P[1];
        P[0] = x0 * (1 + 0.06 * v * w); P[1] = yb - v * 0.0135 * w + dy * (1 - 0.4 * v) * (0.3 + 0.7 * w); P[2] = z0 - out * v; N[0] = 0; N[1] = sgn; N[2] = -0.2;
        K.vert(0.5 + a * 0.45, 0.06 + 0.1 * v, 1, COL.HAT);
      }
      K.seal(base, nx + 1, nz + 1);
    }
    if (q) K.bun([0, 1.7945, 0.007], 0.0055, { axis: [0, 1, 0], swirl: 0 , amp: 0 });
  }
  for (let i = 0; i < K.mb.tn.length; i++) K.mb.tn[i] = 1; // COL.HAT n'est jamais nuancée (repeinte par les missions)
  for (let i = 0; i < K.mb.col.length; i++) K.mb.col[i] = COL.HAT;
  K.mb.toned = false;
  return K.mb;
}
const HATS = new Map();

/**
 * Barbe pleine (2) ou moustache et bouc (3), par-dessus l'ombre de barbe peinte. La barbe pleine monte jusqu'à la patte en s'affinant : à l'arrière
 * et sur la joue, elle passe du poil à la peau sur deux colonnes ; dessous, un rang de plus la referme vers le cou. De loin : la même, en gros.
 */
function beard(mb, M, look, q) {
  const F = features(M, look), P = [0, 0, 0], full = look.beard === 2, V = look.cut | 0, long = full && V % 2 ? 1 : 0;
  const put = (x, Y, off, u, v, tone, dy = 0, col = COL.BROW) => { facePoint(F, x, Y, off, P); mb.tone = tone * 1.35; /* BROW : teinte naturelle foncée */ mb.vert(P[0], P[1] + dy, P[2], TILE.HAIR, u, v, SK, col); mb.tone = 1; };
  if (full || V % 2) { // collier et menton : cannelures verticales, bord haut le long de la joue
    const nu = full ? (q ? 28 : 8) : q ? 10 : 2, nv = full ? (q ? 5 : 2) : q ? 4 : 1, X = full ? 0.0745 : 0.019, under = full ? 1 : 0, base = mb.count, w = q ? 7 : 2;
    for (let j = 0; j <= nv + under; j++) for (let i = 0; i <= nu; i++) {
      const a = -1 + 2 * i / nu, aa = Math.abs(a), v = Math.min(1, j / nv), in_ = j > nv, ridge = q ? i % 2 : 0.5, x = Math.sin(a * 1.45) / Math.sin(1.45) * X * (full ? 1 : (0.72 + 0.28 * Math.sin(Math.PI * Math.min(1, 0.15 + v))) * (1 - 0.3 * v * v));
      const top = full ? lerp(1.5855, 1.647, smooth(0.3, 0.92, aa)) + 0.012 * smooth(0.88, 1, aa) + 0.006 * smooth(0.22, 0.34, aa) * (1 - smooth(0.34, 0.6, aa)) : 1.5865, bot = full ? lerp(1.5435, 1.584, smooth(0.8, 1, aa)) : 1.5435;
      const Y = lerp(top, bot, v), th = (full ? lerp(0.0075, 0.0006, smooth(0.42, 0.95, aa)) + 0.004 * long * (1 - aa) : 0.006) * Math.sin(Math.PI * Math.min(1, 0.06 + v * 0.8)) * lerp(0.92 + 0.14 * ridge, 1, smooth(0.8, 1, aa)) + (q ? 0.0003 : 0.0022 * (1 - 0.6 * aa));
      const drop = -(0.003 + (0.005 + 0.011 * long) * (1 - aa * aa)) * (1 - smooth(0.7, 1, aa)), k = i % (2 * w), u = 0.08 + 0.84 * (k > w ? 2 * w - k : k) / w; // brins fins : la tuile va et vient plusieurs fois
      const col = !full ? (j ? COL.BROW : COL.HAIR2) : aa > 0.99 ? COL.SKIN : aa > (q ? 0.8 : 0.99) || !j ? COL.HAIR2 : COL.BROW;
      put(x, Y, in_ ? -0.026 * (1 - 0.7 * aa) : th, u, 0.9 - v * 0.75, (col === COL.SKIN ? 0.87 : lerp(0.88, 1.02, ridge) * lerp(1.05, 0.92, v)) * (in_ ? 0.7 : 1), in_ ? drop * 0.6 : v === 1 ? drop : 0, col);
    }
    grid(mb, base, nu + 1, nv + 1 + under);
  }
  const base = mb.count, nu = q ? 12 : 4; // moustache
  for (let j = 0; j <= 2; j++) for (let i = 0; i <= nu; i++) { const a = -1 + 2 * i / nu, aa = Math.abs(a), v = j / 2; put(a * (full ? 0.031 : 0.0275), lerp(1.6205, 1.6095, 0.5 + (v - 0.5) * (1 - 0.72 * Math.pow(aa, 2.5))) - aa * aa * ((full ? 0.0078 : 0.0066) - 0.0014 * (look.smile | 0)) - (1 - aa) * 0.0004, (j === 1 ? 0.0052 : 0.0008) * (1 - 0.75 * aa * aa) * (0.88 + 0.24 * (q ? i % 2 : 0.5)) + (q ? 0.0008 : 0.0026), 0.2 + 0.6 * i / nu, 0.75 - 0.4 * v, (q ? lerp(0.88, 1.02, i % 2) : 0.95) * (aa < 0.08 ? 0.82 : 1)); }
  grid(mb, base, nu + 1, 3);
}
/** Triangles d'une grille tournée vers l'avant (−Z) dans son ensemble. */
function grid(mb, base, cols, rows) {
  const i0 = mb.idx.length, p = mb.p, idx = mb.idx; mb.quadGrid(base, cols, rows); let s = 0;
  for (let t = i0; t < idx.length; t += 3) { const a = idx[t] * 3, b = idx[t + 1] * 3, d = idx[t + 2] * 3; s += (p[b] - p[a]) * (p[d + 1] - p[a + 1]) - (p[b + 1] - p[a + 1]) * (p[d] - p[a]); }
  if (s > 0) for (let t = i0; t < idx.length; t += 3) { const k = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = k; }
}

function glasses(mb, M, look, q) {
  const sun = look.glasses === 2, round = ((look.face | 0) + (look.nose | 0)) % 2, hw = 0.0215 + (sun ? 0.0022 : 0), hh = (round ? 0.0185 : 0.0152) + (sun ? 0.0012 : 0), n = q ? 13 : 8, y0 = 1.6655, e = round ? 2.1 : 3.4;
  const Z = (x) => -0.1035 + 9 * x * x, sp = (v) => Math.sign(v) * Math.pow(Math.abs(v), 2 / e);
  for (const s of [-1, 1]) {
    const pts = []; for (let i = 0; i < n; i++) { const a = i / n * 6.2832, x = s * 0.0325 + sp(Math.cos(a)) * hw, y = y0 + sp(Math.sin(a)) * hh * (Math.sin(a) < 0 ? 1 : 0.92); pts.push({ x, y, z: Z(x), rx: sun ? 0.0017 : 0.0013 }); }
    if (q) mb.sweep(pts, { seg: 3, closed: true, tile: TILE.STUBBLE, col: COL.GLASS, skin: SK, up: [0, 0, 1] });
    if (sun || !q) { const base = mb.count; if (sun) { mb.vert(s * 0.0325, y0, Z(0.0325) - 0.0012, TILE.EYES, 0.99, 0.03, SK, COL.DARK); for (let i = 0; i <= n; i++) { const p = pts[i % n]; mb.vert(p.x, p.y, p.z, TILE.EYES, 0.99, 0.03, SK, COL.DARK); } for (let i = 0; i < n; i++) mb.idx.push(base, base + 1 + i, base + 2 + i); } }
    if (q) mb.sweep([[0.0535, 0.0775], [0.0725, 0.062], [0.0805, 0.02], [0.0815, -0.012], [0.0795, -0.03]].map(([x, z], i) => ({ x: s * x, y: y0 + 0.0075 - (i === 4 ? 0.006 : 0), z: -z, rx: 0.0012, rz: 0.0021 })), { seg: 3, tile: TILE.STUBBLE, col: COL.GLASS, skin: SK, up: [0, 1, 0] });
  }
  if (q) mb.sweep([-0.0115, -0.004, 0.004, 0.0115].map((x) => ({ x, y: y0 + 0.004 - 40 * x * x, z: Z(x) - 0.001, rx: 0.0013 })), { seg: 3, tile: TILE.STUBBLE, col: COL.GLASS, skin: SK, up: [0, 0, 1] });
}

export function buildGear(mb, M, look, q, piece) {
  if (look.beard > 1) beard(mb, M, look, q); // l'ombre de barbe est peinte sur le visage (head.js)
  if (look.hat !== 'none') { const key = look.hat + (look.cut | 0) + q; let h = HATS.get(key); if (!h) HATS.set(key, h = hats(mb, look, q)); mb.append(h); }
  if (look.phones && q) { // casque audio : arceau par-dessus les cheveux, coussinets sur les oreilles
    const t = piece ? piece.top : 0.002, path = [], R = 0.0985, H = 0.108 + t;
    for (let i = 0; i <= 10; i++) { const a = -1.72 + 3.44 * i / 10; path.push({ x: Math.sin(a) * R, y: 1.675 + Math.max(-0.012, Math.cos(a)) * H, z: 0.012, rx: 0.0095, rz: 0.0042 }); }
    mb.sweep(path, { seg: 4, tile: TILE.STUBBLE, col: COL.GLASS, skin: SK, up: [0, 0, 1] });
    for (const s of [-1, 1]) mb.sweep([[0.081, 0.025, 0.031], [0.093, 0.026, 0.032], [0.099, 0.022, 0.028], [0.106, 0.014, 0.019]].map(([x, rx, rz], j) => ({ x: s * x, y: 1.662, z: 0.013, rx, rz, col: j < 2 ? COL.DARK : COL.GLASS })), { seg: 9, tile: TILE.STUBBLE, col: COL.GLASS, skin: SK, caps: true, up: [0, 1, 0] });
  }
  if (look.glasses === 2 || (look.glasses && q)) glasses(mb, M, look, q);
  if (look.earring && q && !(piece && piece.noEars) && look.hat !== 'bonnet') for (const s of [-1, 1]) mb.sweep([{ x: s * 0.0815, y: 1.6385, z: 0.0065, rx: 0.0006 }, { x: s * 0.0825, y: 1.6365, z: 0.0062, rx: 0.0024 }, { x: s * 0.0835, y: 1.6335, z: 0.006, rx: 0.0022 }, { x: s * 0.0835, y: 1.632, z: 0.006, rx: 0.0005 }], { seg: 5, tile: TILE.STUBBLE, col: COL.GEM, skin: SK });
}
