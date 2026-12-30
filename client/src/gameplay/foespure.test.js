// Adversaires des missions armées : vagues, jetons, équité, chemins, abris, tirs, onde, Grand Métronome, données.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rng, unroll, createWaves, createTokens, mayAttack, warnTime, createGrid, behindCover, pickCover, aimAt, skew, missAngle, segToPole, raySphere, rayPole, waveTouch, createBossClock, DIVA_SCORE, createPicker } from './foespure.js';
import { ROLES, LIVE, FAIR, SCENES, LINES, VILLAIN } from '../../../shared/foes.js';
import { MISSIONS as PARIS } from '../../../shared/cities/paris/missions.js';
import { MISSIONS as TOULOUSE } from '../../../shared/cities/toulouse/missions.js';

const HUMANS = ['sourdine', 'pantoufle'];
const eachScene = (fn) => { for (const m in SCENES) for (const s in SCENES[m]) fn(SCENES[m][s], m, +s); };

test('vagues : rôles mêlés, total et restants comptent la file d’attente', () => {
  assert.deepEqual(unroll({ sourdine: 2, cornet: 1, pantoufle: 1 }), ['sourdine', 'pantoufle', 'cornet', 'sourdine']);
  const W = createWaves([{ at: 'start', sourdine: 5, pantoufle: 1 }, { at: 1, cornet: 2 }], 4);
  assert.equal(W.total, 8);
  assert.equal(W.advance(0), 0);
  let up = 0; while (W.pull(up)) up++;
  assert.equal(up, 4, 'pas plus de 4 à la fois');
  assert.equal(W.queued, 2);
  assert.equal(W.remaining(up), 8);
  up = 1; // trois battus : il en reste 1 debout et 2 en attente, la vague « at: 1 » ne part pas
  assert.equal(W.advance(up), -1);
  while (W.pull(up)) up++;
  assert.equal(up, 3);
  assert.equal(W.advance(2), -1);
  assert.equal(W.advance(1), 1);
  assert.equal(W.remaining(1), 3);
  W.add({ cornet: 2 });
  assert.equal(W.total, 10);
});

test('vagues : le total ne dépend pas de la qualité, et tout finit par entrer', () => {
  eachScene((sc) => {
    const seen = [];
    for (const q of ['low', 'medium', 'high']) {
      const W = createWaves(sc.w, LIVE[q]); let up = 0, n = 0, max = 0;
      for (let i = 0; i < 200 && (up || W.remaining(up)); i++) { W.advance(up); while (W.pull(up)) { up++; n++; } max = Math.max(max, up); if (up) up--; }
      assert.ok(max <= LIVE[q]); assert.equal(n, W.total); seen.push(n);
    }
    assert.equal(new Set(seen).size, 1);
  });
});

test('jetons : jamais plus de deux attaquants ; un jeton oublié expire', () => {
  const T = createTokens(FAIR.shooters);
  assert.ok(T.take('a', 0)); assert.ok(T.take('b', 0)); assert.ok(!T.take('c', 0)); assert.ok(T.take('a', 1));
  T.free('a'); assert.ok(T.take('c', 1)); assert.ok(!T.take('a', 2));
  assert.ok(T.take('a', 9), 'jetons expirés');
  assert.ok(T.count <= 2);
});

test('équité : rien juste après la sortie de l’écran, rien au réveil, visibles d’abord ; annonce d’au moins 0,55 s', () => {
  const g = FAIR.offscreenGrace, base = { grace: g, hushed: false, safe: false, visibleAttackers: 0 };
  assert.ok(mayAttack({ ...base, off: 0 }));
  assert.ok(!mayAttack({ ...base, off: 0.1 }));
  assert.ok(!mayAttack({ ...base, off: g - 0.01 }));
  assert.ok(mayAttack({ ...base, off: g + 0.1 }));
  assert.ok(!mayAttack({ ...base, off: g + 0.1, visibleAttackers: 1 }));
  assert.ok(!mayAttack({ ...base, off: 0, hushed: true }));
  assert.ok(!mayAttack({ ...base, off: 0, safe: true }));
  for (const r in ROLES) { const w = ROLES[r].shot?.warn ?? ROLES[r].bump?.warn; if (w) for (const off of [0, 3]) for (const e of [false, true]) assert.ok(warnTime(w, FAIR.minWarn, off, e) >= 0.55); }
});

