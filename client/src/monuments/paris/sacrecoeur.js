// Basilique du Sacré-Cœur : travertin blanc, grand dôme ovoïde (83 m), quatre coupoles d'angle, porche à trois arches,
// campanile (84 m) derrière le chevet, podium et grand escalier.
import * as THREE from 'three';
import { P, arcadeShape, ovoid, Water, talus } from '../kit.js';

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

// Relief réel (grille IGN) : la butte descend de ≈ 4 m sous le podium (est plus bas que l'ouest) et de 25 à 35 % dans le
// square. Podium, grand escalier et échiffres lisent m.ground : rien ne part plus d'un y local fixe (ancienne butte
// analytique, plate devant la basilique). Les niveaux sont recalculés à chaque construction (grille régénérée comprise).
const STAIR_Z0 = 42, STAIR_Z1 = 50;                                            // grand escalier : du podium au haut du square

/** min / max du sol (fonction g) sur le rectangle local de centre (x, z), demi-côtés hw × hd, rotation ry ; pas ≤ 1 m. */
export function groundSpan(g, x, z, hw, hd, ry = 0) {
  const c = Math.cos(ry), s = Math.sin(ry), nx = Math.max(1, Math.ceil(hw)), nz = Math.max(1, Math.ceil(hd));
  let lo = Infinity, hi = -Infinity;
  for (let i = -nx; i <= nx; i++) for (let j = -nz; j <= nz; j++) {
    const u = (hw * i) / nx, v = (hd * j) / nz, y = g(x + u * c + v * s, z - u * s + v * c);
    if (y < lo) lo = y; if (y > hi) hi = y;
  }
  return { lo, hi };
}
/** Pente moyenne de l'axe du square (z = 50 → 215). Au-delà de STEEP_SLOPE, le square est en terrasses horizontales. */
export const STEEP_SLOPE = 0.12;
export const squareSlope = (g) => (g(0, 50) - g(0, 215)) / 165;

