// Chaussures : contours du pied empilés de la semelle à la cheville (aucune encoche), construites une fois par modèle.
import { MeshBuilder, smooth, lerp } from './mesh.js';
import { BONE, TILE, COL, HIPX } from './rig.js';
import { trouserCut } from './legs.js';

const { FTL, FTR, SL, SR } = BONE, MIRROR = []; MIRROR[FTR] = FTL; MIRROR[SR] = SL;
/** La semelle suit le pied ; la tige des chaussures montantes suit peu à peu le tibia (sinon elle traverse le pantalon). */
const skin = (x, y, z, S) => { S.b0 = FTR; S.b1 = SR; S.w0 = 1 - smooth(0.095, 0.155, y); };
const CACHE = new Map();
/** Demi-largeur du pied pour t = 0 (pointe) … 1 (talon). */
const width = (t, sl) => (t < 0.32 ? lerp(sl ? 0.034 : 0.043, 0.05, smooth(0, 0.32, t)) : t < 0.68 ? lerp(0.05, 0.038, smooth(0.32, 0.68, t)) : lerp(0.038, 0.036, smooth(0.68, 1, t)));
// rangées : [hauteur, pointe z, talon z, largeur, couleur, nuance de tuile] ; S semelle, U tige, A accent, K chaussette
const S = COL.SOLE, U = COL.SHOE, A = COL.SHOE2, D = COL.DARK;
// dip : creux de la tige sous les malléoles ; tile : dessus dessiné (rien : cuir lisse) ; laces : lacets en relief [rangées]
const KINDS = {
  baskets: { rows: [[0.003, -0.192, 0.078, 0.93, S], [0.012, -0.203, 0.086, 1.07, S], [0.03, -0.202, 0.087, 1.08, S], [0.031, -0.197, 0.081, 1.0, U], [0.049, -0.188, 0.081, 0.98, U], [0.065, -0.156, 0.075, 0.91, U], [0.08, -0.114, 0.067, 0.87, U], [0.094, -0.08, 0.061, 0.9, U], [0.094, -0.08, 0.061, 0.9, A], [0.11, -0.06, 0.062, 1.0, A], [0.112, -0.052, 0.054, 0.88, D], [0.09, -0.044, 0.046, 0.7, D]], toe: 0.014, dip: 0.012, tile: TILE.SNEAKER, laces: 1 },
  montantes: { rows: [[0.003, -0.192, 0.078, 0.93, S], [0.012, -0.2, 0.084, 1.06, S], [0.029, -0.2, 0.085, 1.07, S], [0.03, -0.195, 0.08, 1.0, U], [0.049, -0.186, 0.079, 0.98, U], [0.066, -0.15, 0.073, 0.9, U], [0.084, -0.108, 0.066, 0.86, U], [0.108, -0.074, 0.061, 0.92, U], [0.136, -0.056, 0.061, 1.02, U], [0.138, -0.048, 0.053, 0.9, D], [0.11, -0.04, 0.05, 0.75, D]], toe: 0.012, dip: 0.006, tile: TILE.SNEAKER, laces: 1 },
  bottines: { rows: [[0.002, -0.186, 0.076, 0.94, S], [0.018, -0.196, 0.081, 1.03, S], [0.024, -0.196, 0.081, 1.03, S], [0.025, -0.191, 0.077, 0.98, U], [0.045, -0.183, 0.078, 0.96, U], [0.063, -0.142, 0.074, 0.92, U], [0.084, -0.098, 0.067, 0.93, U], [0.11, -0.062, 0.056, 0.98, U], [0.165, -0.0455, 0.05, 1.08, U], [0.169, -0.0415, 0.0445, 0.98, D], [0.13, -0.04, 0.042, 0.88, D]], heel: 0.016, toe: 0.01, tile: TILE.SHOE },
  // sous un pantalon qui tombe sur la chaussure, la tige cachée n'est pas construite
  bottinesBasses: { rows: [[0.002, -0.186, 0.076, 0.94, S], [0.018, -0.196, 0.081, 1.03, S], [0.024, -0.196, 0.081, 1.03, S], [0.025, -0.191, 0.077, 0.98, U], [0.045, -0.183, 0.078, 0.96, U], [0.063, -0.142, 0.073, 0.91, U], [0.082, -0.096, 0.064, 0.89, U], [0.1, -0.066, 0.056, 0.88, U], [0.102, -0.058, 0.05, 0.78, D], [0.085, -0.05, 0.046, 0.65, D]], heel: 0.016, toe: 0.01, tile: TILE.SHOE },
  derbies: { rows: [[0.002, -0.198, 0.074, 0.88, S], [0.012, -0.208, 0.078, 0.98, S], [0.017, -0.208, 0.078, 0.98, S], [0.018, -0.202, 0.073, 0.91, U], [0.036, -0.19, 0.073, 0.9, U], [0.052, -0.142, 0.068, 0.85, U], [0.068, -0.098, 0.061, 0.83, U], [0.084, -0.066, 0.055, 0.9, U], [0.086, -0.056, 0.05, 0.8, D], [0.07, -0.046, 0.046, 0.66, D]], heel: 0.018, toe: 0.01, dip: 0.012, sleek: 1, tile: TILE.SHOE },
  talons: { rows: [[0.002, -0.186, 0.066, 0.82, S], [0.008, -0.192, 0.07, 0.88, S], [0.009, -0.19, 0.068, 0.86, U], [0.024, -0.178, 0.069, 0.86, U], [0.036, -0.14, 0.069, 0.83, U], [0.05, -0.094, 0.067, 0.8, U], [0.05, -0.088, 0.06, 0.7, D], [0.03, -0.08, 0.055, 0.6, D]], heel: 0.042, toe: 0.004, dip: 0.01, sleek: 1 },
};
function shoeMesh(kind, q) {
  const key = kind + q, hit = CACHE.get(key);
  if (hit) return hit;
  const mb = new MeshBuilder(), Kd = KINDS[kind], all = Kd.rows, k0 = all.findIndex((r) => r[4] !== S), rows = q ? all : [0, k0 - 1, k0, k0 + 1, all.length > 9 ? 6 : 4, all.length - 3].filter((v, i, a) => a.indexOf(v) === i).map((i) => all[i]);
  const yU = Kd.rows[k0][0], yT = Math.max(...all.filter((r) => r[4] !== D).map((r) => r[0])), seg = q ? 12 : 8, cols = seg + 1, P = new Float64Array(cols * rows.length * 3), heel = Kd.heel || 0;
  rows.forEach(([y, zt, zh, w], j) => {
    for (let i = 0; i < cols; i++) {
      const a = (i / seg) * Math.PI * 2, zc = (zt + zh) / 2, L = (zh - zt) / 2, c = Math.cos(a), s = Math.sin(a), z = zc + L * c, t = (z + 0.2) / 0.285, n = (j * cols + i) * 3;
      const lift = heel * smooth(-0.03, 0.02, z) * (y > 0.01 || kind === 'talons' ? 1 : 0) + (Kd.toe || 0) * Math.pow(smooth(-0.09, -0.205, z), 1.6) + (kind === 'talons' ? heel * 0.5 * smooth(-0.14, -0.03, z) * smooth(0.02, -0.03, z) : 0);
      P[n] = HIPX + Math.sign(s) * Math.pow(Math.abs(s), 0.72) * width(Math.max(0, Math.min(1, t)), Kd.sleek) * w + 0.008 * smooth(0, -0.2, z) - (z < -0.12 && s > 0 ? 0.004 * smooth(-0.12, -0.19, z) : 0);
      P[n + 1] = y + lift - (Kd.dip || 0) * s * s * smooth(yU + 0.5 * (yT - yU), yT, y); P[n + 2] = z;
    }
  });
  const nS = rows.filter((r) => r[4] === S).length, vy = (y) => Math.min(1, (y - yU) / (yT - yU));
  mb.sheet(P.subarray(0, cols * nS * 3), cols, nS, { tile: TILE.RUBBER, col: S, skin: [FTR], uv: (i, j, w) => { w[0] = i / seg; w[1] = j / (nS - 1); } });
  mb.sheet(P.subarray(cols * nS * 3), cols, rows.length - nS, { tile: Kd.tile || TILE.LEATHER, col: (i, j) => rows[nS + j][4], skin, uv: (i, j, w, x, y) => { w[0] = i / seg; w[1] = Kd.tile ? vy(rows[nS + j][0]) : 0.2 + y * 3; } });
  if (q && Kd.laces) for (let k = 0; k < 3; k++) { // lacets : petites bandes claires posées sur la languette
    const f = nS + 1.35 + k * 0.85, L = new Float64Array(18), at = (c, r, m) => { const j = Math.floor(r), t = r - j; for (let d = 0; d < 3; d++) L[m * 3 + d] = lerp(P[(j * cols + c) * 3 + d], P[((j + 1) * cols + c) * 3 + d], t); };
    [0, 0.24].forEach((dr, e) => [-1, 0, 1].forEach((c, i) => { const m = e * 3 + i; at(seg / 2 + c, f + dr, m); L[m * 3 + 1] += 0.0035; L[m * 3 + 2] -= 0.002; if (c) L[m * 3] = lerp(L[m * 3], HIPX + 0.004, 0.18); }));
    mb.sheet(L, 3, 2, { tile: TILE.PLAIN, col: COL.WHITE, skin, orient: 'radial', uv: (i, j, w) => { w[0] = 0.3 + i * 0.2; w[1] = 0.4 + j * 0.05; } });
  }
  // dessous
  const c = mb.vert(HIPX, rows[0][0] + 0.004, -0.06, TILE.RUBBER, 0.5, 0.1, [FTR], S), i0 = mb.idx.length;
  for (let i = 0; i < seg; i++) mb.idx.push(c, i + 1, i);
  mb.orient(i0, 0, 'vol');
  if (kind === 'talons') mb.tube([[0.001, 0.012], [0.02, 0.013], [0.05, 0.026]].map(([y, r]) => ({ x: HIPX, y, z: 0.048, rx: r, rf: r * 0.9, rb: r * 0.8 })), { seg: q ? 8 : 5, tile: TILE.RUBBER, col: S, skin: [FTR], capBottom: true });
  CACHE.set(key, mb);
  return mb;
}
export function buildShoes(mb, look, q) {
  const bare = look.bottom === 'short' || look.bottom === 'jupe' || look.bottom === 'none', cut = trouserCut(look), over = !bare && (cut === 'droit' || cut === 'ample'); // pantalon qui recouvre la cheville
  const kind = look.shoes === 'baskets' && look.fit === 2 && !bare ? 'montantes' : look.shoes === 'bottines' && over ? 'bottinesBasses' : KINDS[look.shoes] ? look.shoes : 'baskets';
  const m = shoeMesh(kind, q); for (const s of [1, -1]) mb.appendSide(m, s, 0, MIRROR);
}
