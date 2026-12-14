// Tests purs de roofs.js (ni navigateur, ni three).
import test from 'node:test';
import assert from 'node:assert/strict';
import { inRect, pickHighest, createRoofs, STEP_UP } from './roofs.js';

// deux immeubles mitoyens qui se recouvrent : A (10 × 10, toit 20) en (0,0), B (10 × 10, toit 8, tourné de 90°) en (8,0) ; C écarté
const RAW = new Float32Array([0, 0, 10, 10, 0, 20, 8, 0, 10, 10, 90, 8, 40, 0, 10, 10, 0, 30]);
const mk = (levels = { layer: () => undefined }, on = true) => {
  const ST = new Uint8Array([1, 1, 2]), tops = [20, 8, 30];
  const bld = {
    rect: { RAW, COS: new Float32Array([1, Math.cos(Math.PI / 2), 1]), SIN: new Float32Array([0, Math.sin(Math.PI / 2), 0]), SC: new Float32Array([1, 1, 1]) },
    sort: (i) => ST[i] === 1, roofY: (i) => tops[i], forEachAt: (x, z, fn) => { for (let i = 0; i < 3; i++) fn(i); },
  };
  return createRoofs(bld, levels, { on });
};

test('inRect : rectangle orienté, bords compris', () => {
  assert.ok(inRect(0, 0, 0, 0, 5, 2, 1, 0));
  assert.ok(inRect(5, 2, 0, 0, 5, 2, 1, 0));
  assert.ok(!inRect(5.01, 0, 0, 0, 5, 2, 1, 0));
  const c = Math.cos(Math.PI / 2), s = Math.sin(Math.PI / 2);
  assert.ok(inRect(0, 4.9, 0, 0, 5, 2, c, s)); // tourné de 90° : le grand côté est le long de z
  assert.ok(!inRect(4.9, 0, 0, 0, 5, 2, c, s));
});

test('pickHighest : le plus haut sans dépasser la limite', () => {
  assert.equal(pickHighest(undefined, 5, 10), 5);
  assert.equal(pickHighest(5, 8, 10), 8);
  assert.equal(pickHighest(5, 12, 10), 5);
  assert.equal(pickHighest(8, 5, 10), 8);
  assert.equal(pickHighest(undefined, NaN, 10), undefined);
});

test('roofAt : plus haut toit, limite y + 1,2, immeubles écartés ignorés, toits coupés', () => {
  const r = mk();
  assert.equal(r.roofAt(4, 0), 20); // recouvrement A/B : le plus haut
  assert.equal(r.roofAt(4, 0, 8), 8); // à 8 m, le toit de 20 m est hors d'atteinte
  assert.equal(r.roofAt(4, 0, 20 - STEP_UP), 20);
  assert.equal(r.roofAt(4, 0, 3), undefined);
  assert.equal(r.roofAt(11, 0), 8);
  assert.equal(r.roofAt(40, 0), undefined); // ST = 2
  assert.equal(r.roofAt(100, 100), undefined);
  r.setRoofs(false); assert.equal(r.roofs, false); assert.equal(r.roofAt(4, 0), undefined);
});

test('couche : au sol rien ne change et aucune recherche ; en hauteur le toit porte', () => {
  const r = mk();
  assert.equal(r.layer(0, 0, 0, undefined), undefined);
  assert.equal(r.layer(0, 0, 0, 0), undefined);
  assert.equal(r.layer(0, 0, 0, 2.0), undefined);
  assert.equal(r.stat.roofCalls, 0);
  assert.equal(r.layer(0, 0, 0, 20.5), 20);
  assert.equal(r.layer(0, 0, 0, 19.1), 20); // 0,9 m sous les pieds d'un joueur posé
  assert.equal(r.layer(0, 0, 0, 10), undefined); // dans l'emprise, sous le toit : le sol
  assert.equal(r.layer(100, 100, 0, 50), undefined);
  // toit de 3,2 m : vu dès y = 2,0 + ε (saut sur place, plané)
  const low = createRoofs({ rect: { RAW: new Float32Array([0, 0, 10, 10, 0, 3.2]), COS: new Float32Array([1]), SIN: new Float32Array([0]), SC: new Float32Array([1]) }, sort: () => true, roofY: () => 3.2, forEachAt: (x, z, fn) => fn(0) }, { layer: () => undefined });
  assert.equal(low.layer(0, 0, 0, 3.2 - 0.9), 3.2);
  assert.equal(low.layer(0, 0, 0, 2.0), undefined);
});

