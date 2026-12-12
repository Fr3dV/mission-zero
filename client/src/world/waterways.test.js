// Tests purs de waterways.js (sans navigateur) : petits ponts sur chaussées jumelles, halage coupé par les rues,
// bordures de canal au-dessus d'une chaussée en trémie, ruisseaux aberrants écartés. Réseau routier factice (droites).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// '@shared/...' est résolu par l'import map du navigateur ; sous Node on le redirige vers shared/
const sharedURL = new URL('../../../shared/', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(
  `export function resolve(s, c, n) { return s.startsWith('@shared/') ? n(${JSON.stringify(sharedURL)} + s.slice(8), c) : n(s, c); }`), import.meta.url);
const { createWaterways, roadProbes, waterHalfWidth, STREAM_MAX_W } = await import('./waterways.js');
const { baseHeightAt } = await import('@shared/terrain.js');

const LEVEL_GAP = 2.2;
/** Réseau factice : routes droites { a:[x,z], b:[x,z], hw, sw, e, ped, tunnel }. */
function fakeNet(defs) {
  const roads = defs.map((d, i) => {
    const dx = d.b[0] - d.a[0], dz = d.b[1] - d.a[1], len = Math.hypot(dx, dz);
    return { ...d, _i: i, _hw: d.hw, _sw: d.sw || 0, _ped: !!d.ped, _len: len, _contA: -1, _contB: -1, _ele: d.e ? [d.e, d.e] : null, ux: dx / len, uz: dz / len, tunnel: !!d.tunnel };
  });
  const dist = (r, x, z) => { const t = Math.max(0, Math.min(r._len, (x - r.a[0]) * r.ux + (z - r.a[1]) * r.uz)); return Math.hypot(r.a[0] + r.ux * t - x, r.a[1] + r.uz * t - z); };
  const lvOk = (r, lv) => Math.abs((r.e || 0) - lv) <= LEVEL_GAP;
  return {
    roads,
    pointAt(r, s, off, out) { out.x = r.a[0] + r.ux * s + r.uz * off; out.z = r.a[1] + r.uz * s - r.ux * off; out.dx = r.ux; out.dz = r.uz; out.e = r.e || 0; return out; },
    roadAtPad(x, z, pad = 0, drivableOnly = false, lv = 0) {
      let best = null, bd = Infinity;
      for (const r of roads) { if (drivableOnly && r._ped) continue; const d = dist(r, x, z); if (d <= r._hw + pad && d < bd && lvOk(r, lv)) { bd = d; best = r; } }
      return best;
    },
    insideOther(x, z, pad, self, ex1 = -1, ex2 = -1, ped = false, lv = 0) {
      for (const r of roads) { if (r._i === self || r._i === ex1 || r._i === ex2 || (!ped && r._ped) || !lvOk(r, lv)) continue; if (dist(r, x, z) < r._hw + pad) return r._i; }
      return -1;
    },
    dist,
  };
}
function fakeCtx(waterways) {
  const boxes = [], calls = [];
  const THREE = { BufferGeometry: class { setAttribute() {} setIndex() {} }, BufferAttribute: class {}, Mesh: class { constructor() { this.name = ''; } } };
  const ctx = { THREE, scene: { add() {} }, collision: { addBox(b) { boxes.push(b); return b; } }, worldData: { waterways } };
  const bld = new Proxy({}, { get: (t, k) => (...a) => calls.push([k, a]) });
  const surf = { at: () => bld };
  const river = { waterMaterial: { clone: () => ({ color: { setHex() {} } }) }, waterUniforms: {} };
  return { ctx, boxes, calls, surf, river };
}

test('largeur : les ruisseaux sont plafonnés, pas les canaux ni les rivières', () => {
  assert.equal(waterHalfWidth({ kind: 'stream', width: 120 }), STREAM_MAX_W / 2);
  assert.equal(waterHalfWidth({ kind: 'stream', width: 3 }), 1.5);
  assert.equal(waterHalfWidth({ kind: 'river', width: 30 }), 15);
  assert.equal(waterHalfWidth({ kind: 'canal', width: 80 }), 20);
});

