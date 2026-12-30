import test from 'node:test';
import assert from 'node:assert/strict';
import { footpath } from './footpath.js';

const len = (p) => { let l = 0; for (let i = 1; i < p.length; i++) l += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return l; };
const wall = (x, z) => (Math.abs(x) < 10 && z > -40 && z < 30 ? NaN : 0); // un monument de 20 × 70 m en travers

test('chemin à pied : il contourne le monument par le bout le plus proche, en quelques points', () => {
  const p = footpath(-40, 0, 40, 0, wall); assert.ok(p); assert.deepEqual(p[0], [-40, 0]); assert.deepEqual(p.at(-1), [40, 0]);
  assert.ok(len(p) < 112, 'longueur ' + len(p)); assert.ok(p.length < 10, 'points ' + p.length); assert.ok(p.some((q) => q[1] >= 30));
  for (let i = 1; i < p.length; i++) for (let k = 0; k <= 20; k++) assert.ok(Number.isFinite(wall(p[i - 1][0] + ((p[i][0] - p[i - 1][0]) * k) / 20, p[i - 1][1] + ((p[i][1] - p[i - 1][1]) * k) / 20)));
});

test('chemin à pied : sans passage ou devant un mur de quai, null ; départ contre un tronc accepté', () => {
  assert.equal(footpath(-40, 0, 40, 0, (x) => (Math.abs(x) < 4 ? NaN : 0)), null);
  assert.equal(footpath(-40, 0, 40, 0, (x) => (x > 0 ? 3 : 0)), null);
  const p = footpath(-40, 0, 40, 0, (x, z) => (Math.hypot(x + 40, z) < 1.5 ? NaN : 0)); assert.ok(p && len(p) < 90);
});

test('chemin à pied : un porche étroit et de biais (1,6 m) est trouvé d’où que l’on parte', () => {
  const porch = (x, z) => (Math.abs(x) < 8 && Math.abs(z - 0.12 * x) > 0.8 ? NaN : 0);
  const miss = (o) => { let n = 0; for (let i = 0; i < 60; i++) if (!footpath(-30 + i * 0.13, -9 + i * 0.31, 24, 7, porch, o)) n++; return n; };
  assert.equal(miss(), 0); assert.ok(miss({ cell: 2 }) > 0, 'à 2 m, il était parfois manqué');
});
