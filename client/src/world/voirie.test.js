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
function world(roads, { water = () => false, plazas = [], terrain = null } = {}) {
  // terrain : grille chargée (setHeightmap) transmise comme worldData.terrain : active le drapage exact (createDrape)
  const ctx = { worldData: { roads, plazas, ...(terrain ? { terrain } : {}) }, params: new URLSearchParams('') };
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

// ---- relief en grille (voirie-perf) ----
const { setHeightmap, baseHeightAt } = await import('../../../shared/terrain.js');
const { Y_RAC, Y_ROAD, Y_PAINT, Y_GROUND } = await import('./streets.js');
const { VOID_MIN } = await import('./levels.js');
/** Grille synthétique au format des fichiers terrain (pas de 10 cm, comme Paris) : relief vallonné ou plan incliné. */
function reliefGrid(kind, seed = 3, A = 60) {
  const nx = 30, nz = 30, data = new Array(nx * nz); let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) data[j * nx + i] = kind === 'plat' ? 200 : kind === 'plan' ? 200 + 3 * i + 2 * j : Math.round(400 + A * Math.sin(i * 0.5) * Math.cos(j * 0.4) + 6 * rnd());
  return { x0: -450, z0: -450, cell: 30, nx, nz, scale: 0.1, data };
}
/** Triangles de g (debugRoad) : [[x, y, z] × 3, couche, biais]. */
const trisOf = (g) => { const out = []; for (let t = 0; t < g.idx.length; t += 3) { const v = [g.idx[t], g.idx[t + 1], g.idx[t + 2]]; out.push([v.map((i) => [g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]]), g.surf[v[0] * 4], g.surf[v[0] * 4 + 1]]); } return out; };

test('relief : raccord arrière des trottoirs jamais plus de 2 cm sous le maillage du sol (≤ relief − 3 cm)', () => {
  const G = reliefGrid('colline'); setHeightmap(G);
  try {
    const { net, streets } = world([
      { name: 'Rue R', kind: 'street', width: 8, sidewalk: 3, points: [[-300, 10], [-60, 25], [120, -5], [300, 40]] },
    ], { terrain: G }); // drapage exact actif (sans worldData.terrain, l'ancien ruban était seul testé)
    const g = streets.debugRoad(0);
    let n = 0, worst = 0;
    for (const [P, layer] of trisOf(g)) {
      if (layer !== 1) continue; // L_SIDEWALK
      const off = P.map((p) => p[1] - baseHeightAt(p[0], p[2]));
      if (Math.min(...off) > 0.05) continue; // corps du trottoir (Y_WALK) : seul le raccord descend au sol
      for (let a = 0; a <= 8; a++) for (let b = 0; a + b <= 8; b++) {
        const u = a / 8, v = b / 8, w = 1 - u - v, x = P[0][0] * w + P[1][0] * u + P[2][0] * v, z = P[0][2] * w + P[1][2] * u + P[2][2] * v, y = P[0][1] * w + P[1][1] * u + P[2][1] * v;
        worst = Math.min(worst, y - baseHeightAt(x, z)); n++;
      }
    }
    assert.ok(n > 100, `raccord échantillonné (${n})`);
    // maillage du sol proche : entre relief + Y_GROUND - 4,5 cm et relief + Y_GROUND ; raccord ≥ relief + Y_GROUND - 2 cm
    assert.ok(worst >= Y_GROUND - 0.02 - 1e-6, `raccord ${worst.toFixed(3)} m sous le relief`);
    assert.ok(Y_RAC > Y_GROUND, 'bord extérieur du raccord au-dessus des sommets du sol');
  } finally { setHeightmap(null); }
});

