// Relief réel de Paris (shared/world/paris/terrain.json, produit par tools/osm/v5/terrain.mjs --city paris).
// Les tests Node ne chargent pas la grille par défaut (repli analytique) : on la charge ici et on vérifie, avec la
// fonction du jeu (baseHeightAt), les défauts corrigés à la source :
//   - la tranchée Saint-Lazare / Batignolles est gommée au niveau des rues qui la franchissent (place de l'Europe…), et ses
//     ponts sont à la hauteur de leurs rues d'accès, sans creux, faisceau des Batignolles compris (berges) ; les rues
//     réelles hors de ce faisceau ne bougent pas (rue de Maubeuge, au vrai sol dans un creux naturel près de la gare du Nord) ;
//   - la place de la Concorde et ses trottoirs sont plats (≤ 0,3 m), les terrasses des Tuileries restent hautes ;
//   - aucune bosse de bruit du MNT : toute bosse de 0,5 à 2 m est une bosse réelle recensée (le MNT lissé à 150 m ou le sol des
//     rues la montre), et aucune bosse réelle n'est effacée (Carrousel du Louvre, Faubourg-Saint-Honoré, rue du Rocher) ;
//   - le fondu près de la Seine ne crée pas de bourrelet (pont Alexandre III → Invalides) ;
//   - base = 0 sur l'eau et à moins de 40 m de la Seine ;
//   - les grands repères du relief ne bougent pas.
// MZ_PARIS_TERRAIN=<fichier> : vérifie une autre grille (par exemple l'ancienne, pour voir les tests échouer).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { setHeightmap, baseHeightAt } from '../../terrain.js';
import { geoFor } from '../../cities.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FILE = process.env.MZ_PARIS_TERRAIN || join(HERE, 'terrain.json');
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

test('ponts de la tranchée Saint-Lazare / Batignolles : à la hauteur des rues d’accès, sans creux', () => {
  // [nom, polyligne, centre du franchissement, longueur franchie (premier → dernier rail), écart réel toléré]. Pour chacun :
  // le tablier et les 100 derniers mètres de chaque rue d'accès sans creux de plus de 0,5 m sous la corde ; le milieu du
  // tablier à 1,5 m au plus de la hauteur des rues d'accès, prise à la fois en moyenne sur leurs 100 derniers mètres et à
  // leurs bouts à 100 m. Rue Cardinet : la rue descend réellement de 3 m vers l'est juste après le pont (MNT brut : culées
  // à 9,35 m, bouts à 100 m à 7,25 m en moyenne, soit 2,1 m) ; comme la montée de la rue de Saint-Pétersbourg, cet écart
  // réel est accepté aux bouts (2,1 m), pas en moyenne. Le tablier est à 0,2 m de ses culées réelles.
  const cases = [
    ['rue Cardinet', chain([2013, true], [2014, false], [2371, false], [2015, false]), [-483, -2455], 61, 2.1],
    ['rue des Dames', chain([1811, true], [1810, false], [1212, false], [1809, false]), [-117, -1977], 39],
    ['rue La Condamine', chain([1202, false], [2378, false], [1203, false]), [-175, -2066], 39],
    ['rue Legendre', chain([2983, false], [2379, false], [770, false]), [-300, -2252], 37],
    ['boulevard des Batignolles', road.get(779).points, [-26, -1832], 41],
    ['boulevard des Batignolles (contre-allée)', road.get(780).points, [-41, -1855], 39],
  ];
  const mean = (v) => v.reduce((s, x) => s + x, 0) / v.length;
  for (const [name, p, c, span, real = 1.5] of cases) {
    let sc = 0, best = Infinity; for (let s = 0; s <= length(p); s += 1) { const q = at(p, s), d = seg(q, c); if (d < best) { best = d; sc = s; } }
    assert.ok(best < 15, `${name} : centre du franchissement à ${best.toFixed(0)} m de la rue`);
    const sa = sc - span / 2, sb = sc + span / 2, la = Math.min(100, sa), lb = Math.min(100, length(p) - sb);
    assert.ok(la >= 60 && lb >= 60, `${name} : rue trop courte pour ses accès (${la.toFixed(0)} / ${lb.toFixed(0)} m)`); // rue La Condamine : 66 m côté ouest
    const before = profile(p, sa - la, sa), deck = profile(p, sa, sb), after = profile(p, sb, sb + lb);
    for (const [part, pr] of [['accès 1', before], ['tablier', deck], ['accès 2', after]]) assert.ok(pr.dip <= 0.5, `${name} (${part}) : creux de ${pr.dip.toFixed(2)} m sous la corde`);
    const mid = h(...at(p, sc)), ends = (before.a + after.b) / 2, avg = (mean(before.v) + mean(after.v)) / 2;
    assert.ok(Math.abs(mid - avg) <= 1.5, `${name} : tablier ${mid.toFixed(2)} m, rues d'accès (100 derniers mètres) ${avg.toFixed(2)} m`);
    assert.ok(Math.abs(mid - ends) <= real, `${name} : tablier ${mid.toFixed(2)} m, rues d'accès à 100 m ${ends.toFixed(2)} m`);
  }
  // rue Mère-Teresa (pont du faisceau, au bord nord de l'emprise) et anneau de la place de l'Europe : sans creux
  for (const [name, p] of [['rue Mère-Teresa (pont)', road.get(2832).points], ['place de l’Europe (anneau)', road.get(2686).points]]) {
    const pr = profile(p, 0, length(p)); assert.ok(pr.dip <= 0.5, `${name} : creux de ${pr.dip.toFixed(2)} m sous la corde`);
  }
});

