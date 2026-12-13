// Tests purs (ni navigateur ni GPU) du calage des monuments de Paris sur le relief (fitGround, kit.js) : chaque
// monument est construit avec le vrai Builder deux fois, sur un sol plat puis sur un sol en pente (pente de 2 %,
// bosse et ondulation, ~±2 m sur l'emprise), et l'on vérifie que ce qui touchait le sol à plat le touche encore.
// node --test client/src/monuments/relief-monuments.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Builder, P, wing, perron, fitGround } from './kit.js';
import { buildHotelInvalides } from './paris/invalides.js';
import { buildCourCarree, buildCarrousel, buildLouvre } from './paris/louvre.js';
import { DEFS as CITY } from './paris/city.js';
import { DEFS as CIVIC } from './paris/civic.js';
import { DEFS as CULTURE } from './paris/culture.js';
import { DEFS as CHURCHES } from './paris/churches.js';

const SLOPE = (x, z) => 0.02 * x - 0.015 * z + 0.6 * Math.sin(z / 19) * Math.cos(x / 23);
function build(fn, { far = true, ground } = {}) {
  const boxes = [], circles = [], B = new Builder({ far, seg: 1, seed: 7 });
  const m = {
    B, far, hi: !far, kit: { glassLouvre: new THREE.MeshBasicMaterial() }, add() {}, onUpdate() {}, platform() {}, belvedere() {}, ll: () => [0, 0],
    collide: { box: (x, z, hw, hd, ry = 0, bottom = -1e3, top = 1e4) => boxes.push({ x, z, hw, hd, ry, bottom, top }), circle: (x, z, r, bottom = -1e3, top = 1e4) => circles.push({ x, z, r, bottom, top }) },
  };
  if (ground) m.ground = ground;
  const res = fn(m);
  return { B, boxes, circles, res };
}
// plus bas point de la géométrie par sous-case de 0,5 m, échantillonné le long des arêtes (tous les 0,25 m) ; les faces
// tournées vers le bas (dessous d'un volume, invisible : leur diagonale traverse l'emprise) sont ignorées
const facesDown = (P, i) => {
  const ux = P[i + 3] - P[i], uy = P[i + 4] - P[i + 1], uz = P[i + 5] - P[i + 2], vx = P[i + 6] - P[i], vy = P[i + 7] - P[i + 1], vz = P[i + 8] - P[i + 2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; return ny < -0.9 * Math.hypot(nx, ny, nz);
};
function lowest(B) {
  const sub = new Map();
  for (const c of B.chunks) for (let i = 0; i < c.P.length; i += 9) for (const [u, v] of (facesDown(c.P, i) ? [] : [[0, 3], [3, 6], [6, 0]])) {
    const ax = c.P[i + u], ay = c.P[i + u + 1], az = c.P[i + u + 2], bx = c.P[i + v], by = c.P[i + v + 1], bz = c.P[i + v + 2];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay, bz - az) / 0.25));
    for (let j = 0; j <= n; j++) {
      const t = j / n, x = ax + (bx - ax) * t, y = ay + (by - ay) * t, z = az + (bz - az) * t, k = Math.floor(x * 2) * 1e6 + Math.floor(z * 2);
      const e = sub.get(k); if (!e || y < e.y) sub.set(k, { x, y, z, i: Math.floor(x * 2), j: Math.floor(z * 2) });
    }
  }
  return sub;
}
// Ce qui était posé au sol avant le calage (construction sans relief : plus bas point à moins de 0,2 m du pied) doit,
// sur la pente, avoir un appui : le plus bas point de son voisinage (± 0,5 m, une jupe ou un socle voisin compte) à
// moins de `tol` au-dessus du sol.
function floating(fn, far, tol = 0.35, skip = () => false) {
  const flat = lowest(build(fn, { far }).B), slope = lowest(build(fn, { far, ground: SLOPE }).B), out = [];
  for (const [k, p] of slope) {
    if (skip(p.x, p.z)) continue;
    const f = flat.get(k); if (!f || Math.abs(f.y) > 0.2) continue;
    let lo = Infinity; for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) { const q = slope.get((p.i + di) * 1e6 + p.j + dj); if (q) lo = Math.min(lo, q.y - SLOPE(q.x, q.z)); }
    if (lo > tol) out.push([+p.x.toFixed(1), +p.z.toFixed(1), +lo.toFixed(2)]);
  }
  return out.sort((a, b) => b[2] - a[2]);
}

