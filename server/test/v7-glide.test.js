// Contrat v7, chantier V3 : classe de déplacement « plané » — règle d'équité côté serveur (mission, taxi, Chiche, distance, cavale).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, join, seedPlayer, sendState, place, drive, serverState } from '../testkit.js';
import * as jobs from '../../shared/jobs.js';
import { STARTING_MONEY } from '../../shared/catalog.js';
import { MISSIONS_BY_CITY } from '../../shared/missions.js';
import { LANDMARKS_BY_CITY } from '../../shared/landmarks.js';
import { ANIMS, GLIDE, AIM, AIMWALK, decodeState } from '../../shared/protocol.js';

const T0 = Date.UTC(2026, 0, 15, 11, 0, 0);
const PARIS = MISSIONS_BY_CITY.paris;
const M1 = PARIS.find((m) => m.level === 1 && m.type !== 'photo' && !m.anyOrder && !m.intro);
const SPOTS = jobs.SPOTS_BY_CITY.paris, O = SPOTS[0];
const lastStep = (m) => m.steps[m.steps.length - 1];
const dice = () => { const d = { q: [], rand: () => (d.q.length ? d.q.shift() : 0.5) }; return d; };
const GLIDING = { car: null, anim: 'glide', speed: 12 };
async function joinKnown(app, opts) {
  const s = seedPlayer(app.store, { name: opts.name, money: STARTING_MONEY });
  return join(app, { ...opts, token: s.token });
}
const saved = (app, c) => app.store.getPlayer(c.welcome.id);

test('protocole : ANIMS[11] = glide ; un pair plus ancien (table de 11 entrées) décode l’index 11 en idle', () => {
  assert.equal(ANIMS[11], 'glide');
  assert.equal(GLIDE, 11);
  assert.equal(ANIMS.length, 14);
  assert.deepEqual([ANIMS[AIM], ANIMS[AIMWALK], AIM, AIMWALK], ['aim', 'aimwalk', 12, 13]);
  const old = ANIMS.slice(0, 11);
  assert.equal(old[GLIDE] || 'idle', 'idle');
  assert.equal(decodeState([0, 0, 0, 0, 0, 0, GLIDE]).anim, 'glide');
});

test('visée : relayée à pied pendant une mission d’agent seulement ; ailleurs idle ou walk ; au volant jamais', async () => {
  const app = await boot({ at: T0 });
  try {
    const a = await joinKnown(app, { name: 'Alice' });
    const anims = async (car = null) => {
      const out = [];
      for (const anim of ['aim', 'aimwalk']) { sendState(a, 5, 0, { car, anim }); out.push((await serverState(app, a))[7]); }
      return out;
    };
    await place(app, a, 0, 0);
    assert.deepEqual(await anims(), [0, 1], 'hors mission');
    // mission ordinaire : toujours pas d’outil visible
    await place(app, a, M1.start.x, M1.start.z);
    a.send('mission_start', { id: M1.id }); await a.sync();
    sendState(a, M1.start.x, M1.start.z, { anim: 'aim' });
    assert.equal((await serverState(app, a))[7], 0, 'mission ordinaire');
    a.send('mission_abort', { id: M1.id }); await a.sync();
    const agent = PARIS.find((m) => m.type === 'agent' && m.level === 1);
    if (!agent) return; // données des missions d’agent pas encore livrées
    await place(app, a, agent.start.x, agent.start.z);
    a.send('mission_start', { id: agent.id }); await a.sync();
    const at = async (o) => { sendState(a, agent.start.x, agent.start.z, o); return (await serverState(app, a))[7]; };
    assert.deepEqual([await at({ anim: 'aim' }), await at({ anim: 'aimwalk' })], [AIM, AIMWALK], 'mission d’agent, à pied');
    assert.equal(await at({ anim: 'aim', car: 'citadine' }), 0, 'au volant');
    a.send('mission_abort', { id: agent.id }); await a.sync();
    assert.equal(await at({ anim: 'aim' }), 0, 'après la mission');
  } finally { await app.close(); }
});

