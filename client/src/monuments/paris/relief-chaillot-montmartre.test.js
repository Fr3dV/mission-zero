// Trocadéro et Sacré-Cœur sur le VRAI relief (grille IGN shared/world/paris/terrain.json, interpolation du jeu) :
// rien ne flotte, rien n'est enterré, l'eau est plate, les collisions sont bornées à la géométrie.
// Tests purs (ni navigateur ni GPU) : vrai Builder (kit.js), m factice qui enregistre les collisions, rayons verticaux
// lancés sur les triangles construits. node --test client/src/monuments/paris/relief-chaillot-montmartre.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import * as THREE from 'three';
import { Builder, P } from '../kit.js';
import { setHeightmap, baseHeightAt } from '../../../../shared/terrain.js';
import { LANDMARK_BY_ID } from '../../../../shared/cities/paris/landmarks.js';
import { buildTrocadero } from './trocadero.js';
import { buildSacreCoeur, squareSlope, STEEP_SLOPE } from './sacrecoeur.js';

const GRID = new URL('../../../../shared/world/paris/terrain.json', import.meta.url);
const skip = existsSync(GRID) ? false : 'grille de Paris absente';
if (!skip) setHeightmap(JSON.parse(readFileSync(GRID, 'utf8')));

/** Construit le monument `id` posé comme dans le jeu (pied = sol au repère, m.ground = sol local relatif au pied). */
function build(id, fn, far) {
  const l = LANDMARK_BY_ID[id], y0 = baseHeightAt(l.x, l.z), c = Math.cos(l.rot), s = Math.sin(l.rot);
  const ground = (x, z) => baseHeightAt(l.x + x * c + z * s, l.z - x * s + z * c) - y0;
  const boxes = [], circles = [], B = new Builder({ far, seg: 1, seed: 7 });
  const m = {
    B, far, hi: !far, kit: { glassLouvre: new THREE.MeshBasicMaterial() }, add() {}, onUpdate() {}, platform() {}, belvedere() {}, ground,
    collide: { box: (x, z, hw, hd, ry = 0, bottom = -1e3, top = 1e4) => boxes.push({ x, z, hw, hd, ry, bottom, top }), circle: (x, z, r, bottom = -1e3, top = 1e4) => circles.push({ x, z, r, bottom, top }) },
  };
  const res = fn(m);
  // triangles (repère local du monument), rangés par case de 4 m pour les rayons verticaux
  const cells = new Map(), key = (i, j) => i * 100003 + j;
  for (const ch of B.chunks) for (let i = 0; i < ch.P.length; i += 9) {
    const t = ch.P.slice(i, i + 9), col = [ch.C[i], ch.C[i + 1], ch.C[i + 2]];
    const x0 = Math.min(t[0], t[3], t[6]), x1 = Math.max(t[0], t[3], t[6]), z0 = Math.min(t[2], t[5], t[8]), z1 = Math.max(t[2], t[5], t[8]);
    for (let a = Math.floor(x0 / 4); a <= Math.floor(x1 / 4); a++) for (let b = Math.floor(z0 / 4); b <= Math.floor(z1 / 4); b++) {
      const k = key(a, b); if (!cells.has(k)) cells.set(k, []); cells.get(k).push({ t, col });
    }
  }
  /** hauteurs (croissantes) des triangles traversés par la verticale (x, z) */
  const hits = (x, z, pred) => {
    const out = [];
    for (const { t, col } of cells.get(key(Math.floor(x / 4), Math.floor(z / 4))) || []) {
      if (pred && !pred(col)) continue;
      const d = (t[3] - t[0]) * (t[8] - t[2]) - (t[6] - t[0]) * (t[5] - t[2]); if (Math.abs(d) < 1e-9) continue;
      const u = ((x - t[0]) * (t[8] - t[2]) - (t[6] - t[0]) * (z - t[2])) / d, v = ((t[3] - t[0]) * (z - t[2]) - (x - t[0]) * (t[5] - t[2])) / d;
      if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
      out.push(t[1] + u * (t[4] - t[1]) + v * (t[7] - t[1]));
    }
    return out.sort((a, b) => a - b);
  };
  return { B, boxes, circles, res, ground, hits };
}
const isCol = (mat) => (col) => Math.abs(col[0] - mat.c[0]) < 1e-6 && Math.abs(col[1] - mat.c[1]) < 1e-6 && Math.abs(col[2] - mat.c[2]) < 1e-6;
const inBox = (b, x, z, y, pad = 0) => {
  if (y !== undefined && (y < b.bottom || y > b.top)) return false;
  const c = Math.cos(b.ry), s = Math.sin(b.ry), dx = x - b.x, dz = z - b.z;
  return Math.abs(dx * c - dz * s) <= b.hw + pad && Math.abs(dx * s + dz * c) <= b.hd + pad;
};
const inCircle = (c, x, z, y, pad = 0) => (y === undefined || (y >= c.bottom && y <= c.top)) && Math.hypot(x - c.x, z - c.z) <= c.r + pad;
/** sol le plus bas sous une boîte de collision (pas de 1 m) */
const minUnder = (g, b) => {
  const c = Math.cos(b.ry), s = Math.sin(b.ry), nx = Math.ceil(b.hw), nz = Math.ceil(b.hd); let lo = Infinity;
  for (let i = -nx; i <= nx; i++) for (let j = -nz; j <= nz; j++) { const u = (b.hw * i) / nx, v = (b.hd * j) / nz; lo = Math.min(lo, g(b.x + u * c + v * s, b.z - u * s + v * c)); }
  return lo;
};

