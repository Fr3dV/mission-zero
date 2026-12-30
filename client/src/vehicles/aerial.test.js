// Grande échelle : cinématique pure (solve, tip, planMove, poseAt), puis l'objet articulé posé dans un camion en pente.
// node --test client/src/vehicles/aerial.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  solve, tip, minEl, planMove, poseAt, liftCylinder, stowedGeometry, createAerial, EXT_MAX, EXT_STOW, EL_MAX, EL_MIN, REACH_MAX, REACH_MIN, DECK_Y, TURRET_Z, BASKET,
} from './aerial.js';

const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m || ''} ${a} ~ ${b}`);
const out = () => ({ az: 0, el: 0, ext: 0, short: 0, close: 0 });

test('solve puis tip : la cible exacte, tout autour du camion', () => {
  let n = 0;
  for (let az = -3.1; az < 3.1; az += 0.31) for (let r = 8; r <= 18; r += 1.7) for (let y = 0; y <= 9; y += 1.5) {
    const x = -Math.sin(az) * r, z = -Math.cos(az) * r, s = solve(x, y, z, out());
    if (s.short || s.close || s.el <= minEl(s.az) || s.el >= EL_MAX) continue; // (butées : écart annoncé par check)
    const p = tip(s.az, s.el, s.ext, { x: 0, y: 0, z: 0 });
    near(p.x, x, 1e-6); near(p.y, y, 1e-6); near(p.z, z, 1e-6);
    assert.ok(s.ext >= 0 && s.ext <= EXT_MAX && s.el <= EL_MAX && s.el >= EL_MIN);
    n++;
  }
  assert.ok(n > 600, `${n} cibles`);
});

test('hors de portée : longueur bornée à la vraie, écart annoncé', () => {
  const far = solve(0, 3, -60, out()), close = solve(0, 0.5, -1.5, out());
  assert.equal(far.ext, EXT_MAX); assert.ok(far.short > 30);
  assert.equal(close.ext, 0); assert.ok(close.close > 0);
  assert.ok(REACH_MAX > 19 && REACH_MAX < 24 && REACH_MIN > 5 && REACH_MIN < 8);
  for (let az = -3.1; az <= 3.1; az += 0.1) assert.ok(solve(-Math.sin(az) * 12, -9, -Math.cos(az) * 12, out()).el >= minEl(az) - 1e-9, 'jamais sous la limite');
  assert.ok(minEl(0) >= 0, 'jamais dans la cabine');
});

const stow = { az: 0, el: 0, ext: EXT_STOW, jack: 0 };
test('déploiement : stabilisateurs, lever, tourner, allonger ; rangement dans l\'ordre inverse', () => {
  for (const az of [2.6, -1.4, 0.6]) {
    const G = { az, el: 0.2, ext: 9, jack: 1 }, M = planMove({ ...stow }, G, {}), P = {};
    let max = 0;
    for (let u = 0; u <= 1.0001; u += 0.004) {
      poseAt(M, G, u, P);
      if (P.jack < 0.999) { near(P.el, 0, 1e-9, 'levée avant les patins'); near(P.az, 0, 1e-9); }
      if (Math.abs(P.az) > 0.05) assert.ok(P.el >= 0.05, `tourne à ${P.el} rad`);
      if (P.ext > EXT_STOW + 0.5) assert.ok(P.el > 0.1);
      max = Math.max(max, P.el);
    }
    near(P.az, az, 1e-9); near(P.el, 0.2, 1e-9); near(P.ext, 9, 1e-9);
    assert.ok(max >= 0.15);
    const B = planMove({ ...G }, { ...stow }, {});
    for (let u = 0; u <= 1.0001; u += 0.004) {
      poseAt(B, stow, u, P);
      if (P.jack < 0.999) { near(P.az, 0, 1e-6, 'patins levés avant la fin'); near(P.ext, EXT_STOW, 1e-6); near(P.el, 0, 1e-6); }
      if (Math.abs(P.az) < Math.abs(az) - 0.1 && Math.abs(P.az) > 0.02) { assert.ok(P.el > 0.05); assert.ok(P.ext < EXT_STOW + 1.6, `tourne sortie de ${P.ext} m`); }
    }
  }
});
test('rotation par le plus court chemin, sans à-coup', () => {
  const F = { az: 3.0, el: 0.4, ext: 4, jack: 1 }, G = { az: -3.0, el: 0.4, ext: 4, jack: 1 }, M = planMove(F, G, {}), P = {};
  let travel = 0, prev = 3.0;
  for (let u = 0; u <= 1.0001; u += 0.01) { poseAt(M, G, u, P); travel += Math.abs(P.az - prev); prev = P.az; }
  near(travel, 2 * Math.PI - 6, 0.01);
});

test('le vérin de levage tient toujours entre ses attaches', () => {
  const c = { len: 0, rx: 0, y: 0, z: 0 };
  let prev = 0;
  for (let el = EL_MIN; el <= EL_MAX; el += 0.05) { liftCylinder(el, c); assert.ok(c.len > 0.3 && c.len < 3, `${c.len}`); if (prev) assert.ok(c.len > prev, 's\'allonge en levant'); prev = c.len; }
});

test('repliée : une géométrie, dans le gabarit (10 m, 3,8 m), allégée au loin', () => {
  const hd = stowedGeometry(false), lo = stowedGeometry(true);
  hd.computeBoundingBox();
  const b = hd.boundingBox;
  assert.ok(b.min.z > -5.45 && b.max.z < 5.05, `${b.min.z} ${b.max.z}`);
  assert.ok(b.max.y < 3.85 && b.min.y > 0.2, `${b.min.y} ${b.max.y}`);
  assert.ok(b.max.x < 1.32 && b.min.x > -1.32, `${b.min.x} ${b.max.x}`);
  assert.ok(lo.attributes.position.count < hd.attributes.position.count * 0.5, 'version légère');
});

test('objet articulé, camion en pente : nacelle sur la cible, à plat, aucune pièce étirée ; rangée, il ne reste rien', () => {
  const chassis = new THREE.Group(), truck = new THREE.Group(); truck.add(chassis);
  truck.position.set(40, 12, -7); truck.rotation.set(0.12, 0.8, 0.05, 'YXZ'); truck.updateMatrixWorld(true);
  const n = new THREE.Vector3(0, 1, 0).applyQuaternion(truck.quaternion);
  const heightAt = (x, z) => 12 - (n.x * (x - 40) + n.z * (z + 7)) / n.y;
  const ae = createAerial(chassis, new THREE.MeshBasicMaterial(), {});
  ae.bind({ heightAt, blocked: () => false, crew: () => null });
  assert.equal(ae.active, false); assert.equal(chassis.children.length, 1);
  const T = { x: 52, y: 19, z: -12 };
  assert.ok(ae.check(T).ok);
  for (let k = 0; k <= 1.0001; k += 0.02) ae.aim(T, Math.min(1, k));
  const b = ae.basket({});
  near(b.x, T.x, 0.03); near(b.y, T.y, 0.03); near(b.z, T.z, 0.03);
  const s = new THREE.Vector3(), up = new THREE.Vector3();
  ae.root.traverse((o) => { if (o.isMesh) { o.getWorldScale(s); near(s.x, 1, 1e-6); near(s.y, 1, 1e-6); near(s.z, 1, 1e-6); } });
  const p = ae.perch({}), q = ae.nozzle({});
  assert.ok(p.y > b.y + 0.7 && p.y < b.y + 0.9 && Math.hypot(p.x - b.x, p.z - b.z) < 0.8);
  assert.ok(Math.hypot(q.x - b.x, q.z - b.z) < 1.3);
  // l'horizontale : deux points de la nacelle éloignés sont à la même hauteur (perchoir et plancher à la bonne différence)
  up.set(0, 1, 0); near(p.y - b.y, BASKET.shelf, 0.01);
  ae.release(true); for (let i = 0; i < 400 && ae.active; i++) ae.update(1 / 30);
  assert.equal(ae.active, false); assert.equal(chassis.children.length, 1);
  near(new THREE.Vector3(0, DECK_Y, TURRET_Z).y, 1.72, 1e-9);
});

test('trajet : un mur sur le côté court, la nacelle le contourne ; rien autour, elle va au plus simple', () => {
  const chassis = new THREE.Group(); chassis.updateMatrixWorld(true);
  const T = { x: 9, y: 3.5, z: 5 }, wall = (x, y, z, r) => x > 3.5 - r && x < 6.5 + r && z < -1 + r && y < 12; // immeuble devant à droite
  const run = (hit) => {
    const ae = createAerial(chassis, new THREE.MeshBasicMaterial(), {}), b = {};
    ae.bind({ heightAt: () => 0, blocked: () => false, hit, crew: () => null });
    const P = { ...ae.plan(T) };
    let touch = 0;
    for (let k = 0; k <= 1.0001; k += 0.01) { ae.aim(T, Math.min(1, k)); ae.basket(b); if (wall(b.x, b.y + 0.4, b.z, 0.5)) touch++; }
    near(b.x, T.x, 0.03); near(b.z, T.z, 0.03);
    return { P, touch };
  };
  const free = run(() => false), blocked = run(wall);
  assert.ok(free.touch > 0, 'le trajet simple passe bien dans ce mur');
  assert.equal(free.P.cost < 0.05, true);
  assert.equal(blocked.touch, 0); assert.ok(blocked.P.T > free.P.T, 'détour plus long');
});
