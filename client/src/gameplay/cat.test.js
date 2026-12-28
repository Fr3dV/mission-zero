// Tests du chat (cat.js) : maillage, robes, appuis des pattes, trajets. Lancer : node --test client/src/gameplay/cat.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BONES, COATS, G, GAIT, POSES, POSE_N, PERCH, buildCatGeometry, catField, catPath, coatOf, createCatKit, footCycle, leapAt, leapTime, strideOf, trunkR } from './cat.js';

test('maillage : un corps fermé, poids normés, budget de triangles tenu, détail lointain allégé', () => {
  for (const far of [false, true]) {
    const g = buildCatGeometry(far), n = g.position.length / 3, tri = g.index.length / 3;
    assert.ok(far ? tri < 2600 : tri > 2000 && tri < 5500, `${tri} triangles`);
    for (const a of [g.position, g.normal, g.skinWeight]) for (const v of a) assert.ok(Number.isFinite(v));
    for (let i = 0; i < n; i++) {
      let s = 0; for (let k = 0; k < 4; k++) { s += g.skinWeight[i * 4 + k]; assert.ok(g.skinIndex[i * 4 + k] < BONES); }
      assert.ok(Math.abs(s - 1) < 1e-4, 'poids');
    }
    // le corps (premiers sommets) : chaque arête est partagée par deux triangles
    const edges = new Map(), body = g.body;
    for (let i = 0; i < body; i++) assert.ok(Math.abs(catField(g.position[i * 3], g.position[i * 3 + 1], g.position[i * 3 + 2])) < 0.004, 'sommet sur la surface');
    for (let i = 0; i < g.index.length; i += 3) { if (g.index[i] >= body) continue; for (let k = 0; k < 3; k++) { const a = g.index[i + k], b = g.index[i + (k + 1) % 3], key = Math.min(a, b) * 65536 + Math.max(a, b); edges.set(key, (edges.get(key) || 0) + 1); } }
    const open = [...edges.values()].filter((v) => v % 2).length;
    assert.ok(body > 300 && open === 0, `corps fermé (${open} arêtes ouvertes, ${body} sommets)`);
  }
});

test('robes : stables pour un même événement, toutes tirées', () => {
  assert.equal(coatOf('ev3', 10, 20), coatOf('ev3', 10, 20));
  const seen = new Set(); for (let i = 0; i < 60; i++) seen.add(coatOf('ev' + i, i * 7, i));
  assert.deepEqual([...seen].sort(), [...COATS].sort());
});

/** Point le plus bas d'une patte (os b) dans le repère du monde. */
function paw(cat, b, v) {
  cat.group.updateMatrixWorld(true);
  return v.set(0, 0, 0).applyMatrix4(cat.bones[b].matrixWorld);
}
test('allures : la patte à l’appui ne glisse pas, aucune patte ne passe sous le sol', () => {
  const kit = createCatKit(THREE, {}), v = new THREE.Vector3();
  for (const [mode, sp] of [['trot', 1.5], ['marche', 0.55]]) {
    const cat = kit.make('roux'); cat.set(mode);
    const dt = 1 / 60, m = cat.near, pos = m.geometry.attributes.position; let z = 0, slide = 0, n = 0, low = 9;
    const last = {};
    for (let i = 0; i < 240; i++) {
      z -= sp * dt; cat.group.position.z = z; cat.step(dt, { v: sp });
      if (i < 60) continue;
      for (const [k, b] of [['fl', 18], ['fr', 21], ['hl', 25], ['hr', 29]]) {
        const ground = cat.cur[G[k + 'y']] < 0.0015 && cat.cur[G[k + 'p']] > -0.06 && cat.cur[G[k + 'p']] < 0.06; paw(cat, b, v);
        if (ground && last[k] !== undefined) { slide = Math.max(slide, Math.abs(v.z - last[k])); n++; }
        last[k] = ground ? v.z : undefined;
      }
      if (i % 6 === 0) for (let q = 0; q < pos.count; q += 3) { m.getVertexPosition(q, v); m.localToWorld(v); low = Math.min(low, v.y); }
    }
    assert.ok(n > 60 && slide < 0.009, `${mode} : glissement ${(slide * 1000).toFixed(1)} mm par image sur ${n} appuis`);
    assert.ok(low > -0.006, `${mode} : point le plus bas ${(low * 1000).toFixed(1)} mm`);
  }
  const f = {}; footCycle(0, 0.5, 0.3, f); assert.equal(f.z, -0.15); assert.equal(f.y, 0);
  assert.equal(new Set(Object.values(GAIT)).size, 4, 'quatre temps'); assert.ok(strideOf(1.5) > strideOf(0.4));
  for (const k in POSES) assert.equal(POSES[k].length, POSE_N);
  kit.dispose();
});