test('Trocadéro : fontaines en gradins posées sur le sol, allées libres, collisions bornées', { skip }, () => {
  for (const far of [true, false]) {
    const { boxes, circles, ground: g, hits } = build('trocadero', buildTrocadero, far);
    // bassins, cascade, socles des statues-canons : le plus bas triangle sous chaque point est au plus 0,3 m au-dessus du
    // sol (aucun vide), et au moins un triangle au-dessus du sol (rien d'enterré)
    let n = 0;
    const probe = (x, z) => { const h = hits(x, z, (c) => !isCol(P.water)(c)); if (!h.length) return; n++; assert.ok(h[0] - g(x, z) <= 0.3, `vide de ${(h[0] - g(x, z)).toFixed(2)} m sous les fontaines en (${x}, ${z})`); assert.ok(h[h.length - 1] - g(x, z) >= 0, `fontaine enterrée en (${x}, ${z})`); };
    for (let x = -24.5; x <= 20.5; x += 1.5) for (let z = 45.5; z <= 182.5; z += 1.5) probe(x, z);
    for (const x of [-27.4, 23.4]) for (const dx of [-1.6, 0, 1.6]) for (const dz of [-1.6, 0, 1.6]) probe(x + dx, 47 + dz);
    assert.ok(n > 2500, `${n} sondes`);
    // plan d'eau de chaque gradin horizontal, et au-dessus du sol sur toute son emprise
    for (let z = 46; z <= 182; z += 1) {
      const w = [-18, -6, 6, 16].map((x) => { const h = hits(x, z, isCol(P.water)); return h.length ? h[h.length - 1] - g(x, z) : null; });
      for (const d of w) if (d !== null) assert.ok(d > 0, `eau sous le sol en z = ${z}`);
      const ys = [-18, -6, 6, 16].map((x) => hits(x, z, isCol(P.water)).pop()).filter((y) => y !== undefined);
      if (ys.length > 1) assert.ok(Math.max(...ys) - Math.min(...ys) < 0.01, `eau inclinée en z = ${z}`);
    }
    // collisions des fontaines bornées : pied sous le sol le plus bas de l'emprise, dessus à moins de 12 m du sol
    const fountain = boxes.filter((b) => b.z > 40 && b.z < 190 && Math.abs(b.x + 2) < 30);
    assert.ok(fountain.length >= 11, `${fountain.length} collisions de fontaines`);
    for (const b of fountain) {
      assert.ok(b.bottom > -100 && b.top < 1e3, `collision non bornée ${JSON.stringify(b)}`);
      assert.ok(b.bottom <= minUnder(g, b) + 1e-6, `vide sous la collision ${JSON.stringify(b)}`);
      assert.ok(b.top - minUnder(g, b) < 12, `colonne ${JSON.stringify(b)}`);
    }
    // allées de part et d'autre des bassins (x = ±30, et ±30 autour de l'axe des fontaines) : libres à hauteur de joueur
    for (const X of [-32, -30, 28, 30]) for (let z = 40; z <= 190; z += 0.5) {
      const y = g(X, z) + 0.9;
      for (const b of boxes) assert.ok(!inBox(b, X, z, y, 0.4), `allée x = ${X} bloquée en z = ${z}`);
      for (const c of circles) assert.ok(!inCircle(c, X, z, y, 0.4), `allée x = ${X} bloquée en z = ${z} (cercle)`);
    }
    // aucune collision du monument n'a son pied au-dessus du sol (pas de colonne suspendue, pas de mur sous un vide)
    for (const b of boxes) assert.ok(b.bottom <= minUnder(g, b) + 1e-6, `collision suspendue ${JSON.stringify(b)}`);
    for (const c of circles) assert.ok(c.bottom <= g(c.x, c.z), `cercle suspendu ${JSON.stringify(c)}`);
  }
});

