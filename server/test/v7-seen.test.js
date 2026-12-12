// Contrat v7, chantier V2 : belvédères — C.SEEN / S.SEEN, prime unique, profil (seen, compteurs), formes persistées.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, join, seedPlayer, sendState, place, quit } from '../testkit.js';
import { MemoryStore } from '../store/memory.js';
import * as eco from '../../shared/economy.js';
import { STARTING_MONEY } from '../../shared/catalog.js';

const T0 = Date.UTC(2026, 0, 15, 11, 0, 0);
const PARIS = eco.BELVEDERES_BY_CITY.paris, TLS = eco.BELVEDERES_BY_CITY.toulouse;
const ARC = PARIS.find((b) => b.id === 'bv_arc') || PARIS[0];

/** C.SEEN après remplissage du seau (2 d'affilée, puis un toutes les 5 s). */
async function see(app, c, id) { app.advance(6); return c.ask('seen', { k: 'belv', id }, 'seen'); }

test('belvédères : tables des deux villes présentes (shared-contenu), ids uniques, forme { id, h, x, z }', () => {
  assert.ok(PARIS.length >= 1 && TLS.length >= 1, 'BELVEDERES livrés par le lot shared-contenu');
  const ids = [...PARIS, ...TLS].map((b) => b.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const b of [...PARIS, ...TLS]) assert.ok(typeof b.id === 'string' && [b.h, b.x, b.z].every(Number.isFinite), b.id);
  assert.deepEqual([eco.BELV_REWARD, eco.SEEN_R, eco.SEEN_Y_SLACK], [300, 80, 8]);
});

test('seeBelvedere (pur) : inconnu, sans position, trop loin, trop bas, au volant, réussite unique, déjà vu', () => {
  const p = eco.newProfile('p1', 'Alice'), at = { x: ARC.x + 30, z: ARC.z - 20 };
  const ctx = (o) => ({ city: 'paris', pos: at, y: ARC.h, foot: true, ...o });
  assert.deepEqual((({ ok, code, reward, n, total }) => [ok, code, reward, n, total])(eco.seeBelvedere(p, 'nulle_part', ctx())), [false, 'unknown', 0, 0, PARIS.length]);
  assert.equal(eco.seeBelvedere(p, TLS[0].id, ctx()).code, 'unknown', 'belvédère d’une autre ville');
  assert.equal(eco.seeBelvedere(p, 'constructor', ctx()).code, 'unknown');
  assert.equal(eco.seeBelvedere(p, ARC.id, ctx({ pos: null })).code, 'no_pos');
  assert.equal(eco.seeBelvedere(p, ARC.id, ctx({ pos: { x: ARC.x + 81, z: ARC.z } })).code, 'too_far');
  assert.equal(eco.seeBelvedere(p, ARC.id, ctx({ y: ARC.h - 8.5 })).code, 'too_low');
  assert.equal(eco.seeBelvedere(p, ARC.id, ctx({ foot: false })).code, 'too_low', 'au volant : refusé');
  assert.equal(p.money, STARTING_MONEY);
  const ok = eco.seeBelvedere(p, ARC.id, ctx({ y: ARC.h - 7.5, pos: { x: ARC.x + 79, z: ARC.z } }));
  assert.deepEqual([ok.ok, ok.reward, ok.n, ok.total, ok.delta, ok.reason], [true, 300, 1, PARIS.length, 300, 'belvédère']);
  assert.deepEqual([p.money, p.stats.belvs, p.seen.belv], [STARTING_MONEY + 300, 1, [ARC.id]]);
  const again = eco.seeBelvedere(p, ARC.id, ctx());
  assert.deepEqual([again.ok, again.code, again.reward, again.n], [false, 'done', 0, 1]);
  assert.equal(p.money, STARTING_MONEY + 300, 'prime UNIQUE');
});

test('C.SEEN : prime de 300 Ƶ une seule fois, S.SEEN puis S.PROFILE (motif belvédère), et RIEN pour les autres joueurs de la salle', async () => {
  const app = await boot({ at: T0 });
  try {
    const a = await join(app, { name: 'Alice' }), b = await join(app, { name: 'Bob' });
    let r = await see(app, a, ARC.id);
    assert.deepEqual([r.ok, r.code, r.reward], [false, 'no_pos', 0], 'aucun état reçu');
    await place(app, b, ARC.x + 5, ARC.z);
    await place(app, a, ARC.x + 200, ARC.z, { y: ARC.h });
    assert.equal((await see(app, a, ARC.id)).code, 'too_far');
    await place(app, a, ARC.x + 20, ARC.z, { y: ARC.h - 20 });
    assert.equal((await see(app, a, ARC.id)).code, 'too_low');
    await place(app, a, ARC.x + 20, ARC.z, { y: ARC.h, car: 'citadine' });
    assert.equal((await see(app, a, ARC.id)).code, 'too_low', 'au volant');
    assert.equal((await see(app, a, 'pas_un_belvedere')).code, 'unknown');
    await place(app, a, ARC.x + 20, ARC.z, { y: ARC.h });
    b.msgs = []; a.msgs = [];
    r = await see(app, a, ARC.id);
    assert.deepEqual(r, { t: 'seen', k: 'belv', id: ARC.id, ok: true, reward: 300, n: 1, total: PARIS.length });
    const prof = await a.next('profile');
    assert.deepEqual([prof.delta, prof.reason, prof.me.money, prof.me.stats.belvs, prof.me.seen], [300, 'belvédère', STARTING_MONEY + 300, 1, { belv: [ARC.id] }]);
    await b.sync(); await a.sync();
    assert.deepEqual(b.msgs.filter((m) => !['snap', 'pong', 'lb'].includes(m.t)), [], 'ni ligne système, ni gazette, ni rien : la découverte ne publie ni pseudo ni lieu');
    assert.equal(a.msgs.filter((m) => m.t === 'chat' || m.t === 'feed').length, 0);
    r = await see(app, a, ARC.id);
    assert.deepEqual([r.ok, r.code, r.reward, r.n, r.total], [false, 'done', 0, 1, PARIS.length]);
    assert.equal((await app.store.getPlayer(a.welcome.id)).money, STARTING_MONEY + 300, 'écrit dans le store, une seule prime');
    // seau : 2 d'affilée puis ignoré sans erreur ni strike ; genre inconnu ignoré
    app.advance(20); a.msgs = [];
    for (let i = 0; i < 6; i++) a.send('seen', { k: 'belv', id: ARC.id });
    a.send('seen', { k: 'autre', id: ARC.id });
    await a.sync();
    assert.deepEqual([a.msgs.filter((m) => m.t === 'seen').length, a.msgs.filter((m) => m.t === 'error').length, a.closed], [2, 0, null]);
  } finally { await app.close(); }
});

