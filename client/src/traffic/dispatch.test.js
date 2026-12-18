// Tests des courses de secours vers les événements (secours.js : dispatch ; fleet.js : parkAlong, pickStart, serviceOf) :
// choix de la place (bord droit de la bande roulante, hors des carrefours, derrière une course déjà garée), départ hors
// champ à 150–350 m par la route, arrivée sans toucher les voitures garées, véhicule libre une fois garé, plusieurs
// courses en même temps (3 au plus) avec l'ambiance, fin d'événement (repart, ou passe son chemin), véhicule pris par le
// joueur. Rues synthétiques (graph.js), véhicules factices.
// node --test client/src/traffic/dispatch.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// « @shared/ » est un alias de la carte d'imports du navigateur : on le résout vers shared/ pour Node
register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    if (spec.startsWith('@shared/')) return next(new URL('../../../shared/' + spec.slice(8), ${JSON.stringify(import.meta.url)}).href, ctx);
    return next(spec, ctx);
  }`));
const { buildGraph } = await import('./graph.js');
const { bandLimits, curbSlot, SWERVE_MARGIN } = await import('./cars.js');
const { ALL_VEHICLE_BY_ID } = await import('../../../shared/catalog.js');
const { parkAlong, pickStart, serviceOf, sceneLimit, MAX_DISPATCH } = await import('./fleet.js');
const { createSecours } = await import('./secours.js');

test('serviceOf : ambulance à part, pompiers, police', () => {
  assert.equal(serviceOf('pompier_vsav'), 'vsav');
  assert.equal(serviceOf('pompier_fpt'), 'pompiers');
  assert.equal(serviceOf('pompier_echelle'), 'pompiers');
  assert.equal(serviceOf('police_fourgon'), 'police');
  assert.equal(serviceOf('citadine'), null);
  assert.equal(serviceOf(undefined), null);
  assert.equal(sceneLimit(true), 180);
  assert.equal(sceneLimit(false), 45);
});

test('parkAlong : la place voulue, sinon derrière la course déjà garée, jamais en chevauchement', () => {
  assert.equal(parkAlong(50, 10, 140, 4), 50);
  assert.equal(parkAlong(5, 10, 140, 4), 10);            // ramenée hors du carrefour
  assert.equal(parkAlong(200, 10, 140, 4), 140);
  // un fourgon (demi-longueur 4) garé de 46 à 54 : le suivant se met derrière, à 3 m
  const s = parkAlong(50, 10, 140, 4, [46, 54], 3);
  assert.equal(s, 46 - 3 - 4);
  // deux déjà là : derrière le second
  const s2 = parkAlong(50, 10, 140, 4, [46, 54, 31, 39], 3);
  assert.equal(s2, 31 - 3 - 4);
  // plus de place derrière : devant
  const s3 = parkAlong(15, 10, 140, 4, [8, 20], 3);
  assert.equal(s3, 20 + 3 + 4);
  // rien ne tient : la place voulue, bornée
  assert.equal(parkAlong(50, 40, 60, 4, [30, 70], 3), 50);
  // bornes croisées (rue courte) : le milieu
  assert.equal(parkAlong(3, 12, 8, 4), 10);
});

test('pickStart : hors champ, loin du joueur, à 150–350 m par la route ; sinon le plus lointain hors champ', () => {
  const d = [40, 160, 220, 330, 400], air = [200, 50, 120, 300, 300], seen = [false, false, true, false, false];
  // candidats valables : 3 seulement (160 m trop près du joueur, 220 m dans le champ, 400 m trop loin par la route)
  for (const r of [0, 0.3, 0.99]) assert.equal(pickStart(d, air, seen, 5, r), 3);
  const d2 = [40, 160, 220, 330], air2 = [200, 200, 200, 200], seen2 = [false, false, false, false];
  const got = new Set([0, 0.34, 0.67, 0.99].map((r) => pickStart(d2, air2, seen2, 4, r)));
  assert.deepEqual([...got].sort(), [1, 2, 3]);
  // tout dans le champ ou trop près : le plus lointain hors champ, puis le plus lointain tout court
  assert.equal(pickStart([60, 90, 120], [10, 10, 10], [false, false, true], 3, 0.5), 1);
  assert.equal(pickStart([60, 90, 120], [10, 10, 10], [true, true, true], 3, 0.5), 2);
  assert.equal(pickStart([10, 20], [100, 100], [false, false], 2, 0.5), -1);
});

// ---------------------------------------------------------------- simulation
/**
 * Rue à sens unique A (largeur w, `lanes` voies, vers le nord : x = 0, de z = 300 au nœud (0, 0)), puis rue à double sens
 * B vers l'est (nœuds tous les 100 m).
 */
function town(w = 7.8, lanes = 1) {
  return buildGraph({ roads: [
    { id: 1, name: 'A', kind: 'street', lanes, bridge: false, oneway: true, width: w, sidewalk: 2.9, facadeWidth: w + 6, points: [[0, 300], [0, 150], [0, 0]] },
    { id: 2, name: 'B', kind: 'street', lanes: 2, bridge: false, oneway: false, width: 9, sidewalk: 2.5, facadeWidth: 14, points: [[0, 0], [100, 0], [200, 0], [300, 0], [400, 0]] },
  ], graph: { nodes: [[0, 300], [0, 150], [0, 0], [100, 0], [200, 0], [300, 0], [400, 0]], edges: [[0, 1, 1], [1, 2, 1], [2, 3, 2], [3, 4, 2], [4, 5, 2], [5, 6, 2]] } });
}
/** Écart (m) entre deux rectangles orientés (centre, cap unitaire, demi-longueur, demi-largeur) ; < 0 : ils se chevauchent. */
function rectGap(ax, az, afx, afz, ahl, ahw, bx, bz, bfx, bfz, bhl, bhw) {
  let best = -1e9;
  const dx = bx - ax, dz = bz - az;
  for (const [ux, uz] of [[afx, afz], [-afz, afx], [bfx, bfz], [-bfz, bfx]]) {
    const ra = ahl * Math.abs(afx * ux + afz * uz) + ahw * Math.abs(-afz * ux + afx * uz);
    const rb = bhl * Math.abs(bfx * ux + bfz * uz) + bhw * Math.abs(-bfz * ux + bfx * uz);
    best = Math.max(best, Math.abs(dx * ux + dz * uz) - ra - rb);
  }
  return best;
}
/** Voitures garées (SUV de 1,98 × 5 m) partout où curbSlot le permet, tous les 6 m à partir de 9 m des nœuds. */
function parkAll(G, pw = 1.98, pl = 5) {
  const parked = [];
  for (let h = 0; h < G.hCount; h++) {
    if (!G.hDrive[h] && !G.hDrive[h ^ 1]) continue;
    for (let s = 9; s <= G.hLen[h] - 9; s += 6) {
      const off = curbSlot(G, h, s, pw, pl); if (off < 0) continue;
      const n = G.hFrom[h], ux = G.hUx[h], uz = G.hUz[h];
      parked.push({ x: G.nx[n] + ux * s - uz * off, z: G.nz[n] + uz * s + ux * off, ux, uz, hl: pl / 2, hw: pw / 2 });
    }
  }
  return parked;
}
/** Monde factice : bus, joueur à pied en (px, pz), voitures garées dans ctx.vehicles.list, véhicules du module « véhicules ». */
function world(G, px = 0, pz = -60) {
  const handlers = new Map(), events = [];
  const bus = { on(n, f) { if (!handlers.has(n)) handlers.set(n, []); handlers.get(n).push(f); }, emit(n, e) { events.push([n, e]); for (const f of handlers.get(n) || []) f(e); } };
  const parked = parkAll(G);
  const list = parked.map((c) => ({ driver: null, speed: 0, spec: { length: 2 * c.hl, width: 2 * c.hw }, yaw: Math.atan2(-c.ux, -c.uz), pos: { x: c.x, y: 0, z: c.z } }));
  const ctx = {
    params: { get: () => null }, quality: 'high', bus, heightAt: () => 0,
    player: { mode: 'foot', pos: { x: px, y: 0, z: pz }, yaw: 0 },
    vehicles: {
      list,
      spawn(t, x, z, yaw, o = {}) {
        const v = { typeId: t, spec: ALL_VEHICLE_BY_ID[t], driver: null, remote: !!o.remote, beacon: !!o.beacon, speed: 0, yaw, pos: { x, y: 0, z },
          setTransform(x, z, yaw, sp) { this.pos.x = x; this.pos.z = z; this.yaw = yaw; this.speed = sp; }, setBeacon(on) { this.beacon = !!on; } };
        list.push(v); return v;
      },
      remove(v) { const i = list.indexOf(v); if (i >= 0) list.splice(i, 1); },
    },
  };
  const cars = { states: [], loose: [], giveWay() {} };
  const S = createSecours({ ctx, G, inView: () => false, peds: [], trams: [] }, cars, null);
  return { ctx, S, bus, events, parked, list, cars };
}
function seeded(fn) {
  const rnd = Math.random;
  let r = 7; Math.random = () => ((r = (r * 16807) % 2147483647) / 2147483647);
  try { return fn(); } finally { Math.random = rnd; }
}
/** Avance de `secs` s (au plus) ; pire écart caisse / voitures garées des véhicules en route ; arrêt dès que until() est vrai. */
function step(W, secs, until) {
  let worst = 1e9;
  for (let k = 0; k < secs * 60; k++) {
    W.S.update(1 / 60);
    for (const run of W.S.api.dispatched) {
      const v = run.vehicle;
      if (!v || run.state === 'scene') continue;
      const sp = v.spec, fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
      for (const c of W.parked) {
        if (Math.abs(c.x - v.pos.x) > 12 || Math.abs(c.z - v.pos.z) > 12) continue;
        worst = Math.min(worst, rectGap(v.pos.x, v.pos.z, fx, fz, sp.length / 2, sp.width / 2, c.x, c.z, c.ux, c.uz, c.hl, c.hw));
      }
    }
    if (until && until()) break;
  }
  return worst;
}

test('course : départ à 150–350 m par la route, arrivée le long de la bande sans toucher les voitures garées, véhicule libre', () => seeded(() => {
  // rue Lepic (7,8 m, une voie : bande juste assez large pour un camion, il se gare dans l'axe) et rue large (12 m, deux
  // voies : il se range à droite et laisse passer)
  for (const [G, type] of [[town(), 'pompier_fpt'], [town(), 'police_patrouille'], [town(12, 2), 'pompier_fpt'], [town(12, 2), 'pompier_vsav'], [town(12, 2), 'police_patrouille'], [town(12, 2), 'pompier_echelle']]) {
    const W = world(G), h = G.hDrive[2] ? 2 : 3; // h : tronçon nord de A (de z = 150 à z = 0)
    const run = W.S.api.dispatch(type, { x: 6, y: 0, z: 100, eventId: 'ev1' });
    assert.ok(run, `${type} : course acceptée`);
    assert.equal(run.state, 'route');
    assert.equal(run.eventId, 'ev1');
    const v = run.vehicle, sp = ALL_VEHICLE_BY_ID[type];
    assert.equal(v.driver, 'police'); assert.equal(v.remote, true); assert.equal(v.beacon, true);
    // départ au nœud (0, 300) : 200 m par la route, hors champ
    assert.ok(Math.abs(v.pos.x) < 2 && v.pos.z > 290, `${type} : départ en (${v.pos.x.toFixed(1)}, ${v.pos.z.toFixed(1)})`);
    assert.equal(W.S.api.vehicle, v, 'sirène : la course en route');
    const worst = step(W, 60, () => run.state !== 'route');
    assert.equal(run.state, 'scene', `${type} : arrivé`);
    assert.ok(worst >= SWERVE_MARGIN - 0.05, `${type} : écart ${worst.toFixed(2)} m aux voitures garées`);
    // garé au droit de la scène, au bord droit de la bande roulante, dans l'axe de la rue
    const lim = bandLimits(G, h, sp.width / 2, [0, 0]);
    assert.ok(Math.abs(v.pos.z - 100) < 1, `${type} : z = ${v.pos.z.toFixed(2)}`);
    assert.ok(Math.abs(v.pos.x - lim[1]) < 0.15, `${type} : x = ${v.pos.x.toFixed(2)} (bord de bande ${lim[1].toFixed(2)})`);
    assert.ok(Math.abs(Math.sin(v.yaw)) < 0.02, `${type} : cap ${v.yaw.toFixed(3)}`);
    if (G.hWidth[h] >= 12) assert.ok(lim[1] - lim[0] > 2.5 && v.pos.x > 1, `${type} : rangé à droite (x = ${v.pos.x.toFixed(2)}), ${(lim[1] - lim[0]).toFixed(2)} m de bande libre à gauche`);
    let g = 1e9;
    for (const c of W.parked) g = Math.min(g, rectGap(v.pos.x, v.pos.z, -Math.sin(v.yaw), -Math.cos(v.yaw), sp.length / 2, sp.width / 2, c.x, c.z, c.ux, c.uz, c.hl, c.hw));
    assert.ok(g >= SWERVE_MARGIN - 0.05, `${type} : garé à ${g.toFixed(2)} m des voitures garées`);
    // véhicule normal libre, gyrophare allumé ; plus de sirène
    assert.equal(v.driver, null); assert.equal(v.remote, false); assert.equal(v.beacon, true); assert.equal(v.speed, 0);
    assert.equal(run.vehicle, v);
    assert.equal(W.S.api.vehicle, null);
    const ev = W.events.find(([n]) => n === 'secours:scene');
    assert.ok(ev && ev[1].run === run && ev[1].eventId === 'ev1', 'secours:scene');
    // fin de l'événement : il repart (cinématique, sans gyrophare), puis disparaît loin du joueur
    W.bus.emit('city:event', { ev: 'done', event: { id: 'ev1' } });
    step(W, 1);
    assert.equal(run.state, 'leaving');
    assert.equal(v.driver, 'police'); assert.equal(v.remote, true); assert.equal(v.beacon, false);
    step(W, 60, () => !W.S.api.dispatched.length);
    assert.equal(W.S.api.dispatched.length, 0, `${type} : course terminée`);
    assert.equal(run.vehicle, null);
    assert.ok(!W.list.includes(v), `${type} : véhicule retiré`);
  }
}));

test('courses : 3 au plus en même temps, garées l’une derrière l’autre, avec l’intervention d’ambiance', () => seeded(() => {
  const G = town(), W = world(G, 40, -6); // (joueur près de la rue B : l'ambiance a de quoi partir)
  const runs = ['pompier_fpt', 'pompier_echelle', 'pompier_vsav'].map((t) => W.S.api.dispatch(t, { x: 6, z: 100, eventId: 'ev2' }));
  assert.ok(runs.every(Boolean), 'trois courses');
  assert.equal(MAX_DISPATCH, 3);
  assert.equal(W.S.api.dispatch('police_patrouille', { x: 6, z: 100 }), null, 'pas de quatrième');
  assert.equal(W.S.api.dispatched.length, 3);
  assert.ok(W.S.api.trigger('police_fourgon'), 'ambiance en plus');
  assert.ok(W.S.api.active);
  step(W, 120, () => runs.every((r) => r.state === 'scene'));
  for (const r of runs) assert.equal(r.state, 'scene', `${r.typeId} : arrivé`);
  // aucune caisse ne chevauche une autre
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) {
    const a = runs[i].vehicle, b = runs[j].vehicle;
    const g = rectGap(a.pos.x, a.pos.z, -Math.sin(a.yaw), -Math.cos(a.yaw), a.spec.length / 2, a.spec.width / 2, b.pos.x, b.pos.z, -Math.sin(b.yaw), -Math.cos(b.yaw), b.spec.length / 2, b.spec.width / 2);
    assert.ok(g > 0.5, `${a.typeId} / ${b.typeId} : écart ${g.toFixed(2)} m`);
  }
  // une place libérée : une nouvelle course est acceptée
  W.bus.emit('city:event', { ev: 'end', event: { id: 'ev2' } });
  step(W, 90, () => !W.S.api.dispatched.length);
  assert.equal(W.S.api.dispatched.length, 0);
  assert.ok(W.S.api.dispatch('police_patrouille', { x: 6, z: 100 }), 'place libre');
}));

test('événement fini pendant la route : il passe son chemin ; véhicule pris par le joueur : la course continue sans lui', () => seeded(() => {
  const G = town();
  let W = world(G);
  const run = W.S.api.dispatch('pompier_fpt', { x: 6, z: 100, eventId: 'ev3' });
  step(W, 3);
  assert.equal(run.state, 'route');
  W.bus.emit('city:event', { ev: 'end', event: { id: 'ev3' } });
  const v0 = run.vehicle;
  step(W, 1 / 60);
  assert.equal(run.state, 'leaving');
  assert.equal(v0.beacon, false);
  step(W, 90, () => !W.S.api.dispatched.length);
  assert.equal(W.S.api.dispatched.length, 0);
  assert.ok(!W.events.some(([n]) => n === 'secours:scene'), 'jamais garé');
  // le joueur prend le véhicule garé
  W = world(G);
  const r2 = W.S.api.dispatch('police_fourgon', { x: 6, z: 100, eventId: 'ev4' });
  step(W, 60, () => r2.state === 'scene');
  const v = r2.vehicle;
  v.driver = 'local'; v.remote = false;
  step(W, 0.1);
  assert.equal(r2.state, 'leaving');
  assert.equal(r2.vehicle, null);
  assert.equal(W.S.api.dispatched.length, 0);
  assert.ok(W.list.includes(v), 'le véhicule reste au joueur');
  assert.ok(W.cars.loose.includes(v), 'retiré plus tard comme une voiture empruntée');
  // course de sonde sans événement : repart d'elle-même au bout de sceneLimit(false) s
  const r3 = W.S.api.dispatch('police_patrouille', { x: 6, z: 100 });
  step(W, 60, () => r3.state === 'scene');
  assert.equal(r3.state, 'scene');
  step(W, sceneLimit(false) + 2);
  assert.equal(r3.state, 'leaving');
}));

test('course impossible : scène loin de toute rue, coordonnées invalides', () => seeded(() => {
  const W = world(town());
  assert.equal(W.S.api.dispatch('pompier_fpt', { x: 500, z: 500 }), null);
  assert.equal(W.S.api.dispatch('pompier_fpt', { x: NaN, z: 0 }), null);
  assert.equal(W.S.api.dispatch('pompier_fpt', null), null);
  assert.equal(W.S.api.dispatched.length, 0);
}));

test('place à une abscisse quelconque (non représentable en 32 bits) : l’itinéraire se trouve quand même', () => seeded(() => {
  for (const z of [100.37, 87.123456789, 61.9195251464]) {
    const W = world(town());
    const run = W.S.api.dispatch('pompier_fpt', { x: 6, z });
    assert.ok(run, `z = ${z}`);
    step(W, 90, () => run.state === 'scene');
    assert.equal(run.state, 'scene', `z = ${z} : arrivé`);
    assert.ok(Math.abs(run.vehicle.pos.z - z) < 1, `z = ${z} : garé à ${run.vehicle.pos.z.toFixed(2)}`);
  }
}));