test('grille : contourne un mur, ne coupe pas les coins, dit non sans passage, ligne droite en un point', () => {
  const G = createGrid(100, -50, 12, 1), out = new Float32Array(24);
  for (let z = -61; z <= -39; z++) for (let x = 89; x <= 111; x++) G.block[G.idx(x, z)] = 0;
  assert.equal(G.path(92, -50, 108, -50, out), 1); assert.equal(out[0], 108);
  for (let z = -57; z <= -39; z++) G.block[G.idx(100, z)] = 1; // mur, passage en bas
  const n = G.path(92, -50, 108, -50, out);
  assert.ok(n >= 2 && n <= 12);
  let px = 92, pz = -50, L = 0;
  for (let i = 0; i < n; i++) { assert.ok(G.line(px, pz, out[i * 2], out[i * 2 + 1]), 'tronçon ' + i); L += Math.hypot(out[i * 2] - px, out[i * 2 + 1] - pz); px = out[i * 2]; pz = out[i * 2 + 1]; }
  assert.equal(px, 108); assert.equal(pz, -50); assert.ok(L < 27, 'détour raisonnable : ' + L);
  for (let z = -62; z <= -38; z++) { const i = G.idx(100, z); if (i >= 0) G.block[i] = 1; }
  assert.equal(G.path(92, -50, 108, -50, out), 0);
  const i = G.near(100, -50); assert.ok(i >= 0 && Math.abs(G.wx(i) - 100) === 1);
});

test('abri : la place est derrière la caisse, vue du joueur', () => {
  const rnd = rng(7), o = { x: 0, z: 0 };
  for (let k = 0; k < 200; k++) {
    const c = { x: 5, z: -3, rot: rnd() * 6.28, hw: 0.55 + rnd() * 0.5, hd: 0.55 }, a = rnd() * 6.28, tx = 5 + Math.cos(a) * 14, tz = -3 + Math.sin(a) * 14;
    behindCover(c, tx, tz, o);
    const co = Math.cos(c.rot), si = Math.sin(c.rot), dx = o.x - 5, dz = o.z + 3, lx = dx * co - dz * si, lz = dx * si + dz * co;
    assert.ok(Math.abs(lx) >= c.hw + 0.5 || Math.abs(lz) >= c.hd + 0.5, 'hors de la caisse');
    assert.ok(Math.hypot(o.x - tx, o.z - tz) > 14.5, 'du côté opposé au joueur');
  }
  const covers = [{ x: 10, z: 0, rot: 0, hw: 0.6, hd: 0.6 }, { x: 0, z: 14, rot: 0, hw: 0.6, hd: 0.6 }, { x: 2, z: 0, rot: 0, hw: 0.6, hd: 0.6 }];
  assert.equal(pickCover(covers, { x: 12, z: 1 }, { x: 0, z: 0 }, [8, 22]), 0);
  assert.equal(pickCover(covers, { x: 12, z: 1 }, { x: 0, z: 0 }, [8, 22], (i) => i === 0), 1);
  assert.equal(pickCover(covers, { x: 12, z: 1 }, { x: 0, z: 0 }, [8, 22], null, () => false), -1);
});

test('tir : anticipation, écart voulu, distance à la capsule du joueur', () => {
  const o = { x: 0, y: 0, z: 0 };
  aimAt(0, 1.3, 0, 0, 1.1, -16, 3, 0, 16, 1, o);
  assert.ok(Math.abs(Math.hypot(o.x, o.y, o.z) - 1) < 1e-9); assert.ok(o.x > 0.15 && o.z < 0);
  aimAt(0, 1.3, 0, 0, 1.3, -10, 0, 0, 16, 1, o); skew(o, missAngle(10, 1.6));
  const d = segToPole(0, 1.3, 0, o.x * 12, 1.3, o.z * 12, 0, 0.2, 1.6, -10);
  assert.ok(d > 1.4 && d < 1.7, 'passe à 1,6 m : ' + d);
  assert.ok(segToPole(-3, 1, 0, 3, 1, 0, 0, 0.2, 1.6, 0) < 1e-6);
  assert.ok(Math.abs(segToPole(-3, 2.6, 0, 3, 2.6, 0, 0, 0.2, 1.6, 0) - 1) < 1e-6, 'passe au-dessus');
  assert.ok(Math.abs(segToPole(-3, 1, 0, -2, 1, 0, 0, 0.2, 1.6, 0) - 2) < 1e-6, 'pas encore arrivé');
});

