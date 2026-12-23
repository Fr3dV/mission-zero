// Tests « secours dans les rues étroites » : place d'un véhicule de secours (fleet.js : canPass, spotCost ; secours.js :
// choix sur la vraie carte, côté de la rue, coins sur la chaussée, durée d'un appel), rue barrée aux voitures IA pendant la
// scène (cars.js : reserve / unreserve), voitures qui se rangent devant une sirène (giveWay). Vrai trafic (createTraffic) sur la
// vraie carte de la ville demandée (MZ_CITY=paris|toulouse), véhicules factices sans physique.
// node --test client/src/traffic/secoursrues.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';

register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    if (spec.startsWith('@shared/')) return next(new URL('../../../shared/' + spec.slice(8), ${JSON.stringify(import.meta.url)}).href, ctx);
    return next(spec, ctx);
  }`));
const { canPass, spotCost } = await import('./fleet.js');
const { bandLimits, trafficBandRight } = await import('./cars.js');
const { createTraffic } = await import('./index.js');
const terrain = await import('../../../shared/terrain.js');
const { ALL_VEHICLE_BY_ID } = await import('../../../shared/catalog.js');
const CITY = (process.env.MZ_CITY || 'paris').toLowerCase() === 'toulouse' ? 'toulouse' : 'paris';
const J = (f) => JSON.parse(readFileSync(new URL('../../../shared/world/' + f, import.meta.url), 'utf8'));
terrain.setHeightmap(J(`${CITY}/terrain.json`));
const worldData = J(CITY === 'toulouse' ? 'toulouse/roads.json' : 'paris.json');
worldData.pois = J(CITY === 'toulouse' ? 'toulouse/pois.json' : 'pois.json');

function seeded(n, fn) { const rnd = Math.random; let r = n; Math.random = () => ((r = (r * 16807) % 2147483647) - 1) / 2147483646; try { return fn(); } finally { Math.random = rnd; } }
function world(x = 0, z = 0) {
  const list = [], bus = { on() {}, emit() {} };
  const ctx = {
    THREE: { Vector3: class { constructor() { this.x = 0; this.y = 0; this.z = -1; } } }, params: { get: (k) => (k === 'secours' ? '0' : null) }, quality: 'high', bus, worldData, city: { id: CITY },
    camera: { position: { x, y: 9000, z }, getWorldDirection(o) { o.x = 0; o.y = 1; o.z = 0; } }, store: { timeOfDay: 14 }, heightAt: (a, b) => terrain.baseHeightAt(a, b),
    player: { mode: 'foot', pos: { x, y: terrain.baseHeightAt(x, z), z }, yaw: 0, vehicle: null },
    vehicles: { list, spawn(t, vx, vz, yaw, o = {}) {
      const v = { typeId: t, spec: ALL_VEHICLE_BY_ID[t] || ALL_VEHICLE_BY_ID.citadine, driver: null, remote: !!o.remote, beacon: !!o.beacon, speed: 0, yaw, pos: { x: vx, y: o.y ?? terrain.baseHeightAt(vx, vz), z: vz }, occupant: {}, damage: 0, controls: {},
        group: { visible: true, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0 } }, applyImpulse() {},
        setTransform(a, b, c, sp, y) { this.pos.x = a; this.pos.z = b; this.yaw = c; this.speed = sp || 0; if (y !== undefined) this.pos.y = y; }, setBeacon() {}, setControls() {} };
      list.push(v); return v; }, remove(v) { const i = list.indexOf(v); if (i >= 0) list.splice(i, 1); } },
  };
  const T = createTraffic(ctx);
  if (T._debug.peds) { T._debug.peds.setTarget(0); T._debug.peds.setTarget = () => {}; } // (piétons : rendu nécessaire)
  ctx.traffic = T;
  return { ctx, T, G: T.graph, cars: T._debug.cars, S: T._debug.secours, list };
}
/** Points au bord de rues roulables ordinaires, tirés au sort. */
function scenes(G, n, ok = () => true) {
  const out = [];
  for (let k = 0; k < 200000 && out.length < n; k++) {
    const h = Math.floor(Math.random() * G.hDrive.length);
    if (!G.hDrive[h] || G.hLen[h] < 40 || G.hWidth[h] > 14 || !ok(h)) continue;
    const s = G.hLen[h] * (0.3 + 0.4 * Math.random()), side = Math.random() < 0.5 ? 1 : -1, lat = side * (G.hWidth[h] / 2 + 1.2);
    out.push({ h, s, side, x: G.pointX(h, s, lat), z: G.pointZ(h, s, lat) });
  }
  return out;
}

test('canPass / spotCost : une rue libre un peu plus loin vaut mieux qu’une rue bouchée devant la scène', () => {
  assert.equal(canPass(0, 1.6, 3, true), true);        // 3 m de l'axe à la bordure et personne en face
  assert.equal(canPass(-0.5, 1.6, 2.2, true), false);  // rue de 4,4 m : le camion la remplit
  assert.equal(canPass(1.5, 1.6, 3.9, false), true);
  assert.equal(canPass(0, 1.6, 3.9, false), false);    // voitures garées en face
  assert.ok(spotCost(15, false, false, false) < spotCost(4, true, false, false));
  assert.ok(spotCost(4, true, false, false) < spotCost(35, false, false, false));
  assert.ok(spotCost(8, false, false, false) < spotCost(3, false, true, false));
});

test(`${CITY} : bornes de la bande : la caisse d’un véhicule de secours tient sur la chaussée dès qu’elle est assez large`, () => {
  const { T, G } = world(); let n = 0;
  for (let h = 0; h < G.hDrive.length; h++) {
    if (!G.hDrive[h]) continue;
    for (const hw of [1, 1.25]) { if (G.hWidth[h] < 2 * hw + 0.1) continue; const l = bandLimits(G, h, hw, [0, 0]); assert.ok(Math.max(-l[0], l[1]) + hw <= G.hWidth[h] / 2 + 1e-6, `h ${h} largeur ${G.hWidth[h]}`); n++; }
  }
  assert.ok(n > 1000); T.dispose();
});

test(`${CITY} : 200 courses : coins sur la chaussée, bon côté de la rue, à portée de marche, réponse immédiate`, () => seeded(11, () => {
  const { T, G, S, ctx } = world(); T.setDensity(0);
  let ok = 0, wrong = 0, wide = 0, tMax = 0;
  for (const type of ['pompier_vsav', 'pompier_echelle']) for (const sc of scenes(G, 100)) {
    ctx.player.pos.x = sc.x; ctx.player.pos.z = sc.z;
    const t0 = performance.now(), run = S.api.dispatch(type, { x: sc.x, y: terrain.baseHeightAt(sc.x, sc.z), z: sc.z, eventId: 'e' });
    tMax = Math.max(tMax, performance.now() - t0);
    if (!run) continue;
    ok++;
    assert.ok(!Object.keys(run).includes('vehicle') && run.vehicle, 'véhicule lisible mais non énumérable (JSON, sondes)');
    const Q = S._debug.slots.find((q) => q.pub === run), hw = run.vehicle.spec.width / 2, h = Q.ht, n = G.hTo[h ^ 1];
    const lat = -(Q.park.x - G.nx[n]) * G.hUz[h] + (Q.park.z - G.nz[n]) * G.hUx[h];
    if (G.hWidth[h] >= 2 * hw + 0.1) assert.ok(Math.abs(lat) + hw <= G.hWidth[h] / 2 + 0.01, `${type} en (${sc.x.toFixed(0)}, ${sc.z.toFixed(0)}) : ${(Math.abs(lat) + hw - G.hWidth[h] / 2).toFixed(2)} m sur le trottoir`);
    assert.ok(Math.hypot(Q.park.x - sc.x, Q.park.z - sc.z) < 60, 'à portée de marche');
    if (h >> 1 === sc.h >> 1 && Math.abs(lat) > 0.6) { wide++; if (Math.sign(lat) !== (h === sc.h ? sc.side : -sc.side)) wrong++; }
    Q.drv.end(); for (let k = 0; k < 20 && S.api.dispatched.length; k++) S.update(0.1); // course suivante
  }
  assert.ok(ok >= 190, `${ok} courses acceptées`);
  assert.ok(wrong <= wide * 0.1, `${wrong} places sur ${wide} du mauvais côté`);
  assert.ok(tMax < 150, `appel le plus long ${tMax.toFixed(0)} ms`); // (~4 ms mesurés ; borne large : première exécution, machine chargée)
  T.dispose();
}));

test(`${CITY} : place réservée et rue barrée : les voitures IA n’y entrent plus, puis elle rouvre`, () => seeded(5, () => {
  const { T, G, cars, ctx } = world();
  const sc = scenes(G, 1, (h) => !G.hDrive[h ^ 1] && G.hLanes[h] === 1 && G.hWidth[h] < 6 && G.hLen[h] > 60)[0];
  assert.ok(sc); ctx.player.pos.x = sc.x; ctx.player.pos.z = sc.z; ctx.camera.position.x = sc.x; ctx.camera.position.z = sc.z;
  for (let k = 0; k < 300; k++) T.update(1 / 30);
  cars.reserve('essai', sc.x, terrain.baseHeightAt(sc.x, sc.z), sc.z, 14, sc.h);
  assert.ok(cars.shut.has(sc.h));
  const inside = new Set(cars.states.filter((c) => c.active && (cars.shut.has(c.h) || cars.shut.has(c.next) || cars.shut.has(c.next2))).map((c) => c.idx));
  let entered = 0; const seen = new Set();
  for (let k = 0; k < 1800; k++) { T.update(1 / 30); for (const c of cars.states) { if (!c.active) { inside.delete(c.idx); continue; } if (c.h === sc.h && !inside.has(c.idx) && !seen.has(c.idx)) { seen.add(c.idx); entered++; } } }
  assert.equal(entered, 0, `${entered} voitures entrées dans la rue barrée en 60 s`);
  cars.unreserve('essai');
  assert.equal(cars.shut.size, 0);
  T.dispose();
}));

test(`${CITY} : sirène derrière une voiture IA : elle se range à droite et ralentit, ou garde son allure si elle n’a pas la place`, () => seeded(21, () => {
  let aside = 0, kept = 0;
  const W = world(), { T, G, cars, ctx } = W;
  for (const sc of scenes(G, 12, (h) => G.hLen[h] > 90 && G.hLanes[h] === 1)) {
    ctx.player.pos.x = sc.x; ctx.player.pos.z = sc.z; ctx.camera.position.x = sc.x; ctx.camera.position.z = sc.z;
    for (let k = 0; k < 240; k++) T.update(1 / 30);
    for (const c of cars.states) {
      if (!c.active || c.phase !== 0 || c.mode !== 0 || c.speed < 5 || c.sEnd - c.s < 40 || c.gap < 40 || c.dodgeTarget !== 0) continue;
      const h = c.h, idx = c.idx, before = c.dodge; let v1 = c.speed;
      for (let k = 0; k < 75 && c.active && c.h === h && c.phase === 0; k++) {
        if (k % 8 === 0) cars.giveWay(c.x - c.fx * 25, c.y, c.z - c.fz * 25, c.fx, c.fz, 45, 2);
        T.update(1 / 30); v1 = c.speed;
        const lat = G.hOff0[h] + c.lane * G.hLaneW[h] + c.dodge;
        assert.ok(lat + c.halfWid <= Math.max(G.hWidth[h] / 2, trafficBandRight(G, h)) + 0.05, `voiture ${idx} : ne monte pas sur le trottoir`);
      }
      if (!c.active || c.h !== h) break;
      if (c.dodge - before > 0.3) aside++; else if (c.gap > 30 && c.giveT <= 0 && v1 > 4.5) kept++;
      assert.ok(!(c.giveT > 0 && c.dodgeTarget < 0.3), 'jamais au pas au milieu de sa voie');
      break;
    }
  }
  assert.ok(aside + kept >= 3, `${aside} rangées, ${kept} gardent leur allure`);
  assert.ok(aside >= 1, 'au moins une se range');
  T.dispose();
}));

test('voiture IA : moins de 128 propriétés (au-delà, V8 ne partage plus la forme des objets et le trafic coûte 2 à 4 fois plus)', () => {
  const w = world(0, 40);
  seeded(3, () => { for (let i = 0; i < 300; i++) w.T.update(1 / 30); });
  const st = w.cars.states;
  assert.ok(st.length > 5);
  for (const c of st) assert.ok(Object.keys(c).length < 128, `${Object.keys(c).length} propriétés : ranger les nouveaux champs dans un sous-objet`);
});