test('relief : sur une pente régulière la chaussée reste un quad par tronçon droit (pas de découpe inutile)', () => {
  const count = (kind) => {
    const G = reliefGrid(kind); setHeightmap(G);
    try {
      const { streets } = world([{ name: 'Rue P', kind: 'street', width: 8, sidewalk: 3, points: [[-200, 3], [200, 7]] }], { terrain: G });
      const T = trisOf(streets.debugRoad(0));
      for (const [P, layer, bias] of T) if (layer === 0 && bias < 5) for (const p of P) assert.ok(Math.abs(p[1] - baseHeightAt(p[0], p[2]) - Y_ROAD) < 1e-4);
      return { all: T.length, asphalt: T.filter(([, layer, bias]) => layer === 0 && bias < 5).length };
    } finally { setHeightmap(null); }
  };
  // même découpe qu'au plat (tuiles, bouts de route) : la pente seule n'ajoute aucun triangle, chaussée et trottoirs compris
  const flat = count('plat'), slope = count('plan');
  assert.deepEqual(slope, flat);
  assert.ok(flat.asphalt <= 8, `${flat.asphalt} triangles de chaussée`);
});

test('relief : sol évidé au-dessus des chaussées dénivelées dès que chaussée et marquage passeraient sous le maillage du sol', () => {
  // maillage du sol proche au plus haut : relief + Y_GROUND ; une chaussée à VOID_MIN sous le relief reste au-dessus
  assert.ok(-VOID_MIN + Y_ROAD > Y_GROUND, `chaussée à ${(-VOID_MIN + Y_ROAD).toFixed(3)}`);
  assert.ok(-VOID_MIN + Y_PAINT > Y_GROUND);
});

const { TOL_DRAPE, TOL_DN } = await import('./streets.js');
const { createLevels } = await import('./levels.js');
/** Écart vertical (min, max) des triangles retenus (filtre) à ref(x, z), sur une grille barycentrique dense (pas 1/8). */
function spread(tris, keep, ref) {
  let lo = Infinity, hi = -Infinity, n = 0;
  for (const [P, layer, bias] of tris) {
    if (!keep(P, layer, bias)) continue;
    for (let a = 0; a <= 8; a++) for (let b = 0; a + b <= 8; b++) {
      const u = a / 8, v = b / 8, w = 1 - u - v, x = P[0][0] * w + P[1][0] * u + P[2][0] * v, z = P[0][2] * w + P[1][2] * u + P[2][2] * v, y = P[0][1] * w + P[1][1] * u + P[2][1] * v;
      const d = y - ref(x, z); if (d < lo) lo = d; if (d > hi) hi = d; n++;
    }
  }
  return { lo, hi, n };
}

test('relief : chaussée dessinée à 2 cm au plus de la physique (relief + hauteur de la classe), carrefours compris', () => {
  // à 3,5 cm, une roue s'enfonçait ou flottait de 3,5 cm au milieu des grandes facettes (Concorde : 4 998 échantillons > 2 cm)
  assert.ok(TOL_DRAPE <= 0.02 && Math.max(...TOL_DN) <= 0.02);
  const G = reliefGrid('colline'); setHeightmap(G);
  try {
    const { net, streets } = world([
      { name: 'Avenue A', kind: 'avenue', width: 16, sidewalk: 4, points: [[-300, 10], [-60, 25], [120, -5], [300, 40]] },
      { name: 'Rue B', kind: 'street', width: 8, sidewalk: 3, points: [[-70, -250], [-65, -100], [-60, 25]] }, // en T sur l'avenue
    ], { terrain: G });
    const ref = (x, z) => baseHeightAt(x, z) + Y_ROAD;
    const road = (P, layer, bias) => layer === 0 && bias < 5; // bitume (le marquage, biais ≥ 5, est au-dessus)
    for (const ri of [0, 1]) {
      const s = spread(trisOf(streets.debugRoad(ri)), road, ref);
      assert.ok(s.n > 500, `route ${ri} échantillonnée (${s.n})`);
      assert.ok(s.hi <= TOL_DRAPE + 1e-4 && s.lo >= -TOL_DRAPE - 1e-4, `route ${ri} : ${s.lo.toFixed(4)} / ${s.hi.toFixed(4)}`);
    }
    // pastille du carrefour (petits triangles compris : sur un pli raide, 1,5 m de côté s'écartaient encore de 2,6 cm)
    let nj = 0;
    for (const e of net.junctions || []) {
      const s = spread(trisOf(streets.debugJunction(e)), road, ref);
      if (!s.n) continue; nj++;
      assert.ok(s.hi <= TOL_DRAPE + 1e-4 && s.lo >= -TOL_DRAPE - 1e-4, `carrefour : ${s.lo.toFixed(4)} / ${s.hi.toFixed(4)}`);
    }
    assert.ok(nj >= 1, 'au moins une pastille de carrefour contrôlée');
  } finally { setHeightmap(null); }
});

