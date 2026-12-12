// Contrat v7, chantier V1 : invitations — C.INVITE / S.INVITE / S.INVITED, C.NEAR / S.NEAR, hello.near (salle de l'invitant).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, join, sendState, place, quit, Client } from '../testkit.js';
import { MAX_PLAYERS_PER_ROOM } from '../../shared/protocol.js';
import { isCode } from '../../shared/tracks.js';

const T0 = Date.UTC(2026, 0, 15, 11, 0, 0);
/** join avec le champ near du hello. */
async function hello(app, { name, room = 'test', near, city, token }) {
  const c = new Client(app.wsUrl);
  await c.open();
  c.send('hello', { v: 1, name, room, near, city, token });
  c.welcome = await c.next('welcome');
  return c;
}

test('invitation : refusée sans position ; code de 6 caractères valable 30 min, réutilisé tant qu’il lui reste plus de 5 min ; seau de 3', async () => {
  const app = await boot({ at: T0 });
  try {
    const a = await join(app, { name: 'Alice', room: 'amis' });
    let e = await a.ask('invite', {}, 'error');
    assert.deepEqual([e.op, e.code], ['invite', 'no_pos']);
    await place(app, a, 120, -40, { y: 12 });
    const inv = await a.ask('invite', {}, 'invite');
    assert.ok(isCode(inv.code), inv.code);
    assert.deepEqual([inv.ttl, inv.to], [1800, undefined]);
    assert.equal(app.game.stats().invites, 1);
    app.advance(10);
    const again = await a.ask('invite', {}, 'invite');
    assert.deepEqual([again.code, again.ttl], [inv.code, 1790], 'même code, durée restante');
    e = await a.ask('invite', {}, 'error');
    assert.deepEqual([e.op, e.code], ['invite', 'rate'], '4e demande en rafale (le seau suit le compte)');
    app.advance(26 * 60); // il reste moins de 5 min : un code neuf remplace l'ancien
    const fresh = await a.ask('invite', {}, 'invite');
    assert.notEqual(fresh.code, inv.code);
    assert.deepEqual([fresh.ttl, app.game.stats().invites], [1800, 1], 'un seul code vivant par compte');
    // expiration : purgée au battement de cœur
    app.advance(31 * 60);
    app.game.tickHeartbeat();
    assert.equal(app.game.stats().invites, 0);
  } finally { await app.close(); }
});

test('hello.near : l’invité entre dans la salle (privée) de l’invitant quel que soit hello.room, et reçoit sa position ; code mort, autre ville, capacité coupée', async () => {
  const app = await boot({ at: T0 });
  try {
    const a = await join(app, { name: 'Alice', room: 'amis' });
    await place(app, a, 120.26, -40.04, { y: 12.34 });
    const { code } = await a.ask('invite', {}, 'invite');
    // code en minuscules, autre salle demandée : la salle de l'invitant prime
    const b = await hello(app, { name: 'Bob', room: 'ailleurs', near: code.toLowerCase() });
    assert.equal(b.welcome.room, 'amis');
    assert.deepEqual(b.welcome.near, { id: a.welcome.id, name: 'Alice', x: 120.3, z: -40, y: 12.3 });
    assert.equal(b.welcome.nearFail, undefined);
    assert.deepEqual(b.welcome.players.map((p) => p.name), ['Alice']);
    // code inconnu : chemin normal d'après hello.room ; aucune salle n'est créée à partir d'un code
    const c = await hello(app, { name: 'Chloé', room: 'ailleurs', near: 'ZZZZZZ' });
    assert.deepEqual([c.welcome.room, c.welcome.near, c.welcome.nearFail], ['ailleurs', null, 'gone']);
    const junk = await hello(app, { name: 'Dan', room: 'ailleurs', near: { code } });
    assert.deepEqual([junk.welcome.room, junk.welcome.near, junk.welcome.nearFail], ['ailleurs', null, 'gone']);
    // autre ville
    const t = await hello(app, { name: 'Théo', room: 'ailleurs', near: code, city: 'toulouse' });
    assert.deepEqual([t.welcome.city, t.welcome.room, t.welcome.near, t.welcome.nearFail], ['toulouse', 'ailleurs', null, 'city']);
    // sans near dans le hello : ni near ni nearFail dans l'accueil
    const plain = await join(app, { name: 'Eve', room: 'ailleurs' });
    assert.ok(!('near' in plain.welcome) && !('nearFail' in plain.welcome));
    // l'invitant change de salle (même compte, nouveau hello) : l'invitation meurt avec son départ
    await quit(app, a);
    assert.equal(app.game.stats().invites, 0);
    const late = await hello(app, { name: 'Fred', room: 'ailleurs', near: code });
    assert.deepEqual([late.welcome.room, late.welcome.near, late.welcome.nearFail], ['ailleurs', null, 'gone']);
  } finally { await app.close(); }
  // capacité coupée : hello.near est ignoré
  const off = await boot({ at: T0, featsOff: ['near'] });
  try {
    const c = await hello(off, { name: 'Bob', room: 'ailleurs', near: 'ABCDEF' });
    assert.ok(!('near' in c.welcome) && !('nearFail' in c.welcome));
    assert.equal(c.welcome.room, 'ailleurs');
  } finally { await off.close(); }
});