test('couche : viaduc (h en hauteur) -> jamais de toit ; tunnel couvert (h = sol) -> le toit compte', () => {
  const viaduc = mk({ layer: () => 9 });
  assert.equal(viaduc.layer(0, 0, 0, 9.3), 9);
  assert.equal(viaduc.layer(0, 0, 0, 20.5), 9);
  assert.equal(viaduc.stat.roofCalls, 0);
  const tunnel = mk({ layer: (x, z, base) => base });
  assert.equal(tunnel.layer(0, 0, 0, 20.5), 20);
  assert.equal(tunnel.layer(0, 0, 0, 1), 0);
});

test('plateformes : rectangle orienté, limite y + 1,2, retrait, payées même sur un viaduc', () => {
  const r = mk({ layer: () => 9 });
  const p = r.addPlatform({ x: 100, z: 100, hw: 10, hd: 4, y: 40 });
  assert.equal(r.platforms.length, 1);
  assert.equal(r.layer(100, 100, 0, 40.5), 40);
  assert.equal(r.layer(109, 103, 0, 39.1), 40);
  assert.equal(r.layer(100, 105, 0, 40.5), 9); // hors du rectangle
  assert.equal(r.layer(100, 100, 0, 30), 9); // sous la plateforme
  const q = r.addPlatform({ x: 100, z: 100, hw: 2, hd: 2, y: 41, rot: 0.5 });
  assert.equal(r.layer(100, 100, 0, 40.5), 41); // la plus haute à portée de marche
  assert.ok(r.removePlatform(q)); assert.ok(r.removePlatform(p)); assert.ok(!r.removePlatform(p));
  assert.equal(r.platforms.length, 0);
  assert.equal(r.layer(100, 100, 0, 40.5), 9);
  assert.equal(r.addPlatform({ x: NaN, z: 0, hw: 1, hd: 1, y: 1 }), null);
});

test('plateformes basses : parvis à 0,3-2 m du relief porté dès le sol, indépendant des toits, rien hors de son rectangle', () => {
  const r = mk();
  const p = r.addPlatform({ x: 200, z: 0, hw: 10, hd: 5, y: 0.6, low: true });
  assert.equal(r.platforms.length, 0); assert.equal(r.lows.length, 1);
  assert.equal(r.layer(200, 0, 0, 0), 0.6); // pieds au sol : la dalle de 0,6 m est une marche
  assert.equal(r.layer(209, 4, 0, 0.6), 0.6);
  assert.equal(r.layer(211, 0, 0, 0.6), undefined); // hors du rectangle : le relief
  assert.equal(r.layer(200, 0, 0, undefined), undefined); // sans y (« niveau de la rue ») : inchangé
  assert.equal(r.layer(200, 0, 1, 0.6), undefined); // relief au-dessus de la dalle (marche enterrée) : le relief
  assert.equal(r.layer(200, 0, -1.5, -1.5), undefined); // 2,1 m sous la dalle : hors de portée de marche (mur)
  assert.equal(r.layer(200, 0, -1.5, -0.6), 0.6); // 1,2 m sous la dalle : on y monte
  r.setRoofs(false); assert.equal(r.layer(200, 0, 0, 0), 0.6); r.setRoofs(true); // sol du monument : toits coupés ou non
  assert.equal(r.layer(200, 0, -3, 0.6), 0.6); // en hauteur (dalle à 3,6 m du relief) : toujours portée
  assert.equal(r.stat.roofCalls, 1);
  assert.ok(r.removePlatform(p)); assert.equal(r.lows.length, 0); assert.equal(r.layer(200, 0, 0, 0), undefined);
});

