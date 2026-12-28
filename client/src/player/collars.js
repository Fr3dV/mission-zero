// Encolures, cols, capuches, revers, devants ouverts, ceintures, écharpes : posés sur la grille du buste (torso.js).
import { frontZ, smooth, lerp } from './mesh.js';
import { TILE, COL, range } from './rig.js';
import { garmentRing, torsoSkin, openHalf, lapelFoot, BT } from './cloth.js';
import { neckBand, collarSkin } from './torso.js';

const backness = (u) => 0.5 + 0.5 * Math.cos(u * Math.PI * 2); // 1 au dos, 0 devant

// ------------------------------------------------------------------------------------------------ capuche tombée
// profils (écart radial, hauteur) du bord de l'encolure jusqu'au pied de la capuche : dos, épaule, devant
const HOOD = [
  [[0, -0.004], [0.01, 0.022], [0.03, 0.004], [0.058, 0.03], [0.08, 0.018], [0.09, -0.03], [0.076, -0.082], [0.028, -0.118]],
  [[0, -0.004], [0.006, 0.02], [0.02, 0.016], [0.034, 0.024], [0.05, 0.016], [0.057, -0.004], [0.052, -0.02], [0.038, -0.034]],
  [[0, -0.004], [0.004, 0.012], [0.01, 0.014], [0.015, 0.012], [0.02, 0.006], [0.022, -0.004], [0.02, -0.014], [0.01, -0.024]],
];
function hood(mb, T, q, col) {
  const { G } = T, js = q ? [0, 1, 2, 3, 5, 6, 7] : [1, 3, 5, 7], w3 = [0, 0, 0];
  const L = js.map(() => [0, 0]);
  neckBand(mb, T, L, {
    tile: TILE.COTTON, col, v0: 0.05, v1: 0.95,
    disp: (A, t, u, j) => {
      const b = backness(u), wb = smooth(0.52, 0.97, b), wf = smooth(0.5, 0.08, b), ws = 1 - wb - wf; w3[0] = wb; w3[1] = ws; w3[2] = wf;
      let dr = 0, dy = 0; for (let k = 0; k < 3; k++) { dr += HOOD[k][js[j]][0] * w3[k]; dy += HOOD[k][js[j]][1] * w3[k]; }
      const x = A[t], z = A[t + 2] - 0.013, l = Math.hypot(x, z) || 1, k = 1 + dr / l;
      A[t] = x * lerp(k, 1 + (dr * 1.12) / l, wb); A[t + 2] = z * k + 0.013 + 0.012 * wb * smooth(3, 6, js[j]); A[t + 1] += dy - 0.004 * wb * (js[j] === 5 ? 1 : 0);
    },
    tone: (i, j) => [0.62, 0.8, 0.5, 1, 1, 1, 0.94, 0.7][js[j]],
  });
  if (q && !G.open) for (const s of [-1, 1]) { // cordons
    const pts = [0, 0.34, 0.67, 1].map((t) => { const y = 1.462 - 0.13 * t, x = s * (0.026 + 0.012 * t + 0.004 * Math.sin(t * 5 + s)); return { x, y, z: T.surf(x, y, false) - 0.006, rx: 0.0032, rz: 0.0032 }; });
    mb.sweep(pts, { seg: 3, tile: TILE.PLAIN, col: COL.INNER, skin: collarSkin });
  }
}

/** Devant ouvert : le vêtement du dessous apparaît entre deux bords en relief. */
function openFront(mb, T, q, col) {
  const { M, G } = T, skin = torsoSkin(M, G), y0 = G.hem - 0.004, y1 = T.P[((T.rows - 1) * T.cols + T.C / 2) * 3 + 1] + 0.004, nv = q ? 9 : 4;
  const w = (y) => openHalf(G, y);
  const lift = G.quilt ? 0.014 : 0.0015, zc = (y, x) => T.surf(x, y, false) - lift;
  mb.patch((u, v, o) => { const y = lerp(y0 - 0.004, y1, v), x = (u - 0.5) * 2 * w(y); o[0] = x; o[1] = y; o[2] = zc(y, x) - 0.0035 - (q ? 0 : 0.007 * smooth(1.08, 0.99, y)); /* de loin, devant les facettes du pantalon */ }, { nu: q ? 4 : 2, nv, tile: TILE.COTTON, col: COL.INNER, skin, uv: (u, v, o) => { o[0] = 0.3 + u * 0.4; o[1] = 0.3 + 0.4 * v; } });
  if (!q) return;
  const rows = nv + 1, A = new Float64Array(4 * rows * 3), ds = [-0.003, 0, 0.008, 0.026], dz = [-0.001, -0.011, -0.012, 0.007];
  for (let j = 0; j < rows; j++) { const y = lerp(y0 - 0.002, y1 + 0.004, j / nv); for (let i = 0; i < 4; i++) { const x = w(y) + ds[i], n = (j * 4 + i) * 3; A[n] = x; A[n + 1] = y; A[n + 2] = zc(y, x) + dz[i]; } }
  if (!G.jean) { // rubans de la fermeture, juste au bord
    const Z = new Float64Array(2 * rows * 3); for (let j = 0; j < rows; j++) for (let i = 0; i < 2; i++) { const n = (j * 4) * 3, m = (j * 2 + i) * 3; Z[m] = A[n] - (i ? 0.0005 : 0.0065); Z[m + 1] = A[n + 1]; Z[m + 2] = A[n + 2] - (i ? 0.009 : 0.0045); }
    for (const s of [1, -1]) mb.sheet(Z, 2, rows, { sx: s, tile: TILE.PLAIN, col: COL.METAL, skin, orient: 'radial', uv: (i, j, o) => { o[0] = 0.4 + 0.1 * i; o[1] = (j % 8) / 8; } });
  }
  for (const s of [1, -1]) mb.sheet(A, 4, rows, { sx: s, tile: G.sl, col, skin, orient: 'radial', uv: (i, j, o) => { o[0] = 0.3 + i * 0.02; o[1] = j / nv; } });
}

