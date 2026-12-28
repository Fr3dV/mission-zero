// Dialogues parlés de la rue — test PUR : contrat, volumes, texte lisible par une voix de synthèse, propreté,
// choix sans redite (promenades simulées de dix minutes).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VOICES, VOICE_BY_ID, CLIPS, CLIP_BY_ID, TALKS, TALK_BY_ID, SOLOS, TEXT_MAX, TURN_MAX,
  clipSeconds, talkSeconds, talkTurns, talksFor, pickTalk, pickClip, createMemory, remember, whenTags, voiceFor, groupOf, speakable,
} from './voices-script.js';
import { LINES } from './lines.js';
import { VEHICLES } from './catalog.js';
import { CITY_IDS } from './cities.js';
import { hasProfanity } from '../server/chat-filter.js';

const TALK_SCENES = ['trottoir', 'terrasse', 'arret', 'marche', 'telephone'];
const REACTIONS = ['passe', 'court', 'plane', 'pompiers', 'ecoute', 'bouscule', 'pluie', 'nuit', 'cri'];
const MOODS = ['happy', 'angry', 'surprised', 'worried'];          // celles des bulles (speech.js) et du babil (audio)
const MOMENTS = [{ hour: 14 }, { hour: 14, rain: true }, { hour: 23 }, { hour: 23, rain: true }];
const plain = (s) => s.toLowerCase().replace(/œ/g, 'oe').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const words = (s) => plain(s).split(/[^a-z0-9]+/).filter(Boolean);
const rng = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

test('voix — 8 à 12 personnages complets, distincts', () => {
  assert.ok(VOICES.length >= 8 && VOICES.length <= 12);
  assert.equal(new Set(VOICES.map((v) => v.id)).size, VOICES.length);
  assert.equal(new Set(VOICES.map((v) => `${v.gender}/${v.pitch}/${v.rate}`)).size, VOICES.length);
  for (const v of VOICES) {
    assert.match(v.id, /^[a-z]+$/);
    assert.ok(['f', 'm'].includes(v.gender) && v.trait);
    assert.equal(v.group, groupOf(v.age), v.id);
    assert.ok(v.pitch >= 0.6 && v.pitch <= 1.6 && v.rate >= 0.85 && v.rate <= 1.15, v.id);
    assert.ok(CLIPS.filter((c) => c.voice === v.id).length >= 30, `${v.id} parle trop peu`);
  }
  for (const g of ['enfant', 'jeune', 'adulte', 'aine']) for (const s of ['f', 'm']) assert.ok(VOICES.some((v) => v.group === g && v.gender === s), `${g} ${s}`);
});