test('plané : diffusé tel quel à pied, ramené à idle au volant ; le chemin plané ne compte ni dans la distance ni dans les kilomètres du jour', async () => {
  const app = await boot({ at: T0 });
  try {
    const a = await joinKnown(app, { name: 'Alice' });
    await place(app, a, 0, 0);
    sendState(a, 5, 0, { anim: 'glide', y: 80 });
    assert.deepEqual((await serverState(app, a)).slice(6, 8), [0, GLIDE]);
    sendState(a, 10, 0, { car: 'citadine', anim: 'glide' });
    assert.deepEqual((await serverState(app, a)).slice(6, 8), [1, 0], 'on ne plane pas au volant');
    // 600 m planés, jamais traités comme une téléportation (le crédit de déplacement est consommé normalement)
    await drive(app, a, 610, 0, GLIDING);
    assert.equal(Math.round((await serverState(app, a))[1]), 610);
    app.game.tickRents(); app.game.tickJournal(); await a.sync();
    const p = await saved(app, a);
    assert.ok((p.stats.distance || 0) <= 10, `distance après 600 m de plané : ${p.stats.distance}`);
    // 600 m à pied : comptés
    await drive(app, a, 1210, 0, { car: null });
    app.game.tickRents(); await a.sync();
    const d = (await saved(app, a)).stats.distance;
    assert.ok(d >= 600 && d <= 611, `distance après 600 m de marche : ${d}`);
  } finally { await app.close(); }
});

test('plané pendant une mission : gain de base et prime de première réussite versés, mais ni record personnel, ni record de salle, ni prime vedette ; air: true', async () => {
  const app = await boot({ at: T0 });
  try {
    const a = await join(app, { name: 'Alice' }), b = await join(app, { name: 'Bob' });
    const first = Math.floor(M1.reward * 0.25);
    await place(app, a, M1.start.x, M1.start.z);
    a.send('mission_start', { id: M1.id }); await a.sync();
    const t0 = app.clock.t;
    // tout le parcours en planant : le serveur ne mesure AUCUN chemin (trajet « infaisable » pour la règle des records)
    for (const s of M1.steps) await drive(app, a, s.x, s.z, GLIDING);
    app.clock.t = Math.max(app.clock.t, t0 + (M1.minDurationSec + 30) * 1000);
    b.msgs = [];
    const r = await a.ask('mission_complete', { id: M1.id }, 'mission_result');
    assert.deepEqual([r.ok, r.air, r.pb, r.rank, r.star, r.first, r.reward, r.roomBest], [true, true, false, 0, 0, first, M1.reward + first, null]);
    assert.equal((await a.next('profile')).delta, M1.reward + first);
    await b.sync();
    assert.equal(b.msgs.filter((m) => m.t === 'records').length, 0, 'aucun podium de salle');
    assert.equal(b.msgs.filter((m) => m.t === 'chat' && /Record de salle/.test(m.text)).length, 0);
    assert.equal(Object.keys((await saved(app, a)).best).length, 0, 'aucun record personnel');
    // un seul état plané suffit : la mission suivante, roulée normalement après lui, n'entre pas aux records non plus
    app.advance(M1.cooldownSec + 1);
    await place(app, a, M1.start.x, M1.start.z, { car: 'citadine' });
    a.send('mission_start', { id: M1.id }); await a.sync();
    const t1 = app.clock.t;
    sendState(a, M1.start.x + 3, M1.start.z, { anim: 'glide' }); await a.sync();
    for (const s of M1.steps) await drive(app, a, s.x, s.z);
    app.clock.t = Math.max(app.clock.t, t1 + (M1.minDurationSec + 30) * 1000);
    const r2 = await a.ask('mission_complete', { id: M1.id }, 'mission_result');
    assert.deepEqual([r2.ok, r2.air, r2.pb, r2.rank, r2.first, r2.reward], [true, true, false, 0, 0, M1.reward]);
    // … et sans plané, la même mission rend la main aux records (le drapeau ne survit pas à la mission)
    app.advance(M1.cooldownSec + 1);
    await place(app, a, M1.start.x, M1.start.z, { car: 'citadine' });
    a.send('mission_start', { id: M1.id }); await a.sync();
    const t2 = app.clock.t;
    for (const s of M1.steps) await drive(app, a, s.x, s.z);
    app.clock.t = Math.max(app.clock.t, t2 + (M1.minDurationSec + 30) * 1000);
    const r3 = await a.ask('mission_complete', { id: M1.id }, 'mission_result');
    assert.deepEqual([r3.ok, r3.air, r3.pb, r3.rank], [true, undefined, true, 1]);
    assert.ok(Math.hypot(a.pos.x - lastStep(M1).x, a.pos.z - lastStep(M1).z) < 1);
  } finally { await app.close(); }
});