test('Trocadéro : parvis au niveau du terrain, statues et portes au-dessus du sol, ailes fondées et non enterrées', { skip }, () => {
  for (const far of [true, false]) {
    const { ground: g, hits } = build('trocadero', buildTrocadero, far);
    // parvis : dalle PLATE à la cote réelle de la place (le terrain IGN y descend de 3 m vers les jardins, le parvis n'est
    // donc plus drapé sur le sol). Jamais enterrée (au plus 5 cm sous le sol) ; plate (écart < 0,3 m sur la dalle) ; à la
    // cote du sol le plus haut de son emprise (côté place, à 20 cm près) : elle ne domine pas la place ; rien au-dessus
    // de la dalle sauf les garde-corps (1,1 m).
    let n = 0; const slab = [], tops = []; let gHi = -Infinity;
    for (let x = -30; x <= 30; x += 1) for (let z = -87; z <= 8; z += 1) {
      if (Math.abs(x) > 25 && z > -64 && z < -21) continue;                    // statues dorées
      const h = hits(x, z); if (!h.length) continue; n++;
      const top = h[h.length - 1] - g(x, z);
      assert.ok(top >= -0.05, `parvis (${far ? "loin" : "près"}) enterré de ${(-top).toFixed(3)} m en (${x}, ${z})`);
      tops.push([x, z, h[h.length - 1]]);
      if ((Math.abs(x) <= 29 && z >= -86 && z <= -23) || (Math.abs(x) <= 19 && z >= -19 && z <= 7)) { slab.push(h[h.length - 1]); gHi = Math.max(gHi, g(x, z)); }
    }
    assert.ok(n > 5000, `${n} sondes du parvis`);
    const lo = Math.min(...slab), spread = Math.max(...slab) - lo;
    assert.ok(slab.length > 3000 && spread < 0.3, `parvis (${far ? "loin" : "près"}) non plat : écart ${spread.toFixed(3)} m sur ${slab.length} sondes`);
    assert.ok(lo - gHi <= 0.2, `parvis (${far ? "loin" : "près"}) à ${(lo - gHi).toFixed(3)} m au-dessus du sol le plus haut de son emprise`);
    for (const [x, z, y] of tops) assert.ok(y <= lo + 1.2, `parvis (${far ? "loin" : "près"}) : ${(y - lo).toFixed(2)} m au-dessus de la dalle en (${x}, ${z})`);
    // statues dorées : socle sur le sol, statue entière au-dessus du sol (pied à plus de 2,5 m du sol)
    for (const sx of [-1, 1]) for (let i = 0; i < 4; i++) {
      const x = sx * 27, z = -62 + i * 13, h = hits(x, z);
      assert.ok(h[0] - g(x, z) <= 0, `socle suspendu (${x}, ${z})`);
      assert.ok(h[h.length - 1] - g(x, z) > 2.5 + 2, `statue enfoncée (${x}, ${z})`);
    }
    // ailes, pavillons de tête et d'extrémité : rien de suspendu sous leur emprise
    const D2R = Math.PI / 180, at = (deg, r = 284) => [r * Math.sin(deg * D2R), 212 - r * Math.cos(deg * D2R)];
    for (const sx of [-1, 1]) {
      for (let a = 13; a <= 51; a += 0.5) for (const r of [275, 284, 293]) { const [x, z] = at(sx * a, r), h = hits(x, z); if (h.length) assert.ok(h[0] - g(x, z) <= 0.1, `vide sous l'aile en (${x.toFixed(1)}, ${z.toFixed(1)})`); }
      for (let x = -13; x <= 13; x += 2) for (let z = -68; z <= -26; z += 2) { const h = hits(sx * 45 + x, z); assert.ok(h.length && h[0] - g(sx * 45 + x, z) <= 0.1, `vide sous le pavillon (${sx * 45 + x}, ${z})`); }
    }
    // rez-de-chaussée des ailes au-dessus du sol : corniche de chaque aile (plus haut sommet, à 20,7 m) - sol le plus haut
    // devant ses façades ≥ 20,2 m (fenêtres hautes enterrées de 0,5 m au plus)
    for (const sx of [-1, 1]) {
      let topY = -Infinity, gmax = -Infinity;
      for (let a = 14; a <= 47; a += 1) { const [x, z] = at(sx * a); topY = Math.max(topY, hits(x, z).pop()); for (const r of [273.5, 294.5]) { const [fx, fz] = at(sx * a, r); gmax = Math.max(gmax, g(fx, fz)); } }
      assert.ok(topY - gmax >= 20.2, `aile ${sx} : corniche à ${(topY - gmax).toFixed(2)} m du sol le plus haut`);
    }
  }
});

