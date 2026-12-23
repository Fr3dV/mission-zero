// Missions de secours (lot D) : kind 'secours' de shared/jobs.js (règles pures : acceptation, refus, gains, plafond
// partagé avec le taxi) et handlers job_start / job_done du serveur (server/game.js), joués par un vrai client.
// Les tests jouent à Paris (ville par défaut du protocole), quelle que soit MZ_CITY ; Toulouse est vérifiée par ses hôpitaux.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as eco from '../../shared/economy.js';
import * as J from '../../shared/journal.js';
import * as jobs from '../../shared/jobs.js';
import * as CAT from '../../shared/catalog.js';
import { boot, join, place, drive } from '../testkit.js';
import { STARTING_MONEY } from '../../shared/catalog.js';

const T0 = Date.UTC(2026, 0, 15, 11, 0, 0); // jeudi midi à Paris
const O = { x: 0, z: 0 }; // place de la Concorde
const fresh = () => ({ p: eco.newProfile('id1', 'Pompier'), s: { mission: null, job: null, jobLast: null } });
const ev = (kind, x = 300, z = 0, id = 'ev1') => ({ id, kind, x, z });
const start = (p, s, kind, typeId, over = {}) => jobs.jobStart(p, s, { kind: 'secours', pos: O, city: 'paris', now: T0, vehicleType: typeId, event: ev(kind), ...over });

test('secours : chaque véhicule de service a son service ; les voitures du joueur n’en ont pas', () => {
  assert.equal(jobs.serviceOf('pompier_vsav'), 'vsav');
  for (const id of ['pompier_fpt', 'pompier_echelle', 'pompier_ccf']) assert.equal(jobs.serviceOf(id), 'pompiers', id);
  for (const id of ['police_patrouille', 'police_break', 'police_fourgon', 'police_camion']) assert.equal(jobs.serviceOf(id), 'police', id);
  for (const v of CAT.VEHICLES) assert.equal(jobs.serviceOf(v.id), null, v.id);
  assert.equal(jobs.serviceOf('__proto__'), null);
  assert.equal(jobs.serviceOf(undefined), null);
});