export function buildSacreCoeur(m) {
  const { B } = m, W = P.stoneW, WD = { ...P.stoneW, c: P.stoneW.c.map((v) => v * 0.9) };
  const gy = (x, z) => m.ground(x, z), span = (x, z, hw, hd, ry) => groundSpan(gy, x, z, hw, hd, ry);
  // quadrilatère (a, b, c, d) dont la normale pointe vers (ox, oy, oz)
  const face = (t, a, b, c, d, ox, oy, oz) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * ox + ny * oy + nz * oz < 0) t.push(...a, ...d, ...c, ...a, ...c, ...b); else t.push(...a, ...b, ...c, ...a, ...c, ...d);
  };
  // prisme à côtés verticaux sur le rectangle [x0, x1] × [z0, z1] : dessous yb(x, z), dessus yt(x, z) aux quatre coins
  const prism = (mat, x0, x1, z0, z1, yb, yt, o) => {
    const t = [], C = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], tp = C.map(([x, z]) => [x, yt(x, z), z]), bt = C.map(([x, z]) => [x, yb(x, z), z]);
    face(t, tp[0], tp[1], tp[2], tp[3], 0, 1, 0); face(t, bt[0], bt[3], bt[2], bt[1], 0, -1, 0);
    for (let k = 0; k < 4; k++) { const q = (k + 1) % 4, mx = (C[k][0] + C[q][0]) / 2 - (x0 + x1) / 2, mz = (C[k][1] + C[q][1]) / 2 - (z0 + z1) / 2; face(t, bt[k], bt[q], tp[q], tp[k], mx, 0, mz); }
    B.tris(mat, t, 0, 0, 0, 0, o);
  };
  // Massif à dessus horizontal (topY) sur le rectangle [x0, x1] × [z0, z1] : murs dont le pied suit le sol (un sommet
  // tous les `step` m au plus, à `dip` sous le sol le plus bas du demi-pas voisin), dessous en éventail sous le sol. Ni
  // vide sous le mur, ni fondation profonde côté haut (ancien défaut : boîte fondée à plat au point le plus bas de
  // l'emprise, 3 à 4 m sous le sol côté ouest). Rend le pied du mur le long de chaque côté : [[s, y], ...] par côté.
  const block = (mat, x0, x1, z0, z1, topY, step = 6.5, dip = 0.4, o = { jit: 0.03 }) => {
    const C = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], ring = [], t = [];
    for (let k = 0; k < 4; k++) {
      const [ax, az] = C[k], [bx, bz] = C[(k + 1) % 4], L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / step));
      for (let i = 0; i < n; i++) {
        const f = i / n, x = ax + (bx - ax) * f, z = az + (bz - az) * f, h = L / n / 2;
        let lo = Infinity; for (let d = -h; d <= h + 1e-6; d += h / 2) { const q = Math.min(1, Math.max(0, f + d / L)); lo = Math.min(lo, gy(ax + (bx - ax) * q, az + (bz - az) * q)); }
        ring.push([x, Math.min(lo - dip, topY - 0.2), z]);
      }
    }
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, cy = Math.min(...ring.map((p) => p[1]), gy(cx, cz) - dip) - 0.5;
    face(t, [x0, topY, z0], [x1, topY, z0], [x1, topY, z1], [x0, topY, z1], 0, 1, 0);
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], mx = (a[0] + b[0]) / 2 - cx, mz = (a[2] + b[2]) / 2 - cz;
      face(t, a, b, [b[0], topY, b[2]], [a[0], topY, a[2]], mx, 0, mz);
      const tri = [a, b, [cx, cy, cz]], ny = (b[2] - a[2]) * (cx - a[0]) - (b[0] - a[0]) * (cz - a[2]);
      t.push(...a, ...(ny < 0 ? tri[1] : tri[2]), ...(ny < 0 ? tri[2] : tri[1]));                     // dessous, vers le bas
    }
    B.tris(mat, t, 0, 0, 0, 0, o);
    return ring;
  };
  // ---- podium : dessus au moins 0,6 m au-dessus du sol le plus haut de son emprise ----
  // Sur la vraie butte, le sol descend de ≈ 4 m de l'ouest (amont) à l'est et vers l'avant : le podium est la terrasse de
  // la basilique, tenue par un MUR DE SOUTÈNEMENT (pied qui suit le sol, contreforts là où il dépasse 1,5 m, couronnement
  // et balustrade pleine au bord) ; sur tout l'avant, le grand escalier et ses échiffres descendent jusqu'au sol.
  const pod = span(0, 3, 21, 39), PY = Math.max(2.4, pod.hi + 0.6), PB = pod.lo - 0.5;
  const PX = 21, PZ0 = -36, PZ1 = STAIR_Z0;
  block(WD, -PX, PX, PZ0, PZ1, PY - 0.4); B.box(P.stoneL, 2 * PX + 0.6, 0.4, PZ1 - PZ0 + 0.3, 0, PY - 0.4, (PZ0 - 0.3 + PZ1) / 2);   // couronnement (sans débord sur l'escalier)
  // balustrade pleine (0,9 m) sur les côtés et l'arrière ; dés et contreforts (en alternance tous les 6,5 m) dans la
  // version proche
  for (const [x, z, w, d] of [[-PX + 0.25, (PZ0 + PZ1) / 2, 0.5, PZ1 - PZ0], [PX - 0.25, (PZ0 + PZ1) / 2, 0.5, PZ1 - PZ0], [0, PZ0 + 0.25, 2 * PX, 0.5]]) {
    B.box(P.stoneL, w, 0.75, d, x, PY, z); B.box(P.stoneL, w + 0.16, 0.15, d + (d > w ? 0 : 0.16), x, PY + 0.75, z, 0, { jit: 0.02 });
  }
  if (B.hi) {
    for (const [i0, ox, oz] of [[0, 0, -1], [1, 1, 0], [3, -1, 0]]) {             // côtés -Z (arrière), +X (est), -X (ouest)
      const [ax, az] = [[-PX, PZ0], [PX, PZ0], [PX, PZ1], [-PX, PZ1]][i0], [bx, bz] = [[-PX, PZ0], [PX, PZ0], [PX, PZ1], [-PX, PZ1]][(i0 + 1) % 4];
      const L = Math.hypot(bx - ax, bz - az), n = Math.round(L / 6.5);
      for (let i = 1; i < n; i++) {
        const x = ax + ((bx - ax) * i) / n, z = az + ((bz - az) * i) / n;
        if (i % 2 === 0) B.box(P.stoneL, ox ? 0.68 : 0.6, 1.05, oz ? 0.68 : 0.6, x - ox * 0.25, PY, z - oz * 0.25, 0, { jit: 0.02 });   // dé de la balustrade
        const gb = Math.min(gy(x + ox * 0.35, z + oz * 0.35), gy(x, z)), h = PY - 0.7 - gb;
        if (h > 1.5 && i % 2) B.box(WD, Math.abs(ox) ? 0.7 : 1.4, h + 0.4, Math.abs(oz) ? 0.7 : 1.4, x + ox * 0.35, gb - 0.4, z + oz * 0.35, 0, { jit: 0.03 });   // contrefort
      }
    }
  }
  // ---- grand escalier : toute la largeur du podium (échiffres à ses deux angles), du podium (z = 42) au sol (z = 50) ----
  // Le sol du pied descend de ≈ 2 m d'ouest en est : chaque marche est horizontale dans le sens de la montée et sa hauteur
  // varie linéairement en travers (cinq points, placés sur les cassures du sol), de sorte que la DERNIÈRE marche arrive partout au sol (à 2 cm près) au
  // lieu de finir sur un ressaut de 1,5 m côté est. Contremarche de la dernière marche jusque sous le sol.
  const SW = 18.6, EX = 19.8, foot = (x) => Math.max(gy(x, STAIR_Z1), gy(x, STAIR_Z1 - 0.4)) + 0.02;   // demi-largeur ; axe des échiffres (18,6 → 21)
  // cinq points en travers : les deux rives, puis trois insérés là où le sol du pied s'écarte le plus de la ligne brisée
  // (le relief bilinéaire a des cassures aux bords des mailles de 30 m)
  const XS = [-SW, SW];
  for (let r = 0; r < 3; r++) {
    let best = 0, bx = 0;
    for (let x = -SW + 0.5; x < SW; x += 0.5) {
      let i = 0; while (XS[i + 1] < x) i++;
      const d = Math.abs(foot(x) - (foot(XS[i]) + ((foot(XS[i + 1]) - foot(XS[i])) * (x - XS[i])) / (XS[i + 1] - XS[i])));
      if (d > best && x - XS[i] > 2 && XS[i + 1] - x > 2) { best = d; bx = x; }
    }
    if (best > 0) { XS.push(bx); XS.sort((a, b) => a - b); } else XS.splice(1, 0, (XS[0] + XS[1]) / 2);
  }
  const gF = XS.map(foot);
  const nS = Math.max(8, Math.round((PY - Math.min(...gF)) / 0.19)), run = (STAIR_Z1 - STAIR_Z0) / nS;
  const lvl = (i, k) => PY - (k * (PY - gF[i])) / nS, zk = (k) => STAIR_Z0 + k * run;
  const SB = span(0, (STAIR_Z0 + STAIR_Z1) / 2, SW, (STAIR_Z1 - STAIR_Z0) / 2).lo - 0.3;
  {
    const t = [], last = XS.map((x) => Math.min(gy(x, STAIR_Z1), gy(x, STAIR_Z1 - 0.4)) - 0.3);
    if (B.far) {                                                                 // version lointaine : plan incliné (nez des marches)
      const fF = gF.map((y) => y - 0.1);                                         // à 0,1 m sous le giron final : au ras du sol au pied
      for (let i = 0; i < 4; i++) {
        face(t, [XS[i], PY, STAIR_Z0], [XS[i + 1], PY, STAIR_Z0], [XS[i + 1], fF[i + 1], STAIR_Z1], [XS[i], fF[i], STAIR_Z1], 0, 1, 0);
        face(t, [XS[i], fF[i], STAIR_Z1], [XS[i + 1], fF[i + 1], STAIR_Z1], [XS[i + 1], last[i + 1], STAIR_Z1], [XS[i], last[i], STAIR_Z1], 0, 0, 1);
      }
      for (const [i, s] of [[0, -1], [4, 1]]) face(t, [XS[i], PY, STAIR_Z0], [XS[i], fF[i], STAIR_Z1], [XS[i], SB, STAIR_Z1], [XS[i], SB, STAIR_Z0], s, 0, 0);
    } else for (let k = 1; k <= nS; k++) {
      for (let i = 0; i < 4; i++) {
        face(t, [XS[i], lvl(i, k), zk(k - 1)], [XS[i + 1], lvl(i + 1, k), zk(k - 1)], [XS[i + 1], lvl(i + 1, k), zk(k)], [XS[i], lvl(i, k), zk(k)], 0, 1, 0);   // giron
        face(t, [XS[i], lvl(i, k - 1), zk(k - 1)], [XS[i + 1], lvl(i + 1, k - 1), zk(k - 1)], [XS[i + 1], lvl(i + 1, k), zk(k - 1)], [XS[i], lvl(i, k), zk(k - 1)], 0, 0, 1);   // contremarche
        if (k === nS) face(t, [XS[i], lvl(i, k), zk(k)], [XS[i + 1], lvl(i + 1, k), zk(k)], [XS[i + 1], last[i + 1], zk(k)], [XS[i], last[i], zk(k)], 0, 0, 1);
      }
      for (const [i, s] of [[0, -1], [4, 1]]) face(t, [XS[i], lvl(i, k), zk(k - 1)], [XS[i], lvl(i, k), zk(k)], [XS[i], SB, zk(k)], [XS[i], SB, zk(k - 1)], s, 0, 0);
    }
    B.tris(P.stoneL, t, 0, 0, 0, 0, { jit: 0.03 });
  }
  // échiffres : murs latéraux aux angles du podium, pied qui suit le sol, dessus rampant 1 m au-dessus des marches de rive
  // (ancien dessus plat à PY + 1 sur toute la longueur : 6 m de mur au-dessus du sol côté est, au pied de l'escalier)
  const rake = (i, z) => PY + (gF[i] - PY) * Math.min(1, Math.max(0, (z - STAIR_Z0) / (STAIR_Z1 - STAIR_Z0)));
  for (const [sx, i] of [[-1, 0], [1, 4]]) {
    const x = sx * EX, zs = [STAIR_Z0 - 0.1, STAIR_Z0 + 2, STAIR_Z0 + 4, STAIR_Z0 + 6, STAIR_Z1 + 0.3];
    for (let k = 1; k < zs.length; k++) {
      prism(WD, x - 1.2, x + 1.2, zs[k - 1], zs[k], (xx, z) => gy(xx, z) - 0.4, (xx, z) => rake(i, z) + 1, { jit: 0.03 });
      // collision par tronçon : du pied au dessus de l'échiffre (on ne l'enjambe pas, on ne la traverse pas)
      const sp = span(x, (zs[k - 1] + zs[k]) / 2, 1.2, (zs[k] - zs[k - 1]) / 2);
      m.collide.box(x, (zs[k - 1] + zs[k]) / 2, 1.2, (zs[k] - zs[k - 1]) / 2, 0, sp.lo - 0.4, rake(i, zs[k - 1]) + 1);
    }
  }
  // Le joueur marche SUR le podium et SUR les marches (plateformes basses : le podium n'est qu'à 0,6-1,4 m au-dessus du
  // sol côté ouest). Massif du podium : bloquant sous son dessus (plafonné par la plateforme, index.js) ; balustrade
  // bloquante sur les côtés et l'arrière. L'escalier n'a plus de boîte de collision (ancienne boîte pleine de 42 × 7,6 m
  // jusqu'à PY + 1 : on butait au pied) : chaque marche est portée par yAt, giron exact du dessin (contremarches ≤ 0,2 m).
  m.collide.box(0, (PZ0 + PZ1) / 2, PX + 0.4, (PZ1 - PZ0) / 2 + 0.4, 0, PB);
  m.platform(0, (PZ0 + PZ1) / 2, PX, (PZ1 - PZ0) / 2, PY, 0, { low: true });
  const stairY = (x, z) => {
    const k = Math.min(nS, Math.max(1, Math.ceil((z - STAIR_Z0) / run - 1e-9)));
    let i = 0; while (i < 3 && x > XS[i + 1]) i++;
    const f = Math.min(1, Math.max(0, (x - XS[i]) / (XS[i + 1] - XS[i])));
    return lvl(i, k) + (lvl(i + 1, k) - lvl(i, k)) * f;
  };
  m.platform(0, (STAIR_Z0 + STAIR_Z1) / 2, SW, (STAIR_Z1 - STAIR_Z0) / 2, PY, 0, { low: true, yAt: (lx, lz) => stairY(lx, (STAIR_Z0 + STAIR_Z1) / 2 + lz) });
  for (const [x, z, hw, hd] of [[-PX + 0.25, (PZ0 + PZ1) / 2, 0.3, (PZ1 - PZ0) / 2], [PX - 0.25, (PZ0 + PZ1) / 2, 0.3, (PZ1 - PZ0) / 2], [0, PZ0 + 0.25, PX, 0.3]]) m.collide.box(x, z, hw, hd, 0, -1e3, PY + 1.05, { over: PY });
  // Talus engazonné au pied du mur de soutènement (pente 2/3) : contre le mur, il monte à PY - WALL_MAX ; le mur nu
  // au-dessus du sol ou du talus ne dépasse nulle part WALL_MAX (ancien défaut : 4,6 à 5 m au coin est, devant l'escalier).
  // Le long des échiffres, il suit le rampant de l'escalier. Rien devant l'escalier (côté z1). Le talus se parcourt à pied.
  const WALL_MAX = 1.9, TAL = 1 / 1.5;
  const tal = talus(B, P.gazon, gy, -PX, PX, PZ0, STAIR_Z1 + 0.3, (px, pz) => (pz <= STAIR_Z0 ? PY : rake(px < 0 ? 0 : 4, pz)) - WALL_MAX, TAL, (px, pz, s) => s !== 'z1');
  for (const b of tal.bands) m.platform(b.x, b.z, b.hw, b.hd, b.top, 0, { low: true, yAt: (lx, lz) => tal.yAt(b.x + lx, b.z + lz) });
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
  // collisions de la basilique, posées SUR le podium (pied à PY - 0,02 : elles ne portent pas la plateforme du podium et
  // ne sont donc pas rabotées à son niveau) : nef et façade jusqu'aux portes, chevet, campanile, piles du porche
  const ON = -1e3, OV = { over: PY };                                        // pied au sol, mais seule une plateforme au-dessus du podium les plafonne
  m.collide.box(0, 8.45, 17.6, 17.95, 0, ON, 1e4, OV); m.collide.circle(0, -9.5, 13.6, ON, 1e4, OV); m.collide.box(0, -27, 5.8, 5.8, 0, ON, 1e4, OV);
  for (const [x, hw] of [[-13.15, 1.35], [-4.7, 1.5], [4.7, 1.5], [13.15, 1.35]]) m.collide.box(x, 35.3, hw, 0.95, 0, ON, PY + 17.5, OV);
  for (const sx of [-1, 1]) for (const [z0, z1] of [[26.2, 28.4], [33.6, 36.2]]) m.collide.box(sx * 13.7, (z0 + z1) / 2, 0.8, (z1 - z0) / 2, 0, ON, PY + 17.5, OV);
  // ---- galerie du dôme (belvédère bv_sacrecoeur) : balcon au pied de la coupole, face à Paris (sud), à PY + 51,7 ----
  {
    const GY = 51.7, DZ = 8, bz = DZ + 12;
    B.group(0, PY, 0, 0, () => {
      B.box(P.stoneL, 5.8, 0.45, 2.6, 0, GY - 0.45, bz); B.box(P.stoneL, 6.2, 0.25, 0.3, 0, GY - 0.7, bz + 1.15);
      B.box(P.stoneL, 5.8, 1.0, 0.22, 0, GY, bz + 1.19); for (const sx of [-1, 1]) B.box(P.stoneL, 0.22, 1.0, 2.6, sx * 2.79, GY, bz);
      if (B.hi) for (let i = 0; i <= 8; i++) B.box(W, 0.3, 1.12, 0.3, -2.75 + i * 0.6875, GY, bz + 1.19, 0, { jit: 0 });
    });
    const F = PY + GY - 0.02, OG = { over: PY + GY };                          // garde-corps : pied au sol (dans la nef), plafond propre
    m.collide.box(0, bz + 1.25, 3, 0.18, 0, -1e3, F + 1.2, OG); m.collide.box(0, DZ + 10.55, 3, 0.2, 0, -1e3, F + 3, OG);
    for (const sx of [-1, 1]) m.collide.box(sx * 2.85, bz, 0.15, 1.35, 0, -1e3, F + 1.2, OG);
    m.platform(0, bz, 2.65, 1.1, PY + GY, 0, { low: true });
    m.belvedere('bv_sacrecoeur', { top: [0, bz + 0.2, PY + GY], look: [0, 1], foot: [0, 39, PY] });
  }
  // ---- square Louise-Michel : gradins, escaliers et rampes épousant la pente, funiculaire à l'ouest ----
  // (gy : défini en tête de la construction)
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
  // Vraie butte (pente moyenne de l'axe > STEEP_SLOPE, ≈ 25 % sur la grille IGN, 33 % autour du milieu du square) :
  // tout ce qui doit être horizontal l'est, par gradins qui suivent la pente.
  //  - Paliers latéraux : deux bandes parallèles de 1,3 m (au lieu d'une dalle de 5 m qui dominait le sol de 2 m à son
  //    bord aval), chacune en tronçons horizontaux sur lesquels le sol varie de 0,22 m au plus, séparés par des marches ; dessus à 4 cm
  //    au-dessus du sol le plus haut du tronçon. Le moteur ne porte le joueur sur une dalle que 2 m au-dessus du relief
  //    (world/roofs.js) : sur ces gradins il marche sur le relief, à 0,3 m au plus sous le dessus en moyenne (voir notes).
  //  - Fontaine : cascade de huit bassins plats de 3 m (eau horizontale dans chacun, nappes entre bassins) au milieu de
  //    l'escalier central, qui reste drapé et praticable de part et d'autre (ancienne vasque de 16 m : tambour de 6 m de
  //    haut en aval, qui barrait l'axe).
  //  - L'escalier central, les rampes, les murets et les voies du funiculaire restent drapés : ce sont des pentes.
  // Sur une pente douce (ancienne butte analytique, tests purs), le dessin à fleur de sol ci-dessus est conservé.
  const STEEP = squareSlope(gy) > STEEP_SLOPE;
  // une emprise (rectangle local tourné de ry) touche-t-elle une rue ou son trottoir (à 0,3 m près) ?
  const onStreet = (cx, cz, hw, hd, ry) => {
    const c = Math.cos(ry), sn = Math.sin(ry), nv = Math.max(1, Math.ceil(hd));
    for (const u of [-hw, 0, hw]) for (let j = -nv; j <= nv; j++) { const v = (hd * j) / nv; if (inStreet(cx + u * c + v * sn, cz - u * sn + v * c, 0.3)) return true; }
    return false;
  };
  // dalle horizontale en gradins de (x0, z0) à (x1, z1), largeur w, décalée de `off` en travers (vers l'aval, +z) :
  // tronçons d'au plus maxDrop de dénivelé du sol (12 m au plus), dessus à h au-dessus du sol le plus haut de
  // l'emprise ; faces latérales et bouts jusqu'à 0,3 m sous le sol à chaque coin (pas de dessous : il est sous le sol).
  // Un tronçon qui touche une rue ou son trottoir n'est pas dessiné (la terrasse s'arrête au bord du trottoir).
  const flat = (mat, x0, z0, x1, z1, w, h, maxDrop, off = 0, back = true) => {
    const L = Math.hypot(x1 - x0, z1 - z0), ux = (x1 - x0) / L, uz = (z1 - z0) / L, ry = Math.atan2(ux, uz);
    const nx = ux > 0 ? -uz : uz, nz = Math.abs(ux);                            // travers, vers l'aval
    x0 += nx * off; z0 += nz * off; x1 += nx * off; z1 += nz * off;
    const t = [], px = nx * w / 2, pz = nz * w / 2;
    // découpe adaptée au relief : un tronçon s'arrête dès que le sol varie de plus de maxDrop le long de son bord amont
    // ou de son bord aval (marches plus fréquentes là où la pente en long est forte)
    const pf = (sc) => { const cx = x0 + ux * sc, cz = z0 + uz * sc; return [gy(cx - px, cz - pz), gy(cx + px, cz + pz)]; };
    const cuts = [0]; let r = null;                                             // r : [min, max] du sol le long de chaque bord
    for (let sc = 0; sc <= L; sc += 0.5) {
      const [a, b] = pf(sc), r2 = r ? [Math.min(r[0], a), Math.max(r[1], a), Math.min(r[2], b), Math.max(r[3], b)] : [a, a, b, b];
      if (sc - cuts[cuts.length - 1] > 0.6 && (Math.max(r2[1] - r2[0], r2[3] - r2[2]) > maxDrop || sc - cuts[cuts.length - 1] > 12)) { cuts.push(sc - 0.25); r = [a, a, b, b]; } else r = r2;
    }
    if (L - cuts[cuts.length - 1] < 0.6 && cuts.length > 1) cuts.pop(); cuts.push(L);
    const n = cuts.length - 1, ys = [];
    for (let i = 0; i < n; i++) { const d = cuts[i + 1] - cuts[i], sc = (cuts[i] + cuts[i + 1]) / 2, cx = x0 + ux * sc, cz = z0 + uz * sc; ys.push(onStreet(cx, cz, w / 2, d / 2, ry) ? null : span(cx, cz, w / 2, d / 2, ry).hi + h); }
    for (let i = 0; i < n; i++) {
      const y = ys[i]; if (y === null) continue;
      const sa = cuts[i] - 0.01, sb = cuts[i + 1] + 0.01, cx = x0 + ux * (sa + sb) / 2, cz = z0 + uz * (sa + sb) / 2, ax = x0 + ux * sa, az = z0 + uz * sa, bx = x0 + ux * sb, bz = z0 + uz * sb;
      const c = [[ax - px, az - pz], [bx - px, bz - pz], [bx + px, bz + pz], [ax + px, az + pz]], top = c.map(([x, z]) => [x, y, z]), bot = c.map(([x, z]) => [x, Math.min(gy(x, z) - 0.3, y - 0.1), z]);
      face(t, top[0], top[1], top[2], top[3], 0, 1, 0);
      // côtés en long (côté amont omis pour la bande aval : caché dans la bande amont, plus haute) ; bouts seulement là
      // où le voisin est plus bas (sinon cachés dans le voisin)
      for (const k of back ? [0, 2] : [2]) { const q = (k + 1) % 4; face(t, bot[k], bot[q], top[q], top[k], (c[k][0] + c[q][0]) / 2 - cx, 0, (c[k][1] + c[q][1]) / 2 - cz); }
      for (const [k, j] of [[1, i + 1], [3, i - 1]]) { if (j >= 0 && j < n && ys[j] !== null && ys[j] > y) continue; const q = (k + 1) % 4; face(t, bot[k], bot[q], top[q], top[k], (c[k][0] + c[q][0]) / 2 - cx, 0, (c[k][1] + c[q][1]) / 2 - cz); }
    }
    if (t.length) B.tris(mat, t, 0, 0, 0, 0, { jit: 0.03 });
    // le joueur marche SUR chaque tronçon (plateforme basse : ils ne sont qu'à 0,04-0,5 m au-dessus du sol) ; une seule
    // plateforme par bande, son relief propre donne la hauteur du tronçon sous les pieds (rien sur les portions de rue)
    const top = Math.max(...ys.filter((y) => y !== null));
    if (top > -Infinity) m.platform((x0 + x1) / 2, (z0 + z1) / 2, w / 2, L / 2, top, ry, { low: true, yAt: (lx, lz) => {
      const sc = lz + L / 2; let i = 0; while (i < n - 1 && sc > cuts[i + 1]) i++;
      return ys[i] === null ? -Infinity : ys[i];
    } });
  };
  // cascade : bassins plats de CZ0 à CZ1 (largeur 2 × CW) ; eau à 0,15 m au-dessus du sol le plus haut de chaque bassin,
  // pierre fondée 0,3 m sous le plus bas (aucun vide), rebords latéraux et seuil aval ; collision bornée par bassin
  // (du pied au rebord + 0,6 m) : on longe la cascade par l'escalier, à 3,8 m de l'axe.
  const CZ0 = 116, CZ1 = 140, CN = 8, CW = 3.2;
  const cascade = () => {
    const bs = [], wat = [], W = B.hi ? new Water() : null;
    for (let k = 0; k < CN; k++) {
      const za = CZ0 + ((CZ1 - CZ0) * k) / CN, zb = CZ0 + ((CZ1 - CZ0) * (k + 1)) / CN, zc = (za + zb) / 2, hd = (zb - za) / 2;
      const sp = span(0, zc, CW, hd), wy = sp.hi + 0.15, b = sp.lo - 0.3;
      bs.push({ za, zb, wy });
      B.box(P.stoneL, 2 * CW, wy - 0.04 - b, zb - za, 0, b, zc, 0, { jit: 0.02 });
      wat.push(-CW + 0.4, wy, za + (k ? 0.02 : 0.4), CW - 0.4, wy, za + (k ? 0.02 : 0.4), CW - 0.4, wy, zb - 0.3, -CW + 0.4, wy, za + (k ? 0.02 : 0.4), CW - 0.4, wy, zb - 0.3, -CW + 0.4, wy, zb - 0.3);
      if (B.hi) {
        for (const sx of [-1, 1]) B.box(P.stoneL, 0.4, 0.29, zb - za, sx * (CW - 0.2), wy - 0.04, zc, 0, { jit: 0.02 });
        B.box(P.stoneL, 2 * CW - 0.8, 0.12, 0.3, 0, wy - 0.04, zb - 0.15, 0, { jit: 0.02 });                 // seuil aval (l'eau déborde)
        if (!k) B.box(P.stoneL, 2 * CW - 0.8, 0.29, 0.4, 0, wy - 0.04, za + 0.2, 0, { jit: 0.02 });         // rebord amont
        else W.sheet(-CW + 0.5, za + 0.03, CW - 0.5, za + 0.03, bs[k - 1].wy + 0.08, wy + 0.02, 6);       // nappe du bassin amont
      }
      m.collide.box(0, zc, CW, hd, 0, b, wy + 0.6);
    }
    B.tris(P.water, wat, 0, 0, 0, 0, { jit: 0, up: true });
    if (W) m.add(W.mesh(m.kit, 'sacrecoeur:eau'));
  };
  // Escalier central sur la vraie butte : de vraies marches (ancien dallage drapé en rampe de 25-33 %, coupé à chaque
  // terrasse par une marche plate dont la face aval montait à 0,7 m). Giron horizontal dans le sens de la montée, dévers
  // en travers (cinq colonnes : le sol tombe d'≈ 1 m d'ouest en est sur 14 m), contremarches de CS_RISE au plus ;
  // chaque giron est au-dessus du sol le plus haut de son emprise (jamais enterré), son bord aval à CS_RISE au plus du sol.
  // Interrompu là où une rue du réseau et son trottoir le traversent (rue du Cardinal-Dubois) : la dernière marche
  // rejoint le trottoir. Le joueur est porté par yAt (giron exact du dessin). La cascade est posée dessus.
  const CS_X = [-7, -3.5, 0, 3.5, 7], CS_RISE = 0.18, CS_Z0 = 50, CS_Z1 = 215;
  const centralStair = () => {
    const off = (z) => { for (let x = -7; x <= 7; x += 1) if (inStreet(x, z, 0.3)) return false; return true; };
    const segs = []; let a = null;
    for (let z = CS_Z0; z <= CS_Z1 + 1e-6; z += 0.25) {
      const o = off(z), last = z + 0.25 > CS_Z1 + 1e-6;
      if (o && a === null) a = z;
      if ((!o || last) && a !== null) { const b = o ? z : z - 0.25; if (b - a > 1) segs.push([a, b]); a = null; }
    }
    const treads = [];
    // giron de z à z2 : niveau de chaque colonne (sol le plus haut de l'emprise + 2 cm, relevé si le relief passe
    // au-dessus entre deux colonnes) et plus grande hauteur du bord aval au-dessus du sol
    const SX = []; for (let x = -7; x <= 7 + 1e-6; x += 0.875) SX.push(x);
    const lerpX = (lv, x) => { let i = 0; while (i < 3 && x > CS_X[i + 1]) i++; return lv[i] + ((lv[i + 1] - lv[i]) * (x - CS_X[i])) / (CS_X[i + 1] - CS_X[i]); };
    const tread = (z, z2) => {
      const lv = CS_X.map((x) => { let h = -Infinity; for (let zz = z; zz < z2 + 0.05; zz += 0.1) h = Math.max(h, gy(x, Math.min(zz, z2))); return h + 0.02; });
      for (let i = 0; i < 4; i++) for (let f = 0.25; f < 1; f += 0.25) {
        const x = CS_X[i] + (CS_X[i + 1] - CS_X[i]) * f; let e = 0;
        for (let zz = z; zz < z2 + 0.05; zz += 0.25) e = Math.max(e, gy(x, Math.min(zz, z2)) + 0.02 - (lv[i] + (lv[i + 1] - lv[i]) * f));
        if (e > 0) { lv[i] += e; lv[i + 1] += e; }
      }
      let fl = 0; for (const x of SX) fl = Math.max(fl, lerpX(lv, x) - gy(x, z2));
      return { lv, fl };
    };
    for (const [za, zb] of segs) {
      let z = za;
      while (zb - z > 0.05) {
        let z2 = Math.min(zb, z + 0.3), q = tread(z, z2);
        while (z2 < zb - 1e-6 && z2 - z < 2.4) {
          const n2 = Math.min(zb, z2 + 0.05), q2 = tread(z, n2);
          if (q2.fl > CS_RISE) break;
          z2 = n2; q = q2;
        }
        if (zb - z2 < 0.3 && zb - z2 > 0 && (z2 + zb) / 2 - z >= 0.3) { z2 = (z + zb) / 2; q = tread(z, z2); }   // pas de reliquat de moins de 0,3 m
        treads.push({ z0: z, z1: z2, lv: q.lv, first: z === za }); z = z2;
      }
    }
    const t = [], r = [];
    if (B.far) {                                                                 // au loin : plans inclinés par les nez de marche
      for (const [za, zb] of segs) {
        const T = treads.filter((q) => q.z0 >= za - 1e-6 && q.z1 <= zb + 1e-6), pts = [];
        T.forEach((q, k) => { if (k % 6 === 0) pts.push([q.z0, q.lv]); }); const L = T[T.length - 1]; pts.push([L.z1, L.lv]);
        for (let k = 1; k < pts.length; k++) for (let i = 0; i < 4; i++) face(t, [CS_X[i], pts[k - 1][1][i], pts[k - 1][0]], [CS_X[i + 1], pts[k - 1][1][i + 1], pts[k - 1][0]], [CS_X[i + 1], pts[k][1][i + 1], pts[k][0]], [CS_X[i], pts[k][1][i], pts[k][0]], 0, 1, 0);
        for (let k = 1; k < pts.length; k++) for (const [i, sx] of [[0, -1], [4, 1]]) face(r, [CS_X[i], pts[k - 1][1][i], pts[k - 1][0]], [CS_X[i], pts[k][1][i], pts[k][0]], [CS_X[i], gy(CS_X[i], pts[k][0]) - 0.3, pts[k][0]], [CS_X[i], gy(CS_X[i], pts[k - 1][0]) - 0.3, pts[k - 1][0]], sx, 0, 0);
      }
    } else for (let k = 0; k < treads.length; k++) {
      const q = treads[k], p = !q.first && treads[k - 1], last = k === treads.length - 1 || treads[k + 1].first;
      for (let i = 0; i < 4; i++) {
        face(t, [CS_X[i], q.lv[i], q.z0], [CS_X[i + 1], q.lv[i + 1], q.z0], [CS_X[i + 1], q.lv[i + 1], q.z1], [CS_X[i], q.lv[i], q.z1], 0, 1, 0);   // giron
        const up = p ? [p.lv[i], p.lv[i + 1]] : [q.lv[i], q.lv[i + 1]], dn = p ? [q.lv[i], q.lv[i + 1]] : [gy(CS_X[i], q.z0) - 0.3, gy(CS_X[i + 1], q.z0) - 0.3];
        face(r, [CS_X[i], up[0], q.z0], [CS_X[i + 1], up[1], q.z0], [CS_X[i + 1], dn[1], q.z0], [CS_X[i], dn[0], q.z0], 0, 0, p ? 1 : -1);   // contremarche (ou tête)
        if (last) face(r, [CS_X[i], q.lv[i], q.z1], [CS_X[i + 1], q.lv[i + 1], q.z1], [CS_X[i + 1], gy(CS_X[i + 1], q.z1) - 0.3, q.z1], [CS_X[i], gy(CS_X[i], q.z1) - 0.3, q.z1], 0, 0, 1);
      }
      for (const [i, sx] of [[0, -1], [4, 1]]) face(r, [CS_X[i], q.lv[i], q.z0], [CS_X[i], q.lv[i], q.z1], [CS_X[i], gy(CS_X[i], q.z1) - 0.3, q.z1], [CS_X[i], gy(CS_X[i], q.z0) - 0.3, q.z0], sx, 0, 0);
    }
    B.tris(P.pave, t, 0, 0, 0, 0, { jit: 0.02 }); B.tris(P.stoneL, r, 0, 0, 0, 0, { jit: 0.02 });
    const top = Math.max(...treads.map((q) => Math.max(...q.lv))), zc = (CS_Z0 + CS_Z1) / 2;
    m.platform(0, zc, 7, (CS_Z1 - CS_Z0) / 2, top, 0, { low: true, yAt: (lx, lz) => {
      const z = zc + lz; let lo = 0, hi = treads.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (treads[mid].z0 <= z) lo = mid; else hi = mid - 1; }
      const q = treads[lo]; if (!q || z < q.z0 - 1e-6 || z > q.z1 + 1e-6) return -Infinity;
      const x = Math.min(7, Math.max(-7, lx)); let i = 0; while (i < 3 && x > CS_X[i + 1]) i++;
      return q.lv[i] + ((q.lv[i + 1] - q.lv[i]) * (x - CS_X[i])) / (CS_X[i + 1] - CS_X[i]);
    } });
    return treads;
  };
  if (STEEP) centralStair(); else strip(P.pave, 0, 50, 0, 215, 14);           // escalier central (cascade posée dessus)
  for (const z of [78, 112, 146, 180]) {                                       // terrasses : murets, balustres, paliers
    // murets : bloquants partout où ils sont dessinés ; raccourcis au bord des trottoirs et à 2,8 m du bout côté rampe
    for (const sx of [-1, 1]) {
      strip(P.stoneD, sx * 9, z, sx * 62, z + 4, 1.1, 0.75, 0.02, { clearEnd: 2.8 });
      if (STEEP) for (const off of [-1.85, -0.55]) flat(P.pave, sx * 9, z + 5, sx * 60, z + 9, 1.3, 0.04, 0.22, off, off < -1);   // même découpe près et loin : la plateforme (version lointaine) est le dessin proche
      else strip(P.pave, sx * 9, z + 5, sx * 60, z + 9, 5);
    }
    if (!STEEP) strip(P.stoneL, -7, z - 2.2, 7, z - 2.2, 2.2, 0.22);              // vraie butte : ce sont des marches de l'escalier
    if (B.hi) for (const sx of [-1, 1]) { B.cyl(P.stoneL, 0.5, 0.6, 1.5, sx * 8.2, gy(sx * 8.2, z) , z, 8); B.sphere(P.stoneL, 0.55, sx * 8.2, gy(sx * 8.2, z) + 1.9, z, 8); }
  }
  for (const sx of [-1, 1]) { strip(P.pave, sx * 62, 66, sx * 66, 205, 4.5); strip(P.pave, sx * 20, 58, sx * 62, 66, 4.5); }   // rampes latérales
  if (STEEP) cascade(); else basin(0, 128);
  // funiculaire : deux voies, deux cabines, gares haute et basse. Les voies sont dessinées d'un seul tenant ; chaque
  // cabine (bloquante) est garée au plus près de sa position nominale, hors des rues et de leurs trottoirs (au besoin
  // à quai, sous l'auvent d'une gare : la voie croise la rue Saint-Éleuthère et son large trottoir).
  const FX = -82;
  // rails à fleur de ballast (dessus à gy + 0,12, ballast à gy + 0,10), sans collision (anciennes poutres de 0,45 m)
  for (const dx of [-2.2, 2.2]) for (const r of [-0.72, 0.72]) strip(P.ironD, FX + dx + r, 52, FX + dx + r, 196, 0.14, 0.06, 0.06);
  strip(P.paveD, FX, 52, FX, 196, 9.5, 0.08, 0.02);
  // cabine inclinée comme la voie : chaque coin à 0,5 m au-dessus du sol sous lui (côtés verticaux)
  const cabin = (dx, z0) => {
    const x = FX + dx, clear = (z) => z > 41 + 3.3 && z < 207 - 3.3 && [-1.5, 0, 1.5].every((ox) => [-3.3, -1.1, 1.1, 3.3].every((oz) => !inStreet(x + ox, z + oz, 0.4)));
    let z = z0; for (let d = 0; d <= 144; d += 0.5) { if (clear(z0 + d)) { z = z0 + d; break; } if (clear(z0 - d)) { z = z0 - d; break; } }
    const on = (y0) => (xx, zz) => gy(xx, zz) + y0, sp = span(x, z, 1.3, 3.1);
    prism(P.stoneW, x - 1.3, x + 1.3, z - 3.1, z + 3.1, on(0.5), on(3.2), { jit: 0.05 });
    prism(P.glass, x - 1.33, x + 1.33, z - 2.8, z + 2.8, on(1.7), on(2.8), { jit: 0 });
    prism({ ...P.glass, c: [0.05, 0.25, 0.5], r: 0.5 }, x - 1.33, x + 1.33, z - 3.12, z + 3.12, on(0.8), on(1.3), { jit: 0 });
    m.collide.box(x, z, 1.5, 3.3, 0, sp.lo - 0.3, sp.hi + 3.3);
  };
  cabin(-2.2, 84); cabin(2.2, 158);
  // gares : auvent à 5 m au-dessus du sol de l'axe, poteaux depuis le sol sous chacun, paroi vitrée côté amont
  for (const [z, d] of [[45, 12], [203, 12]]) {
    const y = gy(FX, z); B.box(P.steel, 11, 0.4, d, FX, y + 5, z);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const px = FX + sx * 5, pz = z + sz * (d / 2 - 0.6), gp = gy(px, pz) - 0.2; B.cyl(P.steel, 0.2, 0.2, y + 5 - gp, px, gp, pz, 6); m.collide.circle(px, pz, 0.4, gp, y + 5.4); }
    const zp = z - d / 2 + 0.3, gp = Math.max(...[-5, 0, 5].map((dx) => gy(FX + dx, zp))) + 0.3;
    B.box(P.glass, 10.6, y + 4.9 - gp, 0.15, FX, gp, zp, 0, { jit: 0 });
  }
  return { height: 86 };
}
