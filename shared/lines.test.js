// Répliques des passants (contrat v7, V5-1) — test PUR : volumes, longueurs, propreté, vie privée.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LINES, LINE_MAX, LINE_KEYS } from './lines.js';
import { VEHICLES } from './catalog.js';
import { hasProfanity } from '../server/chat-filter.js';

const KEYS = ['dodge', 'near', 'drift', 'bank', 'air', 'prop', 'prop_terrasse', 'prop_lamp', 'jack', 'wanted', 'escape', 'bust', 'horn', 'luxury', 'wreck', 'hello_day', 'hello_night', 'legend', 'rain', 'glide', 'birds', 'worried', 'pagaille'];
const ALL = Object.entries(LINES).flatMap(([k, list]) => list.map((s) => [k, s]));
const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const words = (s) => plain(s).split(/[^a-z0-9]+/).filter(Boolean);
const LONGEST = VEHICLES.map((v) => v.name).sort((a, b) => b.length - a.length)[0];
const fill = (s) => s.replace('{voiture}', LONGEST).replace('{pseudo}', 'P'.repeat(16));

test('répliques — clés exactes du registre, volumes', () => {
  assert.equal(LINE_MAX, 28);
  assert.deepEqual([...LINE_KEYS].sort(), [...KEYS].sort());
  assert.deepEqual(LINE_KEYS, Object.keys(LINES));
  for (const k of KEYS) assert.ok(Array.isArray(LINES[k]) && LINES[k].length >= 4, `clé ${k} : au moins 4 répliques`);
  assert.ok(ALL.length >= 120, `${ALL.length} répliques (120 au moins)`);
});

test('répliques — longueurs avant et après substitution, une seule variable, aucun doublon', () => {
  const seen = new Set();
  for (const [k, s] of ALL) {
    assert.ok(typeof s === 'string' && s.trim() === s && s.length >= 3, `${k} : « ${s} »`);
    assert.ok(s.length <= LINE_MAX, `${k} : « ${s} » fait ${s.length} caractères`);
    const vars = s.match(/\{[^}]*\}/g) || [];
    assert.ok(vars.length <= 1, `${k} : « ${s} » a plus d'une variable`);
    for (const v of vars) assert.ok(v === '{voiture}' || v === '{pseudo}', `${k} : variable inconnue ${v}`);
    assert.ok(fill(s).length <= 40, `${k} : « ${fill(s)} » dépasse 40 caractères après substitution`);
    assert.ok(!seen.has(plain(s)), `réplique en double : « ${s} »`);
    seen.add(plain(s));
  }
});

test('répliques — propres : filtre du chat, liste de jurons du test, vie privée', () => {
  const SWEAR = ['putain', 'merde', 'con', 'cul', 'bordel', 'chier', 'gueule', 'cretin', 'debile', 'abruti', 'idiot', 'nul'];
  const PRIVATE = ['domicile', 'chez vous', 'chez toi', 'maison', 'adresse', 'habite'];
  for (const [k, s] of ALL) {
    assert.equal(hasProfanity(s), false, `${k} : « ${s} » refusé par le filtre`);
    assert.equal(hasProfanity(fill(s)), false, `${k} : « ${fill(s)} » refusé par le filtre`);
    const w = words(s);
    for (const bad of SWEAR) assert.ok(!w.includes(bad), `${k} : « ${s} » contient « ${bad} »`);
    for (const bad of PRIVATE) assert.ok(!plain(s).replace(/\s+/g, ' ').includes(bad), `${k} : « ${s} » contient « ${bad} »`);
  }
});

test('répliques — typographie française, apostrophe droite', () => {
  for (const [k, s] of ALL) {
    assert.ok(!/[ ][!?]/.test(s), `${k} : « ${s} » : espace sécable avant ! ou ?`);
    assert.ok(!/[^ ][!?]/.test(s.replace(/\.\.\./g, '')), `${k} : « ${s} » : ! ou ? sans espace insécable`);
    assert.ok(!/[’‘`]/.test(s), `${k} : « ${s} » : apostrophe typographique`);
  }
});

test('répliques — « worried » : bienveillantes, jamais moqueuses', () => {
  const MOCK = ['bien fait', 'nul', 'idiot', 'bravo', 'maladroit', 'rigol', 'haha', 'chauffard', 'tant pis', 'fallait'];
  for (const s of LINES.worried) {
    assert.ok(!s.includes('!'), `worried : « ${s} » : pas de point d'exclamation`);
    assert.ok(!s.includes('{'), `worried : « ${s} » : pas de variable`);
    for (const bad of MOCK) assert.ok(!plain(s).includes(bad), `worried : « ${s} » contient « ${bad} »`);
  }
});
