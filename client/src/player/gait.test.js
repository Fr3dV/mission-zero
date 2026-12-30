// Allures : le pied d'appui ne glisse pas et ne s'enfonce pas, les poses restent saines, l'arrêt garde les pieds plantés.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeLook } from './look.js';
import { bonePositions, BONE, NB, BONE_PARENT } from './rig.js';
import { POSES, PN, DX, DY, DZ, phaseRate } from './anim.js';
import { tuneGait, GESTURES, GESTURE_SLOT, lidCurve } from './gait.js';

function rig(name, o = {}) {
  const look = makeLook({ name, ...o }); look.gait.att = 'relax'; tuneGait(look);
  const bp = bonePositions(look), bones = bp.map((p, i) => { const b = new THREE.Bone(), q = BONE_PARENT[i]; b.position.set(...(q < 0 ? p : [p[0] - bp[q][0], p[1] - bp[q][1], p[2] - bp[q][2]])); return b; });
  bones.forEach((b, i) => { if (BONE_PARENT[i] >= 0) bones[BONE_PARENT[i]].add(b); });
  const P = new Float32Array(PN);
  return { look, g: look.gait, P, bones, apply() { for (let i = 0; i < NB; i++) bones[i].rotation.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); bones[0].position.set(P[DX], 0.94 + P[DY], P[DZ]); bones[0].updateMatrixWorld(true); for (const v of P) assert.ok(Number.isFinite(v)); } };
}
const SOLE = [[0, -0.077, 0.068], [0, -0.077, -0.1], [0, -0.075, -0.165]]; // talon, plante, pointe (repère de la cheville)
const at = (b, p) => b.localToWorld(new THREE.Vector3(...p));

test('marche et course : appui sans glissade ni enfoncement', () => {
  const worst = {};
  for (const [anim, speeds] of [['walk', [0.8, 1.4, 2.0, 2.6]], ['run', [3.2, 4.5, 6.4]]]) for (const v of speeds) for (const [n, o] of [['A', { gender: 'f', age: 25 }], ['B', { gender: 'm', age: 35 }], ['C', { age: 74 }], ['D', { age: 8 }]]) {
    const r = rig(n, o), N = 240, w = phaseRate(v, anim === 'run' ? 1 : 0, r.g.cadence), dt = Math.PI * 2 / w / N;
    let sink = 0, slip = 0, contact = 0, prev = null;
    for (let i = 0; i <= N; i++) {
      POSES[anim](r.P, i * dt, r.g, i / N * Math.PI * 2, v, {}); r.apply();
      const pts = SOLE.map((p) => at(r.bones[BONE.FTL], p)); pts.forEach((p) => { p.z -= v * i * dt; });
      const low = Math.min(...pts.map((p) => p.y)); sink = Math.min(sink, low);
      // le point le plus bas, s'il touche le sol à deux instants de suite, ne doit pas bouger
      if (prev && low < 0.0055) { const k = pts.findIndex((p) => p.y === low), d = Math.hypot(pts[k].x - prev[k].x, pts[k].z - prev[k].z); if (prev[k].y < 0.0055 && Math.abs(prev[k].y - pts[k].y) < 2e-4) { slip = Math.max(slip, d / dt / v); contact++; } }
      prev = pts;
    }
    assert.ok(contact > N * 0.12, `${anim} ${v} ${n} : le pied touche le sol (${contact})`);
    const k = anim + v; worst[k] = [Math.min(worst[k]?.[0] ?? 0, sink), Math.max(worst[k]?.[1] ?? 0, slip)];
  }
  if (process.env.GAIT) console.log(worst);
  for (const k in worst) { assert.ok(worst[k][0] > -0.02, `${k} : semelle à ${worst[k][0].toFixed(3)} m`); assert.ok(worst[k][1] < 0.15, `${k} : glissade ${worst[k][1].toFixed(2)} × la vitesse`); }
});

test('arrêt : pieds immobiles pendant tout le balancement et tous les gestes', () => {
  for (const age of [8, 30, 75]) {
    const r = rig('arret' + age, { age }), ref = {};
    for (let i = 0; i < 1600; i++) {
      const t = i * 0.05; r.g.force = Math.floor(t / GESTURE_SLOT + r.g.phase * 1.7) % GESTURES.length;
      POSES.idle(r.P, t, r.g, 0, 0, {}); r.apply();
      for (const b of [BONE.FTL, BONE.FTR]) { const p = at(r.bones[b], SOLE[1]); if (ref[b]) assert.ok(p.distanceTo(ref[b]) < 0.004, `pied déplacé de ${p.distanceTo(ref[b])}`); else ref[b] = p; assert.ok(Math.abs(p.y - 0.003) < 0.006); }
    }
  }
});

test('gestes : mains hors du corps, coudes pliés dans le bon sens', () => {
  const r = rig('gestes', { gender: 'm', age: 30 });
  for (let k = 0; k < GESTURES.length; k++) { r.g.force = k; for (let i = 0; i < 180; i++) { POSES.idle(r.P, i * 0.05, r.g, 0, 0, {}); r.apply(); assert.ok(r.P[BONE.FL * 3] > -0.05 && r.P[BONE.FR * 3] > -0.05 && r.P[BONE.FL * 3] < 2.7, GESTURES[k]); } }
  assert.equal(lidCurve(0), 0); assert.equal(lidCurve(0.07), 1); assert.ok(lidCurve(0.21) < 1e-9);
});

test('mains sur les bretelles : le poing reste sur la sangle, à l\'arrêt comme en marche', () => {
  let n = 0;
  for (let i = 0; i < 60; i++) {
    const r = rig('sac' + i, { age: [7, 11, 30, 50][i % 4], gender: i % 2 ? 'f' : 'm', build: (i % 5) / 2 - 1, outfit: { bag: 'dos', top: ['tshirt', 'hoodie', 'doudoune', 'manteau', 'veste', 'blouson'][i % 6] } });
    if (!r.g.hold) continue;
    n++;
    for (const [anim, v] of [['idle', 0], ['walk', 1.4]]) for (let k = 0; k < 8; k++) {
      POSES[anim](r.P, k * 0.4, r.g, k / 8 * Math.PI * 2, v, {}); r.apply();
      for (const s of [-1, 1]) {
        const S = r.g.grip.S, strap = at(r.bones[BONE.CH], [s * S[0], S[1] - 1.22, S[2]]), palm = at(r.bones[s < 0 ? BONE.HL : BONE.HR], [0, -0.075, 0]), d = strap.distanceTo(palm);
        assert.ok(d > 0.025 && d < 0.065, `${anim} ${r.look.top} ${r.look.age} ans : ${(d * 100).toFixed(1)} cm`);
      }
    }
  }
  assert.ok(n > 8, 'assez de porteurs de sac : ' + n);
});