const FIT = {
  hotelinvalides: buildHotelInvalides, saintlazare: CITY.saintlazare, garedunord: CITY.garedunord, moulinrouge: CITY.moulinrouge,
  courcarree: buildCourCarree, carrousel: buildCarrousel, louvre: buildLouvre, luxembourg: CIVIC.luxembourg, hoteldeville: CIVIC.hoteldeville,
  pompidou: CULTURE.pompidou, saintsulpice: CHURCHES.saintsulpice,
};

// Niveau proche (celui qu'on voit depuis la rue). Le niveau lointain omet des faces cachées (intérieur des halles) :
// il est vérifié en jeu, avec un test de visibilité (tools/out/relief/apres/monuments-autres/monu3.js).
test('relief : rien de ce qui touchait le sol sans relief ne flotte sur une pente (11 monuments, niveau proche)', () => {
  for (const [id, fn] of Object.entries(FIT)) for (const far of [false]) {
    // cour Napoléon (pyramide, bassins) : laissée au niveau du pied, son sol réel est plat (écart < 0,2 m, voir monu3)
    const f = floating(fn, far, 0.35, id === 'louvre' ? (x, z) => Math.hypot(x, z) < 62 : undefined);
    assert.equal(f.length, 0, `${id} (${far ? 'loin' : 'près'}) : ${f.length} points flottants, pires ${JSON.stringify(f.slice(0, 4))}`);
  }
});

test('relief : canons des Invalides, sculptures de Saint-Lazare et manches à air de Pompidou posés sur le sol, collisions comprises', () => {
  for (const [fn, r, h, n] of [[buildHotelInvalides, 1.3, 2.5, 16], [CITY.saintlazare, 0.9, 6, 2], [CULTURE.pompidou, 1.5, 8, 4]]) {
    const { B, circles } = build(fn, { far: false, ground: SLOPE });
    const objs = circles.filter((c) => Math.abs(c.r - r) < 1e-6);
    assert.equal(objs.length, n);
    const pts = [...lowest(B).values()];
    for (const c of objs) {
      // pied de la collision = sol (à 0,1 m près, sous le point bas de l'emprise) ; haut = pied + hauteur
      const g = Math.min(...[[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]].map(([dx, dz]) => SLOPE(c.x + dx, c.z + dz)));
      assert.ok(Math.abs(c.bottom + 10 - g) < 0.25 || Math.abs(c.bottom + 1 - g) < 0.25, `pied de collision (${c.x.toFixed(1)}, ${c.z.toFixed(1)}) : ${c.bottom} pour un sol à ${g.toFixed(2)}`);
      assert.ok(c.top > g + 1.5 && c.top < g + h + 0.5, `haut de collision ${c.top} pour un sol à ${g.toFixed(2)}`);
      // géométrie : point bas sous l'objet à 0,1 m du sol au plus (ni flottant, ni sous le sol de plus de 0,3 m)
      const near = pts.filter((p) => Math.hypot(p.x - c.x, p.z - c.z) < r + 0.2);
      const gap = Math.min(...near.map((p) => p.y - SLOPE(p.x, p.z)));
      assert.ok(gap <= 0.1 && gap > -0.35, `objet en (${c.x.toFixed(1)}, ${c.z.toFixed(1)}) : écart au sol ${gap.toFixed(2)} m`);
    }
  }
});