test('Sacré-Cœur sur la vraie butte : escalier jusqu\'au sol sur toute sa largeur, podium en terrasse, cascade plate, paliers en gradins', { skip }, () => {
  for (const far of [true, false]) {
    const { boxes, circles, ground: g, hits } = build('sacrecoeur', buildSacreCoeur, far);
    assert.ok(squareSlope(g) > STEEP_SLOPE, 'la vraie butte doit déclencher les terrasses horizontales');
    // dernière marche (z = 49,85, giron final) : à 0,1 m au plus au-dessus du sol et 5 cm au plus dessous, sur TOUTE la
    // largeur (le sol du pied descend de 2 m d'ouest en est) ; rien de creux dessous
    for (let x = -18.5; x <= 18.5; x += 0.5) {
      const h = hits(x, 49.85); assert.ok(h.length, `pas de marche en x = ${x}`);
      const top = h[h.length - 1] - g(x, 49.85);
      assert.ok(top <= 0.1 && top >= -0.05, `dernière marche à ${top.toFixed(2)} m du sol en x = ${x}`);
      assert.ok(h[0] - g(x, 49.85) <= 0.1, `vide sous la dernière marche en x = ${x}`);
    }
    // échiffres aux deux angles avant du podium (x = ±19,8 ± 1,2) : pied au sol sur tout leur pourtour
    for (const sx of [-1, 1]) for (let z = 41.9; z <= 50.3; z += 0.3) for (const dx of [-1.1, 0, 1.1]) { const x = sx * 19.8 + dx, h = hits(x, z); assert.ok(h.length && h[0] - g(x, z) <= 0.1, `échiffre suspendue en (${x.toFixed(1)}, ${z.toFixed(1)})`); }
    // podium : pied du mur au sol sur tout le pourtour ; là où il domine le sol de plus de 0,3 m (côtés et arrière), c'est un
    // mur de soutènement couronné d'une balustrade (dessus ≥ podium + 0,7 m à 0,25 m du bord) ; à l'avant, l'escalier et les
    // échiffres occupent toute la largeur (x = ±21 : constat nord-est en (16,7, 41,6))
    const PY = hits(0, 0).pop() !== undefined ? Math.max(...[-10, 10].map((x) => hits(x, 39).pop())) : 0;
    for (let t = -20.5; t <= 20.5; t += 1) for (const [x, z] of [[t, -35.7], [-20.7, t * 1.9 + 3], [20.7, t * 1.9 + 3]]) {
      const h = hits(x, z); assert.ok(h.length && h[0] - g(x, z) <= 0.1, `podium suspendu en (${x}, ${z.toFixed(1)})`);
      if (PY - g(x, z) > 0.3 && z < 41) assert.ok(h[h.length - 1] >= PY + 0.7, `bord du podium sans balustrade en (${x}, ${z.toFixed(1)})`);
    }
    for (let x = -21; x <= 21; x += 0.5) { const h = hits(x, 42.3), y = h[h.length - 1]; assert.ok(h.length && (y < PY - 0.05 || y > PY + 0.5), `ni marche ni échiffre à l'avant du podium en x = ${x}`); }
    // cascade : eau horizontale dans chaque bassin (1 cm), au-dessus du sol ; pierre jusqu'au sol (vide ≤ 0,1 m) ; aucun
    // mur de plus de 2 m au-dessus du sol (ancienne vasque : tambour de 6,2 m qui barrait l'axe)
    let nb = 0;
    for (let k = 0; k < 8; k++) {
      const za = 116 + 3 * k, ys = [];
      for (let x = -2.5; x <= 2.5; x += 0.5) for (let z = za + 0.5; z <= za + 2.6; z += 0.3) { const h = hits(x, z, isCol(P.water)); if (h.length) { ys.push(h[h.length - 1]); assert.ok(h[h.length - 1] > g(x, z), `eau sous le sol en (${x}, ${z})`); } }
      assert.ok(ys.length > 40 && Math.max(...ys) - Math.min(...ys) <= 0.01, `bassin ${k} : ${ys.length} points, écart ${(Math.max(...ys) - Math.min(...ys)).toFixed(3)} m`); nb++;
    }
    assert.equal(nb, 8);
    for (let x = -3.1; x <= 3.1; x += 0.4) for (let z = 116.1; z <= 139.9; z += 0.4) {
      const h = hits(x, z); assert.ok(h.length && h[0] - g(x, z) <= 0.1, `vide sous la cascade en (${x.toFixed(1)}, ${z.toFixed(1)})`);
      assert.ok(h[h.length - 1] - g(x, z) <= 2, `cascade à ${(h[h.length - 1] - g(x, z)).toFixed(2)} m au-dessus du sol en (${x.toFixed(1)}, ${z.toFixed(1)})`);
    }
    // montée par l'escalier central de part et d'autre de la cascade : libre à hauteur de joueur
    for (const X of [-5, 5]) for (let z = 51; z <= 212; z += 0.5) { const y = g(X, z) + 0.9; for (const b of boxes) assert.ok(!inBox(b, X, z, y, 0.4), `escalier bloqué en (${X}, ${z})`); for (const c of circles) assert.ok(!inCircle(c, X, z, y, 0.4), `escalier bloqué en (${X}, ${z}) (cercle)`); }
    // paliers latéraux : deux bandes de 1,3 m, chacune en tronçons horizontaux (en travers : ±0,5 m à 5 cm près ; en long :
    // paires à 0,3 m d'écart, au moins 80 % égales à 5 cm, le reste = marches de 0,25 m au plus) ; dessus jamais sous le
    // sol, en moyenne à 0,4 m au plus au-dessus (ancienne dalle de 5 m : 1 m en moyenne, 2 m au bord aval)
    let pairs = 0, same = 0, cross = 0; const above = [];
    for (const zt of [78, 112, 146, 180]) for (const sx of [-1, 1]) {
      const L = Math.hypot(51, 4), ux = (sx * 51) / L, uz = 4 / L, nx = ux > 0 ? -uz : uz, nz = Math.abs(ux);
      const topAt = (x, z) => { const h = hits(x, z); return h.length ? h[h.length - 1] : null; };
      for (const off of [-1.85, -0.55]) for (let f = 0.02; f <= 0.98; f += 0.01) {
        const x = sx * (9 + 51 * f) + nx * off, z = zt + 5 + 4 * f + nz * off, y = topAt(x, z); if (y === null || y - g(x, z) > 3) continue;
        above.push(y - g(x, z)); assert.ok(y - g(x, z) >= 0.03, `palier ${zt} enterré en (${x.toFixed(1)}, ${z.toFixed(1)})`);
        const y2 = topAt(x + ux * 0.3, z + uz * 0.3); if (y2 !== null) { pairs++; if (Math.abs(y2 - y) <= 0.05) same++; else assert.ok(Math.abs(y2 - y) <= (far ? 0.7 : 0.4), `marche de ${(y2 - y).toFixed(2)} m sur le palier ${zt}`); }
        for (const d of [-0.5, 0.5]) { const yc = topAt(x + nx * d, z + nz * d); if (yc !== null && Math.abs(yc - y) < 0.6) { cross++; assert.ok(Math.abs(yc - y) <= 0.05, `palier ${zt} incliné en travers en (${x.toFixed(1)}, ${z.toFixed(1)}) : ${(yc - y).toFixed(2)} m`); } }
      }
    }
    const mean = above.reduce((a, b) => a + b, 0) / above.length;
    assert.ok(pairs > 600 && same / pairs >= 0.8, `paliers : ${same}/${pairs} paires horizontales`);
    assert.ok(cross > 600, `${cross} sondes en travers`);
    assert.ok(mean <= (far ? 0.5 : 0.4), `paliers : ${mean.toFixed(2)} m au-dessus du sol en moyenne`);
    // collisions : aucune suspendue
    for (const b of boxes) if (b.bottom > -100) assert.ok(b.bottom <= minUnder(g, b) + 1e-6, `collision suspendue ${JSON.stringify(b)}`);
  }
});

