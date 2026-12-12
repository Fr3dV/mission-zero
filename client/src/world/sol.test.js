// Tests purs du sol (ground.js : triangulation du relief, jupe ; masks.js : cartes fines de classes).
// node --test client/src/world/sol.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import * as THREE from 'three';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
// ground.js importe '@shared/terrain.js' (carte d'import du navigateur) : même correspondance pour Node
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { if (s.startsWith('@shared/')) return n(${JSON.stringify(pathToFileURL(ROOT).href)} + 'shared/' + s.slice(8), c); return n(s, c); }`));
const { terrainLattice, edgeStops, subdivFor, channelBanks, TOL_FINE, TOL_COARSE, TOL_FAR, K_MAX, BANK_Y0 } = await import('./ground.js');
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
  assert.equal(subdivFor(5, TOL_FAR), 1);
  for (const tw of [0.1, 0.5, 1, 3, 8.2, -6.6]) { const k = subdivFor(tw, TOL_FINE); assert.ok(Math.abs(tw) / (4 * k * k) <= TOL_FINE + 1e-12, `tw=${tw} k=${k}`); }
  assert.equal(subdivFor(1000, TOL_FINE), K_MAX);
  assert.ok(Math.abs(8.2) / (4 * subdivFor(8.2, TOL_FINE) ** 2) <= 0.05, 'maille la plus tordue de Toulouse : ≤ 5 cm');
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
