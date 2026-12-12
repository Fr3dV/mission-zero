// Basilique du Sacré-Cœur : travertin blanc, grand dôme ovoïde (83 m), quatre coupoles d'angle, porche à trois arches,
// campanile (84 m) derrière le chevet, podium et grand escalier.
import * as THREE from 'three';
import { P, arcadeShape, stairs, ovoid } from '../kit.js';

// Rues qui traversent le dessin du square Louise-Michel (axes relevés sur le réseau OSM du jeu, repère local du
// monument ; [demi-chaussée, trottoir, polyligne]). Le square s'arrête au bord de leurs trottoirs.
export const SQUARE_ROADS = [
  [3.5, 4.5, [[109.6, 132.7], [75.7, 166.7], [59, 184], [56.8, 187.1], [44.5, 241.8]]],                                       // rue Ronsard
  [3.5, 2.2, [[75, 167.4], [107.5, 183]]],                                                                                   // rue Cazotte
  [2, 5.1, [[-107.3, 50.6], [-67.2, 68.7], [-51.6, 65.5], [-43.1, 60.5]]],                                                   // rue Azaïs
  [3.5, 8, [[41, 84.6], [26.8, 92], [-21.1, 90.2], [-29.1, 90.3], [-44.2, 95.4], [-48.1, 96.5], [-68.6, 97.7]]],              // rue du Cardinal-Dubois
  [3.5, 1.5, [[-105, 183.8], [-89.8, 192.7]]],                                                                               // rue André-Barsacq
  [2.95, 8.5, [[-43.1, 60.5], [-40.8, 16.6]]],                                                                               // rue du Cardinal-Guibert
  [2.65, 25, [[-68.6, 97.7], [-88.1, 93.2], [-129, 77]]],                                                                    // rue Saint-Éleuthère
  [3.5, 1.6, [[-106.2, 132.5], [-84.9, 146.1]]],                                                                             // rue Gabrielle
  [2.75, 3.2, [[81.3, 23.1], [51.9, 70.8], [41, 84.6]]],                                                                     // rue Lamarck
  [3.95, 3.2, [[107.5, 188.7], [99.8, 226.1]]],                                                                              // rue Charles-Nodier
];
/** (x, z) local à moins de pad du bord extérieur du trottoir d'une de ces rues (rubans à bouts droits, comme le réseau). */
export function inStreet(x, z, pad = 0) {
  for (const [hw, sw, pts] of SQUARE_ROADS) for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k], dx = b[0] - a[0], dz = b[1] - a[1];
    let t = ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz);
    if ((t < 0 && k === 1) || (t > 1 && k === pts.length - 1)) continue; t = Math.max(0, Math.min(1, t));
    if (Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) <= hw + sw + pad) return true;
  }
  return false;
}

