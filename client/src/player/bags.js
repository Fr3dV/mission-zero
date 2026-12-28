// Sacs : sac à dos, bandoulière, cabas. Les sangles suivent la surface réelle du vêtement (torso.js : surf).
import { smooth, lerp } from './mesh.js';
import { BONE, TILE, COL } from './rig.js';
import { garmentRing, torsoSkin } from './cloth.js';

const { H, SP, CH } = BONE;
const PROFILE = [[-1, -1.3], [-0.93, 1], [0.93, 1], [1, -1.3]]; // coupe d'une sangle : bords dans le tissu, dessus plat
/** Sangle : ruban le long de pts = [x, y, z, nx, ny, nz] (n = normale sortante), demi-largeur w, épaisseur th. */
function strap(mb, pts, w, o) {
  const n = pts.length, rows = o.closed ? n + 1 : n, A = new Float64Array(rows * 12), th = o.th || 0.006;
  for (let j = 0; j < rows; j++) {
    const p = pts[j % n], a = pts[o.closed ? (j - 1 + n) % n : Math.max(0, j - 1)], b = pts[o.closed ? (j + 1) % n : Math.min(n - 1, j + 1)];
    const tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2], nl = Math.hypot(p[3], p[4], p[5]) || 1, nx = p[3] / nl, ny = p[4] / nl, nz = p[5] / nl;
    let bx = ty * nz - tz * ny, by = tz * nx - tx * nz, bz = tx * ny - ty * nx; const l = Math.hypot(bx, by, bz) || 1; bx /= l; by /= l; bz /= l;
    for (let i = 0; i < 4; i++) { const [k, h] = PROFILE[i], m = (j * 4 + i) * 3; A[m] = p[0] + bx * k * w + nx * h * th; A[m + 1] = p[1] + by * k * w + ny * h * th; A[m + 2] = p[2] + bz * k * w + nz * h * th; }
  }
  mb.sheet(A, 4, rows, { tile: TILE.PLAIN, col: o.col, skin: o.skin, orient: false, uv: (i, j, u) => { u[0] = 0.3 + i * 0.1; u[1] = (j % 8) / 8; }, tone: (i) => (i === 0 || i === 3 ? 0.7 : 1) });
}