test('audit des cases de 4 m (version lointaine, comme audit-monu.js) : rien de flottant, aucune fondation de plus de 1 m sous le sol', { skip }, () => {
  for (const [id, fn] of [['trocadero', buildTrocadero], ['sacrecoeur', buildSacreCoeur]]) {
    const l = LANDMARK_BY_ID[id], y0 = baseHeightAt(l.x, l.z), c = Math.cos(l.rot), s = Math.sin(l.rot), { B } = build(id, fn, true), cells = new Map();
    for (const ch of B.chunks) for (let i = 0; i < ch.P.length; i += 3) {
      const wx = l.x + ch.P[i] * c + ch.P[i + 2] * s, wz = l.z - ch.P[i] * s + ch.P[i + 2] * c, k = Math.floor(wx / 4) * 100000 + Math.floor(wz / 4), q = cells.get(k);
      if (Math.hypot(wx - l.x, wz - l.z) > l.radius * 1.6 + 40) continue;
      if (!q || ch.P[i + 1] < q.ly) cells.set(k, { x: Math.floor(wx / 4) * 4 + 2, z: Math.floor(wz / 4) * 4 + 2, ly: ch.P[i + 1] });
    }
    for (const q of cells.values()) {
      const sunk = baseHeightAt(q.x, q.z) - y0 - Math.max(0, q.ly);
      assert.ok(!(q.ly < 0.6 && sunk > 1), `${id} : case (${q.x}, ${q.z}) enterrée de ${sunk.toFixed(2)} m`);
    }
    assert.ok(cells.size > 250, `${id} : ${cells.size} cases`);
  }
});