/** Bande horizontale plaquée sur le vêtement (ceinture, lien). */
export function hoop(mb, M, G, y, h, off, o) {
  mb.tube([-1, -0.6, 0.6, 1].map((k) => { const r = garmentRing(M, G, y + k * h, {}), e = off * (Math.abs(k) === 1 ? 0 : 1); r.rx += e; r.rf += e; r.rb += e; return r; }), o);
}

function lapels(mb, T, look, q) {
  const { M, G } = T, skin = torsoSkin(M, G), veste = G.top === 'veste', openCoat = G.top === 'manteau' && G.fit === 2;
  const vy0 = lapelFoot(G), vy1 = 1.468, vw = 1.17, half = (y) => Math.max(0.004, openHalf(G, y));
  const z = (x, y) => T.surf(x, y, false), nv = q ? 6 : 3;
  const panel = (ya, yb, n, col) => mb.patch((u, v, o) => { const y = lerp(ya, yb, v), x = (u - 0.5) * 2 * half(Math.min(y, vy1)); o[0] = x; o[1] = y; o[2] = z(x, Math.min(y, 1.466)) - 0.003 - (y > 1.466 ? -0.012 : 0); }, { nu: q ? 4 : 2, nv: n, tile: openCoat || G.motif > 1 ? TILE.COTTON : TILE.SHIRT, col, skin, uv: (u, v, o) => { o[0] = 0.5 + (u - 0.5) * 0.3; o[1] = 0.55 + v * 0.42; } });
  if (openCoat) { panel(vy0, 0.93, q ? 5 : 1, COL.BOTTOM); panel(0.93, vy1 + 0.008, q ? 8 : 2, COL.INNER); } else panel(vy0, vy1 + 0.008, nv, COL.INNER);
  if (!q) return;
  const lw = veste ? 0.05 : 0.066, b = openCoat ? vw - 0.05 : vy0 - 0.01, n = 8, A = new Float64Array(4 * (n + 1) * 3);
  for (let j = 0; j <= n; j++) { // revers : large au cran, pointe vers l'épaule, s'éteint au premier bouton
    const v = j / n, y = lerp(b, vy1 - 0.006, v), w = half(y), notch = v > 0.74 ? 0.8 - 0.2 * smooth(0.86, 1, v) : 1, wide = 0.006 + lw * Math.pow(Math.sin(Math.PI * 0.5 * Math.min(1, v * 1.35)), 1.3) * notch;
    for (let i = 0; i < 4; i++) { const u = [0, 0.12, 0.85, 1][i], x = w - 0.003 + u * wide, yy = y + (i > 1 ? 0.012 * smooth(0.45, 0.72, v) * (v < 0.74 ? 1 : 0) : 0), m = (j * 4 + i) * 3; A[m] = x; A[m + 1] = yy; A[m + 2] = z(x, yy) - [0.0035, 0.011, 0.009, 0.001][i]; }
  }
  for (const s of [1, -1]) mb.sheet(A, 4, n + 1, { sx: s, tile: TILE.COTTON, col: COL.TOP, skin, orient: 'radial', uv: (i, j, o) => { o[0] = 0.4 + 0.05 * i; o[1] = 0.6 + 0.03 * j; }, tone: (i) => (i === 3 ? 0.8 : 1.04) });
  if (look.scarf) return; // le col disparaît sous l'écharpe
  const c4 = T.C / 4, tall = G.belt ? 1.35 : 1;
  neckBand(mb, T, [[-0.004, 0], [-0.002, 0.026 * tall], [0.006, 0.034 * tall], [0.022, 0.02 * tall], [0.036, -0.008], [0.036, -0.016]], { i0: 3 * c4 - 2, i1: 5 * c4 + 2, tile: TILE.COTTON, col: COL.TOP, v0: 0.2, v1: 0.8, tone: (i, j) => (j === 5 ? 0.7 : j === 0 ? 0.6 : 1.03) });
}

