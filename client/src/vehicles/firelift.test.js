// Extinction depuis la nacelle, sans rendu : place trouvée, conseil quand le camion est mal garé, déroulé, fin et abandon.
// node --test client/src/vehicles/firelift.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createAerial } from './aerial.js';
import { createFireLift } from './firelift.js';

/** Rue le long de z, façade en x = 8 (mur au-delà), fenêtre à 12 m ; camion à l'arrêt en (0, zv), nez vers -z. */
function scene(zv = 0, extra = {}) {
  const chassis = new THREE.Group(), truck = new THREE.Group(); truck.add(chassis); truck.position.set(0, 0, zv); truck.updateMatrixWorld(true);
  const jets = [], hit = (x, y, z, r) => x > 8 - r && y < 18 && Math.abs(z) < 60;
  const ctx = {
    heightAt: () => 0, collision: { test: (x, z, r, y) => hit(x, y, z, r) || !!extra.hit?.(x, y, z, r) },
    cityEvents: { leafy: extra.leafy || (() => false), spray: (k, from) => jets.push(from ? { ...from } : null) },
  };
  const ae = createAerial(chassis, new THREE.MeshBasicMaterial(), {});
  ae.bind({ heightAt: ctx.heightAt, blocked: () => false, hit: (x, y, z, r) => ctx.collision.test(x, z, r, y), crew: () => null });
  truck.userData.aerial = ae;
  const v = { group: truck, pos: truck.position, yaw: 0, speed: 0, spec: { width: 2.5, length: 9.5 } };
  const ev = { id: 'e', kind: 'feu', x: 6, y: 0, z: 0, fx: { x: 8, y: 12, z: 0, nx: -1, nz: 0, hw: 0.6, hh: 0.9 } };
  return { ctx, ae, v, ev, jets, L: createFireLift(ctx) };
}

test('bien garé : la nacelle se pose devant la fenêtre, hors du mur, puis l\'eau sort de la buse', () => {
  const s = scene();
  assert.equal(s.L.begin(s.v, s.ev), true);
  const P = s.L._debug.P, d = Math.hypot(P.x - 8, P.y + 1.26 - 12, P.z);
  assert.ok(P.x < 8 - 1.15 && d > 2.5 && d < 11, `à ${d.toFixed(1)} m`);
  const seen = new Set(); let t = 0;
  for (; t < 12 && !s.L.flowing; t += 1 / 30) seen.add(s.L.step(1 / 30, true, 'x'));
  assert.ok(s.L.flowing && t < 11, `eau à ${t.toFixed(1)} s`);
  for (const p of ['jacks', 'raise', 'reach', 'there']) assert.ok(seen.has(p), p);
  const b = s.ae.basket({}), n = s.jets.at(-1);
  assert.ok(Math.hypot(n.x - b.x, n.z - b.z) < 2 && n.y > b.y + 0.8, 'le jet part de la nacelle');
  s.L.step(1 / 30, false, 'x'); assert.equal(s.L.flowing, false); assert.equal(s.jets.at(-1), null, 'gâchette lâchée : jet coupé');
});

test('mal garé : pas de nacelle, un conseil juste ; une fois avancé, ça marche', () => {
  const s = scene(34);
  assert.equal(s.L.begin(s.v, s.ev), false); assert.equal(s.L.active, false);
  const a = { ...s.L.advise(s.v, s.ev) };
  assert.ok(a.d > 0, 'avancer'); assert.ok(Math.abs(a.z - (34 - a.d)) < 1e-6 && Math.abs(a.x) < 1e-6);
  const near = scene(a.z); assert.equal(near.L.begin(near.v, near.ev), true);
  assert.equal(scene(90).L.advise(scene(90).v, s.ev), null, 'bien trop loin : pas de conseil');
});

test('feuillage : jamais la nacelle dans un houppier', () => {
  const inLeaf = (x, y, z) => Math.hypot(x - 3, z) < 3.6 && y > 5 && y < 13;
  const leafy = (ax, ay, az, bx, by, bz) => { for (let i = 0; i <= 12; i++) { const u = i / 12; if (inLeaf(ax + (bx - ax) * u, ay + (by - ay) * u, az + (bz - az) * u)) return true; } return false; };
  const s = scene(0, { leafy });
  if (s.L.begin(s.v, s.ev)) { const P = s.L._debug.P; assert.equal(inLeaf(P.x, P.y + 0.9, P.z), false); } else assert.ok(s.L.advise(s.v, s.ev));
});

test('fin : quelques secondes sur la façade puis tout se range ; abandon : jet coupé, rien ne reste', () => {
  const s = scene(); s.L.begin(s.v, s.ev);
  for (let i = 0; i < 330; i++) s.L.step(1 / 30, true, 'x');
  s.L.finish(); assert.equal(s.L.active, false); assert.equal(s.L.ending, true); assert.equal(s.jets.at(-1), null);
  for (let i = 0; i < 900 && (s.L.ending || s.ae.active); i++) { s.L.update(1 / 30); s.ae.update(1 / 30); }
  assert.equal(s.L.ending, false); assert.equal(s.ae.active, false);
  const q = scene(); q.L.begin(q.v, q.ev); for (let i = 0; i < 330; i++) q.L.step(1 / 30, true, 'x');
  q.L.cancel(true); assert.equal(q.L.active, false); assert.equal(q.jets.at(-1), null);
});
