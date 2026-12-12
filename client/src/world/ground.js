// Sol de la ville, par tuile : maillage du relief de base (baseHeightAt), matière choisie par le masque de sol.
//
// Relief en grille d'altitudes (bilinéaire par maille de terr.cell, = la physique) : chaque maille est triangulée
// SEULE (terrainLattice), avec k × k sous-mailles alignées sur la grille, k adapté à la torsion de la maille
// (tw = h00 + h11 - h10 - h01 ; écart d'une sous-maille au bilinéaire = |tw| / (4 k²)) : mailles planes k = 1,
// mailles tordues subdivisées jusqu'à l'écart toléré. La diagonale de chaque sous-maille est choisie selon le signe
// de tw pour que le maillage reste PARTOUT sous le relief exact (jamais au-dessus des rubans de voirie posés sur
// la physique) ; le sol lointain (k = 1, même règle, abaissé) est alors toujours sous le sol proche.
// Raccords sans fissure : toutes les arêtes sont parallèles aux axes et contiennent les lignes de la grille ; le
// bilinéaire est linéaire le long d'une telle arête, donc un sommet d'une maille voisine plus fine (ou d'une tuile
// voisine d'un autre niveau de détail) tombe exactement sur l'arête (raccord en T sans écart).
import { baseHeightAt, hasHeightmap, WATER_LEVEL } from '@shared/terrain.js';
import { TILE, SurfBuilder } from './util.js';
import { L_GROUND, L_GRAVEL, L_STONE, L_PLAIN, L_SIDEWALK } from './textures.js';
import { Y_GROUND } from './streets.js';

/**
 * Écarts tolérés (m) entre le maillage et le relief exact : tout le sol proche (une seule géométrie par tuile, ≤ 5 cm
 * de la physique partout), sol lointain (k = 1, caché sous le sol proche). K_MAX : plafond de sécurité (la maille la
 * plus tordue de Toulouse, |tw| = 8,2 m, demande k = 7 ; K_MAX = 12 tient 5 cm jusqu'à |tw| = 25 m).
 */
export const TOL_NEAR = 0.045, TOL_FINE = TOL_NEAR, TOL_COARSE = TOL_NEAR, TOL_FAR = Infinity, K_MAX = 12;
/** Abaissement du sol lointain et de la jupe sous le sol proche (m). */
export const FAR_DY = -0.14;

/** Coordonnées le long d'un axe pour [a, a + size] : bords + lignes g0 + i·cell/k strictement intérieures. */
export function lattice(a, size, g0, cell, k, out = []) {
  out.length = 0; out.push(a);
  const st = cell / k;
  for (let i = Math.floor((a - g0) / st) + 1; ; i++) { const v = g0 + i * st; if (v >= a + size - 1e-3) break; if (v > a + 1e-3) out.push(v); }
  out.push(a + size);
  return out;
}
/** Nombre de subdivisions d'une maille de torsion tw pour un écart au bilinéaire ≤ tol. */
export const subdivFor = (tw, tol, kMax = K_MAX) => (tol === Infinity ? 1 : Math.min(kMax, Math.max(1, Math.ceil(Math.sqrt(Math.abs(tw) / (4 * tol)) - 1e-9))));

/**
 * Triangulation du carré [ox, ox+size] × [oz, oz+size] sur la grille g ({ x0, z0, cell }), h(x, z) = relief.
 * Retourne { x: [], z: [], idx: [] } (sommets partagés, triangles orientés vers le haut).
 */