test('profil : seen filtré sur la ville de la salle (accueil et S.PROFILE), conservé d’une session à l’autre ; total = taille de la table', async () => {
  const store = new MemoryStore();
  const s = seedPlayer(store, { name: 'Voyageuse', money: 1000, edit: (p) => { p.seen = { belv: [ARC.id, TLS[0].id, 'retire_du_jeu', ARC.id] }; } });
  const app = await boot({ store, at: T0 });
  try {
    let c = await join(app, { name: 'Voyageuse', token: s.token });
    assert.deepEqual(c.welcome.me.seen, { belv: [ARC.id] });
    await quit(app, c);
    c = await join(app, { name: 'Voyageuse', token: s.token, city: 'toulouse' });
    assert.deepEqual(c.welcome.me.seen, { belv: [TLS[0].id] });
    const other = TLS[1] || TLS[0];
    await place(app, c, other.x, other.z, { y: other.h });
    const r = await see(app, c, other.id);
    if (other !== TLS[0]) assert.deepEqual([r.ok, r.n, r.total], [true, 2, TLS.length]);
    await quit(app, c);
    const saved = await store.getPlayer(s.id);
    assert.deepEqual(saved.seen.belv.slice(0, 2), [ARC.id, TLS[0].id], 'ids inconnus et doublons retirés à la lecture');
  } finally { await app.close(); }
});

test('normalizeProfile v7 : défauts d’un profil ancien, bornes (10 belvédères, 20 codes, 3 instants), champs privés hors de publicProfile, aucun tableau dans un tableau', () => {
  const old = eco.normalizeProfile({ id: 'p1', name: 'Ancien', money: 10, cars: ['citadine'], stats: { missionsDone: 3 } });
  assert.deepEqual([old.seen, old.tracks, old.tracksSeenAt, old.trackMadeAt, old.daily], [{ belv: [] }, [], 0, [], null]);
  assert.deepEqual([old.stats.belvs, old.stats.tracksMade, old.stats.trackRuns, old.stats.dailyRuns], [0, 0, 0, 0]);
  for (const k of ['belvs', 'tracksMade', 'trackRuns', 'dailyRuns']) assert.ok(eco.STAT_KEYS.includes(k));
  const codes = Array.from({ length: 30 }, (_, i) => 'ABCDE' + 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[i]);
  const p = eco.normalizeProfile({
    id: 'p2', name: 'Chargé', money: 10, seen: { belv: [...PARIS, ...TLS].map((b) => b.id).concat(['x', 7, null]) },
    tracks: ['abc', 12, ...codes, codes[0]], tracksSeenAt: 'hier', trackMadeAt: [1, 2, 'x', 3, 4, -1],
    daily: { k: '2026-01-15', c: 'toulouse', lv: 3.7, v: 91.26, s: 'x', paid: 1, autre: [[1]] },
  });
  assert.equal(p.seen.belv.length, Math.min(10, PARIS.length + TLS.length));
  assert.deepEqual([p.tracks.length, p.tracks[0], p.tracksSeenAt, p.trackMadeAt], [20, codes[0], 0, [2, 3, 4]]);
  assert.deepEqual(p.daily, { k: '2026-01-15', c: 'toulouse', lv: 3, paid: true, v: 91.3 });
  assert.equal(eco.normalizeProfile({ id: 'p3', name: 'X', daily: [1] }).daily, null);
  const pub = eco.publicProfile(p, [], 'paris');
  for (const k of ['tracks', 'trackMadeAt', 'tracksSeenAt', 'daily', 'best', 'journal']) assert.ok(!(k in pub), `${k} hors de publicProfile`);
  assert.deepEqual(pub.seen.belv, PARIS.map((b) => b.id));
  assert.notEqual(pub.seen.belv, p.seen.belv, 'copie');
  // Firestore refuse un tableau directement dans un tableau : aucune valeur du profil n'en contient
  const nested = (v) => Array.isArray(v) ? v.some((e) => Array.isArray(e) || nested(e)) : !!v && typeof v === 'object' && Object.values(v).some(nested);
  assert.equal(nested(p), false);
  assert.equal(nested(eco.normalizeProfile(eco.newProfile('p4', 'Neuf'))), false);
});
