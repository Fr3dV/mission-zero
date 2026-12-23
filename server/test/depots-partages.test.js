// Camions des casernes partagés entre joueurs : arbitrage des emplacements (shared/jobs.js, createDepotBoard) et messages
// depot_take / depot / depot_no du serveur, joués par deux vrais clients. Horloge pilotée : tickDepots est appelé à la main.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as jobs from '../../shared/jobs.js';
import { boot, join, place, sendState, quit } from '../testkit.js';
import { encodeState, decodeState } from '../../shared/protocol.js';

const slotsOf = (city) => jobs.DEPOT_SLOTS_BY_CITY[city];
const FPT = [...slotsOf('paris').values()].find((s) => s.typeId === 'pompier_fpt'); // premier camion de pompiers de Paris
const VSAV = slotsOf('paris').get(FPT.id.replace(/#\d+$/, '#0'));
/** Le joueur monte dans le véhicule de l'emplacement : état réseau au volant, juste à côté de la place. */
const climb = (app, c, s, dx = 3) => place(app, c, s.x + dx, s.z, { car: s.typeId, speed: 0 });
const take = (c, s) => c.send('depot_take', { s: s.id });
const none = async (c, type) => { await c.sync(); return !c.msgs.some((m) => m.t === type); };

test('emplacements : identifiants uniques, dépôts réels des deux villes, un modèle de service par place', () => {
  for (const city of ['paris', 'toulouse']) {
    const all = [...slotsOf(city).values()];
    assert.ok(all.length >= 12, `${city} : ${all.length}`);
    assert.equal(new Set(all.map((s) => s.id)).size, all.length);
    for (const s of all) { assert.match(s.id, /^[a-z0-9_]+#\d$/); assert.ok(s.id.length <= 48); assert.ok(jobs.serviceOf(s.typeId), s.id); assert.ok(Number.isFinite(s.x) && Number.isFinite(s.z)); }
  }
  assert.equal(VSAV.typeId, 'pompier_vsav');
});

test('arbitre : premier servi, refus clairs, retour selon ce que devient le véhicule', () => {
  const b = jobs.createDepotBoard(slotsOf('paris')), at = { x: FPT.x, z: FPT.z }, far = { x: FPT.x + 400, z: FPT.z };
  const ask = (over = {}) => b.take(over.id ?? FPT.id, { by: 'a', pos: at, typeId: 'pompier_fpt', now: 0, ...over });
  for (const id of ['inconnu#0', '__proto__', 'constructor', '', null, 42, {}]) assert.equal(b.take(id, { by: 'a', pos: at, typeId: 'pompier_fpt', now: 0 }).code, 'unknown');
  assert.equal(ask({ pos: null }).code, 'no_pos');
  assert.equal(ask({ pos: { x: NaN, z: 0 } }).code, 'no_pos');
  assert.equal(ask({ typeId: null }).code, 'no_vehicle');
  assert.equal(ask({ typeId: 'citadine' }).code, 'no_vehicle');
  assert.equal(ask({ pos: far }).code, 'too_far');
  assert.equal(b.size, 0);
  assert.deepEqual(ask(), { ok: true, changed: true });
  assert.deepEqual(ask(), { ok: true, changed: false }, 'déjà à lui');
  assert.deepEqual([ask({ by: 'b' }).code, ask({ by: 'b' }).by], ['taken', 'a']);
  assert.deepEqual(b.list(), [[FPT.id, 'a']]);
  // conduit loin du dépôt : regarni au bout de 3 min, pas avant
  const who = (w) => () => w;
  const driven = { ...far, typeId: 'pompier_fpt' };
  assert.deepEqual(b.tick(jobs.DEPOT_KEEP_FAR_MS - 1, who(driven)), []);
  assert.deepEqual(b.tick(jobs.DEPOT_KEEP_FAR_MS, who(driven)), [FPT.id]);
  assert.equal(b.size, 0);
  // laissé loin : 1 min après la descente ; remonter dedans remet le délai à zéro
  ask({ now: 0 });
  b.tick(1000, who(driven));
  assert.deepEqual(b.tick(2000, who({ ...far, typeId: null })), []);
  assert.deepEqual(b.tick(40000, who(driven)), []);
  assert.deepEqual(b.tick(50000, who({ ...far, typeId: null })), []);
  assert.deepEqual(b.tick(50000 + jobs.DEPOT_LEFT_FAR_MS - 1, who({ ...far, typeId: null })), []);
  assert.deepEqual(b.tick(50000 + jobs.DEPOT_LEFT_FAR_MS, who({ ...far, typeId: null })), [FPT.id]);
  // laissé devant le dépôt : 3 min ; la position du piéton ne compte pas
  ask({ now: 0 });
  b.tick(1000, who({ ...at, typeId: 'pompier_fpt' }));
  assert.deepEqual(b.tick(2000, who({ ...far, typeId: null })), []);
  assert.deepEqual(b.tick(2000 + jobs.DEPOT_LEFT_FAR_MS, who({ ...far, typeId: null })), []);
  assert.deepEqual(b.tick(2000 + jobs.DEPOT_LEFT_NEAR_MS, who({ ...far, typeId: null })), [FPT.id]);
  // joueur parti : 20 s ; revenu avant : il garde sa prise
  ask({ now: 0 });
  assert.deepEqual(b.tick(1000, who(null)), []);
  assert.deepEqual(b.tick(15000, who(driven)), []);
  assert.deepEqual(b.tick(16000, who(null)), []);
  assert.deepEqual(b.tick(16000 + jobs.DEPOT_GONE_MS, who(null)), [FPT.id]);
  // il en prend un autre : le premier est tenu pour laissé, même si le second est du même modèle
  ask({ now: 0 });
  assert.equal(b.take(VSAV.id, { by: 'a', pos: at, typeId: 'pompier_vsav', now: 1000 }).changed, true);
  assert.deepEqual(b.tick(1000 + jobs.DEPOT_LEFT_NEAR_MS, who({ ...at, typeId: 'pompier_fpt' })), [FPT.id]);
});

test('deux clients : l’emplacement se vide chez l’autre, un arrivant reçoit l’état, puis il se regarnit pour tous', async () => {
  const app = await boot();
  try {
    const a = await join(app, { name: 'Alice' }), b = await join(app, { name: 'Bob' });
    assert.ok(a.welcome.feat.includes('depot'));
    assert.deepEqual(a.welcome.depots, []);
    await climb(app, a, FPT);
    take(a, FPT);
    assert.deepEqual(await b.next('depot'), { t: 'depot', s: FPT.id, by: a.welcome.id });
    assert.deepEqual(await a.next('depot'), { t: 'depot', s: FPT.id, by: a.welcome.id });
    const c = await join(app, { name: 'Carl' });
    assert.deepEqual(c.welcome.depots, [[FPT.id, a.welcome.id]]);
    // autre salle, autre ville : rien
    const d = await join(app, { name: 'Dina', room: 'ailleurs' }), e = await join(app, { name: 'Emma', city: 'toulouse' });
    assert.deepEqual([d.welcome.depots, e.welcome.depots], [[], []]);
    // déconnexion : 20 s, pas avant
    await quit(app, a);
    app.game.tickDepots();
    app.advance(19); app.game.tickDepots();
    assert.ok(await none(b, 'depot'));
    app.advance(2); app.game.tickDepots();
    assert.deepEqual(await b.next('depot'), { t: 'depot', s: FPT.id, by: null });
    assert.deepEqual(await c.next('depot'), { t: 'depot', s: FPT.id, by: null });
    assert.deepEqual((await join(app, { name: 'Fanny' })).welcome.depots, []);
  } finally { await app.close(); }
});

test('prise simultanée : un seul gagnant, l’autre reçoit un refus nominatif ; libéré, il peut le reprendre', async () => {
  const app = await boot();
  try {
    const a = await join(app, { name: 'Alice' }), b = await join(app, { name: 'Bob' });
    await climb(app, a, FPT, 3); await climb(app, b, FPT, -3);
    take(a, FPT); take(b, FPT);
    await a.sync(); await b.sync(); await a.sync();
    const no = [a, b].map((c) => c.msgs.filter((m) => m.t === 'depot_no')), yes = [a, b].map((c) => c.msgs.filter((m) => m.t === 'depot'));
    assert.equal(no[0].length + no[1].length, 1, 'un seul refus');
    assert.deepEqual([yes[0].length, yes[1].length], [1, 1], 'une seule annonce à la salle');
    const win = no[0].length ? b : a, lose = no[0].length ? a : b, refusal = no[0][0] || no[1][0];
    assert.deepEqual([yes[0][0].by, refusal.code, refusal.by, refusal.s], [win.welcome.id, 'taken', win.welcome.id, FPT.id]);
    // le gagnant descend loin : regarni une minute après, le perdant l'obtient
    a.msgs = []; b.msgs = [];
    await place(app, win, FPT.x + 400, FPT.z, { car: 'pompier_fpt' }); app.game.tickDepots();
    await place(app, win, FPT.x + 402, FPT.z); app.game.tickDepots();
    app.advance(61); app.game.tickDepots();
    assert.equal((await lose.next('depot')).by, null);
    take(lose, FPT);
    assert.equal((await win.next('depot', (m) => m.by)).by, lose.welcome.id);
  } finally { await app.close(); }
});

test('entrées bornées : inconnu, à pied, mauvais véhicule, trop loin, débit ; jamais de coupure ; demande répétée confirmée', async () => {
  const app = await boot();
  try {
    const a = await join(app, { name: 'Alice' }), b = await join(app, { name: 'Bob' });
    const code = async (s) => (await a.ask('depot_take', { s }, 'depot_no')).code;
    assert.equal(await code(FPT.id), 'no_pos');
    app.advance(5);
    await place(app, a, FPT.x, FPT.z);
    assert.equal(await code(FPT.id), 'no_vehicle', 'à pied');
    app.advance(5);
    await climb(app, a, VSAV);
    assert.equal(await code(FPT.id), 'no_vehicle', 'un autre modèle');
    app.advance(5);
    await place(app, a, FPT.x + 300, FPT.z, { car: 'pompier_fpt' });
    assert.equal(await code(FPT.id), 'too_far');
    app.advance(30);
    for (const bad of ['x'.repeat(500), '__proto__', 'constructor#0', null]) assert.equal(await code(bad), 'unknown');
    app.advance(30);
    assert.ok(await none(b, 'depot'), 'rien n’a été annoncé à la salle');
    await climb(app, a, FPT);
    take(a, FPT); await a.next('depot');
    take(a, FPT); assert.equal((await a.next('depot')).by, a.welcome.id);
    await b.next('depot'); assert.ok(await none(b, 'depot'), 'la confirmation ne va qu’au demandeur');
    for (let i = 0; i < 20; i++) take(a, FPT);
    await a.sync();
    assert.ok(a.msgs.some((m) => m.t === 'depot_no' && m.code === 'rate'));
    assert.equal(a.closed, null);
  } finally { await app.close(); }
});

test('capacité coupée : ni annonce ni strike ; le client ancien (qui n’envoie rien) reste compatible', async () => {
  const app = await boot({ featsOff: ['depot'] });
  try {
    const a = await join(app, { name: 'Alice' });
    assert.ok(!a.welcome.feat.includes('depot'));
    await climb(app, a, FPT);
    assert.equal((await a.ask('depot_take', { s: FPT.id }, 'error')).code, 'off');
  } finally { await app.close(); }
});

test('gyrophare : lumières seules (2) et sirène (1) relayées ; valeur inconnue ignorée', async () => {
  const st = (beacon, siren) => ({ x: 100, y: 0, z: 50, yaw: 0, speed: 0, mode: 'vehicle', anim: 'sit', vehicleType: 'pompier_fpt', vehicleColor: '#c8102e', beacon, siren });
  assert.deepEqual([encodeState(st(true, true))[9], encodeState(st(true, false))[9], encodeState(st(true))[9], encodeState(st(false, false)).length], [1, 2, 1, 9]);
  const app = await boot();
  try {
    const a = await join(app, { name: 'Alice' }), b = await join(app, { name: 'Bob' });
    const seen = async (raw) => {
      b.send('st', { s: raw }); await b.sync(); await a.sync();
      a.msgs = a.msgs.filter((m) => m.t !== 'snap'); app.game.tickSnapshots();
      const d = decodeState((await a.next('snap')).p.find((p) => p[0] === b.welcome.id), 1);
      return [d.beacon, d.siren];
    };
    assert.deepEqual(await seen(encodeState(st(true, true))), [true, true]);
    assert.deepEqual(await seen(encodeState(st(true, false))), [true, false]);
    assert.deepEqual(await seen(encodeState(st(false, false))), [false, false]);
    assert.deepEqual(await seen([...encodeState(st(false, false)), 7]), [false, false]);
    sendState(b, 100, 50); await b.sync();
  } finally { await app.close(); }
});

test('un joueur ne vide pas toutes les casernes : DEPOT_MAX_HELD emplacements au plus, une file entière reste permise', () => {
  const slots = slotsOf('paris'), b = jobs.createDepotBoard(slots);
  let ok = 0;
  const codes = new Set();
  for (const s of slots.values()) { const r = b.take(s.id, { by: 'p1', pos: { x: s.x, z: s.z }, typeId: s.typeId, now: 1000 }); if (r.ok) ok++; else codes.add(r.code); }
  assert.equal(ok, jobs.DEPOT_MAX_HELD);
  assert.deepEqual([...codes], ['too_many']);
  assert.ok(jobs.DEPOT_MAX_HELD >= 4, 'la plus longue file compte 4 véhicules');
  assert.equal(b.take([...slots.keys()][0], { by: 'p1', now: 1000 }).changed, false, 'déjà à lui : confirmé');
  const last = [...slots.values()].at(-1);
  assert.ok(b.take(last.id, { by: 'p2', pos: { x: last.x, z: last.z }, typeId: last.typeId, now: 1000 }).ok, 'les autres joueurs se servent');
});