export function terrainLattice(g, h, ox, oz, size, tol, kMax = K_MAX) {
  const { x0: gx0, z0: gz0, cell } = g;
  const X = [], Z = [], idx = [], map = new Map(), LX = [], LZ = [], row = [];
  const vert = (x, z) => {
    const key = Math.round((x - ox) * 32) * 1048576 + Math.round((z - oz) * 32);
    let i = map.get(key); if (i === undefined) { i = X.length; map.set(key, i); X.push(x); Z.push(z); }
    return i;
  };
  const ci0 = Math.floor((ox - gx0) / cell), cj0 = Math.floor((oz - gz0) / cell);
  for (let cj = cj0; gz0 + cj * cell < oz + size - 1e-3; cj++) {
    const cz = gz0 + cj * cell, az = Math.max(oz, cz), bz = Math.min(oz + size, cz + cell);
    if (bz - az < 1e-3) continue;
    for (let ci = ci0; gx0 + ci * cell < ox + size - 1e-3; ci++) {
      const cx = gx0 + ci * cell, ax = Math.max(ox, cx), bx = Math.min(ox + size, cx + cell);
      if (bx - ax < 1e-3) continue;
      const tw = h(cx, cz) + h(cx + cell, cz + cell) - h(cx + cell, cz) - h(cx, cz + cell);
      const k = subdivFor(tw, tol, kMax);
      lattice(ax, bx - ax, cx, cell, k, LX); lattice(az, bz - az, cz, cell, k, LZ);
      const nx = LX.length; row.length = 0;
      for (let j = 0; j < LZ.length; j++) for (let i = 0; i < nx; i++) row.push(vert(LX[i], LZ[j]));
      // tw ≥ 0 : diagonale (x1,z0)-(x0,z1) ; tw < 0 : diagonale (x0,z0)-(x1,z1) => maillage ≤ bilinéaire
      for (let j = 0; j + 1 < LZ.length; j++) for (let i = 0; i + 1 < nx; i++) {
        const a = row[j * nx + i], b = row[j * nx + i + 1], c = row[(j + 1) * nx + i], d = row[(j + 1) * nx + i + 1];
        if (tw >= 0) idx.push(a, c, b, b, c, d); else idx.push(a, c, d, a, d, b);
      }
    }
  }
  return { x: X, z: Z, idx };
}

/** Points du bord [a, b] d'un axe pour la jupe : extrémités + lignes de la grille (le relief y est linéaire entre deux). */
export function edgeStops(a, b, g0, cell) { return cell ? lattice(a, b - a, g0, cell, 1, []) : [a, b]; }

const WHITE = [255, 255, 255];
/** Pied des berges des chenaux prolongés (sous le plan d'eau) et leur teinte (terre, sur la couche stabilisé). */
export const BANK_Y0 = WATER_LEVEL - 1.5, BANK_COL = [142, 134, 120];
/**
 * Ville à quais maçonnés (profile.quay, Paris) : la berge prolongée continue le mur de quai (même pierre, même teinte
 * au bord du masque, là où le quai de river.js s'arrête), puis sa teinte passe à une pierre patinée sur BANK_FADE m.
 */
export const BANK_FADE = 800, BANK_STONE_FAR = [170, 162, 146], COPING_W = 1.7, COPING_W2 = 2.4;

/**
 * Berges des chenaux du fleuve prolongés hors du masque (outer = masks.outer) : deux murs par chenal, le long de la
 * prolongation, du bord du masque jusqu'au bout de la jupe (ext = { X0, X1, Z0, Z1, F } : emprise du sol lointain et
 * longueur de la jupe). st = abscisses (coupées aux lignes de la grille d'altitudes), at(s) = [x, z], top(s) = haut
 * du mur (relief exact au sol ; au-delà du sol lointain, hauteur du bord comme la jupe), (nx, nz) = vers le chenal.
 */
export function channelBanks(outer, ext, terr) {
  const out = []; if (!outer || !outer.channels) return out;
  const r = outer.rect, top = (x, z) => baseHeightAt(x, z) + Y_GROUND;
  for (const c of outer.channels) {
    const alongX = c.side < 2, dir = c.side === 0 || c.side === 2 ? -1 : 1;
    const s0 = c.side === 0 ? r.x : c.side === 1 ? r.z : c.side === 2 ? r.y : r.w;
    const sFar = c.side === 0 ? ext.X0 : c.side === 1 ? ext.X1 : c.side === 2 ? ext.Z0 : ext.Z1;
    const sEnd = sFar + dir * ext.F;
    const g0 = terr ? (alongX ? terr.x0 : terr.z0) : 0, cell = terr ? terr.cell : 0;
    const lo = Math.min(s0, sFar), hi = Math.max(s0, sFar);
    const mid = hi - lo > 1 ? edgeStops(lo, hi, g0, cell) : [lo, hi];
    const st = dir < 0 ? [...mid.reverse(), sEnd] : [...mid, sEnd];
    // arrêt à BANK_FADE du bord du masque (fin du fondu de teinte de la berge maçonnée)
    const sF = s0 + dir * BANK_FADE;
    if ((sF - st[0]) * dir > 0 && (st[st.length - 1] - sF) * dir > 0 && !st.some((v) => Math.abs(v - sF) < 1e-6)) { st.push(sF); st.sort((p, q) => (p - q) * dir); }
    for (const [t, sg] of [[c.a, 1], [c.b, -1]]) {
      const at = (s) => (alongX ? [s, t] : [t, s]);
      const tp = (s) => { const q = dir < 0 ? Math.max(s, sFar) : Math.min(s, sFar); const p = at(q); return top(p[0], p[1]); };
      out.push({ st, at, top: tp, nx: alongX ? 0 : sg, nz: alongX ? sg : 0, side: c.side, t });
    }
  }
  return out;
}

