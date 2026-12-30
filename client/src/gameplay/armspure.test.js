// Calculs purs des missions armées : cadence, chargeur, dispersion, dégâts, trajectoires, aplomb, médailles, outils confiés.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// '@shared/arms.js' n'existe que dans le navigateur (importmap) : le module est relu avec un chemin relatif réel.
const src = readFileSync(new URL('./armspure.js', import.meta.url), 'utf8');
const shared = new URL('../../../shared/arms.js', import.meta.url).href;
const A = await import('data:text/javascript;base64,' + Buffer.from(src.replaceAll("'@shared/arms.js'", JSON.stringify(shared))).toString('base64'));
const { TOOLS, LOADOUTS, PLAYER, ASSIST, loadoutAt, GRIPS, windOf, wristOf } = await import(shared);
void fileURLToPath;
const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m || ''} ${a} attendu ${b} ± ${e}`);

/** Tir maintenu pendant sec secondes à fps images par seconde : instants des coups. */
function hold(tool, sec, fps, jitter = 0) {
  const m = A.createMag(tool), out = []; let t = 10;
  for (let i = 0; t < 10 + sec; i++) { const dt = 1 / fps * (1 + jitter * Math.sin(i * 2.7)); t += dt; A.stepMag(m, tool, dt); if (m.ammo > 0 && A.tryFire(m, tool, t)) out.push(t); }
  return { m, out };
}

test('Pichenette : 4,5 tirs par seconde à 5 % près, à 30, 60 et 144 images par seconde', () => {
  for (const [fps, j] of [[30, 0], [60, 0], [60, 0.4], [144, 0]]) {
    const { out } = hold({ ...TOOLS.pichenette, mag: 1000 }, 10, fps, j), rate = (out.length - 1) / (out.at(-1) - out[0]);
    near(rate, 4.5, 4.5 * 0.05, `à ${fps} i/s :`);
  }
});

test('chargeur de 12 coups, recharge en 1,1 s, tir impossible pendant la recharge', () => {
  const T = TOOLS.pichenette, { m, out } = hold(T, 6, 60);
  assert.equal(out.length, 12); assert.equal(m.ammo, 0); assert.equal(A.tryFire(m, T, 99), false);
  assert.equal(A.startReload(m, T), true); assert.equal(A.startReload(m, T), false, 'pas deux recharges à la fois');
  let t = 0, ev = 0; while (!ev) { ev = A.stepMag(m, T, 1 / 60); t += 1 / 60; if (!ev) assert.equal(A.tryFire({ ...m, ammo: 3, next: 0 }, T, 99), false); }
  near(t, 1.1, 0.02); assert.equal(ev, 2); assert.equal(m.ammo, 12); assert.equal(m.reloadK, -1); assert.equal(A.startReload(m, T), false, 'chargeur plein');
});

test('Épuisette : charges une par une, et la recharge s\'interrompt pour tirer', () => {
  const T = TOOLS.epuisette, m = A.createMag(T); let now = 5;
  for (let i = 0; i < 3; i++) { assert.ok(A.tryFire(m, T, now)); now += 1; }
  A.startReload(m, T); let one = 0; for (let t = 0; t < 0.9; t += 1 / 60) if (A.stepMag(m, T, 1 / 60) === 1) one++;
  assert.equal(one, 1); assert.equal(m.ammo, 1); assert.ok(m.reloadT >= 0, 'la suivante est en route');
  assert.ok(A.tryFire(m, T, now + 1)); assert.equal(m.reloadT, -1); assert.equal(m.ammo, 0);
});

test('une Sourdine (54) s\'endort en 3 touches au corps, 2 au point faible ; un Pantouflard (18) en une', () => {
  const T = TOOLS.pichenette, need = (hp, weak, d = 15) => { let n = 0; while (hp > 0) { hp -= A.damageAt(T, d, weak); n++; } return n; };
  assert.equal(need(54, false), 3); assert.equal(need(54, true), 2); assert.equal(need(18, false), 1);
  assert.equal(A.damageAt(T, 35, false), 18); near(A.damageAt(T, 60, false), 18 * 0.6, 1e-9); near(A.damageAt(T, 90, false), 18 * 0.6, 1e-9);
});

test('dispersion : viser et s\'accroupir resserrent, enchaîner et marcher élargissent', () => {
  const T = TOOLS.pichenette, s = (a, b, v, c) => A.spreadOf(T, a, b, v, c);
  near(s(1, 0, 0, false), 0.35, 1e-9); near(s(0, 0, 0, false), 1.6, 1e-9);
  assert.ok(s(1, 0.5, 0, false) > s(1, 0, 0, false)); assert.ok(s(1, 0, 4, false) > s(1, 0, 0, false)); assert.ok(s(1, 0, 0, true) < s(1, 0, 0, false));
  const { m } = hold(T, 2, 60); assert.ok(m.bloom <= T.bloomMax + 1e-9 && m.bloom > 0.1, `élargissement ${m.bloom}`);
  for (let i = 0; i < 150; i++) A.stepMag(m, T, 1 / 60); assert.equal(m.bloom, 0);
});

test('déviation : reste dans le cône, direction unitaire, dans tous les sens', () => {
  for (const d of [[0, 0, -1], [0.6, 0.5, -0.62], [1, 0, 0], [0.1, -0.9, 0.2]]) {
    const l = Math.hypot(...d); let up = 0, right = 0;
    for (let i = 0; i < 200; i++) {
      const o = { x: d[0] / l, y: d[1] / l, z: d[2] / l }, b = { ...o }; A.deviate(o, 2, (i % 10) / 10, i / 200);
      near(Math.hypot(o.x, o.y, o.z), 1, 1e-9); const a = Math.acos(Math.min(1, o.x * b.x + o.y * b.y + o.z * b.z)) * 180 / Math.PI; assert.ok(a <= 2.001, `${a}°`);
      if (o.y > b.y + 1e-5) up++; if (o.x * -b.z + o.z * b.x > 1e-5) right++;
    }
    assert.ok(up > 40 && up < 160 && right > 40 && right < 160, `${up}/${right}`);
  }
});

test('recul : vers le haut, atténué accroupi, jamais répétitif de côté', () => {
  const T = TOOLS.pichenette, o = {}, sides = new Set();
  for (let n = 1; n <= 12; n++) { A.recoilOf(T, n, 1, false, o); assert.ok(o.up > 0.3 && o.up < 0.7); assert.ok(Math.abs(o.side) <= T.recoilSide); sides.add(Math.sign(o.side)); const u = o.up; A.recoilOf(T, n, 1, true, o); assert.ok(o.up < u); }
  assert.equal(sides.size, 2);
});

test('trajectoire tendue : le filet arrive où l\'on vise, dénivelé compris', () => {
  const T = TOOLS.epuisette;
  for (const [d, h] of [[6, 0], [14, 2.5], [22, -3], [27, 0]]) {
    const p = A.lobPitch(d, h, T.speed, T.gravity); assert.ok(Number.isFinite(p), `${d} m`);
    const b = { x: 0, y: 0, z: 0, vx: Math.cos(p) * T.speed, vy: Math.sin(p) * T.speed, vz: 0 }; while (b.x < d) A.flyStep(b, T.gravity, 1 / 120);
    near(b.y, h, 0.15, `à ${d} m :`);
  }
  assert.ok(Number.isNaN(A.lobPitch(400, 0, 26, 6)));
});

test('innocents : cylindre touché, frôlé, dépassé ou trop loin', () => {
  const r = (dx, max = 50, dy = 0) => { const l = Math.hypot(dx, dy, 1); return A.rayCylinder(0, 1.5, 0, dx / l, dy / l, -1 / l, 0, -10, 0.45, 0, 1.85, max); };
  near(r(0), 9.55, 1e-6); assert.equal(r(0.1), -1); assert.equal(r(0, 8), -1); assert.equal(r(0, 50, 0.2), -1, 'au-dessus de la tête');
  assert.equal(A.rayCylinder(0, 1.5, 0, 0, 0, 1, 0, -10, 0.45, 0, 1.85, 50), -1, 'derrière');
  assert.equal(A.rayCylinder(0, 1, -10, 0, 0, -1, 0, -10, 0.45, 0, 1.85, 50), 0, 'dedans');
  near(A.missDistance(0, 1.5, 0, 0, 0, -1, 30, 2, 0, -10), 2, 1e-9); near(A.missDistance(0, 1.5, 0, 0, 0, -1, 5, 0, 0, -10), 5, 1e-9);
  assert.equal(A.missDistance(0, 6, 0, 0, 0, -1, 30, 0, 0, -10), Infinity);
  assert.equal(A.missDistance(0, 1.5, 0, 0, 0, -1, 30, 0.3, 0, 0.9), Infinity, 'un ami juste derrière le tireur'); near(A.missDistance(0, 1.5, 0, 0, 0, -1, 30, 0.5, 0, -1), 0.5, 1e-9);
});

test('Sang-froid : seul compte un passant placé avant la cible, ou près du tireur', () => {
  const g = (len, x, z) => A.grazes(0, 1.5, 0, 0, 0, -1, len, x, 0, z, 2.5);
  assert.equal(g(10, 1, -6), true, 'entre le tireur et la cible'); assert.equal(g(10, 1, -11), false, 'juste derrière la cible'); assert.equal(g(10, 3, -6), false, 'à l’écart');
  assert.equal(A.riskLen(20, true), 20); assert.equal(A.riskLen(60, false), A.NEAR_REACH); assert.equal(A.riskLen(5, false), 5);
  assert.equal(g(A.riskLen(60, false), 0.5, -25), false, 'tir perdu : la rue au loin ne compte pas'); assert.equal(g(A.riskLen(60, false), 0.5, -8), true);
});

test('précision affichée : jamais le but atteint quand la médaille manque', () => {
  const r = { foes: 9, shots: 62, hits: 37, weak: 0, nets: 0, blinds: 0, jumps: 0, near: 0, ko: 0, combo: 0 }, eye = A.medalsOf('bbp_la', r).find((m) => m.id === 'eye');
  assert.equal(A.accPct(r), 59); assert.equal(eye.got, false); assert.ok(!/60/.test(eye.mine)); assert.equal(A.accPct({ shots: 10, hits: 6 }), 60); assert.equal(A.accPct({ shots: 100, hits: 57 }), 57);
});

test('prises des outils : une par outil, et la clé tourne d’autant de tours que la main, sans jamais reculer', () => {
  assert.deepEqual(Object.keys(GRIPS).sort(), Object.keys(TOOLS).sort());
  for (const [id, h] of Object.entries(GRIPS)) {
    assert.ok(h.size >= 1 && h.main.length === 3 && h.two.length === 3 && (h.wind === null || h.wind.length === 4), id); let p = 0;
    for (let k = 0; k <= 1.0001; k += 0.01) { const w = windOf(k, h.turns), m = wristOf(k, h.turns); assert.ok(w >= p - 1e-9 && w <= h.turns + 1e-9, `${id} ${k}`); assert.ok(m >= 0 && m <= 1 + 1e-9); p = w; }
    assert.equal(windOf(0, h.turns), 0); assert.equal(windOf(1, h.turns), h.turns); assert.equal(wristOf(0, h.turns), 0); assert.equal(wristOf(1, h.turns), 0);
  }
});

test('aplomb : rien pendant 4 s, puis plein en 4 s ; la clémence vient au 2e et au 4e étourdissement', () => {
  let a = 0, t = 0; while (a < 100) { a = A.regenStep(a, t, 1 / 60); t += 1 / 60; if (t < 3.9) assert.equal(a, 0); }
  near(t, 8, 0.1); assert.equal(A.regenStep(100, 99, 1), 100);
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(A.mercy), [1, 1, 0.75, 0.75, 0.55, 0.55]);
});

test('médailles : trois, gagnées une fois pour toutes, avec le but et le résultat du joueur', () => {
  const best = A.medalsOf({ near: 0, shots: 10, hits: 6, nets: 4, foes: 3 }), bad = A.medalsOf({ near: 1, shots: 10, hits: 5, nets: 3, foes: 3 });
  assert.deepEqual(best.map((m) => m.got), [true, true, true]); assert.deepEqual(bad.map((m) => m.got), [false, false, false]);
  assert.equal(A.medalsOf({ near: 0, shots: 0, hits: 0, foes: 2 })[1].got, true, 'tout au filet');
  assert.equal(A.medalsOf({ near: 0, shots: 100, hits: 59, foes: 2 })[1].mine, 'vous : 59 %');
  const r = A.mergeBest(A.mergeBest(null, best), bad); assert.deepEqual(r, { calm: 1, eye: 1, stunt: 1, n: 2 }); assert.ok(A.complete(r)); assert.ok(!A.complete({ calm: 1, eye: 1 }));
  const q = A.mergeBest(A.mergeBest(null, best, { shots: 10, hits: 6, sec: 120 }), bad, { shots: 10, hits: 5, sec: 90 }); assert.equal(q.acc, 60); assert.equal(q.sec, 90);
  for (const id in LOADOUTS) { const s = A.STUNTS[id]; assert.ok(s && s.goal > 1, id); assert.ok(s.ask.length <= 26 && s.label.length <= 16, id); const m = A.medalsOf({ foes: 1, [s.stat]: s.goal }, id)[2]; assert.ok(m.got, id); assert.ok(!A.medalsOf({ foes: 1, [s.stat]: s.goal - 1 }, id)[2].got, id); }
});

test('aide à la visée : écart signé et aimant qui s\'éteint au bord du cône ; souris sans aide', () => {
  const o = {}; A.aimError(0, 1.5, 0, 0, 0, 0, 1.5, -10, o); near(o.a, 0, 1e-9);
  A.aimError(0, 1.5, 0, 0, 0, 1, 1.5, -10, o); assert.ok(o.yaw < 0, 'cible à droite : lacet négatif'); A.aimError(0, 1.5, 0, 0, 0, 0, 2.5, -10, o); assert.ok(o.pitch < 0, 'cible en haut : la caméra monte (pitch vers le bas positif)');
  A.aimError(0, 0, 0, Math.PI - 0.01, 0, 0.05, 0, 10, o); assert.ok(Math.abs(o.yaw) < 0.1, 'passage par ±180°');
  assert.equal(A.magnet(0, 12), 1); assert.equal(A.magnet(7 * Math.PI / 180, 12), 0); assert.ok(A.magnet(0.03, 12) > 0.3);
  assert.equal(ASSIST.kbd.cone, 0);
});

test('outils confiés : la première mission commence avec la Pichenette seule, l\'Épuisette vient au second combat', () => {
  for (const id of ['bbp_la', 'tls_bbp_voix']) { assert.deepEqual(loadoutAt(id, 0), ['pichenette']); assert.deepEqual(loadoutAt(id, 1), ['pichenette']); assert.deepEqual(loadoutAt(id, 2), ['pichenette', 'epuisette']); }
  for (const id of ['bbp_tour', 'tls_bbp_diva']) assert.deepEqual(loadoutAt(id, 0), LOADOUTS[id]);
  assert.deepEqual(loadoutAt('inconnue'), ['pichenette']);
  for (const l of Object.values(LOADOUTS)) for (const t of l) assert.ok(TOOLS[t]);
  assert.ok(PLAYER.stow > PLAYER.draw);
});
