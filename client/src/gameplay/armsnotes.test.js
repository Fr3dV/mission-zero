import test from 'node:test';
import assert from 'node:assert/strict';
import { createNotes, GAMME, along } from './armsnotes.js';

function rig({ blocked = () => false } = {}) {
  const sent = [], played = [], fx = new Proxy({}, { get: () => () => {} });
  const ctx = {
    heightAt: () => 0, collision: { test: blocked }, bus: { emit: (n, p) => sent.push([n, p]) }, audio: { play: (n, o) => played.push([n, o]) },
    camera: { position: { x: 0, y: 2, z: 0 }, matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } }, player: { pos: { x: 0, y: 0, z: 0 } },
  };
  return { n: createNotes({ ctx }, { fx }), sent, played };
}

test('gamme : cinq bulles le long du chemin, jamais dans la zone du combat, éclatées au tir ou au passage', () => {
  const { n, sent, played } = rig(), far = { x: 100, y: 0, z: 100 };
  n.scale({ x: 0, y: 0, z: 0 }, { x: 0, z: -120 }, 32); assert.equal(n.left, 5);
  for (const b of n.bubbles) assert.ok(Math.abs(b.x) < 4 && b.z < -10 && b.z > -88, `bulle ${b.i}`);
  for (let i = 0; i < 60; i++) n.update(1 / 60, far);
  const b = n.bubbles[0], d = Math.hypot(b.x, b.y - 1.5, b.z), t = n.raycast(0, 1.5, 0, b.x / d, (b.y - 1.5) / d, b.z / d, 70);
  assert.ok(t > 0 && t < d); n.pop(); assert.equal(n.left, 4); assert.equal(sent[0][1].by, 'shot'); assert.equal(played[0][1].pitch, GAMME[0]);
  assert.equal(n.raycast(0, 1.5, 0, 0, 1, 0, 70), -1);
  n.update(1 / 60, { x: n.bubbles[1].x, y: 0, z: n.bubbles[1].z }); assert.equal(n.left, 3); assert.equal(sent[1][1].by, 'touch');
  n.clear(); assert.equal(n.left, 0);
});

test('gamme : un tronc sur la place d\'une bulle la décale, un chemin court en sème moins', () => {
  const { n } = rig({ blocked: (x) => Math.abs(x) < 2 });
  n.scale({ x: 0, y: 0, z: 0 }, { x: 0, z: -120 }, 32); assert.equal(n.left, 5); for (const b of n.bubbles) assert.ok(Math.abs(b.x) >= 2);
  n.scale({ x: 0, y: 0, z: 0 }, { x: 0, z: -45 }, 32); assert.ok(n.left < 5);
});

test('leurre : la note vole devant le joueur, l\'attend, puis s\'arrête', () => {
  const { n } = rig(), p = { x: 0, y: 0, z: 0 }; n.lure(0, 2, 0, { x: 0, z: -100 }); assert.ok(n.luring);
  for (let i = 0; i < 300; i++) n.update(1 / 60, p);
  assert.ok(n.at.z < -5 && n.at.z > -10, 'elle attend à quelques mètres');
  n.endLure(0, 1, -100); assert.equal(n.luring, false);
  n.finale(0, 1, 0); for (let i = 0; i < 300; i++) n.update(1 / 60, p);
});

test('gala : huit fusées, une par note, puis plus rien', () => {
  const { n, played } = rig(), p = { x: 0, y: 0, z: 0 }; n.gala(); for (let i = 0; i < 360; i++) n.update(1 / 60, p);
  const b = played.filter((q) => q[0] === 'bouquet'); assert.equal(b.length, 8); assert.deepEqual(b.map((q) => q[1].pitch), GAMME);
  n.gala(); n.clear(); played.length = 0; for (let i = 0; i < 360; i++) n.update(1 / 60, p); assert.equal(played.filter((q) => q[0] === 'bouquet').length, 0);
});

test('gamme et leurre : ils suivent le ruban, pas le vol d\'oiseau', () => {
  const path = [[0, 0], [100, 0], [100, 100]], { n } = rig(), on = (x, z, e) => (Math.abs(z) < e && x > -e && x < 100 + e) || (Math.abs(x - 100) < e && z > -e);
  assert.deepEqual([along(path, 130).x, along(path, 130).z], [100, 30]); assert.deepEqual([along(path, 999).x, along(path, 999).z], [100, 100]);
  n.scale({ x: 0, y: 0, z: 0 }, { x: 100, z: 100 }, 32, path); assert.equal(n.left, 5); for (const b of n.bubbles) assert.ok(on(b.x, b.z, 3.2), `bulle ${b.i} ${b.x},${b.z}`);
  const p = { x: 90, y: 0, z: 0 }; n.lure(90, 2, 0, { x: 100, z: 100 }); for (let i = 0; i < 300; i++) n.update(1 / 60, p, path); assert.ok(on(n.at.x, n.at.z, 2.2), `leurre ${n.at.x},${n.at.z}`);
});

test('trajet long : la note sème la gamme jusqu\'au bout ; trajet court : rien', () => {
  const { n } = rig(), p = { x: 0, y: 0, z: 0 }; n.trail(p, { x: 90, z: 0 }, 16, [[0, 0], [90, 0]]); assert.equal(n.left, 0);
  n.trail(p, { x: 320, z: 0 }, 16, [[0, 0], [320, 0]]); assert.equal(n.left, 5); assert.ok(n.bubbles[4].x > 180 && n.bubbles[4].x < 304);
});