test('plateformes basses : relief propre (yAt, escalier), tournées, un niveau superposé plus haut l\'emporte', () => {
  const r = mk({ layer: (x, z) => (x > 500 ? 3 : undefined) });
  // escalier de 10 marches de 0,2 m le long de lz (de 2 m en lz = -4 à 0,2 m en lz = +4), tourné de 90°
  const yAt = (lx, lz) => 2 - 0.2 * Math.min(9, Math.max(0, Math.floor((lz + 4) / 0.8)));
  r.addPlatform({ x: 0, z: 300, hw: 3, hd: 4, rot: Math.PI / 2, y: 2, low: true, yAt });
  // rot = 90° : lz = dx * sin + dz * cos = dx ; lx = -dz
  assert.equal(r.layer(-3.9, 300, 0, 2), 2);
  assert.ok(Math.abs(r.layer(3.9, 300, 0, 0.2) - 0.2) < 1e-9);
  let prev = 2, maxRise = 0;
  for (let x = -3.95; x <= 3.95; x += 0.05) { const y = r.layer(x, 300, 0, prev); maxRise = Math.max(maxRise, Math.abs(prev - y)); prev = y; }
  assert.ok(maxRise <= 0.2 + 1e-9 && Math.abs(prev - 0.2) < 1e-9, `marche maximale ${maxRise}`);
  assert.equal(r.layer(0, 303.5, 0, 1), undefined); // hors du rectangle tourné (|lx| > 3)
  r.addPlatform({ x: 600, z: 0, hw: 2, hd: 2, y: 2.5, low: true });
  assert.equal(r.layer(600, 0, 0, 3), 3); // tablier (3 m) plus haut que la dalle (2,5 m)
});

test('plateformes basses : rejet par grappes, la rue n\'est pas touchée', () => {
  const r = mk();
  const ps = [];
  for (let i = 0; i < 30; i++) ps.push(r.addPlatform({ x: 1000 + (i % 6) * 5, z: 1000 + Math.floor(i / 6) * 5, hw: 2, hd: 2, y: 0.5, low: true }));
  r.addPlatform({ x: -3000, z: 0, hw: 30, hd: 40, y: 1, low: true });
  let reads = 0; const spy = { yAt: () => { reads++; return 0.4; } };
  r.addPlatform({ x: 1010, z: 1010, hw: 1, hd: 1, y: 0.4, low: true, ...spy });
  // deux grappes : les 31 dalles proches, la grande dalle lointaine
  for (let x = -200; x <= 200; x += 7) for (let z = -200; z <= 200; z += 7) assert.equal(r.layer(x, z, 0, 0), undefined);
  assert.equal(reads, 0);
  assert.equal(r.layer(1000, 1000, 0, 0), 0.5);
  assert.equal(r.layer(-3000, 0, 0, 0), 1);
  for (const p of ps) r.removePlatform(p);
  assert.equal(r.layer(1000, 1000, 0, 0), undefined);
  assert.equal(r.layer(1010, 1010, 0, 0), 0.4); assert.ok(reads > 0);
});

// ---------------------------------------------------------------------------------------------------------------------
// Monuments de la butte sur le VRAI relief (grille IGN de Paris) : les plateformes basses qu'ils déclarent, passées par
// createRoofs comme dans le jeu, portent le joueur. Marche simulée pas à pas (5 cm) : sol = layer(), blocage = collision
// (plafonnée comme monuments/index.js capCollisions) traversée à hauteur de hanche. Repère local du monument, pied = 0.
import { readFileSync, existsSync } from 'node:fs';
import { Builder } from '../monuments/kit.js';
import { setHeightmap, baseHeightAt } from '../../../shared/terrain.js';
import { LANDMARK_BY_ID } from '../../../shared/cities/paris/landmarks.js';
import { buildSacreCoeur, squareSlope, STEEP_SLOPE } from '../monuments/paris/sacrecoeur.js';
import { buildTrocadero } from '../monuments/paris/trocadero.js';