test('contrat — identifiants, scènes, humeurs, villes, conditions, distribution', () => {
  assert.equal(new Set(CLIPS.map((c) => c.id)).size, CLIPS.length);
  assert.equal(new Set(TALKS.map((t) => t.id)).size, TALKS.length);
  const scenes = [...TALK_SCENES, ...REACTIONS], WHEN = ['jour', 'nuit', 'pluie', 'sec'];
  for (const o of [...CLIPS, ...TALKS]) {
    assert.match(o.id, /^[a-z]+(-[a-z0-9]+)*$/, o.id);
    assert.ok(o.id.length <= 32, o.id);
    assert.ok(scenes.includes(o.scene), `${o.id} : scène ${o.scene}`);
    if ('city' in o) assert.ok(CITY_IDS.includes(o.city), o.id);
    if ('when' in o) {
      assert.ok(o.when.length && o.when.every((w) => WHEN.includes(w)), o.id);
      assert.ok(MOMENTS.some((m) => o.when.every((w) => whenTags(m).includes(w))), `${o.id} : conditions impossibles`);
    }
  }
  for (const c of CLIPS) { assert.ok(VOICE_BY_ID[c.voice], c.id); assert.ok(MOODS.includes(c.mood), c.id); }
  const used = new Set();
  for (const t of TALKS) {
    const voices = Object.values(t.cast);
    assert.equal(new Set(voices).size, voices.length, `${t.id} : deux rôles, même voix`);
    assert.deepEqual([...new Set(t.turns.map((u) => u.role))].sort(), Object.keys(t.cast).sort(), t.id);
    assert.ok(voices.length === 1 ? t.scene === 'telephone' : voices.length <= 3, t.id);
    assert.ok(t.turns.length >= 2 && t.turns.length <= 6, `${t.id} : ${t.turns.length} tours`);
    if (t.staff) assert.ok(t.cast[t.staff], t.id);
    t.turns.forEach((u, i) => {
      const c = CLIP_BY_ID[u.clip];
      assert.ok(c && c.voice === t.cast[u.role] && c.scene === t.scene && c.city === t.city, u.clip);
      assert.ok(!used.has(u.clip), u.clip); used.add(u.clip);
      if (t.scene !== 'telephone' && i) assert.notEqual(u.role, t.turns[i - 1].role, `${t.id} : se répond à soi-même`);
      if (t.scene === 'telephone' && i) assert.ok(u.wait >= 0.5 && u.wait <= 3, `${t.id} : silence de l'autre`);
    });
    assert.deepEqual(talkTurns(t).map((u) => u.clip.id), t.turns.map((u) => u.clip));
    if (t.after) { // l'épisode précédent est audible partout où l'est celui-ci
      const p = TALK_BY_ID[t.after];
      assert.ok(p && p.gag === t.gag && !p.when && (!p.city || p.city === t.city), `${t.id} : after`);
    }
  }
  assert.equal(used.size + SOLOS.length, CLIPS.length);
});

test('volumes — au moins 60 conversations, chaque ville et chaque scène servies', () => {
  assert.ok(TALKS.length >= 60);
  for (const city of CITY_IDS) {
    assert.ok(TALKS.filter((t) => t.city === city).length >= 25, city);
    for (const m of MOMENTS) {
      const now = whenTags(m);
      assert.ok(talksFor({ city, now, scene: 'trottoir' }).length >= 50, `${city} ${now}`);
      for (const [s, n] of [['telephone', 18], ['terrasse', 18], ['arret', 12], ['marche', 14]]) assert.ok(talksFor({ city, now, scene: s }).length >= n, `${city} ${now} ${s}`);
      for (const s of REACTIONS) for (const gender of ['f', 'm']) assert.ok(SOLOS.filter((c) => c.scene === s && VOICE_BY_ID[c.voice].gender === gender && (!c.city || c.city === city)).length >= 4, `${s} ${gender}`);
    }
  }
  const gags = {};
  for (const t of TALKS) if (t.gag) gags[t.gag] = (gags[t.gag] || 0) + 1;
  assert.ok(Object.values(gags).filter((n) => n >= 3).length >= 5, 'gags qui reviennent');
});

test('texte — court, parlé, sans doublon', () => {
  const seen = new Map();
  for (const c of CLIPS) {
    assert.ok(c.text.length <= TEXT_MAX && c.text.length >= 3, `${c.id} : ${c.text.length} caractères`);
    assert.ok(clipSeconds(c) <= TURN_MAX, `${c.id} : ${clipSeconds(c).toFixed(1)} s`);
    const k = plain(c.text);
    assert.ok(!seen.has(k), `${c.id} répète ${seen.get(k)} : « ${c.text} »`); seen.set(k, c.id);
  }
  for (const t of TALKS) assert.ok(talkSeconds(t) >= 2.5 && talkSeconds(t) <= 17, `${t.id} : ${talkSeconds(t).toFixed(1)} s`);
  for (const [, list] of Object.entries(LINES)) for (const s of list) assert.ok(!seen.has(plain(s)), `déjà dans lines.js : « ${s} »`);
});

