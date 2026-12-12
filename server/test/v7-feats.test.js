// Contrat v7, hygiène H-b : interrupteur par capacité (MZ_FEATS_OFF / createGame({ featsOff })) et garde du moteur des tracés.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, join, sendState, place, quit } from '../testkit.js';
import { featsWithout } from '../game.js';
import { FEATS, FEAT_OF, C } from '../../shared/protocol.js';

const T0 = Date.UTC(2026, 0, 15, 11, 0, 0);
const TRACK_OPS = [C.TRACK_NEW, C.TRACK_CP, C.TRACK_SAVE, C.TRACK_DROP, C.TRACK_GET, C.TRACK_RUN, C.TRACK_LIST, C.TRACK_DEL];

test('interrupteur : liste (tableau ou chaîne, espaces tolérés, noms inconnus ignorés) ; couper track retire aussi daily', () => {
  assert.deepEqual(featsWithout(''), FEATS);
  assert.deepEqual(featsWithout(undefined), FEATS);
  assert.deepEqual(featsWithout(' near , bidon,,constructor '), FEATS.filter((f) => f !== 'near'));
  assert.deepEqual(featsWithout(['track']), FEATS.filter((f) => f !== 'track' && f !== 'daily'));
  assert.deepEqual(featsWithout('daily'), FEATS.filter((f) => f !== 'daily'), 'daily seul : track reste');
  for (const op of ['invite', 'near', 'seen', ...TRACK_OPS]) assert.ok(Object.hasOwn(FEAT_OF, op), `FEAT_OF.${op}`);
});

test('interrupteur : sans option, welcome.feat = FEATS ; MZ_FEATS_OFF est lu à la création du jeu', async () => {
  let app = await boot({ at: T0 });
  try { const c = await join(app, { name: 'Alice' }); assert.deepEqual(c.welcome.feat, FEATS); assert.deepEqual(app.game.feats, FEATS); } finally { await app.close(); }
  process.env.MZ_FEATS_OFF = 'sky, photo';
  try {
    app = await boot({ at: T0 });
    const c = await join(app, { name: 'Alice' });
    assert.deepEqual(c.welcome.feat, FEATS.filter((f) => f !== 'sky' && f !== 'photo'));
  } finally { delete process.env.MZ_FEATS_OFF; await app.close(); }
});

test('interrupteur : capacité coupée => S.ERROR { code: off } sans strike (25 fois de suite) ; un type inconnu reste un strike (coupure au 21e)', async () => {
  const app = await boot({ at: T0, featsOff: ['near', 'roof'] });
  try {
    const c = await join(app, { name: 'Alice' });
    assert.ok(!c.welcome.feat.includes('near') && !c.welcome.feat.includes('roof') && c.welcome.feat.includes('track'));
    for (let i = 0; i < 25; i++) c.send(i % 3 === 0 ? 'invite' : i % 3 === 1 ? 'near' : 'seen', { code: 'ABCDEF', k: 'belv', id: 'bv_arc' });
    await c.sync();
    const errs = c.msgs.filter((m) => m.t === 'error');
    assert.equal(errs.length, 25);
    assert.ok(errs.every((e) => e.code === 'off' && e.text === 'Indisponible sur ce serveur.' && ['invite', 'near', 'seen'].includes(e.op)));
    assert.equal(c.closed, null, 'aucun strike : la connexion reste ouverte');
    // une capacité active n'est pas touchée : le moteur des tracés répond lui-même
    c.msgs = [];
    c.send('track_list', {}); await c.sync();
    assert.ok(!c.msgs.some((m) => m.t === 'error' && m.code === 'server'));
    // types inconnus (dont un nom du prototype) : strikes, coupure au 21e
    for (let i = 0; i < 21; i++) c.send(i === 0 ? 'constructor' : 'inconnu', {});
    assert.equal(await c.waitClose(), 4003);
  } finally { await app.close(); }
});

test('interrupteur : track coupé => ni track ni daily dans welcome.feat, tout track_* répond off, et PLUS AUCUN point d’entrée du moteur n’est appelé', async () => {
  for (const cut of [true, false]) {
    const app = await boot({ at: T0, featsOff: cut ? ['track'] : [] });
    try {
      const calls = { onState: 0, onWelcome: 0, onDetach: 0, tick: 0 };
      const eng = app.game.tracks;
      for (const k of Object.keys(calls)) { const orig = eng[k].bind(eng); eng[k] = (...a) => { calls[k]++; return orig(...a); }; }
      const c = await join(app, { name: 'Alice' });
      assert.equal(c.welcome.feat.includes('track'), !cut);
      assert.equal(c.welcome.feat.includes('daily'), !cut);
      await place(app, c, 10, 10, { car: 'citadine' });
      sendState(c, 20, 10, { car: 'citadine' }); await c.sync();
      app.game.tickTracks();
      c.msgs = [];
      for (const op of TRACK_OPS) c.send(op, { code: 'ABCDEF', name: 'Essai' });
      await c.sync();
      if (cut) {
        const errs = c.msgs.filter((m) => m.t === 'error');
        assert.deepEqual(errs.map((e) => [e.op, e.code]), TRACK_OPS.map((op) => [op, 'off']));
      }
      await quit(app, c);
      if (cut) assert.deepEqual(calls, { onState: 0, onWelcome: 0, onDetach: 0, tick: 0 });
      else { assert.ok(calls.onState >= 2 && calls.tick >= 1, JSON.stringify(calls)); assert.deepEqual([calls.onWelcome, calls.onDetach], [1, 1]); }
    } finally { await app.close(); }
  }
});

test('garde du moteur : un crochet qui lève ou dont la promesse est rejetée ne coupe ni le joueur ni le serveur', async () => {
  const logs = [];
  const app = await boot({ at: T0, log: (l) => logs.push(l) });
  try {
    const eng = app.game.tracks;
    eng.onState = async () => { throw new Error('moteur en panne'); };
    eng.tick = () => { throw new Error('tick en panne'); };
    const c = await join(app, { name: 'Alice' });
    await place(app, c, 10, 10);
    for (let i = 0; i < 30; i++) sendState(c, 10 + i, 10);
    app.game.tickTracks();
    await c.sync(); await new Promise((r) => setTimeout(r, 20));
    assert.equal(c.closed, null);
    assert.ok(logs.some((l) => /\[tracks state\].*moteur en panne/.test(l)) && logs.some((l) => /\[tracks tick\].*tick en panne/.test(l)));
    assert.ok(!c.msgs.some((m) => m.t === 'error'), 'un crochet en panne ne dit rien au joueur');
  } finally { await app.close(); }
});
