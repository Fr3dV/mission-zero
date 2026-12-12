// Tests purs des bords du monde (G5) : borne praticable (voiture et piéton), tissu de remplissage hors emprise,
// rognage des bâtiments sur les rues piétonnes. node --test client/src/world/edges.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// « @shared/ » est un alias de la carte d'imports du navigateur : on le résout vers shared/ pour Node
register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    if (spec.startsWith('@shared/')) return next(new URL('../../../shared/' + spec.slice(8), ${JSON.stringify(import.meta.url)}).href, ctx);
    return next(spec, ctx);
  }`));
const { clampToWorld, edgeBox, worldBox, WORLD_EDGE } = await import('../vehicles/physics.js');
const { fillerBuildings, onRoadway, trimToRoadway, FILL_MARGIN, FILL_ROAD_CLEAR, FILL_RING, TRIM_MIN } = await import('./buildings.js');

const B = { minX: -1000, maxX: 1000, minZ: -800, maxZ: 800 };

test('WORLD_EDGE = coupe des routes (tools/osm/build.mjs ROAD_MARGIN)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../../../tools/osm/build.mjs', import.meta.url), 'utf8');
  assert.equal(+src.match(/ROAD_MARGIN\s*=\s*(\d+)/)[1], WORLD_EDGE);
});

test('edgeBox : emprise praticable = bout des chaussées (Paris BOUNDS + 100, Toulouse BOUNDS), plafonnée à WORLD_EDGE', async () => {
  const { readFileSync } = await import('node:fs');
  const { geoFor } = await import('../../../shared/cities.js');
  const cases = [['paris', '../../../shared/world/paris.json', WORLD_EDGE], ['toulouse', '../../../shared/world/toulouse/roads.json', 0]];
  for (const [city, f, m] of cases) {
    const j = JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8')), roads = j.roads || j;
    const Bc = geoFor(city).BOUNDS;
    const W = edgeBox(Bc, roads);
    for (const [k, sg] of [['minX', -1], ['maxX', 1], ['minZ', -1], ['maxZ', 1]]) assert.ok(Math.abs(W[k] - (Bc[k] + sg * m)) < 1, `${city} ${k} : ${W[k].toFixed(1)} attendu ${(Bc[k] + sg * m).toFixed(1)}`);
  }
  // une route aberrante très loin : plafonnée ; pas de réseau : borne maximale
  assert.equal(edgeBox(B, [{ points: [[0, B.minZ - 900]] }]).minZ, B.minZ - WORLD_EDGE);
  assert.equal(edgeBox(B, null).maxX, B.maxX + WORLD_EDGE);
  // worldBox : recalculée une fois le réseau prêt, puis mise en cache
  const ctx = { BOUNDS: B };
  assert.equal(worldBox(ctx).minZ, B.minZ - WORLD_EDGE);
  ctx.world = { _net: { roads: [{ points: [[0, B.minZ - 40]] }] } };
  assert.equal(worldBox(ctx).minZ, B.minZ - 40);
  assert.equal(worldBox(ctx).maxZ, B.maxZ);
});

test('clampToWorld : borne à l\'emprise praticable et annule la seule composante sortante', () => {
  const W = edgeBox(B, null);
  // vers le nord (−z) à 30 m/s, en biais
  const pos = { x: 10, z: B.minZ - WORLD_EDGE - 3 }, vel = { x: 4, z: -30 };
  assert.equal(clampToWorld(pos, vel, W), true);
  assert.equal(pos.z, B.minZ - WORLD_EDGE);
  assert.deepEqual(vel, { x: 4, z: 0 }); // on longe le bord, on ne le traverse pas
  // on repart vers l'intérieur : rien n'est retenu
  const v2 = { x: 0, z: 5 };
  assert.equal(clampToWorld({ x: 0, z: B.minZ - WORLD_EDGE }, v2, W), false);
  assert.deepEqual(v2, { x: 0, z: 5 });
  // coin sud-est
  const p3 = { x: B.maxX + 500, z: B.maxZ + 500 }, v3 = { x: 9, z: 9 };
  clampToWorld(p3, v3, W);
  assert.deepEqual(p3, { x: B.maxX + WORLD_EDGE, z: B.maxZ + WORLD_EDGE });
  assert.deepEqual(v3, { x: 0, z: 0 });
  // sans vitesse (piéton en plané) : position seule
  const p4 = { x: B.minX - 400, z: 0 };
  assert.equal(clampToWorld(p4, null, W), true);
  assert.equal(p4.x, B.minX - WORLD_EDGE);
});

// faux réseau : routes rectilignes (points, demi-largeur, piétonne ?) avec l'API utilisée par buildings.js
function fakeNet(defs) {
  const roads = defs.map((d, i) => {
    const [a, b] = d.points, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const mx = -(b[1] - a[1]) / L, mz = (b[0] - a[0]) / L; // normale
    return { _i: i, name: d.name || 'r' + i, kind: d.ped ? 'pedestrian' : 'street', width: d.hw * 2, _hw: d.hw, _sw: d.ped ? 0 : 2.3, _ped: !!d.ped, covered: d.covered, points: d.points, _len: L, _cum: [0, L], _mx: [mx, mx], _mz: [mz, mz] };
  });
  const dist = (r, x, z) => {
    const [a, b] = r.points, dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)));
    return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
  };
  return {
    roads,
    roadAtPad(x, z, pad = 0, drivableOnly = false) { let best = null, bd = Infinity; for (const r of roads) { if (drivableOnly && r._ped) continue; const d = dist(r, x, z); if (d <= r._hw + pad && d < bd) { bd = d; best = r; } } return best; },
    edgeDistance(x, z) { let best = 8; for (const r of roads) best = Math.min(best, dist(r, x, z) - r._hw); return best; },
    pointAt(r, s, off, o) { const [a, b] = r.points, t = s / r._len, dx = (b[0] - a[0]) / r._len, dz = (b[1] - a[1]) / r._len; o.x = a[0] + (b[0] - a[0]) * t + r._mx[0] * off; o.z = a[1] + (b[1] - a[1]) * t + r._mz[0] * off; o.dx = dx; o.dz = dz; return o; },
  };
}
const masks = { x0: B.minX - 700, z0: B.minZ - 700, sizeX: 2000 + 1400, sizeZ: 1600 + 1400, nearWater: () => false };
const corners = (A, i) => {
  const o = i * 6, x = A[o], z = A[o + 1], hw = A[o + 2] / 2, hd = A[o + 3] / 2, r = (A[o + 4] * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]].map(([u, v]) => [x + u * hw * c + v * hd * s, z - u * hw * s + v * hd * c]);
};

test('fillerBuildings : commence au bord de l\'emprise, jamais sur une chaussée, alignée sur la rue qui sort', () => {
  // une rue nord-sud qui sort de l'emprise au nord et s'arrête à BOUNDS + 100, une rue en biais à l'est
  const net = fakeNet([
    { points: [[200, -600], [200, B.minZ - WORLD_EDGE]], hw: 5 },
    { points: [[900, 300], [B.maxX + WORLD_EDGE, 300 + (WORLD_EDGE + 100) * 0.6]], hw: 4 },
  ]);
  const A = fillerBuildings({ BOUNDS: B }, masks, net, [], 0, {});
  const n = A.length / 6;
  assert.ok(n > 100, `remplissage produit (${n})`);
  let minGap = Infinity, onRoad = 0, insideData = 0, aligned = 0, nearStreet = 0;
  for (let i = 0; i < n; i++) {
    for (const [x, z] of corners(A, i)) {
      if (x > B.minX - FILL_MARGIN + 1e-6 && x < B.maxX + FILL_MARGIN - 1e-6 && z > B.minZ - FILL_MARGIN + 1e-6 && z < B.maxZ + FILL_MARGIN - 1e-6) insideData++;
      if (net.edgeDistance(x, z) < FILL_ROAD_CLEAR - 1e-6) onRoad++;
    }
    const x = A[i * 6], z = A[i * 6 + 1];
    const gap = Math.max(B.minX - x, x - B.maxX, B.minZ - z, z - B.maxZ);
    minGap = Math.min(minGap, gap);
    if (Math.abs(x - 200) < 22 && z < B.minZ && z > B.minZ - WORLD_EDGE) { nearStreet++; if (Math.abs(((A[i * 6 + 4] % 180) + 180) % 180 - 90) < 1) aligned++; }
  }
  assert.equal(insideData, 0, 'aucun coin dans l\'emprise des données');
  assert.equal(onRoad, 0, 'aucun échantillon sur une chaussée ou son trottoir');
  assert.ok(minGap < 30, `premier bloc à ${minGap.toFixed(1)} m de l'emprise (< 30)`);
  assert.ok(nearStreet >= 6 && aligned >= nearStreet - 1, `blocs le long de la rue qui sort : ${aligned}/${nearStreet} alignés`);
});

