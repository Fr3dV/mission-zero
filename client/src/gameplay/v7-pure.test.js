// Tests purs du lot gameplay (contrat v7) : node --test client/src/gameplay/v7-pure.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreFor, pickTargets } from './airpure.js';
import { behindPoint, cleanLabel } from './start.js';

test('scoreFor : 100 dans les 2 m, 0 à 30 m et au-delà, linéaire entre les deux', () => {
  assert.equal(scoreFor(0), 100);
  assert.equal(scoreFor(2), 100);
  assert.equal(scoreFor(5), 89);
  assert.equal(scoreFor(16), 50);
  assert.equal(scoreFor(30), 0);
  assert.equal(scoreFor(40), 0);
  assert.equal(scoreFor(NaN), 0);
  for (let d = 0; d < 40; d += 0.5) assert.ok(scoreFor(d) >= scoreFor(d + 0.5));
});

const ring = (n, r, seed = 0) => Array.from({ length: n }, (_, i) => { const a = seed + (i * Math.PI * 2) / n; return { x: 100 + Math.sin(a) * r * (0.35 + 0.5 * ((i * 7) % 10) / 10), z: -50 + Math.cos(a) * r * (0.35 + 0.5 * ((i * 7) % 10) / 10), label: 'p' + i }; });
const az = (a, b) => { let d = Math.abs(a - b) % (Math.PI * 2); if (d > Math.PI) d = Math.PI * 2 - d; return d; };

test('pickTargets : 3 cibles, dans la couronne 0,3..0,95 x portée, écarts d\'azimut >= 50°', () => {
  const top = { x: 100, z: -50 }, R = 600;
  const t = pickTargets(ring(40, R), top, R);
  assert.equal(t.length, 3);
  for (const c of t) assert.ok(c.dist >= 0.3 * R && c.dist <= 0.95 * R, 'couronne');
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) assert.ok(az(t[i].az, t[j].az) >= (50 * Math.PI) / 180 - 1e-9, 'azimut');
  // la première est la plus proche de la mi-portée
  const all = ring(40, R).map((c) => Math.hypot(c.x - top.x, c.z - top.z)).filter((d) => d >= 0.3 * R && d <= 0.95 * R);
  assert.equal(Math.abs(t[0].dist - 0.5 * R), Math.min(...all.map((d) => Math.abs(d - 0.5 * R))));
});

test('pickTargets : déterministe, indépendant de l\'ordre des candidats', () => {
  const top = { x: 100, z: -50 }, R = 600, c = ring(40, R, 0.3);
  const a = pickTargets(c, top, R), b = pickTargets([...c].reverse(), top, R), d = pickTargets(c, top, R);
  const key = (t) => t.map((p) => p.label).join(',');
  assert.equal(key(a), key(b));
  assert.equal(key(a), key(d));
});

test('pickTargets : candidats alignés -> une seule cible ; aucun candidat -> liste vide', () => {
  const top = { x: 0, z: 0 };
  const line = [200, 250, 300, 350].map((d) => ({ x: 0, z: d, label: 'l' + d }));
  assert.equal(pickTargets(line, top, 600).length, 1);
  assert.deepEqual(pickTargets([], top, 600), []);
  assert.deepEqual(pickTargets([{ x: 0, z: 10 }, { x: 0, z: 590 }], top, 600), []); // hors couronne
});

test('behindPoint : derrière le joueur selon son cap (avant = (-sin yaw, -cos yaw))', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' ~ ' + b);
  let p = behindPoint(10, 20, 0, 12); near(p.x, 10); near(p.z, 32);            // regarde vers -Z : derrière = +Z
  p = behindPoint(10, 20, Math.PI / 2, 12); near(p.x, 22); near(p.z, 20);       // regarde vers -X : derrière = +X
  p = behindPoint(10, 20, undefined, 8); near(p.x, 10); near(p.z, 28);          // cap inconnu : 0
  for (const yaw of [0.3, 1.7, -2.2]) { const q = behindPoint(0, 0, yaw, 10); near(Math.hypot(q.x, q.z), 10); near(q.x * -Math.sin(yaw) + q.z * -Math.cos(yaw), -10); }
});

test('cleanLabel : jamais le mot « angle » dans un label de départ', () => {
  assert.equal(cleanLabel('Rue A / Rue B'), 'Rue A / Rue B');
  assert.equal(cleanLabel('Angle Rue A / Rue B'), 'Rue A / Rue B');
  assert.equal(cleanLabel('Rue Pierre et Marie Curie / Rue B'), 'Rue Pierre et Marie Curie / Rue B');
  assert.ok(!/angle/i.test(cleanLabel('angle de Rue A / Rue B')));
});
