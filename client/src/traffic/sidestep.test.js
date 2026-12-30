// Se croiser et se doubler sur un trottoir sans se traverser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sidestep } from './sidestep.js';

const ped = (idx, x, z, tx, tz, cur, o = {}) => ({ idx, x, z, y: 0, tx, tz, cur, yaw: 0, active: true, mode: 0, idle: false, stage: 1, side: 0, gap: 1, scan: idx * 0.03, ...o });
/** Même marche que pedestrians.js : visée d'un point, pas de côté adouci ; renvoie le plus petit écart et les arrivées. */
function run(list, seconds) {
  const out = { side: 0, gap: 1 }, dt = 1 / 60; let min = 9;
  for (const p of list) p.yaw = Math.atan2(-(p.tx - p.x), -(p.tz - p.z));
  for (let t = 0; t < seconds; t += dt) {
    for (const p of list) {
      const dx = p.tx - p.x, dz = p.tz - p.z, d = Math.hypot(dx, dz); if (p.idle || d < 0.2) { p.active = p.idle; continue; }
      const ux = dx / d, uz = dz / d; p.scan -= dt;
      if (p.scan <= 0) { p.scan = 0.12; sidestep(p, ux, uz, list, out); p.want = out.side; p.gapTo = out.gap; }
      const k = Math.min(1, dt * 6); p.side += ((p.want || 0) - p.side) * k; p.gap += ((p.gapTo ?? 1) - p.gap) * k;
      const st = p.cur * p.gap * dt, ss = p.side * 0.75 * dt; p.x += ux * st - uz * ss; p.z += uz * st + ux * ss; p.yaw = Math.atan2(-ux, -uz);
    }
    for (let i = 0; i < list.length; i++) for (let j = 0; j < i; j++) if (list[i].active && list[j].active) min = Math.min(min, Math.hypot(list[i].x - list[j].x, list[i].z - list[j].z));
  }
  return min;
}

test('face à face : chacun serre à droite', () => {
  for (const o of [0, 0.1, -0.15, 0.3, -0.3]) { const L = [ped(0, 0, 0, 0, 20, 1.4), ped(1, o, 12, o, -8, 1.3)]; const m = run(L, 18); assert.ok(m > 0.42, `décalage ${o} : ${m.toFixed(2)} m`); assert.ok(!L[0].active && !L[1].active, 'tous deux arrivent'); }
});
test('doubler un marcheur plus lent, ou un passant arrêté', () => {
  for (const o of [0, 0.12, -0.2]) {
    let L = [ped(0, 0, 0, 0, 30, 1.7), ped(1, o, 3, o, 33, 0.9)]; let m = run(L, 22); assert.ok(m > 0.4, `lent, décalage ${o} : ${m.toFixed(2)} m`); assert.ok(!L[0].active);
    L = [ped(0, 0, 0, 0, 14, 1.4), ped(1, o, 6, o, 6.01, 0, { idle: true })]; m = run(L, 14); assert.ok(m > 0.4, `arrêté, décalage ${o} : ${m.toFixed(2)} m`); assert.ok(!L[0].active);
  }
});
test('deux marcheurs superposés se séparent ; un autre niveau est ignoré', () => {
  const L = [ped(0, 0, 0, 0, 60, 1.4), ped(1, 0, 0, 0, 60, 1.4)]; run(L, 4); assert.ok(Math.hypot(L[0].x - L[1].x, L[0].z - L[1].z) > 0.45);
  assert.deepEqual(sidestep(ped(0, 0, 0, 0, 9, 1), 0, 1, [ped(1, 0, 0.8, 0, 9, 1, { y: 5 })], {}), { side: 0, gap: 1 });
});