test('fillerBuildings : ne chevauche pas un bâtiment réel qui déborde de l\'emprise', () => {
  const net = fakeNet([]);
  const src = [0, B.minZ + 2, 40, 30, 0, 18]; // 15 m au-delà du bord nord
  const A = fillerBuildings({ BOUNDS: B }, masks, net, src, 1, {});
  for (let i = 0; i < A.length / 6; i++) {
    const x = A[i * 6], z = A[i * 6 + 1], r = (A[i * 6 + 4] * Math.PI) / 180;
    // test sur les coins du réel
    for (const [px, pz] of [[-20, B.minZ - 13], [20, B.minZ - 13], [0, B.minZ - 13]]) {
      const dx = px - x, dz = pz - z, lx = dx * Math.cos(r) - dz * Math.sin(r), lz = dx * Math.sin(r) + dz * Math.cos(r);
      assert.ok(!(Math.abs(lx) < A[i * 6 + 2] / 2 - 0.5 && Math.abs(lz) < A[i * 6 + 3] / 2 - 0.5), 'chevauchement avec le bâtiment réel');
    }
  }
});

test('onRoadway : rues piétonnes rognées (marge réduite si étroites), passages couverts épargnés', () => {
  const net = fakeNet([
    { points: [[0, 0], [100, 0]], hw: 4 },                       // carrossable
    { points: [[0, 50], [100, 50]], hw: 3, ped: true },           // piétonne étroite (Filatiers)
    { points: [[0, 100], [100, 100]], hw: 6.5, ped: true },       // piétonne large (Lapeyrouse)
    { points: [[0, 150], [100, 150]], hw: 2.5, ped: true, covered: true },
  ]);
  assert.equal(onRoadway(net, 50, 4.5), true);   // carrossable : demi-largeur + 0,7
  assert.equal(onRoadway(net, 50, 5), false);
  assert.equal(onRoadway(net, 50, 53.05), true); // piétonne étroite : demi-largeur + 0,1
  assert.equal(onRoadway(net, 50, 53.2), false);
  assert.equal(onRoadway(net, 50, 106.7), true); // piétonne large : demi-largeur + 0,3
  assert.equal(onRoadway(net, 50, 107), false);
  assert.equal(onRoadway(net, 50, 150), false);  // passage couvert sous un immeuble
});

