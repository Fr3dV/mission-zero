// Masques des voleurs : couleurs de carnaval, jamais sombres, jamais proches d'une peau ni l'un de l'autre.
// node --test client/src/gameplay/foesmodels.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { MASKS } from './foesmodels.js';
import { SKINS } from '../player/look.js';

const rgb = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const lum = ([r, g, b]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255, vif = (c) => (Math.max(...c) - Math.min(...c)) / 255;
const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test('masques : vifs et clairs, loin des dix peaux', () => {
  for (const role in MASKS) {
    const c = rgb(MASKS[role].fill);
    assert.ok(lum(c) > 0.5, `${role} : trop sombre`); assert.ok(vif(c) > 0.35, `${role} : trop terne`);
    for (const s of SKINS) assert.ok(gap(c, rgb(parseInt(s.slice(1), 16))) > 70, `${role} : se confond avec la peau ${s}`);
    assert.ok(gap(c, rgb(MASKS[role].trim)) > 70, `${role} : liseré invisible`);
  }
  assert.ok(gap(rgb(MASKS.sourdine.fill), rgb(MASKS.pantoufle.fill)) > 120);
});