test('relief : route dénivelée au ras du sol (ancien tracé de ruban) : raccord arrière jamais plus de 2 cm sous le maillage du sol', () => {
  // Toulouse (avenue de Castres, avenue Jacques Chirac) : cordes de 18 m sans racEnd, bord extérieur au plan incliné du
  // tablier et non au relief : jusqu'à 6,8 cm sous le relief (4 cm sous le sol)
  // (avant correction : 11 cm sous le relief sur ce relief raide)
  const G = reliefGrid('colline', 3, 120); setHeightmap(G);
  try {
    const { streets } = world([
      { name: 'Avenue C', kind: 'avenue', width: 10, sidewalk: 3, points: [[-300, -200], [-60, -100], [120, 50], [300, 200]], ele: [0, 0.1, 0.1, 0] },
    ], { terrain: G });
    const s = spread(trisOf(streets.debugRoad(0)), (P, layer) => layer === 1 && Math.min(...P.map((p) => p[1] - baseHeightAt(p[0], p[2]))) <= 0.05, baseHeightAt);
    assert.ok(s.n > 100, `raccord échantillonné (${s.n})`);
    assert.ok(s.lo >= Y_GROUND - 0.02 - 1e-6, `raccord ${s.lo.toFixed(3)} m sous le relief`);
  } finally { setHeightmap(null); }
});

test('relief : about de trottoir large (coupé par une chaussée) au-dessus du relief sur toute sa largeur', () => {
  // avenue Saint-Exupéry (Toulouse) : about de 11,7 m posé d'un seul quad plan, pied jusqu'à 6,7 cm sous le relief
  const G = reliefGrid('colline'); setHeightmap(G);
  try {
    const { streets } = world([
      { name: 'Cours D', kind: 'avenue', width: 10, sidewalk: 12, points: [[-300, 10], [300, 40]] },
      { name: 'Rue E', kind: 'street', width: 8, sidewalk: 0, points: [[-40, -200], [-20, 260]] },
    ], { terrain: G });
    const T = trisOf(streets.debugRoad(0));
    const s = spread(T, (P, layer, bias) => layer === 7 && bias === 5, baseHeightAt); // bordures et abouts (L_PLAIN)
    assert.ok(s.n > 100, `bordures échantillonnées (${s.n})`);
    assert.ok(s.lo >= Y_GROUND - 0.02 - 1e-6, `about ${s.lo.toFixed(3)} m sous le relief`);
  } finally { setHeightmap(null); }
});