/** Proéminence (dynamique) des maxima régionaux de A (grille gx × gz, 8-voisins) : [{ k, dyn, foot }]. */
function domesOf(A, w, hh) {
  const n = w * hh, order = Array.from({ length: n }, (_, k) => k).sort((a, b) => A[b] - A[a] || a - b);
  const par = new Int32Array(n).fill(-1), top = new Int32Array(n), out = [];
  const find = (a) => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
  for (const c of order) { par[c] = c; top[c] = c; const i = c % w, j = (c / w) | 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if ((!di && !dj) || a < 0 || b < 0 || a >= w || b >= hh) continue; const q = b * w + a; if (par[q] < 0) continue;
      const ra = find(c), rb = find(q); if (ra === rb) continue; const [hi, lo] = A[top[ra]] >= A[top[rb]] ? [ra, rb] : [rb, ra];
      if (top[lo] !== c) out.push({ k: top[lo], dyn: A[top[lo]] - A[c] }); par[lo] = hi; } }
  return out;
}
const node = (k) => [grid.x0 + (k % grid.nx) * grid.cell, grid.z0 + ((k / grid.nx) | 0) * grid.cell];
const inBounds = ([x, z]) => x >= BOUNDS.minX && x <= BOUNDS.maxX && z >= BOUNDS.minZ && z <= BOUNDS.maxZ;

test('faisceaux du Nord et de l’Est, abords de Saint-Lazare : les rues réelles restent au vrai sol', () => {
  // Le relèvement des couloirs ferroviaires à leurs berges ne vaut que pour le faisceau des Batignolles. Appliqué à tous les
  // faisceaux, il relevait des rues réelles qui sont au vrai sol dans un creux naturel : rue de Maubeuge (MNT de la rue
  // 20,3–20,5 m) +1,4 m sur 150 m, rues de Rome et de Stockholm près de Saint-Lazare +0,7 m, Cité de la Chapelle +0,7 m.
  const rm = road.get(227).points; // rue de Maubeuge, de (2512, −2044) à (2422, −1803)
  let max = 0; for (let s = 0; s <= length(rm); s += 5) { const q = at(rm, s); if (q[1] > -2000 && q[1] < -1800) max = Math.max(max, h(...q)); }
  assert.ok(max <= 21.3, `rue de Maubeuge : ${max.toFixed(2)} m (MNT de la rue 20,3–20,5 m ; relevée à 22,4 m par erreur)`);
  for (const [name, q, max] of [['rue de Rome', [118, -1349], 8.5], ['rue de Stockholm', [130, -1290], 6.7], ['Cité de la Chapelle', [2706, -2400], 19.9]])
    assert.ok(h(...q) <= max, `${name} : ${h(...q).toFixed(2)} m en (${q}), au plus ${max} m`);
});

test('place de la Concorde plate (≤ 0,3 m, trottoirs compris), terrasses des Tuileries gardées', () => {
  const place = world.plazas.find((p) => p.name === 'Place de la Concorde').polygon;
  const tuil = world.parks.find((p) => p.name === 'Jardin des Tuileries').polygon;
  const croads = world.roads.filter((r) => r.name === 'Place de la Concorde');
  const inPoly = (x, z, q) => { let c = false; for (let i = 0, j = q.length - 1; i < q.length; j = i++) if ((q[i][1] > z) !== (q[j][1] > z) && x < ((q[j][0] - q[i][0]) * (z - q[i][1])) / (q[j][1] - q[i][1]) + q[i][0]) c = !c; return c; };
  const segD = (x, z, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz, t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)) : 0; return Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz); };
  const polyD = (x, z, q) => { let d = Infinity; for (let k = 0; k < q.length; k++) d = Math.min(d, segD(x, z, q[k], q[(k + 1) % q.length])); return d; };
  const lineD = (x, z, q) => { let d = Infinity; for (let k = 1; k < q.length; k++) d = Math.min(d, segD(x, z, q[k - 1], q[k])); return d; };
  let max = 0, where = null, n = 0;
  for (let z = -200; z <= 220; z += 2) for (let x = -200; x <= 200; x += 2) {
    if (inPoly(x, z, tuil)) continue;
    if (!(inPoly(x, z, place) || polyD(x, z, place) <= 10 || croads.some((r) => lineD(x, z, r.points) <= r.width / 2 + (r.sidewalk || 4)))) continue;
    n++; const v = h(x, z); if (v > max) { max = v; where = [x, z]; } }
  assert.ok(n > 15000, `${n} points sur la place`);
  // avant correction : 1,34 m au bord est (x ≈ 133, z ≈ −20), la terrasse du Jeu de Paume étalée par l'interpolation
  assert.ok(max <= 0.3, `place de la Concorde : ${max.toFixed(2)} m en (${where})`);
  let terr = 0; for (let z = -150; z <= 300; z += 5) for (let x = 0; x <= 350; x += 5) if (inPoly(x, z, tuil) && polyD(x, z, place) < 150) terr = Math.max(terr, h(x, z));
  assert.ok(terr >= 2.3, `terrasses des Tuileries : ${terr.toFixed(2)} m (réellement hautes, à garder)`);
});

