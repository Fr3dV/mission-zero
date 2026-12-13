// Trocadéro — palais de Chaillot : deux pavillons de tête, deux ailes en arc de cercle (≈ 195 m chacune, rayon ≈ 284 m)
// embrassant les jardins, parvis des Droits de l'homme (statues dorées) ouvert sur la Tour Eiffel,
// fontaines de Varsovie en contrebas (bassins en gradins, canons à eau et jets animés).
//
// Relief réel (grille IGN) : la colline de Chaillot descend de ≈ 27 m (place du Trocadéro) à ≈ 0 (quai), soit 27 m sur
// 300 m. Le pied du monument (y0 = heightAt du repère) est à mi-pente : RIEN n'est posé à un y local constant. Chaque
// élément lit m.ground sur son emprise (span) : niveau = sol le plus haut de l'emprise (jamais enterré), base = sol le
// plus bas moins une fondation (jamais de vide dessous). Les niveaux sont recalculés à chaque construction : ils restent
// justes si la grille est régénérée.
//  - Parvis : dalle drapée sur le sol (dessus à g + 3,5 cm, jupe sur les bords). Le moteur ne porte le joueur sur une
//    plateforme que 2 m au-dessus du relief (world/roofs.js, ROOF_MIN_ABOVE) : une dalle plate à la cote du parvis réel
//    surplomberait le sol de 0 à 8 m et le joueur y marcherait « dans » la dalle sur toute la bande de 0 à 2 m. Drapée,
//    elle est partout au niveau du terrain, donc du joueur (pas de m.platform : elle serait sans effet, ou un plancher
//    invisible au-dessus des jardins). Un vrai parvis plat demande d'aplanir la grille sous son emprise (terrain.mjs).
//  - Pavillons, ailes, pavillons d'extrémité : corniche au niveau du sol le plus haut de l'aile ; soubassement des ailes
//    et des pavillons d'extrémité en socle dont le dessous suit le sol (plinth : 0,4 m sous le sol à chaque coin, plus de
//    fondation à plat 2 m sous la rue côté ville) ; côté jardins, là où le sol descend de plus de 4 m sous le
//    rez-de-chaussée, un étage bas de baies.
//  - Fontaines de Varsovie : bassins plats en gradins (chaque bassin au-dessus du sol le plus haut de son emprise, mur
//    de soutènement jusqu'au plus bas), nappes d'eau entre gradins, canons et jets partant du plan d'eau réel.
//    Collisions bornées à la géométrie (fondation → dessus de la margelle).
import { P, Water } from '../kit.js';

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
  const pt = (x, z, dy) => [x, g(x, z) + dy, z];
  // dalle drapée sur le relief : rectangle [x0, x1] × [z0, z1] en nx × nz mailles, dessus à g + lift, jupe jusqu'à g - skirt
  const drape = (mat, x0, x1, z0, z1, nx, nz, lift, skirt) => {
    const top = [], side = [], X = (i) => x0 + ((x1 - x0) * i) / nx, Z = (j) => z0 + ((z1 - z0) * j) / nz;
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const a = pt(X(i), Z(j), lift), b = pt(X(i + 1), Z(j), lift), c = pt(X(i + 1), Z(j + 1), lift), d = pt(X(i), Z(j + 1), lift);
      // diagonale la plus haute au centre de la maille : la dalle reste au-dessus du relief bilinéaire entre les sommets
      if (a[1] + c[1] >= b[1] + d[1]) top.push(...a, ...b, ...c, ...a, ...c, ...d); else top.push(...a, ...b, ...d, ...b, ...c, ...d);
    }
    B.tris(mat, top, 0, 0, 0, 0, { jit: 0, up: true });
    const edge = (xa, za, xb, zb, ox, oz) => quad(side, pt(xa, za, lift), pt(xb, zb, lift), pt(xb, zb, -skirt), pt(xa, za, -skirt), ox, oz);
    for (let i = 0; i < nx; i++) { edge(X(i), z0, X(i + 1), z0, 0, -1); edge(X(i), z1, X(i + 1), z1, 0, 1); }
    for (let j = 0; j < nz; j++) { edge(x0, Z(j), x0, Z(j + 1), -1, 0); edge(x1, Z(j), x1, Z(j + 1), 1, 0); }
    B.tris(mat, side, 0, 0, 0, 0, { jit: 0 });
  };
  // ruban drapé (joints de dallage) : n tronçons de (x0, z0) à (x1, z1), largeur w, dessus à g + lift
  const ribbon = (mat, x0, z0, x1, z1, w, n, lift) => {
    const L = Math.hypot(x1 - x0, z1 - z0), px = ((z1 - z0) / L) * w / 2, pz = (-(x1 - x0) / L) * w / 2, t = [];
    for (let i = 0; i < n; i++) {
      const xa = x0 + ((x1 - x0) * i) / n, za = z0 + ((z1 - z0) * i) / n, xb = x0 + ((x1 - x0) * (i + 1)) / n, zb = z0 + ((z1 - z0) * (i + 1)) / n;
      const a = pt(xa + px, za + pz, lift), b = pt(xb + px, zb + pz, lift), c = pt(xb - px, zb - pz, lift), d = pt(xa - px, za - pz, lift);
      t.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
    B.tris(mat, t, 0, 0, 0, 0, { jit: 0, up: true });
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

  // ---- parvis des Droits de l'homme : dalle drapée, joints, garde-corps, statues dorées ----
  drape(P.pave, -31, 31, -88, 9, B.hi ? 16 : 6, B.hi ? 24 : 9, B.hi ? 0.035 : 0.3, 0.6);
  if (B.hi) {
    for (let i = 0; i < 11; i++) ribbon(P.paveD, -30, -84 + i * 9, 30, -84 + i * 9, 0.9, 4, 0.075);
    for (const x of [-20, -10, 0, 10, 20]) ribbon(P.paveD, x, -87, x, 8, 0.9, 10, 0.075);
  }
  for (const sx of [-1, 1]) {                                                  // garde-corps du belvédère (ouvert au centre)
    const sp = span(sx * 20, 9.4, 11, 0.55), b = sp.lo - 0.3, t = sp.hi + 1.3;
    B.box(P.stoneD, 22, t - b, 1.1, sx * 20, b, 9.4); m.collide.box(sx * 20, 9.4, 11, 0.7, 0, b, t);
  }
  for (const sx of [-1, 1]) for (let i = 0; i < 4; i++) {                     // statues dorées sur leurs socles
    const x = sx * 27, z = -62 + i * 13, sp = span(x, z, 0.9, 0.9), b = sp.lo - 0.3, t = sp.hi + 0.06 + 2.6;
    B.box(S, 1.8, t - b, 1.8, x, b, z); B.statue(P.gold, x, t, z, 3.6, -sx * Math.PI / 2); m.collide.circle(x, z, 1.2, b, t + 3.6);
  }
  for (const sx of [-1, 1]) {
    // ---- pavillon de tête : rez-de-chaussée au sol le plus haut de l'emprise, soubassement jusqu'au plus bas ----
    const px = sx * 45, pz = -47, sp = span(px, pz, 13.5, 22), PY = sp.hi, b = sp.lo - 0.5 - PY;
    const gd = g(px - sx * 13.6, pz - 6) - PY;                                 // seuil de la porte côté parvis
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