test('secours : hôpitaux réels dans les deux villes, dans l’emprise, libellés avec article', () => {
  for (const city of ['paris', 'toulouse']) {
    const list = jobs.HOSPITALS_BY_CITY[city];
    assert.ok(list.length >= 3, `${city} : ${list.length} hôpitaux`);
    const ids = new Set();
    for (const h of list) {
      assert.ok(!ids.has(h.id), h.id); ids.add(h.id);
      assert.match(h.label, /^(l'|la |le )/, h.id);
      assert.ok(Math.abs(h.x) < 12000 && Math.abs(h.z) < 12000, h.id);
    }
    const n = jobs.nearestHospital(city, list[0]);
    assert.equal(n.id, list[0].id);
    assert.equal(n.dist, 0);
  }
  assert.equal(jobs.nearestHospital('paris', null), null);
});

test('secours : acceptation — scène, gain annoncé, délai minimal ; l’ambulance reçoit l’hôpital le plus proche', () => {
  let { p, s } = fresh();
  const r = start(p, s, 'feu', 'pompier_fpt');
  assert.equal(r.ok, true);
  assert.deepEqual([r.job.kind, r.job.service, r.job.evac, r.job.fare, r.job.chain, r.job.done], ['secours', 'pompiers', false, 520, 1, 'Feu éteint !']);
  assert.deepEqual(r.job.scene, { x: 300, z: 0, r: jobs.SECOURS_SCENE_R });
  assert.deepEqual([r.job.to.x, r.job.to.z], [300, 0]);
  assert.equal(s.job.minSec, 300 / jobs.SECOURS_SPEED + jobs.SECOURS['feu:pompiers'].actSec);
  ({ p, s } = fresh());
  const a = start(p, s, 'malaise', 'pompier_vsav');
  const h = jobs.nearestHospital('paris', { x: 300, z: 0 });
  assert.equal(a.ok, true);
  assert.deepEqual([a.job.service, a.job.evac, a.job.to.label, a.job.to.r], ['vsav', true, h.label, jobs.HOSPITAL_R]);
  assert.equal(a.job.fare, jobs.secoursReward('malaise:vsav', 1, h.dist));
  assert.ok(a.job.fare >= 420 && a.job.fare <= 720, `${a.job.fare}`);
  // police : accident balisé, fuyard
  ({ p, s } = fresh());
  assert.equal(start(p, s, 'accident', 'police_patrouille').job.fare, 320);
  ({ p, s } = fresh());
  assert.equal(start(p, s, 'fuyard', 'police_break').job.fare, 650);
  // gains : 300 à 900 Ƶ au niveau 1, quel que soit le type
  for (const key of Object.keys(jobs.SECOURS)) {
    const v = jobs.secoursReward(key, 1, 5000);
    assert.ok(v >= 300 && v <= 900, `${key} : ${v}`);
  }
  // le niveau compte comme pour le taxi (+25 % par niveau)
  assert.equal(jobs.secoursReward('feu:pompiers', 3), Math.round(520 * 1.5));
});

test('secours : refus clairs — activité en cours, position, véhicule, service, distance, événement invalide ou déjà traité', () => {
  const { p, s } = fresh();
  const code = (kind, typeId, over) => start(p, s, kind, typeId, over).code;
  assert.equal(code('feu', 'pompier_fpt', { pos: null }), 'no_pos');
  assert.equal(code('feu', null), 'no_vehicle');
  assert.equal(code('feu', 'citadine'), 'no_vehicle');
  assert.equal(code('feu', 'taxi'), 'no_vehicle');
  const wrong = start(p, s, 'feu', 'police_patrouille');
  assert.equal(wrong.code, 'wrong_service');
  assert.match(wrong.text, /pompiers/);
  assert.equal(code('malaise', 'pompier_fpt'), 'wrong_service');
  assert.equal(code('fuyard', 'pompier_vsav'), 'wrong_service');
  assert.equal(code('concert', 'pompier_fpt'), 'bad_event');
  assert.equal(code('feu', 'pompier_fpt', { event: { id: 'x', kind: 'feu', x: 'a', z: 0 } }), 'bad_event');
  assert.equal(code('feu', 'pompier_fpt', { event: null }), 'bad_event');
  assert.equal(code('feu', 'pompier_fpt', { event: ev('feu', 950, 0) }), 'out_of_range');
  assert.equal(code('feu', 'pompier_fpt', { busy: true }), 'busy');
  s.mission = { id: 'm' };
  assert.equal(code('feu', 'pompier_fpt'), 'busy');
  s.mission = null;
  assert.equal(s.job, null, 'aucun refus ne laisse de mission ouverte');
  // un événement terminé ne se rejoue pas
  const ok = start(p, s, 'feu', 'pompier_fpt');
  const t = T0 + 60000;
  assert.equal(jobs.jobComplete(p, s, { pos: { x: 300, z: 0 }, now: t, hits: 0, id: ok.job.id }).ok, true);
  assert.equal(start(p, s, 'feu', 'pompier_fpt', { now: t + 1000 }).code, 'done');
});

test('secours : fin — trop loin (conservée), trop vite (annulée), puis payée ; série avec le taxi ; chocs d’évacuation', () => {
  const { p, s } = fresh();
  const r = start(p, s, 'feu', 'pompier_fpt');
  let t = T0 + 1000;
  const far = jobs.jobComplete(p, s, { pos: { x: 300 + jobs.SECOURS_SCENE_R + 5, z: 0 }, now: t, hits: 0, id: r.job.id });
  assert.deepEqual([far.ok, far.code], [false, 'too_far']);
  assert.ok(s.job, 'mission conservée');
  const fast = jobs.jobComplete(p, s, { pos: { x: 300, z: 0 }, now: t, hits: 0, id: r.job.id });
  assert.deepEqual([fast.ok, fast.code, s.job], [false, 'too_fast', null]);
  // nouvelle mission (autre événement), payée
  const r2 = start(p, s, 'feu', 'pompier_fpt', { event: ev('feu', 300, 0, 'ev2'), now: t });
  t += 30000;
  const money = p.money, done = p.stats.missionsDone;
  const ok = jobs.jobComplete(p, s, { pos: { x: 310, z: 10 }, now: t, hits: 3, id: r2.job.id });
  assert.deepEqual([ok.ok, ok.kind, ok.total, ok.tip, ok.chain, ok.capped, ok.done, ok.reason], [true, 'secours', 520, 0, 1, false, 'Feu éteint !', 'mission de secours']);
  assert.equal(p.money, money + 520);
  assert.equal(p.stats.missionsDone, done, 'une mission de secours ne compte pas dans missionsDone');
  // série : une mission enchaînée dans les 2 minutes vaut +10 %
  const r3 = start(p, s, 'chat', 'pompier_echelle', { event: ev('chat', 200, 0, 'ev3'), now: t + 10000 });
  assert.equal(r3.job.chain, 2);
  const c3 = jobs.jobComplete(p, s, { pos: { x: 200, z: 0 }, now: t + 40000, hits: 0, id: r3.job.id });
  assert.equal(c3.total, Math.round(380 * 1.1));
  // la série est partagée avec le taxi (même session.jobLast)
  const taxi = jobs.jobStart(p, s, { kind: 'taxi', pos: { x: 200, z: 0 }, city: 'paris', now: t + 50000, rand: () => 0.1, vehicleType: 'citadine' });
  assert.equal(taxi.job.chain, 3);
  jobs.jobAbort(s);
  // évacuation : arrivée à l'hôpital exigée ; chaque choc retire 6 % (plancher 70 %)
  const e = start(p, s, 'accident', 'pompier_vsav', { event: ev('accident', 300, 0, 'ev4'), now: t + 400000 });
  const at = t + 400000 + 600000;
  assert.equal(jobs.jobComplete(p, s, { pos: { x: 300, z: 0 }, now: at, hits: 0, id: e.job.id }).code, 'too_far', 'la scène ne suffit pas : il faut l’hôpital');
  const ev4 = jobs.jobComplete(p, s, { pos: e.job.to, now: at, hits: 5, id: e.job.id });
  assert.equal(ev4.total, Math.round(e.job.fare * 0.7));
});

test('secours : plafond horaire PARTAGÉ avec le taxi (quart au-delà, rien au-delà du plafond dur)', () => {
  const { p, s } = fresh();
  const cap = jobs.hourCap(1);
  const j = J.ensureJournal(p);
  j.fareWin = { at: T0, paid: cap - 100 }; // le taxi a déjà rempli le plafond à 100 Ƶ près
  const r = start(p, s, 'feu', 'pompier_fpt');
  const res = jobs.jobComplete(p, s, { pos: { x: 300, z: 0 }, now: T0 + 60000, hits: 0, id: r.job.id });
  assert.deepEqual([res.capped, res.total], [true, 100 + Math.round((520 - 100) * jobs.OVER_CAP_RATIO)]);
  j.fareWin.paid = jobs.HARD_CAP_RATIO * cap;
  const r2 = start(p, s, 'feu', 'pompier_fpt', { event: ev('feu', 300, 0, 'ev9'), now: T0 + 70000 });
  const res2 = jobs.jobComplete(p, s, { pos: { x: 300, z: 0 }, now: T0 + 130000, hits: 0, id: r2.job.id });
  assert.deepEqual([res2.ok, res2.capped, res2.total], [true, true, 0]);
});

// ---------------------------------------------------------------- serveur : handlers job_start / job_done

test('serveur : mission de secours acceptée au volant d’un FPT, payée sur place, annoncée à la salle ; refus clairs', async () => {
  const app = await boot({ at: T0 });
  try {
    const a = await join(app, { name: 'Pompier' });
    const b = await join(app, { name: 'Voisin' });
    await place(app, a, O.x, O.z, { car: 'citadine' });
    let r = await a.ask('job_start', { kind: 'secours', event: ev('feu') }, 'job_result');
    assert.deepEqual([r.ok, r.id, r.code], [false, null, 'no_vehicle']);
    assert.match(r.reason, /secours/);
    await place(app, a, O.x, O.z, { car: 'pompier_fpt' });
    r = await a.ask('job_start', { kind: 'secours', event: ev('feu', 2000, 0) }, 'job_result');
    assert.equal(r.code, 'out_of_range');
    r = await a.ask('job_start', { kind: 'secours', event: ev('malaise') }, 'job_result');
    assert.equal(r.code, 'wrong_service');
    const job = await a.ask('job_start', { kind: 'secours', event: ev('feu') }, 'job');
    assert.deepEqual([job.kind, job.service, job.fare, job.ev.kind, job.done], ['secours', 'pompiers', 520, 'feu', 'Feu éteint !']);
    // sur place, après un délai réaliste
    await drive(app, a, 300, 0, { car: 'pompier_fpt' });
    app.advance(12);
    const res = await a.ask('job_done', { id: job.id, hits: 0 }, 'job_result');
    assert.deepEqual([res.ok, res.kind, res.ev, res.total, res.done], [true, 'secours', 'feu', 520, 'Feu éteint !']);
    const prof = await a.next('profile');
    assert.deepEqual([prof.delta, prof.reason, prof.me.money], [520, 'mission de secours', STARTING_MONEY + 520]);
    await b.sync();
    assert.ok(b.msgs.some((m) => m.t === 'chat' && m.system && /Pompier : incendie maîtrisé/.test(m.text)), 'annonce à la salle');
    // le taxi fonctionne toujours (même canal)
    await place(app, a, O.x, O.z, { car: 'citadine' });
    const taxi = await a.ask('job_start', { kind: 'taxi' }, 'job');
    assert.equal(taxi.kind, 'taxi');
    await a.close(); await b.close();
  } finally { await app.close(); }
});

test('serveur : évacuation — l’hôpital choisi par le serveur est l’arrivée, pas la scène', async () => {
  const app = await boot({ at: T0 });
  try {
    const a = await join(app, { name: 'Ambulancier' });
    await place(app, a, O.x, O.z, { car: 'pompier_vsav' });
    const job = await a.ask('job_start', { kind: 'secours', event: ev('malaise', 200, 100) }, 'job');
    const h = jobs.nearestHospital('paris', { x: 200, z: 100 });
    assert.deepEqual([job.evac, job.to.label, job.to.x, job.to.z], [true, h.label, h.x, h.z]);
    await drive(app, a, 200, 100, { car: 'pompier_vsav' });
    app.advance(5);
    let r = await a.ask('job_done', { id: job.id, hits: 0 }, 'job_result');
    assert.deepEqual([r.ok, r.code], [false, 'too_far']);
    await drive(app, a, h.x, h.z, { car: 'pompier_vsav' });
    app.advance(60); // délai minimal : (scène + hôpital) à 45 m/s + 3 s de prise en charge
    r = await a.ask('job_done', { id: job.id, hits: 0 }, 'job_result');
    assert.deepEqual([r.ok, r.code, r.total, r.ev], [true, undefined, job.fare, 'malaise']);
    await a.close();
  } finally { await app.close(); }
});

test('cadence : un client falsifié ne tire pas d’argent en inventant des missions sur place ; un joueur normal n’est jamais freiné', () => {
  const run = (every, sec) => {
    const { p, s } = fresh();
    let n = 0, refus = 0;
    for (let t = 0, k = 0; t < sec; t += every, k++) {
      const r = start(p, s, 'feu', 'pompier_fpt', { event: ev('feu', 0, 0, 'faux' + k), pos: { x: 0, z: 0 }, now: T0 + t * 1000 });
      if (!r.ok) { assert.equal(r.code, 'too_many'); refus++; continue; }
      if (jobs.jobComplete(p, s, { pos: { x: 0, z: 0 }, now: T0 + t * 1000 + 3100, id: r.job.id }).ok) n++;
    }
    return { n, refus };
  };
  assert.ok(run(3.5, 40).n <= jobs.SECOURS_BURST + 1, 'au plus la réserve et une de plus en 40 s');
  assert.deepEqual(run(40, 1200), { n: 30, refus: 0 });
  // un abandon ne coûte rien
  const { p, s } = fresh();
  for (let k = 0; k < 20; k++) { assert.ok(start(p, s, 'feu', 'pompier_fpt', { event: ev('feu', 0, 0, 'a' + k), pos: { x: 0, z: 0 }, now: T0 + k }).ok); jobs.jobAbort(s); }
});