// ---------------------------------------------------------------- reprise (contre-vérification)
const inBox = (A, i, test) => corners(A, i).some(([x, z]) => test(x, z));
const sampleBlock = (A, i, fn) => {
  const o = i * 6, x = A[o], z = A[o + 1], hw = A[o + 2] / 2, hd = A[o + 3] / 2, r = (A[o + 4] * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  for (let u = -1; u <= 1; u += 0.25) for (let v = -1; v <= 1; v += 0.25) if (fn(x + u * hw * c + v * hd * s, z - u * hw * s + v * hd * c)) return true;
  return false;
};

test('fillerBuildings : jamais sur un parc ni un espace vert (Bois de Boulogne, jardins des quais)', () => {
  // un parc à cheval sur le bord ouest, au-delà de l'emprise
  const park = (x, z) => x < B.minX - 10 && x > B.minX - 400 && z > -200 && z < 200;
  const net = fakeNet([{ points: [[B.minX + 50, 0], [B.minX - WORLD_EDGE, 0]], hw: 6 }]);
  for (const grid of [false, true]) {
    const A = fillerBuildings({ BOUNDS: B }, { ...masks, isPark: park }, net, [], 0, { filler: true }, { grid });
    let hit = 0, near = 0;
    for (let i = 0; i < A.length / 6; i++) { if (sampleBlock(A, i, park)) hit++; if (A[i * 6 + 1] > 250 && A[i * 6] < B.minX) near++; }
    assert.equal(hit, 0, `grille=${grid} : ${hit} blocs sur le parc`);
    assert.ok(near > 10, 'le reste du bord ouest est rempli');
  }
});

test('fillerBuildings : masque à classes (Toulouse) — tissu sur la classe « hors données », pas sur pelouse ni bois', () => {
  const net = fakeNet([]);
  const classAt = (x, z) => (x > 0 && x < 300 && z > B.maxZ ? 4 : 12); // un bois au sud, ailleurs jardins hors données
  const A = fillerBuildings({ BOUNDS: B }, { ...masks, mode: 'classes', classAt, isPark: () => true }, net, [], 0, {});
  assert.ok(A.length / 6 > 200, `ourlet produit (${A.length / 6})`);
  let hit = 0; for (let i = 0; i < A.length / 6; i++) if (sampleBlock(A, i, (x, z) => classAt(x, z) === 4)) hit++;
  assert.equal(hit, 0, 'aucun bloc dans le bois');
});

test('fillerBuildings : ourlet sans grille (profil filler: false) — à moins de 30 m du bord, rues qui s\'arrêtent au bord non murées', () => {
  // Toulouse : les rues s'arrêtent à BOUNDS. Une droite vers le sud, une en biais vers l'est.
  const net = fakeNet([
    { points: [[100, 0], [100, B.maxZ]], hw: 3 },
    { points: [[600, 0], [B.maxX, 400]], hw: 4 },
  ]);
  const A = fillerBuildings({ BOUNDS: B }, masks, net, [], 0, { filler: false });
  const n = A.length / 6;
  let far = 0, nearS = 0, inCorr = 0, inCorr2 = 0;
  // prolongement des rues au-delà de leur bout : couloir de demi-largeur chaussée + 1,5 m
  const dx2 = (B.maxX - 600), dz2 = 400, L2 = Math.hypot(dx2, dz2);
  for (let i = 0; i < n; i++) {
    const x = A[i * 6], z = A[i * 6 + 1];
    const gap = Math.max(B.minX - x, x - B.maxX, B.minZ - z, z - B.maxZ);
    if (gap > FILL_MARGIN + FILL_RING + 30) far++;
    if (z > B.maxZ && Math.abs(x) < 600 && gap < 30) nearS++;
    if (sampleBlock(A, i, (px, pz) => pz > B.maxZ && Math.abs(px - 100) < 3 + 1)) inCorr++;
    if (sampleBlock(A, i, (px, pz) => { if (px < B.maxX) return false; const t = ((px - 600) * dx2 + (pz - 0) * dz2) / L2; const dn = Math.abs(-(px - 600) * dz2 + (pz - 0) * dx2) / L2; return t > 0 && dn < 4 + 1; })) inCorr2++;
  }
  assert.equal(far, 0, 'pas de grille au-delà de l\'ourlet');
  assert.ok(nearS > 20, `rangée au ras du bord sud (${nearS})`);
  assert.equal(inCorr, 0, 'rue droite : couloir libre');
  assert.equal(inCorr2, 0, 'rue en biais : couloir libre');
});

test('trimToRoadway : seul le côté qui mord sur la rue recule, le reste du bâtiment ne bouge pas', () => {
  // rue piétonne large le long de z = 0 (demi-largeur 6) ; bâtiment 20 × 16 dont le côté −Z mord de 3 m
  const net = fakeNet([{ points: [[-100, 0], [100, 0]], hw: 6, ped: true }]);
  const r = trimToRoadway(net, 0, 6 + 8 - 3, 20, 16, 1, 0);
  assert.ok(r && r.cut > 0);
  assert.equal(r.w, 20, 'largeur le long de la rue intacte');
  const far = r.z + r.d / 2, nearEdge = r.z - r.d / 2;
  assert.ok(Math.abs(far - (11 + 8)) < 1e-9, 'côté opposé (cour) inchangé');
  assert.ok(nearEdge >= 6 + 0.3 - 1e-9 && nearEdge < 6 + 0.3 + 1.6, `façade ramenée au bord de la rue (${nearEdge.toFixed(2)})`);
  for (let u = -1; u <= 1; u += 0.1) for (const v of [-1, 1]) assert.equal(onRoadway(net, r.x + (u * r.w) / 2, r.z + (v * r.d) / 2), false);
  // en biais (rotation 30°) : même principe
  const a = (30 * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const r2 = trimToRoadway(net, 0, 14, 20, 16, c, s); // le coin bas mord de 4 m
  assert.ok(r2 && r2.w * r2.d > 0.6 * 20 * 16, `aire conservée ${(r2.w * r2.d).toFixed(0)} m²`);
  // bâtiment loin de toute rue : intact
  assert.deepEqual(trimToRoadway(net, 0, 50, 20, 16, 1, 0), { x: 0, z: 50, w: 20, d: 16, cut: 0 });
  // une rue qui le traverse de part en part : écarté ; un reste trop étroit : écarté
  assert.equal(trimToRoadway(net, 0, 0, 20, 30, 1, 0), null);
  assert.equal(trimToRoadway(net, 0, 6 + TRIM_MIN / 2, 10, TRIM_MIN + 1, 1, 0), null);
});
