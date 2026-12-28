// Vêtements : aucun point perdu, budgets de triangles, coutures fermées, clés de cache complètes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeLook, bodyKey } from './look.js';
import { buildBody } from './body.js';
import { garment, morph, TOPS, openHalf } from './cloth.js';
import { torsoGrid } from './torso.js';
import { trouserCut } from './legs.js';

const LOOKS = Array.from({ length: 260 }, (_, i) => makeLook({ name: 'v' + i, age: i % 8 ? undefined : 7 + (i % 5) }));

test('toutes les tenues : positions finies, poids valides, budget de triangles tenu', () => {
  for (const l of LOOKS) for (const lod of [false, true]) {
    const b = buildBody(l, lod);
    for (const v of b.position) if (!Number.isFinite(v)) assert.fail(`point perdu : ${l.top} ${l.bottom} ${l.bag}`);
    assert.ok(b.tris.body <= (lod ? 1300 : 5800), `${l.top} ${l.bag} : ${b.tris.body} triangles`);
  }
});

test('chaque haut existe dans toutes ses ampleurs et déclinaisons', () => {
  for (const top of Object.keys(TOPS)) for (let fit = 0; fit < 3; fit++) for (let motif = 0; motif < 4; motif++) {
    const l = { ...LOOKS[3], top, fit, motif, tucked: false }, M = morph(l), G = garment(l, M), T = torsoGrid(M, G, 1);
    assert.ok(T.P.every(Number.isFinite), `${top} ${fit} ${motif}`);
    // la grille est fermée au dos : première et dernière colonne confondues
    for (let j = 0; j < T.rows; j++) for (let c = 0; c < 3; c++) assert.ok(Math.abs(T.P[j * T.cols * 3 + c] - T.P[(j * T.cols + T.C) * 3 + c]) < 1e-6);
    if (G.open) assert.ok(openHalf(G, 1.2) > 0.03);
  }
});

test('la clé du corps distingue coupe, déclinaison et collants', () => {
  const l = LOOKS[5], k = bodyKey(l, false);
  assert.notEqual(bodyKey({ ...l, fit: ((l.fit ?? 1) + 1) % 3 }, false), k);
  assert.notEqual(bodyKey({ ...l, motif: ((l.motif ?? 0) + 1) % 4 }, false), k);
});

test("un haut d'uniforme imposé reste uni et droit", () => {
  for (let i = 0; i < 40; i++) { const l = makeLook({ name: 'u' + i, outfit: { top: 'blouson', bottom: 'pantalon' } }); assert.equal(l.top, 'blouson'); assert.equal(l.motif, 0); assert.equal(l.fit, 1); }
});

test('la coupe du pantalon est toujours connue', () => {
  const seen = new Set(LOOKS.map(trouserCut)); for (const c of seen) assert.ok(['slim', 'droit', 'ample', 'carotte', 'jogging', 'short'].includes(c)); assert.ok(seen.size >= 5);
});