export function createGround(ctx, masks, profile, mats) {
  const { THREE, scene } = ctx;
  const terr = hasHeightmap() ? ctx.worldData.terrain : null;
  const tx0 = Math.floor(masks.x0 / TILE), tx1 = Math.ceil((masks.x0 + masks.sizeX) / TILE) - 1;
  const tz0 = Math.floor(masks.z0 / TILE), tz1 = Math.ceil((masks.z0 + masks.sizeZ) / TILE) - 1;

  const xs = [], zs = [];
  const normalAt = (x, z) => { const e = 2; let gx = baseHeightAt(x - e, z) - baseHeightAt(x + e, z), gy = 2 * e, gz = baseHeightAt(x, z - e) - baseHeightAt(x, z + e); const l = Math.hypot(gx, gy, gz); return [gx / l, gy / l, gz / l]; };
  /** Géométrie du sol du carré [ox, ox+size]². tol = écart toléré au relief exact (TOL_*) ; dy = décalage vertical. */
  function geometry(ox, oz, size, tol, dy = 0) {
    if (terr) {
      const L = terrainLattice(terr, baseHeightAt, ox, oz, size, tol);
      const b = new SurfBuilder(L.x.length + 8);
      for (let i = 0; i < L.x.length; i++) { const x = L.x[i], z = L.z[i], n = normalAt(x, z); b.v(x, baseHeightAt(x, z) + Y_GROUND + dy, z, x, z, L_GROUND, 0, 0, WHITE, n[0], n[1], n[2]); }
      b.idx = L.idx;
      return b.build(THREE);
    }
    {
      // relief analytique (ou plat) : treillis régulier de 20 m si la tuile n'est pas plate
      let lo = Infinity, hi = -Infinity;
      const M = Math.max(5, Math.round(size / 100));
      for (let j = 0; j <= M; j++) for (let i = 0; i <= M; i++) { const h = baseHeightAt(ox + (i * size) / M, oz + (j * size) / M); if (h < lo) lo = h; if (h > hi) hi = h; }
      const N = hi - lo < 0.01 ? 1 : Math.round(size / 20);
      xs.length = zs.length = 0; for (let i = 0; i <= N; i++) { xs.push(ox + (i * size) / N); zs.push(oz + (i * size) / N); }
    }
    const nx = xs.length, nz = zs.length, b = new SurfBuilder(nx * nz + 8);
    const flat = nx === 2 && nz === 2;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = xs[i], z = zs[j];
      let gx = 0, gy = 1, gz = 0;
      if (!flat) [gx, gy, gz] = normalAt(x, z);
      b.v(x, baseHeightAt(x, z) + Y_GROUND + dy, z, x, z, L_GROUND, 0, 0, WHITE, gx, gy, gz);
    }
    for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, c = a + nx; b.idx.push(a, c, a + 1, a + 1, c, c + 1); }
    return b.build(THREE);
  }
  const coarseMat = mats.ground;
  // matériau d'une carte fine : ses textures (classes, champ des bords) lui appartiennent
  const disposeFine = (mat) => { const u = mat.userData.mask; u.uMask.value.dispose(); if (u.uEdge && u.uEdge.value !== u.uMask.value) u.uEdge.value.dispose(); mat.dispose(); };
  // centre de l'estompage des allées des cartes fines = centre du chargement des tuiles (joueur, à défaut caméra)
  const syncLod = (renderer, sc, camera) => { const p = ctx.player?.pos; if (!masks.lodCenter) return; if (p && Number.isFinite(p.x)) masks.lodCenter.set(p.x, p.z); else masks.lodCenter.set(camera.position.x, camera.position.z); };
  return {
    has: (ix, iz) => ix >= tx0 && ix <= tx1 && iz >= tz0 && iz <= tz1,
    build(ix, iz) {
      const m = new THREE.Mesh(geometry(ix * TILE, iz * TILE, TILE, TOL_NEAR), coarseMat);
      m.receiveShadow = true; m.matrixAutoUpdate = false; m.name = 'sol';
      m.onBeforeRender = syncLod;
      scene.add(m);
      return { mesh: m, ix, iz, fineMat: null };
    },
    dispose(t) { scene.remove(t.mesh); t.mesh.geometry.dispose(); if (t.fineMat) { disposeFine(t.fineMat); } },
    // près du joueur : masque de sol haute résolution (mode 'classes') ; la géométrie est la même à toute distance
    // (≤ TOL_NEAR du relief exact, subdivisée seulement sur les mailles tordues)
    near: [
      { radius: profile.mask?.fineRadius || 0, on(t) { const f = masks.fineFor(t.ix, t.iz); if (!f) return; t.fineMat = mats.makeGround(f); t.mesh.material = t.fineMat; }, off(t) { if (!t.fineMat) return; t.mesh.material = coarseMat; disposeFine(t.fineMat); t.fineMat = null; } },
    ],
    // --- sol lointain : grandes tuiles (FAR m), k = 1 sous le relief exact et abaissées de FAR_DY : toujours sous le sol proche
    FAR: 2000,
    hasFar(ix, iz) { const F = 2000; return (ix + 1) * F > tx0 * TILE && ix * F < (tx1 + 1) * TILE && (iz + 1) * F > tz0 * TILE && iz * F < (tz1 + 1) * TILE; },
    buildFar(ix, iz) {
      const F = 2000;
      // rognée sur l'emprise du sol (la jupe prend le relais au-delà)
      const m = new THREE.Mesh(geometry(ix * F, iz * F, F, TOL_FAR, FAR_DY), mats.groundFar);
      m.receiveShadow = true; m.matrixAutoUpdate = false; m.name = 'sol-lointain';
      scene.add(m);
      return { mesh: m };
    },
    disposeFar(t) { scene.remove(t.mesh); t.mesh.geometry.dispose(); },
    /** Jupe lointaine (au-delà des données) : bandes jusqu'à l'horizon, à la hauteur du bord de l'emprise. */
    buildSkirt() {
      const b = new SurfBuilder(256), F = profile.skirt || 7000;
      const FT = 2000, X0 = Math.floor((tx0 * TILE) / FT) * FT, X1 = Math.ceil(((tx1 + 1) * TILE) / FT) * FT, Z0 = Math.floor((tz0 * TILE) / FT) * FT, Z1 = Math.ceil(((tz1 + 1) * TILE) / FT) * FT;
      // bords découpés aux lignes de la grille d'altitudes : arête intérieure identique à celle du sol lointain (pas de fente)
      const hE = (x, z) => baseHeightAt(x, z) + Y_GROUND + FAR_DY;
      const side = (ax, az, bx, bz, ox, oz) => { // bord (a→b) parallèle à un axe, extrudé de (ox, oz)
        const alongX = az === bz, st = edgeStops(alongX ? ax : az, alongX ? bx : bz, terr ? (alongX ? terr.x0 : terr.z0) : 0, terr ? terr.cell : 0);
        for (let i = 0; i + 1 < st.length; i++) {
          const pa = alongX ? [st[i], az] : [ax, st[i]], pb = alongX ? [st[i + 1], az] : [ax, st[i + 1]];
          const ha = hE(pa[0], pa[1]), hb = hE(pb[0], pb[1]);
          b.flatQuad([pa[0], ha, pa[1]], [pb[0], hb, pb[1]], [pb[0] + ox, hb, pb[1] + oz], [pa[0] + ox, ha, pa[1] + oz], L_GROUND, 0, WHITE);
        }
      };
      side(X0, Z0, X1, Z0, 0, -F); side(X0, Z1, X1, Z1, 0, F); side(X0, Z0, X0, Z1, -F, 0); side(X1, Z0, X1, Z1, F, 0);
      for (const [cx, cz, sx, sz] of [[X0, Z0, -1, -1], [X1, Z0, 1, -1], [X0, Z1, -1, 1], [X1, Z1, 1, 1]]) { const h = hE(cx, cz); b.flatQuad([cx, h, cz], [cx + sx * F, h, cz], [cx + sx * F, h, cz + sz * F], [cx, h, cz + sz * F], L_GROUND, 0, WHITE); }
      // berges des chenaux du fleuve prolongés au-delà du masque (évidés par le shader du sol, couverts par le plan
      // d'eau) : du bord du masque jusqu'au bout de la jupe, de sous l'eau jusqu'au sol (relief exact ; plat au-delà
      // du sol lointain comme la jupe), pour qu'on ne voie pas sous le sol depuis l'eau
      // ville à quais maçonnés : la berge continue le mur de quai (pierre, teinte du quai au bord du masque, fondue
      // vers une pierre patinée sur BANK_FADE m) ; sinon berge de terre
      const quay = profile.quay?.wall || null, layer = quay ? L_STONE : L_GRAVEL, CP = profile.quay?.coping || [226, 220, 208];
      const colAt = (d) => { if (!quay) return BANK_COL; const t = Math.min(1, d / BANK_FADE); return quay.map((c, k) => Math.round(c + (BANK_STONE_FAR[k] - c) * t)); };
      // un morceau de berge : mur double face (comme SurfBuilder.wall) de p0 à p1, du pied BANK_Y0 au haut t0 / t1, normale
      // (nx, nz) vers l'eau, u0 / u1 abscisses de texture, c0 / c1 teintes ; quai maçonné : couronnement clair côté terre
      const bankSeg = (b, p0, p1, t0, t1, u0, u1, nx, nz, c0, c1) => {
        const i0 = b.v(p0[0], BANK_Y0, p0[1], u0, BANK_Y0, layer, 0, 1, c0, nx, 0, nz), i1 = b.v(p1[0], BANK_Y0, p1[1], u1, BANK_Y0, layer, 0, 1, c1, nx, 0, nz);
        const i2 = b.v(p1[0], t1, p1[1], u1, t1, layer, 0, 1, c1, nx, 0, nz), i3 = b.v(p0[0], t0, p0[1], u0, t0, layer, 0, 1, c0, nx, 0, nz);
        b.idx.push(i0, i1, i2, i0, i2, i3, i0, i2, i1, i0, i3, i2);
        if (!quay) return;
        // comme le couronnement de river.js : bandeau clair en haut du mur (0,35 m), dalle claire (COPING_W) puis bande de
        // trottoir jusqu'à COPING_W2 côté terre ; teinte du couronnement fondue comme celle du mur
        const q0 = CP.map((c, k) => Math.round(c + (c0[k] - quay[k]))), q1 = CP.map((c, k) => Math.round(c + (c1[k] - quay[k])));
        const e = 0.03, fx = nx * 0.02, fz = nz * 0.02;
        const l0 = b.v(p0[0] + fx, t0 - 0.35, p0[1] + fz, u0, t0 - 0.35, L_PLAIN, 0, 1, q0, nx, 0, nz), l1 = b.v(p1[0] + fx, t1 - 0.35, p1[1] + fz, u1, t1 - 0.35, L_PLAIN, 0, 1, q1, nx, 0, nz);
        const l2 = b.v(p1[0] + fx, t1 + e, p1[1] + fz, u1, t1 + e, L_PLAIN, 0, 1, q1, nx, 0, nz), l3 = b.v(p0[0] + fx, t0 + e, p0[1] + fz, u0, t0 + e, L_PLAIN, 0, 1, q0, nx, 0, nz);
        b.idx.push(l0, l1, l2, l0, l2, l3, l0, l2, l1, l0, l3, l2);
        for (const [w0, w1, ly] of [[0, COPING_W, L_PLAIN], [COPING_W, COPING_W2, L_SIDEWALK]]) {
          const ax = -nx * w0, az = -nz * w0, bx = -nx * w1, bz = -nz * w1;
          const j0 = b.v(p0[0] + ax, t0 + e, p0[1] + az, 0, 0, ly, 0, 0, q0), j1 = b.v(p1[0] + ax, t1 + e, p1[1] + az, 0, 0, ly, 0, 0, q1);
          const j2 = b.v(p1[0] + bx, t1 + e, p1[1] + bz, 0, 0, ly, 0, 0, q1), j3 = b.v(p0[0] + bx, t0 + e, p0[1] + bz, 0, 0, ly, 0, 0, q0);
          b.idx.push(j0, j1, j2, j0, j2, j3, j0, j2, j1, j0, j3, j2);
        }
      };
      // berges posées sur le sol proche (dans le masque, et jusqu'au bout des tuiles proches qui le débordent) : maillage
      // à part, matériau du sol proche (sans le recul de profondeur du sol lointain : le couronnement reste au-dessus)
      const bIn = new SurfBuilder(64), NX0 = tx0 * TILE, NX1 = (tx1 + 1) * TILE, NZ0 = tz0 * TILE, NZ1 = (tz1 + 1) * TILE;
      const overNear = (x, z) => x > NX0 && x < NX1 && z > NZ0 && z < NZ1;
      const banks = channelBanks(masks.outer, { X0, X1, Z0, Z1, F }, terr);
      for (const w of banks) {
        // coupe supplémentaire au bout des tuiles proches
        const st = [...w.st], cut = w.side === 0 ? NX0 : w.side === 1 ? NX1 : w.side === 2 ? NZ0 : NZ1;
        for (let i = 0; i + 1 < st.length; i++) if ((st[i] - cut) * (st[i + 1] - cut) < 0) { st.splice(i + 1, 0, cut); break; }
        for (let i = 0; i + 1 < st.length; i++) {
          const s0 = st[i], s1 = st[i + 1], u0 = Math.abs(s0 - w.st[0]), u1 = Math.abs(s1 - w.st[0]), pm = w.at((s0 + s1) / 2);
          bankSeg(overNear(pm[0], pm[1]) ? bIn : b, w.at(s0), w.at(s1), w.top(s0), w.top(s1), u0, u1, w.nx, w.nz, colAt(u0), colAt(u1));
        }
      }
      // dans le masque : berges des prolongements du fleuve (masks.extBanks), du bout des quais de river.js (données
      // coupées) jusqu'au bord du masque, où les berges ci-dessus prennent le relais (teinte du quai jusque-là, puis
      // le fondu) ; relief exact, coupé aux lignes de la grille d'altitudes (maillage des berges sur le sol proche)
      const topIn = (x, z) => baseHeightAt(x, z) + Y_GROUND, R = masks.outer?.rect;
      for (const e of masks.extBanks || []) {
        const L = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]), ux = (e.b[0] - e.a[0]) / L, uz = (e.b[1] - e.a[1]) / L;
        let ts;
        if (Math.abs(uz) < 1e-6 || Math.abs(ux) < 1e-6) { // parallèle à un axe : coupes aux lignes de la grille
          const ax = Math.abs(uz) < 1e-6, a0 = ax ? e.a[0] : e.a[1], a1 = ax ? e.b[0] : e.b[1], g0 = terr ? (ax ? terr.x0 : terr.z0) : 0;
          ts = edgeStops(Math.min(a0, a1), Math.max(a0, a1), g0, terr ? terr.cell : 0).map((v) => Math.abs(v - a0));
          if (a1 < a0) ts.reverse();
        } else { const n = Math.max(1, Math.ceil(L / 10)); ts = Array.from({ length: n + 1 }, (_, i) => (L * i) / n); }
        const at = (t) => [e.a[0] + ux * t, e.a[1] + uz * t], c = colAt(0);
        for (let i = 0; i + 1 < ts.length; i++) { const p0 = at(ts[i]), p1 = at(ts[i + 1]); bankSeg(bIn, p0, p1, topIn(p0[0], p0[1]), topIn(p1[0], p1[1]), ts[i], ts[i + 1], e.nx, e.nz, c, c); }
        // raccord au bord du masque avec la berge du chenal prolongé (relevée au mètre près : jusqu'à ~1 m d'écart)
        if (!R) continue;
        for (const p of [e.a, e.b]) {
          const onEdge = Math.abs(p[0] - R.x) < 1e-3 || Math.abs(p[0] - R.z) < 1e-3 || Math.abs(p[1] - R.y) < 1e-3 || Math.abs(p[1] - R.w) < 1e-3;
          if (!onEdge) continue;
          let best = null, bd = 3;
          for (const w of banks) { const q = w.at(w.st[0]), d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < bd) { bd = d; best = q; } }
          if (best && bd > 0.02) bankSeg(bIn, p, best, topIn(p[0], p[1]), topIn(best[0], best[1]), 0, bd, e.nx, e.nz, c, c);
        }
      }
      const m = new THREE.Mesh(b.build(THREE), mats.groundFar);
      m.receiveShadow = true; m.matrixAutoUpdate = false; m.name = 'sol-lointain'; m.frustumCulled = false;
      scene.add(m);
      if (bIn.n) { const mi = new THREE.Mesh(bIn.build(THREE), mats.ground); mi.receiveShadow = true; mi.matrixAutoUpdate = false; mi.name = 'sol'; scene.add(mi); }
      return m;
    },
  };
}