const PARIS = new URL('../../../shared/world/paris/terrain.json', import.meta.url);
const noGrid = existsSync(PARIS) ? false : 'grille de Paris absente';
let gridSet = false;
function butte(id, fn) {
  if (!gridSet) { setHeightmap(JSON.parse(readFileSync(PARIS, 'utf8'))); gridSet = true; }
  const l = LANDMARK_BY_ID[id], y0 = baseHeightAt(l.x, l.z), c = Math.cos(l.rot), s = Math.sin(l.rot);
  const ground = (x, z) => baseHeightAt(l.x + x * c + z * s, l.z - x * s + z * c) - y0;
  const B = new Builder({ far: true, seg: 1, seed: 7 }), cols = [], plats = [], belv = [];
  const r = createRoofs({ rect: { RAW: new Float32Array(0) }, sort: () => false, roofY: () => 0, forEachAt: () => {} }, { layer: () => undefined }, { on: true });
  const m = {
    B, far: true, hi: false, kit: {}, add() {}, onUpdate() {}, ground,
    platform: (x, z, hw, hd, y, ry = 0, o = {}) => { const p = { x, z, hw, hd, y, rot: ry, low: !!o.low, yAt: o.yAt || null }; plats.push(p); r.addPlatform(p); },
    belvedere: (bid, o) => belv.push({ id: bid, ...o }),
    collide: { box: (x, z, hw, hd, ry = 0, bottom = -1e3, top = 1e4, o) => cols.push({ x, z, hw, hd, rot: ry, bottom, top, over: o?.over }), circle: (x, z, rr, bottom = -1e3, top = 1e4, o) => cols.push({ x, z, r: rr, bottom, top, over: o?.over }) },
  };
  fn(m);
  const inCol = (cc, x, z, pad = 0) => { const dx = x - cc.x, dz = z - cc.z; if (cc.r !== undefined) return Math.hypot(dx, dz) <= cc.r + pad; const k = Math.cos(cc.rot), q = Math.sin(cc.rot); return Math.abs(dx * k - dz * q) <= cc.hw + pad && Math.abs(dx * q + dz * k) <= cc.hd + pad; };
  for (const p of plats) for (const cc of cols) {                              // capCollisions (monuments/index.js)
    let cov = false; const hw = Math.max(0.05, p.hw - 0.5), hd = Math.max(0.05, p.hd - 0.5);
    for (let i = -2; i <= 2 && !cov; i++) for (let j = -2; j <= 2 && !cov; j++) cov = inCol(cc, p.x + (i / 2) * hw, p.z + (j / 2) * hd);
    if (cc.over !== undefined && p.y <= cc.over + 0.05) continue;               // posée sur une plateforme (option over)
    if (cc.bottom < p.y - 0.05 && cc.top > p.y - 0.05 && cov) cc.top = p.y - 0.05;
  }
  const floor = (x, z, y) => { const g = ground(x, z), h = r.layer(x, z, g, y); return h === undefined ? g : h; };
  /** marche le long de la polyligne : montée et descente maximales par pas, blocage éventuel, cote finale */
  const walk = (pts, R = 0.3) => {
    let y = floor(pts[0][0], pts[0][1], ground(pts[0][0], pts[0][1])), up = 0, down = 0, blocked = null;
    for (let k = 1; k < pts.length && !blocked; k++) {
      const [ax, az] = pts[k - 1], [bx, bz] = pts[k], n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.05);
      for (let i = 1; i <= n; i++) {
        const x = ax + ((bx - ax) * i) / n, z = az + ((bz - az) * i) / n, hip = y + 0.9;
        const c = cols.find((cc) => cc.bottom < hip && cc.top > hip && inCol(cc, x, z, R));
        if (c) { blocked = { at: [+x.toFixed(2), +z.toFixed(2)], y: +y.toFixed(2), c }; break; }
        const ny = floor(x, z, y); up = Math.max(up, ny - y); down = Math.max(down, y - ny); y = ny;
      }
    }
    return { up, down, blocked, y };
  };
  /** cotes des triangles construits traversés par la verticale (x, z) */
  const tris = []; for (const ch of B.chunks) for (let i = 0; i < ch.P.length; i += 9) tris.push(ch.P.subarray(i, i + 9));
  const hits = (x, z) => {
    const out = [];
    for (const t of tris) {
      const d = (t[3] - t[0]) * (t[8] - t[2]) - (t[6] - t[0]) * (t[5] - t[2]); if (Math.abs(d) < 1e-9) continue;
      const u = ((x - t[0]) * (t[8] - t[2]) - (t[6] - t[0]) * (z - t[2])) / d, v = ((t[3] - t[0]) * (z - t[2]) - (x - t[0]) * (t[5] - t[2])) / d;
      if (u >= 0 && v >= 0 && u + v <= 1) out.push(t[1] + u * (t[4] - t[1]) + v * (t[7] - t[1]));
    }
    return out.sort((a, b) => a - b);
  };
  return { ground, floor, walk, plats, cols, belv, hits };
}