test('rayons : sphère et capsule, comparées à une marche de 1 mm', () => {
  const rnd = rng(3);
  for (let k = 0; k < 300; k++) {
    const a = rnd() * 6.283, dy = (rnd() - 0.5) * 0.5, h = Math.sqrt(1 - dy * dy), dx = Math.cos(a) * h, dz = Math.sin(a) * h, ox = -dx * 3 + (rnd() - 0.5) * 0.9, oy = 1 - dy * 3 + (rnd() - 0.5), oz = -dz * 3 + (rnd() - 0.5) * 0.9;
    let ref = -1, near = 9;
    for (let t = 0; t < 6; t += 0.001) { const x = ox + dx * t, y = oy + dy * t, z = oz + dz * t, q = Math.max(0.5, Math.min(1.5, y)); const m = Math.hypot(x, y - q, z); if (m < near) near = m; if (m <= 0.35) { ref = t; break; } }
    const t = rayPole(ox, oy, oz, dx, dy, dz, 0, 0, 0.5, 1.5, 0.35);
    if (ref < 0) assert.ok(t < 0 || near < 0.352, 'manque à ' + near); else assert.ok(Math.abs(t - ref) < 0.02, `${t} / ${ref}`);
  }
  assert.ok(Math.abs(raySphere(0, 0, 0, 1, 0, 0, 5, 0, 0, 1) - 4) < 1e-9);
  assert.equal(raySphere(0, 0, 0, -1, 0, 0, 5, 0, 0, 1), -1);
});

test('onde : une seule touche, évitée en sautant ou en roulant ; un vrai saut suffit', () => {
  const W = ROLES.grand.wave, dt = 1 / 60;
  const run = (jumpAt, roll) => {
    let r = 0; const got = [];
    for (let t = 0; t < 3.2; t += dt) { // joueur à 9 m ; saut du jeu : 4,9 m/s, gravité 14
      const j = t - jumpAt, hy = j > 0 ? Math.max(0, 4.9 * j - 7 * j * j) : 0, r1 = r + W.speed * dt, e = waveTouch(r, r1, 9, hy, W.h, roll && Math.abs(t - 9 / 7) < 0.12);
      if (e) got.push(e); r = r1;
    }
    return got;
  };
  const at = 9 / W.speed;
  assert.deepEqual(run(99, false), ['hit']);
  assert.deepEqual(run(at - 0.35, false), ['jump']);
  assert.deepEqual(run(at - 0.12, false), ['jump']); assert.deepEqual(run(at - 0.55, false), ['jump']);
  assert.deepEqual(run(99, true), ['dodge']);
});

test('Grand Métronome : 3 s d’attaque PUIS l’ouverture, sans chevauchement ; onde au 3e temps annoncée', () => {
  const b = createBossClock(ROLES.grand), W = ROLES.grand.wave; let t = 0, hop = -1, ring = -1, op = -1, cl = -1;
  for (; t < 6; t += 1 / 60) { const e = b.step(1 / 60); if (e.hop && hop < 0) hop = t; if (e.ring && ring < 0) ring = t; if (e.opened && op < 0) op = t; if (e.closed && cl < 0) cl = t; assert.ok(!(e.ring && b.open)); }
  assert.ok(Math.abs(ring - 2 * W.beat) < 0.05); assert.ok(ring - hop >= 0.55, 'annonce ' + (ring - hop));
  assert.ok(Math.abs(op - 3) < 0.05); assert.ok(Math.abs(cl - op - ROLES.grand.open) < 0.06);
});

