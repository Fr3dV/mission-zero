// Bulles (speech.js) : taille bornée tout près de la caméra, inchangée à distance normale.
// node --test client/src/traffic/speech.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { bubbleHeight, createSpeech } from './speech.js';

const half = (fov) => Math.tan((fov * Math.PI) / 360), kOf = (h, w) => Math.max(0.05, 0.055 * 2 * h) * (w < 768 ? 1.2 : 1);
const share = (h, d, aspect, ht) => (4 * h) / (2 * d * ht * aspect);          // part de la largeur de l'image (bulle 4:1)

test('bulle : jamais plus de 26 % de la largeur, à toute distance, sur grand écran', () => {
  for (const fov of [50, 60, 75]) for (const aspect of [1.6, 16 / 9, 2.2]) for (let d = 0.2; d < 60; d += 0.2) {
    const t = half(fov), s = share(bubbleHeight(d, d, kOf(t, 1280), t, aspect), d, aspect, t);
    assert.ok(s <= 0.2601, `${fov}°, ${d.toFixed(1)} m : ${(s * 100).toFixed(0)} %`);
  }
});

test('bulle : à partir de 4 m la taille d\'avant est gardée ; écran étroit : jamais au-delà de la taille apparente normale', () => {
  const t = half(60), k = kOf(t, 1280);
  for (const d of [4, 6, 10, 40]) assert.equal(bubbleHeight(d, d, k, t, 16 / 9), Math.min(6, Math.max(0.5, d * k)));
  const kp = kOf(t, 390); for (const d of [1, 2, 4, 20]) assert.ok(bubbleHeight(d, d, kp, t, 390 / 844) <= d * kp + 1e-9);
  assert.equal(bubbleHeight(2, -1, k, t, 1.6), 0);                             // derrière la caméra
});

test('bulle : un même point gardé par l’appelant réemploie sa bulle, deux points en prennent deux', () => {
  const g = new Proxy({}, { get: (o, k) => (k === 'measureText' ? (t) => ({ width: t.length * 8 }) : o[k] ?? (() => {})), set: (o, k, v) => { o[k] = v; return true; } });
  const had = globalThis.document; globalThis.document = { createElement: () => ({ getContext: () => g }) };
  try {
    const sp = createSpeech({ THREE, scene: new THREE.Scene() }, 4), a = { x: 0, y: 0, z: 0 }, b = { x: 3, y: 0, z: 0 };
    sp.say(a, 'Un'); sp.say(a, 'Deux'); assert.equal(sp.count, 1);
    sp.say(b, 'Trois'); assert.equal(sp.count, 2);
    sp.update(10); assert.equal(sp.count, 0);
    sp.say(a, 'Quatre'); assert.equal(sp.count, 1); sp.dispose();
  } finally { if (had === undefined) delete globalThis.document; else globalThis.document = had; }
});