test('bosses de 0,5 à 2 m : aucune bosse de bruit, seulement les bosses réelles recensées', () => {
  // Les 21 bosses de 0,5 à 2 m de l'emprise sont réelles : mesurées depuis le même anneau (60 m au-delà de leur emprise),
  // le MNT brut lissé à 150 m les montre à 64–200 % de leur hauteur dans le jeu, et le MNT brut des rues qui les traversent
  // aussi quand il y en a (monceaux Saint-Merri, rue de Choiseul, rue Montmartre ; place de l'Étoile ; éperons de Chaillot,
  // Monceau, Montmartre ; Carrousel du Louvre…). Aucune n'est du bruit du MNT (bâtiment retiré) : le générateur n'en retire
  // aucune. Une nouvelle bosse fait échouer ce test.
  const REAL = [[1103, -590], [1403, 40], [-817, -1340], [2153, 730], [-2497, -140], [893, 370], [-1927, -410], [-2407, -2390], [-2017, -2600], [1313, 1180], [-1597, -890],
    [653, 1240], [533, -2330], [-1927, -890], [1073, -50], [-2767, 130], [2483, 910], [773, -560], [1793, -590], [2513, 2080], [-637, 1360]];
  const A = Float32Array.from(grid.data, (v) => v * grid.scale);
  const bumps = domesOf(A, grid.nx, grid.nz).filter((d) => d.dyn > 0.5 + 1e-6 && d.dyn <= 2 + 1e-6).map((d) => ({ p: node(d.k), dyn: d.dyn })).filter((d) => inBounds(d.p));
  for (const b of bumps) assert.ok(REAL.some((r) => seg(r, b.p) <= 90), `bosse de ${b.dyn.toFixed(1)} m en (${b.p.map(Math.round)}) hors des bosses réelles recensées`);
  // pentes réelles à ne pas effacer (une première correction les avait prises pour du bruit et remises à plat) :
  //   - Jardin et place du Carrousel : MNT brut 34,4–36,0 m NGF contre 33,7–34,1 autour ; MNT lissé 150 m : 69–77 % de la bosse ;
  //   - Faubourg-Saint-Honoré (jardins de l'Élysée et des ambassades) : la rue monte réellement de 0,8 à 1 m vers x ≈ −160 ;
  //   - rue du Rocher, à 150 m de la place de l'Europe : déjà 2 à 3 m SOUS le MNT de la rue (pont au-dessus de la rue de
  //     Madrid), elle ne doit pas descendre davantage.
  const carrousel = domesOf(A, grid.nx, grid.nz).find((d) => seg(node(d.k), [893, 370]) <= 60);
  assert.ok(carrousel && carrousel.dyn >= 1.2, `Carrousel du Louvre : bosse réelle effacée (${carrousel ? carrousel.dyn.toFixed(2) : 0} m)`);
  for (const [name, q, min] of [['Faubourg-Saint-Honoré', [-187, -381], 0.5], ['Faubourg-Saint-Honoré (ouest)', [-427, -501], 0.5], ['rue du Rocher', [-37, -1371], 13.2]])
    assert.ok(h(...q) >= min, `${name} : ${h(...q).toFixed(2)} m en (${q}), attendu ≥ ${min} m (pente réelle)`);
  // une bosse réelle reste : rue Saint-Martin (monceau Saint-Merri), 1,8 → 3,8 m sur 260 m d'après le MNT de la rue
  const sm = road.get(3141).points, pr = profile(sm, 0, length(sm));
  assert.ok(Math.max(...pr.v) - pr.a >= 1.5, `rue Saint-Martin : la bosse réelle de Saint-Merri a disparu (${(Math.max(...pr.v) - pr.a).toFixed(2)} m)`);
});

test('tranchée Saint-Lazare / faisceau des Batignolles : pas de cuvette fermée', () => {
  // creux fermés de la grille (proéminence de −h) dans la zone de la tranchée, emprise de jeu : aucun de plus de 0,3 m
  // (avant correction : 0,5 m entre les ponts Cardinet et Mère-Teresa, faisceau plus large que le couvercle de 120 m)
  const A = Float32Array.from(grid.data, (v) => -v * grid.scale);
  const pits = domesOf(A, grid.nx, grid.nz).map((d) => ({ p: node(d.k), dyn: d.dyn })).filter((d) => inBounds(d.p) && d.p[0] > -800 && d.p[0] < 500 && d.p[1] < -1250 && d.dyn > 0.3);
  assert.deepEqual(pits.map((d) => `(${d.p.map(Math.round)}) ${d.dyn.toFixed(2)} m`), []);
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