test('texte — rien qu\'une voix de synthèse lise de travers', () => {
  const ENGLISH = ['ok', 'cool', 'week', 'job', 'fun', 'show', 'live', 'selfie', 'email', 'mail', 'shopping', 'parking', 'burger', 'coach', 'look', 'boss', 'smartphone', 'skate', 'jogging', 'brunch', 'wifi', 'gps', 'youpi'];
  for (const c of CLIPS) {
    const s = c.text;
    assert.ok(!/\d/.test(s), `${c.id} : chiffres, « ${s} »`);
    assert.ok(!/[«»"“”()[\]{}/*_&%€@#–—’‘]/.test(s), `${c.id} : signe, « ${s} »`);
    assert.ok(!/\p{Lu}{2}/u.test(s), `${c.id} : sigle ou capitales, « ${s} »`);
    assert.ok(/^\p{Lu}/u.test(s) && /[.!?]$/.test(s), `${c.id} : majuscule et point, « ${s} »`);
    assert.ok(!/(\p{L})\1\1/iu.test(s), `${c.id} : lettres étirées, « ${s} »`);
    assert.ok(!/[ ][!?:;]/.test(s) && !/[^\u00a0][!?:;]/.test(s), `${c.id} : espace insécable, « ${s} »`);
    for (const w of words(s)) {
      assert.ok(w.length === 1 || /[aeiouy]/.test(w) || w === 'qu', `${c.id} : « ${w} » sans voyelle`);
      assert.ok(!ENGLISH.includes(w), `${c.id} : « ${w} »`);
    }
  }
});

test('texte — contenu familial', () => {
  const BAN = ['putain', 'merde', 'con', 'cons', 'cul', 'bordel', 'chier', 'gueule', 'cretin', 'debile', 'abruti', 'idiot', 'idiote', 'imbecile', 'nul', 'nulle', 'bete', 'moche', 'gros lard', 'macarel', 'dieu', 'eglise', 'messe', 'mosquee', 'temple', 'priere', 'president', 'ministre', 'maire', 'vote', 'election', 'greve', 'manif', 'police', 'arme', 'mort', 'tuer', 'alcool', 'biere', 'vin', 'pastis', 'cigarette', 'scotch'];
  for (const c of CLIPS) {
    assert.equal(hasProfanity(c.text), false, c.id);
    const w = words(c.text);
    for (const b of BAN) assert.ok(!w.includes(b), `${c.id} : « ${b} »`);
  }
});

// Une oreille qui suit le joueur : une conversation, un silence de 2 à 6 s, une réplique isolée de temps en temps.
function walk({ city, moment, route, seed, minutes = 10 }) {
  const rand = rng(seed), mem = createMemory(), now = whenTags(moment), said = [], talks = [];
  let t = 0, n = 0;
  while (t < minutes * 60) {
    const k = pickTalk({ city, now, scene: route(t) }, mem, rand);
    assert.ok(k, `${city} ${now} : plus rien à dire`);
    remember(mem, k); talks.push(k.id); said.push(...talkTurns(k).map((u) => u.clip.text));
    t += talkSeconds(k) + 2 + 4 * rand();
    if (++n % 4 === 0) {
      const c = pickClip(['passe', 'ecoute', 'bouscule', 'court'][Math.floor(rand() * 4)], { city, now }, mem, rand);
      remember(mem, c); said.push(c.text); t += clipSeconds(c) + 2;
    }
  }
  return { said, talks };
}
test('promenade de dix minutes — aucune redite, dans les deux villes, par tous les temps', () => {
  const mixed = (t) => [['trottoir', 'telephone'], ['terrasse'], ['trottoir', 'telephone'], ['marche'], ['arret', 'trottoir']][Math.floor(t / 60) % 5];
  const street = () => ['trottoir', 'telephone'];                      // le pire cas : jamais de terrasse ni de marché
  let min = Infinity;
  for (const city of CITY_IDS) for (const moment of MOMENTS) for (const route of [mixed, street]) for (let seed = 1; seed <= 25; seed++) {
    const { said, talks } = walk({ city, moment, route, seed });
    assert.equal(new Set(talks).size, talks.length, `${city} ${whenTags(moment)} : conversation répétée`);
    assert.equal(new Set(said).size, said.length, `${city} ${whenTags(moment)} : phrase répétée`);
    min = Math.min(min, talks.length);
  }
  assert.ok(min >= 35, `${min} conversations en dix minutes`);
});

test('choix — ville, moment, épisodes dans l\'ordre, reprise des plus anciennes', () => {
  const rand = rng(7), mem = createMemory(), ctx = { city: 'toulouse', now: ['jour', 'sec'], scene: 'trottoir' }, pool = talksFor(ctx);
  assert.ok(pool.every((t) => t.city !== 'paris' && !(t.when || []).some((w) => w === 'nuit' || w === 'pluie')));
  const order = [];
  for (let i = 0; i < pool.length; i++) order.push(remember(mem, pickTalk(ctx, mem, rand)).id);
  assert.equal(new Set(order).size, pool.length, 'tout est entendu avant la première redite');
  for (const t of pool) if (t.after) assert.ok(order.indexOf(t.after) < order.indexOf(t.id), t.id);
  for (let i = 0; i < 60; i++) {
    const t = pickTalk(ctx, mem, rand);
    assert.ok(mem.talks.indexOf(t.id) < Math.ceil(mem.talks.length / 2) + 1, 'la reprise évite ce qui vient d\'être dit');
    remember(mem, t);
  }
  assert.equal(pickTalk({ city: 'paris', now: [], scene: 'plage' }, mem, rand), null);
  assert.ok(talksFor({ city: 'paris', now: ['jour', 'sec'], max: 1 }).every((t) => t.scene === 'telephone'));
  assert.ok(talksFor({ city: 'paris' }).every((t) => !t.when), 'sans moment connu : rien de conditionnel');
});

test('répliques isolées — genre et âge de qui parle', () => {
  const rand = rng(3), mem = createMemory(), ctx = { city: 'paris', now: ['jour', 'sec'] };
  for (const s of REACTIONS) for (const gender of ['f', 'm']) for (const age of [14, 25, 45, 70]) {
    if (s === 'nuit' || s === 'pluie') ctx.now = s === 'nuit' ? ['nuit', 'sec'] : ['jour', 'pluie'];
    const c = pickClip(s, { ...ctx, gender, age }, mem, rand);
    assert.ok(c && VOICE_BY_ID[c.voice].gender === gender, `${s} ${gender} ${age}`);
    remember(mem, c);
  }
  assert.equal(pickClip('inconnue', ctx, mem, rand), null);
});

test('voix d\'un passant — stable, du bon genre et du bon âge', () => {
  for (let seed = -20; seed < 200; seed += 7) for (const gender of ['f', 'm']) for (const age of [undefined, 13, 22, 40, 60, 61, 75]) {
    const id = voiceFor({ gender, age, seed }), v = VOICE_BY_ID[id];
    assert.equal(id, voiceFor({ gender, age, seed }));
    assert.equal(v.gender, gender);
    if (age) assert.equal(v.group, groupOf(age)); else assert.notEqual(v.group, 'enfant');
  }
  assert.ok(VOICE_BY_ID[voiceFor()]);
});

test('texte donné à la voix — répliques de lines.js, variables, sigles, pseudos', () => {
  for (const list of Object.values(LINES)) for (const raw of list) for (const v of VEHICLES) {
    const s = speakable(raw, { voiture: v.name, pseudo: 'Tom_42' });
    assert.ok(s && !/[{}\u00a0"_]|\bGT\b|\bPV\b/.test(s), `« ${s} »`);
  }
  assert.equal(speakable('Hé ! Ma {voiture} !', {}), null);
  assert.equal(speakable('Mais c\'est {pseudo} !', { pseudo: 'xX_Tom42_Xx' }), 'Mais c\'est xX Tom 42 Xx !');
  assert.equal(speakable('{pseudo} !', { pseudo: '***' }), 'champion !');
  assert.equal(speakable('Souriez, c\'est le PV !'), 'Souriez, c\'est le pévé !');
  for (const c of CLIPS) assert.equal(speakable(c.text), c.text.replace(/\u00a0/g, ' ').replace(/\.\.\./g, '…'));
});