test('hello.near : salle de l’invitant pleine => nearFail full et salle d’après hello.room ; pseudo rendu unique dans la salle RETENUE', async () => {
  const app = await boot({ at: T0 });
  try {
    const a = await join(app, { name: 'Alice', room: 'amis' });
    await place(app, a, 10, 10);
    const { code } = await a.ask('invite', {}, 'invite');
    const twin = await hello(app, { name: 'Alice', room: 'ailleurs', near: code });
    assert.equal(twin.welcome.room, 'amis');
    assert.equal(twin.welcome.me.name, 'Alice2', 'unicité du pseudo contrôlée sur la salle de l’invitant');
    for (let i = 2; i < MAX_PLAYERS_PER_ROOM; i++) await join(app, { name: `J${i}`, room: 'amis' });
    assert.equal(app.game.stats().players.amis, MAX_PLAYERS_PER_ROOM);
    const late = await hello(app, { name: 'Zoé', room: 'ailleurs', near: code });
    assert.deepEqual([late.welcome.room, late.welcome.near, late.welcome.nearFail], ['ailleurs', null, 'full']);
  } finally { await app.close(); }
});

test('invitation ciblée : S.INVITED au joueur visé, une par cible et par 120 s, cible absente refusée', async () => {
  const app = await boot({ at: T0 });
  try {
    const a = await join(app, { name: 'Alice', room: 'amis' }), b = await join(app, { name: 'Bob', room: 'amis' }), c = await join(app, { name: 'Chloé', room: 'autre' });
    await place(app, a, 10, 10);
    const inv = await a.ask('invite', { to: b.welcome.id }, 'invite');
    assert.deepEqual([isCode(inv.code), inv.to], [true, b.welcome.id]);
    assert.deepEqual(await b.next('invited'), { t: 'invited', from: { id: a.welcome.id, name: 'Alice' }, code: inv.code });
    let e = await a.ask('invite', { to: b.welcome.id }, 'error');
    assert.deepEqual([e.op, e.code], ['invite', 'rate'], 'même cible avant 120 s');
    app.advance(60);
    e = await a.ask('invite', { to: c.welcome.id }, 'error');
    assert.equal(e.code, 'no_player', 'joueur d’une autre salle');
    e = await a.ask('invite', { to: a.welcome.id }, 'error');
    assert.equal(e.code, 'no_player', 'soi-même');
    e = await a.ask('invite', { to: 42 }, 'error');
    assert.equal(e.code, 'no_player');
    app.advance(61); b.msgs = [];
    const second = await a.ask('invite', { to: b.welcome.id }, 'invite');
    assert.equal(second.code, inv.code, 'même code tant qu’il vit');
    assert.equal((await b.next('invited')).code, inv.code);
    await c.sync();
    assert.equal(c.msgs.filter((m) => m.t === 'invited' || m.t === 'invite').length, 0);
  } finally { await app.close(); }
});

test('C.NEAR : position de l’auteur du code (même salle), other_room depuis une autre salle, gone pour un code mort ; personne n’est déplacé', async () => {
  const app = await boot({ at: T0 });
  try {
    const a = await join(app, { name: 'Alice', room: 'amis' }), b = await join(app, { name: 'Bob', room: 'amis' }), c = await join(app, { name: 'Chloé', room: 'autre' });
    await place(app, a, 10, 10, { y: 3 });
    const { code } = await a.ask('invite', { to: b.welcome.id }, 'invite');
    sendState(a, 14.04, 12, { y: 7.26 }); await a.sync();
    assert.deepEqual(await b.ask('near', { code }, 'near'), { t: 'near', ok: true, id: a.welcome.id, name: 'Alice', x: 14, z: 12, y: 7.3 });
    assert.deepEqual(await c.ask('near', { code }, 'near'), { t: 'near', ok: false, code: 'other_room' });
    assert.deepEqual(await b.ask('near', { code: 'ZZZZZZ' }, 'near'), { t: 'near', ok: false, code: 'gone' });
    assert.deepEqual(await b.ask('near', {}, 'near'), { t: 'near', ok: false, code: 'gone' });
    await quit(app, a);
    app.advance(40);
    assert.deepEqual(await b.ask('near', { code }, 'near'), { t: 'near', ok: false, code: 'gone' }, 'invitant parti');
  } finally { await app.close(); }
});
