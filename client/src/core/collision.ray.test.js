// Rayon exact des missions armées : boîtes tournées, cercles, dessus, départ à l'intérieur, parapet, véhicules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { collision, rayVehicles } from './collision.js';

const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
const out = {}, vout = {};
const unit = (x, y, z) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; };
const with_ = (shapes, fn) => { try { fn(); } finally { for (const s of shapes) collision.remove(s); } };

test('boîte droite : face avant, distance exacte, étiquette', () => {
  const s = collision.addBox({ x: 10, z: 0, hw: 1, hd: 2, bottom: 0, top: 3, tag: 'cover' });
  with_([s], () => {
    assert.equal(collision.ray(0, 1, 0, 1, 0, 0, 50, out), true);
    near(out.t, 9); assert.equal(out.tag, 'cover'); assert.equal(out.shape, s); assert.equal(out.ax, 0);
    assert.equal(collision.ray(0, 1, 0, 1, 0, 0, 8.9, out), false); near(out.t, 8.9); // trop court
    assert.equal(collision.ray(0, 1, 5, 1, 0, 0, 50, out), false); // à côté
    assert.equal(collision.ray(0, 1, 0, 1, 0, 0, 50, out, { cover: 1 }), false); // étiquette ignorée
  });
});

test('boîte tournée de 45° : le coin est à √2 du centre', () => {
  const s = collision.addBox({ x: 10, z: 0, hw: 1, hd: 1, rot: Math.PI / 4, bottom: 0, top: 3 });
  with_([s], () => { assert.ok(collision.ray(0, 1, 0, 1, 0, 0, 50, out)); near(out.t, 10 - Math.SQRT2, 2e-3); });
});

test('cercle : de face, tangent, manqué', () => {
  const s = collision.addCircle({ x: 0, z: -8, r: 0.5, bottom: 0, top: 6, tag: 'tree' });
  with_([s], () => {
    assert.ok(collision.ray(0, 1.5, 0, 0, 0, -1, 50, out)); near(out.t, 7.5);
    assert.ok(!collision.ray(0.51, 1.5, 0, 0, 0, -1, 50, out));
  });
});

test('dessus : le tir passe par-dessus une caisse basse, ou la touche en plongée', () => {
  const s = collision.addBox({ x: 6, z: 0, hw: 1, hd: 1, bottom: -0.5, top: 1.15, tag: 'cover' });
  with_([s], () => {
    assert.equal(collision.ray(0, 1.55, 0, 1, 0, 0, 50, out), false);
    const [dx, dy] = unit(6, 1.15 - 3, 0);
    assert.ok(collision.ray(0, 3, 0, dx, dy, 0, 50, out)); assert.equal(out.ax, 2); near(3 + dy * out.t, 1.15);
  });
});

test('départ à l\'intérieur : la forme est ignorée, la suivante est touchée', () => {
  const a = collision.addBox({ x: 0, z: 0, hw: 1, hd: 1, bottom: 0, top: 3 }), b = collision.addBox({ x: 9, z: 0, hw: 1, hd: 1, bottom: 0, top: 3 });
  with_([a, b], () => { assert.ok(collision.ray(0, 1, 0, 1, 0, 0, 50, out)); assert.equal(out.shape, b); near(out.t, 8); });
});

test('parapet : la collision dépasse la pierre visible de 0,6 m, pas le rayon', () => {
  const s = collision.addBox({ x: 5, z: 0, hw: 0.2, hd: 4, bottom: 0, top: 1.6, tag: 'parapet' });
  with_([s], () => {
    assert.equal(collision.ray(0, 1.2, 0, 1, 0, 0, 50, out), false);
    assert.equal(collision.ray(0, 0.9, 0, 1, 0, 0, 50, out), true);
  });
});

test('le rayon exact concorde avec une marche de 2 cm (300 tirs, cellules multiples)', () => {
  let q = 12345; const r = () => { q = (q * 16807) % 2147483647; return q / 2147483647; };
  const shapes = [];
  for (let i = 0; i < 60; i++) {
    const x = (r() - 0.5) * 120, z = (r() - 0.5) * 120;
    shapes.push(r() < 0.4 ? collision.addCircle({ x, z, r: 0.3 + r() * 2, bottom: 0, top: 1 + r() * 6 }) : collision.addBox({ x, z, hw: 0.4 + r() * 6, hd: 0.4 + r() * 6, rot: r() * 6.28, bottom: 0, top: 1 + r() * 6 }));
  }
  const inside = (s, x, y, z) => {
    if (y < s.bottom || y > s.top) return false;
    const dx = x - s.x, dz = z - s.z;
    if (s.kind === 'circle') return dx * dx + dz * dz < s.r * s.r;
    return Math.abs(dx * s.cos - dz * s.sin) < s.hw && Math.abs(dx * s.sin + dz * s.cos) < s.hd;
  };
  with_(shapes, () => {
    let hits = 0;
    for (let k = 0; k < 300; k++) {
      const x = (r() - 0.5) * 100, z = (r() - 0.5) * 100, y = 0.5 + r() * 2, a = r() * 6.283, [dx, dy, dz] = unit(Math.cos(a), (r() - 0.5) * 0.3, Math.sin(a));
      const skip = new Set(shapes.filter((s) => inside(s, x, y, z)));
      if (skip.size) continue; // (un départ intérieur est traité par son propre test)
      let t = 70;
      for (let d = 0; d < 70; d += 0.02) { const px = x + dx * d, py = y + dy * d, pz = z + dz * d; if (shapes.some((s) => inside(s, px, py, pz))) { t = d; break; } }
      const hit = collision.ray(x, y, z, dx, dy, dz, 70, out);
      // (un coin rogné de moins de 2 cm peut échapper à la marche, jamais l'inverse)
      if (t < 70) { assert.ok(hit); assert.ok(out.t <= t + 1e-6, `${out.t} <= ${t}`); hits++; }
    }
    assert.ok(hits > 80);
  });
});

test('véhicules : boîte orientée, hauteur, normale, le plus proche gagne, véhicule ignoré', () => {
  const car = (x, z, yaw = 0, y = 0) => ({ pos: { x, y, z }, yaw, spec: { width: 1.8, length: 4.4, height: 1.45 } });
  const a = car(0, -10), b = car(0, -20), list = [b, a];
  assert.ok(rayVehicles(list, 0, 1, 0, 0, 0, -1, 70, vout));
  assert.equal(vout.vehicle, a); near(vout.t, 10 - 2.2); near(vout.nz, 1); near(vout.nx, 0);
  assert.ok(rayVehicles(list, 0, 1, 0, 0, 0, -1, 70, vout, a)); assert.equal(vout.vehicle, b);
  assert.ok(!rayVehicles(list, 0, 1.6, 0, 0, 0, -1, 70, vout)); // au-dessus du toit
  assert.ok(!rayVehicles([car(0, -10, 0, 5)], 0, 1, 0, 0, 0, -1, 70, vout)); // sur un pont
  const c = car(12, 0, Math.PI / 2); // en travers : sa longueur est selon X
  assert.ok(rayVehicles([c], 0, 1, 0, 1, 0, 0, 70, vout)); near(vout.t, 12 - 2.2); near(vout.nx, -1);
  assert.ok(!rayVehicles([], 0, 1, 0, 1, 0, 0, 70, vout)); assert.ok(!rayVehicles(undefined, 0, 1, 0, 1, 0, 0, 70, vout));
  assert.equal(typeof collision.rayVehicles, 'function');
});
