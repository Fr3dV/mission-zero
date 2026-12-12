// Tests purs (ni navigateur ni GPU) des emprises de monuments calées sur la voirie et des terrasses du Sacré-Cœur.
// Les monuments sont construits avec le vrai Builder (kit.js) et un m factice qui enregistre les collisions.
// node --test client/src/monuments/g6-emprises.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Builder } from './kit.js';
import { DEFS as TLS, FIT, fitXZ } from './toulouse/capitole.js';
import { buildLouvre, buildCarrousel, RIVOLI, QUAI, edgeLine } from './paris/louvre.js';
import { buildSacreCoeur, inStreet, SQUARE_ROADS } from './paris/sacrecoeur.js';

function build(fn, { far = true, ground = () => 0 } = {}) {
  const boxes = [], circles = [], B = new Builder({ far, seg: 1, seed: 7 });
  const m = {
    B, far, hi: !far, kit: { glassLouvre: new THREE.MeshBasicMaterial() }, add() {}, onUpdate() {}, platform() {}, belvedere() {}, ground,
    collide: { box: (x, z, hw, hd, ry = 0, bottom = -1e3, top = 1e4) => boxes.push({ x, z, hw, hd, ry, bottom, top }), circle: (x, z, r, bottom = -1e3, top = 1e4) => circles.push({ x, z, r, bottom, top }) },
  };
  const res = fn(m);
  return { B, boxes, circles, res };
}
// point (x, z) dans une boîte de collision (même convention que core/collision.js), à la hauteur y (facultatif)
const inBox = (b, x, z, y) => {
  if (y !== undefined && (y < b.bottom || y > b.top)) return false;
  const c = Math.cos(b.ry), s = Math.sin(b.ry), dx = x - b.x, dz = z - b.z;
  return Math.abs(dx * c - dz * s) <= b.hw && Math.abs(dx * s + dz * c) <= b.hd;
};
const lerpT = (T, z) => { let i = 1; while (i < T.length - 1 && z > T[i][0]) i++; const [za, xa] = T[i - 1], [zb, xb] = T[i]; return xa + ((xb - xa) * (z - za)) / (zb - za); };

test('Capitole : le palais déformé tient dans l\'îlot (Lafayette, Pomme / Poids-de-l\'Huile, Roschach), à GAP des trottoirs', () => {
  for (const far of [true, false]) {
    const { B, boxes } = build(TLS.tls_capitole, { far });
    let n = 0;
    for (const c of B.chunks) for (let i = 0; i < c.P.length; i += 3) {
      const x = c.P[i], z = c.P[i + 2]; if (z < -31) continue;            // donjon : de l'autre côté de la rue Roschach
      n++;
      assert.ok(x >= FIT.north(z) + FIT.GAP - 1e-3 && x <= FIT.south(z) - FIT.GAP + 1e-3, `sommet (${x.toFixed(2)}, ${z.toFixed(2)}) hors de l'îlot`);
      assert.ok(z >= -26.3, `sommet (${x.toFixed(2)}, ${z.toFixed(2)}) sur la rue Ernest-Roschach (bord z = -26,6)`);
    }
    assert.ok(n > 5000);
    // bords réels relevés sur OSM (repère local) : aucun point de chaussée ou de trottoir dans une boîte de collision
    const edges = [[-53.8, 35.5], [-47.8, 0.1], [-45.8, -11.7], [-43.8, -23.6], [-42.8, -29.5], // Lafayette (bord sud)
      [54.3, 25.0], [54.8, 19.0], [55.3, 13.0], [56.1, 7.0], [58.1, 1.2], [60.0, -4.7], [59.4, -7.4], [58.0, -13.3], [56.7, -19.1], [55.3, -25.0], // Pomme, Poids-de-l'Huile
      [50.4, -28.1], [20.4, -26.6], [-3.6, -27.0], [-45.7, -27.8]];        // Roschach (bord ouest)
    for (const [x, z] of edges) for (const b of boxes) assert.ok(!inBox(b, x, z), `bord de rue (${x}, ${z}) dans la boîte ${JSON.stringify(b)}`);
  }
  // sur la rue Lafayette elle-même (axe de la rue), aucune collision
  const { boxes } = build(TLS.tls_capitole);
  for (let z = -35; z <= 35; z += 1) for (const b of boxes) assert.ok(!inBox(b, -47.8 - 0.17 * z - 4.9, z));
  assert.deepEqual(fitXZ(-FIT.E, 0).map((v) => +v.toFixed(3)), [+(FIT.north(FIT.DZ) + FIT.GAP).toFixed(3), FIT.DZ]);
});

