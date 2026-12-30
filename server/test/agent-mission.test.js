// Missions d'agent (Bureau des Bruits perdus), côté serveur : étapes vraiment parcourues, et rejouables aussitôt à gain réduit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, join, seedPlayer, sendState } from '../testkit.js';
import { MemoryStore } from '../store/memory.js';
import * as eco from '../../shared/economy.js';
import { ALL_MISSIONS, MISSIONS_BY_CITY } from '../../shared/missions.js';

const T0 = Date.UTC(2026, 0, 15, 11, 0, 0);
const AGENTS = ALL_MISSIONS.filter((m) => m.type === 'agent');
const session = () => ({ mission: null, job: null });
const veteran = () => { const p = eco.newProfile('p', 'Test', T0); p.stats.missionsDone = 40; return p; };
/** Reste `sec` secondes en (x, z), un état toutes les demi-secondes. */
const stay = (s, clock, x, z, sec) => { for (let i = 0; i <= sec * 2; i++) { eco.missionVisit(s, x, z, clock.t); clock.t += 500; } };
const play = (m, s, clock) => { for (const st of m.steps) { clock.t += 20_000; stay(s, clock, st.cp?.[0] ?? st.x, st.cp?.[1] ?? st.z, (st.holdSec || 0) + 1); } };

test('mission d’agent : payée quand chaque étape a été visitée dans l’ordre et tenue assez longtemps', () => {
  for (const m of AGENTS) {
    const p = veteran(), s = session(), c = { t: T0 }, last = m.steps[m.steps.length - 1];
    assert.ok(eco.missionStart(p, s, m.id, c.t, m.city).ok);
    play(m, s, c);
    const r = eco.missionComplete(p, s, m.id, c.t, m.city, { pos: last });
    assert.equal(r.ok, true, `${m.id} : ${r.text}`); assert.equal(r.base, m.reward); assert.ok(!r.encore);
  }
});

test('mission d’agent : jamais payée sans bouger, ni en sautant une étape, ni sans y rester', () => {
  for (const m of AGENTS) {
    const last = m.steps[m.steps.length - 1];
    const refuse = (walk, why) => {
      const p = veteran(), s = session(), c = { t: T0 }, money = p.money;
      eco.missionStart(p, s, m.id, c.t, m.city); walk(s, c); c.t += 600_000;
      const r = eco.missionComplete(p, s, m.id, c.t, m.city, { pos: last });
      assert.deepEqual([r.ok, r.code], [false, 'not_visited'], `${m.id} : ${why}`); assert.equal(p.money, money); assert.equal(s.mission, null);
    };
    refuse((s, c) => stay(s, c, m.start.x, m.start.z, 200), 'immobile au départ');
    refuse((s, c) => stay(s, c, last.x, last.z, 200), 'directement à la dernière étape');
    refuse((s, c) => { for (const st of m.steps) { c.t += 20_000; stay(s, c, st.x, st.z, 1); } }, 'passages éclair');
    refuse((s, c) => { for (const st of m.steps.slice().reverse()) stay(s, c, st.x, st.z, (st.holdSec || 0) + 1); }, 'à rebours');
  }
});

test('mission d’agent rejouée pendant son délai : un quart du gain, sans prime ni progression ; plein tarif après', () => {
  const m = AGENTS.find((x) => x.level === 1), last = m.steps[m.steps.length - 1], p = veteran(), s = session(), c = { t: T0 };
  const run = () => { assert.ok(eco.missionStart(p, s, m.id, c.t, m.city).ok); play(m, s, c); return eco.missionComplete(p, s, m.id, c.t, m.city, { pos: last }); };
  assert.equal(run().base, m.reward);
  const done = p.stats.missionsDone, at = p.cooldowns[m.id], money = p.money, r = run();
  assert.equal(r.ok, true); assert.equal(r.encore, true); assert.equal(r.reward, Math.floor(m.reward * eco.ENCORE_PAY)); assert.equal(p.money - money, r.reward);
  assert.deepEqual([r.first, r.star, r.pb, p.stats.missionsDone, p.cooldowns[m.id]], [0, 0, false, done, at]);
  c.t = at + m.cooldownSec * 1000 + 1;
  const full = run(); assert.ok(!full.encore); assert.ok(full.reward >= m.reward); assert.equal(p.stats.missionsDone, done + 1);
  // les autres missions, elles, attendent toujours
  const o = MISSIONS_BY_CITY[m.city].find((x) => x.type !== 'agent' && x.level === 1 && x.cooldownSec > 0); p.cooldowns[o.id] = c.t;
  assert.equal(eco.missionStart(p, s, o.id, c.t + 1000, m.city).code, 'cooldown');
});

test('serveur : un client qui annonce une mission d’agent sans la parcourir n’est pas payé ; celui qui la joue, si', async () => {
  const m = AGENTS.find((x) => x.level === 1 && x.city === 'paris'), store = new MemoryStore(), token = seedPlayer(store, { name: 'Agent', money: 100, done: 1 }).token;
  const app = await boot({ store, at: T0 });
  try {
    const a = await join(app, { name: 'Agent', token, city: 'paris' }), done = () => a.ask('mission_complete', { id: m.id, durationSec: 60 }, 'mission_result');
    sendState(a, m.start.x, m.start.z); a.send('mission_start', { id: m.id }); await a.sync(); app.advance(300_000 / 1000);
    let r = await done(); assert.deepEqual([r.ok, r.code], [false, 'not_visited']);
    a.send('mission_start', { id: m.id }); await a.sync();
    for (const st of m.steps) { app.advance(15); for (let i = 0; i <= (st.holdSec || 0); i++) { app.advance(1); sendState(a, st.x, st.z); await a.sync(); } }
    r = await done(); assert.equal(r.ok, true, r.reason); assert.ok(r.reward >= m.reward);
    await a.close();
  } finally { await app.close(); }
});
