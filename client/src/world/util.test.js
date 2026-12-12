// SurfBuilder.prism : chaque triangle doit tourner dans le sens trigonométrique vu de l'extérieur (FrontSide de three.js),
// c'est-à-dire que sa normale géométrique (b - a) x (c - a) a le sens de la normale fournie aux sommets, et le dessus
// regarde vers +y. Sinon on ne voit que la face arrière : parapets et murets « en papier », sans dessus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SurfBuilder } from './util.js';

function checkPrism(ax, az, bx, bz, caps = true) {
  const b = new SurfBuilder(8);
  b.prism(ax, az, bx, bz, 0.5, 0.1, 0.3, 1.0, 0, [200, 200, 200], caps);
  const P = (i) => [b.pos[i * 3], b.pos[i * 3 + 1], b.pos[i * 3 + 2]];
  const N = (i) => [b.nrm[i * 4] / 127, b.nrm[i * 4 + 1] / 127, b.nrm[i * 4 + 2] / 127];
  let ok = 0, tops = 0;
  const nTri = b.idx.length / 3;
  for (let t = 0; t < nTri; t++) {
    const [i, j, k] = [b.idx[t * 3], b.idx[t * 3 + 1], b.idx[t * 3 + 2]];
    const a = P(i), p = P(j), c = P(k);
    const u = [p[0] - a[0], p[1] - a[1], p[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const g = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const n = N(i);
    if (g[0] * n[0] + g[1] * n[1] + g[2] * n[2] > 0) ok++;
    // le dessus (normale fournie +y) doit regarder vers le haut
    if (n[1] > 0.9) { tops++; assert.ok(g[1] > 0, 'dessus orienté vers +y'); }
  }
  return { ok, nTri, tops };
}

test('prism : 10 triangles sur 10 orientés vers l\'extérieur, dans 4 orientations', () => {
  for (const [ax, az, bx, bz] of [[0, 0, 5, 0], [0, 0, 0, 5], [3, 2, -4, 2], [1, 1, -2, -6]]) {
    const r = checkPrism(ax, az, bx, bz, true);
    assert.equal(r.nTri, 10);
    assert.equal(r.ok, 10, `segment (${ax},${az})->(${bx},${bz}) : ${r.ok}/10 triangles bien orientés`);
    assert.equal(r.tops, 2);
  }
});

test('prism sans embouts : 6 triangles sur 6', () => {
  const r = checkPrism(10, -3, 2, 7, false);
  assert.equal(r.nTri, 6);
  assert.equal(r.ok, 6);
});