test('Grand Métronome : façade fermée presque insensible, plafond par ouverture, renforts à 66 % et 33 %', () => {
  const b = createBossClock(ROLES.grand);
  assert.ok(Math.abs(b.hurt(18, false) - 18 * 0.15) < 1e-9);
  while (!b.open) b.step(0.02);
  let got = 0; for (let i = 0; i < 20; i++) got += b.hurt(36, true);
  assert.equal(got, ROLES.grand.cap);
  let calls = 0, guard = 0;
  while (b.aplomb > 0 && guard++ < 60000) { const e = b.step(1 / 60); if (e.call) calls++; if (b.open) b.hurt(4, true); }
  assert.equal(calls, 2); assert.equal(b.aplomb, 0);
  const c = createBossClock(ROLES.grand); c.step(0.1); assert.ok(c.force(2)); assert.ok(c.open); assert.ok(!c.force(2));
});

test('Grand Métronome : il accélère à chaque étape, l’annonce de l’onde reste lisible', () => {
  const W = ROLES.grand.wave, b = createBossClock(ROLES.grand); let last = 9;
  for (let st = 0; st < 3; st++) {
    b.stage = st; const B = b.beatSec; assert.ok(B < last, 'étape ' + st); last = B; assert.ok(B >= 0.6);
    while (b.phase !== 'attack' || b.t > 0.02) b.step(1 / 60);
    let t = 0, hop = -1, ring = -1; const n = b.stage; while (!b.open && t < 9) { const e = b.step(1 / 60); t += 1 / 60; if (e.hop && hop < 0) hop = t; if (e.ring && ring < 0) ring = t; }
    assert.equal(b.stage, n); assert.ok(Math.abs(t - W.beats * B) < 0.05, `attaque ${t}`); assert.ok(ring - hop >= 0.5, `annonce ${ring - hop}`);
  }
});

test('Grand Métronome : 50 à 150 s pour un joueur moyen, jamais sous 40 s pour un tireur parfait', () => {
  const play = (acc) => { // Pichenette : 4,5 tirs/s, chargeur de 12, recharge 1,1 s, point faible ×2 ; rnd fixe
    const b = createBossClock(ROLES.grand), rnd = rng(11); let t = 0, cd = 0, mag = 12;
    while (b.aplomb > 0 && t < 400) {
      const dt = 1 / 60, was = b.open; b.step(dt); t += dt; cd -= dt;
      if (b.open && !was) { cd = 0.35; if (mag < 12) mag = 12; } // recharge pendant l'attaque, temps de réaction
      if (b.open && cd <= 0) { if (mag > 0) { mag--; cd += 1 / 4.5; if (rnd() < acc) b.hurt(36, true); } else { mag = 12; cd = 1.1; } }
    }
    return t;
  };
  const best = play(1), mid = play(0.6), low = play(0.35);
  assert.ok(best >= 40, 'parfait ' + best); assert.ok(mid >= 50 && mid <= 150, 'moyen ' + mid); assert.ok(low <= 150, 'débutant ' + low);
});

test('données : combats cohérents avec les missions, points de reprise dans la zone, rôles connus', () => {
  const byId = new Map([...PARIS, ...TOULOUSE].map((m) => [m.id, m]));
  eachScene((sc, id, i) => {
    assert.ok(sc.w[0].at === 'start'); assert.ok(sc.covers >= 4);
    for (const w of sc.w) for (const k in w) if (k !== 'at') assert.ok(ROLES[k], k);
    if (sc.w.some((w) => w.grand)) assert.ok(sc.help);
    const m = byId.get(id); if (!m) return; // missions livrées par le lot D
    const s = m.steps[i]; assert.equal(s.kind, 'combat', id + ' ' + i);
    const d = Math.hypot(sc.cp[0] - s.x, sc.cp[1] - s.z);
    assert.ok(d < s.radius - 2, `${id} ${i} : reprise à ${d.toFixed(1)} m pour un rayon de ${s.radius}`);
  });
  for (const id of ['bbp_la', 'tls_bbp_voix']) { const first = SCENES[id][0]; assert.ok(first.ease); assert.ok(createWaves(first.w, 8).total <= 4); assert.ok(!first.w.some((w) => w.cornet || w.metronome || w.grand)); }
});

