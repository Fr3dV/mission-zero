// Relief réel de Paris (shared/world/paris/terrain.json, produit par tools/osm/v5/terrain.mjs --city paris).
// Les tests Node ne chargent pas la grille par défaut (repli analytique) : on la charge ici et on vérifie, avec la
// fonction du jeu (baseHeightAt), les défauts corrigés à la source :
//   - la tranchée Saint-Lazare / Batignolles est gommée au niveau des rues qui la franchissent (place de l'Europe…) ;
//   - le fondu près de la Seine ne crée pas de bourrelet (pont Alexandre III → Invalides) ;
//   - base = 0 sur l'eau et à moins de 40 m de la Seine ;
//   - les grands repères du relief ne bougent pas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { setHeightmap, baseHeightAt } from '../../terrain.js';
import { geoFor } from '../../cities.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FILE = join(HERE, 'terrain.json');
const grid = JSON.parse(readFileSync(FILE, 'utf8'));
const world = JSON.parse(readFileSync(join(HERE, '..', 'paris.json'), 'utf8'));
const { BOUNDS, lonLatToXZ } = geoFor('paris');
setHeightmap(grid);
const h = baseHeightAt;
const road = new Map(world.roads.map((r) => [r.id, r]));

// ── polylignes ──
const seg = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const length = (p) => p.slice(1).reduce((s, q, k) => s + seg(p[k], q), 0);
function at(p, s) {
  for (let k = 1; k < p.length; k++) { const L = seg(p[k - 1], p[k]); if (s <= L || k === p.length - 1) { const t = L ? Math.min(1, s / L) : 0; return [p[k - 1][0] + (p[k][0] - p[k - 1][0]) * t, p[k - 1][1] + (p[k][1] - p[k - 1][1]) * t]; } s -= L; }
  return p[p.length - 1];
}
/** Tronçons [id, inversé] mis bout à bout. */
const chain = (...parts) => { const o = []; for (const [id, rev] of parts) { const pts = road.get(id).points.slice(); if (rev) pts.reverse(); for (const q of pts) if (!o.length || seg(o[o.length - 1], q) > 0.5) o.push(q); } return o; };
/** Profil sur [s0, s1] au pas ds : valeurs, et plus grand creux sous la corde. */
function profile(p, s0, s1, ds = 5) {
  const v = []; for (let s = s0; s <= s1 + 1e-6; s += ds) v.push(h(...at(p, s)));
  const a = v[0], b = v[v.length - 1]; let dip = 0;
  v.forEach((y, k) => { dip = Math.max(dip, a + ((b - a) * k) / (v.length - 1) - y); });
  return { v, a, b, dip };
}

test('grille : pas de 30 m, 214 × 194 points, 150 Ko au plus', () => {
  assert.equal(grid.cell, 30); assert.equal(grid.nx, 214); assert.equal(grid.nz, 194);
  assert.equal(grid.data.length, grid.nx * grid.nz);
  assert.ok(statSync(FILE).size <= 150 * 1024, `taille ${statSync(FILE).size} o`);
});

test('place de l’Europe : au niveau de ses six rues, pas au fond de la tranchée Saint-Lazare', () => {
  const streets = { // depuis le carrefour vers l'extérieur
    'Liège': chain([1156, false], [2905, false], [1157, false]),
    'Madrid': [[147, -1483], ...chain([1160, true])],
    'Constantinople': chain([775, false]),
    'Saint-Pétersbourg': chain([2591, true], [2953, true], [2590, true]),
    'Vienne': chain([2842, true], [2245, false]),
    'Londres': chain([2120, true]),
  };
  let sum = 0;
  for (const [name, p] of Object.entries(streets)) {
    const pr = profile(p, 0, 100); sum += pr.b;
    assert.ok(pr.dip <= 0.5, `rue ${name} : creux de ${pr.dip.toFixed(2)} m sous la corde sur ses 100 derniers mètres`);
    // aucune rue ne plonge vers le carrefour. Seule la rue de Saint-Pétersbourg monte de plus de 2 m (2,5 m sur 100 m) :
    // c'est la pente du plateau réel qui la borde (MNT hors tranchée : ≈ 12 à 13 m au droit de la place, 15 à 16 m à
    // 100 m au nord-est) ; avant correction elle « descendait » de 6,5 m vers le fond de la tranchée.
    assert.ok(pr.b - pr.a <= 3, `rue ${name} : descend de ${(pr.b - pr.a).toFixed(2)} m vers le carrefour`);
  }
  const place = h(160, -1490), mean = sum / 6;
  assert.ok(Math.abs(place - mean) <= 1.5, `place ${place.toFixed(2)} m, rues à 100 m ${mean.toFixed(2)} m`);
  assert.ok(place > 10, `place ${place.toFixed(2)} m (avant correction : 7,5 m, fond de tranchée)`);
});

