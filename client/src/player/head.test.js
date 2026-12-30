// Tête, coiffures, couvre-chefs : budgets, casques sans cheveu qui perce, chapeaux jamais nuancés, visages distincts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeLook } from './look.js';
import { buildBody } from './body.js';
import { hairPiece } from './hair.js';
import { headKey, headShape } from './look-head.js';
import { extendPalette } from './palette.js';
import { facePoint, features, beardAt } from './head.js';
import { COL, REF } from './rig.js';

const FAMILIES = ['court', 'rase', 'afro', 'milong', 'long', 'chignon', 'queue', 'calvitie', 'chauve'];
const look = (o = {}, x = {}) => makeLook({ name: 'tete', gender: 'f', age: 30, ...x, outfit: { hat: 'none', beard: 0, glasses: 0, headphones: false, bag: 'none', scarf: false, ...o } });
const each = (fn) => { for (const hair of FAMILIES) for (let cut = 0; cut < 4; cut++) fn(hair, cut); };

test('36 coupes : aucune valeur folle, aucune normale nulle, budget de la tête tenu de près et de loin', () => {
  each((hair, cut) => { for (const lod of [false, true]) {
    const b = buildBody(look({ hair, cut }), lod), id = `${hair} ${cut} ${lod ? 'loin' : 'près'}`;
    for (const v of b.position) assert.ok(Number.isFinite(v), id);
    for (const i of new Set(b.index)) assert.ok(Math.hypot(b.normal[i * 3], b.normal[i * 3 + 1], b.normal[i * 3 + 2]) > 0.5, id + ' normale');
    assert.ok(b.tris.head <= (lod ? 700 : 4200), `${id} : ${b.tris.head} triangles`);
  } });
});

test('sous un casque, tout le relief de la coiffure tient dans la coque', () => {
  each((hair, cut) => { for (const q of [0, 1]) {
    const piece = hairPiece(look({ hair, cut, helmet: true }), q); if (!piece) continue;
    const p = piece.mb.p;
    for (let i = 0; i < p.length; i += 3) if (p[i + 1] > 1.69) assert.ok(Math.hypot(p[i], p[i + 1] - REF.skull.y, p[i + 2] - REF.skull.z) < 0.1135, `${hair} ${cut}`);
  } });
});

test('chapeaux : couleur unie (repeinte par les missions), présents avec toutes les coiffures', () => {
  for (const hat of ['bonnet', 'casquette']) each((hair, cut) => {
    const b = buildBody(look({ hair, cut, hat }), false); let n = 0;
    for (let i = 0; i < b.part.length; i++) if (b.part[i] === COL.HAT) { n++; if (b.tone) assert.equal(b.tone[i], 1); }
    assert.ok(n > 100, `${hat} ${hair} ${cut}`);
  });
});

test('visages : 4 formes × 3 nez × 3 sourires donnent des têtes toutes différentes, et autant de clés', () => {
  const seen = new Set(), keys = new Set();
  for (let face = 0; face < 4; face++) for (let nose = 0; nose < 3; nose++) for (let smile = 0; smile < 3; smile++) {
    const l = { ...look(), face, nose, smile }, F = features({ g: 1, kid: 0, old: 0, c: 0 }, l), P = [0, 0, 0];
    seen.add([[0, 1.64], [0.05, 1.58], [0.025, 1.6035], [0.05, 1.65], [0, 1.55]].map(([x, y]) => facePoint(F, x, y, 0, P).map((v) => v.toFixed(5)).join()).join(' '));
    keys.add(headKey(l, ''));
  }
  assert.equal(seen.size, 36); assert.equal(keys.size, 36);
});

test('la coiffure est la même pièce partagée d\'une personne à l\'autre', () => {
  const a = hairPiece(look({ hair: 'court', cut: 2 }), 1), l = look({ hair: 'court', cut: 2 }, { name: 'tete', build: 0.4 });
  assert.equal(hairPiece(l, 1), a);
});

test('formes de tête : quatre gabarits distincts, plus fins chez la femme', () => {
  const R = (face, g, kid) => { const [x, y, z] = headShape(face, g, kid); assert.ok([x, y, z].every((v) => v > 0.85 && v < 1.2), `${face} ${g} ${kid}`); return x / y; };
  for (const g of [0, 1]) assert.equal(new Set([0, 1, 2, 3].map((f) => R(f, g, 0).toFixed(4))).size, 4);
  assert.ok(R(1, 0, 0) > R(0, 0, 0) && R(0, 0, 0) > R(3, 0, 0), 'rond plus large que ovale, ovale plus large que fin');
  for (const f of [0, 1, 2, 3]) assert.ok(headShape(f, 1, 0)[0] < headShape(f, 0, 0)[0]);
  const c = makeLook({ name: 'petit', age: 7 }), a = makeLook({ name: 'grand', age: 30 }); assert.equal(c.shape.length, 3); assert.equal(a.shape.length, 3);
});

test('barbe de trois jours : pleine au menton, fondue sur la joue, absente du front et des lèvres hautes', () => {
  assert.ok(beardAt(0, 1.572) > 0.6); assert.ok(beardAt(0, 1.72) < 0.02); assert.ok(beardAt(0.045, 1.645) < 0.1);
  let prev = beardAt(0.045, 1.58), max = 0; for (let y = 1.581; y < 1.66; y += 0.001) { const v = beardAt(0.045, y); max = Math.max(max, Math.abs(v - prev)); prev = v; } assert.ok(max < 0.12, 'aucune marche : ' + max);
});

test('crâne rasé : jamais rose ni bleu, même sous une coloration ; la couleur garde un peu de peau', () => {
  for (const hair of ['#d6679c', '#4b7fd1', '#7a4fb0', '#c3262b']) for (const skin of ['#f0cdb4', '#6b3f28']) {
    const out = {}; extendPalette({ colors: { skin, hair, top: '#fff', shoes: '#fff' }, hair: 'rase', cut: 0, g: 0 }, (i, c) => { out[i] = c; });
    for (const i of [COL.HAIR, COL.HAIR2, COL.BROW]) { const n = parseInt(out[i].slice(1), 16), r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255; assert.ok(r >= g && g >= b, `${hair} sur ${skin} : ${out[i]}`); }
  }
});

test('de loin, la calotte rase fait tout le tour de la tête, sans fente au milieu du front', () => {
  for (let cut = 0; cut < 4; cut++) { const p = hairPiece(look({ hair: 'rase', cut }), 0).mb.p, A = [];
    for (let i = 0; i < p.length; i += 3) if (p[i + 1] > 1.7 && p[i + 1] < 1.75) A.push(Math.atan2(p[i], -p[i + 2]) * 57.2958); A.sort((a, b) => a - b);
    for (let i = 1; i < A.length; i++) assert.ok(A[i] - A[i - 1] < 45, `coupe ${cut} : trou de ${A[i - 1]} à ${A[i]}`); assert.ok(A.some((a) => Math.abs(a) < 1));
  }
});

test('budgets sur 400 passants au hasard : 10 000 triangles de près, 2 000 de loin', () => {
  let near = 0, far = 0; for (let i = 0; i < 400; i++) { const l = makeLook({ name: 'passant' + i }); near = Math.max(near, buildBody(l, false).index.length / 3); far = Math.max(far, buildBody(l, true).index.length / 3); }
  assert.ok(near <= 10000 && far <= 2000, `${near} / ${far}`); console.log('passants : près', near, 'loin', far);
});