export function buildCollar(mb, T, look, q) {
  const { M, G, C } = T, top2 = G.motif === 2 && (G.top === 'tshirt' || G.top === 'pull') ? COL.TOP2 : COL.TOP, trim = G.sleeve2 && G.top === 'hoodie' ? COL.TOP2 : COL.TOP, rim = (i, j) => (j === 0 ? 0.86 : 1);
  if (G.open) openFront(mb, T, q, COL.TOP);
  if (G.collar === 'crew') {
    if (look.turtleneck) neckBand(mb, T, q ? [[0, 0], [0.006, 0.012], [0.004, 0.034], [0.0, 0.052], [-0.007, 0.055], [-0.012, 0.045]] : [[0, 0], [0.004, 0.03], [-0.008, 0.052]], { tile: BT.RIB, col: COL.TOP, tone: rim });
    else neckBand(mb, T, q ? [[0, 0], [0.0035, 0.004], [0.001, 0.0145], [-0.0035, 0.0165], [-0.008, 0.004]] : [[0, 0], [-0.004, 0.014]], { tile: G.top === 'pull' ? BT.RIB : TILE.COTTON, col: top2, v0: 0.4, v1: 0.6, tone: q ? (i, j) => [0.8, 1.02, 1.04, 0.95, 0.6][j] : null });
  } else if (G.collar === 'scoop') {
    neckBand(mb, T, q ? [[0, 0], [0.003, 0.003], [0, 0.007], [-0.006, 0.002]] : [[0, 0], [-0.004, 0.005]], { col: COL.TOP, v0: 0.4, v1: 0.6 });
  } else if (G.collar === 'shirt') { // pied de col puis tombant à pointes, ouvert devant
    const h = C / 2, big = G.jean ? 1.25 : 1;
    neckBand(mb, T, q ? [[-0.002, -0.002], [-0.004, 0.024 * big], [0.002, 0.031 * big], [0.014, 0.019 * big], [0.024 * big, -0.012]] : [[-0.002, 0], [0, 0.028], [0.02, -0.008]], {
      i0: h + q, i1: C + h - q, tile: G.jean ? TILE.DENIM : TILE.COTTON, col: COL.TOP, v0: 0.5, v1: 0.65, tone: q ? (i, j) => [0.6, 0.9, 1.05, 1.03, 1][j] : null,
      disp: (A, t, u, j) => { const f = smooth(0.17, 0.02, Math.abs(u - 0.5)); if (j === (q ? 4 : 2)) { const s = Math.sign(A[t]) || 1; A[t] += s * 0.014 * f; A[t + 1] -= 0.03 * big * f; A[t + 2] = lerp(A[t + 2], T.surf(A[t], A[t + 1], false) - 0.007, f); } else if (j === 3) { A[t + 1] -= 0.008 * f; A[t + 2] -= 0.004 * f; } if (Math.abs(u - 0.5) < 0.05 && j < 3) A[t + 1] -= 0.006; },
    });
  } else if (G.collar === 'stand') {
    neckBand(mb, T, q ? [[0, 0], [0.004, 0.006], [0.0, 0.034], [-0.004, 0.037], [-0.01, 0.026]] : [[0, 0], [-0.003, 0.034]], { tile: G.motif === 3 ? G.sl : BT.RIB, col: G.sleeve2 ? COL.TOP2 : COL.TOP, tone: q ? (i, j) => [0.75, 1, 1, 0.95, 0.55][j] : null });
  } else if (G.collar === 'puff') {
    neckBand(mb, T, look.scarf ? [[0, 0], [0.004, 0.04]] : q ? [[-0.004, -0.006], [0.012, 0.01], [0.012, 0.034], [-0.002, 0.051], [-0.013, 0.034]] : [[0, 0], [0.01, 0.024], [-0.006, 0.048]], { tile: TILE.COTTON, col: COL.TOP, tone: q && !look.scarf ? (i, j) => [0.6, 0.98, 1.04, 0.96, 0.55][j] : null }); // sous l'écharpe, un simple raccord
  } else if (G.collar === 'hood') hood(mb, T, q, trim);
  else if (G.collar === 'lapel') lapels(mb, T, look, q);
  if (G.open && q && !look.scarf) neckBand(mb, T, [[0.003, -0.012], [-0.002, 0.004], [-0.006, 0.008], [-0.01, 0.002]], { i0: C / 2 - 3, i1: C / 2 + 3, col: COL.INNER, v0: 0.4, v1: 0.6 });

  const seg = q ? 24 : 12, skin = torsoSkin(M, G);
  if (G.belt) {
    hoop(mb, M, G, 1.075, 0.02, 0.006, { seg, tile: TILE.COTTON, col: COL.TOP, skin, uv: (u, v, p, o) => { o[0] = u; o[1] = 0.5 + 0.1 * v; } });
    if (q) { const z = frontZ(garmentRing(M, G, 1.075, {}), 0) - 0.01; mb.box(0, 1.075, z, 0.024, 0.026, 0.004, { tile: TILE.LEATHER, col: COL.BELT, skin, n: 5, seg: 8 }); mb.box(0.052, 1.03, z + 0.004, 0.016, 0.055, 0.004, { tile: TILE.COTTON, col: COL.TOP, skin, n: 5, seg: 6 }); }
  }
  if (look.tucked) {
    const Gp = { ease: 0.012, hem: 0.8 }; hoop(mb, M, Gp, 1.012, 0.017, 0.006, { seg, tile: TILE.LEATHER, col: COL.BELT, skin, uv: (u, v, p, o) => { o[0] = u; o[1] = 0.3 + 0.1 * v; } });
    if (q) mb.box(0, 1.012, frontZ(garmentRing(M, Gp, 1.012, {}), 0) - 0.008, 0.022, 0.02, 0.004, { tile: TILE.PLAIN, col: COL.METAL, skin, n: 6, seg: 8 });
  }
  if (look.scarf) scarf(mb, T, q);
  if (G.print) for (const back of [false, true]) { // motif découpé : grand sur la poitrine, plus petit entre les omoplates (capuche : poitrine seulement)
    if (back && G.collar === 'hood') continue;
    const r = back ? 0.07 : 0.078, y0 = back ? 1.335 : 1.275, n = q ? 5 : 2;
    mb.patch((u, v, o) => { const x = (u - 0.5) * 2 * r * (back ? -1 : 1), y = y0 + (v - 0.5) * 2 * r; o[0] = x; o[1] = y; o[2] = T.surf(x, y, back) + (back ? 1 : -1) * (q ? 0.0028 : 0.006); }, { nu: n, nv: n, tile: BT.GRAPHIC, col: COL.TOP2, skin });
  }
}