test('ruisseau qui longe une avenue ou passe sur une tranchée : écarté ; ruisseau qui croise une rue : gardé', () => {
  const net = fakeNet([
    { a: [200, -150], b: [200, 150], hw: 3 },                 // avenue le long du ruisseau « couvert »
    { a: [-300, 0], b: [-100, 0], hw: 3 },                    // rue qui croise un ruisseau
    { a: [500, -150], b: [500, 150], hw: 3, e: -5 },          // avenue en tranchée
  ]);
  const p = roadProbes(net);
  assert.equal(p.strayStream({ kind: 'stream', width: 120, points: [[203, -100], [203, 100]] }), true);
  assert.equal(p.strayStream({ kind: 'stream', width: 3, points: [[-200, -100], [-200, 100]] }), false);
  assert.equal(p.strayStream({ kind: 'stream', width: 3, points: [[490, -40], [510, 40]] }), true);
  assert.equal(p.strayStream({ kind: 'canal', width: 20, points: [[203, -100], [203, 100]] }), false); // les canaux ne sont jamais écartés
  const { ctx } = fakeCtx([{ name: 'Couvert', kind: 'stream', width: 120, points: [[203, -100], [203, 100]] }, { name: 'Vrai', kind: 'stream', width: 3, points: [[-200, -100], [-200, 100]] }]);
  const ww = createWaterways(ctx, net, {});
  assert.equal(ww.stat.ways, 1);
  assert.deepEqual(ww.stat.dropped.map((s) => s.split(' ')[0]), ['Couvert']);
  assert.equal(ww.isCanal(203, 0), false);
  assert.equal(ww.isCanal(-200, 0), true);
});

test('canal : parapets hors des chaussées jumelles, halage coupé, bordures ni sous -∞ ni au-dessus de la trémie', () => {
  const twins = [
    { a: [-60, 0], b: [60, 0], hw: 6, sw: 2 },             // chaussée aller sur le pont
    { a: [60, 8.87], b: [-60, 8.87], hw: 6, sw: 2 },       // chaussée retour, axe à 8,87 m
  ];
  const trench = { a: [-60, 60], b: [60, 60], hw: 7.5, e: -8.5 }; // rocade en tranchée sous un pont-canal
  const net = fakeNet([...twins, trench]);
  const { ctx, boxes, calls, surf, river } = fakeCtx([{ name: 'Canal', kind: 'canal', width: 10, points: [[0, -100], [0, 100]] }]);
  const ww = createWaterways(ctx, net, {});
  ww.build(surf, {}, river);
  assert.equal(ww.stat.bridges, 2);

  // parapets : aucun morceau dans une chaussée ; les deux parapets extérieurs sont là
  const par = boxes.filter((b) => b.tag === 'parapet');
  assert.ok(par.length >= 2);
  for (const b of par) {
    const c = Math.cos(b.rot), s = -Math.sin(b.rot);
    for (let t = -b.hw + 0.15; t <= b.hw - 0.15; t += 0.25) {
      const x = b.x + c * t, z = b.z + s * t;
      for (const r of net.roads.slice(0, 2)) assert.ok(net.dist(r, x, z) >= r._hw, `parapet dans la chaussée ${r._i} en (${x.toFixed(1)}, ${z.toFixed(1)})`);
    }
  }
  assert.ok(par.some((b) => Math.abs(b.z - -8.7) < 0.5), 'parapet extérieur côté aller');
  assert.ok(par.some((b) => Math.abs(b.z - (8.87 + 8.7)) < 0.5), 'parapet extérieur côté retour');

  // bordures 'berge' : bas fini (fond du lit), aucune au-dessus de la tranchée
  const berge = boxes.filter((b) => b.tag === 'berge');
  assert.ok(berge.length > 10);
  for (const b of berge) {
    assert.ok(Number.isFinite(b.bottom) && b.bottom > baseHeightAt(b.x, b.z) - 4, `bordure sans fond en (${b.x}, ${b.z})`);
    assert.ok(Math.abs(b.z - 60) > 7.5 + b.hw, `bordure au-dessus de la tranchée en z=${b.z.toFixed(1)}`);
  }

  // couronnement et halage (quads plats hors tablier) : jamais sur les chaussées ni les trottoirs du pont
  const flats = calls.filter(([k, a]) => k === 'flatQuad' && a[5] !== 0);
  assert.ok(flats.length > 10);
  for (const [, a] of flats) {
    const cx = (a[0][0] + a[1][0] + a[2][0] + a[3][0]) / 4, cz = (a[0][2] + a[1][2] + a[2][2] + a[3][2]) / 4;
    for (const r of net.roads.slice(0, 2)) assert.ok(net.dist(r, cx, cz) > r._hw, `halage sur la chaussée ${r._i} en (${cx.toFixed(1)}, ${cz.toFixed(1)})`);
    assert.ok(Math.abs(cz - 60) > 7.5, 'halage au-dessus de la tranchée');
  }
});
