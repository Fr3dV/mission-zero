// Mains dans les poches : debout comme en marchant, la main posée reste sous le tissu de la poche ; sans poche, l'attitude redevient « relax ».
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeLook, bodyKey } from './look.js';
import { bonePositions, BONE_PARENT, NB } from './rig.js';
import { POSES, PN, DX, DY, DZ, phaseRate } from './anim.js';
import { tuneGait } from './gait.js';
import { garment, morph, pocketOf, pocketHand, clothNormal, torsoSkin } from './cloth.js';
import { MeshBuilder } from './mesh.js';
import { buildHands } from './hands.js';
import { buildPockets } from './torso.js';

const person = (o) => { const l = makeLook({ name: 'poches', attitude: 'pockets', ...o }); l.gait.att = l.attitude; tuneGait(l); return l; };
const part = (fn) => { const mb = new MeshBuilder(); fn(mb); return mb.finish(); };

/** Part des points de la main qui ressortent de la poche, et de combien (mm). */
function poke(look, anim) {
  const M = morph(look), G = garment(look, M), K = pocketOf(look), W = pocketHand(look), P = new Float32Array(PN), bp = bonePositions(look);
  const bones = bp.map((p, i) => { const b = new THREE.Bone(), q = BONE_PARENT[i]; b.position.set(...(q < 0 ? p : p.map((v, k) => v - bp[q][k]))); return b; });
  bones.forEach((b, i) => { if (BONE_PARENT[i] >= 0) bones[BONE_PARENT[i]].add(b); });
  const cloth = part((mb) => buildPockets(mb, M, G, K, { tile: 1, col: 1, skin: torsoSkin(M, K.pant ? null : G), v: () => 0, plain: 1 })), hand = part((mb) => buildHands(mb, M, 1));
  const posed = (b) => { const o = [], v = new THREE.Vector3(); for (let i = 0; i < b.count; i++) { const a = new THREE.Vector3(); for (let k = 0; k < 4; k++) { const w = b.skinWeight[i * 4 + k], q = b.skinIndex[i * 4 + k]; if (w) a.addScaledVector(v.set(b.position[i * 3] - bp[q][0], b.position[i * 3 + 1] - bp[q][1], b.position[i * 3 + 2] - bp[q][2]).applyMatrix4(bones[q].matrixWorld), w); } o.push(a); } return o; };
  let out = 0, n = 0, worst = 0; const N = [], ray = new THREE.Ray(), hit = new THREE.Vector3();
  clothNormal(M, G, K, (K.a[0] + K.b[0]) / 2 + (K.side ? 0.05 : 0), W.W[1], N);
  for (const t of [0.3, 5.1, 14, 23]) {
    POSES[anim](P, t, look.gait, anim === 'walk' ? t * phaseRate(1.4, 0, look.gait.cadence) : 0, anim === 'walk' ? 1.4 : 0, {});
    for (let i = 0; i < NB; i++) bones[i].rotation.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
    bones[0].position.set(P[DX], 0.94 + P[DY], P[DZ]); bones[0].updateMatrixWorld(true);
    const C = posed(cloth), H = posed(hand);
    for (const s of [1, -1]) {
      const d = new THREE.Vector3(s * N[0], 0, N[2]).transformDirection(bones[0].matrixWorld).negate();
      for (let i = 0; i < hand.count; i++) {
        if (hand.position[i * 3] * s < 0) continue;
        n++; ray.set(H[i], d); let best = 1; // du point vers le corps : s'il rencontre le tissu, il est dehors
        for (let k = 0; k < cloth.index.length; k += 3) { const [a, b, c] = [0, 1, 2].map((q) => cloth.index[k + q]); if (cloth.position[a * 3] * s < 0) continue; if (ray.intersectTriangle(C[a], C[b], C[c], false, hit)) best = Math.min(best, hit.distanceTo(H[i])); }
        if (best > 0.0005 && best < 0.03) { out++; worst = Math.max(worst, best * 1000); }
      }
    }
  }
  return [out / n, worst];
}

test('la main reste dans la poche, pour chaque haut, chaque carrure et chaque âge', () => {
  for (const top of ['tshirt', 'hoodie', 'blouson', 'doudoune', 'veste', 'manteau', 'trench']) for (const o of [{ gender: 'm', build: 0.8 }, { gender: 'f', build: -0.5 }, { gender: 'm', age: 9 }]) for (const anim of ['idle', 'walk']) {
    const l = person({ ...o, outfit: { top, bottom: 'jean', bag: 'none' } }), [share, mm] = poke(l, anim);
    assert.ok(share < 0.03 && mm < 22, `${top} ${JSON.stringify(o)} ${anim} : ${(share * 100).toFixed(1)} % des points dehors, ${mm.toFixed(0)} mm`);
  }
});
test('sans poche, bras relâchés ; le côté du sac reste dehors', () => {
  for (const outfit of [{ top: 'robe' }, { top: 'tshirt', bottom: 'jupe' }]) { const l = person({ gender: 'f', age: 30, outfit }); assert.equal(pocketOf(l), null); assert.equal(l.gait.att, 'relax'); }
  assert.deepEqual(pocketOf(person({ outfit: { top: 'veste', bag: 'tote' } })).hands, [1, 0]);
  const l = person({ outfit: { top: 'veste' } }); assert.notEqual(bodyKey(l, false), bodyKey({ ...l, attitude: 'relax' }, false));
});
