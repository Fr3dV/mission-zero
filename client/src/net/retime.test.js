// Datation des états distants : une allure régulière chez l'un reste régulière chez l'autre.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stateTime, isRepeat } from './retime.js';

/** Joueur à la vitesse v(t), envois à 15 Hz calés sur des images de 60 Hz, diffusion à 12 Hz ; renvoie les vitesses affichées par segment. */
function play(v, seconds, raw = false) {
  const F = 1000 / 60, buf = []; let x = 0, acc = 0, sent = { x: 0, z: 0, yaw: 0, speed: v(0), anim: 'walk', mode: 'foot' }, next = 40, net = [];
  for (let k = 0; k < seconds * 60; k++) {
    const now = k * F; x += v(now) * F / 1000; acc += F;
    if (acc >= 1000 / 15) { acc -= 1000 / 15; net.push([now + 18 + 9 * Math.sin(k), { ...sent, x: +x.toFixed(2), speed: +v(now).toFixed(2) }]); }
    while (net.length && net[0][0] <= now) sent = net.shift()[1];
    if (now >= next) { const s = { ...sent }, prev = buf[buf.length - 1]; if (raw || !isRepeat(prev, s)) { s.t = raw ? next : stateTime(prev, s, next); buf.push(s); } next += 1000 / 12; }
  }
  return buf.slice(8).map((s, i, a) => (i ? (s.x - a[i - 1].x) / (s.t - a[i - 1].t) * 1000 : null)).slice(1);
}

test('marche et course régulières : vitesse affichée à 12 % près, là où la date de diffusion en donne 30 %', () => {
  for (const v of [1.4, 2.5, 6.4, 14]) {
    const S = play(() => v, 12), R = play(() => v, 12, true), dev = (a) => Math.max(...a.map((q) => Math.abs(q / v - 1)));
    assert.ok(dev(S) < 0.12, `${v} m/s : ${(dev(S) * 100).toFixed(0)} %`);
    assert.ok(dev(R) > 0.2, 'le défaut corrigé est bien reproduit : ' + dev(R).toFixed(2));
  }
});
test('le temps avance toujours, reste borné, et une vitesse annoncée fausse ne fait pas dériver', () => {
  let prev = null, x = 0;
  for (let i = 0; i < 200; i++) { const ts = i * 83, s = { x: x += 0.2, z: 0, yaw: 0, speed: i % 50 < 25 ? 9 : 0.5, anim: 'run', mode: 'foot' }; s.t = stateTime(prev, s, ts); assert.ok(s.t <= ts && s.t >= ts - 96); if (prev) assert.ok(s.t > prev.t); prev = s; }
});
test('à l\'arrêt et après une coupure : âge moyen', () => {
  const p = { x: 0, z: 0, yaw: 0, speed: 0, anim: 'idle', mode: 'foot', t: 0 };
  assert.equal(stateTime(p, { ...p }, 83), 48); assert.equal(stateTime({ ...p, speed: 3 }, { ...p, x: 3, speed: 3 }, 2000), 1965); assert.equal(isRepeat(p, { ...p }), false);
});
