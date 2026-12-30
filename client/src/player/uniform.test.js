// Tenues d'intervention : bandes à leur hauteur, inscription dans le dos seulement, poids d'os valides.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { cutBands } from './uniform.js';
import { buildBody } from './body.js';
import { makeLook } from './look.js';

test('bandes et inscription taillées dans la peau', () => {
  for (const [kind, label] of [['pompiers', 1], ['vsav', 1], ['police', 1]]) for (const name of ['a', 'b', 'c']) {
    const b = buildBody(makeLook({ name, age: 30, outfit: { top: 'blouson', bottom: 'pantalon', bag: 'none', hat: 'none', scarf: false } }), false), src = new THREE.BufferGeometry();
    for (const [k, n] of [['position', 3], ['normal', 3], ['skinIndex', 4], ['skinWeight', 4]]) src.setAttribute(k, new THREE.BufferAttribute(b[k], n));
    src.setIndex(new THREE.BufferAttribute(b.index, 1));
    const g = cutBands(src, kind), P = g.attributes.position, U = g.attributes.uv, W = g.attributes.skinWeight; let text = 0;
    for (let i = 0; i < P.count; i++) {
      assert.ok(Math.abs(W.getX(i) + W.getY(i) + W.getZ(i) + W.getW(i) - 1) < 1e-4);
      if (U.getY(i) > 0.25) { text++; assert.ok(P.getZ(i) > 0.02 && P.getY(i) > 1.25 && P.getY(i) < 1.345, 'inscription dans le dos'); } else assert.ok(P.getY(i) < 1.25);
    }
    assert.ok(text >= 60 * label, `${kind} ${name} : ${text}`); assert.ok(P.count / 3 < 2600, `${P.count / 3} triangles`);
  }
});
