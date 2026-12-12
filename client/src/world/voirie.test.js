// Tests purs de la voirie (G2 : trottoirs, jonctions, barrières) sur des réseaux synthétiques, sans navigateur.
// node --test client/src/world/voirie.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    if (spec.startsWith('@shared/')) return next(new URL('../../../shared/' + spec.slice(8), ${JSON.stringify(import.meta.url)}).href, ctx);
    return next(spec, ctx);
  }`));
const { createRoadNet, JOIN_GAP } = await import('./roadnet.js');
const { createStreets } = await import('./streets.js');

const PROFILE = { roadProfiles: [], zones: () => [], plazaRoads: /^(Place|Parvis|Esplanade) / };
function world(roads, { water = () => false, plazas = [] } = {}) {
  const ctx = { worldData: { roads, plazas }, params: new URLSearchParams('') };
  const net = createRoadNet(ctx, PROFILE);
  const masks = { isWater: water, isRiver: water };
  const streets = createStreets({ ...ctx, THREE: null }, net, masks, PROFILE, null);
  return { net, streets };
}
const o = { _k: 0 };
/** Distance minimale d'un point à la polyligne d'une route. */
const distTo = (r, x, z) => { let d = Infinity; for (let k = 0; k < r.points.length - 1; k++) { const a = r.points[k], b = r.points[k + 1], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz; let t = ((x - a[0]) * dx + (z - a[1]) * dz) / l2; t = Math.max(0, Math.min(1, t)); d = Math.min(d, Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z)); } return d; };

test('seuils : seuil de raccord des ouvrages = GAP de levels.js ; largeur des données inchangée ; place = simple marque', async () => {
  const { readFileSync } = await import('node:fs');
  const lv = readFileSync(new URL('./levels.js', import.meta.url), 'utf8');
  assert.equal(+lv.match(/const GAP = ([\d.]+)/)[1], JOIN_GAP);
  const { net } = world([
    { name: 'Cours X', kind: 'street', width: 7, sidewalk: 25, points: [[0, 0], [100, 0]] },
    { name: 'Place Y', kind: 'street', width: 7, sidewalk: 4, points: [[0, 50], [100, 50]] },
  ]);
  // _sw reste celui de HEAD (bâtiments, arbres, berges en dépendent) : c'est le dessin qui borne la bande au dégagement
  assert.equal(net.roads[0]._sw, 25);
  assert.equal(net.roads[1]._sw, 4); assert.notEqual(net.roads[0]._plaza, true);
  assert.equal(PROFILE.plazaRoads.test('Place Y'), true);
});

/** Largeur maximale d'une bande walkRuns (profil par nœuds [s, w, …] à l'indice 5). */
const wMax = (run) => { let m = 0; for (let k = 1; k < run[5].length; k += 2) m = Math.max(m, run[5][k]); return m; };
const PTD = (net) => net.pointAtD || net.pointAt;

test('épingle (deux sens fusionnés) : le décalage latéral ne pivote plus sur le segment, le trottoir ne couvre pas l\'autre brin', () => {
  // aller vers l'est, demi-tour serré, retour 6 m plus au sud
  const { net, streets } = world([{ name: 'Avenue E', kind: 'avenue', width: 8, sidewalk: 4, points: [[0, 0], [150, 0], [150, 6], [0, 6]] }]);
  const r = net.roads[0];
  // décalage côté extérieur (nord, gauche du sens aller) : à hw + 1 m de la polyligne entière, partout sur le 1er brin
  for (let s = 5; s < 145; s += 5) { PTD(net)(r, s, r._hw + 1, o); assert.ok(distTo(r, o.x, o.z) > r._hw + 0.5, `s=${s} d=${distTo(r, o.x, o.z)}`); }
  // le trottoir intérieur (entre les deux brins) est entièrement coupé, l'extérieur est posé
  for (const sg of [1, -1]) for (const [s0, s1, w] of streets.walkRuns(r, 0, r._len, sg)) for (let s = s0 + 0.5; s < s1; s += 1) for (let off = r._hw + 0.5; off < r._hw + w; off += 0.5) {
    PTD(net)(r, s, sg * off, o);
    assert.ok(distTo(r, o.x, o.z) > r._hw - 0.3, `trottoir sur l'autre brin à s=${s.toFixed(1)} off=${off}`);
  }
  assert.ok(streets.walkRuns(r, 0, 140, 1).length > 0);
});

test('trottoir large : rétréci devant une chaussée parallèle, coupé sur l\'eau', () => {
  const { net, streets } = world([
    { name: 'Quai A', kind: 'street', width: 7, sidewalk: 9, points: [[0, 0], [200, 0]] },
    { name: 'Voie B', kind: 'street', width: 7, points: [[0, 12], [200, 12]] }, // chaussée de B : z de 8,5 à 15,5
  ], { water: (x, z) => x > 150 && z < -4 });
  const A = net.roads[0];
  const right = streets.walkRuns(A, 0, A._len, -1); // côté +z (droite du sens de parcours)
  assert.ok(right.length >= 1);
  for (const run of right) { const w = wMax(run); assert.ok(A._hw + w <= 8.5, `trottoir de ${w} m jusqu'à ${A._hw + w}`); }
  // côté nord : canal au-delà de x = 150 -> bande rétrécie là (ou coupée)
  const left = streets.walkRuns(A, 0, A._len, 1);
  // profil : la largeur au-delà de x = 152 reste hors de l'eau (z > -4)
  for (const [, , , , , K] of left) for (let k = 0; k < K.length; k += 2) if (K[k] > 152) assert.ok(A._hw + K[k + 1] < 4 + 0.01, `trottoir sur l'eau s=${K[k]} w=${K[k + 1]}`);
  // pas de crans : pente du profil <= 1 m/m
  for (const run of [...left, ...right]) { const K = run[5]; for (let k = 0; k + 3 < K.length; k += 2) assert.ok(Math.abs(K[k + 3] - K[k + 1]) <= (K[k + 2] - K[k]) * 1.001 + 1e-6, 'cran de largeur'); }
});

