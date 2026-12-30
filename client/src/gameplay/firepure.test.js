// Incendie : arc du jet, paliers des flammes, textes ; boucles de bruit du son. node --test client/src/gameplay/firepure.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { FIRE_STEPS, GRAV, fireLook, fireStep, jetArc, stepText } from './firepure.js';
import { loud, noiseLoop } from './firesound.js';
import { liftText, moveText } from './dutypure.js';

test('jetArc : le jet arrive exactement sur la cible, en cloche', () => {
  for (const [x, y, z] of [[5, 3, 2], [-9, 1, 4], [0.5, 6, 0.2], [20, -2, 5]]) {
    const a = jetArc(1, 10, -2, 1 + x, 10 + y, -2 + z, {}), at = (t) => [1 + a.vx * t, 10 + a.vy * t - 0.5 * GRAV * t * t, -2 + a.vz * t], p = at(a.T);
    assert.ok(Math.abs(p[0] - 1 - x) < 1e-9 && Math.abs(p[1] - 10 - y) < 1e-9 && Math.abs(p[2] + 2 - z) < 1e-9);
    assert.ok(at(a.T / 2)[1] > 10 + y / 2 + 0.05, 'au-dessus de la corde');
    assert.ok(a.T >= 0.3 && a.T <= 1.5);
  }
});

test('fireLook : jamais croissant quand le feu baisse, par paliers francs, nul une fois éteint', () => {
  let prev = 1, flat = 0, drop = 0;
  for (let i = 400; i >= 0; i--) { const v = fireLook(i / 400), d = prev - v; assert.ok(d >= -1e-9); if (d < 0.0009) flat++; else if (d > 0.004) drop++; prev = v; }
  assert.equal(fireLook(1), 1); assert.equal(fireLook(0), 0);
  assert.ok(flat > 200, `plateaux ${flat}`); assert.ok(drop > 40, `chutes ${drop}`);
});

test('fireStep / stepText : un texte par palier, « Feu éteint ! » à la fin seulement', () => {
  assert.equal(fireStep(1), FIRE_STEPS); assert.equal(fireStep(0.01), 1); assert.equal(fireStep(0), 0);
  const s = new Set([1, 0.75, 0.5, 0.25, 0].map(stepText));
  assert.equal(s.size, 5); assert.equal(stepText(0), 'Feu éteint !'); assert.notEqual(stepText(0.01), 'Feu éteint !');
});

test('consignes : avancer, reculer, étapes de la nacelle', () => {
  assert.equal(moveText(9), 'Avancez de 9 m, jusqu\'au repère'); assert.equal(moveText(-3), 'Reculez de 3 m, jusqu\'au repère');
  assert.equal(new Set(['jacks', 'raise', 'turn', 'reach', 'there'].map(liftText)).size, 5);
});

test('son : boucles bornées, raccord sans clic, volume nul au loin', () => {
  let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (const fire of [false, true]) {
    const a = new Float32Array(22050), from = Math.round(noiseLoop(a, fire, rnd) * 22050);
    let max = 0; for (const v of a) { assert.ok(Number.isFinite(v)); max = Math.max(max, Math.abs(v)); }
    assert.ok(max > 0.2 && max < 2.2, `crête ${max}`);
    assert.ok(Math.abs(a[a.length - 1] - a[from - 1]) < 0.02, 'la fin rejoint le point de reprise');
  }
  assert.equal(loud(1, 80), 0); assert.equal(loud(1, 0), 1); assert.ok(loud(1, 10) > loud(1, 25));
});