test('relief : rampe en remblai sur relief en dévers : trottoir et raccord côté déblai jamais sous relief + Y_RAC', () => {
  // Toulouse, avenue Jacques Chirac (2571 ; 224) : tablier à +0,44 m sur l'axe, relief plus haut en travers ; le bord
  // extérieur du trottoir (et le bord intérieur de son raccord) passait 6,4 cm sous le relief, 3 cm sous le maillage du sol
  // relief en dévers : 20 % de pente en travers de l'avenue (nord-sud), tablier à +0,3 m sur l'axe (remblai) ; avant
  // correction : bord du trottoir amont 20 cm sous le relief (4,8 cm à 15 %)
  const G = reliefGrid('plat'); for (let j = 0; j < G.nz; j++) for (let i = 0; i < G.nx; i++) G.data[j * G.nx + i] = 2000 + 60 * j + (i % 3) * 4;
  setHeightmap(G);
  try {
    const roads = [{ name: 'Avenue J', kind: 'avenue', width: 6.5, sidewalk: 1.8, points: [[-300, 5], [-100, 5], [100, 5], [300, 5]], ele: [0, 0.3, 0.3, 0] }];
    const ctx = { worldData: { roads, plazas: [], terrain: G }, params: new URLSearchParams('') };
    const net = createRoadNet(ctx, PROFILE), levels = createLevels(ctx, net);
    const streets = createStreets({ ...ctx, THREE: null }, net, { isWater: () => false, isRiver: () => false }, PROFILE, levels);
    let n = 0, lo = Infinity;
    for (const [P, layer] of trisOf(streets.debugRoad(0))) {
      if (layer !== 1) continue; // L_SIDEWALK : corps et raccord
      for (const p of P) { lo = Math.min(lo, p[1] - baseHeightAt(p[0], p[2])); n++; }
    }
    assert.ok(n > 100, `trottoir échantillonné (${n})`);
    assert.ok(lo >= Y_RAC - 1e-4, `trottoir ou raccord ${lo.toFixed(3)} m sous le relief`);
  } finally { setHeightmap(null); }
});

test('relief : route dénivelée au ras du sol sur une cuvette en travers : chaussée à 2 cm au plus du relief (haut et bas)', () => {
  // Toulouse, Le Fil d'Ariane (-4436 ; -1221,6) : quads de 1,2 m sur toute la largeur (12,5 m), coupés en travers au
  // seul critère du milieu de l'arête : bitume 13,4 cm au-dessus de la physique ; ici, pli en V le long de l'axe :
  // 64 cm avant correction, puis 2,9 cm (arêtes en travers seules contrôlées : intérieur des quads, nœuds de la grille,
  // 3,2 cm au Fil d'Ariane) ; écart exact de chaque quad tracé au relief : 2 cm
  const G = reliefGrid('plat'); for (let j = 0; j < G.nz; j++) for (let i = 0; i < G.nx; i++) G.data[j * G.nx + i] = 2000 + 25 * Math.abs(j - 15) + (j === 15 ? -6 : 0) + 3 * i;
  setHeightmap(G);
  try {
    const roads = [{ name: 'Le Fil', kind: 'trunk', width: 12.5, sidewalk: 0, points: [[-300, -4], [-150, -4], [150, 2], [300, 2]], ele: [0.6, 0, 0, 0.6] }];
    const ctx = { worldData: { roads, plazas: [], terrain: G }, params: new URLSearchParams('') };
    const net = createRoadNet(ctx, PROFILE), levels = createLevels(ctx, net);
    const streets = createStreets({ ...ctx, THREE: null }, net, { isWater: () => false, isRiver: () => false }, PROFILE, levels);
    assert.ok(net.roads[0]._ele);
    let n = 0, hi = -Infinity, lo = Infinity;
    for (const [P, layer, bias] of trisOf(streets.debugRoad(0))) {
      if (layer !== 0 || bias >= 5 || Math.abs(P[0][0]) > 120) continue; // bitume, sur la partie au ras du sol
      // (sommets au relief seulement : rampe exclue)
      if (P.some((p) => Math.abs(p[1] - baseHeightAt(p[0], p[2]) - Y_ROAD) > 5e-3)) continue;
      const N = 24;
      for (let a = 0; a <= N; a++) for (let b = 0; a + b <= N; b++) {
        const u = a / N, v = b / N, w = 1 - u - v, x = P[0][0] * w + P[1][0] * u + P[2][0] * v, z = P[0][2] * w + P[1][2] * u + P[2][2] * v, y = P[0][1] * w + P[1][1] * u + P[2][1] * v;
        const d = y - baseHeightAt(x, z) - Y_ROAD; hi = Math.max(hi, d); lo = Math.min(lo, d); n++;
      }
    }
    assert.ok(n > 1000, `chaussée échantillonnée (${n})`);
    assert.ok(hi <= 0.02 + 1e-3 && lo >= -0.02 - 1e-3, `chaussée de ${lo.toFixed(3)} à ${hi.toFixed(3)} m de la physique`);
  } finally { setHeightmap(null); }
});

