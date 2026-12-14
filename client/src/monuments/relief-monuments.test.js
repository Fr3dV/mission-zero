// Tests purs (ni navigateur ni GPU) du calage des monuments de Paris sur le relief (fitGround, kit.js) : chaque
// monument est construit avec le vrai Builder deux fois, sur un sol plat puis sur un sol en pente (pente de 2 %,
// bosse et ondulation, ~±2 m sur l'emprise), et l'on vérifie que ce qui touchait le sol à plat le touche encore.
// node --test client/src/monuments/relief-monuments.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as THREE from 'three';
import { Builder, P, wing, perron, fitGround } from './kit.js';
import { pavilionR, perronLine, fillUnder, useGround, PAVILION_COLS } from './paris/relief.js';
import { buildHotelInvalides } from './paris/invalides.js';
import { buildCourCarree, buildCarrousel, buildLouvre } from './paris/louvre.js';
import { DEFS as CITY } from './paris/city.js';
import { DEFS as CIVIC } from './paris/civic.js';
import { DEFS as CULTURE } from './paris/culture.js';
import { DEFS as CHURCHES } from './paris/churches.js';

const SLOPE = (x, z) => 0.02 * x - 0.015 * z + 0.6 * Math.sin(z / 19) * Math.cos(x / 23);
function build(fn, { far = true, ground } = {}) {
  const boxes = [], circles = [], B = new Builder({ far, seg: 1, seed: 7 });
  const add = B.add.bind(B); B.mats = [];                     // matériau de chaque morceau (B.chunks[i] <- B.mats[i])
  B.add = (geo, mat, ...r) => { const n0 = B.chunks.length; const res = add(geo, mat, ...r); for (let i = n0; i < B.chunks.length; i++) B.mats[i] = mat; return res; };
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
test('relief : rien de ce qui touchait le sol sans relief ne flotte sur une pente (11 monuments, niveaux proche et lointain)', () => {
  for (const [id, fn] of Object.entries(FIT)) for (const far of [false, true]) {
    // cour Napoléon (pyramide, bassins) : laissée au niveau du pied, son sol réel est plat (écart < 0,2 m, voir monu3) ;
    // perron de Saint-Sulpice au loin : un coin plein (ses faces basses sont tournées vers le bas, ignorées ici)
    const skip = id === 'louvre' ? (x, z) => Math.hypot(x, z) < 62 : id === 'saintsulpice' && far ? (x, z) => z > 56 && Math.abs(x) < 18.5 : undefined;
    const f = floating(fn, far, 0.35, skip);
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

// plus haut point des faces (non tournées vers le bas) qui couvrent (x, z), à y + 0,03 au plus : l'appui d'un objet posé à y
function topAt(B, x, z, y) {
  let best = -Infinity;
  for (const c of B.chunks) for (let i = 0; i < c.P.length; i += 9) {
    const P = c.P; if (facesDown(P, i)) continue;
    const ax = P[i], az = P[i + 2], bx = P[i + 3], bz = P[i + 5], cx = P[i + 6], cz = P[i + 8];
    const d = (bx - ax) * (cz - az) - (cx - ax) * (bz - az); if (Math.abs(d) < 1e-9) continue;
    const u = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / d, v = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / d;
    if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
    const hy = P[i + 1] + u * (P[i + 4] - P[i + 1]) + v * (P[i + 7] - P[i + 1]);
    if (hy <= y + 0.03 && hy > best) best = hy;
  }
  return best;
}

test('relief : colonnes avancées des pavillons sur un socle qui descend jusqu\'au sol (à plat comme sur la pente)', () => {
  for (const ground of [null, SLOPE]) {
    const B = new Builder({ far: false, seg: 1, seed: 4 }), m = { B, far: false, collide: { box() {}, circle() {} } };
    if (ground) { m.ground = ground; fitGround(m); }
    const w = 22, d = 24, L = pavilionR(B, 30, -12, 0, { w, d, h: 22 });
    const pts = [...lowest(B).values()], gr = ground || (() => 0), c = PAVILION_COLS(w);
    for (const sz of [1, -1]) for (const sx of [-1, 1]) for (const q of [0.135, 0.195]) {
      const x = 30 + sx * w * q, z = -12 + sz * (d / 2 + 0.9);
      // pied de la colonne (L + 1,2) posé sur le socle : appui à moins de 5 cm sous lui, autour de l'axe (rayon 0,5)
      for (const [dx, dz] of [[0, 0], [0.45, 0], [-0.45, 0], [0, 0.45], [0, -0.45]]) {
        const t = topAt(B, x + dx, z + dz, L + c.top);
        assert.ok(L + c.top - t <= 0.05, `colonne (${x.toFixed(1)}, ${z.toFixed(1)}) ${ground ? 'pente' : 'plat'} : appui ${t.toFixed(2)} sous un pied à ${(L + c.top).toFixed(2)}`);
      }
      // le socle descend jusqu'au sol (point bas sous lui à moins de 5 cm au-dessus du sol)
      const px = 30 + sx * c.x, pz = -12 + sz * (d / 2 + c.z);
      const foot = Math.min(...pts.filter((p) => Math.abs(p.x - px) < c.w / 2 + 0.3 && Math.abs(p.z - pz) < c.d / 2 + 0.3).map((p) => p.y - gr(p.x, p.z)));
      assert.ok(foot <= 0.05, `socle (${x.toFixed(1)}, ${z.toFixed(1)}) : pied à ${foot.toFixed(2)} m du sol`);
    }
  }
});

test('relief : perron d\'un seul tenant (Saint-Sulpice) — nez de marche alignés sur toute la largeur, pied au sol partout', () => {
  // sol qui descend de 0,8 m en travers (comme la place Saint-Sulpice, qui descend vers le nord)
  const g2 = (x, z) => -0.8 * (x + 18) / 36 - 0.02 * z;
  for (const far of [false, true]) {
    const B = new Builder({ far, seg: 1, seed: 3 }); B.groundFn = g2; B.fit = true;
    const { n, rise, base } = perronLine(B, P.stoneL, 36, 0, 0, 1.4);
    assert.ok(n >= 7 && rise <= 0.2 + 1e-9 && base < Math.min(g2(18, 0), g2(18, n * 0.4)), `n ${n}, rise ${rise}, base ${base}`);
    const pts = [...lowest(B).values()];
    for (let x = -17.5; x <= 17.5; x += 1) {
      const foot = Math.min(...pts.filter((p) => Math.abs(p.x - x) < 0.3).map((p) => p.y - g2(p.x, p.z)));
      assert.ok(foot <= 0.05, `pied du perron en x = ${x} : ${foot.toFixed(2)}`);
    }
    if (far) continue;
    // de près : la k-ième marche est à la même hauteur sur les 36 m (une seule volée : pas de rupture entre travées)
    for (let k = 0; k < n; k++) {
      const z = 0.4 * k + 0.2, ref = topAt(B, 0, z, 5);
      for (let x = -17.5; x <= 17.5; x += 0.5) assert.ok(Math.abs(topAt(B, x, z, 5) - ref) < 1e-6, `marche ${k} en x = ${x} : ${topAt(B, x, z, 5)} / ${ref}`);
    }
  }
  // dans le monument : marches de Saint-Sulpice continues sur la pente
  const { B } = build(CHURCHES.saintsulpice, { far: false, ground: SLOPE });
  for (let k = 0; k < 5; k++) {
    const z = 56 + 0.4 * k + 0.2, ref = topAt(B, 0, z, 1.5);
    for (let x = -17.5; x <= 17.5; x += 0.5) assert.ok(Math.abs(topAt(B, x, z, 1.5) - ref) < 1e-6, `Saint-Sulpice, marche ${k} en x = ${x}`);
  }
});

test('relief : porte du Moulin Rouge jusqu\'au trottoir (en contrebas du pied du bâtiment)', () => {
  // trottoir 0,4 m sous le point haut de la parcelle (comme boulevard de Clichy)
  const g = (x, z) => -0.06 * z - 0.01 * x;
  const B = new Builder({ far: false, seg: 1, seed: 7 }), mats = [], add = B.add.bind(B);
  B.add = (geo, mat, ...r) => { const n0 = B.chunks.length; const res = add(geo, mat, ...r); for (let i = n0; i < B.chunks.length; i++) mats[i] = mat; return res; };
  const m = { B, far: false, ground: g, kit: {}, add() {}, onUpdate() {}, collide: { box() {}, circle() {} } };
  CITY.moulinrouge(m);
  let lo = Infinity, hi = -Infinity;
  B.chunks.forEach((c, k) => {
    if (mats[k] !== P.shadow) return;
    for (let i = 0; i < c.P.length; i += 3) { const x = c.P[i], y = c.P[i + 1], z = c.P[i + 2]; if (z > 6.9 && z < 7.4 && x > -2.1 && x < 6.1) { lo = Math.min(lo, y - g(x, 7.6)); hi = Math.max(hi, y); } }
  });
  assert.ok(hi > 4, 'porte trouvée');
  assert.ok(lo <= 0.03 && lo > -0.35, `bas de la porte à ${lo.toFixed(2)} m du trottoir`);
});

test('relief : compléments sans effet sans sol (Toulouse) — fillUnder, useGround', () => {
  const B = new Builder({ far: true, seg: 1, seed: 1 });
  fillUnder(B, P.stoneD, 10, 5); assert.equal(B.chunks.length, 0);
  const m = { B, far: true, collide: { box() {}, circle() {} } };
  assert.equal(useGround(m), B); assert.equal(B.fit, undefined); assert.equal(B.groundFn, undefined);
  m.ground = SLOPE; useGround(m); assert.equal(B.fit, undefined); assert.equal(B.groundFn, SLOPE);
});

// ---- pièces qui ne doivent pas disparaître (régressions relevées à la contre-vérification) ----

// Partie commentaire d'une ligne (// hors chaîne), ou ''.
function commentPart(line) {
  let q = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '\\') { i++; continue; } if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; continue; }
    if (c === '/' && line[i + 1] === '/') return line.slice(i);
  }
  return '';
}
test('sources : aucune instruction avalée par un commentaire de fin de ligne (monuments de Paris hors butte)', () => {
  // un appel avec arguments suivi de « ; » dans un commentaire : instruction collée après un // ajouté en milieu de ligne
  const call = /(?:\b(?:B|m)\.[\w.]+|\b[A-Za-z_$][\w$]*)\([^()]*,[^()]*(?:\([^()]*\)[^()]*)*\)\s*;/;
  const dir = new URL('./paris/', import.meta.url), bad = [];
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.js') && !f.includes('.test.') && !['sacrecoeur.js', 'trocadero.js'].includes(f))) {
    readFileSync(new URL(f, dir), 'utf8').split('\n').forEach((l, i) => { const c = commentPart(l); if (call.test(c)) bad.push(`${f}:${i + 1} ${c.slice(0, 120)}`); });
  }
  assert.deepEqual(bad, []);
});