test('pastille de carrefour : jamais de bitume sur une voie pavée, polygone passant par les coins', () => {
  // rue pavée est-ouest traversante, avenue bitume large qui arrive du sud en biais
  const { net, streets } = world([
    { name: 'Rue P', kind: 'street', width: 6, surface: 'sett', points: [[-60, 0], [0, 0], [60, 0]] },
    { name: 'Avenue Q', kind: 'avenue', width: 16, points: [[0, 0], [30, 60]] },
  ]);
  const j = net.junctions[0]; assert.ok(j);
  assert.equal(j.cls, 2); assert.equal(j.hwc[1], 3); assert.equal(j.hwc[2], 8);
  const g = streets.debugJunction(j);
  const P = net.roads[0];
  let asphaltOnSett = 0, area = 0;
  for (let t = 0; t < g.idx.length; t += 3) {
    const v = [g.idx[t], g.idx[t + 1], g.idx[t + 2]];
    const cx = v.reduce((s, i) => s + g.pos[i * 3], 0) / 3, cz = v.reduce((s, i) => s + g.pos[i * 3 + 2], 0) / 3;
    const bias = g.surf[v[0] * 4 + 1];
    const [a, b, c] = v.map((i) => [g.pos[i * 3], g.pos[i * 3 + 2]]);
    area += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
    if (bias === 3 && distTo(P, cx, cz) < P._hw - 0.3) asphaltOnSett++;
  }
  assert.equal(asphaltOnSett, 0);
  assert.ok(area > 20, `aire ${area}`);
});

test('passages piétons : aucun au pied d\'un tablier', () => {
  const { net } = world([
    { name: 'Rue R', kind: 'street', width: 8, points: [[-100, 0], [0, 0]] },
    { name: 'Rampe S', kind: 'street', width: 8, points: [[0, -100], [0, 0], [0, 100]], ele: [0, 1.2, 4] },
    { name: 'Rue U', kind: 'street', width: 8, points: [[-100, 0], [-100, 100]] },
  ]);
  const R = net.roads[0];
  // au bout est de R, la rampe S (déjà 1,2 m au-dessus du sol) : pas de passage piéton contre son parapet
  const info = net.runsInfo(R);
  assert.ok(info.length >= 1);
  const last = info[info.length - 1];
  assert.equal(last.cwB, false);
});

test('clearance : rayon exact contre les emprises voisines du même niveau', () => {
  const { net } = world([
    { name: 'Rue A', kind: 'street', width: 6, points: [[0, 0], [100, 0]] },
    { name: 'Rue B', kind: 'street', width: 6, points: [[0, 20], [100, 20]] }, // chaussée de B : z de 17 à 23
  ]);
  const d = net.clearance(50, 3.5, 0, 1, 30, 0);
  assert.ok(d > 13 && d < 14, `dégagement ${d}`); // bord de B à 17 - 0,1 de marge
  assert.ok(net.clearance(50, -3.5, 0, -1, 30, 0) >= 30);
});

test('passage piéton : aucun au pied d\'un pont sur l\'eau (garde-corps)', () => {
  // la rivière passe sous le pont juste au nord du carrefour (tête de pont contre le passage)
  const water = (x, z) => z > 9 && z < 50;
  const { net } = world([
    { name: 'Rue C', kind: 'street', width: 8, points: [[-100, 0], [0, 0]] },
    { name: 'Pont D', kind: 'street', width: 10, bridge: true, points: [[0, -60], [0, 0], [0, 60]] },
  ], { water });
  net.setWaterTest(water);
  const last = net.runsInfo(net.roads[0]).at(-1);
  assert.equal(last.cwB, false);
  // témoin : même carrefour sans eau -> passage posé
  const dry = world([
    { name: 'Rue C', kind: 'street', width: 8, points: [[-100, 0], [0, 0]] },
    { name: 'Rue D', kind: 'street', width: 10, points: [[0, -60], [0, 0], [0, 60]] },
  ]);
  dry.net.setWaterTest(() => false);
  assert.equal(dry.net.runsInfo(dry.net.roads[0]).at(-1).cwB, true);
});

test('jonction : le coin de trottoir comble l\'angle sans empiéter sur une chaussée', () => {
  const { net, streets } = world([
    { name: 'Rue E', kind: 'street', width: 8, sidewalk: 3, points: [[-60, 0], [0, 0], [60, 0]] },
    { name: 'Rue F', kind: 'street', width: 8, sidewalk: 3, points: [[0, 0], [0, 60]] },
  ]);
  const g = streets.debugJunction(net.junctions[0]);
  let onRoad = 0;
  for (let t = 0; t < g.idx.length; t += 3) {
    const v = [g.idx[t], g.idx[t + 1], g.idx[t + 2]];
    if (g.surf[v[0] * 4 + 1] !== 4) continue; // pièces de trottoir uniquement
    const cx = v.reduce((s, i) => s + g.pos[i * 3], 0) / 3, cz = v.reduce((s, i) => s + g.pos[i * 3 + 2], 0) / 3;
    if (net.roadAtPad(cx, cz, -0.3, true, 0)) onRoad++;
  }
  assert.equal(onRoad, 0);
});
