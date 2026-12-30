// Apparences : tirage stable, valeurs connues des autres modules, répartition voulue, tenues de service trouvables.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeLook, shapeKey, headKey, bodyKey } from './look.js';
import { skinDepth } from './look-tools.js';

const N = 3000, crowd = Array.from({ length: N }, () => makeLook({ weather: '' })), part = (f) => crowd.filter(f).length / N;
const SETS = {
  top: ['tshirt', 'shirt', 'pull', 'hoodie', 'blouson', 'veste', 'manteau', 'trench', 'doudoune', 'robe'], bottom: ['jean', 'pantalon', 'short', 'jupe', 'none'],
  shoes: ['baskets', 'bottines', 'derbies', 'talons'], hair: ['court', 'afro', 'rase', 'milong', 'long', 'chignon', 'queue', 'calvitie', 'chauve'],
  hat: ['none', 'bonnet', 'casquette'], bag: ['none', 'dos', 'bandouliere', 'tote'], glasses: [0, 1, 2], beard: [0, 1, 2, 3], cut: [0, 1, 2, 3], fit: [0, 1, 2], motif: [0, 1, 2, 3], eye: [0, 1, 2], smile: [0, 1, 2],
};

test('même nom : même personnage ; couleurs au format #rrggbb ; valeurs connues', () => {
  assert.deepEqual(makeLook({ name: 'Zoé', weather: '' }), makeLook({ name: 'Zoé', weather: '' }));
  for (const l of crowd) {
    for (const k in SETS) assert.ok(SETS[k].includes(l[k]), `${k} = ${l[k]}`);
    for (const k of ['skin', 'top', 'bottom', 'shoes', 'hair', 'bag', 'inner', 'sole', 'scarf', 'legs', 'hat', 'belt']) assert.match(l.colors[k], /^#[0-9a-f]{6}$/i, k);
    assert.ok(l.height >= 1.1 && l.height <= 1.95 && l.build >= -1 && l.build <= 1);
    assert.ok(!(l.hat !== 'none' && l.phones));
  }
});
test('options imposées respectées (tenue, couleur, peau, sexe, âge, couleurs)', () => {
  const l = makeLook({ name: 'a', color: '#123456', skin: '#5c3a24', gender: 'f', age: 9, outfit: { top: 'pull', bottom: 'jean', shoes: 'bottines', hair: 'queue', hat: 'none', bag: 'dos', beard: 0, glasses: 0, scarf: false, headphones: false }, colors: { hat: '#010203' } });
  assert.deepEqual([l.colors.top, l.colors.skin, l.g, l.age, l.top, l.bottom, l.shoes, l.hair, l.bag, l.glasses, l.scarf, l.phones, l.colors.hat], ['#123456', '#5c3a24', 1, 9, 'pull', 'jean', 'bottines', 'queue', 'dos', 0, false, false, '#010203']);
  assert.ok(l.height < 1.45);
});
test('répartition : lunettes rares, visages souriants, peu de têtes grises, jamais d’enfant dans la circulation', () => {
  assert.ok(part((l) => l.glasses === 1) < 0.16, 'lunettes de vue'); assert.ok(part((l) => l.glasses === 2) < 0.08, 'solaires');
  assert.ok(part((l) => l.smile > 0) > 0.6); assert.ok(part((l) => l.age > 60) < 0.18); assert.ok(part((l) => l.age < 14) === 0);
  assert.ok(part((l) => skinDepth(l.colors.skin) > 0.55) > 0.12);
  for (let i = 0; i < 400; i++) { const a = makeLook({ name: 'joueur' + i }).age; assert.ok(a >= 18 && a <= 60); }
});
test('les équipes de secours trouvent assez de graines (pantalon et casquette sombres)', () => {
  const DARK = ['#1c1e22', '#2c2f36', '#27364f', '#3c4048', '#14161a', '#1b2333'];
  for (const [svc, hat] of [['pompiers', 'none'], ['police', 'casquette']]) {
    let n = 0;
    for (let i = 0; i < 600; i++) { const l = makeLook({ name: `secours:${svc}:${i}`, color: '#1b2a4a', weather: '', outfit: { top: 'blouson', bottom: 'pantalon', shoes: 'bottines', hat, bag: 'none', scarf: false, glasses: 0, headphones: false } }); if (DARK.includes(l.colors.bottom) && (hat === 'none' || DARK.includes(l.colors.hat)) && !['afro', 'chignon', 'long'].includes(l.hair)) n++; }
    assert.ok(n >= 6, `${svc} : ${n}`);
  }
  assert.equal(makeLook({ name: 'nacelle:3' }).helmet, true); assert.equal(makeLook({ name: 'Zoé' }).helmet, false);
});
test('clés de cache : deux apparences de même clé diffèrent seulement par ce qui ne change pas la forme', () => {
  const a = crowd[0]; assert.equal(shapeKey(a, false), headKey(a, false) + '#' + bodyKey(a, false)); assert.notEqual(shapeKey(a, false), shapeKey(a, true));
});