test('pièces présentes : chaperons d\'ardoise des contreforts (Saint-Eustache, Saint-Germain-des-Prés), proche et lointain, plat et pente', () => {
  const proto = Builder.prototype, box = proto.box, fr = proto.frustum;
  try {
    for (const id of ['sainteustache', 'saintgermain']) for (const far of [false, true]) for (const ground of [undefined, SLOPE]) {
      const buttress = [], caps = [];
      proto.box = function (mat, w, h, d, x, y, z, ...r) { if (w === 1.1 && d === 2.6) buttress.push([x, y + h, z]); return box.call(this, mat, w, h, d, x, y, z, ...r); };
      proto.frustum = function (mat, w0, d0, w1, d1, h, x, y, z, ...r) { if (mat === P.slate && w0 === 1.1 && d0 === 2.6 && w1 === 0) caps.push([x, y, z]); return fr.call(this, mat, w0, d0, w1, d1, h, x, y, z, ...r); };
      build(CHURCHES[id], { far, ground });
      proto.box = box; proto.frustum = fr;
      const tag = `${id} ${far ? 'loin' : 'près'} ${ground ? 'pente' : 'plat'}`;
      assert.ok(buttress.length >= 16, `${tag} : ${buttress.length} contreforts`);
      assert.equal(caps.length, buttress.length, `${tag} : ${caps.length} chaperons pour ${buttress.length} contreforts`);
      // chaque chaperon coiffe un contrefort (même axe, posé sur son dessus)
      for (const [x, y, z] of caps) assert.ok(buttress.some((b) => Math.abs(b[0] - x) < 1e-9 && Math.abs(b[1] - y) < 1e-9 && Math.abs(b[2] - z) < 1e-9), `${tag} : chaperon (${x}, ${y}, ${z}) sans contrefort`);
    }
  } finally { proto.box = box; proto.frustum = fr; }
});

