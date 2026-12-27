// La rue discute (chatter.js) : règles pures (rôles, distribution, silences) et vie des groupes sur un banc factice
// (passants, horloge, lecteur de paroles simulés) : une conversation à la fois, tours dans l'ordre, coupures propres.
// node --test client/src/traffic/chatter.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    if (spec.startsWith('@shared/')) return next(new URL('../../../shared/' + spec.slice(8), ${JSON.stringify(import.meta.url)}).href, ctx);
    return next(spec, ctx);
  }`));
const { roleFits, castRoles, nextGap, sceneList, createChatter } = await import('./chatter.js');
const { TALKS, VOICES, talkTurns, talkSeconds, TALK_BY_ID } = await import('../../../shared/voices-script.js');

test('roleFits : même genre, tranche d\'âge voisine ; un enfant ne parle qu\'avec une voix d\'enfant', () => {
  for (const v of VOICES) for (const age of [14, 24, 40, 72]) assert.equal(roleFits(v.id, { gender: v.gender === 'f' ? 'm' : 'f', age }), false);
  const of = (g, gr) => VOICES.find((v) => v.gender === g && v.group === gr);
  for (const g of ['f', 'm']) {
    const kid = of(g, 'enfant'), ad = of(g, 'adulte'), old = of(g, 'aine');
    if (kid) { assert.equal(roleFits(kid.id, { gender: g, age: 14 }), true); assert.equal(roleFits(kid.id, { gender: g, age: 40 }), false); }
    if (ad) { assert.equal(roleFits(ad.id, { gender: g, age: 40 }), true); assert.equal(roleFits(ad.id, { gender: g, age: 14 }), false); }
    if (old) { assert.equal(roleFits(old.id, { gender: g, age: 72 }), true); assert.equal(roleFits(old.id, { gender: g, age: 24 }), false); }
  }
  assert.equal(roleFits('personne', { gender: 'f', age: 30 }), false);
});

test('castRoles : chaque rôle à une personne différente ; le serveur ne tient que le rôle de service', () => {
  const crowd = []; for (const gender of ['f', 'm']) for (const age of [14, 24, 40, 72]) crowd.push({ gender, age });
  let two = 0;
  for (const t of TALKS) {
    const r = castRoles(t, t.staff ? [...crowd, { gender: 'f', age: 44, staff: true }, { gender: 'm', age: 44, staff: true }] : crowd);
    if (!r) continue;
    const idx = Object.values(r); assert.equal(new Set(idx).size, idx.length, t.id); assert.equal(idx.length, Object.keys(t.cast).length);
    if (idx.length > 1) two++;
    if (t.staff) { assert.ok(r[t.staff] >= crowd.length, t.id); assert.equal(castRoles(t, crowd), null); }
  }
  assert.ok(two > 100, `${two} conversations à plusieurs distribuables`);
});

test('nextGap : 10 à 20 s entre deux départs dans une rue de jour, bien plus la nuit et sous la pluie', () => {
  for (const r of [0, 0.5, 0.999]) {
    const day = nextGap({}, () => r); assert.ok(day + 9 >= 10 && day + 9 <= 20, `${day}`);
    assert.ok(nextGap({ night: true }, () => r) > 20); assert.ok(nextGap({ rain: true }, () => r) > 15);
  }
  assert.deepEqual(sceneList('phone'), ['telephone']); assert.ok(sceneList('seat').includes('terrasse'));
});

// ------------------------------------------------------------------ banc
function bench({ n = 24, state = 'ok', quality = 'high', night = false } = {}) {
  const store = new Map(); globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const hs = {}, bus = { on(k, f) { (hs[k] ||= []).push(f); }, emit(k, e) { for (const f of hs[k] || []) f(e); } };
  const ages = [34, 41, 70, 24, 38, 66, 29, 45];
  const peds = Array.from({ length: n }, (_, i) => ({ idx: i, active: true, mode: 0, x: -14 + (i % 8) * 4, z: 12 + Math.floor(i / 8) * 5, y: 0, gy: 0, yaw: 0, watchT: 0, dodgeT: 0, idle: false, jog: false, onRoad: false, stage: 0, free: 1, fi: 0, fk: 0, fdir: 1, h: 0, side: 1, cur: 1.3, speed: 1.3, yOff: 0,
    group: { position: { x: 0, y: 0, z: 0 }, rotation: { y: 0 } }, ch: { look: { g: i % 2, age: ages[i % 8] }, bones: null, setState() {} } }));
  for (const p of peds) { p.ch.group = p.group; p.group.position = { get x() { return p.x; }, get y() { return p.y; }, get z() { return p.z; } }; }
  const log = [], live = [];
  const player = { state, range: 32, busy: false, level: () => 0.5, stop(h) { const i = live.indexOf(h); if (i >= 0) { live.splice(i, 1); h.o.onend?.('stop', true); } player.busy = live.length > 0; } };
  const street = { player, voiceOf: () => 'nadia', adopt() {}, babble() { log.push('babil'); }, murmur() {},
    speak(who, text, o) { const h = { who, text, o, t: 1.5 }; assert.equal(live.length, 0, 'deux voix en même temps'); live.push(h); player.busy = true; log.push(text); o.onstart?.(); return h; } };
  const T = { ctx: { bus, store: { timeOfDay: night ? 23 : 15 }, quality, city: { id: 'paris' }, camera: { position: { x: 0, y: 1.6, z: 0 } }, env: { rain: 0 }, player: { mode: 'foot' }, world: {}, audio: { street }, traffic: {}, scene: { add() {}, remove() {} } },
    G: { onCarriageway: () => false }, peds, inView: () => true, now: 100, night, fx: 0, fy: 0, fz: 0, vF: 0, vdx: 0, vdz: 1 };
  const voices = { canSpeak: () => state !== 'muted', hushed: () => false, lines: () => -99 };
  const c = createChatter(T, voices), talks = [];
  bus.on('street:talk', (e) => talks.push([T.now, e.id]));
  const run = (sec) => { for (let i = 0; i < sec * 20; i++) { T.now += 0.05; for (const h of [...live]) if ((h.t -= 0.05) <= 0) { live.splice(live.indexOf(h), 1); player.busy = live.length > 0; h.o.onend?.('end', true); }
    c.update(0.05); for (const p of peds) if (p.mode === 4) { if ((p.watchT -= 0.05) <= 0) p.mode = 0; } else if (p.mode === 3) p.mode = 0; } };
  return { T, c, peds, run, talks, log, bus, live, player, store };
}

test('banc : des groupes se forment, une conversation à la fois, tours dans l\'ordre, aucune répétition, cadence tenue', () => {
  const b = bench();
  b.run(180);
  assert.ok(b.c.api.stats.groups >= 1); assert.ok(b.talks.length >= 5, `${b.talks.length} conversations en 180 s`);
  assert.equal(new Set(b.talks.map((x) => x[1])).size, b.talks.length, 'répétition');
  // les répliques d'une conversation sortent dans l'ordre du texte
  const id = b.talks[1][1], lines = talkTurns(TALK_BY_ID[id]).map((u) => u.clip.text), at = b.log.indexOf(lines[0]);
  assert.deepEqual(b.log.slice(at).filter((x) => x !== 'babil').slice(0, lines.length), lines);
  // mémoire gardée d'une partie à l'autre
  assert.ok(JSON.parse(b.store.get('mz.talks')).t.length >= 1);
});

test('banc : une voiture qui fait s\'écarter un passant coupe la conversation et libère les autres', () => {
  const b = bench(); for (let i = 0; i < 200 && !b.live.length; i++) b.run(0.5);
  const g = b.c.api.groups.find((q) => q.on && b.c.api.talking && q.x === b.c.api.talking.x && q.z === b.c.api.talking.z); assert.ok(g);
  const ps = g.m.slice(0, g.n).map((m) => m.p); ps[0].mode = 0; ps[0].dodgeT = 1;
  b.run(0.1);
  assert.equal(b.live.length, 0, 'la voix se tait'); assert.equal(b.c.api.talking, null); assert.equal(g.on, false);
  b.run(1.5); for (const p of ps.slice(1)) assert.ok(p.mode !== 4 || b.c.api.groups.some((q) => q.on && q.m.some((m) => m.p === p)), 'personne ne reste figé');
});

test('banc : une chute disperse les groupes proches ; le réglage coupé ne laisse rien parler', () => {
  const b = bench(); b.run(12); assert.ok(b.c.api.groups.some((g) => g.on));
  b.bus.emit('pedestrian:hit', { severity: 'knockdown', x: 0, z: 15 });
  assert.equal(b.c.api.groups.some((g) => g.on), false); assert.equal(b.live.length, 0);
  const m = bench({ state: 'muted' }); m.run(60); assert.equal(m.talks.length, 0); assert.equal(m.log.length, 0);
});

test('banc : deux personnes de même voix en reçoivent deux différentes, du bon genre', () => {
  let n = 0;
  for (let k = 0; k < 20 && n < 6; k++) {                                       // un banc seul donne de 0 à 5 dialogues, le reste en appels
    const b = bench(), by = {}, speak = b.T.ctx.audio.street.speak;            // le banc donne « nadia » à tout le monde
    b.T.ctx.audio.street.speak = (who, text, o) => {
      const t = b.c.api.talking; if (t) { (by[t.id] ||= new Map()).set(who, o.voice); if (by[t.id].size > 1 && o.voice !== 'nadia') assert.equal(VOICES.find((v) => v.id === o.voice).gender, who.ch.look.g ? 'f' : 'm'); }
      return speak(who, text, o);
    };
    b.run(180);
    for (const m of Object.values(by)) if (m.size > 1) { n++; assert.equal(new Set(m.values()).size, m.size); }
  }
  assert.ok(n >= 6, `${n} conversations à plusieurs`);
});

test('banc : en courant, seulement des échanges assez courts pour être entendus', () => {
  const b = bench(); b.T.fz = 38; b.T.vF = 6; b.run(120);   // les groupes sont devant le joueur
  assert.ok(b.talks.length >= 1); for (const [, id] of b.talks) assert.ok(talkSeconds(TALK_BY_ID[id]) <= 58 / 6, id);
});

test('touristes de soixante ans : jamais tenus par un passant de trente ans', () => {
  for (const id of ['colette', 'firmin']) { const gender = VOICES.find((v) => v.id === id).gender; assert.equal(roleFits(id, { gender, age: 30 }), false); assert.equal(roleFits(id, { gender, age: 52 }), true); }
});