test('relief : trottoir abaissé au ras du relief là où l\'escalier central du square Louise-Michel le traverse', () => {
  // rue du Cardinal-Dubois (repère local du Sacré-Cœur, x ±6,8, z ~79) : physique = relief, trottoir dessiné 11 cm plus
  // haut : les pieds s'y enfonçaient de 0,118 m au sortir des marches. Rue synthétique en travers du rectangle abaissé.
  const G = reliefGrid('colline'); setHeightmap(G);
  try {
    const lm = { x: 40, z: -20, rot: 0.3 }, cs = Math.cos(lm.rot), sn = Math.sin(lm.rot);
    const toWorld = (x, z) => [lm.x + x * cs + z * sn, lm.z - x * sn + z * cs];
    const roads = [{ name: 'Rue du Cardinal-Dubois', kind: 'street', width: 7, sidewalk: 8, points: [toWorld(60, 90), toWorld(-60, 90)] }];
    const ctx = { worldData: { roads, plazas: [], terrain: G }, params: new URLSearchParams(''), LANDMARK_BY_ID: { sacrecoeur: lm } };
    const net = createRoadNet(ctx, PROFILE);
    const streets = createStreets({ ...ctx, THREE: null }, net, { isWater: () => false, isRiver: () => false }, PROFILE, null);
    const T = trisOf(streets.debugRoad(0));
    const top = (x, z) => { const [X, Z] = toWorld(x, z); let best = -Infinity; for (const [P] of T) { const [a, b, c] = P, d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]); if (Math.abs(d) < 1e-12) continue; const l1 = ((b[2] - c[2]) * (X - c[0]) + (c[0] - b[0]) * (Z - c[2])) / d, l2 = ((c[2] - a[2]) * (X - c[0]) + (a[0] - c[0]) * (Z - c[2])) / d, l3 = 1 - l1 - l2; if (l1 < -1e-7 || l2 < -1e-7 || l3 < -1e-7) continue; best = Math.max(best, l1 * a[1] + l2 * b[1] + l3 * c[1]); } return best - baseHeightAt(X, Z); };
    // dans le débouché de l'escalier (x ±6,8) : au plus 5 cm au-dessus de la physique, sur les deux trottoirs
    for (const z of [79, 80, 82, 85, 95, 98, 101]) for (const x of [-6.8, -3, 0, 3, 6.8]) { const d = top(x, z); assert.ok(d > -0.03 && d <= 0.05, `(${x}, ${z}) : ${d.toFixed(3)}`); }
    // ailleurs, trottoir surélevé ordinaire
    for (const x of [-30, 30]) assert.ok(top(x, 81) > 0.07, `trottoir ordinaire en (${x}, 81) : ${top(x, 81).toFixed(3)}`);
  } finally { setHeightmap(null); }
});