// boîte englobante des morceaux de matériau `mat`
const bboxes = (B, mat) => B.chunks.flatMap((c, k) => {
  if (B.mats[k] !== mat) return [];
  const b = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < c.P.length; i += 3) for (let a = 0; a < 3; a++) { b[2 * a] = Math.min(b[2 * a], c.P[i + a]); b[2 * a + 1] = Math.max(b[2 * a + 1], c.P[i + a]); }
  return [b];
});
test('pièces présentes : corniche de l\'arcade du Palais-Royal (place du Palais-Royal), proche et lointain, plat et pente', () => {
  for (const far of [false, true]) for (const ground of [undefined, SLOPE]) {
    const { B } = build(CIVIC.palaisroyal, { far, ground });
    const ok = bboxes(B, P.stoneL).some(([x0, x1, y0, y1, z0, z1]) => x0 <= -23.2 && x1 >= 23.2 && Math.abs(y0 - 7) < 0.05 && Math.abs(y1 - 7.7) < 0.05 && z0 <= 54 && z1 >= 56.4);
    assert.ok(ok, `corniche absente (${far ? 'loin' : 'près'}, ${ground ? 'pente' : 'plat'})`);
  }
});

test('collisions : socles et colonnes avancées des pavillons dans une boîte de collision (le joueur ne les traverse plus)', () => {
  for (const ry of [0, Math.PI / 2, 0.4]) for (const ground of [null, SLOPE]) {
    const boxes = [], collide = { box: (x, z, hw, hd, r = 0) => boxes.push({ x, z, hw, hd, c: Math.cos(r), s: Math.sin(r) }), circle() {} };
    const B = new Builder({ far: false, seg: 1, seed: 2 }), m = { B, far: false, collide };
    if (ground) { m.ground = ground; fitGround(m); }
    const w = 24, d = 22, X = 30, Z = -12, L = pavilionR(B, X, Z, ry, { w, d, h: 24 }, collide);
    assert.equal(boxes.length, 4);
    // tout sommet entre 0,3 et 5 m au-dessus du pied du pavillon, hors du corps (|z local| > d/2 + 0,6, boîte des appelants),
    // est dans une des boîtes ; et chacune des 4 boîtes contient bien des colonnes
    const cs = Math.cos(ry), sn = Math.sin(ry), inBox = (b, x, z) => { const dx = x - b.x, dz = z - b.z; return Math.abs(dx * b.c - dz * b.s) <= b.hw + 0.01 && Math.abs(dx * b.s + dz * b.c) <= b.hd + 0.01; };
    const used = new Set(); let n = 0;
    for (const c of B.chunks) for (let i = 0; i < c.P.length; i += 3) {
      const x = c.P[i], y = c.P[i + 1], z = c.P[i + 2], lz = (x - X) * sn + (z - Z) * cs;
      if (y < L + 0.3 || y > L + 5 || Math.abs(lz) <= d / 2 + 0.6) continue;
      n++; const k = boxes.findIndex((b) => inBox(b, x, z));
      assert.ok(k >= 0, `ry ${ry.toFixed(2)} ${ground ? 'pente' : 'plat'} : sommet (${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}) hors collision`);
      used.add(k);
    }
    assert.ok(n > 0 && used.size === 4, `ry ${ry} : ${n} sommets, ${used.size} boîtes utilisées`);
  }
});