test('perché : les pattes sont sur la branche, le chat au-dessus d’elle et sous le houppier', () => {
  const kit = createCatKit(THREE, {}), cat = kit.make('pie'), v = new THREE.Vector3(), r = PERCH.radius(PERCH.r);
  for (let i = 0; i < 90; i++) cat.step(1 / 60, { surf: r });
  for (const b of [18, 21, 25, 29]) { paw(cat, b, v); const d = Math.hypot(v.x, v.y + r) - r; assert.ok(d > 0.01 && d < 0.06, `patte à ${(d * 1000).toFixed(0)} mm de l’écorce`); }
  assert.ok(PERCH.top(PERCH.r) + 0.5 < 5.6 && PERCH.r < 2 && trunkR(0) > trunkR(5));
});

const base = { ax: 1.08, ay: 4.7, az: 0, tx: 0, tz: 0, ty: 0.1, r: 0.2, bo: 0, go: 1.2, kx: 1.4, kz: 2.2, gy: 0, br: 0.05, top: (r) => 4.7 - Math.max(0, 1.08 - r) * 0.3 };
function follow(P, start) {
  const o = {}, prev = { ...start }, modes = []; let t = 0, up = false;
  for (; t < 25; t += 1 / 60) {
    catPath(t, P, o);
    assert.ok(Math.hypot(o.x - prev.x, o.y - prev.y, o.z - prev.z) < 0.09, `pas de saut (t=${t.toFixed(2)}, ${o.mode})`);
    if (prev.yaw !== undefined) assert.ok(Math.abs(Math.atan2(Math.sin(o.yaw - prev.yaw), Math.cos(o.yaw - prev.yaw))) < 0.2, `pas de volte-face (t=${t.toFixed(2)}, ${o.mode})`);
    assert.ok(o.y >= -1e-6 && o.y <= P.ay + 1e-6, 'jamais sous le sol');
    if (modes[modes.length - 1] !== o.mode) modes.push(o.mode);
    if (o.pitch > 1.5) up = true;
    prev.x = o.x; prev.y = o.y; prev.z = o.z; prev.yaw = o.yaw;
    if (o.end) break;
  }
  return { o, t, modes, up };
}
test('descente : branche, tronc (tête en haut, à reculons), trot, frottement, assis près de l’enfant', () => {
  const { o, t, modes, up } = follow(base, { x: base.ax, y: base.ay, z: base.az });
  assert.ok(o.end && t < 14 && up, `fin à ${t.toFixed(1)} s`);
  assert.deepEqual(modes, ['marche', 'tronc', 'recep', 'marche', 'trot', 'frotte', 'marche', 'assis']);
  const d = Math.hypot(o.x - base.kx, o.z - base.kz);
  assert.ok(d > 0.35 && d < 0.9, `assis à ${d.toFixed(2)} m`);
  const fx = -Math.sin(o.yaw), fz = -Math.cos(o.yaw);
  assert.ok((fx * (base.kx - o.x) + fz * (base.kz - o.z)) / d > 0.99, 'il regarde l’enfant');
});
test('depuis le sol (sorti de la nacelle) : pas de tronc', () => {
  const g = { x: 0.2, y: 0, z: 1, yaw: 0.4 }, { o, modes } = follow({ ...base, ground: g }, g);
  assert.ok(o.end && !modes.includes('tronc') && modes.includes('trot'));
});

test('saut : part et arrive pile, passe au-dessus du plus haut des deux points', () => {
  const a = { x: 0, y: 4, z: 0 }, b = { x: 1, y: 3.4, z: 1 }, o = {};
  leapAt(0, a, b, 0.3, o); assert.ok(Math.abs(o.y - 4) < 1e-9 && o.x === 0);
  let top = 0; for (let k = 0; k <= 1; k += 0.02) { leapAt(k, a, b, 0.3, o); top = Math.max(top, o.y); }
  leapAt(1, a, b, 0.3, o);
  assert.ok(Math.abs(o.y - 3.4) < 1e-9 && o.x === 1 && Math.abs(top - 4.3) < 0.01 && o.pitch < 0);
  assert.ok(leapTime(-3, 0.3) > leapTime(-0.5, 0.3));
});