test('relief : rampe qui remonte au ras du relief juste avant un carrefour : sol évidé jusqu\'au-delà de la pastille', () => {
  // Toulouse, avenue de la Garonnette (-240,6 ; 662,4) : évidement arrêté 0,6 m après le point à -2 cm, bas-côté et
  // pastille du carrefour (le nœud est 0,4 m plus loin) jusqu'à 4,7 cm sous le maillage du sol
  const G = reliefGrid('colline'); setHeightmap(G);
  try {
    const roads = [
      { name: 'Rue G', kind: 'street', width: 3.5, sidewalk: 0, points: [[-120, 0], [-60, 0], [-3, 0], [0, 0], [60, 0]], ele: [-0.6, -0.4, -0.06, 0, 0] },
      { name: 'Rue H', kind: 'street', width: 3.3, sidewalk: 2.3, points: [[0, 0], [0, 70]] },
    ];
    const ctx = { worldData: { roads, plazas: [], terrain: G }, params: new URLSearchParams('') };
    const net = createRoadNet(ctx, PROFILE), levels = createLevels(ctx, net);
    const e = (net.junctions || []).find((j) => Math.hypot(j.p[0], j.p[1]) < 1e-6);
    assert.ok(e, 'carrefour au bout de la rampe');
    const inQ = (Q, x, z) => { let sg = 0; for (let k = 0; k < Q.length; k++) { const [ax, az] = Q[k], [bx, bz] = Q[(k + 1) % Q.length], c = (bx - ax) * (z - az) - (bz - az) * (x - ax); if (c > 0) sg |= 1; else if (c < 0) sg |= 2; } return sg !== 3; };
    const voided = (x, z) => levels.voidQuads.some((Q) => inQ(Q, x, z));
    // la pastille (≈ 1,5 demi-largeur autour du nœud) et le bas-côté de la rampe jusqu'au nœud : sol évidé
    for (const [x, z] of [[-1, 0], [0, 0], [1.5, 0], [-1, 2.2], [-1, -2.2], [1.5, 2.2], [1.5, -2.2]]) assert.ok(voided(x, z), `sol plein en (${x}, ${z})`);
    // mais pas loin au-delà, et les murets de la tranchée (voidRuns) ne sont pas prolongés jusqu'au carrefour
    assert.ok(!voided(12, 0));
    const r = net.roads[0]; assert.ok(!levels.voidedAt(r._i, 120.8, 122), 'murets prolongés jusqu\'au carrefour');
  } finally { setHeightmap(null); }
});

test('relief : rampe peu profonde (dès VOID_MIN) : sol évidé là où la chaussée passerait sous le maillage du sol', () => {
  const G = reliefGrid('colline'); setHeightmap(G);
  try {
    // rampe de tranchée : de 0 à -0,3 m puis retour au sol ; seuls les tronçons à plus de VOID_MIN sous le relief sont évidés
    const roads = [{ name: 'Rue F', kind: 'street', width: 8, sidewalk: 2, points: [[-200, 0], [-100, 0], [-40, 0], [0, 0], [40, 0], [100, 0], [200, 0]], ele: [0, 0, -0.04, -0.3, -0.06, 0, 0] }];
    const ctx = { worldData: { roads, plazas: [], terrain: G }, params: new URLSearchParams('') };
    const net = createRoadNet(ctx, PROFILE), levels = createLevels(ctx, net);
    const streets = createStreets({ ...ctx, THREE: null }, net, { isWater: () => false, isRiver: () => false }, PROFILE, levels);
    const r = net.roads[0];
    let nv = 0;
    for (let s = 1; s < r._len - 1; s += 0.5) {
      const e = net.eleAt(r, s);
      if (e < -VOID_MIN - 1e-3) { assert.ok(levels.voidedAt(r._i, s - 0.01, s + 0.01), `s=${s} e=${e.toFixed(3)} non évidé`); nv++; }
      if (e > -0.02 + 1e-3 && Math.abs(s - 100) > 12 && Math.abs(s - 300) > 12) assert.ok(!levels.voidedAt(r._i, s - 0.01, s + 0.01), `s=${s} e=${e.toFixed(3)} évidé à tort`);
    }
    assert.ok(nv > 50, `${nv} échantillons évidés`);
    // hors sol évidé, chaussée et marquage restent au-dessus du maillage du sol (au plus haut relief + Y_GROUND)
    const g = trisOf(streets.debugRoad(0));
    let n = 0;
    for (const [P, layer, bias] of g) {
      if (!(layer === 0 || layer === 5)) continue;
      const cx = (P[0][0] + P[1][0] + P[2][0]) / 3; net.pointAt(r, Math.max(0, Math.min(r._len, cx + 200)), 0, o);
      const sc = cx + 200; if (levels.voidedAt(r._i, sc - 1, sc + 1)) continue;
      for (const p of P) { assert.ok(p[1] - baseHeightAt(p[0], p[2]) > Y_GROUND + 1e-3, `chaussée sous le sol à x=${p[0].toFixed(1)} (${(p[1] - baseHeightAt(p[0], p[2])).toFixed(3)})`); n++; }
    }
    assert.ok(n > 20);
  } finally { setHeightmap(null); }
});
