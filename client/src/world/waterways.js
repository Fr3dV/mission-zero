// Cours d'eau étroits décrits par leur axe (worldData.waterways : canaux, rivières, ruisseaux) : rubans d'eau au niveau
// du terrain (contrairement au fleuve, dont le plan d'eau est à WATER_LEVEL), berges, chemin de halage, alignements
// d'arbres, petits ponts là où une rue franchit le canal. Ouvrage linéaire : construit d'un bloc au démarrage.
import { baseHeightAt } from '@shared/terrain.js';
import { PolySet } from './masks.js';
import { L_STONE, L_PLAIN, L_GRASS, L_GRAVEL } from './textures.js';

/** Largeur d'eau retenue : les ruisseaux sont plafonnés (données OSM aberrantes, ex. 120 m pour un ruisseau couvert). */
export const STREAM_MAX_W = 12, WATER_MAX_W = 40;
export const waterHalfWidth = (w) => Math.min(w.kind === 'stream' ? STREAM_MAX_W : WATER_MAX_W, w.width) / 2;

/**
 * Outils de voisinage avec la voirie (purs : ne dépendent que de net). Les niveaux (levels.js) ne sont pas encore
 * disponibles ici : une chaussée « en trémie » est une chaussée carrossable trouvée sous le point à une élévation
 * négative (fenêtres de ±2,2 m autour de -2,5 / -6 / -10 / -14 m), hors tunnel couvert.
 */
export function roadProbes(net) {
  const SUNK = [-2.5, -6, -10, -14];
  const sunkRoad = (x, z, pad = 0) => { for (const lv of SUNK) { const r = net.roadAtPad(x, z, pad, true, lv); if (r && !r.tunnel) return r; } return null; };
  /** Le point est-il sur une chaussée carrossable au sol, trottoirs compris (marge 0,3 m) ? */
  const onStreet = (x, z) => { const r = net.roadAtPad(x, z, 4, true, 0); return !!r && !!net.roadAtPad(x, z, Math.min(4, r._sw + 0.3), true, 0); };
  /**
   * Ruisseau ou rivière à écarter : son axe longe une chaussée (le ruban d'eau la recouvre sur plus de la moitié de sa
   * longueur) ou passe au-dessus d'une chaussée en trémie sur plus de 20 m (cours d'eau couvert, avenue en tranchée).
   */
  const strayStream = (w) => {
    if (w.kind === 'canal') return false;
    const p = w.points, hw = waterHalfWidth(w);
    let L = 0, on = 0, sunk = 0;
    for (let k = 0; k < p.length - 1; k++) {
      const l = Math.hypot(p[k + 1][0] - p[k][0], p[k + 1][1] - p[k][1]), n = Math.max(1, Math.ceil(l / 2)), d = l / n;
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n, x = p[k][0] + (p[k + 1][0] - p[k][0]) * t, z = p[k][1] + (p[k + 1][1] - p[k][1]) * t;
        L += d;
        if (net.roadAtPad(x, z, hw + 1, true, 0)) on += d;
        else if (sunkRoad(x, z, hw + 1)) { on += d; sunk += d; }
      }
    }
    return L > 0 && (on > 0.5 * L || sunk > 20);
  };
  return { sunkRoad, onStreet, strayStream };
}