test('Sacré-Cœur : du bas du square à la galerie du dôme à pied, marches ≤ 0,25 m, podium ≤ 2,5 m de mur nu', { skip: noGrid }, () => {
  const S = butte('sacrecoeur', buildSacreCoeur), PY = 2.4;
  assert.ok(squareSlope(S.ground) > STEEP_SLOPE, 'versant raide : escalier central à marches');
  assert.ok(S.plats.length > 5 && S.plats.every((p) => p.low), 'parvis, grand escalier, talus, paliers : plateformes basses');
  // escalier central du square puis grand escalier du podium (ancienne boîte pleine) jusque devant le porche
  for (const x of [-5, 5]) {
    const w = S.walk([[x, 213], [x, 52], [x * 0.6, 40], [x * 0.6, 38]]);
    assert.equal(w.blocked, null, `x=${x} bloqué ${JSON.stringify(w.blocked)}`);
    assert.ok(w.up <= 0.25, `contremarche ${w.up.toFixed(2)} m (x=${x})`);
    assert.ok(Math.abs(w.y - PY) < 0.05, `arrivée au parvis ${w.y.toFixed(2)}`);
  }
  for (const x of [-15, 15]) { const w = S.walk([[x, 52], [x, 41], [x, 39]]); assert.equal(w.blocked, null); assert.ok(w.up <= 0.25 && Math.abs(w.y - PY) < 0.05, `grand escalier x=${x}`); }
  // belvédère déclaré, pied sur le parvis, galerie portée par une plateforme
  const b = S.belv.find((v) => v.id === 'bv_sacrecoeur');
  assert.ok(b, 'bv_sacrecoeur déclaré'); assert.equal(b.foot[2], PY); assert.ok(b.top[2] > 50);
  assert.ok(Math.abs(S.floor(b.top[0], b.top[1], b.top[2]) - b.top[2]) < 0.01, 'galerie praticable');
  // mur nu du podium (couronnement PY) au pied de ses côtés et de l'arrière, talus compris
  let wall = 0;
  for (let z = -36; z <= 41.9; z += 0.5) for (const x of [-21.4, 21.4]) wall = Math.max(wall, PY - S.floor(x, z, PY));
  for (let x = -21; x <= 21; x += 0.5) wall = Math.max(wall, PY - S.floor(x, -36.4, PY));
  assert.ok(wall <= 2.5, `mur nu du podium ${wall.toFixed(2)} m`);
});

test('Trocadéro : parvis plat et praticable, escaliers vers les jardins, bassin de tête ≤ 0,6 m au-dessus du talus', { skip: noGrid }, () => {
  const T = butte('trocadero', buildTrocadero);
  const ys = [];
  for (let x = -30; x <= 30; x += 1) for (let z = -87; z <= 8; z += 1) {
    if (Math.abs(x) > 19 && z > -21.5) continue;                                // escaliers latéraux
    ys.push(T.floor(x, z, 6.5));
  }
  const lo = Math.min(...ys), hi = Math.max(...ys);
  assert.ok(hi - lo < 0.3, `parvis : écart ${(hi - lo).toFixed(2)} m`);
  assert.ok(lo > 5, `parvis à la cote de la place (${lo.toFixed(2)})`);
  const pw = T.walk([[0, -87], [0, 7.5], [18.5, 7.5], [18.5, -80], [-18.5, -80], [-18.5, 7.5]]);
  assert.equal(pw.blocked, null); assert.ok(pw.up < 0.05 && pw.down < 0.05, 'parvis sans marche');
  for (const sx of [-1, 1]) {
    const w = T.walk([[sx * 10, -60], [sx * 23, -24], [sx * 24, -8], [sx * 28.5, 20], [sx * 30, 40]]);
    assert.equal(w.blocked, null, `descente ${sx} bloquée ${JSON.stringify(w.blocked)}`);
    assert.ok(w.down <= 0.25 && w.up <= 0.25, `descente ${sx} : marche ${Math.max(w.up, w.down).toFixed(2)} m`);
    assert.ok(w.y < lo - 8, 'arrivée aux jardins');
  }
  // bassin de tête (x -25..21, z 45..59) : haut de la margelle ouest, puis pierre visible 0,25 m hors de ses bords
  const g = T.ground(-24.6, 52), top = Math.max(...T.hits(-24.6, 52).filter((v) => v < g + 4));
  let vis = 0;
  for (let z = 45; z <= 59; z += 0.25) for (const x of [-25.25, 21.25]) vis = Math.max(vis, top - T.floor(x, z, top));
  for (let x = -25; x <= 21; x += 0.25) vis = Math.max(vis, top - T.floor(x, 44.75, top));
  assert.ok(vis <= 0.6, `bassin de tête : ${vis.toFixed(2)} m de pierre visible`);
});