test('relief : porches (seuil au sol moyen) et marches de perron jusqu\'au sol', () => {
  // aile de 120 m, pente de 3 % en long et 1,5 % en travers : chaque seuil à moins de 0,3 m du sol de part et d'autre
  const ground = (x, z) => 0.03 * x + 0.015 * z;
  for (const far of [true, false]) {
    const B = new Builder({ far, seg: 1, seed: 3 }), boxes = [];
    const m = { B, far, ground, collide: { box: (x, z, hw, hd, ry, bottom = -1e3) => boxes.push({ x, bottom }), circle() {} } };
    fitGround(m);
    wing(m, 0, 0, 0, { len: 120, dep: 12, floors: [{ h: 8 }, { h: 6 }], bay: 5, gates: [{ x: -30, w: 8, h: 7 }, { x: 35, w: 8, h: 7 }] });
    const { parts, gates } = B.lastWing;
    gates.forEach((gl, k) => { const gx = [-30, 35][k]; for (const z of [-7, 7]) assert.ok(Math.abs(gl - ground(gx, z)) <= 0.3, `seuil ${gx} : ${gl.toFixed(2)} / sol ${ground(gx, z).toFixed(2)}`); });
    // chaque tronçon : point haut de son sol moins 0,3 m (aucun mur enterré de plus de 0,3 m)
    for (const [a, b, y] of parts) { let mx = -Infinity; for (let x = a; x <= b; x += 1) for (const z of [-6, 6]) mx = Math.max(mx, ground(x, z)); assert.ok(Math.abs(y - (mx - 0.3)) < 0.05, `tronçon [${a}, ${b}] à ${y}`); }
    // collision des porches : passage libre au-dessus du seuil (hauteur 7 - 0,5)
    assert.equal(boxes.filter((b) => b.bottom > -1e3).length, 2);
  }
  // perron : 1,4 m de palier, sol qui descend de 0,8 m en travers : dernière marche posée sur le sol de chaque travée
  const g2 = (x, z) => -0.8 * (x + 18) / 36 - 0.02 * z;
  const B = new Builder({ far: false, seg: 1, seed: 3 }); B.groundFn = g2; B.fit = true;
  perron(B, P.stoneL, 36, 0, 0, 1.4);
  const pts = [...lowest(B).values()];
  for (let x = -17; x <= 17; x += 2) {
    const col = pts.filter((p) => Math.abs(p.x - x) < 0.3);
    const foot = Math.min(...col.map((p) => p.y - g2(p.x, p.z)));
    assert.ok(foot <= 0.05 && foot > -0.4, `pied du perron en x = ${x} : ${foot.toFixed(2)}`);
    const top = Math.max(...col.map((p) => p.y)); assert.ok(top <= 1.4 + 1e-6);
  }
});

test('relief : opt-in — sans fitGround (Toulouse, autres monuments) ou sans m.ground, la géométrie est celle d\'avant', () => {
  const o = { len: 90, dep: 14, floors: [{ h: 7, arch: true }, { h: 6 }], bay: 5, roof: 'mansard', gates: [{ x: 10, w: 8, h: 7 }] };
  const geo = (ground, fit) => {
    const B = new Builder({ far: false, seg: 1, seed: 5 }), m = { B, far: false, collide: { box() {}, circle() {} } };
    if (ground) m.ground = ground; if (fit) fitGround(m);
    wing(m, 3, -4, 0.3, o); const P = []; for (const c of B.chunks) P.push(...c.P); return P;
  };
  const ref = geo(null, false);
  assert.deepEqual(geo(SLOPE, false), ref);    // m.ground présent mais pas de fitGround : inchangé
  assert.deepEqual(geo(null, true), ref);      // fitGround sans m.ground : sans effet
  assert.notDeepEqual(geo(SLOPE, true), ref);  // calage actif
  for (const [id, fn] of Object.entries(FIT)) assert.equal(build(fn).B.fit, undefined, id);
});