test('plané pendant une course de taxi : le prix reste dû, le pourboire tombe à 0, air: true', async () => {
  const d = dice(), app = await boot({ at: T0, rand: d.rand, featsOff: ['sky'] });
  try {
    const c = await join(app, { name: 'Taxi' });
    for (const glide of [false, true]) {
      app.advance(600); // hors de la fenêtre de série
      await place(app, c, O.x, O.z, { car: 'citadine' });
      d.q = [0.1, 0.3];
      const job = await c.ask('job_start', { kind: 'taxi' }, 'job');
      if (glide) { sendState(c, O.x + 4, O.z, { anim: 'glide' }); await c.sync(); }
      await drive(app, c, job.to.x, job.to.z);
      app.advance(30);
      const res = await c.ask('job_done', { id: job.id, hits: 0 }, 'job_result');
      assert.deepEqual([res.ok, res.fare, res.air], [true, job.fare, glide ? true : undefined]);
      if (glide) assert.deepEqual([res.tip, res.total], [0, job.fare]); else assert.ok(res.tip > 0);
    }
  } finally { await app.close(); }
});

test('plané pendant la course d’un Chiche : forfait immédiat, l’autre gagne', async () => {
  const d = dice(), app = await boot({ at: T0, rand: d.rand });
  try {
    const lea = await joinKnown(app, { name: 'Léa' }), tom = await joinKnown(app, { name: 'Tom' });
    await place(app, lea, O.x, O.z, { car: 'citadine' });
    await place(app, tom, O.x + 50, O.z, { car: 'citadine' });
    const open = await lea.ask('dare', { stake: 500 }, 'dare');
    await tom.ask('dare_join', { id: open.id }, 'dare', (m) => m.players.length === 2);
    // inscriptions ouvertes : planer ne retire personne
    sendState(lea, O.x + 2, O.z, { anim: 'glide' }); await lea.sync();
    const run = await lea.ask('dare_go', {}, 'dare', (m) => m.phase === 'run');
    assert.equal(run.players.length, 2);
    app.advance(5); app.game.tickDares(); await lea.sync(); await tom.sync();
    tom.msgs = [];
    app.advance(1);
    sendState(lea, O.x + 8, O.z, { anim: 'glide' });
    const end = await tom.next('dare_end');
    assert.deepEqual([end.winner.name, end.pot, end.reason], ['Tom', 500, 'left']);
    assert.deepEqual([(await saved(app, lea)).money, (await saved(app, tom)).money], [STARTING_MONEY - 500, STARTING_MONEY + 500]);
  } finally { await app.close(); }
});

test('plané pendant une cavale : la fuite compte pour le joueur, mais ne prend pas le record de cavale de la SALLE', async () => {
  const app = await boot({ at: T0 });
  try {
    const a = await joinKnown(app, { name: 'Léa' }), b = await join(app, { name: 'Tom' });
    const mad = LANDMARKS_BY_CITY.paris.find((l) => l.id === 'madeleine') || { x: 0, z: 0 };
    for (const glide of [true, false]) {
      app.advance(700); // nouvelle poursuite, seaux remplis
      await place(app, a, mad.x + 70, mad.z, { car: 'citadine' });
      a.send('heat', { ev: 'wanted', k: 2 }); await a.sync();
      await drive(app, a, mad.x + 370, mad.z);
      if (glide) { sendState(a, mad.x + 372, mad.z, { anim: 'glide' }); await a.sync(); }
      app.advance(36); b.msgs = [];
      const p = await a.ask('heat', { ev: 'escape', k: 2, sec: 40, how: 'dist' }, 'profile');
      assert.equal(p.me.stats.escapes, glide ? 1 : 2, 'statistiques personnelles inchangées par le plané');
      await b.sync();
      const told = b.msgs.filter((m) => (m.t === 'chat' && /record de cavale/.test(m.text)) || (m.t === 'feed' && m.e.k === 'cavale')).length;
      assert.equal(told, glide ? 0 : 2, glide ? 'pas de record de salle après un plané' : 'record de salle sans plané');
    }
  } finally { await app.close(); }
});
