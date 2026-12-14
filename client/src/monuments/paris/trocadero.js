// Trocadéro — palais de Chaillot : deux pavillons de tête, deux ailes en arc de cercle (≈ 195 m chacune, rayon ≈ 284 m)
// embrassant les jardins, parvis des Droits de l'homme (statues dorées) ouvert sur la Tour Eiffel,
// fontaines de Varsovie en contrebas (bassins en gradins, canons à eau et jets animés).
//
// Relief réel (grille IGN) : la colline de Chaillot descend de ≈ 27 m (place du Trocadéro) à ≈ 0 (quai), soit 27 m sur
// 300 m. Le pied du monument (y0 = heightAt du repère) est à mi-pente : RIEN n'est posé à un y local constant. Chaque
// élément lit m.ground sur son emprise (span) : niveau = sol le plus haut de l'emprise (jamais enterré), base = sol le
// plus bas moins une fondation (jamais de vide dessous). Les niveaux sont recalculés à chaque construction : ils restent
// justes si la grille est régénérée.
//  - Parvis des Droits de l'homme : dalle PLATE à la cote du parvis réel (celle de la place du Trocadéro, sol le plus
//    haut de son emprise ; la grille de 30 m l'avait lissée en rampe de 7,6 m). Entre les pavillons, il est de plain-pied
//    avec la place ; en avant des pavillons, la terrasse centrale (sur le théâtre) s'avance jusqu'au garde-corps du
//    belvédère, façade de pierre et portes du théâtre côté jardins ; de part et d'autre, deux escaliers descendent aux
//    jardins (marches de 16 cm, échiffre côté extérieur). Parvis, terrasse et marches sont des plateformes basses
//    (world/roofs.js) : le joueur marche dessus, même là où elles ne sont qu'à quelques centimètres du relief.
//  - Pavillons, ailes, pavillons d'extrémité : corniche au niveau du sol le plus haut de l'aile ; soubassement des ailes
//    et des pavillons d'extrémité en socle dont le dessous suit le sol (plinth : 0,4 m sous le sol à chaque coin, plus de
//    fondation à plat 2 m sous la rue côté ville) ; côté jardins, là où le sol descend de plus de 4 m sous le
//    rez-de-chaussée, un étage bas de baies.
//  - Fontaines de Varsovie : bassins plats en gradins (chaque bassin au-dessus du sol le plus haut de son emprise, mur
//    de soutènement jusqu'au plus bas), nappes d'eau entre gradins, canons et jets partant du plan d'eau réel.
//    Collisions bornées à la géométrie (fondation → dessus de la margelle).
import { P, Water, talus } from '../kit.js';