test('données : 5 touches au moins avant d’être sonné ; un humain au moins pour se rendre ; répliques courtes et propres', () => {
  for (const r in ROLES) { const d = ROLES[r].shot?.dmg ?? ROLES[r].bump?.dmg ?? 0; assert.ok(d <= 20, r); }
  assert.ok(HUMANS.every((r) => ROLES[r].aplomb <= 54));
  for (const k in LINES) { assert.equal(LINES[k].length, 5, k); for (const l of LINES[k]) { assert.ok(l.length <= 32, l); assert.ok(!/tu[ée]|mort|tête|munition/i.test(l), l); } }
});

test('mise en scène : entrées connues, première vague sans surprise ; un appel du chef par mission, court et propre', () => {
  eachScene((sc, id, i) => {
    if (sc.from) { assert.ok(sc.from.length <= sc.w.length, `${id} ${i}`); assert.equal(sc.from[0], '', 'la première vague est toujours en vue'); for (const h of sc.from) assert.ok(['', 'crate', 'back'].includes(h), h); }
    if (sc.tough) assert.ok(sc.tough > 1 && sc.tough <= 1.5 && sc.ease, 'voleurs plus tenaces : seulement au premier combat');
    if (sc.cast) assert.ok(sc.cast === 'diva' && sc.w.some((w) => w.grand));
  });
  for (const id in SCENES) { const v = VILLAIN[id]; assert.ok(v?.who, id); assert.equal(v.lines.length, 2); for (const l of v.lines) { assert.ok(l.length <= 60, l); assert.ok(!/tu[ée]r|mort|tête|munition/i.test(l), l); } }
});

test('Grand Métronome de la Diva : sa propre partition, aussi lisible que l’autre (chaque onde annoncée, puis une ouverture)', () => {
  assert.equal(DIVA_SCORE.rings.length, 3); assert.equal(DIVA_SCORE.fans.length, 3);
  for (let s = 0; s < 3; s++) { for (const b of DIVA_SCORE.rings[s]) { assert.ok(b >= 0 && b < 4); assert.ok(!DIVA_SCORE.fans[s].includes(b), 'jamais une onde et un éventail sur le même temps'); } }
  const b = createBossClock(ROLES.grand, DIVA_SCORE); let t = 0, open = 0, was = false;
  for (; t < 30; t += 1 / 60) { b.step(1 / 60); if (b.open && !was) open++; was = !!b.open; }
  assert.ok(open >= 3, `ouvertures en 30 s : ${open}`);
});

test('répliques : jamais une des deux dernières, listes indépendantes', () => {
  const pick = createPicker(rng(5)), a = ['a', 'b', 'c', 'd', 'e'], one = ['x'], got = [];
  for (let i = 0; i < 300; i++) { got.push(pick(a)); assert.equal(pick(one), 'x'); }
  for (let i = 2; i < got.length; i++) assert.ok(got[i] !== got[i - 1] && got[i] !== got[i - 2], `n° ${i}`);
  assert.equal(new Set(got).size, 5);
});

test('premier combat : un voleur après l’autre, une Pantoufle dans le dos pour finir', () => {
  for (const id of ['bbp_la', 'tls_bbp_voix']) {
    const { w, from, tough } = SCENES[id][0];
    assert.deepEqual(w, [{ at: 'start', sourdine: 2 }, { at: 0, sourdine: 1 }, { at: 0, pantoufle: 1 }], id);
    assert.equal(from[2], 'back', id); assert.equal(tough, 1.5, id);
  }
});

test('trajets à pied : jamais plus de 100 m d’affilée', () => {
  for (const m of [...PARIS, ...TOULOUSE].filter((q) => q.type === 'agent')) {
    let p = m.start; for (const s of m.steps) { const d = Math.hypot(s.x - p.x, s.z - p.z); assert.ok(d <= 100, `${m.id} : ${d.toFixed(0)} m`); p = s; }
  }
});