/** Écharpe : un tour souple aux plis en biais, un second pan qui le croise, deux longueurs qui tombent. */
function scarf(mb, T, q) {
  const { M, G } = T, th = G.collar === 'puff' ? 0.012 : 0.004, over = G.quilt ? 0.016 : G.open || G.collar === 'lapel' ? 0.009 : 0;
  const L = q ? [[-0.008, 0.028], [-0.001, 0.051], [0.016, 0.055], [0.034, 0.03], [0.038, -0.004], [0.018, -0.02]] : [[-0.006, 0.045], [0.022, 0.05], [0.04, 0.01], [0.016, -0.018]];
  neckBand(mb, T, L.map(([a, b]) => [a + th, b, -0.022 * smooth(-0.01, 0.03, a)]), {
    tile: TILE.SCARF, col: COL.SCARF, ru: 1, v0: 0.05, v1: 0.6,
    disp: (A, t, u, j) => { const k = (Math.sin(u * Math.PI * 2 * 2 + j * 1.5 + 0.6) * 0.0075 + Math.sin(u * Math.PI * 2 * 5 - j * 0.9) * 0.003) * smooth(0, 2, j), l = Math.hypot(A[t], A[t + 2]) || 1; A[t] *= 1 + k / l; A[t + 2] *= 1 + k / l; A[t + 1] += k * 0.9 + 0.007 * Math.sin(u * Math.PI * 2 + 0.8); },
    tone: q ? (i, j) => [0.5, 0.88, 1.03, 0.96, 0.87, 0.55][j] : null,
  });
  const skin = torsoSkin(M, G);
  for (const [x0, x1, y0, off] of q ? [[-0.028, -0.05, 1.14, 0.012], [0.03, 0.038, 1.24, 0.008]] : [[-0.02, -0.04, 1.16, 0.012]]) {
    const ys = range(y0, 1.475, q ? 0.075 : 0.16), z = (x, y) => T.surf(x, Math.min(y, 1.455), false);
    mb.tube(ys.map((y, i) => { const t = (y - y0) / (1.475 - y0), x = lerp(x1, x0, t); return { x, y, z: z(x, y) - off - over - 0.006 * Math.sin(t * 3), rx: lerp(0.041, 0.026, t) * (1 + 0.06 * Math.sin(i * 2.1)), rf: 0.009, rb: 0.007, n: 3 }; }), { seg: q ? 8 : 4, tile: TILE.SCARF, col: COL.SCARF, skin, capBottom: true, v0: y0, v1: y0 + 0.6 });
  }
}
