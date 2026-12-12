// Contrat v7, chantier V7 : même ciel (shared/worldclock.js) et prime de pluie du taxi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, join, place, drive } from '../testkit.js';
import * as WC from '../../shared/worldclock.js';
import * as jobs from '../../shared/jobs.js';
import * as eco from '../../shared/economy.js';
import * as J from '../../shared/journal.js';

const T0 = Date.UTC(2026, 0, 15, 11, 0, 0);
const O = jobs.SPOTS_BY_CITY.paris[0];
const dice = (...q) => { const list = [...q]; return () => (list.length ? list.shift() : 0.5); };
/** Premier instant, à partir de T0, où il pleut (ou non) sur la ville : début de tranche + 10 s. */
function when(city, rain) { for (let i = WC.slotOf(T0); ; i++) if ((WC.weatherAt(city, i * WC.SLOT_MS) === 'rain') === rain) return i * WC.SLOT_MS + 10000; }

test('même ciel : la nuit occupe 20 % du cycle de 24 min, heure et météo déterministes, jamais deux tranches de pluie de suite', () => {
  let night = 0; const N = 2400;
  for (let i = 0; i < N; i++) if (WC.isNightAt(T0 + (i * WC.DAY_MS) / N)) night++;
  assert.ok(Math.abs(night / N - 0.2) < 0.005, `part de nuit ${night / N}`);
  assert.equal(WC.hourAt(0), 6.5);
  assert.equal(WC.hourAt(T0), WC.hourAt(T0 + WC.DAY_MS));
  let rain = 0;
  for (let i = 0; i < 2000; i++) {
    const t = T0 + i * WC.SLOT_MS, w = WC.weatherAt('paris', t);
    assert.equal(w, WC.weatherAt('paris', t + WC.SLOT_MS - 1), 'même tranche, même temps');
    if (w === 'rain') { rain++; assert.notEqual(WC.weatherAt('paris', t + WC.SLOT_MS), 'rain'); }
  }
  assert.ok(rain / 2000 > 0.1 && rain / 2000 < 0.26, `part de pluie ${rain / 2000}`);
});

test('prime de pluie (pur) : prix × 1,25, bonus « pluie », pourboire calculé sur le prix majoré ; plafonds horaires inchangés', () => {
  assert.equal(jobs.RAIN_FARE, 1.25);
  const run = (rain, paid = 0) => {
    const p = eco.newProfile('p1', 'Taxi'), session = { mission: null, job: null, jobLast: null };
    J.ensureJournal(p).fareWin = { at: T0, paid };
    const s = jobs.jobStart(p, session, { kind: 'taxi', pos: { x: O.x, z: O.z }, city: 'paris', now: T0, rand: dice(0.1, 0.3), vehicleType: 'citadine', rain });
    assert.ok(s.ok);
    const dist = Math.hypot(s.job.to.x - O.x, s.job.to.z - O.z);
    const done = jobs.jobComplete(p, session, { pos: s.job.to, now: T0 + 40000, hits: 0 });
    return { job: s.job, done, dist };
  };
  const dry = run(false), wet = run(true);
  assert.equal(dry.job.bonus, undefined);
  assert.equal(wet.job.bonus, 'pluie');
  assert.equal(wet.job.fare, Math.round(dry.job.fare * 1.25));
  assert.equal(wet.done.tip, jobs.tipFor(wet.job.fare, wet.job.mood, 40, wet.job.parSec, 0), 'pourboire sur le prix majoré (voulu)');
  assert.ok(wet.done.tip > dry.done.tip && dry.done.tip > 0);
  assert.equal(wet.done.total, wet.job.fare + wet.done.tip);
  assert.ok(Math.abs(wet.done.total / dry.done.total - 1.25) < 0.01, '+ 25 % du total sous le plafond');
  // plafond souple atteint : le quart ; plafond dur (2 ×) : rien — la pluie ne déplace aucun des deux
  const cap = jobs.hourCap(1);
  assert.equal(run(true, cap).done.total, Math.round((wet.job.fare + wet.done.tip) * jobs.OVER_CAP_RATIO));
  assert.equal(run(true, 2 * cap).done.total, 0);
});

test('prime de pluie (serveur) : appliquée quand il pleut sur la ville de la salle à l’horloge du serveur, pas par temps sec, pas si sky est coupé', async () => {
  for (const [at, featsOff, wet] of [[when('paris', true), [], true], [when('paris', false), [], false], [when('paris', true), ['sky'], false]]) {
    const app = await boot({ at, rand: dice(0.1, 0.3), featsOff });
    try {
      const c = await join(app, { name: 'Taxi' });
      await place(app, c, O.x, O.z, { car: 'citadine' });
      const job = await c.ask('job_start', { kind: 'taxi' }, 'job');
      const base = jobs.fareFor(Math.hypot(job.to.x - O.x, job.to.z - O.z), 1, false, job.mood);
      // la distance est celle du tirage (to est arrondi à 0,1 m) : tolérance d'un Ƶ
      assert.ok(Math.abs(job.fare - (wet ? Math.round(base * 1.25) : base)) <= 1, `prix ${job.fare} pour une base de ${base} (pluie : ${wet})`);
      assert.equal(job.bonus, wet ? 'pluie' : undefined);
      await drive(app, c, job.to.x, job.to.z);
      app.advance(30);
      const res = await c.ask('job_done', { id: job.id, hits: 0 }, 'job_result');
      assert.deepEqual([res.ok, res.fare], [true, job.fare]);
      assert.ok(res.tip > 0 && res.tip <= Math.round(job.fare * 0.4) + 1);
      assert.equal(res.total, job.fare + res.tip);
      assert.equal((await c.next('profile')).delta, res.total);
    } finally { await app.close(); }
  }
});
