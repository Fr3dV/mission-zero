// Paroles de la rue (audio/street.js) : voix stable et accordée à la personne, repli en babil quand l'appareil n'a pas de
// voix, débit limité des phrases automatiques, réglages respectés, babil et musique sans WebAudio réel (graphe factice).
// node --test client/src/audio/street.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { VOICE_BY_ID } from '../../../shared/voices-script.js';
import { createStreetVoices, genderOf, babbleInto } from './street.js';

const ped = (g, age, id) => ({ id, group: { id, isObject3D: true, position: { x: 4, y: 0, z: 0 } }, look: { g: g === 'f' ? 1 : 0, age, name: 'p' + id } });
function bench(prefs = {}) {
  const hs = {}, played = [], log = [], bus = { on(k, f) { (hs[k] ||= []).push(f); }, off() {}, emit(k, e) { for (const f of hs[k] || []) f(e); } };
  const ctx = { bus, quality: 'high', camera: { position: { x: 0, y: 1.6, z: 0 }, matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } }, store: { me: { name: 'Zoé' } }, ui: { prefs, isOpen: () => false }, audio: {} };
  const s = createStreetVoices(ctx, { graph: () => null, play: (n, o) => played.push([n, o]), log });
  return { s, bus, played, log, ctx };
}

test('une personne garde toujours la même voix, du bon genre et du bon âge', () => {
  const { s } = bench(); const seen = new Set();
  for (let i = 0; i < 60; i++) {
    const p = ped(i % 2 ? 'f' : 'm', 14 + (i * 7) % 62, i + 1), v = s.voiceOf(p);
    assert.equal(VOICE_BY_ID[v].gender, i % 2 ? 'f' : 'm'); for (let k = 0; k < 3; k++) assert.equal(s.voiceOf(p), v);
    assert.equal(s.adopt(p, Object.keys(VOICE_BY_ID)[0]), v, 'une voix déjà donnée ne change plus'); seen.add(v);
  }
  assert.ok(seen.size >= 5, `${seen.size} voix différentes`);
  const q = ped('f', 40, 999); assert.equal(s.adopt(q, 'nadia'), 'nadia'); assert.equal(s.voiceOf(q), 'nadia');
});

test('sans voix d\'appareil : null et babil, sauf fallback: false ; rien ne casse sur une demande vide', () => {
  const { s, bus, played } = bench();
  assert.notEqual(s.player.state, 'ok');
  assert.equal(s.speak(ped('f', 30, 1), 'Bonjour !'), null); assert.equal(played.length, 1); assert.equal(played[0][0], 'babble');
  assert.equal(s.speak(ped('f', 30, 1), 'Bonjour !', { fallback: false }), null); assert.equal(played.length, 1);
  assert.equal(s.speak(null, 'x'), null); assert.equal(s.speak(ped('m', 30, 2), ''), null);
  bus.emit('voice:say', null); bus.emit('voice:say', { who: ped('m', 30, 3) }); bus.emit('voice:say', { who: { x: 1, y: 0, z: 2 }, text: 'Par ici !' }); assert.equal(played.length, 2);
  s.witness({ text: 'Bravo Zoé !', mood: 'happy', x: 1, y: 0, z: 1 }); s.witness({ mood: 'happy', x: 1, z: 1 }); assert.equal(played.length, 4);
  assert.equal(s.babble({ x: 0, z: 0 }), false); s.murmur(0, 0, 1); s.update(1); assert.equal(s.murmurLevel, 0);
});

test('genderOf : largeur d\'épaules du squelette', () => {
  const g = (x) => ({ traverse(f) { f({ isSkinnedMesh: true, skeleton: { bones: Array.from({ length: 12 }, () => ({ position: { x } })) } }); } });
  assert.equal(genderOf(g(0.156)), 'f'); assert.equal(genderOf(g(-0.178)), 'm'); assert.equal(genderOf(g(0)), ''); assert.equal(genderOf(null), '');
});

test('babbleInto : volume borné, tout s\'arrête à la fin prévue', () => {
  const par = () => { const v = []; return { value: 0, v, setValueAtTime(x, t) { v.push([x, t]); }, linearRampToValueAtTime(x, t) { v.push([x, t]); } }; };
  const envs = [], node = (o = {}) => ({ connect: (n) => n, ...o }); let osc;
  const ac = { currentTime: 0, createOscillator: () => (osc = node({ frequency: par(), start(t) { this.a = t; }, stop(t) { this.b = t; } })), createGain: () => { const n = node({ gain: par() }); envs.push(n); return n; }, createBiquadFilter: () => node({ frequency: par(), Q: {} }) };
  babbleInto(ac, node(), { t: 1, sec: 2, f0: 200, vol: 0.1 });
  assert.equal(osc.a, 1); assert.ok(Math.abs(osc.b - 3.05) < 1e-9);
  const g = envs[0].gain.v; assert.ok(g.length > 20); assert.ok(Math.max(...g.map((x) => x[0])) <= 0.12 + 1e-9); assert.ok(Math.max(...g.map((x) => x[1])) <= 3);
  for (const [f] of osc.frequency.v) assert.ok(f > 120 && f < 320);
});

test('un point qui se déplace garde sa voix ; loin de là, c\'est quelqu\'un d\'autre', () => {
  const { s } = bench(), first = s.voiceOf({ x: 10, y: 0, z: 5 }), seen = new Set();
  for (let x = 0; x < 200; x += 5) assert.equal(s.voiceOf({ x: 10 + x, y: 0, z: 5 }), first);
  for (let i = 1; i < 12; i++) seen.add(s.voiceOf({ x: i * 1000, y: 0, z: 5 }));
  assert.ok(seen.size > 2);
});