export function buildBag(mb, T, look, q) {
  /** Point posé sur le vêtement avec sa normale (la sangle épouse la pente du tissu). d : écart, s : côté. */
  const on = (x, y, back, d, s = 1) => { const f = (a, b) => T.surf(a, b, back), h = 0.02, g = back ? -1 : 1, nx = Math.max(-1.2, Math.min(1.2, (f(x + h, y) - f(x - h, y)) / (2 * h))), ny = Math.max(-1.2, Math.min(1.2, (f(x, y + h * 0.6) - f(x, y - h * 0.6)) / (1.2 * h))); return [s * x, y, f(x, y) - g * d, s * g * nx, g * ny, -g]; };
  const { M, G } = T, skin = torsoSkin(M, G), at = (y) => garmentRing(M, G, y, {}), z = (x, y, b) => T.surf(x, y, b);
  if (look.bag === 'dos') {
    const ks = lerp(1, 0.94, M.f), bag = (x, y, zz, S) => { S.b0 = CH; S.b1 = SP; S.w0 = smooth(1.02, 1.22, y); }, zb = Math.max(z(0, 1.3, true), z(0, 1.15, true)) - 0.008;
    // corps galbé : dos plat contre la veste, poche avant bombée, rabat arrondi
    const rows = [[1.0, 0.108, 0.06], [1.015, 0.13, 0.09], [1.08, 0.14, 0.108], [1.24, 0.142, 0.113], [1.36, 0.13, 0.092], [1.415, 0.108, 0.068], [1.44, 0.07, 0.04]];
    mb.tube((q ? rows : [rows[0], rows[2], rows[4], rows[6]]).map(([y, rx, d]) => ({ x: 0, y, z: zb + 0.012, rx: rx * ks, rf: 0.016, rb: d, n: 3.4 })), { seg: q ? 12 : 8, tile: TILE.BAG, col: COL.BAG, skin: bag, capTop: true, capBottom: true, v0: 1.0, v1: 1.44, warp: (u) => u });
    if (!q) { // de loin : deux bandes plates devant
      const o = G.quilt ? 0.02 : 0.013, x = M.shx - 0.066; for (const s of [-1, 1]) { const P = [on(x, T.topY(x) - 0.012, false, o, s), on(x + 0.006, 1.36, false, o, s), on(x + 0.02, 1.2, false, o, s), [s * (at(1.12).rx * 0.95 + 0.012), 1.12, -at(1.12).rf * 0.45, s, 0, -0.8]]; if (s < 0) P.reverse(); strap(mb, P, 0.019, { col: COL.BAG, skin, th: 0.006 }); }
      return;
    }
    mb.tube([[1.03, 0.086, 0.034], [1.05, 0.102, 0.055], [1.195, 0.102, 0.056], [1.213, 0.088, 0.036]].map(([y, rx, d]) => ({ x: 0, y, z: zb + 0.088, rx: rx * ks, rf: 0.03, rb: d, n: 3.6 })), { seg: 10, tile: TILE.PLAIN, col: COL.BAG, skin: bag, capTop: true, capBottom: true });
    mb.sweep([[-0.03, 1.43, 0.03], [-0.018, 1.462, 0.034], [0.018, 1.462, 0.034], [0.03, 1.43, 0.03]].map(([x, y, d]) => ({ x, y, z: zb + d, rx: 0.005, rz: 0.005 })), { seg: 5, tile: TILE.COTTON, col: COL.DARK, skin: bag });
    for (const s of [-1, 1]) {
      const pad = G.quilt ? 0.014 : 0.003, off = G.quilt ? 0.006 : G.collar === 'lapel' ? 0.009 : G.open ? 0.006 : 0, x = M.shx - 0.07 + (off > 0.008 ? 0.006 : 0), P = [], F = (px, y) => P.push(on(px, y, false, 0.004 + off, s)), top = T.topY(x), sr = at(1.1);
      P.push([s * (x - 0.016), 1.4, zb + 0.014, 0, 0.6, 1], [s * x, top - 0.02, z(x, top - 0.02, true) + 0.003 + off, 0, 0.7, 1], [s * x, top + 0.004 + off, 0.034, 0, 1, 0.3], [s * (x + 0.001), top + 0.004 + off, -0.012, 0, 1, -0.2], [s * (x + 0.002), 1.452, z(x, 1.452, false) - 0.006 - off, 0, 0.9, -1]); F(x + 0.003, 1.43);
      F(x + 0.006, 1.37); F(x + 0.014, 1.28); F(x + 0.022, 1.19);
      P.push([s * (sr.rx * 0.93 + 0.003 + pad), 1.13, -sr.rf * 0.5 - pad, s, 0, -0.8], [s * (sr.rx + 0.002 + pad), 1.09, 0.005, s, 0, 0], [s * (sr.rx * 0.92 + pad), 1.066, zb * 0.62, s, 0, 0.6], [s * 0.118 * ks, 1.05, zb + 0.03, s, 0, 0.4]);
      if (s < 0) P.reverse();
      strap(mb, P, 0.0185, { col: COL.BAG, skin, th: 0.007 });
    }
  } else if (look.bag === 'bandouliere') {
    // sangle en travers du buste (épaule droite → hanche gauche) et sacoche souple contre la hanche
    const n = q ? 20 : 12, lf = q ? 0 : 0.006, pts = [], y0 = 0.985, x0 = -(at(1.0).rx + 0.004), x1 = M.shx - 0.07, yt = T.topY(x1) + 0.006;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, k = 0.5 + 0.5 * Math.cos(a), back = Math.sin(a) > 0, x = lerp(x0, x1, k), y = lerp(y0, yt, Math.pow(k, 0.92)), e = Math.abs(Math.sin(a));
      const zz = z(x, Math.min(y, yt - 0.02), back) + (G.quilt ? (G.open && !back ? 0.027 : 0.015) : !back && (G.open || G.collar === 'lapel') ? 0.011 : back ? 0.002 : 0.005 + 0.007 * smooth(0.72, 0.9, k)) * (back ? 1 : -1) + (back ? lf : -lf), w = e < 0.25 ? e / 0.25 : 1; pts.push([x, y, lerp(k > 0.5 ? 0.01 : 0, zz, w), k > 0.5 ? 0.2 * (1 - w) : -(1 - w), k > 0.5 ? 1 - w : 0, back ? w : -w]);
    }
    strap(mb, pts, 0.015, { col: COL.DARK, skin, closed: true });
    const hx = -(at(0.94).rx + 0.034 + (G.long ? 0.02 : 0)), rows = [[0.83, 0.026, 0.08], [0.842, 0.036, 0.1], [0.9, 0.04, 0.112], [0.965, 0.034, 0.108], [0.985, 0.022, 0.095]];
    mb.tube((q ? rows : [rows[0], rows[2], rows[4]]).map(([y, rx, d]) => ({ x: hx, y, z: 0.012, rx, rf: d, rb: d, n: 3.4 })), { seg: q ? 14 : 6, tile: TILE.BAG, col: COL.BAG, skin: [H], capTop: true, capBottom: true });
    if (q) mb.box(hx - 0.037, 0.945, 0.012, 0.007, 0.045, 0.1, { tile: TILE.PLAIN, col: COL.BAG, skin: [H], n: 5, seg: 6 }); // rabat
  } else if (look.bag === 'tote') {
    // cabas sous l'aisselle, entre les côtes et le bras. Chaque anse passe sur le trapèze, puis descend sur le buste devant et derrière
    // l'emmanchure : elle ne touche ni l'épaule ni la manche, le bras peut reculer.
    const thick = (G.quilt ? 0.017 : 0) + (G.collar === 'lapel' || G.open ? 0.009 : 0.003), side = (y) => Math.max(at(y).rx, at(y + 0.05).rx), bz = 0.022, y1 = 1.045, x0 = Math.max(side(0.83), side(0.9), side(0.97)) + 0.03;
    const sk = (x, y, zz, S) => { S.b0 = SP; S.b1 = H; S.w0 = 0.5; }, sx = (y) => x0 + (y - 0.92) * 0.03, sks = (x, y, zz, S) => (y < 1.1 && x > side(y) * 0.8 ? sk(x, y, zz, S) : skin(x, y, zz, S));
    const rows = [[0.768, 0.014, 0.112], [0.778, 0.023, 0.126], [0.88, 0.026, 0.134], [0.985, 0.019, 0.138], [y1, 0.011, 0.138]];
    mb.tube((q ? rows : [rows[0], rows[2], rows[4]]).map(([y, rx, d]) => ({ x: sx(y), y, z: bz, rx, rf: d, rb: d, n: 3 })), { seg: q ? 14 : 6, tile: TILE.PLAIN, col: COL.BAG, skin: sk, capTop: true, capBottom: true, v0: 0.768, v1: y1 });
    for (const d of q ? [-1, 1] : [0]) { // de loin : les deux anses n'en font qu'une
      const xt = M.shx - 0.072 + d * 0.012, top = T.topY(xt), yb = 1.02, P = [], xe = sx(y1) + d * 0.011;
      const F = (y, back) => { const t = Math.max(0, (1.36 - y) / (1.36 - yb)), x = lerp(xt + 0.006, xe, Math.pow(t, 1.35)), r = side(y); if (x < r * 0.86) P.push(on(x, y, back, thick + (q ? 0.0015 : 0.008))); else { const p = on(r * 0.86, y, back, thick); p[0] = Math.max(x, r * 0.86); p[2] = lerp(p[2], bz + (back ? 0.07 : -0.07), smooth(0.5, 1, t)); p[3] = 0.8; P.push(p); } };
      const down = (back) => (q ? [top - 0.014, 1.42, 1.36, 1.3, 1.24, 1.18, 1.11] : [top - 0.02, 1.36, 1.22]).map((y) => [y, back]), end = (back) => P.push([xe, yb, bz + (back ? 0.07 : -0.07), d || 1, 0, 0]);
      end(false); down(false).reverse().forEach((p) => F(...p));
      P.push([xt, top + thick + 0.002, -0.004, 0, 1, -0.2], [xt, top + thick + 0.002, 0.03, 0, 1, 0.3]);
      down(true).forEach((p) => F(...p)); end(true);
      strap(mb, P, q ? 0.0105 : 0.02, { col: COL.BAG, skin: sks });
    }
  }
}