export function createWaterways(ctx, net, profile) {
  const { THREE, scene, collision } = ctx;
  const probes = roadProbes(net), { sunkRoad, onStreet } = probes;
  const dropped = [];
  const src = (ctx.worldData.waterways || []).filter((w) => w && Array.isArray(w.points) && w.points.length >= 2 && (w.width || 0) >= 2.5)
    .filter((w) => { if (!probes.strayStream(w)) return true; dropped.push(`${w.name || '(sans nom)'} [${w.kind}, ${w.width} m]`); w._dropped = true; return false; }); // _dropped : la carte (ui/mapdata.js) ne le dessine pas non plus
  const ways = [], ribbons = [], trees = [];
  const ribbonSet = new PolySet();
  for (const w of src) {
    const pts = w.points, n = pts.length, cum = new Float32Array(n), mx = new Float32Array(n), mz = new Float32Array(n);
    for (let k = 1; k < n; k++) cum[k] = cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
    const dir = (k) => { const a = pts[k], b = pts[k + 1]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
    for (let k = 0; k < n; k++) {
      const d0 = dir(Math.max(0, k - 1)), d1 = dir(Math.min(n - 2, k));
      const n0x = d0[1], n0z = -d0[0], n1x = d1[1], n1z = -d1[0], dot = n0x * n1x + n0z * n1z, sc = 1 / Math.max(0.5, 1 + dot);
      mx[k] = (n0x + n1x) * sc; mz[k] = (n0z + n1z) * sc;
    }
    const hw = waterHalfWidth(w), canal = w.kind === 'canal';
    const way = { w, pts, cum, mx, mz, hw, canal, len: cum[n - 1] };
    ways.push(way);
    // emprise (pour le masque de sol et le test « eau ») : un quad par segment, un peu plus large que l'eau
    const e = hw + 0.35;
    for (let k = 0; k < n - 1; k++) {
      const a = pts[k], b = pts[k + 1];
      const q = [[a[0] + mx[k] * e, a[1] + mz[k] * e], [b[0] + mx[k + 1] * e, b[1] + mz[k + 1] * e], [b[0] - mx[k + 1] * e, b[1] - mz[k + 1] * e], [a[0] - mx[k] * e, a[1] - mz[k] * e]];
      q._ribbon = true; ribbons.push(q); ribbonSet.add(q);
    }
  }
  ribbonSet.freeze();
  const P = (way, s, off, out) => {
    const { cum, pts } = way; let k = out._k | 0; if (k > cum.length - 2 || cum[k] > s) k = 0;
    while (k < cum.length - 2 && cum[k + 1] < s) k++;
    out._k = k;
    const a = pts[k], b = pts[k + 1], L = cum[k + 1] - cum[k] || 1, t = Math.min(1, Math.max(0, (s - cum[k]) / L));
    out.x = a[0] + (b[0] - a[0]) * t + (way.mx[k] * (1 - t) + way.mx[k + 1] * t) * off;
    out.z = a[1] + (b[1] - a[1]) * t + (way.mz[k] * (1 - t) + way.mz[k + 1] * t) * off;
    out.dx = (b[0] - a[0]) / L; out.dz = (b[1] - a[1]) / L;
    return out;
  };
  let waterMesh = null, uni = null;
  const stat = { ways: ways.length, km: 0, bridges: 0, boats: 0, dropped };

  return {
    ribbons, trees, stat,
    isCanal: (x, z) => ribbonSet.contains(x, z),
    /** Géométrie (dans le jeu de tuiles permanent du fleuve), eau, collisions. */
    build(surf, masks, river) {
      if (!ways.length) return;
      const BANK = profile.canal?.bank || [150, 160, 120], BRICK = profile.quay?.wall || [196, 118, 92], COPING = profile.quay?.coping || [226, 214, 196];
      const wp = [], wi = [];
      const o0 = { _k: 0 }, o1 = { _k: 0 }, o2 = { _k: 0 }, o3 = { _k: 0 }, oT = { _k: 0 };
      /**
       * Découpe d'un tronçon de rive [s0, s1] côté sg : [[sa, sb, couronnementSurChaussée, halageSurChaussée], ...].
       * Loin des rues, un seul morceau (géométrie inchangée) ; près d'une rue, pas de 2 m fusionnés par état.
       */
      const bankRuns = (way, s0, s1, sg, hw) => {
        const near = (s) => { P(way, s, sg * (hw + 1.8), oT); return !!net.roadAtPad(oT.x, oT.z, 6, true, 0); };
        if (!near(s0) && !near((s0 + s1) / 2) && !near(s1)) return [[s0, s1, false, false]];
        const m = Math.max(1, Math.ceil((s1 - s0) / 2)), out = [];
        for (let j = 0; j < m; j++) {
          const a = s0 + ((s1 - s0) * j) / m, b = s0 + ((s1 - s0) * (j + 1)) / m;
          let onC = false, onH = false;
          for (const s of [a + 0.15 * (b - a), (a + b) / 2, b - 0.15 * (b - a)]) {
            P(way, s, sg * (hw + 0.45), oT); if (onStreet(oT.x, oT.z)) onC = true;
            P(way, s, sg * (hw + 2.3), oT); if (onStreet(oT.x, oT.z)) onH = true;
          }
          const last = out[out.length - 1];
          if (last && last[2] === onC && last[3] === onH) last[1] = b; else out.push([a, b, onC, onH]);
        }
        return out;
      };
      // tabliers des petits ponts déjà posés (tous cours d'eau) : un parapet ne se pose pas sur le tablier d'une jumelle
      const decks = [], pd = { _k: 0 };
      const inDeck = (x, z, self) => {
        for (const d of decks) {
          if (d.r === self || (x - d.cx) ** 2 + (z - d.cz) ** 2 > d.R2) continue;
          for (let u = d.sa; u <= d.sb + 0.01; u += 1) { net.pointAt(d.r, Math.min(u, d.sb), 0, pd); if ((pd.x - x) ** 2 + (pd.z - z) ** 2 < (d.W - 0.3) ** 2) return true; }
        }
        return false;
      };
      const box = (ax, az, bx, bz, hd, bottom, top, tag) => { const len = Math.hypot(bx - ax, bz - az); if (len > 0.3) collision.addBox({ x: (ax + bx) / 2, z: (az + bz) / 2, hw: len / 2 + 0.1, hd, rot: Math.atan2(-(bz - az), bx - ax), bottom, top, tag }); };
      for (const way of ways) {
        const { hw, canal, len } = way; stat.km += len / 1000;
        const depth = canal ? 1.5 : 1.9;
        // niveau de l'eau : relief de l'axe lissé (un bief de canal est horizontal ; on évite une eau « en pente » visible)
        const N = Math.max(1, Math.ceil(len / 8)), yw = new Float32Array(N + 1);
        for (let i = 0; i <= N; i++) { P(way, (len * i) / N, 0, o0); yw[i] = baseHeightAt(o0.x, o0.z); }
        const sm = new Float32Array(N + 1);
        for (let i = 0; i <= N; i++) { let lo = Infinity; for (let j = Math.max(0, i - 10); j <= Math.min(N, i + 10); j++) if (yw[j] < lo) lo = yw[j]; sm[i] = lo - depth; }
        for (let i = 0; i < N; i++) {
          const s0 = (len * i) / N + 1e-3, s1 = (len * (i + 1)) / N - 1e-3, y0 = sm[i], y1 = sm[i + 1], sm0 = (s0 + s1) / 2;
          // au-dessus d'une chaussée en trémie (pont-canal, cours d'eau sur une tranchée) : ni eau, ni rive, ni bordure ;
          // la tranchée a ses propres garde-corps et le plan d'eau flotterait au-dessus de la route
          const sunkAt = (off) => { for (const s of [s0, sm0, s1]) { P(way, s, off, oT); if (sunkRoad(oT.x, oT.z, 0.5)) return true; } return false; };
          if (!sunkAt(0)) {
            // eau
            P(way, s0, hw + 0.4, o0); P(way, s0, -(hw + 0.4), o1); P(way, s1, -(hw + 0.4), o2); P(way, s1, hw + 0.4, o3);
            const b = wp.length / 3;
            wp.push(o0.x, y0, o0.z, o1.x, y0, o1.z, o2.x, y1, o2.z, o3.x, y1, o3.z);
            wi.push(b, b + 1, b + 2, b, b + 2, b + 3, b, b + 2, b + 1, b, b + 3, b + 2);
          }
          P(way, s0, 0, o0);
          const bld = surf.at(o0.x, o0.z);
          for (const sg of [1, -1]) {
            if (sunkAt(sg * (hw + 0.3)) || sunkAt(sg * (hw + 2))) continue;
            P(way, s0, sg * (hw + 0.3), o0); P(way, s1, sg * (hw + 0.3), o1);
            const g0 = baseHeightAt(o0.x, o0.z), g1 = baseHeightAt(o1.x, o1.z);
            const nx = -sg * o0.dz, nz = sg * o0.dx; // vers l'eau
            if (canal) {
              // canal : perré maçonné + couronnement, chemin de halage en stabilisé ; coupés là où une chaussée (pont, quai
              // carrossable, carrefour) passe : le perré s'arrête sous la chaussée, couronnement et halage s'interrompent
              for (const [ra, rb, onC, onH] of bankRuns(way, s0, s1, sg, hw)) {
                const ya = y0 + (y1 - y0) * (ra - s0) / (s1 - s0), yb = y0 + (y1 - y0) * (rb - s0) / (s1 - s0);
                P(way, ra, sg * (hw + 0.3), o0); P(way, rb, sg * (hw + 0.3), o1);
                const ga = baseHeightAt(o0.x, o0.z), gb = baseHeightAt(o1.x, o1.z), top = onC ? -0.12 : 0.06;
                bld.wall(o0.x, o0.z, o1.x, o1.z, ya - 0.8, ga + top, yb - 0.8, gb + top, nx, nz, L_STONE, BRICK, ra);
                if (!onC) {
                  P(way, ra, sg * (hw - 0.1), o2); P(way, rb, sg * (hw - 0.1), o3);
                  const a2 = [o2.x, ga + 0.07, o2.z], b2 = [o3.x, gb + 0.07, o3.z];
                  P(way, ra, sg * (hw + 1.0), o2); P(way, rb, sg * (hw + 1.0), o3);
                  bld.flatQuad(a2, b2, [o3.x, baseHeightAt(o3.x, o3.z) + 0.07, o3.z], [o2.x, baseHeightAt(o2.x, o2.z) + 0.07, o2.z], L_PLAIN, 6, COPING);
                }
                if (!onH) {
                  P(way, ra, sg * (hw + 1.0), o2); P(way, rb, sg * (hw + 1.0), o3);
                  const a3 = [o2.x, baseHeightAt(o2.x, o2.z) + 0.03, o2.z], b3 = [o3.x, baseHeightAt(o3.x, o3.z) + 0.03, o3.z];
                  P(way, ra, sg * (hw + 3.6), o2); P(way, rb, sg * (hw + 3.6), o3);
                  bld.flatQuad(a3, b3, [o3.x, baseHeightAt(o3.x, o3.z) + 0.03, o3.z], [o2.x, baseHeightAt(o2.x, o2.z) + 0.03, o2.z], L_GRAVEL, 2, [240, 232, 212]);
                }
              }
              P(way, s0, sg * (hw + 0.3), o0); P(way, s1, sg * (hw + 0.3), o1);
            } else {
              // rivière, ruisseau : berge en herbe en pente douce
              P(way, s0, sg * (hw * 0.55), o2); P(way, s1, sg * (hw * 0.55), o3);
              bld.flatQuad([o0.x, g0 + 0.02, o0.z], [o1.x, g1 + 0.02, o1.z], [o3.x, y1 - 0.5, o3.z], [o2.x, y0 - 0.5, o2.z], L_GRASS, 1, BANK);
            }
            // on ne roule pas dans l'eau : bordure basse, ouverte là où une voie franchit le cours d'eau. Elle part du fond
            // du lit (eau - 0,8 m), pas de -∞ : une chaussée qui passe dessous (tranchée, tunnel) n'y bute pas.
            if (!net.roadAtPad(o0.x, o0.z, 2.5, false, 0) && !net.roadAtPad(o1.x, o1.z, 2.5, false, 0)) box(o0.x, o0.z, o1.x, o1.z, 0.3, Math.min(y0, y1) - 0.8, Math.max(g0, g1) + 1.1, 'berge');
            // platanes en double alignement le long des canaux (voûte), tous les 9 m
            if (canal && i % 1 === 0 && Math.floor(sm0 / 9) !== Math.floor((sm0 - len / N) / 9)) for (const off of [hw + 2.2, hw + 5.4]) { P(way, sm0, sg * off, o2); trees.push(o2.x, o2.z); }
          }
          // péniches amarrées (canaux larges), de loin en loin
          // (jamais sous un pont ni sous une chaussée : la cabine dépasserait du tablier, muret blanc au milieu des voies)
          const boatClear = () => { for (let t = -14; t <= 14; t += 2) for (const off of [hw - 5.6, hw - 3.1, hw - 0.6]) { P(way, sm0 + t, off, oT); if (net.roadAtPad(oT.x, oT.z, 1.5, false, 0) || sunkRoad(oT.x, oT.z, 1)) return false; } return true; };
          if (canal && hw >= 7 && i % 55 === 27 && boatClear()) {
            P(way, sm0, hw - 3.1, o2); stat.boats++;
            const hull = stat.boats % 2 ? [40, 52, 46] : [100, 40, 34], L = 24;
            surf.at(o2.x, o2.z).prism(o2.x - o2.dx * L / 2, o2.z - o2.dz * L / 2, o2.x + o2.dx * L / 2, o2.z + o2.dz * L / 2, 4.6, y0 - 0.3, y0 - 0.3, 1.4, L_PLAIN, hull, true);
            surf.at(o2.x, o2.z).prism(o2.x - o2.dx * L * 0.3, o2.z - o2.dz * L * 0.3, o2.x + o2.dx * L * 0.1, o2.z + o2.dz * L * 0.1, 3.6, y0 + 1.1, y0 + 1.1, 1.5, L_PLAIN, [226, 220, 208], true);
          }
        }
        // petits ponts : rues au sol qui franchissent le cours d'eau (rives maçonnées, parapets, collision au niveau de la rue)
        const done = new Set(), pr = { _k: 0 }, q0 = { _k: 0 }, q1 = { _k: 0 };
        for (let s = 0; s <= len; s += 3) {
          P(way, s, 0, o0);
          const r = net.roadAtPad(o0.x, o0.z, 0, false, 0);
          if (!r || done.has(r._i) || r._ele) continue;
          done.add(r._i);
          // abscisse du point de la route le plus proche de l'axe de l'eau
          let best = 0, bd = Infinity;
          for (let u = 0; u <= r._len; u += 2) { net.pointAt(r, u, 0, pr); const d = (pr.x - o0.x) ** 2 + (pr.z - o0.z) ** 2; if (d < bd) { bd = d; best = u; } }
          let sa = best, sb = best;
          while (sa > 0 && best - sa < 45 && ribbonSet.contains(net.pointAt(r, sa - 1.5, 0, pr).x, pr.z)) sa -= 1.5;
          while (sb < r._len && sb - best < 45 && ribbonSet.contains(net.pointAt(r, sb + 1.5, 0, pr).x, pr.z)) sb += 1.5;
          sa = Math.max(0, sa - 2.5); sb = Math.min(r._len, sb + 2.5);
          if (sb - sa < 4) continue;
          stat.bridges++;
          const W = r._hw + r._sw + 0.7, yWat = sm[Math.min(N, Math.round((s / len) * N))];
          for (const sg of [1, -1]) {
            // parapet par morceaux de 1,5 m : rien là où il tomberait dans une autre chaussée du même niveau (chaussée
            // jumelle, rue du carrefour, quai carrossable) ou sur le tablier d'une route déjà traitée
            const m = Math.max(1, Math.round((sb - sa) / 1.5)), keep = [];
            for (let j = 0; j < m; j++) {
              net.pointAt(r, sa + ((sb - sa) * (j + 0.5)) / m, sg * W, q0);
              keep.push(net.insideOther(q0.x, q0.z, 0.3, r._i, r._contA, r._contB, false, 0) < 0 && !inDeck(q0.x, q0.z, r));
            }
            for (let j = 0; j < m; j++) {
              if (!keep[j]) continue;
              let k = j; while (k + 1 < m && keep[k + 1]) k++;
              const ua = sa + ((sb - sa) * j) / m, ub = sa + ((sb - sa) * (k + 1)) / m; j = k;
              net.pointAt(r, ua, sg * W, q0); net.pointAt(r, ub, sg * W, q1);
              const g0 = baseHeightAt(q0.x, q0.z), g1 = baseHeightAt(q1.x, q1.z), b2 = surf.at(q0.x, q0.z);
              b2.wall(q0.x, q0.z, q1.x, q1.z, yWat - 0.6, g0 + 0.05, yWat - 0.6, g1 + 0.05, sg * q0.dz, -sg * q0.dx, L_STONE, BRICK, 0);
              b2.prism(q0.x, q0.z, q1.x, q1.z, 0.4, g0, g1, 0.95, L_STONE, BRICK, true);
              box(q0.x, q0.z, q1.x, q1.z, 0.3, Math.min(g0, g1) - 0.6, Math.max(g0, g1) + 1.6, 'parapet');
            }
          }
          { net.pointAt(r, (sa + sb) / 2, 0, q0); const R = (sb - sa) / 2 + W + 2; const ax = []; for (let u = sa; u < sb + 0.75; u += 1) { net.pointAt(r, Math.min(u, sb), 0, pr); ax.push(pr.x, pr.z); } decks.push({ r, sa, sb, W, cx: q0.x, cz: q0.z, R2: R * R, ax }); }
          // tablier sous la chaussée et les trottoirs (dalle)
          net.pointAt(r, sa, W, q0); net.pointAt(r, sb, W, q1); const A = [q0.x, baseHeightAt(q0.x, q0.z) - 0.02, q0.z], Bq = [q1.x, baseHeightAt(q1.x, q1.z) - 0.02, q1.z];
          net.pointAt(r, sa, -W, q0); net.pointAt(r, sb, -W, q1);
          surf.at(A[0], A[2]).flatQuad(A, Bq, [q1.x, baseHeightAt(q1.x, q1.z) - 0.02, q1.z], [q0.x, baseHeightAt(q0.x, q0.z) - 0.02, q0.z], L_PLAIN, 0, [150, 146, 138]);
        }
      }
      // tablier d'un petit pont = sol praticable au-dessus de l'eau (world.isWater faux) : sinon un piéton, que tout pas
      // vers l'eau arrête, reste bloqué au milieu de la rue sur le pont (Pont Riquet, 807,6 ; -544,4). Entre les lignes
      // de parapet (axe à W, collision ±0,3), donc jusqu'à W - 0,3 de l'axe de la rue ; grille de 32 m.
      if (decks.length && river.addCover) {
        // grille dense sur l'emprise des tabliers (rejet immédiat hors emprise : isWater est appelé souvent)
        const CG = 32; let i0 = Infinity, j0 = Infinity, i1 = -Infinity, j1 = -Infinity;
        for (const d of decks) { const R = Math.sqrt(d.R2); i0 = Math.min(i0, Math.floor((d.cx - R) / CG)); i1 = Math.max(i1, Math.floor((d.cx + R) / CG)); j0 = Math.min(j0, Math.floor((d.cz - R) / CG)); j1 = Math.max(j1, Math.floor((d.cz + R) / CG)); }
        const GW = i1 - i0 + 1, GH = j1 - j0 + 1, X0 = i0 * CG, Z0 = j0 * CG, X1 = (i1 + 1) * CG, Z1 = (j1 + 1) * CG, grid = new Array(GW * GH).fill(null);
        for (const d of decks) {
          const R = Math.sqrt(d.R2); for (let i = Math.floor((d.cx - R) / CG); i <= Math.floor((d.cx + R) / CG); i++) for (let j = Math.floor((d.cz - R) / CG); j <= Math.floor((d.cz + R) / CG); j++) { const k = (j - j0) * GW + (i - i0); (grid[k] || (grid[k] = [])).push(d); }
        }
        river.addCover((x, z) => {
          if (x < X0 || x >= X1 || z < Z0 || z >= Z1) return false;
          const a = grid[((Math.floor(z / CG) - j0) * GW + Math.floor(x / CG) - i0)]; if (!a) return false;
          for (const d of a) {
            if ((x - d.cx) ** 2 + (z - d.cz) ** 2 > d.R2) continue;
            const p = d.ax, lim = (d.W - 0.3) ** 2;
            for (let i = 0; i + 3 < p.length; i += 2) {
              const ex = p[i + 2] - p[i], ez = p[i + 3] - p[i + 1], l2 = ex * ex + ez * ez || 1e-9;
              let t = ((x - p[i]) * ex + (z - p[i + 1]) * ez) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
              // au-dessus du fleuve : couverture du fleuve seule (pont-canal sur la Garonne : -3260 ; 3044)
              if ((p[i] + ex * t - x) ** 2 + (p[i + 1] + ez * t - z) ** 2 < lim) return !masks.isRiver(x, z);
            }
          }
          return false;
        }, decks.map((d) => [+d.cx.toFixed(1), +d.cz.toFixed(1), +Math.sqrt(d.R2).toFixed(1)]));
      }
      // surface de l'eau (même shader que le fleuve, teinte calme des canaux)
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(wp), 3));
      const nn = new Float32Array(wp.length); for (let i = 1; i < nn.length; i += 3) nn[i] = 1;
      g.setAttribute('normal', new THREE.BufferAttribute(nn, 3));
      g.setIndex(wi);
      const mat = river.waterMaterial.clone();
      mat.onBeforeCompile = river.waterMaterial.onBeforeCompile; mat.customProgramCacheKey = river.waterMaterial.customProgramCacheKey;
      mat.color.setHex(profile.canal?.water ?? 0x3f5a3a);
      waterMesh = new THREE.Mesh(g, mat);
      waterMesh.receiveShadow = true; waterMesh.name = 'canaux'; waterMesh.frustumCulled = false; waterMesh.matrixAutoUpdate = false;
      scene.add(waterMesh);
      uni = river.waterUniforms; void uni; void masks;
      stat.km = Math.round(stat.km * 10) / 10;
    },
    update() { /* l'eau des canaux partage les uniformes (temps, ciel) du fleuve */ },
  };
}