test('Louvre et Carrousel : façades extérieures sur le bord des trottoirs de Rivoli et du quai, jamais dessus', () => {
  const L = build(buildLouvre).boxes, C = build(buildCarrousel).boxes;
  let checked = 0;
  for (const [T, sgn, z0, z1] of [[RIVOLI, 1, -128, 350], [QUAI, -1, -128, 350]]) {
    for (let z = z0; z <= z1; z += 1) {
      for (const d of [0, 1, 3, 6]) {                       // du bord du trottoir vers la chaussée
        const x = lerpT(T, z) - sgn * d;
        for (const b of L) assert.ok(!inBox(b, x, z), `Louvre : (${x.toFixed(1)}, ${z}) dans ${JSON.stringify(b)}`);
        for (const b of C) assert.ok(!inBox(b, x - 0.8, z - 229), `Carrousel : (${x.toFixed(1)}, ${z}) dans ${JSON.stringify(b)}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 3000);
  // la façade reste proche du trottoir (pas de rue élargie) : 1,5 m au plus entre collision et bord, au milieu des ailes
  for (const [T, sgn, z] of [[RIVOLI, 1, -20], [RIVOLI, 1, 200], [QUAI, -1, -20], [QUAI, -1, 200]]) {
    const x = lerpT(T, z) + sgn * 1.5, boxes = z < 85 ? L : C, zz = z < 85 ? z : z - 229, xx = z < 85 ? x : x - 0.8;
    assert.ok(boxes.some((b) => inBox(b, xx, zz)), `façade trop en retrait à z = ${z}`);
  }
  // edgeLine : la droite reste du côté du bâtiment de tous les points relevés
  const l = edgeLine(QUAI, 85, 320, -1); for (const [z, x] of QUAI) if (z >= 85 && z <= 320) assert.ok(l(z) <= x + 1e-9);
  const r = edgeLine(RIVOLI, -128, 85, 1); for (const [z, x] of RIVOLI) if (z >= -128 && z <= 85) assert.ok(r(z) >= x - 1e-9);
});

test('Sacré-Cœur : terrasse entière, dalles sur le relief (≤ 0,08 m, ≤ 0,20 m sur une rue), murets bloquants sur toute leur longueur', () => {
  const ground = (x, z) => -0.04 * z + 0.0004 * x * x + 0.3 * Math.sin(z / 23);   // pente + bombement + ondulation
  for (const far of [true, false]) {
    const { B, boxes } = build(buildSacreCoeur, { far, ground });
    // sommets de l'escalier central (|x| ≤ 7, 50 < z < 215) hors bassin et marches de palier : jamais à plus de 8 cm du sol,
    // 20 cm là où une rue du réseau (chaussée ou trottoir, à 0,3 m près) coupe sa section (dallage rehaussé au-dessus du
    // trottoir) ; l'escalier est dessiné d'un seul tenant, rue comprise
    const crossed = (z) => { for (let x = -7; x <= 7; x += 1) for (const dz of [-0.4, 0, 0.4]) if (inStreet(x, z + dz, 0.31)) return true; return false; };   // ±0,4 m : pas d'échantillonnage des portions
    let n = 0, nStreet = 0;
    for (const c of B.chunks) for (let i = 0; i < c.P.length; i += 3) {
      const x = c.P[i], y = c.P[i + 1], z = c.P[i + 2];
      if (Math.abs(x) > 7.01 || z < 50.5 || z > 214.5 || Math.hypot(x, z - 128) < 10.5) continue;
      if ([78, 112, 146, 180].some((zt) => Math.abs(z - (zt - 2.2)) < 1.2)) continue;
      if (y < ground(x, z) - 0.01) continue;                 // faces de dessous
      n++; const d = y - ground(x, z), st = crossed(z); if (st) nStreet++;
      assert.ok(d <= (st ? 0.2001 : 0.08) && d >= 0, `dalle à ${d.toFixed(3)} m du sol en (${x.toFixed(1)}, ${z.toFixed(1)})`);
    }
    assert.ok(n >= 40 && nStreet >= 4, `${n} sommets, ${nStreet} sur la rue`);
    // escalier et paliers non interrompus : un dessus de dalle au-dessus de chaque point de leur axe, rues comprises
    const tops = []; for (const c of B.chunks) for (let i = 0; i < c.P.length; i += 9) {
      const t = [0, 3, 6].map((k) => [c.P[i + k], c.P[i + k + 1], c.P[i + k + 2]]);
      if (t.every(([x, y, z]) => y > ground(x, z) + 0.03 && y < ground(x, z) + 0.21)) tops.push(t);
    }
    const covered = (px, pz) => tops.some(([a, b, c]) => {
      const d = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]); if (Math.abs(d) < 1e-9) return false;
      const u = ((px - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (pz - a[2])) / d, v = ((b[0] - a[0]) * (pz - a[2]) - (px - a[0]) * (b[2] - a[2])) / d;
      return u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6;
    });
    for (let z = 51; z <= 214; z += 1) if (Math.hypot(0, z - 128) > 9.7) assert.ok(covered(0, z) || covered(3, z), `escalier interrompu à z = ${z}`);
    for (const zt of [78, 112, 146, 180]) for (const sx of [-1, 1]) for (const f of [0.05, 0.3, 0.5, 0.7, 0.95]) {
      const x = sx * (9 + 51 * f), z = zt + 7 + 4 * f; assert.ok(covered(x, z), `palier ${zt} interrompu en (${x.toFixed(1)}, ${z.toFixed(1)})`);
    }
    // murets : 12 points (4 terrasses × 3) de chaque côté, à hauteur de hanche, dans une boîte, sauf là où une rue et son
    // trottoir traversent le square (muret raccourci au bord du trottoir : ni dessiné ni bloquant) ; passage côté rampe dégagé
    let blocked = 0;
    for (const zt of [78, 112, 146, 180]) for (const sx of [-1, 1]) {
      for (const f of [0.25, 0.5, 0.75]) {
        const x = sx * (9 + 53 * f), z = zt + 4 * f, hit = boxes.some((b) => inBox(b, x, z, ground(x, z) + 0.5));
        if (inStreet(x, z, 0.85)) assert.ok(!hit, `muret sur un trottoir (${x}, ${z})`); else { assert.ok(hit, `muret (${x}, ${z}) sans collision`); blocked++; }
      }
      const x = sx * 61.5, z = zt + 4 * (52.5 / 53); if (!inStreet(x, z, 0.85)) assert.ok(!boxes.some((b) => inBox(b, x, z, ground(x, z) + 0.5)), `bout de muret côté rampe bloquant (${x}, ${z})`);
    }
    assert.ok(blocked >= 18, `${blocked} points de muret bloquants`);
    // chaque sommet du dessus d'un muret (gy + 0,77) est dans une boîte de collision, à la hauteur du muret : aucun bout de
    // muret visible et traversable (ancien défaut : 2,3 m sans collision côté rampe)
    let wallTop = 0;
    for (const c of B.chunks) for (let i = 0; i < c.P.length; i += 3) {
      const x = c.P[i], y = c.P[i + 1], z = c.P[i + 2], d = y - ground(x, z);
      if (Math.abs(d - 0.77) > 0.011 || Math.abs(x) < 8.3 || Math.abs(x) > 63 || z < 70 || z > 190) continue;
      wallTop++;
      const grow = (b) => ({ ...b, hw: b.hw + 1e-4, hd: b.hd + 1e-4 });
      assert.ok(boxes.some((b) => inBox(grow(b), x, z, y - 0.3)), `sommet de muret sans collision (${x.toFixed(2)}, ${z.toFixed(2)})`);
      assert.ok(!inStreet(x, z, 0.1), `muret sur une rue ou un trottoir (${x.toFixed(2)}, ${z.toFixed(2)})`);
    }
    assert.ok(wallTop >= 100, `${wallTop} sommets de dessus de muret`);
    // rues qui traversent le square, chaussée ET trottoirs (comme la sonde de voirie : jusqu'à hw + sw - 0,15, cercle de
    // 0,3 m) : aucune boîte de collision ; sur une rue, rien de plus haut que le dallage rehaussé (gy + 0,20)
    let probes = 0;
    for (const [hw, sw, pts] of SQUARE_ROADS) for (let k = 1; k < pts.length; k++) {
      const [ax, az] = pts[k - 1], [bx, bz] = pts[k], L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L;
      for (let t = 0; t <= L; t += 1) for (let o = -(hw + sw - 0.15); o <= hw + sw - 0.15 + 1e-6; o += 0.5) {
        const x = ax + ux * t + uz * o, z = az + uz * t - ux * o; if (Math.abs(x) > 75 || z < 40 || z > 225) continue;
        probes++;
        for (const [dx, dz] of [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]]) assert.ok(!boxes.some((b) => inBox(b, x + dx, z + dz, ground(x, z) + 0.5)), `collision sur la rue (${x.toFixed(1)}, ${z.toFixed(1)}), décalage ${o.toFixed(1)}`);
      }
    }
    assert.ok(probes > 1500, `${probes} sondes`);
    for (const c of B.chunks) for (let i = 0; i < c.P.length; i += 3) {
      const x = c.P[i], y = c.P[i + 1], z = c.P[i + 2];
      if (x < -90 || Math.abs(x) > 70 || z < 45 || z > 220 || y < ground(x, z) + 0.2011) continue;
      assert.ok(!inStreet(x, z, -0.01), `élément du square plus haut que le dallage sur une rue (${x.toFixed(2)}, ${z.toFixed(2)}, +${(y - ground(x, z)).toFixed(2)})`);
    }
    // bassin du palier : eau et margelle posées sur la pente (eau à gy + 0,075 partout, margelle ≤ gy + 0,16, rien sous l'eau
    // de flottant) ; montée par l'axe de l'escalier libre de toute collision
    let nb = 0;
    for (const c of B.chunks) for (let i = 0; i < c.P.length; i += 3) {
      const x = c.P[i], y = c.P[i + 1], z = c.P[i + 2], r = Math.hypot(x, z - 128); if (r > 9.61 || y < ground(x, z) - 0.31) continue;
      if (Math.abs(x) <= 7.01 && y - ground(x, z) <= 0.061) continue;   // dalles de l'escalier sous l'eau
      nb++; const dy = y - ground(x, z);
      if (r < 8.79) assert.ok(Math.abs(dy - 0.075) < 1e-6, `eau à ${dy.toFixed(3)} m du sol en (${x.toFixed(1)}, ${z.toFixed(1)})`);
      else assert.ok(dy <= 0.1601, `margelle à ${dy.toFixed(3)} m du sol`);
    }
    assert.ok(nb > 150, `${nb} sommets du bassin`);
    for (let z = 50; z <= 215; z += 0.5) for (const x of [-5, 0, 5]) if (!inStreet(x, z)) assert.ok(!boxes.some((b) => inBox(b, x, z, ground(x, z) + 0.5)), `escalier bloqué en (${x}, ${z})`);
    // voies du funiculaire (x = -82 ± 3) : rails à fleur de ballast, plus de poutres de 0,45 m (gy + 0,12, + 0,14 sur une rue)
    for (const c of B.chunks) for (let i = 0; i < c.P.length; i += 3) {
      const x = c.P[i], y = c.P[i + 1], z = c.P[i + 2]; if (x < -85.1 || x > -78.9 || z < 55 || z > 193 || Math.abs(x + 82 - 2.2) < 1.6 && Math.abs(z - 48.5) < 3.4) continue;
      if (boxes.some((bx) => bx.hw === 1.5 && inBox({ ...bx, hw: 1.5, hd: 3.4 }, x, z))) continue;      // cabines
      const st = [-0.4, 0, 0.4].some((dz) => { for (let xx = -86.75; xx <= -77.25; xx += 0.95) if (inStreet(xx, z + dz, 0.31)) return true; return false; });   // section du ballast sur une rue
      assert.ok(y - ground(x, z) <= (st ? 0.2601 : 0.1201), `voie du funiculaire à ${(y - ground(x, z)).toFixed(2)} m en (${x.toFixed(1)}, ${z.toFixed(1)})`);
    }
    // cabines du funiculaire : hors des rues
    for (const b of boxes) if (b.x < -80 && b.x > -85 && b.hw === 1.5) for (const [ox, oz] of [[-1.5, -3.3], [1.5, -3.3], [-1.5, 3.3], [1.5, 3.3], [0, 0]]) assert.ok(!inStreet(b.x + ox, b.z + oz, 0.3), `cabine sur une rue (${b.x}, ${b.z})`);
  }
});

test('place du Capitole : dallage, joints et croix posés sur le relief (pente de 1,8 m sur la place)', () => {
  const ground = (x, z) => 0.0105 * x - 0.0175 * z + 0.2 * Math.sin(x / 17);
  for (const far of [true, false]) {
    const { B } = build(TLS.tls_capitole_place, { far, ground });
    let top = 0, cross = 0;
    for (const c of B.chunks) for (let i = 0; i < c.P.length; i += 3) {
      const x = c.P[i], y = c.P[i + 1], z = c.P[i + 2], d = y - ground(x, z);
      if (Math.abs(d + 0.5) < 1e-6) continue;                                   // jupe enterrée du pourtour
      // croix (le disque central, centré sur son origine, est à demi encastré dans le dallage comme avant)
      if (Math.hypot(x, z) < 9.3 && (d > 0.069 || d < 0.059)) { cross++; assert.ok(d > 0.03 && d < 0.3, `croix à ${d.toFixed(3)} m`); continue; }
      top++; assert.ok(d >= 0.06 - 1e-6 && d <= 0.068 + 1e-6, `dallage à ${d.toFixed(3)} m du sol en (${x.toFixed(1)}, ${z.toFixed(1)})`);
    }
    assert.ok(top > 400 && cross > 100, `${top} sommets de dallage, ${cross} de la croix`);
  }
});