test('ponts routiers au-dessus du faisceau des Batignolles : pas de cuvette de plus de 1 m', () => {
  // [nom, polyligne, s0, s1] : la rue de part et d'autre du faisceau
  const cases = [
    ['rue Cardinet (pont)', chain([2013, true], [2014, false], [2371, false], [2015, false]), 60, 280],
    ['rue Mère-Teresa (pont)', road.get(2832).points, 0, null],
    ['rue La Condamine (pont)', road.get(2378).points, 0, null],
    ['rue Legendre (pont)', road.get(2379).points, 0, null],
    ['rue des Dames (pont)', road.get(1212).points, 0, null],
    ['boulevard des Batignolles', road.get(779).points, 160, 560],
    ['boulevard des Batignolles (contre-allée)', road.get(780).points, 260, 660],
  ];
  for (const [name, p, s0, s1] of cases) {
    const pr = profile(p, s0, Math.min(s1 ?? Infinity, length(p)));
    assert.ok(pr.dip <= 1, `${name} : creux de ${pr.dip.toFixed(2)} m sous la corde`);
  }
});

test('fondu Seine : pont Alexandre III → Invalides sans bourrelet', () => {
  const A = lonLatToXZ(2.3136, 48.8633), B = lonLatToXZ(2.3129, 48.858), L = seg(A, B), v = [];
  for (let s = 0; s <= L; s += 40) v.push(h(A[0] + ((B[0] - A[0]) * s) / L, A[1] + ((B[1] - A[1]) * s) / L));
  for (let k = 1; k < v.length - 1; k++) assert.ok(v[k] - Math.max(v[k - 1], v[k + 1]) <= 0.2, `bosse de ${(v[k] - Math.max(v[k - 1], v[k + 1])).toFixed(2)} m à ${k * 40} m`);
  // le MNT descend du quai d'Orsay vers l'esplanade sur les 320 premiers mètres : le relief du jeu ne doit pas monter
  for (let k = 1; k <= 8; k++) assert.ok(v[k] <= v[k - 1] + 0.01, `montée à ${k * 40} m alors que le terrain réel descend`);
});

test('base = 0 sur la Seine et à moins de 40 m de l’eau', () => {
  const polys = [...world.river.polygons, ...(world.river.islands || []).map((i) => i.polygon || i)];
  const edges = []; for (const p of polys) for (let k = 0; k < p.length; k++) edges.push([p[k], p[(k + 1) % p.length]]);
  const inside = (x, z) => polys.some((p) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > z) !== (p[j][1] > z) && x < ((p[j][0] - p[i][0]) * (z - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; });
  const dist = (x, z) => { let d = Infinity; for (const [a, b] of edges) { const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz; const t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)) : 0; d = Math.min(d, Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz)); if (d < 1) break; } return d; };
  // pas de 20 m dans la zone de jeu, limité aux points proches d'une boîte englobante de l'eau (rapidité)
  let zmin = Infinity, zmax = -Infinity, xmin = Infinity, xmax = -Infinity;
  for (const p of polys) for (const q of p) { xmin = Math.min(xmin, q[0]); xmax = Math.max(xmax, q[0]); zmin = Math.min(zmin, q[1]); zmax = Math.max(zmax, q[1]); }
  let n = 0;
  for (let z = Math.max(BOUNDS.minZ, zmin - 40); z <= Math.min(BOUNDS.maxZ, zmax + 40); z += 20) for (let x = Math.max(BOUNDS.minX, xmin - 40); x <= Math.min(BOUNDS.maxX, xmax + 40); x += 20) {
    if (h(x, z) === 0) continue; // rapide : la plupart des points
    if (inside(x, z) || dist(x, z) < 40) { n++; assert.fail(`base ${h(x, z).toFixed(2)} m en (${x}, ${z}) à moins de 40 m de l'eau`); }
  }
  assert.equal(n, 0);
});

test('repères du relief inchangés (Montmartre, Étoile, Chaillot, Sainte-Geneviève, Gare du Nord, Concorde)', () => {
  const P = (lon, lat) => lonLatToXZ(lon, lat);
  const cases = [
    ['Sacré-Cœur', [1649, -2274], 81.3], ['place du Tertre', P(2.3407, 48.8865), 91.6], ['Étoile', P(2.29503, 48.87379), 25.0],
    ['parvis du Trocadéro', P(2.2887, 48.862), 21.7], ['Panthéon', P(2.34613, 48.84622), 24.7], ['Gare du Nord', P(2.3551, 48.8806), 21.0],
    ['Concorde', [0, 0], 0],
  ];
  for (const [name, p, want] of cases) assert.ok(Math.abs(h(...p) - want) <= 0.3, `${name} : ${h(...p).toFixed(2)} m, attendu ${want} m`);
});