export function buildSacreCoeur(m) {
  const { B } = m, W = P.stoneW, WD = { ...P.stoneW, c: P.stoneW.c.map((v) => v * 0.9) }, PY = 2.4;
  // podium + escalier
  B.box(WD, 42, PY + 4, 78, 0, -4, 3); B.box(P.stoneL, 42.6, 0.4, 78.6, 0, PY - 0.4, 3);
  stairs(B, P.stoneL, 30, 12, PY / 12, 0.55, 0, 0, 42);
  for (const sx of [-1, 1]) B.box(WD, 2.4, PY + 1, 7, sx * 16.2, 0, 45.4);
  m.collide.box(0, 3, 21.4, 39.4); m.collide.box(0, 45.4, 17.5, 3.6);
  const lantern = (x, y, z, r, h) => {
    B.cyl(W, r * 1.25, r * 1.25, h * 0.12, x, y, z, 12); B.cyl(P.shadow, r * 0.7, r * 0.7, h * 0.5, x, y + h * 0.12, z, 10);
    if (B.hi) for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; B.cyl(W, r * 0.14, r * 0.14, h * 0.5, x + Math.sin(a) * r * 0.95, y + h * 0.12, z + Math.cos(a) * r * 0.95, 6); }
    B.cyl(W, r * 1.2, r * 1.2, h * 0.08, x, y + h * 0.62, z, 12); ovoid(B, W, r * 1.1, h * 0.45, x, y + h * 0.7, z, 12, 2);
    B.box(P.stoneL, 0.18, h * 0.22, 0.18, x, y + h * 1.13, z); B.box(P.stoneL, h * 0.1, 0.18, 0.18, x, y + h * 1.27, z);
  };
  B.group(0, PY, 0, 0, () => {
    // ---- corps principal (plan carré) ----
    B.box(W, 35, 27, 35, 0, 0, 8); B.box(P.stoneL, 36.4, 1, 36.4, 0, 26, 8); B.box(W, 33, 2.5, 33, 0, 27, 8);
    B.frustum(P.lead, 33, 33, 22, 22, 3, 0, 29.5, 8);
    // façade sud au-dessus du porche : grande baie, niche du Christ, pignon
    B.group(0, 0, 25.5, 0, () => {
      B.box(W, 16, 31, 1.6, 0, 0, 0.4); B.gable(W, P.lead, 17, 5, 2.2, 0, 31, 0.4);
      B.win(0, 17.5, 1.2, 5, 6.5, { arch: true, mat: P.vitrail, farMin: 0 }); B.box(P.shadow, 3, 5, 0.3, 0, 29.6, 1.1); B.statue(W, 0, 29.8, 1.5, 4.2);
      for (const sx of [-1, 1]) { B.win(sx * 11.5, 16, 0, 2.6, 6, { arch: true, mat: P.vitrail }); B.box(W, 2, 29, 2, sx * 8, 0, 0.6); }
    });
    for (const ry of [Math.PI / 2, -Math.PI / 2]) B.group(0, 0, 8, ry, () => {
      for (const x of [-8, 0, 8]) { B.win(x, 14, 17.5, 3, 7, { arch: true, mat: P.vitrail, farMin: 0 }); B.win(x, 3, 17.5, 2.2, 4.5, { arch: true, mat: P.vitrail }); }
      if (B.hi) for (const x of [-12.5, -4, 4, 12.5]) B.box(W, 1.6, 26, 1.2, x, 0, 17.6);
    });
    // ---- porche ----
    B.extrude(W, arcadeShape(-14.5, 14.5, 15.5, [{ x: -9, w: 5.6, h: 11.5 }, { x: 0, w: 6.4, h: 12.5 }, { x: 9, w: 5.6, h: 11.5 }]), 1.8, 0, 0, 34.4);
    for (const sx of [-1, 1]) B.extrude(W, arcadeShape(-5, 5, 15.5, [{ x: 0, w: 5.2, h: 11 }]), 1.6, sx * 14.5 - (sx > 0 ? 1.6 : 0), 0, 31, Math.PI / 2);
    B.box(W, 29, 1.2, 10.5, 0, 15.5, 31); B.box(P.stoneL, 30.4, 0.8, 11.4, 0, 16.7, 31);
    B.box(P.shadow, 27, 15, 0.3, 0, 0, 26.2);
    if (B.hi) { for (const x of [-9, 0, 9]) B.box(P.bronze, 3.4, 7, 0.3, x, 0, 26.5); for (let i = 0; i < 24; i++) B.box(W, 0.35, 1.3, 0.35, -13.8 + i * 1.2, 17.5, 35.6, 0, { jit: 0 }); B.box(W, 29, 0.3, 0.6, 0, 18.8, 35.6); }
    // statues équestres (Saint Louis, Jeanne d'Arc) : bronze vert-de-gris
    for (const sx of [-1, 1]) { B.box(W, 4.4, 2.2, 7, sx * 10.5, 17.5, 32); B.lump(P.verdigris, sx * 10.5, 19.7, 32, 3, 5.5, 5.5, 7, sx + 5); }
    // ---- grand dôme ----
    const DZ = 8;
    B.cyl(W, 11.4, 12.2, 5.5, 0, 31, DZ, 32);
    B.cyl(W, 9.6, 9.6, 14, 0, 36.5, DZ, 32); B.cyl(P.stoneL, 11.6, 11.4, 1.2, 0, 50.5, DZ, 32); B.cyl(W, 10.4, 10.9, 1.6, 0, 51.7, DZ, 32);
    const nd = B.far ? 10 : 20;
    for (let i = 0; i < nd; i++) {
      const a = (i + 0.5) * Math.PI * 2 / nd, s = Math.sin(a), c = Math.cos(a);
      B.cyl(W, 0.5, 0.56, 11.5, s * 10.6, 37.5, DZ + c * 10.6, 8);
      B.group(0, 0, DZ, a + Math.PI / nd, () => B.win(0, 39, 9.62, 1.9, 7.5, { arch: true, mat: P.shadow, frame: false, farMin: 0 }));
    }
    B.cyl(P.stoneL, 11.2, 11.2, 0.8, 0, 36.7, DZ, 32); B.cyl(P.stoneL, 11.3, 11.3, 0.9, 0, 49, DZ, 32);
    ovoid(B, W, 10.3, 21, 0, 53.3, DZ, 36, 2.2);
    if (B.hi) for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8; for (let k = 0; k < 6; k++) { const t = 0.08 + k * 0.14, r = 10.3 * Math.pow(1 - Math.pow(t, 2.2), 0.62) + 0.05; B.box(P.stoneL, 0.5, 0.8, 0.35, Math.sin(a) * r, 53.3 + 21 * t, DZ + Math.cos(a) * r, a, { jit: 0 }); } }
    lantern(0, 73.4, DZ, 2.3, 7.4);
    // ---- quatre coupoles d'angle ----
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = sx * 13.2, z = DZ + sz * 13.2;
      B.cyl(W, 4.4, 4.4, 7.5, x, 29, z, 16); B.cyl(P.stoneL, 5, 4.8, 0.8, x, 36.5, z, 16);
      for (let i = 0; i < 8; i++) B.group(x, 0, z, i * Math.PI / 4, () => B.win(0, 30.5, 4.42, 1.3, 3.8, { arch: true, mat: P.shadow, frame: false }));
      ovoid(B, W, 4.5, 9, x, 37.3, z, 18, 2.2); lantern(x, 46, z, 1.0, 3.4);
    }
    // ---- chevet et campanile ----
    B.cyl(W, 13, 13, 22, 0, 0, -9.5, 24, { t0: Math.PI / 2, tl: Math.PI }); B.dome(P.lead, 13.3, 6, 0, 22, -9.5, 24, { p0: Math.PI, pl: Math.PI });
    B.box(W, 26, 22, 4, 0, 0, -9);
    if (B.hi) for (let i = 0; i < 7; i++) B.group(0, 0, -9.5, Math.PI / 2 + (i + 0.5) * Math.PI / 7, () => B.win(0, 11, 13.02, 2, 6, { arch: true, mat: P.vitrail }));
    const CZ = -27;
    B.box(W, 10.5, 56, 10.5, 0, 0, CZ); B.box(P.stoneL, 11.6, 1, 11.6, 0, 55, CZ);
    B.box(W, 9.8, 13, 9.8, 0, 56, CZ); B.box(P.stoneL, 11.4, 1.2, 11.4, 0, 69, CZ);
    for (let k = 0; k < 4; k++) B.group(0, 0, CZ, k * Math.PI / 2, () => {
      for (const x of [-2.2, 2.2]) B.win(x, 57.5, 4.92, 2.6, 8.2, { arch: true, mat: P.shadow, frame: false, farMin: 0 });
      if (B.hi) { for (const x of [-4.2, 0, 4.2]) B.cyl(W, 0.4, 0.45, 10, x, 57, 5.2, 8); for (let j = 0; j < 4; j++) B.win(0, 8 + j * 11, 5.26, 1.1, 4.5, { arch: true, mat: P.shadow, frame: false }); }
    });
    B.cyl(W, 4.6, 4.9, 4, 0, 70.2, CZ, 16); ovoid(B, W, 4.8, 8.5, 0, 74.2, CZ, 18, 2); lantern(0, 80.2, CZ, 0.7, 2.6);
  });
  m.collide.circle(0, -9.5, 13.6); m.collide.box(0, -27, 5.8, 5.8);
  // ---- square Louise-Michel : gradins, escaliers et rampes épousant la pente, funiculaire à l'ouest ----
  const gy = (x, z) => m.ground(x, z);
  // Bande au sol entre deux points, découpée en tronçons de 12 m au plus. Chaque tronçon est une boîte DÉFORMÉE : ses
  // huit sommets sont posés sur le relief (dessus à gy + lift + h, dessous à gy - 0,5 sous chacun des quatre coins), donc
  // le dessus épouse la pente au lieu d'être plat (ancien défaut : dalles flottant jusqu'à |Δgy| au-dessus du sol).
  // Même nombre de triangles qu'une boîte (12). Les dallages (escalier, paliers, rampes, voies) sont dessinés d'un seul
  // tenant, comme avant la reprise des rues : la terrasse reste entière même là où une rue du réseau la recouvre ; sur
  // ces portions (chaussée ou trottoir, à 0,3 m près), le dallage est rehaussé de STREET_UP (dessus à gy + 0,20) pour
  // passer au-dessus du trottoir du réseau (+0,11 m, tiré vers la caméra par son biais de profondeur : environ +0,08 m à
  // 100 m) au lieu d'être percé par lui, comme l'était l'ancien dallage (dessus plat, à gy + 0,16 au moins).
  // wall : muret, bloquant sur TOUTE sa longueur dessinée (une collision par tronçon, de mêmes bornes que le dessin). Un
  // muret qui tombe sur une rue ou son trottoir (voir SQUARE_ROADS) est raccourci, dessin ET collision ensemble, au bord
  // du trottoir ; ses wall.clearEnd derniers mètres côté rampe latérale ne sont ni dessinés ni bloquants (passage).
  const STREET_UP = 0.14;
  const strip = (mat, x0, z0, x1, z1, w, h = 0.04, lift = 0.02, wall = null) => {
    const L = Math.hypot(x1 - x0, z1 - z0), ux = (x1 - x0) / L, uz = (z1 - z0) / L, px = uz * w / 2, pz = -ux * w / 2;
    // portions [début, fin, rehausse] : une section transversale (un point par mètre de largeur) qui touche une rue
    const nk = Math.max(1, Math.ceil(w)), DS = 0.25;
    const onStreet = (s) => { for (let k = 0; k <= nk; k++) { const f = 2 * k / nk - 1; if (inStreet(x0 + ux * s + px * f, z0 + uz * s + pz * f, 0.3)) return true; } return false; };
    let runs = [];
    for (let s = 0, r0 = 0, st = onStreet(0); ; s += DS) {
      const e = Math.min(s + DS, L), ns = e < L ? onStreet(e) : !st;
      if (ns !== st || e >= L) {
        const cut = e >= L ? L : e - DS / 2;
        if (!(wall && st)) runs.push([r0, cut, st ? STREET_UP : 0]);           // muret : portions sur une rue retirées
        r0 = cut; st = ns;
      }
      if (e >= L) break;
    }
    // fusionne les portions trop courtes (< 0,6 m) avec leur voisine ; muret : les supprime
    if (wall) runs = runs.filter(([a, b]) => b - a > 0.6);
    else for (let i = runs.length - 1; i > 0; i--) if (runs[i][1] - runs[i][0] < 0.6 || runs[i - 1][1] - runs[i - 1][0] < 0.6) { const up = Math.max(runs[i - 1][2], runs[i][2]); runs.splice(i - 1, 2, [runs[i - 1][0], runs[i][1], up]); }
    // passage dégagé au bout d'un muret : ni dessiné ni bloquant (ancien défaut : muret visible mais traversable sur
    // ses 2,3 derniers mètres, la collision s'arrêtant avant le dessin)
    if (wall && wall.clearEnd) runs = runs.map(([a, b, u]) => [a, Math.min(b, L - wall.clearEnd), u]).filter(([a, b]) => b - a > 0.6);
    for (const [r0, r1, up] of runs) {
      const Lr = r1 - r0, n = Math.max(1, Math.round(Lr / 12)), ht = lift + h + up;
      for (let i = 0; i < n; i++) {
        // léger recouvrement entre tronçons d'une même portion, pas au-delà de ses extrémités (bord de rue, marche)
        const sa = r0 + (Lr * i) / n - (i ? 0.1 : 0), sb = r0 + (Lr * (i + 1)) / n + (i < n - 1 ? 0.1 : 0);
        const ax = x0 + ux * sa, az = z0 + uz * sa, bx = x0 + ux * sb, bz = z0 + uz * sb;
        const c = [[ax + px, az + pz], [bx + px, bz + pz], [bx - px, bz - pz], [ax - px, az - pz]], g = c.map(([x, z]) => gy(x, z));
        const top = c.map(([x, z], k) => [x, g[k] + ht, z]), bot = c.map(([x, z], k) => [x, g[k] - 0.5, z]);
        const t = [], mx = (ax + bx) / 2, mz = (az + bz) / 2, my = (g[0] + g[2]) / 2;
        const quad = (a, b, cc, d) => {                                         // face orientée vers l'extérieur du tronçon
          const nx = (b[1] - a[1]) * (cc[2] - a[2]) - (b[2] - a[2]) * (cc[1] - a[1]), ny = (b[2] - a[2]) * (cc[0] - a[0]) - (b[0] - a[0]) * (cc[2] - a[2]), nz = (b[0] - a[0]) * (cc[1] - a[1]) - (b[1] - a[1]) * (cc[0] - a[0]);
          const fx = (a[0] + cc[0]) / 2 - mx, fy = (a[1] + cc[1]) / 2 - my, fz = (a[2] + cc[2]) / 2 - mz;
          if (nx * fx + ny * fy + nz * fz < 0) t.push(...a, ...d, ...cc, ...a, ...cc, ...b); else t.push(...a, ...b, ...cc, ...a, ...cc, ...d);
        };
        quad(top[0], top[1], top[2], top[3]); quad(bot[0], bot[3], bot[2], bot[1]);
        for (let k = 0; k < 4; k++) { const q = (k + 1) % 4; quad(bot[k], bot[q], top[q], top[k]); }
        B.tris(mat, t, 0, 0, 0, 0, { jit: 0.03 });
        if (wall) {                                                             // collision : du pied de la face basse au dessus du muret
          const ca = Math.max(sa, r0), cb = Math.min(sb, r1, L - wall.clearEnd); if (cb - ca < 0.5) continue;
          const cx = x0 + ux * (ca + cb) / 2, cz = z0 + uz * (ca + cb) / 2;
          m.collide.box(cx, cz, w / 2 + 0.05, (cb - ca) / 2, Math.atan2(ux, uz), Math.min(...g) - 0.5, Math.max(...g) + ht);
        }
      }
    }
  };
  // Bassin du palier « à fleur de sol », posé sur la pente (ancien défaut : cylindre plat posé à gy(centre) - 0,1 sur une
  // pente de 0,3 m, eau à 0,5-0,9 m au-dessus des dalles, rebord aval flottant). L'eau est une nappe maillée en anneaux
  // dont chaque sommet suit le relief (gy + 0,075, juste au-dessus du dallage de l'escalier à gy + 0,06) ; la margelle
  // (rayon 8,8 à 9,6) dépasse de 0,16 m, ses deux faces descendent jusqu'à l'eau et sous le sol. Ni marche ni collision :
  // on traverse le miroir d'eau à pied (ancienne collision : cercle de 9,5 m qui coupait la montée par l'escalier).
  const basin = (cx, cz) => {
    const NS = 32, R0 = 8.8, R1 = 9.6, RINGS = [0, 1.8, 3.6, 5.4, 7.2, R0], W = [], S = [], TOP = [];
    const pt = (r, k, dy) => { const a = (k % NS) * Math.PI * 2 / NS, x = cx + Math.sin(a) * r, z = cz + Math.cos(a) * r; return [x, gy(x, z) + dy, z]; };
    for (let j = 1; j < RINGS.length; j++) for (let k = 0; k < NS; k++) {
      const a0 = pt(RINGS[j - 1], k, 0.075), a1 = pt(RINGS[j - 1], k + 1, 0.075), b0 = pt(RINGS[j], k, 0.075), b1 = pt(RINGS[j], k + 1, 0.075);
      if (j === 1) W.push(...a0, ...b0, ...b1); else W.push(...a0, ...b0, ...b1, ...a0, ...b1, ...a1);
    }
    B.tris(P.water, W, 0, 0, 0, 0, { jit: 0, up: true });
    const face = (a, b, c, d, ox, oz) => {                                      // quadrilatère orienté vers (ox, oz)
      const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (nx * ox + nz * oz < 0) S.push(...a, ...d, ...c, ...a, ...c, ...b); else S.push(...a, ...b, ...c, ...a, ...c, ...d);
    };
    for (let k = 0; k < NS; k++) {
      const a = (k + 0.5) * Math.PI * 2 / NS, ox = Math.sin(a), oz = Math.cos(a);
      const i0 = pt(R0, k, 0.16), i1 = pt(R0, k + 1, 0.16), o0 = pt(R1, k, 0.16), o1 = pt(R1, k + 1, 0.16);
      TOP.push(...i0, ...o0, ...o1, ...i0, ...o1, ...i1);                       // dessus (retourné vers le haut par o.up)
      face(i0, i1, pt(R0, k + 1, 0.03), pt(R0, k, 0.03), -ox, -oz);             // face intérieure, jusque sous l'eau
      face(o0, o1, pt(R1, k + 1, -0.3), pt(R1, k, -0.3), ox, oz);               // face extérieure, enterrée
    }
    B.tris(P.stoneL, TOP, 0, 0, 0, 0, { jit: 0.02, up: true }); B.tris(P.stoneL, S, 0, 0, 0, 0, { jit: 0.02 });
  };
  strip(P.pave, 0, 50, 0, 215, 14);                                            // escalier central
  for (const z of [78, 112, 146, 180]) {                                       // terrasses : murets, balustres, paliers
    // murets : bloquants partout où ils sont dessinés ; raccourcis au bord des trottoirs et à 2,8 m du bout côté rampe
    for (const sx of [-1, 1]) { strip(P.stoneD, sx * 9, z, sx * 62, z + 4, 1.1, 0.75, 0.02, { clearEnd: 2.8 }); strip(P.pave, sx * 9, z + 5, sx * 60, z + 9, 5); }
    strip(P.stoneL, -7, z - 2.2, 7, z - 2.2, 2.2, 0.22);
    if (B.hi) for (const sx of [-1, 1]) { B.cyl(P.stoneL, 0.5, 0.6, 1.5, sx * 8.2, gy(sx * 8.2, z) , z, 8); B.sphere(P.stoneL, 0.55, sx * 8.2, gy(sx * 8.2, z) + 1.9, z, 8); }
  }
  for (const sx of [-1, 1]) { strip(P.pave, sx * 62, 66, sx * 66, 205, 4.5); strip(P.pave, sx * 20, 58, sx * 62, 66, 4.5); }   // rampes latérales
  basin(0, 128);
  // funiculaire : deux voies, deux cabines, gares haute et basse. Les voies sont dessinées d'un seul tenant ; chaque
  // cabine (bloquante) est garée au plus près de sa position nominale, hors des rues et de leurs trottoirs (au besoin
  // à quai, sous l'auvent d'une gare : la voie croise la rue Saint-Éleuthère et son large trottoir).
  const FX = -82;
  // rails à fleur de ballast (dessus à gy + 0,12, ballast à gy + 0,10), sans collision (anciennes poutres de 0,45 m)
  for (const dx of [-2.2, 2.2]) for (const r of [-0.72, 0.72]) strip(P.ironD, FX + dx + r, 52, FX + dx + r, 196, 0.14, 0.06, 0.06);
  strip(P.paveD, FX, 52, FX, 196, 9.5, 0.08, 0.02);
  const cabin = (dx, z0) => {
    const x = FX + dx, clear = (z) => z > 41 + 3.3 && z < 207 - 3.3 && [-1.5, 0, 1.5].every((ox) => [-3.3, -1.1, 1.1, 3.3].every((oz) => !inStreet(x + ox, z + oz, 0.4)));
    let z = z0; for (let d = 0; d <= 144; d += 0.5) { if (clear(z0 + d)) { z = z0 + d; break; } if (clear(z0 - d)) { z = z0 - d; break; } }
    const y = gy(x, z) + 0.5; B.box(P.stoneW, 2.6, 2.7, 6.2, x, y, z); B.box(P.glass, 2.66, 1.1, 5.6, x, y + 1.2, z, 0, { jit: 0 }); B.box({ ...P.glass, c: [0.05, 0.25, 0.5], r: 0.5 }, 2.66, 0.5, 6.24, x, y + 0.3, z, 0, { jit: 0 }); m.collide.box(x, z, 1.5, 3.3);
  };
  cabin(-2.2, 84); cabin(2.2, 158);
  for (const [z, d] of [[45, 12], [203, 12]]) { const y = gy(FX, z); B.box(P.steel, 11, 0.4, d, FX, y + 5, z); for (const sx of [-1, 1]) for (const sz of [-1, 1]) { B.cyl(P.steel, 0.2, 0.2, 5, FX + sx * 5, y, z + sz * (d / 2 - 0.6), 6); m.collide.circle(FX + sx * 5, z + sz * (d / 2 - 0.6), 0.4); } B.box(P.glass, 10.6, 2.4, 0.15, FX, y + 2.4, z + (z < 100 ? -d / 2 + 0.3 : d / 2 - 0.3), 0, { jit: 0 }); }
  return { height: 86 };
}
