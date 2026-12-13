// Tests purs du sol (ground.js : triangulation du relief, jupe ; masks.js : cartes fines de classes).
// node --test client/src/world/sol.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { readFileSync, existsSync } from 'node:fs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
// ground.js importe '@shared/terrain.js' (carte d'import du navigateur) : même correspondance pour Node
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { if (s.startsWith('@shared/')) return n(${JSON.stringify(pathToFileURL(ROOT).href)} + 'shared/' + s.slice(8), c); return n(s, c); }`));
const { terrainLattice, edgeStops, subdivFor, subdivRect, channelBanks, TOL_FINE, TOL_COARSE, TOL_FAR, K_MAX, BANK_Y0, FAR_DY, FAR_DEPTH, BLOCK_NEAR, BLOCK_FAR } = await import('./ground.js');
const { createMasks, C_BASE, C_GRASS, C_GRAVEL, C_PAVE, C_ROADFAR, OV_SCALE, OV_ZERO } = await import('./masks.js');
const { WATER_LEVEL, baseHeightAt } = await import('../../../shared/terrain.js');
const { Y_GROUND } = await import('./streets.js');

// --- relief synthétique : grille 30 m, mailles plates, inclinées et très tordues (|tw| jusqu'à 9 m), bilinéaire
const G = { x0: -95.3, z0: -61.7, cell: 30, nx: 14, nz: 12 };
const D = []; for (let j = 0; j < G.nz; j++) for (let i = 0; i < G.nx; i++) D.push(i < 4 ? 0 : i < 7 ? 0.4 * i + 0.2 * j : ((i * 7 + j * 13) % 5) * 2.2 - (j % 3) * 1.7);
const Hn = (i, j) => D[Math.min(G.nz - 1, Math.max(0, j)) * G.nx + Math.min(G.nx - 1, Math.max(0, i))];
function bil(x, z) {
  let fx = (x - G.x0) / G.cell, fz = (z - G.z0) / G.cell;
  fx = Math.min(Math.max(fx, 0), G.nx - 1.001); fz = Math.min(Math.max(fz, 0), G.nz - 1.001);
  const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j;
  const a = Hn(i, j) + (Hn(i + 1, j) - Hn(i, j)) * u, b = Hn(i, j + 1) + (Hn(i + 1, j + 1) - Hn(i, j + 1)) * u;
  return a + (b - a) * v;
}
/** Hauteur affichée par un maillage terrainLattice en (x, z) (recherche du triangle), NaN si hors maillage. */
function meshAt(L, x, z) {
  for (let q = 0; q < L.idx.length; q += 3) {
    const a = L.idx[q], b = L.idx[q + 1], c = L.idx[q + 2];
    const ax = L.x[a], az = L.z[a], bx = L.x[b], bz = L.z[b], cx = L.x[c], cz = L.z[c];
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d, l3 = 1 - l1 - l2;
    if (l1 >= -1e-7 && l2 >= -1e-7 && l3 >= -1e-7) return l1 * bil(ax, az) + l2 * bil(bx, bz) + l3 * bil(cx, cz);
  }
  return NaN;
}

test('subdivFor : k = 1 sur une maille plane, écart |tw| / (4k²) ≤ tolérance, borné à K_MAX', () => {
  assert.equal(subdivFor(0, TOL_FINE), 1);
  // sol lointain : maille la plus tordue de Montmartre (|tw| = 2,9 m) subdivisée, jamais plus de FAR_DEPTH ≤ 0,35 m sous le relief
  assert.equal(subdivFor(0.5, TOL_FAR), 1);
  assert.equal(subdivFor(2.9, TOL_FAR), 2);
  for (const tw of [0.3, 1, 2.9, 8.2]) { const k = subdivFor(tw, TOL_FAR); assert.ok(Math.abs(tw) / (4 * k * k) - FAR_DY <= FAR_DEPTH + 1e-12 && FAR_DEPTH <= 0.35, `tw=${tw} k=${k}`); }
  for (const tw of [0.1, 0.5, 1, 3, 8.2, -6.6]) { const k = subdivFor(tw, TOL_FINE); assert.ok(Math.abs(tw) / (4 * k * k) <= TOL_FINE + 1e-12, `tw=${tw} k=${k}`); }
  assert.equal(subdivFor(1000, TOL_FINE), K_MAX);
  assert.ok(Math.abs(8.2) / (4 * subdivFor(8.2, TOL_FINE) ** 2) <= 0.05, 'maille la plus tordue de Toulouse : ≤ 5 cm');
});

test('subdivRect : kx × kz sous-mailles, écart |tw| / (4·kx·kz) < tolérance, jamais plus de triangles que k × k', () => {
  assert.deepEqual(subdivRect(0, TOL_FINE), [1, 1]);
  assert.deepEqual(subdivRect(5, Infinity), [1, 1]);
  assert.deepEqual(subdivRect(0.17, TOL_FINE), [1, 1]);
  assert.deepEqual(subdivRect(0.2, TOL_FINE), [2, 1]); // 4 triangles au lieu de 8 (k = 2)
  assert.deepEqual(subdivRect(0.5, TOL_FINE), [3, 1]); // 6 au lieu de 8
  assert.deepEqual(subdivRect(1, TOL_FINE), [3, 2]); // 12 au lieu de 18
  assert.deepEqual(subdivRect(0.9, TOL_FINE), [3, 2]); // |tw| / (4·tol) = 5 tout juste (relief au pas de 0,1 m) : 6 sous-mailles, pas 5
  assert.deepEqual(subdivRect(1000, TOL_FINE), [K_MAX, K_MAX]);
  for (let tw = -12; tw <= 12; tw += 0.1) for (const tol of [TOL_FINE, TOL_FAR]) {
    // k × k carrées tenant l'écart strictement sous la tolérance (comme subdivRect)
    const [kx, kz] = subdivRect(tw, tol), k = Math.min(K_MAX, Math.floor(Math.sqrt(Math.abs(tw) / (4 * tol)) + 1e-9) + 1);
    assert.ok(kx >= kz && kx <= K_MAX && kz >= 1, `tw=${tw} ${kx}×${kz}`);
    assert.ok(Math.abs(tw) / (4 * kx * kz) < tol, `tw=${tw} tol=${tol} : ${kx}×${kz}`);
    assert.ok(kx * kz <= k * k, `tw=${tw} : ${kx}×${kz} contre ${k}×${k}`);
  }
});

test('terrainLattice : maillage jamais au-dessus du relief exact, écart ≤ tolérance, sol lointain toujours dessous', () => {
  const ox = -40, oz = -20, size = 250; // tuile non alignée sur la grille (mailles rognées aux bords)
  const fine = terrainLattice(G, bil, ox, oz, size, TOL_FINE), coarse = terrainLattice(G, bil, ox, oz, size, TOL_COARSE);
  const far = terrainLattice(G, bil, -100, -100, 500, TOL_FAR);
  let worst = 0;
  for (let z = oz + 0.37; z < oz + size; z += 2.9) for (let x = ox + 0.21; x < ox + size; x += 3.1) {
    const p = bil(x, z), f = meshAt(fine, x, z), c = meshAt(coarse, x, z), r = meshAt(far, x, z);
    assert.ok(!Number.isNaN(f) && !Number.isNaN(c) && !Number.isNaN(r), `trou en ${x},${z}`);
    assert.ok(f <= p + 1e-9 && c <= p + 1e-9 && r <= p + 1e-9, `au-dessus du relief en ${x},${z}`);
    assert.ok(p - c <= TOL_COARSE + 1e-9);
    assert.ok(r - 0.14 < f && r - 0.14 < c, `sol lointain au-dessus du sol proche en ${x},${z}`);
    worst = Math.max(worst, p - f);
  }
  assert.ok(worst <= TOL_FINE + 1e-9, `écart ${worst}`);
  assert.ok(worst > 0.01, 'le relief de test doit être tordu');
  // mailles planes : 2 triangles par maille ; le maillage détaillé n'est plus lourd que là où le relief est tordu
  const flat = terrainLattice(G, bil, -95.3, -61.7, 90, TOL_FINE); // 3 × 3 mailles plates (i < 4)
  assert.equal(flat.idx.length / 3, 18);
});

test('terrainLattice : sommets partagés, raccords en T uniquement sur des arêtes où le relief est linéaire', () => {
  const L = terrainLattice(G, bil, -40, -20, 250, TOL_FINE);
  const seen = new Set();
  for (let i = 0; i < L.x.length; i++) { const k = L.x[i].toFixed(4) + ',' + L.z[i].toFixed(4); assert.ok(!seen.has(k), 'sommet dupliqué ' + k); seen.add(k); }
  // tout sommet est sur une arête parallèle à un axe : la hauteur y est linéaire entre deux lignes de grille, donc un
  // sommet en T tombe exactement sur l'arête voisine (vérifié par l'absence de trou et d'écart ci-dessus) ; et deux
  // tuiles voisines donnent la même hauteur le long de leur bord commun
  const A = terrainLattice(G, bil, -40, -20, 125, TOL_FINE), B = terrainLattice(G, bil, 85, -20, 125, TOL_COARSE);
  for (let z = -19.5; z < 105; z += 1.3) { const a = meshAt(A, 85 - 1e-6, z), b = meshAt(B, 85 + 1e-6, z); assert.ok(Math.abs(a - b) < 1e-4, `fente au bord de tuile z=${z} : ${a} / ${b}`); }
});

test('terrainLattice en blocs plans : jamais au-dessus du relief, écart ≤ tolérance, sans fente entre tuiles, moins de triangles', () => {
  // relief composé (le long de x) : plat, plan incliné, dôme, et bruit (blocs non plans => mailles subdivisées)
  const G2 = { x0: -301.7, z0: -211.3, cell: 30, nx: 40, nz: 36 };
  const D2 = []; for (let j = 0; j < G2.nz; j++) for (let i = 0; i < G2.nx; i++) {
    const v = i < 5 ? 0 : i < 8 ? 0.3 * (i - 5) + 0.11 * j : i < 15 ? 8 - 0.002 * ((i - 11) ** 2 + (j - 10) ** 2) : ((i * 7 + j * 13) % 5) * 0.3 - (j % 3) * 0.2;
    D2.push(Math.round(v * 100) / 100);
  }
  const H2 = (i, j) => D2[Math.min(G2.nz - 1, Math.max(0, j)) * G2.nx + Math.min(G2.nx - 1, Math.max(0, i))];
  const bil2 = (x, z) => {
    let fx = (x - G2.x0) / G2.cell, fz = (z - G2.z0) / G2.cell;
    fx = Math.min(Math.max(fx, 0), G2.nx - 1.001); fz = Math.min(Math.max(fz, 0), G2.nz - 1.001);
    const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j;
    const a = H2(i, j) + (H2(i + 1, j) - H2(i, j)) * u, b = H2(i, j + 1) + (H2(i + 1, j + 1) - H2(i, j + 1)) * u;
    return a + (b - a) * v;
  };
  const at = (L, x, z) => { // hauteur du maillage (sommets au relief exact) en (x, z)
    for (let q = 0; q < L.idx.length; q += 3) {
      const a = L.idx[q], b = L.idx[q + 1], c = L.idx[q + 2], ax = L.x[a], az = L.z[a], bx = L.x[b], bz = L.z[b], cx = L.x[c], cz = L.z[c];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz), l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d, l3 = 1 - l1 - l2;
      if (l1 >= -1e-7 && l2 >= -1e-7 && l3 >= -1e-7) return l1 * bil2(ax, az) + l2 * bil2(bx, bz) + l3 * bil2(cx, cz);
    }
    return NaN;
  };
  const up = (L) => { let n = 0; for (let q = 0; q < L.idx.length; q += 3) { const a = L.idx[q], b = L.idx[q + 1], c = L.idx[q + 2]; if ((L.z[b] - L.z[a]) * (L.x[c] - L.x[a]) - (L.x[b] - L.x[a]) * (L.z[c] - L.z[a]) > 0) n++; } return n; };
  const ox = -250, oz = -170, size = 500; // tuile non alignée sur la grille (blocs rognés)
  const ref = terrainLattice(G2, bil2, ox, oz, size, TOL_FINE), near = terrainLattice(G2, bil2, ox, oz, size, TOL_FINE, { block: BLOCK_NEAR });
  const farRef = terrainLattice(G2, bil2, ox, oz, size, TOL_FAR), far = terrainLattice(G2, bil2, ox, oz, size, TOL_FAR, { block: BLOCK_FAR });
  assert.equal(up(near), near.idx.length / 3, 'triangles orientés vers le haut'); assert.equal(up(far), far.idx.length / 3);
  assert.ok(near.idx.length < 0.9 * ref.idx.length, `sol proche : ${near.idx.length / 3} triangles contre ${ref.idx.length / 3}`);
  assert.ok(far.idx.length < 0.9 * farRef.idx.length, `sol lointain : ${far.idx.length / 3} triangles contre ${farRef.idx.length / 3}`);
  let worst = 0, worstFar = 0;
  for (let z = oz + 0.37; z < oz + size; z += 1.9) for (let x = ox + 0.21; x < ox + size; x += 2.3) {
    const p = bil2(x, z), f = at(near, x, z), r = at(far, x, z);
    assert.ok(!Number.isNaN(f) && !Number.isNaN(r), `trou en ${x},${z}`);
    assert.ok(f <= p + 1e-9, `sol proche au-dessus du relief en ${x},${z} : ${f - p}`);
    assert.ok(r <= p + 1e-9 && r + FAR_DY < f, `sol lointain au-dessus du sol proche en ${x},${z}`);
    worst = Math.max(worst, p - f); worstFar = Math.max(worstFar, p - r - FAR_DY);
  }
  assert.ok(worst <= TOL_FINE + 1e-9, `écart ${worst}`);
  assert.ok(worstFar <= FAR_DEPTH + 1e-9, `sol lointain ${worstFar} m sous le relief`);
  // bords communs de deux tuiles voisines (blocs de part et d'autre) : même hauteur partout
  const A = terrainLattice(G2, bil2, ox, oz, 250, TOL_FINE, { block: BLOCK_NEAR }), B = terrainLattice(G2, bil2, ox + 250, oz, 250, TOL_FINE, { block: BLOCK_NEAR });
  const C = terrainLattice(G2, bil2, ox, oz + 250, 250, TOL_FINE, { block: BLOCK_NEAR });
  for (let t = 0.3; t < 250; t += 0.7) {
    const a = at(A, ox + 250 - 1e-6, oz + t), b = at(B, ox + 250 + 1e-6, oz + t); assert.ok(Math.abs(a - b) < 1e-4, `fente x=${ox + 250} z=${oz + t} : ${a} / ${b}`);
    const c = at(A, ox + t, oz + 250 - 1e-6), d = at(C, ox + t, oz + 250 + 1e-6); assert.ok(Math.abs(c - d) < 1e-4, `fente z=${oz + 250} x=${ox + t} : ${c} / ${d}`);
  }
  // zone plate (i < 5) et plan incliné (nœuds 5 ≤ i ≤ 7) : un bloc plan = 2 triangles
  assert.equal(terrainLattice(G2, bil2, -301.7, -211.3, 120, TOL_FINE, { block: BLOCK_NEAR }).idx.length / 3, 2);
  assert.equal(terrainLattice(G2, bil2, -151.7, -211.3, 60, TOL_FINE, { block: BLOCK_NEAR }).idx.length / 3, 2);
  // rampe à cheval sur deux blocs alignés (mailles 5 et 6, hors des blocs plans 4-5 / 6-7) : 1 rectangle de 2 × 4 mailles
  // = 2 triangles au lieu de 16, le reste de la tuile (mailles tordues 4 et 7) inchangé
  const one = terrainLattice(G2, bil2, -181.7, -211.3, 120, TOL_FINE), merged = terrainLattice(G2, bil2, -181.7, -211.3, 120, TOL_FINE, { block: BLOCK_NEAR });
  assert.equal(merged.idx.length / 3, one.idx.length / 3 - 14);
  for (let z = -211.3 + 0.4; z < -91.3; z += 1.7) for (let x = -181.7 + 0.3; x < -61.7; x += 1.9) {
    const a = at(one, x, z), b = at(merged, x, z), p = bil2(x, z);
    assert.ok(b <= p + 1e-9 && p - b <= TOL_FINE + 1e-9, `rectangle en ${x},${z}`);
    if (x > -151.7 && x < -91.7) assert.ok(Math.abs(b - p) < 1e-9 && Math.abs(a - p) < 1e-9, `rampe plane exacte en ${x},${z}`);
  }
});

test('terrainLattice : dernière rangée et dernière colonne de la grille (lecture bornée à n − 1,001) : écart ≤ tolérance', () => {
  // pente forte vers le bord et torsion |tw| = 1,431 m par maille (|tw| / (4·tol) = 7,95 : 8 sous-mailles, 0,3 mm de marge) :
  // sans la marge du bord, les nœuds lus à 0,999 de la dernière maille ajoutent jusqu'à 2,5 cm d'écart
  const G3 = { x0: 10, z0: -50, cell: 30, nx: 6, nz: 5 };
  const D3 = (i, j) => 20 * i + 15 * j + 1.431 * i * j;
  const bil3 = (x, z) => { // = gridHeight de shared/terrain.js (bornage compris)
    let fx = (x - G3.x0) / G3.cell, fz = (z - G3.z0) / G3.cell;
    fx = Math.min(Math.max(fx, 0), G3.nx - 1.001); fz = Math.min(Math.max(fz, 0), G3.nz - 1.001);
    const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j;
    const a = D3(i, j) + (D3(i + 1, j) - D3(i, j)) * u, b = D3(i, j + 1) + (D3(i + 1, j + 1) - D3(i, j + 1)) * u;
    return a + (b - a) * v;
  };
  const L = terrainLattice(G3, bil3, 0, -60, 250, TOL_FINE, { block: BLOCK_NEAR });
  let worst = 0;
  for (let q = 0; q < L.idx.length; q += 3) {
    const a = L.idx[q], b = L.idx[q + 1], c = L.idx[q + 2];
    for (let s = 0; s <= 8; s++) for (let t = 0; s + t <= 8; t++) {
      const la = s / 8, lb = t / 8, lc = 1 - la - lb, x = L.x[a] * la + L.x[b] * lb + L.x[c] * lc, z = L.z[a] * la + L.z[b] * lb + L.z[c] * lc;
      worst = Math.max(worst, bil3(x, z) - (bil3(L.x[a], L.z[a]) * la + bil3(L.x[b], L.z[b]) * lb + bil3(L.x[c], L.z[c]) * lc));
    }
  }
  assert.ok(worst <= TOL_FINE + 1e-9, `écart au bord de la grille : ${worst}`);
  assert.ok(worst > 0.04, 'le relief de test doit être tordu jusqu\'à la tolérance');
});

const PARIS_GRID = ROOT + 'shared/world/paris/terrain.json';
test('grille réelle de Paris (IGN) : sol lointain à FAR_DEPTH ≤ 0,35 m au plus sous le relief sur la maille la plus tordue, toujours sous le sol proche', { skip: !existsSync(PARIS_GRID) && 'grille de Paris absente' }, () => {
  const t = JSON.parse(readFileSync(PARIS_GRID, 'utf8'));
  const hR = (x, z) => { // = gridHeight de shared/terrain.js, sans toucher à l'état global
    let fx = (x - t.x0) / t.cell, fz = (z - t.z0) / t.cell;
    fx = Math.min(Math.max(fx, 0), t.nx - 1.001); fz = Math.min(Math.max(fz, 0), t.nz - 1.001);
    const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, d = t.data, k = j * t.nx + i;
    const a = d[k] + (d[k + 1] - d[k]) * u, b = d[k + t.nx] + (d[k + t.nx + 1] - d[k + t.nx]) * u;
    return (a + (b - a) * v) * (t.scale ?? 1);
  };
  const BARY = [[1 / 3, 1 / 3, 1 / 3], [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5], [0.7, 0.15, 0.15], [0.15, 0.7, 0.15], [0.15, 0.15, 0.7]];
  const dev = (L, dy) => { // écarts extrêmes maillage + dy − relief, échantillonnés dans chaque triangle
    let lo = Infinity, hi = -Infinity, at = null;
    for (let q = 0; q < L.idx.length; q += 3) {
      const a = L.idx[q], b = L.idx[q + 1], c = L.idx[q + 2];
      for (const [la, lb, lc] of BARY) {
        const x = L.x[a] * la + L.x[b] * lb + L.x[c] * lc, z = L.z[a] * la + L.z[b] * lb + L.z[c] * lc;
        const d = hR(L.x[a], L.z[a]) * la + hR(L.x[b], L.z[b]) * lb + hR(L.x[c], L.z[c]) * lc + dy - hR(x, z);
        if (d < lo) { lo = d; at = [x, z]; } if (d > hi) hi = d;
      }
    }
    return { lo, hi, at };
  };
  // maille la plus tordue de la grille (Montmartre : |tw| ≈ 2,9 m à la génération du relief), cherchée à chaque fois :
  // le test suit une grille régénérée ou lissée ; tuiles (lointaine 2000 m, proche 500 m) qui la contiennent entière
  let tw = 0, ci = 0, cj = 0;
  for (let j = 0; j + 1 < t.nz; j++) for (let i = 0; i + 1 < t.nx; i++) {
    const d = t.data, k = j * t.nx + i, w = Math.abs(d[k] + d[k + t.nx + 1] - d[k + 1] - d[k + t.nx]) * (t.scale ?? 1);
    if (w > tw) { tw = w; ci = i; cj = j; }
  }
  const cx = t.x0 + ci * t.cell, cz = t.z0 + cj * t.cell;
  const far = terrainLattice(t, hR, cx - 985, cz - 985, 2000, TOL_FAR, { block: BLOCK_FAR }), f = dev(far, FAR_DY);
  assert.ok(f.lo >= -FAR_DEPTH - 1e-6 && FAR_DEPTH <= 0.35, `sol lointain ${(-f.lo).toFixed(3)} m sous le relief en ${f.at}`);
  assert.ok(f.hi <= FAR_DY + 1e-6 && FAR_DY < -TOL_FINE, 'sol lointain sous le sol proche');
  // ancien sol lointain (maille par maille, k = 1) : au centre de cette maille, |tw| / 4 + 0,14 sous le relief
  const old = terrainLattice(t, hR, cx - 985, cz - 985, 2000, Infinity), o = dev(old, FAR_DY);
  assert.ok(Math.abs(o.lo + tw / 4 - FAR_DY) < 1e-6, `référence : ${o.lo} pour |tw| = ${tw}`);
  if (tw / 4 - FAR_DY > FAR_DEPTH) assert.ok(f.lo > o.lo, 'le sol lointain subdivisé corrige l\'ancien écart');
  assert.ok(far.idx.length < old.idx.length, `sol lointain : ${far.idx.length / 3} triangles contre ${old.idx.length / 3} maille par maille`);
  // tuile proche de cette maille : invariants conservés avec les blocs, les rectangles plans et les sous-mailles kx × kz
  const near = terrainLattice(t, hR, cx - 235, cz - 235, 500, TOL_FINE, { block: BLOCK_NEAR }), n = dev(near, 0);
  assert.ok(n.hi <= 1e-6 && n.lo >= -TOL_FINE - 1e-6, `sol proche : ${n.lo} .. ${n.hi}`);
  // tuile proche du Sacré-Cœur
  const sc = terrainLattice(t, hR, 1500, -2500, 500, TOL_FINE, { block: BLOCK_NEAR }), m = dev(sc, 0);
  assert.ok(m.hi <= 1e-6 && m.lo >= -TOL_FINE - 1e-6, `sol proche (Sacré-Cœur) : ${m.lo} .. ${m.hi}`);
  assert.ok(sc.idx.length <= terrainLattice(t, hR, 1500, -2500, 500, TOL_FINE).idx.length);
});

test('edgeStops (jupe) : bord coupé à chaque ligne de grille, écart au relief exact nul', () => {
  const st = edgeStops(-100, 280, G.x0, G.cell); // dans la grille (au-delà, terrain.js fige la hauteur à nx - 1,001)
  assert.equal(st[0], -100); assert.equal(st[st.length - 1], 280);
  let worst = 0;
  for (let i = 0; i + 1 < st.length; i++) {
    assert.ok(st[i + 1] - st[i] <= G.cell + 1e-9);
    for (let t = 0; t <= 1; t += 0.05) { const x = st[i] + (st[i + 1] - st[i]) * t, lin = bil(st[i], 40) + (bil(st[i + 1], 40) - bil(st[i], 40)) * t; worst = Math.max(worst, Math.abs(lin - bil(x, 40))); }
  }
  assert.ok(worst < 1e-9, `écart ${worst}`);
  assert.deepEqual(edgeStops(-100, 300, 0, 0), [-100, 300]); // relief analytique (Paris) : un seul segment
});

// --- masques en mode 'classes' sur une petite ville synthétique
function makeMasks() {
  const sq = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  const worldData = {
    river: { polygons: [[[-600, 0], [300, 0], [300, 60], [-600, 60]]] }, parks: [],
    plazas: [{ polygon: sq(100, 100, 200, 200) }],
    pois: {
      areas: [{ kind: 'grass', polygon: sq(-60, 100, -0.6, 200) }, { kind: 'grass', polygon: sq(250, 100, 400, 200) }],
      paths: [{ kind: 'footway', width: 3, points: [[120, 150], [380, 150]] }, { kind: 'footway', width: 3, points: [[262, 104], [397, 196]] }],
    },
    roads: [{ kind: 'pedestrian', width: 8, points: [[50, 300], [450, 300]] }, { kind: 'residential', width: 9, points: [[50, 400], [450, 400]] }],
  };
  const ctx = { THREE, BOUNDS: { minX: -400, maxX: 900, minZ: -400, maxZ: 900 }, worldData, quality: 'high' };
  return createMasks(ctx, {}, { mask: { mode: 'classes', coarse: 512, fine: 256, margin: 100 } });
}
const fineClassAt = (f, x, z) => {
  const S = f.size, px = Math.floor((x - f.rect.x) * f.rect.z * S), pz = Math.floor((z - f.rect.y) * f.rect.w * S);
  return f.texture.image.data[(pz * S + px) * 4 + 1];
};

test('fineFor : un polygone qui n\'entre que dans la marge d\'un texel de la tuile y est peint (pas de couture)', () => {
  const m = makeMasks(), f = m.fineFor(0, 0); // tuile [0, 500]² ; le polygon d'herbe s'arrête à x = -0,6 (tuile -1)
  assert.ok(f.rect.x < -0.6, 'la carte fine a une marge à gauche');
  assert.equal(fineClassAt(f, -0.9, 150), C_GRASS);
  assert.equal(fineClassAt(f, 50, 150), C_BASE);
});

test('fineFor : voies vues de loin peintes comme dans la carte grossière (pas de changement de matière au rayon fin)', () => {
  const m = makeMasks(), f = m.fineFor(0, 0);
  assert.equal(fineClassAt(f, 250, 300), C_PAVE); assert.equal(m.classAt(250, 300), C_PAVE);
  assert.equal(fineClassAt(f, 250, 400), C_ROADFAR); assert.equal(m.classAt(250, 400), C_ROADFAR);
  assert.equal(fineClassAt(f, 250, 412), C_BASE); // largeur réelle à la résolution fine (pas l'élargissement grossier)
});

// surcouche d'allées des cartes fines : B = distance au bord (OV_ZERO + d·OV_SCALE), A = classe ; G garde la classe dessous
const fineTexel = (f, x, z, ch) => {
  const S = f.size, px = Math.floor((x - f.rect.x) * f.rect.z * S), pz = Math.floor((z - f.rect.y) * f.rect.w * S);
  return f.texture.image.data[(pz * S + px) * 4 + ch];
};
/** Distance au bord de l'allée lue comme le GPU (filtrage bilinéaire du canal B), en mètres. */
const overlayAt = (f, x, z) => {
  const S = f.size, d = f.texture.image.data, u = (x - f.rect.x) * f.rect.z * S - 0.5, v = (z - f.rect.y) * f.rect.w * S - 0.5;
  const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, B = (ii, jj) => d[(Math.min(S - 1, Math.max(0, jj)) * S + Math.min(S - 1, Math.max(0, ii))) * 4 + 2];
  const val = (B(i, j) * (1 - a) + B(i + 1, j) * a) * (1 - b) + (B(i, j + 1) * (1 - a) + B(i + 1, j + 1) * a) * b;
  return (val - OV_ZERO) / OV_SCALE;
};

test('fineFor : les allées (surcouche) ne sont posées que sur l\'herbe, jamais sur une place pavée', () => {
  const m = makeMasks(), f = m.fineFor(0, 0);
  assert.ok(f.overlay && f.pathFade && f.pathFade.x < f.pathFade.y, 'surcouche et estompage transmis au shader');
  assert.ok(overlayAt(f, 300, 150) < -0.4 && overlayAt(f, 300, 151.2) < 0 && overlayAt(f, 300, 151.8) > 0, 'pelouse traversée par l\'allée (3 m de large)');
  assert.equal(fineTexel(f, 300, 150, 3), C_GRAVEL);
  assert.equal(fineClassAt(f, 300, 150), C_GRASS); // la classe dessous reste la pelouse
  assert.ok(overlayAt(f, 150, 150) > 3, 'place traversée par l\'allée : pas d\'allée'); assert.equal(fineClassAt(f, 150, 150), C_PAVE);
  assert.ok(overlayAt(f, 300, 120) > 3);
  assert.ok(overlayAt(f, 220, 150) > 3, 'ni herbe ni place : pas d\'allée non plus');
});

test('fineFor : bord d\'une allée en biais droit après filtrage bilinéaire (pas d\'escalier de texels de 2 m)', () => {
  const m = makeMasks(), f = m.fineFor(0, 0);
  const ax = 262, az = 104, bx = 397, bz = 196, L = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / L, dz = (bz - az) / L, nx = -dz, nz = dx;
  let worst = 0, n = 0;
  for (let t = 8; t < 55; t += 0.37) { // loin du croisement avec l'allée droite (t ≈ 79 m)
    const cx = ax + dx * t, cz = az + dz * t;
    for (const sg of [1, -1]) {
      let lo = 0, hi = 4; // recherche du passage par zéro le long de la normale
      for (let it = 0; it < 30; it++) { const mid = (lo + hi) / 2; if (overlayAt(f, cx + sg * nx * mid, cz + sg * nz * mid) < 0) lo = mid; else hi = mid; }
      worst = Math.max(worst, Math.abs(lo - 1.5)); n++;
    }
  }
  assert.ok(n > 200);
  assert.ok(worst < 0.12, `bord décalé de ${worst.toFixed(3)} m (texel ${(1 / (f.rect.z * f.size)).toFixed(2)} m)`);
});

test('fleuve prolongé au-delà du masque : chenal droit (vide = eau), berges jusqu\'au bout de la jupe', () => {
  const m = makeMasks();
  assert.equal(m.outer.channels.length, 1);
  const c = m.outer.channels[0];
  assert.equal(c.side, 0); // ouest
  assert.ok(Math.abs(c.a - 0) <= 1.5 && Math.abs(c.b - 60) <= 1.5, `intervalle ${c.a}..${c.b}`);
  assert.deepEqual([m.outer.vec[0].x, m.outer.vec[0].y, m.outer.vec[0].z], [0, c.a, c.b]);
  assert.equal(m.outer.vec[1].x, -1);
  // l'eau (plan d'eau = waterPolys) couvre exactement le chenal évidé par le shader, jusqu'au bout de la jupe
  for (const x of [m.x0 - 10, m.x0 - 3000, m.x0 - 9000]) { assert.ok(m.isRiver(x, 30), `eau en ${x}`); assert.ok(!m.isRiver(x, c.b + 3) && !m.isRiver(x, c.a - 3)); }
  const ext = { X0: -2000, X1: 2000, Z0: -2000, Z1: 2000, F: 7000 };
  const banks = channelBanks(m.outer, ext, null);
  assert.equal(banks.length, 2);
  for (const w of banks) {
    assert.equal(w.st[0], m.x0); assert.equal(w.st[w.st.length - 1], ext.X0 - ext.F);
    for (let i = 0; i + 1 < w.st.length; i++) assert.ok(w.st[i + 1] < w.st[i]);
    assert.ok(BANK_Y0 < WATER_LEVEL, 'pied de berge sous l\'eau');
    for (const s of w.st) assert.ok(Math.abs(w.top(s) - (baseHeightAt(...w.at(Math.max(s, ext.X0))) + Y_GROUND)) < 1e-9);
  }
  assert.ok(banks[0].nz === 1 && banks[1].nz === -1, 'berges tournées vers le chenal');
});

test('masques : emprise du sol urbain transmise au shader (inner), identique pour la carte grossière et les fines', () => {
  const m = makeMasks(), f = m.fineFor(0, 0);
  assert.ok(m.inner && f.inner === m.inner);
  assert.ok(m.inner.x > m.x0 && m.inner.z < m.x0 + m.sizeX);
});
