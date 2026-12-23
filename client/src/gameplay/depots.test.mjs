// Tests purs des camions pilotables : service d'un modèle, invites, file garée devant un dépôt (depotpure.js), état
// réseau du véhicule (modèle de service + gyrophare, shared/protocol.js) et dépôts réels de la ville testée (MZ_CITY,
// Paris par défaut) : dans la carte, place de stationnement le long du trottoir d'une rue roulable, cap aligné avec la
// rue, à jour avec tools/osm/depots.mjs (même calcul sur le même graphe routier).
// node --test client/src/gameplay/depots.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';

register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    if (spec.startsWith('@shared/')) return next(new URL('../../../shared/' + spec.slice(8), ${JSON.stringify(import.meta.url)}).href, ctx);
    return next(spec, ctx);
  }`));
const { serviceOf, vehicleLabel, lineupOf, lineupLength, slotsOf, frontOf, findCurbSpot, sideSpot, DEPOT_GAP } = await import('./depotpure.js');
const { SERVICE_VEHICLES, SERVICE_VEHICLE_BY_ID } = await import('../../../shared/catalog.js');
const { encodeState, decodeState } = await import('../../../shared/protocol.js');
const { geoFor } = await import('../../../shared/cities.js');

test('service d’un modèle et invite « Monter dans … »', () => {
  assert.equal(serviceOf('pompier_vsav'), 'vsav');
  for (const id of ['pompier_fpt', 'pompier_echelle', 'pompier_ccf']) assert.equal(serviceOf(id), 'pompiers');
  for (const id of ['police_patrouille', 'police_break', 'police_fourgon', 'police_camion']) assert.equal(serviceOf(id), 'police');
  for (const id of ['citadine', 'taxi', 'constructor', '__proto__', undefined, null, 42]) assert.equal(serviceOf(id), null);
  for (const v of SERVICE_VEHICLES) assert.ok(vehicleLabel(v.id), `invite pour ${v.id}`);
  assert.equal(vehicleLabel('pompier_fpt'), 'le camion de pompiers');
  assert.equal(vehicleLabel('police_patrouille'), 'la voiture de police');
  assert.equal(vehicleLabel('citadine'), null);
});

test('file garée : types par dépôt, places centrées, sans chevauchement, dans le cap', () => {
  assert.deepEqual(lineupOf({ kind: 'caserne' }), ['pompier_vsav', 'pompier_fpt', 'pompier_echelle']);
  assert.ok(lineupOf({ kind: 'caserne', ccf: true }).includes('pompier_ccf'));
  assert.deepEqual(lineupOf({ kind: 'commissariat' }), ['police_patrouille', 'police_break', 'police_fourgon']);
  assert.ok(lineupOf({ kind: 'commissariat', big: true }).includes('police_camion'));
  for (const d of [{ kind: 'caserne', x: 10, z: -20, yaw: 0.7 }, { kind: 'commissariat', big: true, x: -5, z: 3, yaw: -2.2 }]) {
    const types = lineupOf(d), slots = slotsOf(d, types), fx = -Math.sin(d.yaw), fz = -Math.cos(d.yaw);
    assert.equal(slots.length, types.length);
    // abscisses le long du cap : décroissantes, jour DEPOT_GAP entre pare-chocs, file centrée sur (x, z)
    const a = slots.map((s) => (s.x - d.x) * fx + (s.z - d.z) * fz);
    for (const s of slots) assert.ok(Math.abs((s.x - d.x) * -fz + (s.z - d.z) * fx) < 1e-9, 'sur l’axe de la file');
    for (let i = 1; i < slots.length; i++) assert.ok(Math.abs(a[i - 1] - slots[i - 1].hl - (a[i] + slots[i].hl) - DEPOT_GAP) < 1e-9);
    assert.ok(Math.abs(a[0] + slots[0].hl - lineupLength(types) / 2) < 1e-9);
    assert.ok(Math.abs(a[a.length - 1] - slots[slots.length - 1].hl + lineupLength(types) / 2) < 1e-9);
    for (const s of slots) { assert.equal(s.yaw, d.yaw); assert.equal(s.hw, SERVICE_VEHICLE_BY_ID[s.typeId].width / 2); }
    const f = frontOf(d, types), back = (f.x - d.x) * fx + (f.z - d.z) * fz;
    assert.ok(back < -lineupLength(types) / 2, 'la sonde se pose derrière la file');
  }
});

test('état réseau : modèle de service et gyrophare voyagent ; voiture ordinaire inchangée', () => {
  const on = encodeState({ x: 1, y: 0, z: 2, yaw: 0, speed: 5, mode: 'vehicle', anim: 'sit', vehicleType: 'pompier_fpt', vehicleColor: '#c8102e', beacon: true });
  assert.equal(on.length, 10);
  const d = decodeState(on);
  assert.deepEqual([d.vehicleType, d.vehicleColor, d.beacon], ['pompier_fpt', '#c8102e', true]);
  const off = encodeState({ x: 1, y: 0, z: 2, yaw: 0, speed: 5, mode: 'vehicle', anim: 'sit', vehicleType: 'taxi', vehicleColor: '#111111', beacon: false });
  assert.equal(off.length, 9);
  assert.equal(decodeState(off).beacon, false);
  assert.equal(encodeState({ x: 0, y: 0, z: 0, yaw: 0, speed: 0, mode: 'foot', anim: 'idle', beacon: true }).length, 7, 'à pied : pas de gyrophare');
  // instantané serveur : [id, ...état]
  assert.equal(decodeState(['p1', ...on], 1).beacon, true);
});

// ---- dépôts réels de la ville testée
const CITY = (process.env.MZ_CITY || 'paris').toLowerCase();
const { DEPOTS } = await import(`../../../shared/cities/${CITY}/places.js`);
const { buildGraph, KIND_PEDESTRIAN, F_BRIDGE, F_TUNNEL, F_FAST, F_ROUND, F_ELEV } = await import('../traffic/graph.js');
const { curbSlot } = await import('../traffic/cars.js');
const FILE = CITY === 'toulouse' ? '../../../shared/world/toulouse/roads.json' : '../../../shared/world/paris.json';
const G = buildGraph(JSON.parse(readFileSync(new URL(FILE, import.meta.url), 'utf8')));
const BAD = F_BRIDGE | F_TUNNEL | F_FAST | F_ROUND | F_ELEV;

test(`${CITY} : dépôts réels (casernes et commissariats), identifiants uniques, dans la carte`, () => {
  const n = DEPOTS.length, B = geoFor(CITY).BOUNDS;
  assert.ok(CITY === 'paris' ? n >= 6 && n <= 8 : n >= 3 && n <= 5, `${n} dépôts`);
  assert.equal(new Set(DEPOTS.map((d) => d.id)).size, n);
  assert.ok(DEPOTS.some((d) => d.kind === 'caserne') && DEPOTS.some((d) => d.kind === 'commissariat'));
  assert.equal(DEPOTS.filter((d) => d.big).length, 1, 'un seul grand commissariat (camion de police)');
  assert.ok(DEPOTS.some((d) => d.ccf), 'une caserne de périphérie (feux de forêt)');
  for (const d of DEPOTS) {
    assert.ok(['caserne', 'commissariat'].includes(d.kind), d.id);
    assert.ok(typeof d.name === 'string' && d.name.length > 3, d.id);
    for (const [x, z] of [[d.x, d.z], [d.bx, d.bz]]) assert.ok(x > B.minX + 50 && x < B.maxX - 50 && z > B.minZ + 50 && z < B.maxZ - 50, `${d.id} dans la carte`);
    assert.ok(Math.hypot(d.x - d.bx, d.z - d.bz) < 120, `${d.id} : place à moins de 120 m du bâtiment`);
    assert.ok(Number.isFinite(d.yaw) && (d.side === 1 || d.side === -1), d.id);
  }
});

test(`${CITY} : chaque véhicule de la file est garé le long du trottoir d’une rue roulable, dans l’axe de la rue`, () => {
  const out = { h: -1, s: 0, d: 0, lat: 0 };
  for (const d of DEPOTS) {
    for (const s of slotsOf(d)) {
      // demi-arête roulable la plus proche dans le sens de la file
      assert.ok(G.nearest(s.x, s.z, 12, out, true, -Math.sin(s.yaw), -Math.cos(s.yaw)), `${d.id}/${s.typeId} : une rue roulable à moins de 12 m`);
      const h = out.h;
      assert.ok(!(G.hFlag[h] & BAD) && G.hKind[h] !== KIND_PEDESTRIAN, `${d.id}/${s.typeId} : rue ordinaire (ni pont, ni tunnel, ni voie rapide)`);
      const c = Math.abs(-Math.sin(s.yaw) * G.hUx[h] + -Math.cos(s.yaw) * G.hUz[h]);
      assert.ok(c > Math.cos((8 * Math.PI) / 180), `${d.id}/${s.typeId} : cap aligné avec la rue (${(Math.acos(Math.min(1, c)) * 180 / Math.PI).toFixed(1)}°)`);
      // le long de la bordure : flanc intérieur hors de l'axe, au plus 89 % de la caisse sur le trottoir
      const R = G.hWidth[h] / 2, lat = Math.abs(out.lat);
      assert.ok(lat - s.hw > 0.2, `${d.id}/${s.typeId} : pas à cheval sur l’axe (${lat.toFixed(2)} m)`);
      assert.ok(lat - s.hw < R - 0.11 * 2 * s.hw + 1e-6, `${d.id}/${s.typeId} : roues intérieures sur la chaussée`);
      assert.ok(out.s > 3 && out.s < G.hLen[h] - 3, `${d.id}/${s.typeId} : pas dans un carrefour`);
    }
  }
});

test(`${CITY} : places à jour avec tools/osm/depots.mjs (même graphe routier)`, () => {
  for (const d of DEPOTS) {
    const spot = findCurbSpot(G, d.bx, d.bz, lineupOf(d), curbSlot);
    assert.ok(spot && !spot.forced, `${d.id} : une place le long du trottoir`);
    assert.equal(spot.n, lineupOf(d).length, `${d.id} : toute la file tient`);
    assert.ok(Math.hypot(spot.x - d.x, spot.z - d.z) < 0.2 && Math.abs(spot.yaw - d.yaw) < 2e-3 && spot.side === d.side,
      `${d.id} : relancer node tools/osm/depots.mjs ${CITY} (attendu ${spot.x.toFixed(1)}, ${spot.z.toFixed(1)}, ${spot.yaw.toFixed(3)})`);
  }
});

test(`${CITY} : place occupée, chaque véhicule trouve une place voisine sur la même bordure (sideSpot)`, () => {
  for (const d of DEPOTS) {
    const slots = slotsOf(d);
    for (const s of slots) {
      const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), along = (x, z) => (x - s.x) * fx + (z - s.z) * fz, side = (x, z) => (x - s.x) * -fz + (z - s.z) * fx;
      // même règle qu'en jeu : à l'écart des autres places de la file, et de la voiture qui occupe celle-ci
      const clear = (x, z) => Math.abs(along(x, z)) > s.hl + 2.6 && slots.every((q) => q === s || Math.hypot(x - q.x, z - q.z) > s.hl + q.hl + DEPOT_GAP);
      const spot = sideSpot(G, s, d.side, curbSlot, clear);
      assert.ok(spot, `${d.id}/${s.typeId} : une place voisine`);
      assert.ok(Math.abs(along(spot.x, spot.z)) <= 39 && Math.abs(side(spot.x, spot.z)) < 1.5, `${d.id}/${s.typeId} : même bordure (${side(spot.x, spot.z).toFixed(2)} m de côté)`);
      assert.equal(sideSpot(G, s, d.side, curbSlot, () => false), null, 'tout est pris : pas de place');
    }
  }
  assert.equal(sideSpot(null, slotsOf(DEPOTS[0])[0], 1, curbSlot, () => true), null);
});