export function buildTrocadero(m) {
  const { B, kit } = m, S = P.stoneL, CZ = 212, R = 284, D2R = Math.PI / 180;
  const at = (deg, r = R) => [r * Math.sin(deg * D2R), CZ - r * Math.cos(deg * D2R)];
  const g = (x, z) => m.ground(x, z);
  // sol le plus bas / le plus haut sur un rectangle local (centre x, z ; demi-côtés hw × hd ; rotation ry comme B.group),
  // échantillonné tous les 2 m au plus (relief bilinéaire sur 30 m : les extrêmes sont aux bords)
  const span = (x, z, hw, hd, ry = 0) => {
    const c = Math.cos(ry), s = Math.sin(ry), nx = Math.max(1, Math.ceil(hw / 2)), nz = Math.max(1, Math.ceil(hd / 2));
    let lo = Infinity, hi = -Infinity;
    for (let i = -nx; i <= nx; i++) for (let j = -nz; j <= nz; j++) {
      const u = (hw * i) / nx, v = (hd * j) / nz, y = g(x + u * c + v * s, z - u * s + v * c);
      if (y < lo) lo = y; if (y > hi) hi = y;
    }
    return { lo, hi };
  };
  // quadrilatère (a, b, c, d) dont la normale pointe vers (ox, oz) (faces verticales des jupes)
  const quad = (t, a, b, c, d, ox, oz) => {
    const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (nx * ox + nz * oz < 0) t.push(...a, ...d, ...c, ...a, ...c, ...b); else t.push(...a, ...b, ...c, ...a, ...c, ...d);
  };
  // Socle d'un volume (rectangle local de centre x, z, demi-côtés hw × hd, rotation ry comme B.group) : dessus horizontal
  // à yTop, dessous plan passant à `dip` sous le sol de chaque coin, abaissé d'un bloc si le sol passe sous lui entre les
  // coins (grille 5 × 5). Même nombre de triangles qu'une boîte ; ni vide dessous, ni fondation de plusieurs mètres côté
  // haut (ancien défaut : boîte fondée à plat au sol le plus bas de l'emprise, jusqu'à 2,4 m sous la rue côté ville).
  const plinth = (mat, x, z, ry, hw, hd, yTop, dip = 0.4) => {
    const c = Math.cos(ry), s = Math.sin(ry), W = (u, v) => [x + u * c + v * s, z - u * s + v * c];
    const C = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]], yb = C.map(([u, v]) => g(...W(u, v)) - dip);
    let lower = 0;
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
      const a = i / 4, b = j / 4, y = a >= b ? yb[0] + (yb[1] - yb[0]) * a + (yb[2] - yb[1]) * b : yb[0] + (yb[2] - yb[3]) * a + (yb[3] - yb[0]) * b;   // diagonale 0-2
      lower = Math.max(lower, y - (g(...W(-hw + 2 * hw * a, -hd + 2 * hd * b)) - 0.1));
    }
    const P3 = C.map(([u, v], k) => { const [px, pz] = W(u, v); return [[px, yTop, pz], [px, Math.min(yb[k] - lower, yTop - 0.1), pz]]; }), t = [];
    const tri = (a, b, d, up) => { const ny = (b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]); if ((ny > 0) === up) t.push(...a, ...b, ...d); else t.push(...a, ...d, ...b); };
    tri(P3[0][0], P3[1][0], P3[2][0], true); tri(P3[0][0], P3[2][0], P3[3][0], true);
    tri(P3[0][1], P3[1][1], P3[2][1], false); tri(P3[0][1], P3[2][1], P3[3][1], false);
    for (let k = 0; k < 4; k++) {
      const q = (k + 1) % 4, [mx, mz] = W((C[k][0] + C[q][0]) / 2, (C[k][1] + C[q][1]) / 2);
      quad(t, P3[k][0], P3[q][0], P3[q][1], P3[k][1], mx - x, mz - z);
    }
    B.tris(mat, t, 0, 0, 0, 0, { jit: 0.03 });
    return Math.min(...yb) - lower;
  };
  let top = 36;                                                               // plus haut sommet local (plafond des collisions)

  // ---- parvis des Droits de l'homme : dalle plate, terrasse sur le théâtre, escaliers latéraux, statues dorées ----
  const PZ0 = -88, PZS = -21, PZF = 9, PXW = 31, PXT = 20.3, RISE = 0.16, RUN = 0.42;
  const pv = span(0, (PZ0 + PZS) / 2, PXW, (PZS - PZ0) / 2), pt2 = span(0, (PZS + PZF) / 2, PXT, (PZF - PZS) / 2);
  const YP = Math.max(pv.hi, pt2.hi) + 0.03;                                    // cote du parvis : jamais sous le sol
  // Mur drapé (parois du massif) : prisme d'épaisseur th le long de (x0, z0)-(x1, z1), du sol - 0,3 m (à chaque sommet,
  // tronçons de 2 m au plus) jusqu'à yTop. Pas de fondation plate au plus bas de l'emprise (le sol y varie de 4 m).
  const wallD = (mat, x0, z0, x1, z1, th, yTop) => {
    const L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.ceil(L / 2)), ux = (x1 - x0) / L, uz = (z1 - z0) / L, nx = -uz * th / 2, nz = ux * th / 2, t = [];
    for (let k = 0; k < n; k++) {
      const ax = x0 + ((x1 - x0) * k) / n, az = z0 + ((z1 - z0) * k) / n, bx = x0 + ((x1 - x0) * (k + 1)) / n, bz = z0 + ((z1 - z0) * (k + 1)) / n;
      const c = [[ax - nx, az - nz], [bx - nx, bz - nz], [bx + nx, bz + nz], [ax + nx, az + nz]], mx = (ax + bx) / 2, mz = (az + bz) / 2;
      const tp = c.map(([x, z]) => [x, yTop, z]), bt = c.map(([x, z]) => [x, Math.min(yTop - 0.1, g(x, z) - 0.3), z]);
      t.push(...tp[0], ...tp[2], ...tp[1], ...tp[0], ...tp[3], ...tp[2]);
      for (let q = 0; q < 4; q++) { const r = (q + 1) % 4; quad(t, bt[q], bt[r], tp[r], tp[q], (c[q][0] + c[r][0]) / 2 - mx, (c[q][1] + c[r][1]) / 2 - mz); }
    }
    B.tris(mat, t, 0, 0, 0, 0, { jit: 0.02, up: true });
  };
  { const t = [], sq = (x0, x1, z0, z1) => t.push(x0, YP, z0, x0, YP, z1, x1, YP, z1, x0, YP, z0, x1, YP, z1, x1, YP, z0);
    sq(-PXW, PXW, PZ0, PZS); sq(-PXT, PXT, PZS, PZF); B.tris(P.pave, t, 0, 0, 0, 0, { jit: 0, up: true }); }
  wallD(P.pave, -PXW, PZ0 + 0.2, PXW, PZ0 + 0.2, 0.4, YP);                      // côté place : quelques centimètres
  for (const sx of [-1, 1]) wallD(P.pave, sx * (PXW - 0.2), PZ0, sx * (PXW - 0.2), PZS, 0.4, YP);   // contre les pavillons
  m.platform(0, (PZ0 + PZS) / 2, PXW, (PZS - PZ0) / 2, YP, 0, { low: true }); m.platform(0, (PZS + PZF) / 2, PXT, (PZF - PZS) / 2, YP, 0, { low: true });
  m.collide.box(0, (PZ0 + PZS) / 2, PXW, (PZS - PZ0) / 2, 0, pv.lo - 0.5); m.collide.box(0, (PZS + PZF) / 2, PXT, (PZF - PZS) / 2, 0, pt2.lo - 0.5);   // massif (plafonné à YP)
  // façade de la terrasse côté jardins (portes du théâtre, inscription) et côtés au-dessus des escaliers
  wallD(S, -PXT - 0.3, PZF + 0.2, PXT + 0.3, PZF + 0.2, 0.45, YP);
  for (const sx of [-1, 1]) wallD(S, sx * (PXT + 0.15), PZS, sx * (PXT + 0.15), PZF + 0.42, 0.3, YP);
  B.box(P.gold, 26, 0.5, 0.12, 0, YP - 1.3, PZF + 0.46, 0, { jit: 0 });
  B.group(0, 0, PZF + 0.43, 0, () => { for (const x of [-12, -6, 0, 6, 12]) { const gd = g(x, PZF + 1), h = Math.min(4.5, YP - gd - 2.2); if (h >= 2.2) B.win(x, gd + 0.05, 0, 2.6, h, { arch: true, mat: P.shadow, farMin: 0 }); } });
  // garde-corps du belvédère (avant de la terrasse) et des côtés de la terrasse
  B.box(P.stoneD, 2 * PXT + 0.6, 1.1, 0.6, 0, YP, PZF + 0.1); m.collide.box(0, PZF + 0.1, PXT + 0.3, 0.3, 0, -1e3, YP + 1.1, { over: YP });
  for (const sx of [-1, 1]) { B.box(P.stoneD, 0.5, 1.1, PZF - PZS, sx * (PXT + 0.05), YP, (PZS + PZF) / 2); m.collide.box(sx * (PXT + 0.05), (PZS + PZF) / 2, 0.25, (PZF - PZS) / 2, 0, -1e3, YP + 1.1, { over: YP }); }
  // escaliers latéraux : de PZS vers les jardins, marches horizontales jusqu'à ce qu'elles rejoignent le sol
  for (const sx of [-1, 1]) {
    const xa = PXT + 0.3, xb = PXW, cx = sx * (xa + xb) / 2, hw = (xb - xa) / 2, lv = [];
    for (let k = 1; k < 80; k++) { const za = PZS + (k - 1) * RUN, sp = span(cx, za + RUN / 2, hw, RUN / 2), y = YP - k * RISE; if (y <= sp.lo) break; lv.push(y); }
    const n = lv.length, zEnd = PZS + n * RUN, top = [], t = [], X0 = Math.min(sx * xa, sx * xb), X1 = Math.max(sx * xa, sx * xb);
    for (let k = 0; k < n; k++) {
      const za = PZS + k * RUN, zb = za + RUN, up = k ? lv[k - 1] : YP;
      top.push(X0, lv[k], za, X0, lv[k], zb, X1, lv[k], zb, X0, lv[k], za, X1, lv[k], zb, X1, lv[k], za);   // giron
      quad(t, [X0, up, za], [X1, up, za], [X1, lv[k], za], [X0, lv[k], za], 0, 1);                      // contremarche
      if (k === n - 1) quad(t, [X0, lv[k], zb], [X1, lv[k], zb], [X1, g(X1, zb) - 0.3, zb], [X0, g(X0, zb) - 0.3, zb], 0, 1);
    }
    if (n) { B.tris(P.pave, top, 0, 0, 0, 0, { jit: 0.02, up: true }); B.tris(P.stoneL, t, 0, 0, 0, 0, { jit: 0.03 }); }
    if (n) m.platform(cx, (PZS + zEnd) / 2, hw, (zEnd - PZS) / 2, lv[0], 0, { low: true, yAt: (lx, lz) => lv[Math.min(n - 1, Math.max(0, Math.floor((lz + (zEnd - PZS) / 2) / RUN)))] });
    // échiffre extérieure : du pavillon au pied de l'escalier, dessus rampant 1 m au-dessus des marches
    const ex = sx * (PXW + 0.3), rk = (z) => (z <= PZS ? YP : YP - (RISE * (z - PZS)) / RUN), zs = [-25];
    for (let z = PZS; z < zEnd + 0.3; z += 2.1) zs.push(Math.min(z, zEnd + 0.3)); if (zs[zs.length - 1] < zEnd + 0.3) zs.push(zEnd + 0.3);
    for (let k = 1; k < zs.length; k++) {
      const za = zs[k - 1], zb = zs[k], c = [[ex - 0.3, za], [ex + 0.3, za], [ex + 0.3, zb], [ex - 0.3, zb]], tt = [];
      const tp = c.map(([x, z]) => [x, Math.max(rk(z), g(x, z)) + 1, z]), bt = c.map(([x, z]) => [x, g(x, z) - 0.4, z]);
      tt.push(...tp[0], ...tp[2], ...tp[1], ...tp[0], ...tp[3], ...tp[2]);
      for (let q = 0; q < 4; q++) { const r = (q + 1) % 4, mx = (c[q][0] + c[r][0]) / 2 - ex, mz = (c[q][1] + c[r][1]) / 2 - (za + zb) / 2; quad(tt, bt[q], bt[r], tp[r], tp[q], mx, mz); }
      B.tris(P.stoneD, tt, 0, 0, 0, 0, { jit: 0.03, up: true });
      const sp = span(ex, (za + zb) / 2, 0.3, (zb - za) / 2); m.collide.box(ex, (za + zb) / 2, 0.3, (zb - za) / 2, 0, sp.lo - 0.4, Math.max(rk(za), sp.hi) + 1);
    }
  }
  if (B.hi) {                                                                   // joints du dallage (2 cm de relief)
    for (let i = 0; i < 11; i++) { const z = -84 + i * 9; B.box(P.paveD, z < PZS ? 2 * PXW - 1 : 2 * PXT - 1, 0.02, 0.9, 0, YP, z, 0, { jit: 0 }); }
    for (const x of [-10, 0, 10]) B.box(P.paveD, 0.9, 0.02, PZF - PZ0 - 2, x, YP, (PZ0 + PZF) / 2, 0, { jit: 0 });
    for (const x of [-20, 20]) B.box(P.paveD, 0.9, 0.02, PZS - PZ0 - 2, x, YP, (PZ0 + PZS) / 2, 0, { jit: 0 });
  }
  for (const sx of [-1, 1]) for (let i = 0; i < 4; i++) {                     // statues dorées sur leurs socles (sur le parvis)
    const x = sx * 27, z = -62 + i * 13, sp = span(x, z, 0.9, 0.9), b = sp.lo - 0.3, t = YP + 2.6;
    B.box(S, 1.8, t - b, 1.8, x, b, z); B.statue(P.gold, x, t, z, 3.6, -sx * Math.PI / 2); m.collide.circle(x, z, 1.2, -1e3, t + 3.6, { over: YP });
  }
  for (const sx of [-1, 1]) {
    // ---- pavillon de tête : rez-de-chaussée au sol le plus haut de l'emprise, soubassement jusqu'au plus bas ----
    const px = sx * 45, pz = -47, sp = span(px, pz, 13.5, 22), PY = sp.hi, b = sp.lo - 0.5 - PY;
    const gd = YP - PY;                                                         // seuil de la porte côté parvis (de plain-pied)
    const ss = span(px - sx * 10, pz + 24.5, 2.5, 2.5), sb = ss.lo - 0.3 - PY, st = ss.hi + 6 - PY;   // socle d'Apollon / Hercule
    B.group(px, PY, pz, 0, () => {
      B.box(S, 27, 32 - b, 44, 0, b, 0); B.box(P.stone, 28, 1.2, 45, 0, 32, 0); B.box(S, 25, 2.4, 42, 0, 33.2, 0);
      for (const s of [1, -1]) B.group(0, 0, s * 22, s > 0 ? 0 : Math.PI, () => {
        B.winRow(-10, 10, 6, 0.02, 5, 1.9, 19, { lit: 0.5, farMin: 0, frame: false }); B.box(P.gold, 22, 0.5, 0.12, 0, 28.3, 0.06, 0, { jit: 0 });   // inscriptions de Paul Valéry
        if (B.hi) for (let i = 0; i <= 5; i++) B.box(P.stone, 0.9, 25, 0.5, -10 + i * 4, 2.5, 0.1, 0, { jit: 0.02 });
      });
      for (const s of [1, -1]) B.group(s * 13.5, 0, 0, s * Math.PI / 2, () => { B.winRow(-18, 18, 6, 0.02, 9, 1.9, 19, { lit: 0.5, farMin: 0, frame: false }); if (B.hi) for (let i = 0; i <= 9; i++) B.box(P.stone, 0.9, 25, 0.5, -18 + i * 4, 2.5, 0.1, 0, { jit: 0.02 }); });
      B.group(-sx * 13.52, 0, -6, -sx * Math.PI / 2, () => B.win(0, gd + 0.02, 0.3, 6, 9, { mat: P.shadow, farMin: 0 }));
      B.box(S, 5, st - sb, 5, -sx * 10, sb, 24.5); B.lump(P.bronze, -sx * 10, st, 24.5, 4, 7, 3.4, 8, sx + 2);                  // Apollon / Hercule
    });
    m.collide.box(px, pz, 13.8, 22.3, 0, sp.lo - 0.5); m.collide.circle(px - sx * 10, pz + 24.5, 2.6, ss.lo - 0.3, ss.hi + 13);
    top = Math.max(top, PY + 35.6);
    // ---- aile courbe : segments tangents au cercle, corniche continue au niveau du sol le plus haut de l'aile ----
    const N = B.far ? 6 : 14, A0 = 12.6, A1 = 48.2, AE = 50.1, da = (A1 - A0) / N, len = R * da * D2R + 0.6;
    let WY = -Infinity;                                                        // même valeur pour les deux versions (pas de 1°)
    for (let a = A0; a <= AE + 0.5; a += 1) { const [x, z] = at(sx * a); WY = Math.max(WY, span(x, z, 6.5, 13, -sx * a * D2R).hi); }
    for (let i = 0; i < N; i++) {
      const a = sx * (A0 + (i + 0.5) * da), [x, z] = at(a), ry = -a * D2R, sw = span(x, z, len / 2, 10, ry);
      // sol le plus haut au pied de chaque façade (s = 1 : jardins, vers le centre du cercle ; s = -1 : rue)
      const face = [1, -1].map((s) => span(x + s * 10 * Math.sin(ry), z + s * 10 * Math.cos(ry), len / 2, 0.5, ry).hi - WY);
      const fb = plinth(P.stoneD, x, z, ry, len / 2, 10.2, WY + 2.4) - WY;          // soubassement sombre, pied qui suit le sol
      B.group(x, WY, z, ry, () => {
        B.box(S, len, 15.6, 20, 0, 2.4, 0); B.box(P.stone, len + 0.2, 0.9, 21, 0, 18, 0); B.box(S, len, 1.8, 17, 0, 18.9, 0);
        const nw = B.far ? 3 : 4;
        [1, -1].forEach((s, k) => B.group(0, 0, s * 10, s > 0 ? 0 : Math.PI, () => {
          B.winRow(-len / 2, len / 2, 3.6, 0.02, nw, 1.6, 12, { lit: 0.45, farMin: 0, frame: false });
          if (B.hi) for (let j = 0; j <= nw; j++) B.box(P.stone, 0.8, 15.4, 0.4, -len / 2 + j * len / nw, 2.4, 0.1, 0, { jit: 0.02 });
          // étage bas : là où le sol de la façade est à plus de 4 m sous le rez-de-chaussée (côté jardins surtout)
          const sill = face[k] + 0.9, h = Math.min(3.4, -0.6 - sill);
          if (B.hi && h >= 2.2) B.winRow(-len / 2, len / 2, sill, 0.22, nw, 1.6, h, { lit: 0.35, frame: false });
        }));
      });
      m.collide.box(x, z, len / 2, 10.2, ry, Math.min(sw.lo - 0.5, fb + WY));
    }
    top = Math.max(top, WY + 20.7);
    // ---- pavillon d'extrémité : même rez-de-chaussée que l'aile, soubassement jusqu'au sol le plus bas ----
    const ae = sx * AE, [ex, ez] = at(ae), ery = -ae * D2R, se = span(ex, ez, 10, 13, ery);
    const efb = plinth(S, ex, ez, ery, 10, 13, WY + 0.5);
    B.group(ex, WY, ez, ery, () => {
      B.box(S, 20, 24.5, 26, 0, 0.5, 0); B.box(P.stone, 21, 1, 27, 0, 25, 0);
      for (const s of [1, -1]) B.group(0, 0, s * 13, s > 0 ? 0 : Math.PI, () => B.winRow(-8, 8, 4, 0.02, 4, 1.8, 16, { lit: 0.5, farMin: 0, frame: false }));
      B.group(sx * 10, 0, 0, sx * Math.PI / 2, () => B.winRow(-11, 11, 4, 0.02, 6, 1.8, 16, { lit: 0.5, farMin: 0, frame: false }));
    });
    m.collide.box(ex, ez, 10.3, 13.3, ery, Math.min(se.lo - 0.5, efb));
    top = Math.max(top, WY + 26);
  }
  // ---- fontaines de Varsovie : bassins en gradins de z = 45 à 183 (bassin de tête, puis huit gradins) ----
  // Chaque bassin : pierre de la fondation (sol le plus bas - 0,3) au plan d'eau (sol le plus haut + lift), eau, margelle
  // de 0,8 m sur les grands côtés (la collision s'arrête au dessus de la margelle : on ne marche pas dans l'eau).
  const FX = -2, ZS = [45, 59], NB = 8;
  for (let k = 1; k <= NB; k++) ZS.push(59 + (124 * k) / NB);
  const basins = [];
  for (let k = 0; k < ZS.length - 1; k++) {
    const za = ZS[k], zb = ZS[k + 1], zc = (za + zb) / 2, hd = (zb - za) / 2, sp = span(FX, zc, 23, hd);
    const w = sp.hi + (k === 0 ? 0.5 : 0.15), b = sp.lo - 0.3;                 // dessus de la pierre (le bassin de tête domine)
    basins.push({ za, zb, w });
    B.box(P.stoneD, 46, w - b, zb - za, FX, b, zc); B.box(P.water, 43, 0.12, zb - za - (k === 0 ? 3 : 1.5), FX, w - 0.04, zc, 0, { jit: 0 });
    if (B.hi) for (const sx of [-1, 1]) B.box(P.stoneL, 1.2, 0.8, zb - za, FX + sx * 22.4, w, zc, 0, { jit: 0.02 });
    m.collide.box(FX, zc, 23, hd, 0, b, w + 0.8);
  }
  if (B.hi) { const [a] = basins, l = basins[basins.length - 1]; B.box(P.stoneL, 46, 0.8, 1.2, FX, a.w, a.za + 0.6, 0, { jit: 0.02 }); B.box(P.stoneL, 46, 0.8, 1.2, FX, l.w, l.zb - 0.6, 0, { jit: 0.02 }); }
  else { const [a] = basins; B.box(P.stoneL, 46, 0.8, 1.2, FX, a.w, a.za + 0.6, 0, { jit: 0.02 }); for (const sx of [-1, 1]) B.box(P.stoneL, 1.2, 0.8, a.zb - a.za, FX + sx * 22.4, a.w, (a.za + a.zb) / 2, 0, { jit: 0.02 }); }
  // Bassin de tête : posé au-dessus du sol le plus haut de son emprise, il dominait de 2,3 à 3 m le sol en contrebas de
  // ses bords (le relief se creuse au milieu et vers l'aval). Talus engazonné (pente 2/3) contre ses trois côtés libres,
  // dessus à 0,3 m sous le haut de la margelle : 0,6 m de pierre visible au plus. Il se prolonge en quart de cône aux
  // deux angles aval, jamais par-dessus le gradin suivant. Le talus se parcourt à pied (plateformes basses).
  {
    const a = basins[0], tal = talus(B, P.gazon, g, FX - 23, FX + 23, a.za, a.zb, () => a.w + 0.5, 1 / 1.5, (px, pz, sd) => sd !== 'z1' || px <= FX - 23 || px >= FX + 23);
    for (const b of tal.bands) m.platform(b.x, b.z, b.hw, b.hd, b.top, 0, { low: true, yAt: (lx, lz) => tal.yAt(b.x + lx, b.z + lz) });
  }
  const waterAt = (z) => { for (const q of basins) if (z <= q.zb) return q.w + 0.08; return basins[basins.length - 1].w + 0.08; };
  for (const sx of [-1, 1]) {                                                  // statues des canons (or / bronze) sur socle
    const x = FX + sx * 25.4, ss = span(x, 47, 2, 2), b = ss.lo - 0.3, t = ss.hi + 4.4;
    B.box(S, 4, t - b, 4, x, b, 47); B.lump(sx > 0 ? P.gold : P.bronze, x, t, 47, 3.2, 5, 2.8, 5, sx + 31); m.collide.box(x, 47, 2, 2, 0, b, t + 5);
  }
  if (B.hi) {
    const W = new Water(), w0 = waterAt(50);
    for (let k = 1; k < basins.length; k++) W.sheet(FX - 21, basins[k].za + 0.05, FX + 21, basins[k].za + 0.05, basins[k - 1].w + 0.08, basins[k].w + 0.06, 40);   // nappes entre gradins
    for (let i = 0; i < 20; i++) { const x = FX - 19 + i * 2, z1 = 112 + (i % 2) * 6; W.arc([x, w0 + 0.2, 56], [x, waterAt(z1), z1], 7.5, 0.16, 12); }
    for (let i = 0; i < 14; i++) for (const sx of [-1, 1]) { const z = 70 + i * 8; W.jet(FX + sx * 18, waterAt(z), z, 5 + (i % 3), 0.1); }
    for (let i = 0; i < 7; i++) W.jet(FX - 12 + i * 4, waterAt(176), 176, 9, 0.14);
    m.add(W.mesh(kit, 'trocadero:eau'));
  }
  return { height: Math.ceil(top) };
}
