// Géométrie des personnages : budgets de triangles, sommets valides, raccord du cou, couleurs repeignables, gabarit de tête.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeLook } from './look.js';
import { buildBody, BONE, NB, bonePositions } from './body.js';
import { COL, NCOL, NECK_Y, REF, morph, neckRing } from './rig.js';

const looks = [];
for (let i = 0; i < 160; i++) looks.push(makeLook({ name: 'forme' + i, age: i % 8 === 0 ? 6 + (i % 7) : undefined, weather: i % 5 ? '' : 'rain' }));
for (const top of ['tshirt', 'shirt', 'pull', 'hoodie', 'blouson', 'veste', 'manteau', 'trench', 'doudoune', 'robe']) for (const bag of ['dos', 'bandouliere', 'tote']) looks.push(makeLook({ name: top + bag, outfit: { top, bag, scarf: true, shoes: 'bottines', glasses: 1, beard: 2 } }));
for (const hair of ['court', 'afro', 'rase', 'milong', 'long', 'chignon', 'queue', 'calvitie', 'chauve']) for (let cut = 0; cut < 4; cut++) for (const gender of ['m', 'f']) looks.push(makeLook({ name: hair + cut, gender, outfit: { hair, cut, beard: gender === 'm' ? 2 : 0, headphones: true, hat: 'none', glasses: 1 } }));

test('10 000 triangles au plus de près, 2 000 de loin ; attributs valides', () => {
  let near = 0, far = 0;
  for (const l of looks) for (const lod of [false, true]) {
    const b = buildBody(l, lod), t = b.index.length / 3, what = `${l.top} ${l.bag} ${l.hair}${l.cut} (${JSON.stringify(b.tris)})`;
    if (lod) far = Math.max(far, t); else near = Math.max(near, t);
    assert.ok(t <= (lod ? 2000 : 10000), `${t} triangles : ${what}`);
    assert.equal(b.position.length, b.count * 3); assert.equal(b.part.length, b.count);
    for (let i = 0; i < b.position.length; i++) if (!Number.isFinite(b.position[i]) || !Number.isFinite(b.normal[i])) assert.fail('coordonnée invalide : ' + what);
    for (let i = 0; i < b.uv.length; i++) if (!(b.uv[i] >= 0 && b.uv[i] <= 1)) assert.fail('uv hors atlas : ' + what);
    for (let i = 0; i < b.index.length; i++) if (b.index[i] >= b.count) assert.fail('indice : ' + what);
    for (let i = 0; i < b.count; i++) { if (b.part[i] >= NCOL) assert.fail('couleur : ' + what); if (b.skinIndex[i * 4] >= NB || b.skinIndex[i * 4 + 1] >= NB) assert.fail('os : ' + what); }
    // les missions d'agent repeignent ces couleurs en les cherchant à l'identique : jamais nuancées
    if (b.tone) for (let i = 0; i < b.count; i++) if (b.tone[i] !== 1 && [COL.BOTTOM, COL.HAT, COL.SHOE, COL.SOLE].includes(b.part[i])) assert.fail('nuance interdite : ' + what);
  }
  console.log('maximum : près', near, 'loin', far);
});
test('cou : l’anneau du raccord est émis à l’identique par la tête et par le corps', () => {
  for (const l of looks.slice(0, 60)) for (const lod of [false, true]) {
    const b = buildBody(l, lod), M = morph(l), r = neckRing(M, NECK_Y), seen = new Map();
    for (let i = 0; i < b.count; i++) {
      const x = b.position[i * 3], y = b.position[i * 3 + 1], z = b.position[i * 3 + 2];
      if (b.part[i] !== COL.SKIN || Math.abs(y - NECK_Y) > 1e-5 || Math.hypot(x, z - r.z) > r.rx + 0.004) continue;
      const k = Math.round(x * 1e4) + '|' + Math.round(z * 1e4), n = [b.normal[i * 3], b.normal[i * 3 + 1], b.normal[i * 3 + 2]].map((v) => Math.round(v * 1e3)).join();
      if (!seen.has(k)) seen.set(k, []); seen.get(k).push(n);
    }
    assert.equal(seen.size, lod ? 8 : 16);
    for (const v of seen.values()) { assert.ok(v.length >= 2, 'une moitié manque'); assert.equal(new Set(v).size, 1, 'normales différentes'); }
  }
});
test('gabarit : le crâne nu reste sous le casque, les os n’ont pas bougé', () => {
  for (const gender of ['m', 'f']) {
    const l = makeLook({ name: 'crane', gender, build: 1, outfit: { hair: 'chauve', hat: 'none', glasses: 0, beard: 0, headphones: false } }), b = buildBody(l, false), S = REF.skull;
    for (let i = 0; i < b.count; i++) if (b.position[i * 3 + 1] > 1.69 && b.skinIndex[i * 4] === BONE.HD) assert.ok(Math.hypot(b.position[i * 3] - S.x, b.position[i * 3 + 1] - S.y, b.position[i * 3 + 2] - S.z) < S.r + 0.004);
  }
  const p = bonePositions(makeLook({ name: 'os', gender: 'm', build: 0, age: 30 }));
  assert.deepEqual(p[BONE.HD], [0, 1.565, 0.004]); assert.deepEqual(p[BONE.AR], [0.178, 1.425, 0]); assert.deepEqual(p[BONE.LID], [0, 1.6782, -0.08]); assert.equal(p.length, NB); assert.ok(p[BONE.GR][1] < p[BONE.HR][1] - 0.08);
});
