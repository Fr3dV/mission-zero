// Voirie, par tuile : chaussées, pastilles de carrefour, trottoirs à bordure, marquages au sol, glissières
// d'autoroute, rails, et ouvrages des routes dénivelées (tabliers et piles, remblais, trémies, tunnels).
// Construction paresseuse : buildTile(ix, iz) est un générateur repris d'image en image par le gestionnaire de tuiles.
import { baseHeightAt, hasHeightmap } from '@shared/terrain.js';
import { TILE, SurfBuilder, tileKeyI, tileKey } from './util.js';
import { L_ASPHALT, L_SIDEWALK, L_PAVE, L_PLAIN, L_GRASS, L_GRAVEL, L_STONE } from './textures.js';
import { deckHalf, TUNNEL_MIN } from './levels.js';
import { JOIN_GAP } from './roadnet.js';

const BIKE = [150, 196, 160], WHITE = [255, 255, 255], CURB = [178, 176, 170], WALK = [232, 230, 226], PAINT = [255, 255, 255];
const CONCRETE = [176, 174, 168], DARKC = [92, 92, 94], STEEL = [96, 100, 106], TALUS = [200, 225, 170], LIGHT = [255, 226, 170];
// Ordre de couches STRICT des surfaces de sol (jamais deux matières différentes à la même hauteur) : chaque classe a
// sa hauteur franche (≥ 4 mm d'écart) ET son biais de profondeur (aSurf.y, appliqué en NDC dans le vertex shader, donc
// valable à toute distance). Du bas vers le haut :
//   sol -0,030 (b0) < rue piétonne pavée 0,008 (b1) < chaussée pavée 0,016 (b2) < chaussée bitume 0,024 (b3)
//   < disque de place 0,032 (b4) < bande cyclable 0,037 (b5) < peinture 0,042 (b6) ; trottoir 0,110 (b4) < bordure 0,115 (b5)
// Les raccords en pente (arrière et abouts de trottoir) s'arrêtent AU-DESSUS de la surface qu'ils rejoignent (pas de croisement).
// Deux rubans de MÊME classe peuvent se recouvrir à la même hauteur (carrefours) : même texture en coordonnées monde,
// même teinte, même normale → pixel identique quel que soit le gagnant du test de profondeur.
export const Y_PED = 0.008, Y_SETT = 0.016, Y_ROAD = 0.024, Y_ZONE = 0.032, Y_BIKE = 0.037, Y_PAINT = 0.042, Y_WALK = 0.11, Y_CURB = 0.115, Y_GROUND = -0.03;
/** [hauteur, biais] de la chaussée selon sa classe : 0 piétonne pavée, 1 pavée, 2 bitume. */
const ROAD_CLASS = [[Y_PED, 1], [Y_SETT, 2], [Y_ROAD, 3]];

/** Prépare une polyligne quelconque (rail) pour net.pointAt : abscisses cumulées, normales en onglet, élévation. */
function prepareLine(o) {
  const n = o.points.length, cum = new Float32Array(n), mx = new Float32Array(n), mz = new Float32Array(n);
  for (let k = 1; k < n; k++) cum[k] = cum[k - 1] + Math.hypot(o.points[k][0] - o.points[k - 1][0], o.points[k][1] - o.points[k - 1][1]);
  const dir = (k) => { const a = o.points[k], b = o.points[k + 1]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  for (let k = 0; k < n; k++) {
    const d0 = dir(Math.max(0, k - 1)), d1 = dir(Math.min(n - 2, k));
    const n0x = d0[1], n0z = -d0[0], n1x = d1[1], n1z = -d1[0], dot = n0x * n1x + n0z * n1z, sc = 1 / Math.max(0.35, 1 + dot);
    mx[k] = (n0x + n1x) * sc; mz[k] = (n0z + n1z) * sc;
  }
  let ele = null;
  if (Array.isArray(o.ele) && o.ele.length === n && o.ele.some((v) => Math.abs(v) > 0.05)) ele = Float32Array.from(o.ele, (v) => +v || 0);
  for (const [k, v] of [['_cum', cum], ['_mx', mx], ['_mz', mz], ['_ele', ele], ['_len', cum[n - 1]], ['_hill', undefined]]) Object.defineProperty(o, k, { value: v, writable: true, enumerable: false, configurable: true });
}

/**
 * Test d'eau EXACT (même résultat que masks.isWater) mais rapide loin des berges : grille de cases de 16 m où sont
 * marquées toutes les cases que traverse une arête d'un polygone d'eau ou d'île (échantillons tous les 4 m, case
 * voisine comprise). Une case non marquée est entièrement dans l'eau ou entièrement hors de l'eau : sa valeur est celle
 * de son centre (calculée une fois). Seules les cases marquées interrogent masks.isWater.
 * maybe(x0, z0, x1, z1) : faux seulement si le segment ne touche que des cases sèches non marquées (aucune eau dessus).
 * Sans polygones exposés par les masques (tests) : masks.isWater tel quel.
 */
function fastWater(masks, b) {
  const raw = masks.isWater || (() => false);
  const polys = Array.isArray(masks.waterPolys) ? masks.waterPolys : null;
  if (!polys || !b || !Number.isFinite(b.x0)) return { test: raw, maybe: () => true, boxMaybe: () => true };
  const C = 16, gx0 = Math.floor((b.x0 - 256) / C), gz0 = Math.floor((b.z0 - 256) / C);
  const gw = Math.floor((b.x1 + 256) / C) - gx0 + 1, gh = Math.floor((b.z1 + 256) / C) - gz0 + 1;
  const X0 = gx0 * C, Z0 = gz0 * C, X1 = (gx0 + gw) * C, Z1 = (gz0 + gh) * C;
  const edge = new Uint8Array(gw * gh), ctr = new Uint8Array(gw * gh); // ctr : 0 inconnu, 1 sec, 2 eau
  const mark = (x, z) => {
    const cx = Math.floor(x / C) - gx0, cz = Math.floor(z / C) - gz0;
    for (let j = Math.max(0, cz - 1); j <= Math.min(gh - 1, cz + 1); j++) for (let i = Math.max(0, cx - 1); i <= Math.min(gw - 1, cx + 1); i++) edge[j * gw + i] = 1;
  };
  for (const P of [...polys, ...(Array.isArray(masks.islands) ? masks.islands : [])]) {
    if (!P || P.length < 2) continue;
    for (let i = 0; i < P.length; i++) {
      let ax = P[i][0], az = P[i][1], bx = P[(i + 1) % P.length][0], bz = P[(i + 1) % P.length][1];
      // arête rognée au rectangle de la grille (Liang-Barsky, marge d'une case) : les chenaux vers l'horizon sont longs
      let t0 = 0, t1 = 1; const dx = bx - ax, dz = bz - az;
      const clip = (p, q) => { if (Math.abs(p) < 1e-12) return q >= 0; const t = q / p; if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; } return true; };
      if (!(clip(-dx, ax - (X0 - C)) && clip(dx, X1 + C - ax) && clip(-dz, az - (Z0 - C)) && clip(dz, Z1 + C - az))) continue;
      const sx = ax + dx * t0, sz = az + dz * t0; ax = sx; az = sz; bx = ax + dx * (t1 - t0); bz = az + dz * (t1 - t0);
      const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / 4));
      for (let k = 0; k <= n; k++) mark(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n);
    }
  }
  const cellAt = (x, z) => { const cx = Math.floor(x / C) - gx0, cz = Math.floor(z / C) - gz0; return cx < 0 || cz < 0 || cx >= gw || cz >= gh ? -1 : cz * gw + cx; };
  // cases non marquées : régions connexes (4-voisinage) qu'aucune arête ne traverse, donc toutes dans l'eau ou toutes
  // hors de l'eau ; une seule requête exacte par région (au premier besoin), propagée par remplissage
  const comp = new Int32Array(gw * gh).fill(-1), compWet = []; let stackB = null;
  const wetCenter = (c) => {
    if (!ctr[c]) {
      let id = comp[c];
      if (id < 0) {
        id = compWet.length; const cx = c % gw, cz = (c - cx) / gw;
        compWet.push(raw((gx0 + cx + 0.5) * C, (gz0 + cz + 0.5) * C) ? 2 : 1);
        if (!stackB) stackB = new Int32Array(gw * gh);
        let n = 0; stackB[n++] = c; comp[c] = id;
        while (n) {
          const q = stackB[--n], qx = q % gw;
          if (qx > 0 && !edge[q - 1] && comp[q - 1] < 0) { comp[q - 1] = id; stackB[n++] = q - 1; }
          if (qx < gw - 1 && !edge[q + 1] && comp[q + 1] < 0) { comp[q + 1] = id; stackB[n++] = q + 1; }
          if (q >= gw && !edge[q - gw] && comp[q - gw] < 0) { comp[q - gw] = id; stackB[n++] = q - gw; }
          if (q < gw * (gh - 1) && !edge[q + gw] && comp[q + gw] < 0) { comp[q + gw] = id; stackB[n++] = q + gw; }
        }
      }
      ctr[c] = compWet[id];
    }
    return ctr[c] === 2;
  };
  const test = (x, z) => { const c = cellAt(x, z); return c < 0 || edge[c] ? raw(x, z) : wetCenter(c); };
  const maybe = (x0, z0, x1, z1) => {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 4));
    for (let k = 0; k <= n; k++) { const c = cellAt(x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n); if (c < 0 || edge[c] || wetCenter(c)) return true; }
    return false;
  };
  /** Faux seulement si toutes les cases du rectangle sont sèches et non marquées (aucune eau dedans). */
  const boxMaybe = (x0, z0, x1, z1) => {
    const cx0 = Math.floor(x0 / C) - gx0, cx1 = Math.floor(x1 / C) - gx0, cz0 = Math.floor(z0 / C) - gz0, cz1 = Math.floor(z1 / C) - gz0;
    if (cx0 < 0 || cz0 < 0 || cx1 >= gw || cz1 >= gh) return true;
    for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) { const c = cz * gw + cx; if (edge[c] || wetCenter(c)) return true; }
    return false;
  };
  return { test, maybe, boxMaybe };
}

export function createStreets(ctx, net, masks, profile, levels = null) {
  const { THREE } = ctx;
  const { roads } = net;
  // positions de la voirie dessinée : cadre discontinu aux épingles (net.pointAtD) ; la physique et les autres modules
  // gardent net.pointAt
  const PT = net.pointAtD || net.pointAt;
  const water = fastWater(masks, net.bounds);
  if (net.setWaterTest) net.setWaterTest(water.test, water.boxMaybe); // passages piétons : pas contre une tête de pont
  const pa = { _k: 0 }, pb = { _k: 0 }, pc = { _k: 0 }, pd = { _k: 0 }, c0 = { _k: 0 }, c1 = { _k: 0 }, pm = { _k: 0 };
  const heightmap = hasHeightmap();
  const noLane = profile.noLaneMarkings || null;

  // --- rails (tram, train) : tronçons par tuile
  const railPieces = new Map();
  for (const rl of ctx.worldData.rails || []) {
    if (!rl || !Array.isArray(rl.points) || rl.points.length < 2 || rl.kind === 'cable') continue;
    if (rl.kind === 'metro' && !(Array.isArray(rl.ele) && rl.ele.some((v) => v > 1.5))) continue; // métro : seulement ses viaducs
    prepareLine(rl);
    let curKey = -1, sStart = 0; const ts = [];
    for (let k = 0; k < rl.points.length - 1; k++) {
      const a = rl.points[k], b = rl.points[k + 1], L = rl._cum[k + 1] - rl._cum[k];
      ts.length = 0; ts.push(0, 1);
      const cut = (p, q) => { if (p === q) return; const lo = Math.min(p, q), hi = Math.max(p, q); for (let g = Math.floor(lo / TILE) + 1; g * TILE < hi; g++) ts.push((g * TILE - p) / (q - p)); };
      cut(a[0], b[0]); cut(a[1], b[1]); if (ts.length > 2) ts.sort((p, q) => p - q);
      for (let i = 0; i + 1 < ts.length; i++) {
        const tm = (ts[i] + ts[i + 1]) / 2, key = tileKey(a[0] + (b[0] - a[0]) * tm, a[1] + (b[1] - a[1]) * tm);
        if (key !== curKey) { const s = rl._cum[k] + L * ts[i]; if (curKey >= 0 && s > sStart) { let arr = railPieces.get(curKey); if (!arr) railPieces.set(curKey, (arr = [])); arr.push([rl, sStart, s]); } curKey = key; sStart = s; }
      }
    }
    if (curKey >= 0) { let arr = railPieces.get(curKey); if (!arr) railPieces.set(curKey, (arr = [])); arr.push([rl, sStart, rl._len]); }
  }

  // cases (8 m) traversées par une voie ferrée au sol : un tablier routier qui les survole est un viaduc, pas un remblai
  const railCells = new Set(), railKey = (x, z) => (Math.floor(x / 8) + 8192) * 16384 + Math.floor(z / 8) + 8192;
  for (const rl of ctx.worldData.rails || []) {
    if (!rl || !rl._cum || rl.kind === 'metro') continue;
    const o = { _k: 0 };
    for (let s = 0; s <= rl._len; s += 6) { PT(rl, s, 0, o); if (Math.abs(o.e) < 1.5) railCells.add(railKey(o.x, o.z)); }
  }
  const railNear = (x, z) => railCells.size > 0 && (railCells.has(railKey(x, z)) || railCells.has(railKey(x + 6, z)) || railCells.has(railKey(x - 6, z)) || railCells.has(railKey(x, z + 6)) || railCells.has(railKey(x, z - 6)));

  const onHill = (r) => {
    if (r._hill !== undefined) return r._hill;
    let h = false; const h0 = baseHeightAt(r.points[0][0], r.points[0][1]);
    if (heightmap) h = true;
    else for (const p of r.points) if (Math.abs(baseHeightAt(p[0], p[1]) - h0) > 0.02 || h0 > 0.02) { h = true; break; }
    return (r._hill = h);
  };
  let B = null; // constructeur de la tuile en cours
  /** Point décalé de off depuis le point d'axe c (rempli par PT à off = 0) : même calcul, au bit près, que PT(r, s, off). */
  const offPt = (c, off, o) => { o.x = c.x + c.nx * off; o.z = c.z + c.nz * off; o.e = c.e; o.dx = c.dx; o.dz = c.dz; o.k = c.k; o.nx = c.nx; o.nz = c.nz; return o; };
  // Peinture, bandes cyclables, passages piétons : hauteur HÉRITÉE du plan de la chaussée au lieu du relief vrai sous
  // chaque trait. La chaussée est un seul quad en travers : sur la heightmap (Toulouse) le relief vrai passe au-dessus
  // ou au-dessous de ce plan de plusieurs centimètres, et la peinture s'enfonçait sous le bitume ou s'en approchait à
  // moins de 4 mm (scintillement). ROADQ enregistre les quads de chaussée du tronçon (s0, s1, hauteurs des 4 coins) ;
  // paintRibbon pose la peinture sur ces mêmes plans (mêmes coupures en long, même diagonale), décalée de yOff.
  let INH = 0, REC = null, ROADQ = null;
  const END_BRK = 10; // m : rupture de ruban près des bouts des routes en relief (voir ribbon)
  const eP = { _k: 0 }, eM = { _k: 0 };
  /**
   * Ruban entre deux décalages latéraux (offA à hauteur yA, offB à hauteur yB au-dessus de la chaussée) de s0 à s1.
   * mode ≥ 2 : uv = (décalage, s / period). Suit le relief (subdivision adaptative) et l'élévation de la route.
   */
  function ribbon(r, s0, s1, offA, yA, offB, yB, layer, bias, col, mode = 0, period = 1, offA1 = offA, offB1 = offB) {
    if (s1 - s0 < 0.05) return;
    // décalages variables (raccords de largeur de trottoir) : linéaires en s de (offA, offB) à (offA1, offB1)
    const vary = offA1 !== offA || offB1 !== offB, oA = (s) => (vary ? offA + ((offA1 - offA) * (s - s0)) / (s1 - s0) : offA), oB = (s) => (vary ? offB + ((offB1 - offB) * (s - s0)) / (s1 - s0) : offB);
    const cum = r._cum, hill = onHill(r);
    const hc = (s) => { PT(r, s, 0, pm); return baseHeightAt(pm.x, pm.z); };
    // routes dénivelées : la hauteur vient de la couche des niveaux (raccords fondus aux carrefours), comme la physique
    const lvl = levels && r._i !== undefined && r._ele ? levels : null;
    const he = (s) => PT(r, s, 0, pm).e;
    const Y = (o, c, s) => { const own = net.deckY(o.x, o.z, c.x, c.z, c.e); return lvl && c.e !== 0 ? lvl.near(o.x, o.z, own) : own; };
    const inh = INH;
    // hauteur au décalage off (point o déjà calculé) : relief vrai, ou plan de la chaussée entre ses bords (peinture)
    const YO = (o, c, s, off) => {
      if (!inh) return Y(o, c, s);
      offPt(c, inh, eP); offPt(c, -inh, eM); // c : point d'axe à l'abscisse s
      const t = (off + inh) / (2 * inh);
      return Y(eM, c, s) * (1 - t) + Y(eP, c, s) * t;
    };
    const quad = (a, b) => {
      // léger recul pour rester dans le bon segment (cadres d'onglet)
      const sa = a + 1e-4, sb = b - 1e-4;
      PT(r, sa, 0, c0); PT(r, sb, 0, c1);
      const aA = oA(sa), aB = oB(sa), bB = oB(sb), bA = oA(sb);
      offPt(c0, aA, pa); offPt(c0, aB, pb); offPt(c1, bB, pc); offPt(c1, bA, pd);
      const A = [pa.x, YO(pa, c0, sa, aA) + yA, pa.z], Bq = [pb.x, YO(pb, c0, sa, aB) + yB, pb.z];
      const C = [pc.x, YO(pc, c1, sb, bB) + yB, pc.z], D = [pd.x, YO(pd, c1, sb, bA) + yA, pd.z];
      const uvs = mode >= 2 ? [[offA, a / period], [offB, a / period], [offB, b / period], [offA, b / period]] : null;
      if (REC) REC.push(a, b, A[1] - yA, Bq[1] - yB, C[1] - yB, D[1] - yA);
      B.flatQuad(A, Bq, C, D, layer, bias, col, mode, uvs);
    };
    const span = (a, b, depth) => {
      if (depth < 7 && b - a > 2.4) {
        const m = (a + b) / 2;
        // routes dénivelées : morceaux ≤ 5 m, et plus courts tant que le profil en long s'écarte de plus de 5 mm de la corde
        // (pied et tête de rampe, profil courbe : la corde d'un quad de 5 m passait jusqu'à 6 cm au-dessus du profil de
        // la route, bombement aux bouts de tablier, Blagnac, Garigliano)
        let ramp = false;
        if (lvl) { const ea = he(a), eb = he(b); if (Math.abs(ea) > 0.02 || Math.abs(eb) > 0.02) ramp = b - a > 5 || Math.abs(he(m) - (ea + eb) / 2) > 0.005; }
        if (ramp || (hill && depth < 6 && Math.abs(hc(m) - (hc(a) + hc(b)) / 2) > 0.012)) { span(a, m, depth + 1); span(m, b, depth + 1); return; }
      }
      quad(a, b);
    };
    // points de rupture : s0, sommets intermédiaires, s1 ; en relief, aussi à END_BRK m de chaque bout de la route : le
    // dernier quad (celui qui entre dans la chaussée du carrefour, sous ou sur la voie transversale) reste court et suit
    // le relief à quelques mm près, sinon un quad de 25 m en pente s'écartait de plus que les 8 mm entre deux classes
    // de chaussée (scintillement pavé / bitume aux carrefours de Montmartre)
    const L = r._len, b0 = hill && REC && L > 2 * END_BRK ? END_BRK : -1, b1 = b0 > 0 ? L - END_BRK : -1; // chaussée seulement (REC)
    let prev = s0, k = 0;
    while (k < cum.length - 1 && cum[k + 1] <= s0 + 1e-4) k++;
    for (;;) {
      let next = Math.min(s1, k < cum.length - 1 ? cum[k + 1] : s1), vtx = true;
      if (b0 > prev + 1e-4 && b0 < next - 1e-4) { next = b0; vtx = false; } else if (b1 > prev + 1e-4 && b1 < next - 1e-4) { next = b1; vtx = false; }
      if (next <= prev + 1e-4) { if (next >= s1 - 1e-4) break; k++; continue; }
      span(prev, next, 0);
      prev = next;
      if (next >= s1 - 1e-4) break;
      if (vtx) k++;
    }
  }
  /**
   * Ruban de marquage entre les décalages offA et offB, posé sur les plans des quads de chaussée enregistrés (ROADQ),
   * yOff au-dessus. Sur relief, un trait étroit est coupé là où il croise la diagonale du quad (pli de la chaussée).
   * Hors de la portion enregistrée (passage piéton à cheval sur deux tuiles) : plan entre les bords à la même abscisse.
   */
  function paintRibbon(r, s0, s1, offA, offB, yOff, layer, bias, col, mode = 0, period = 1) {
    if (s1 - s0 < 0.05) return;
    const Q = ROADQ, hw = r._hw;
    if (!Q || !Q.length || s0 < Q[0] - 1e-3 || s1 > Q[Q.length - 5] + 1e-3) { INH = hw; ribbon(r, s0, s1, offA, yOff, offB, yOff, layer, bias, col, mode, period); INH = 0; return; }
    const narrow = Math.abs(offA - offB) < 0.6, hill = onHill(r);
    const vOf = (off) => (hw - off) / (2 * hw);
    for (let i = 0; i < Q.length; i += 6) {
      const qa = Q[i], qb = Q[i + 1], a = Math.max(s0, qa), b = Math.min(s1, qb); if (b - a < 1e-3) continue;
      const hA = Q[i + 2], hB = Q[i + 3], hC = Q[i + 4], hD = Q[i + 5], L = qb - qa || 1;
      // quad A(+hw, qa) B(-hw, qa) C(-hw, qb) D(+hw, qb), diagonale A–C ; u en long, v en travers (0 côté A)
      const H = (s, off) => { const u = (s - qa) / L, v = vOf(off); return v >= u ? hA + u * (hC - hB) + v * (hB - hA) : hA + u * (hD - hA) + v * (hC - hD); };
      const cuts = [a];
      if (narrow && hill && Math.abs(hA - hB - (hD - hC)) > 0.004) { const uc = qa + vOf((offA + offB) / 2) * L; if (uc > a + 0.05 && uc < b - 0.05) cuts.push(uc); }
      cuts.push(b);
      for (let k = 0; k + 1 < cuts.length; k++) {
        const u = cuts[k], v = cuts[k + 1];
        PT(r, u + 1e-4, 0, c0); PT(r, v - 1e-4, 0, c1); offPt(c0, offA, pa); offPt(c0, offB, pb); offPt(c1, offB, pc); offPt(c1, offA, pd);
        const uvs = mode >= 2 ? [[offA, u / period], [offB, u / period], [offB, v / period], [offA, v / period]] : null;
        B.flatQuad([pa.x, H(u, offA) + yOff, pa.z], [pb.x, H(u, offB) + yOff, pb.z], [pc.x, H(v, offB) + yOff, pc.z], [pd.x, H(v, offA) + yOff, pd.z], layer, bias, col, mode, uvs);
      }
    }
  }
  /** Hauteur absolue de la chaussée de r en son axe à l'abscisse s. */
  const axisY = (r, s, o) => { PT(r, s, 0, o); return baseHeightAt(o.x, o.z) + o.e; };
  /** Parcourt [sA, sB] par pas ≤ step en s'arrêtant aux sommets : cb(a, b). */
  function steps(r, sA, sB, step, cb) {
    const cum = r._cum; let prev = sA, k = 0;
    while (k < cum.length - 1 && cum[k + 1] <= sA + 1e-4) k++;
    for (;;) {
      const next = Math.min(sB, k < cum.length - 1 ? cum[k + 1] : sB);
      if (next > prev + 1e-3) { const n = Math.max(1, Math.ceil((next - prev) / step)); for (let i = 0; i < n; i++) cb(prev + ((next - prev) * i) / n, prev + ((next - prev) * (i + 1)) / n); prev = next; }
      if (next >= sB - 1e-4) break;
      k++;
    }
  }
  /**
   * Sous-intervalles libres de [u, v] : échantillons tous les ≤ step m (bornes comprises), blocked(s) vrai = obstacle.
   * Un pas n'est gardé que si ses deux bouts sont libres ; les pas libres consécutifs sont fusionnés (un seul prisme).
   */
  function freeSpans(u, v, step, blocked) {
    const out = []; if (v - u < 0.05) return out;
    const n = Math.max(1, Math.ceil((v - u) / step)), at = (i) => u + ((v - u) * i) / n;
    let st = -1, prevB = blocked(u);
    for (let i = 1; i <= n; i++) {
      const b = blocked(at(i)), ok = !prevB && !b;
      if (ok && st < 0) st = i - 1;
      if (!ok && st >= 0) { out.push([at(st), at(i - 1)]); st = -1; }
      prevB = b;
    }
    if (st >= 0) out.push([at(st), v]);
    return out.filter(([a, b]) => b - a > 0.3);
  }
  const box = (col, ax, az, bx, bz, hd, bottom, top, tag = 'parapet') => { const len = Math.hypot(bx - ax, bz - az); if (len > 0.2) col.push({ kind: 'box', x: (ax + bx) / 2, z: (az + bz) / 2, hw: len / 2 + 0.1, hd, rot: Math.atan2(-(bz - az), bx - ax), bottom, top, tag }); };

  // ------------------------------------------------------------------ bandes de trottoir
  const Y_WIN = Y_WALK - 0.015; // bord intérieur du corps de trottoir (sous le dessus de bordure, 2 cm plus bas que lui)
  const SW_STEP = 2.5, SW_TOL = 0.5, SW_FLAT = 1, wp = { _k: 0 }, wq = { _k: 0 }, selfOpt = { selfS: 0, selfTol: 0 }; // tolérance nulle : depuis le bord, toucher sa propre chaussée = épingle ou cadre dégénéré
  // environnement de chaque route, calculé une fois (boîte de la route élargie de hw + sw + 2 m) : bit 1 calculé, 2 une
  // zone (place revêtue) à portée. Loin de toute zone, ses sondes sont sautées (même résultat : elles ne peuvent rien
  // trouver) ; l'eau a sa propre grille (water.maybe).
  const envOf = new Uint8Array(roads.length);
  const roadEnv = (r) => {
    let v = envOf[r._i]; if (v) return v;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of r.points) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < z0) z0 = p[1]; if (p[1] > z1) z1 = p[1]; }
    const m = r._hw + Math.max(0, r._sw) + 2; x0 -= m; x1 += m; z0 -= m; z1 += m;
    v = 1;
    for (const q of net.zones || []) if (q.x + q.r >= x0 && q.x - q.r <= x1 && q.z + q.r >= z0 && q.z - q.r <= z1) { v |= 2; break; }
    return (envOf[r._i] = v);
  };
  // tampons réutilisés d'un appel à l'autre (pas d'allocation par bande)
  let bufN = 0, S = null, st = null, top = null, E = null;
  const bufs = (n) => { if (n > bufN) { bufN = Math.max(n, bufN * 2, 64); S = new Float64Array(bufN); st = new Float64Array(bufN); top = new Uint8Array(bufN); E = new Float64Array(bufN); } };
  /**
   * Bandes de trottoir de r côté sgn sur [sA, sB] : runs [b, a, largeurMin, aboutDébut, aboutFin, nœuds, bo, ao] où
   *  - [b, a] est l'étendue du bord intérieur (bordure), [bo, ao] celle du bord extérieur (bouts en biais : la bande suit
   *    le bord de l'obstacle qui la coupe au lieu de s'arrêter d'équerre dessus) ;
   *  - nœuds = [s, largeur, s, largeur, …] de bo à ao : largeur linéaire par morceaux, sans marche (raccords en biseau).
   * La propriété .tops du tableau rend les portions [u, v] qui reçoivent le dessus de bordure.
   * Échantillons tous les SW_STEP (2,5 m), une seule mesure par échantillon (net.clearance, rayon exact contre les
   * capsules des chaussées du même niveau, y compris la route elle-même au retour d'une épingle) :
   *  - coupe si le bord de bordure tombe sur une autre chaussée (dégagement nul), sur une place revêtue (zone) ou sur
   *    l'eau (canal, plan d'eau ; sauf pont) ;
   *  - largeur = dégagement moins 0,35 m pour le raccord arrière, bornée par l'eau, les zones et (au-delà de 4 m) le
   *    polygone d'une place ; arrondie par défaut au 0,5 m ;
   *  - voie d'une place (_plaza) : le trottoir n'est retiré que dans l'espace piéton ouvert de la place, c'est-à-dire là
   *    où sa bande ne rencontre aucune chaussée (îlot de circulation : gardé) et reste dans le polygone de la place
   *    (trottoir le long des façades, au bord de la place : gardé) ;
   *  - érosion (minimum avec les deux voisins) puis pente limitée à 1 m/m : la bande reste sous le dégagement mesuré
   *    entre deux échantillons et ses changements de largeur sont des biseaux, jamais des crans ;
   *  - dessus de bordure omis là où la bordure court dans le trottoir d'une route prioritaire (coin de carrefour).
   * Voie de moins de 10 m entre deux carrefours : ni trottoir ni bordure (bretelles de carrefour, raccords).
   */
  // Par tranche de CH m de la portion [sA, sB] : cadre de la route (axe, normale d'onglet, élévation : linéaires le long
  // d'un segment, comme les calcule net.pointAtD) aux bouts de sous-morceaux de moins de 0,5 rad de rotation, et segments
  // de la boîte des DEUX côtés (net.segsInBox), calculés une fois pour les deux côtés et gardés tant que la tranche sert à
  // la même portion. Puis par côté : candidats exacts (net.sideCands). Chaque sous-morceau est décrit par la ligne
  // médiane de ses rayons de dégagement (tout point d'un rayon est à moins de rM de son point de même paramètre,
  // rM = len/2 + len·sin(Δ/2), Δ = rotation du rayon le long du morceau) et par sa ligne de bordure ; un segment qui
  // n'approche aucune des deux à portée ne peut agir sur aucun échantillon (écarté), et ceux qui le peuvent ne le peuvent
  // que sur des intervalles d'abscisse (intersection exacte ligne / capsule). Échantillon hors de ces intervalles, dans
  // une tranche sans eau ni zone ni voie de place : largeur sw et dessus de bordure, sans aucune sonde (même résultat).
  const CH = 50, CHR = [];
  let wR = null, wA = 0, wB = 0, wS = 1, wHw = 0, wSw = 0, wLen = 0, wMinW = 0, wWet = true, wZone = false, wPlaza = false, wNCh = 1;
  let cLo = 1, cHi = 0, clean = false, rec = null, sd = null;
  const newSide = () => ({ ok: false, P: new Float64Array(11 * 8), C: [], W: [], I: [], clean: false, other: false, zone: false, wet: false });
  function buildFrames(rc, r, lo, hi) {
    const cum = r._cum, hw = wHw, len = wLen;
    PT(r, lo, 0, wq); const kA = wq.k; PT(r, hi, 0, wq); const kB = wq.k;
    let nP = 0, x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let k = kA; k <= kB; k++) {
      const ta = k === kA ? lo : Math.max(lo, cum[k]), tb = k === kB ? hi : Math.min(hi, cum[k + 1]);
      if (tb - ta < 1e-5 && kA !== kB) continue;
      // bouts évalués à l'intérieur du segment k (cadre discontinu aux épingles : chaque segment le sien)
      const sa = tb - ta > 4e-6 ? ta + 1e-6 : ta, sb = tb - ta > 4e-6 ? tb - 1e-6 : tb;
      PT(r, sa, 0, wq); const ax0 = wq.x, az0 = wq.z, e0 = wq.e; PT(r, sa, 1, wq); const nx0 = wq.x - ax0, nz0 = wq.z - az0;
      PT(r, sb, 0, wq); const ax1 = wq.x, az1 = wq.z, e1 = wq.e; PT(r, sb, 1, wq); const nx1 = wq.x - ax1, nz1 = wq.z - az1;
      const cosT = Math.max(-1, Math.min(1, (nx0 * nx1 + nz0 * nz1) / ((Math.hypot(nx0, nz0) || 1) * (Math.hypot(nx1, nz1) || 1))));
      const m = Math.min(16, Math.max(1, Math.ceil(Math.acos(cosT) / 0.5)));
      for (let i = 0; i < m; i++) {
        if (rc.F.length < (nP + 1) * 13) { const h = new Float64Array(rc.F.length * 2); h.set(rc.F); rc.F = h; }
        const F = rc.F, f = nP * 13;
        for (let j = 0; j < 2; j++) {
          const u = (i + j) / m, v = 1 - u;
          const ax = ax0 * v + ax1 * u, az = az0 * v + az1 * u, nx = nx0 * v + nx1 * u, nz = nz0 * v + nz1 * u, l = Math.hypot(nx, nz) || 1;
          F[f + j] = sa * v + sb * u; F[f + 2 + j] = ax; F[f + 4 + j] = az; F[f + 6 + j] = nx; F[f + 8 + j] = nz; F[f + 10 + j] = e0 * v + e1 * u;
          // boîte des deux côtés : lignes médianes (± rM, borné ci-dessous par len) et de bordure
          const mo = hw + 0.45, mr = len / 2;
          for (const g of [1, -1]) {
            const mx = ax + g * (nx * mo + (nx / l) * mr), mz = az + g * (nz * mo + (nz / l) * mr), cx = ax + g * nx * (hw + 0.12), cz = az + g * nz * (hw + 0.12);
            if (mx - len < x0) x0 = mx - len; if (mx + len > x1) x1 = mx + len; if (mz - len < z0) z0 = mz - len; if (mz + len > z1) z1 = mz + len;
            if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cz < z0) z0 = cz; if (cz > z1) z1 = cz;
          }
        }
        const l0 = Math.hypot(F[f + 6], F[f + 8]) || 1, l1 = Math.hypot(F[f + 7], F[f + 9]) || 1;
        const cosD = Math.max(-1, Math.min(1, (F[f + 6] * F[f + 7] + F[f + 8] * F[f + 9]) / (l0 * l1)));
        F[f + 12] = len / 2 + len * Math.sqrt((1 - cosD) / 2) + 0.05; // rM ≤ len/2 + len·sin(0,25) + 0,05 < len
        nP++;
      }
    }
    rc.nP = nP; rc.ri = r._i; rc.sA = wA; rc.sB = wB;
    net.segsInBox(x0 - 0.5, z0 - 0.5, x1 + 0.5, z1 + 0.5, rc.list, r._i, 0, -1, null);
    rc.sd[0].ok = rc.sd[1].ok = false;
  }
  function buildSide(rc, q) {
    const r = wR, F = rc.F, nP = rc.nP, hw = wHw, len = wLen, g = wS;
    if (q.P.length < nP * 11) q.P = new Float64Array(nP * 11 * 2);
    const P = q.P;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let p = 0; p < nP; p++) {
      const f = p * 13, o = p * 11, rM = F[f + 12];
      for (let j = 0; j < 2; j++) {
        const ax = F[f + 2 + j], az = F[f + 4 + j], nx = g * F[f + 6 + j], nz = g * F[f + 8 + j], l = Math.hypot(nx, nz) || 1;
        const mx = ax + nx * (hw + 0.45) + (nx / l) * (len / 2), mz = az + nz * (hw + 0.45) + (nz / l) * (len / 2), cx = ax + nx * (hw + 0.12), cz = az + nz * (hw + 0.12);
        P[o + 2 * j] = mx; P[o + 2 * j + 1] = mz; P[o + 4 + 2 * j] = cx; P[o + 5 + 2 * j] = cz;
        if (mx - rM < x0) x0 = mx - rM; if (mx + rM > x1) x1 = mx + rM; if (mz - rM < z0) z0 = mz - rM; if (mz + rM > z1) z1 = mz + rM;
        if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cz < z0) z0 = cz; if (cz > z1) z1 = cz;
      }
      P[o + 8] = rM; P[o + 9] = F[f]; P[o + 10] = F[f + 1];
    }
    x0 -= 0.5; z0 -= 0.5; x1 += 0.5; z1 += 0.5;
    net.sideCands(rc.list, P, nP, r._i, q.C, q.W, q.I, x0, z0, x1, z1);
    let cZone = false; if (wZone) for (const zq of net.zones) if (zq.x + zq.r >= x0 && zq.x - zq.r <= x1 && zq.z + zq.r >= z0 && zq.z - zq.r <= z1) { cZone = true; break; }
    const cWater = wWet && water.boxMaybe(x0, z0, x1, z1);
    q.other = cZone || cWater || wPlaza; q.zone = cZone; q.wet = cWater;
    q.clean = !q.C.length && !q.W.length && !q.other;
    q.ok = true;
  }
  function prep(s) {
    if (s >= cLo && s <= cHi) return;
    const c = Math.max(0, Math.min(Math.floor((s - wA) / CH), wNCh - 1));
    cLo = wA + c * CH; cHi = Math.min(wB, cLo + CH);
    rec = CHR[c]; if (!rec) CHR[c] = rec = { ri: -1, sA: NaN, sB: NaN, F: new Float64Array(13 * 8), nP: 0, list: [], sd: [newSide(), newSide()] };
    if (rec.ri !== wR._i || rec.sA !== wA || rec.sB !== wB) buildFrames(rec, wR, cLo, cHi);
    sd = rec.sd[wS > 0 ? 0 : 1];
    if (!sd.ok) buildSide(rec, sd);
    clean = sd.clean;
  }
  /** Cadre à l'abscisse s (tranche préparée) : fr = [axe x, axe z, normale x, normale z (côté wS, non unitaire), élévation]. */
  const fr = [0, 0, 0, 0, 0];
  function frame(s) {
    const F = rec.F, last = (rec.nP - 1) * 13; let f = 0;
    while (f < last && s > F[f + 1] + 1e-6) f += 13; // sommet : segment précédent (comme pointAtD)
    const d = F[f + 1] - F[f], t = d > 1e-9 ? (s - F[f]) / d : 0, u = 1 - t;
    fr[0] = F[f + 2] * u + F[f + 3] * t; fr[1] = F[f + 4] * u + F[f + 5] * t; fr[2] = wS * (F[f + 6] * u + F[f + 7] * t); fr[3] = wS * (F[f + 8] * u + F[f + 9] * t); fr[4] = F[f + 10] * u + F[f + 11] * t;
    if (wR._eadj) fr[4] = PT(wR, s, 0, wq).e; // élévation corrigée (raccords de niveaux) : pas linéaire le long d'un segment
    return fr;
  }
  /** Un candidat de la tranche peut-il agir à l'abscisse s ? (intervalles de net.sideCands) */
  function active(s) { const I = sd.I; for (let j = 0; j < I.length; j += 2) if (s >= I[j] && s <= I[j + 1]) return true; return false; }
  /** Largeur libre à l'abscisse s (-1 : coupé si cut, sinon largeur éventuellement négative). */
  function measure(s, cut) {
    const hw = wHw, len = wLen, sw = wSw;
    prep(s); const g = frame(s), l = Math.hypot(g[2], g[3]) || 1;
    const cx = g[0] + g[2] * (hw + 0.45), cz = g[1] + g[3] * (hw + 0.45), ce = g[4], dx = g[2] / l, dz = g[3] / l;
    // eau / zones : seulement si la boîte du côté en contient (sinon tests faux partout dans la tranche)
    const ground = sd.wet && Math.abs(ce) < 0.5, zn = sd.zone;
    if (cut && ((zn && net.inZone(cx, cz)) || (ground && water.test(cx, cz)))) return -1;
    const raw = sd.C.length && active(s) ? net.clearanceIn(sd.C, cx, cz, dx, dz, len, ce) : len;
    if (cut && raw <= 0) return -1; // bord de bordure dans une autre chaussée (ou dans l'autre brin d'une épingle)
    let free = raw;
    // eau, places revêtues (zones) : sondées tous les 2 m (obstacle entre deux sondes : on garde la sonde libre
    // précédente) ; sautées quand rien de tel n'est à portée (mêmes résultats). Une rue qui borde une place (polygone
    // plazas) garde son trottoir entier, comme HEAD : seul l'espace piéton d'une voie de place est ouvert (ci-dessous)
    const sWater = ground && water.maybe(cx, cz, cx + dx * free, cz + dz * free);
    if (sWater || zn) for (let t = Math.min(2, free); t > 0.5; t = t >= free ? 0 : Math.min(free, t + 2)) {
      const x = cx + dx * t, z = cz + dz * t;
      if ((sWater && water.test(x, z)) || (zn && net.inZone(x, z))) { free = Math.max(0, t - 2); break; }
    }
    // voie d'une place : bande ouverte sur l'espace piéton de la place (aucune chaussée devant, reste dans la place)
    // (sauf îlot cerné de chaussées à moins de ENCL m dans toutes les directions : îlot triangulaire de la place
    // Saint-Étienne, gardé avec ses bordures comme HEAD)
    if (wPlaza && raw >= len - 1e-6) { const t = Math.min(free, sw), ox = cx + dx * t, oz = cz + dz * t; if (net.inPlaza(cx, cz) && net.inPlaza(ox, oz) && !enclosed(ox, oz, ce)) return -1; }
    // largeur en décalage d'onglet : la normale d'onglet est plus longue que 1 dans un coude (décalage w = w·l mètres)
    return Math.min(sw, (free - 0.35) / (l > 1 ? l : 1));
  }
  const ENCL = 50;
  /** Le point est-il cerné de chaussées carrossables du même niveau à moins de ENCL m dans les 8 directions ? */
  function enclosed(x, z, lv) {
    for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4; if (net.clearance(x, z, Math.cos(a), Math.sin(a), ENCL, lv) >= ENCL - 1e-6) return false; }
    return true;
  }
  function state(s) { const w = measure(s, true); if (w < 0) return -1; const q = w >= wSw - 1e-6 ? wSw : Math.floor(w * 2) / 2; return q >= wMinW ? q : -1; }
  const wideEnough = (s, w) => measure(s, false) >= w - 1e-6;
  /**
   * Bandes de trottoir de r côté sgn sur [sA, sB] : runs [b, a, largeurMin, aboutDébut, aboutFin, nœuds, bo, ao] où
   *  - [b, a] est l'étendue du bord intérieur (bordure), [bo, ao] celle du bord extérieur (bouts en biais : la bande suit
   *    le bord de l'obstacle qui la coupe au lieu de s'arrêter d'équerre dessus) ;
   *  - nœuds = [s, largeur, s, largeur, …] de bo à ao : largeur linéaire par morceaux, sans marche (raccords en biseau).
   * La propriété .tops du tableau rend les portions [u, v] qui reçoivent le dessus de bordure.
   * Échantillons tous les SW_STEP (2,5 m), une seule mesure par échantillon (rayon exact contre les capsules des
   * chaussées du même niveau, y compris la route elle-même au retour d'une épingle) :
   *  - coupe si le bord de bordure tombe sur une autre chaussée (dégagement nul), sur une place revêtue (zone) ou sur
   *    l'eau (canal, plan d'eau ; sauf pont) ;
   *  - largeur = dégagement moins 0,35 m pour le raccord arrière, bornée par l'eau et les zones ; arrondie par défaut au
   *    0,5 m ;
   *  - voie d'une place (_plaza) : le trottoir n'est retiré que dans l'espace piéton ouvert de la place, c'est-à-dire là
   *    où sa bande ne rencontre aucune chaussée (îlot de circulation : gardé) et reste dans le polygone de la place
   *    (trottoir le long des façades, au bord de la place : gardé) ;
   *  - érosion (minimum avec les deux voisins) puis pente limitée à 1 m/m : la bande reste sous le dégagement mesuré
   *    entre deux échantillons et ses changements de largeur sont des biseaux, jamais des crans ;
   *  - dessus de bordure omis là où la bordure court dans le trottoir d'une route prioritaire (coin de carrefour).
   * Voie de moins de 10 m entre deux carrefours : ni trottoir ni bordure (bretelles de carrefour, raccords).
   */
  function walkRuns(r, sA, sB, sgn) {
    const hw = r._hw, sw = r._sw, out = [];
    out.tops = [];
    if (!(sw > 0)) return out;
    if (r._len < 10 && r._contA < 0 && r._contB < 0) return out;
    const env = roadEnv(r);
    wR = r; wA = sA; wB = sB; wS = sgn; wHw = hw; wSw = sw; wLen = sw + 0.6; wMinW = Math.min(sw, 0.5); wWet = !r.bridge;
    wZone = (env & 2) !== 0; wPlaza = !!r._plaza; wNCh = Math.max(1, Math.ceil((sB - sA) / CH));
    cLo = 1; cHi = 0; rec = null; sd = null;
    const minW = wMinW;
    // cas courant : toutes les tranches dégagées -> une seule bande pleine largeur (exactement ce que donnent
    // l'échantillonnage, l'érosion et la découpe ci-dessous quand chaque échantillon vaut sw avec son dessus de bordure)
    let allClean = true;
    for (let c = 0; c < wNCh && allClean; c++) { prep(Math.min(sB, sA + (c + 0.5) * CH)); allClean = clean; }
    if (allClean) {
      const cap0 = sA <= 0.01 && r._contA < 0, cap1 = sB >= r._len - 0.01 && r._contB < 0;
      if (sB - sA >= 0.4) { out.push([sA, sB, sw, cap0, cap1, [sA, sw, sB, sw], sA, sB]); if (sB - sA > 0.3) out.tops.push([sA, sB]); }
      return out;
    }
    const n = Math.max(1, Math.ceil((sB - sA) / SW_STEP));
    bufs(n + 1); const e = E;
    for (let i = 0; i <= n; i++) {
      S[i] = sA + ((sB - sA) * i) / n;
      // échantillon hors de portée de tout candidat d'une tranche sans eau ni zone : comme une tranche dégagée
      prep(S[i]); if (clean || (!sd.other && !active(S[i]))) { st[i] = sw >= minW ? sw : -1; top[i] = 1; continue; }
      st[i] = state(S[i]); top[i] = 0;
      if (st[i] < 0) continue;
      prep(S[i]);
      if (sd.W.length && active(S[i])) { const g = frame(S[i]); top[i] = net.walkOwnerIn(sd.W, g[0] + g[2] * (hw + 0.12), g[1] + g[3] * (hw + 0.12), r._i, g[4]) < 0 ? 1 : 0; } else top[i] = 1;
    }
    // érosion puis pente limitée (seulement vers le bas : la bande ne s'élargit jamais au-delà de ce qui a été mesuré)
    for (let i = 0; i <= n; i++) { if (st[i] < 0) { e[i] = -1; continue; } let w = st[i]; if (i > 0 && st[i - 1] >= 0) w = Math.min(w, st[i - 1]); if (i < n && st[i + 1] >= 0) w = Math.min(w, st[i + 1]); e[i] = w; }
    for (let i = 1; i <= n; i++) if (e[i] >= 0 && e[i - 1] >= 0) e[i] = Math.min(e[i], e[i - 1] + (S[i] - S[i - 1]));
    for (let i = n - 1; i >= 0; i--) if (e[i] >= 0 && e[i + 1] >= 0) e[i] = Math.min(e[i], e[i + 1] + (S[i + 1] - S[i]));
    for (let i = 0; i <= n; i++) {
      if (e[i] < 0) continue;
      let j = i; while (j < n && e[j + 1] >= 0) j++;
      const i0 = i, i1 = j; i = j;
      // début : bissection de la coupe (bord intérieur), puis du bord extérieur à la largeur du 1er échantillon
      let b = sA, bo = sA, cap0 = sA <= 0.01 && r._contA < 0;
      if (i0 > 0) {
        let lo = S[i0 - 1], hi = S[i0]; for (let it = 0; it < 4; it++) { const m = (lo + hi) / 2; if (state(m) < 0) lo = m; else hi = m; }
        b = hi; bo = b; cap0 = true;
        if (!wideEnough(b, e[i0])) { let l2 = b, h2 = S[i0]; for (let it = 0; it < 4; it++) { const m = (l2 + h2) / 2; if (wideEnough(m, e[i0])) h2 = m; else l2 = m; } bo = h2; }
      }
      let a = sB, ao = sB, cap1 = sB >= r._len - 0.01 && r._contB < 0;
      if (i1 < n) {
        let lo = S[i1], hi = S[i1 + 1]; for (let it = 0; it < 4; it++) { const m = (lo + hi) / 2; if (state(m) < 0) hi = m; else lo = m; }
        a = lo; ao = a; cap1 = true;
        if (!wideEnough(a, e[i1])) { let l2 = S[i1], h2 = a; for (let it = 0; it < 4; it++) { const m = (l2 + h2) / 2; if (wideEnough(m, e[i1])) l2 = m; else h2 = m; } ao = l2; }
      }
      if (a - b < 0.4 || ao - bo < 0.05) continue;
      // nœuds de largeur ; largeur constante (cas courant) : deux nœuds
      // profil presque plat (écart ≤ SW_FLAT) : largeur constante, la plus petite (jamais au-delà du dégagement mesuré) ;
      // évite les petits biseaux de 0,5 m qui multiplient les morceaux de ruban
      let lo = Infinity, hi = -Infinity; for (let k = i0; k <= i1; k++) { if (e[k] < lo) lo = e[k]; if (e[k] > hi) hi = e[k]; }
      let KK;
      if (hi - lo <= SW_FLAT + 1e-6) KK = [bo, lo, ao, lo];
      else {
        const K = [bo, e[i0]];
        for (let k = i0; k <= i1; k++) if (S[k] > bo + 0.02 && S[k] < ao - 0.02) K.push(S[k], e[k]);
        K.push(ao, e[i1]);
        // simplification gloutonne du profil : segments les plus longs possibles qui restent SOUS la largeur de chaque
        // nœud (jamais au-delà du dégagement) et à moins de SW_TOL en dessous (peu de largeur perdue) : peu de morceaux
        KK = [K[0], K[1]];
        for (let p0 = 0; p0 + 2 < K.length;) {
          let best = p0 + 2;
          for (let q = p0 + 4; q < K.length; q += 2) {
            let ok = true;
            for (let m = p0 + 2; m < q; m += 2) { const w = K[p0 + 1] + ((K[q + 1] - K[p0 + 1]) * (K[m] - K[p0])) / (K[q] - K[p0] || 1); if (w > K[m + 1] + 1e-6 || w < K[m + 1] - SW_TOL) { ok = false; break; } }
            if (!ok) break;
            best = q;
          }
          if (K[best] - KK[KK.length - 2] > 1e-4) KK.push(K[best], K[best + 1]); else KK[KK.length - 1] = Math.min(KK[KK.length - 1], K[best + 1]);
          p0 = best;
        }
      }
      let wMin = Infinity; for (let k = 1; k < KK.length; k += 2) wMin = Math.min(wMin, KK[k]);
      out.push([b, a, wMin, cap0, cap1, KK, bo, ao]);
      // dessus de bordure : échantillons libres consécutifs, rognés à [b, a]
      let t0 = -1;
      for (let k = i0; k <= i1 + 1; k++) {
        const on = k <= i1 && top[k];
        if (on && t0 < 0) t0 = k; else if (!on && t0 >= 0) { const u = Math.max(b, t0 === i0 ? b : S[t0]), v = Math.min(a, k - 1 === i1 ? a : S[k - 1]); if (v - u > 0.3) out.tops.push([u, v]); t0 = -1; }
      }
    }
    return out;
  }
  /** Point [x, y, z] de la surface de r à (s, off), yOff au-dessus (même hauteur que ribbon, hors peinture). */
  const sc0 = { _k: 0 }, sp0 = { _k: 0 };
  const surfPt = (r, s, off, yOff) => {
    PT(r, s, 0, sc0); offPt(sc0, off, sp0);
    const own = net.deckY(sp0.x, sp0.z, sc0.x, sc0.z, sc0.e), lvl = levels && r._i !== undefined && r._ele && sc0.e !== 0 ? levels : null;
    return [sp0.x, (lvl ? lvl.near(sp0.x, sp0.z, own) : own) + yOff, sp0.z];
  };
  /** Triangle de surface (face vers le haut), uv = xz monde. */
  const flatTri = (A, Bp, C, layer, bias, col) => {
    const cr = (Bp[0] - A[0]) * (C[2] - A[2]) - (Bp[2] - A[2]) * (C[0] - A[0]); if (Math.abs(cr) < 2e-3) return;
    const i0 = B.v(A[0], A[1], A[2], A[0], A[2], layer, bias, 0, col), i1 = B.v(Bp[0], Bp[1], Bp[2], Bp[0], Bp[2], layer, bias, 0, col), i2 = B.v(C[0], C[1], C[2], C[0], C[2], layer, bias, 0, col);
    if (cr < 0) B.tri(i0, i1, i2); else B.tri(i0, i2, i1);
  };
  /** About de trottoir : face quasi verticale (5 cm de fruit) le long de la ligne de coupe (en biais), du trottoir à la chaussée. */
  function walkCap(r, sgn, si, so, w, d, ry) {
    const hw = r._hw;
    PT(r, si, 0, c0); offPt(c0, sgn * hw, pa); PT(r, so, 0, c1); offPt(c1, sgn * (hw + w), pb);
    const y0 = net.deckY(pa.x, pa.z, c0.x, c0.z, c0.e), y1 = net.deckY(pb.x, pb.z, c1.x, c1.z, c1.e);
    const ex = pa.dx * d * 0.05, ez = pa.dz * d * 0.05;
    B.flatQuad([pa.x, y0 + Y_WIN, pa.z], [pb.x, y1 + Y_WALK, pb.z], [pb.x + ex, y1 + ry - 0.01, pb.z + ez], [pa.x + ex, y0 + ry - 0.01, pa.z + ez], L_PLAIN, 5, CURB);
  }
  /** Trottoirs de r sur [sA, sB] (bandes de walkRuns) : bordure, trottoir, raccord arrière, abouts. */
  function sidewalks(r, sA, sB, ry) {
    const hw = r._hw;
    for (let side = 0; side < 2; side++) {
      const sgn = side ? -1 : 1;
      // corps du trottoir depuis le bord de chaussée hw, son bord intérieur 1,5 cm plus bas (Y_WIN, pente invisible vers
      // la bordure) : il passe SOUS le dessus de bordure (Y_CURB) à 1,7 cm au moins, et là où le dessus
      // est omis (coin d'une route prioritaire), c'est lui qui se voit (pas de liseré nu, sans pièce de plus)
      const runs = walkRuns(r, sA, sB, sgn), inner = sgn * (hw + 0.25), body = sgn * hw, tops = runs.tops;
      for (let t = 0; t < tops.length; t++) ribbon(r, tops[t][0], tops[t][1], sgn * hw, Y_CURB, inner, Y_CURB, L_PLAIN, 5, CURB); // dessus de bordure (granit)
      for (let q = 0; q < runs.length; q++) {
        const R = runs[q], b = R[0], a = R[1], cap0 = R[3], cap1 = R[4], K = R[5], bo = R[6], ao = R[7];
        ribbon(r, b, a, sgn * (hw - 0.03), ry, sgn * hw, Y_CURB, L_PLAIN, 5, CURB); // face de bordure
        // là où le dessus de bordure est omis (coin d'une route prioritaire, voir walkRuns), le corps du trottoir, qui part
        // du bord de chaussée, couvre la bande de 0,25 m : pas de liseré nu au coin, sans pièce de plus
        // bouts en biais : triangle entre le bord intérieur (b ou a) et le bord extérieur (bo ou ao)
        const wA = K[1], wB = K[K.length - 1];
        if (bo - b > 0.02) flatTri(surfPt(r, b, body, Y_WIN), surfPt(r, bo, body, Y_WIN), surfPt(r, bo, sgn * (hw + wA), Y_WALK), L_SIDEWALK, 4, WALK);
        if (a - ao > 0.02) flatTri(surfPt(r, ao, body, Y_WIN), surfPt(r, a, body, Y_WIN), surfPt(r, ao, sgn * (hw + wB), Y_WALK), L_SIDEWALK, 4, WALK);
        // corps : plateaux et biseaux, trottoir puis raccord arrière en pente douce
        for (let j = 0; j + 3 < K.length; j += 2) {
          const u = K[j], w0 = K[j + 1], v = K[j + 2], w1 = K[j + 3]; if (v - u < 0.02) continue;
          ribbon(r, u, v, body, Y_WIN, sgn * (hw + w0), Y_WALK, L_SIDEWALK, 4, WALK, 0, 1, body, sgn * (hw + w1));
          // (pas de raccord au-dessus de l'eau sur un pont : le parapet borde le trottoir)
          if (r.bridge && water.test(PT(r, (u + v) / 2, sgn * (hw + (w0 + w1) / 2 + 0.45), pm).x, pm.z)) continue;
          ribbon(r, u, v, sgn * (hw + w0), Y_WALK, sgn * (hw + w0 + 0.9), Y_GROUND + 0.006, L_SIDEWALK, 4, WALK, 0, 1, sgn * (hw + w1), sgn * (hw + w1 + 0.9));
        }
        // abouts : face quasi verticale (5 cm de fruit) le long de la ligne de coupe (en biais), du trottoir à la chaussée
        if (cap0) walkCap(r, sgn, b, bo, wA, -1, ry);
        if (cap1) walkCap(r, sgn, a, ao, wB, 1, ry);
      }
    }
  }

  // ------------------------------------------------------------------ un tronçon de route dans la tuile
  function roadPiece(col, r, sA, sB) {
    const pave = r._surf === 'sett', hw = r._hw, sw = r._sw;
    const [ry, rb] = ROAD_CLASS[r._cls]; r._y = ry; r._pave = pave;
    const baseL = pave ? L_PAVE : L_ASPHALT;
    ROADQ = REC = []; ribbon(r, sA, sB, hw, ry, -hw, ry, baseL, rb, WHITE); REC = null;

    // ---------- trottoirs (bandes calculées par walkRuns : coupées contre les autres chaussées, l'eau, les places)
    if (sw > 0) sidewalks(r, sA, sB, ry);

    // ---------- marquages
    if (!r._ped && !r.uturn && !r._plaza && !(noLane && noLane.test(r.name || ''))) {
      const lanes = Math.max(1, r._lanes | 0), laneW = r._w / lanes, per = r._mw ? 13 : 6;
      const lines = []; // [décalage, continu?]
      if (!r.oneway && lanes >= 2) {
        lines.push([0, lanes >= 4]);
        for (let k = 1; k < lanes / 2; k++) { lines.push([k * laneW, false]); lines.push([-k * laneW, false]); }
      } else if (r.oneway && lanes >= 2) {
        for (let k = 1; k < lanes; k++) lines.push([(k - lanes / 2) * laneW, false]);
      }
      if (r._mw) { lines.push([hw - 0.35, true]); lines.push([-(hw - 0.35), true]); } // lignes de rive
      // piste cyclable sur les grands axes : bande teintée + ligne continue côté trottoir
      const bike = (r.cycleway === true || r._w >= 9.5) && !pave && !r._mw && (r.cycleway === true || r.kind === 'avenue' || r.kind === 'boulevard' || r.kind === 'quay');
      const own = (s) => s >= sA && s < sB; // un motif ponctuel appartient à la tuile qui contient son début
      for (const f of net.runsInfo(r)) {
        const a = Math.max(f.a, sA), b = Math.min(f.b, sB);
        if (b - a > 0.3 && f.b - f.a > 3) for (const [off, solid] of lines) {
          // lignes de rive des voies rapides : coupées là où elles entrent dans une autre chaussée (insertion de bretelle)
          if (r._mw && Math.abs(off) > hw - 0.5) { for (const [u, v] of freeSpans(a, b, 2, (s) => { PT(r, s, off, wp); return net.insideOther(wp.x, wp.z, -0.3, r._i, r._contA, r._contB, false, wp.e) >= 0; })) paintRibbon(r, u, v, off + 0.075, off - 0.075, Y_PAINT, baseL, 6, PAINT, 4, per); continue; }
          paintRibbon(r, a, b, off + 0.075, off - 0.075, Y_PAINT, baseL, 6, PAINT, solid ? 4 : 2, per);
        }
        if (bike && f.b - f.a > 12) for (const sg of r.oneway ? [-1] : [-1, 1]) {
          if (b - a > 0.3) { paintRibbon(r, a, b, sg * (hw - 0.12), sg * (hw - 1.55), Y_BIKE, baseL, 5, BIKE); paintRibbon(r, a, b, sg * (hw - 1.55), sg * (hw - 1.7), Y_PAINT, baseL, 6, PAINT, 4); }
          // pictogrammes simplifiés (chevrons) tous les 40 m
          for (let s = f.a + 6; s < f.b - 4; s += 40) if (own(s)) paintRibbon(r, s, s + 1.6, sg * (hw - 0.5), sg * (hw - 1.2), Y_PAINT, baseL, 6, PAINT, 2, 0.8);
        }
        const cross = (sa, sb) => paintRibbon(r, sa, sb, hw - 0.3, -hw + 0.3, Y_PAINT, baseL, 6, PAINT, 3, 1);
        if (f.cwB && own(f.s1 - 5.7)) { cross(f.s1 - 4.3, f.s1 - 1.3); paintRibbon(r, f.s1 - 5.7, f.s1 - 5.3, r.oneway ? hw - 0.2 : 0, -hw + 0.2, Y_PAINT, baseL, 6, PAINT, 4); }
        if (f.cwA && own(f.s0 + 1.3)) { cross(f.s0 + 1.3, f.s0 + 4.3); if (!r.oneway) paintRibbon(r, f.s0 + 5.3, f.s0 + 5.7, hw - 0.2, 0, Y_PAINT, baseL, 6, PAINT, 4); }
        // ---------- autoroutes et voies rapides : séparateur en béton côté gauche, glissière métallique côté droit
        if (r._mw && b - a > 2) steps(r, a, b, 24, (u, v) => {
          const ya = axisY(r, u, c0), ea = c0.e, yb = axisY(r, v, c1), eb = c1.e;
          if (Math.abs(ea) > 0.7 || Math.abs(eb) > 0.7) return; // les ouvrages dénivelés ont leurs propres parapets
          const sides = r.oneway ? (r.kind === 'ramp' ? [[-1, 0]] : [[1, 1], [-1, 0]]) : [[1, 0], [-1, 0]];
          for (const [sg, concrete] of sides) for (const [u1, v1] of freeSpans(u + 1e-3, v - 1e-3, 2, (s) => {
            // échantillonnée tous les 2 m (et non plus aux seuls bouts du pas de 24 m) ; l'autre brin d'une épingle compte
            PT(r, s, sg * (hw + 0.45), wp); selfOpt.selfS = s;
            return net.insideOther(wp.x, wp.z, 0.3, r._i, r._contA, r._contB, false, wp.e, selfOpt) >= 0;
          })) {
            PT(r, u1, sg * (hw + 0.45), pa); PT(r, v1, sg * (hw + 0.45), pb);
            const y0 = baseHeightAt(pa.x, pa.z) + pa.e, y1 = baseHeightAt(pb.x, pb.z) + pb.e;
            if (concrete) B.prism(pa.x, pa.z, pb.x, pb.z, 0.5, y0, y1, 0.85, L_PLAIN, CONCRETE, false);
            else { B.prism(pa.x, pa.z, pb.x, pb.z, 0.1, y0 + 0.42, y1 + 0.42, 0.3, L_PLAIN, STEEL, false); B.prism(pa.x, pa.z, pa.x + (pb.x - pa.x) * 0.02, pa.z + (pb.z - pa.z) * 0.02, 0.12, y0, y0, 0.6, L_PLAIN, STEEL, false); }
            box(col, pa.x, pa.z, pb.x, pb.z, 0.3, Math.min(y0, y1) - 0.6, Math.max(y0, y1) + 1.5, 'glissiere');
          }
        });
      }
    }

    // ---------- ouvrages des routes dénivelées
    if (r._ele) levelPiece(col, r, sA, sB);
    if (levels && levels.trenches) overPiece(col, r, sA, sB);
  }

  // ------------------------------------------------------------------ tabliers, remblais, trémies, tunnels
  function levelPiece(col, r, sA, sB) {
    const W = deckHalf(r), hw = r._hw, sw = r._sw, ry = r._y;
    let prevCovered = null, prevVia = null;
    const P = (s, off, o) => PT(r, s, off, o);
    // quelque chose passe-t-il dessous (rue restée au sol, voie ferrée, eau) ? -> viaduc plutôt que remblai
    const crossed = (a, b) => {
      for (const s of [a, (a + b) / 2, b]) for (const off of [0, W, -W]) { P(s, off, pm); if (net.groundCover(pm.x, pm.z) > 0 || railNear(pm.x, pm.z) || water.test(pm.x, pm.z)) return true; }
      return false;
    };
    // une autre chaussée du même niveau se raccorde-t-elle ici ? (pas de parapet en travers d'un carrefour). Seuil de
    // niveau JOIN_GAP (= GAP de levels.js : les deux chaussées y sont fondues en une surface) ; l'autre brin d'une
    // épingle (même route, loin en abscisse) compte comme une autre chaussée.
    const jOpt = { selfS: 0, selfTol: 0, gap: JOIN_GAP };
    const joinedS = (o, e, pad, s) => { jOpt.selfS = s; jOpt.selfTol = W + 1.5; return net.insideOther(o.x, o.z, pad, r._i, -1, -1, true, e, jOpt) >= 0; };
    const SUB = 4; // longueur maximale d'un prisme (suit les courbes et la pente)
    /** Pose fn(u, v, yu, yv) sur les portions libres de [a, b] au décalage off, découpées en pièces de ≤ SUB m. */
    const fence = (a, b, ya, yb, off, blocked, fn) => {
      for (const [u0, v0] of freeSpans(a + 1e-3, b - 1e-3, 1.5, (s) => blocked(P(s, off, wp), s))) {
        const n = Math.max(1, Math.ceil((v0 - u0) / SUB));
        for (let i = 0; i < n; i++) { const u = u0 + ((v0 - u0) * i) / n, v = u0 + ((v0 - u0) * (i + 1)) / n; fn(u, v, ya + ((yb - ya) * (u - a)) / (b - a), ya + ((yb - ya) * (v - a)) / (b - a)); }
      }
    };
    steps(r, sA, sB, 8, (a, b) => {
      const ya = axisY(r, a + 1e-3, c0), ea = c0.e, ax = c0.x, az = c0.z; const dxn = c0.dx, dzn = c0.dz;
      const yb = axisY(r, b - 1e-3, c1), eb = c1.e, bx = c1.x, bz = c1.z;
      const em = (ea + eb) / 2;
      if (Math.abs(em) < 0.25) { prevCovered = null; prevVia = null; return; }
      // accotement jusqu'au bord de l'ouvrage (routes sans trottoir)
      if (sw <= 0) for (const sg of [1, -1]) ribbon(r, a, b, sg * hw, ry, sg * (W + 0.25), ry, L_ASPHALT, r._cls + 1, [225, 225, 225]);
      if (em > 0) {
        // ======== tablier ou rampe au-dessus du sol
        const via = em >= 4.2 || (em > 2.3 && crossed(a, b));
        for (const sg of [1, -1]) {
          const nx = sg * dzn, nz = -sg * dxn; // normale sortante
          // parapet de béton + collision propre à ce niveau, échantillonné tous les 1,5 m, ouvert aux raccords
          if (em > 0.7) fence(a, b, ya, yb, sg * (W + 0.08), (o, s) => joinedS(o, o.e, 0.45, s), (u, v, yu, yv) => {
            P(u, sg * (W + 0.08), pa); P(v, sg * (W + 0.08), pb);
            B.prism(pa.x, pa.z, pb.x, pb.z, 0.3, yu, yv, 0.95, L_PLAIN, CONCRETE, false);
            box(col, pa.x, pa.z, pb.x, pb.z, 0.25, Math.min(yu, yv) - 0.5, Math.max(yu, yv) + 1.7);
          });
          P(a + 1e-3, sg * (W + 0.25), pa); P(b - 1e-3, sg * (W + 0.25), pb);
          if (via) {
            // viaduc : rive du tablier (1,1 m)
            B.wall(pa.x, pa.z, pb.x, pb.z, ya - 1.1, ya + 0.02, yb - 1.1, yb + 0.02, nx, nz, L_PLAIN, CONCRETE, a);
          } else {
            // remblai : talus engazonné (pente 3/2), ou mur de soutènement s'il n'y a pas la place (autre voie, eau)
            const run = 1.5 * em;
            P(a + 1e-3, sg * (W + 0.25 + 1.5 * ea), pc); P(b - 1e-3, sg * (W + 0.25 + 1.5 * eb), pd);
            const mx = (pc.x + pd.x) / 2, mz = (pc.z + pd.z) / 2;
            const blocked = run > 0.6 && (net.roadAtPad(mx, mz, 0.4, false, 0) || water.test(mx, mz));
            if (blocked) {
              B.wall(pa.x, pa.z, pb.x, pb.z, baseHeightAt(pa.x, pa.z) - 0.1, ya + 0.02, baseHeightAt(pb.x, pb.z) - 0.1, yb + 0.02, nx, nz, L_PLAIN, CONCRETE, a);
              if (em > 1) box(col, pa.x, pa.z, pb.x, pb.z, 0.25, -Infinity, Math.min(ya, yb) - 0.4, 'remblai');
            } else {
              B.flatQuad([pa.x, ya - 0.03, pa.z], [pb.x, yb - 0.03, pb.z], [pd.x, baseHeightAt(pd.x, pd.z) - 0.02, pd.z], [pc.x, baseHeightAt(pc.x, pc.z) - 0.02, pc.z], L_GRASS, 1, TALUS);
              if (em > 1) box(col, pc.x, pc.z, pd.x, pd.z, 0.25, -Infinity, Math.min(ya, yb) - 0.4, 'remblai');
            }
          }
        }
        // culée : mur de front sous le tablier, là où le remblai laisse place au viaduc
        if (prevVia !== null && prevVia !== via && ea > 1.2) {
          P(a + 1e-3, W + 0.25, pa); P(a + 1e-3, -(W + 0.25), pb);
          const g = Math.min(baseHeightAt(pa.x, pa.z), baseHeightAt(pb.x, pb.z)) - 0.1, d = via ? 1 : -1;
          B.wall(pa.x, pa.z, pb.x, pb.z, g, ya - 0.05, g, ya - 0.05, d * dxn, d * dzn, L_PLAIN, CONCRETE, 0);
          B.wall(pb.x, pb.z, pa.x, pa.z, g, ya - 0.05, g, ya - 0.05, -d * dxn, -d * dzn, L_PLAIN, CONCRETE, 0);
          box(col, pa.x, pa.z, pb.x, pb.z, 0.3, -Infinity, ya - 0.5, 'remblai');
        }
        prevVia = via;
        if (via) {
          // sous-face du tablier + piles (hors des voies, des rails et de l'eau qu'on enjambe)
          P(a + 1e-3, W + 0.25, pa); P(a + 1e-3, -(W + 0.25), pb); P(b - 1e-3, -(W + 0.25), pc); P(b - 1e-3, W + 0.25, pd);
          const i0 = B.v(pa.x, ya - 1.1, pa.z, 0, a, L_PLAIN, 0, 1, DARKC, 0, -1, 0), i1 = B.v(pb.x, ya - 1.1, pb.z, 2 * W, a, L_PLAIN, 0, 1, DARKC, 0, -1, 0);
          const i2 = B.v(pc.x, yb - 1.1, pc.z, 2 * W, b, L_PLAIN, 0, 1, DARKC, 0, -1, 0), i3 = B.v(pd.x, yb - 1.1, pd.z, 0, b, L_PLAIN, 0, 1, DARKC, 0, -1, 0);
          B.idx.push(i0, i1, i2, i0, i2, i3, i0, i2, i1, i0, i3, i2);
          const k0 = Math.ceil(a / 24), sp = k0 * 24;
          if (sp < b && em > 3) for (const sg of W > 5 ? [1, -1] : [0]) {
            P(sp, sg * Math.min(W * 0.55, W - 1.2), pa);
            if (net.roadAtPad(pa.x, pa.z, 1.6, false, 0) || water.test(pa.x, pa.z) || railNear(pa.x, pa.z)) continue;
            const yt = ya + ((yb - ya) * (sp - a)) / (b - a) - 1.1, y0 = baseHeightAt(pa.x, pa.z) - 0.3;
            B.prism(pa.x - pa.dx * 0.6, pa.z - pa.dz * 0.6, pa.x + pa.dx * 0.6, pa.z + pa.dz * 0.6, 1.2, y0, y0, yt - y0, L_PLAIN, CONCRETE, true);
            B.prism(pa.x - pa.dx * 0.8, pa.z - pa.dz * 0.8, pa.x + pa.dx * 0.8, pa.z + pa.dz * 0.8, Math.min(2.6, W), yt - 0.5, yt - 0.5, 0.5, L_PLAIN, CONCRETE, true);
            col.push({ kind: 'circle', x: pa.x, z: pa.z, r: 0.85, bottom: -Infinity, top: yt - 0.2, tag: 'pile' });
          }
        }
        prevCovered = null;
      } else {
        // ======== trémie ou tranchée (ouverte), tunnel (couvert)
        prevVia = null;
        const covered = !!r.tunnel && em < TUNNEL_MIN;
        const gA = baseHeightAt(ax, az), gB = baseHeightAt(bx, bz);
        const ceilA = Math.min(ya + 5.2, gA - 0.7), ceilB = Math.min(yb + 5.2, gB - 0.7);
        for (const sg of [1, -1]) {
          const nx = -sg * dzn, nz = sg * dxn; // normale vers la chaussée
          // murs par demi-pas, ouverts là où une autre chaussée du même niveau débouche (carrefour au fond de la tranchée)
          fence(a, b, ya, yb, sg * (W + 0.25), (o, s) => joinedS(o, o.e, 0.2, s), (u, v, yu, yv) => {
            const cu = ceilA + ((ceilB - ceilA) * (u - a)) / (b - a), cv = ceilA + ((ceilB - ceilA) * (v - a)) / (b - a), h = Math.floor(((u + v) / 2 - a) / ((b - a) / 2));
            P(u, sg * (W + 0.25), pa); P(v, sg * (W + 0.25), pb);
            const ta = covered ? cu : baseHeightAt(pa.x, pa.z) + 0.02, tb = covered ? cv : baseHeightAt(pb.x, pb.z) + 0.02;
            B.wall(pa.x, pa.z, pb.x, pb.z, yu - 0.05, ta, yv - 0.05, tb, nx, nz, L_PLAIN, covered ? [150, 148, 142] : CONCRETE, u);
            if (covered) {
              box(col, pa.x, pa.z, pb.x, pb.z, 0.3, -Infinity, Math.max(cu, cv) + 0.3, 'tunnel');
              // rampe lumineuse au-dessus des voies
              if (Math.floor(u / 8) % 2 === 0 && h === 0) { const y0 = yu + 3.6, y1 = yv + 3.6; const q = (o, y) => [o.x + nx * 0.06, y, o.z + nz * 0.06]; B.flatQuad(q(pa, y0), q(pb, y1), q(pb, y1 + 0.25), q(pa, y0 + 0.25), L_PLAIN, 6, LIGHT, 5, [[0, 0], [1, 0], [1, 1], [0, 1]]); B.idx.push(B.n - 4, B.n - 2, B.n - 3, B.n - 4, B.n - 1, B.n - 2); }
            } else if (em < -0.7) box(col, pa.x, pa.z, pb.x, pb.z, 0.3, -Infinity, Math.min(baseHeightAt(pa.x, pa.z), baseHeightAt(pb.x, pb.z)) - 0.35, 'tremie'); // niveau bas seulement : la rue qui enjambe passe au-dessus
          });
          if (!covered) {
            // couronnement au niveau du sol (recouvre le bord du sol évidé par le masque), interrompu là où une rue au sol
            // passe dessus (comme le garde-corps) : sinon une dalle à 10 cm barrait la chaussée (bosse au pied du pont
            // de Blagnac)
            const o0 = sg * (W - 0.2), o1 = sg * (W + 1.5);
            for (const [u, v] of freeSpans(a + 1e-3, b - 1e-3, 1.5, (s) => joinedS(P(s, sg * (W + 0.65), wp), 0, 0.2, s))) {
              P(u, o0, pc); P(u, o1, pd); const A0 = [pc.x, baseHeightAt(pc.x, pc.z) + 0.1, pc.z], A1 = [pd.x, baseHeightAt(pd.x, pd.z) + 0.1, pd.z];
              P(v, o0, pc); P(v, o1, pd);
              B.flatQuad(A0, [pc.x, baseHeightAt(pc.x, pc.z) + 0.1, pc.z], [pd.x, baseHeightAt(pd.x, pd.z) + 0.1, pd.z], A1, L_PLAIN, 6, CONCRETE);
            }
            // garde-corps + collision au niveau du sol, par demi-pas, ouvert là où une rue au sol enjambe la tranchée
            // (et là où deux tranchées se rejoignent : pas de garde-corps au-dessus du vide)
            // (et au-dessus du vide d'une trémie voisine : profondeur de tranchée testée au pied du garde-corps)
            if (em < -0.7) fence(a, b, 0, 0, sg * (W + 0.45), (o, s) => joinedS(o, 0, 0.2, s) || joinedS(o, o.e, 0.3, s) || levels.trenchDepth(o.x, o.z, r._i) > 0.5, (u, v) => {
              P(u, sg * (W + 0.45), pc); P(v, sg * (W + 0.45), pd);
              const g0 = baseHeightAt(pc.x, pc.z), g1 = baseHeightAt(pd.x, pd.z);
              B.prism(pc.x, pc.z, pd.x, pd.z, 0.25, g0 + 0.1, g1 + 0.1, 0.9, L_PLAIN, CONCRETE, false);
              box(col, pc.x, pc.z, pd.x, pd.z, 0.3, Math.min(g0, g1) - 0.35, Math.max(g0, g1) + 1.2, 'tremie');
            });
          }
        }
        if (covered) {
          // dalle de couverture (sous-face)
          P(a + 1e-3, W + 0.25, pa); P(a + 1e-3, -(W + 0.25), pb); P(b - 1e-3, -(W + 0.25), pc); P(b - 1e-3, W + 0.25, pd);
          const i0 = B.v(pa.x, ceilA, pa.z, 0, a, L_PLAIN, 0, 1, DARKC, 0, -1, 0), i1 = B.v(pb.x, ceilA, pb.z, 2 * W, a, L_PLAIN, 0, 1, DARKC, 0, -1, 0);
          const i2 = B.v(pc.x, ceilB, pc.z, 2 * W, b, L_PLAIN, 0, 1, DARKC, 0, -1, 0), i3 = B.v(pd.x, ceilB, pd.z, 0, b, L_PLAIN, 0, 1, DARKC, 0, -1, 0);
          B.idx.push(i0, i1, i2, i0, i2, i3, i0, i2, i1, i0, i3, i2);
        }
        // tête de tunnel : mur de front entre la dalle et le sol, à la transition tranchée ↔ tunnel
        if (prevCovered !== null && prevCovered !== covered) {
          P(a + 1e-3, W + 0.25, pa); P(a + 1e-3, -(W + 0.25), pb);
          B.wall(pa.x, pa.z, pb.x, pb.z, ceilA, gA + 0.9, ceilA, gA + 0.9, covered ? -dxn : dxn, covered ? -dzn : dzn, L_PLAIN, CONCRETE, 0);
          box(col, pa.x, pa.z, pb.x, pb.z, 0.3, ceilA - 0.2, gA + 1.2, 'tunnel');
        }
        prevCovered = covered;
      }
    });
  }

  // ------------------------------------------------------------------ rue restée au sol qui enjambe une tranchée
  function overPiece(col, r, sA, sB) {
    const off = r._hw + r._sw + 0.25;
    const scan = (o, step, emit) => {
      const deep = (s) => { PT(r, s, o, pm); return pm.e === 0 && levels.trenchDepth(pm.x, pm.z) > 1.2; };
      const n = Math.max(1, Math.ceil((sB - sA) / step));
      let prevS = sA, prev = deep(sA), start = prev ? sA : -1, any = false;
      for (let i = 1; i <= n; i++) {
        const s = sA + ((sB - sA) * i) / n, d = deep(s);
        if (d !== prev) {
          let lo = prevS, hi = s; for (let it = 0; it < 4; it++) { const m = (lo + hi) / 2; if (deep(m) === prev) lo = m; else hi = m; }
          if (d) start = hi; else { emit(start, lo); any = true; start = -1; }
        }
        prevS = s; prev = d;
      }
      if (start >= 0) { emit(start, sB); any = true; }
      return any;
    };
    // sous-face de la dalle (vue depuis la tranchée)
    const found = scan(0, 3, (a, b) => {
      const u = Math.max(0, a - 1), v = Math.min(r._len, b + 1);
      PT(r, u, off, pa); PT(r, u, -off, pb); PT(r, v, -off, pc); PT(r, v, off, pd);
      const ya = baseHeightAt(pa.x, pa.z) - 0.8, yb = baseHeightAt(pd.x, pd.z) - 0.8;
      const i0 = B.v(pa.x, ya, pa.z, 0, u, L_PLAIN, 0, 1, DARKC, 0, -1, 0), i1 = B.v(pb.x, ya, pb.z, 2 * off, u, L_PLAIN, 0, 1, DARKC, 0, -1, 0);
      const i2 = B.v(pc.x, yb, pc.z, 2 * off, v, L_PLAIN, 0, 1, DARKC, 0, -1, 0), i3 = B.v(pd.x, yb, pd.z, 0, v, L_PLAIN, 0, 1, DARKC, 0, -1, 0);
      B.idx.push(i0, i1, i2, i0, i2, i3, i0, i2, i1, i0, i3, i2);
    });
    if (!found) return;
    // rives : parapet (collision au niveau de la rue) + bandeau de la dalle
    for (const sg of [1, -1]) scan(sg * off, 2, (a, b) => {
      const u0 = Math.max(0, a - 0.8), v0 = Math.min(r._len, b + 0.8), n = Math.max(1, Math.ceil((v0 - u0) / 3));
      for (let i = 0; i < n; i++) {
        const u = u0 + ((v0 - u0) * i) / n, v = u0 + ((v0 - u0) * (i + 1)) / n;
        PT(r, u, sg * off, pa); PT(r, v, sg * off, pb);
        // pas de parapet en travers d'une autre rue qui débouche sur l'ouvrage (carrefour sur dalle)
        pm.x = (pa.x + pb.x) / 2; pm.z = (pa.z + pb.z) / 2;
        const open = (o) => net.insideOther(o.x, o.z, 0.4, r._i, -1, -1, true, 0) >= 0;
        if (open(pm) || open(pa) || open(pb)) continue;
        const ya = baseHeightAt(pa.x, pa.z), yb = baseHeightAt(pb.x, pb.z);
        B.prism(pa.x, pa.z, pb.x, pb.z, 0.24, ya, yb, 1.0, L_PLAIN, CONCRETE, false);
        B.wall(pa.x, pa.z, pb.x, pb.z, ya - 0.8, ya + 0.02, yb - 0.8, yb + 0.02, sg * pa.dz, -sg * pa.dx, L_PLAIN, CONCRETE, u);
        box(col, pa.x, pa.z, pb.x, pb.z, 0.25, Math.min(ya, yb) - 0.5, Math.max(ya, yb) + 1.7);
      }
    });
  }

  // ------------------------------------------------------------------ rails
  const railOpt = { cover: true, gap: 1.5 };
  function railPiece(rl, sA0, sB0, col) {
    const tram = rl.kind === 'tram';
    // le métro n'est dessiné que là où il sort de terre (viaduc)
    const parts = [];
    if (rl.kind === 'metro') steps(rl, sA0, sB0, 12, (a, b) => { if (PT(rl, (a + b) / 2, 0, pm).e > 1) parts.push([a, b]); }); else parts.push([sA0, sB0]);
    for (const [sA, sB] of parts) {
      if (tram) ribbon(rl, sA, sB, 1.35, Y_ZONE, -1.35, Y_ZONE, L_PAVE, 4, [205, 200, 190]);
      else {
        // plateforme ferroviaire : ballast légèrement surélevé, traverses
        ribbon(rl, sA, sB, 1.9, 0.22, -1.9, 0.22, L_GRAVEL, 4, [118, 108, 100]);
        for (const sg of [1, -1]) ribbon(rl, sA, sB, sg * 1.9, 0.22, sg * 2.6, Y_GROUND + 0.006, L_GRAVEL, 4, [118, 108, 100]);
        ribbon(rl, sA, sB, 1.25, 0.235, -1.25, 0.235, L_GRAVEL, 5, [70, 52, 40], 2, 0.62);
      }
      const yr = tram ? Y_PAINT : 0.3;
      for (const o of [0.7175, -0.7175]) ribbon(rl, sA, sB, o + 0.05, yr, o - 0.05, yr, L_PLAIN, 6, STEEL, 4);
    }
    // voie en élévation (pont-rail, viaduc du tram ou du métro) : tablier, rives et piles
    if (rl._ele) steps(rl, sA0, sB0, 12, (a, b) => {
      const ya = axisY(rl, a + 1e-3, c0), ea = c0.e, dxn = c0.dx, dzn = c0.dz, yb = axisY(rl, b - 1e-3, c1), eb = c1.e;
      if ((ea + eb) / 2 < 1.5) return;
      const W = 2.9;
      for (const sg of [1, -1]) {
        PT(rl, a + 1e-3, sg * W, pa); PT(rl, b - 1e-3, sg * W, pb);
        // rive coplanaire avec le parapet d'un tablier routier voisin du même niveau : on ne la double pas (z-fighting)
        pm.x = (pa.x + pb.x) / 2; pm.z = (pa.z + pb.z) / 2;
        if ([pa, pb, pm].some((o) => net.insideOther(o.x, o.z, 0.5, -1, -1, -1, true, (ea + eb) / 2, railOpt) >= 0)) continue;
        B.wall(pa.x, pa.z, pb.x, pb.z, ya - 1.2, ya + 0.55, yb - 1.2, yb + 0.55, sg * dzn, -sg * dxn, L_PLAIN, CONCRETE, a); B.wall(pb.x, pb.z, pa.x, pa.z, yb - 0.05, yb + 0.55, ya - 0.05, ya + 0.55, -sg * dzn, sg * dxn, L_PLAIN, CONCRETE, a);
      }
      PT(rl, a + 1e-3, W, pa); PT(rl, a + 1e-3, -W, pb); PT(rl, b - 1e-3, -W, pc); PT(rl, b - 1e-3, W, pd);
      for (const [dy, col2, ny] of [[-1.2, DARKC, -1], [-0.04, CONCRETE, 1]]) {
        const i0 = B.v(pa.x, ya + dy, pa.z, 0, a, L_PLAIN, 0, 1, col2, 0, ny, 0), i1 = B.v(pb.x, ya + dy, pb.z, 2 * W, a, L_PLAIN, 0, 1, col2, 0, ny, 0);
        const i2 = B.v(pc.x, yb + dy, pc.z, 2 * W, b, L_PLAIN, 0, 1, col2, 0, ny, 0), i3 = B.v(pd.x, yb + dy, pd.z, 0, b, L_PLAIN, 0, 1, col2, 0, ny, 0);
        if (ny < 0) B.idx.push(i0, i1, i2, i0, i2, i3); else B.idx.push(i0, i2, i1, i0, i3, i2);
      }
      const sp = Math.ceil(a / 24) * 24;
      if (sp < b) {
        PT(rl, sp, 0, pa);
        if (!(net.roadAtPad(pa.x, pa.z, 1.8, false, 0) || water.test(pa.x, pa.z))) {
          const yt = ya + ((yb - ya) * (sp - a)) / (b - a) - 1.2, y0 = baseHeightAt(pa.x, pa.z) - 0.3;
          B.prism(pa.x - pa.dx * 0.7, pa.z - pa.dz * 0.7, pa.x + pa.dx * 0.7, pa.z + pa.dz * 0.7, 1.7, y0, y0, yt - y0, L_PLAIN, CONCRETE, true);
          if (col) col.push({ kind: 'circle', x: pa.x, z: pa.z, r: 1.0, bottom: -Infinity, top: yt - 0.2, tag: 'pile' });
        }
      }
    });
  }

  // ------------------------------------------------------------------ tuile
  const fan = (x, z, R, yOff, e, layer, bias, col, N) => {
    const yc = baseHeightAt(x, z) + e;
    const c = B.v(x, yc + yOff, z, x, z, layer, bias, 0, col); let first = -1, prev = -1;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2, px = x + Math.cos(a) * R, pz = z + Math.sin(a) * R;
      const v = B.v(px, net.deckY(px, pz, x, z, e) + yOff, pz, px, pz, layer, bias, 0, col);
      if (i === 0) first = v; else B.tri(c, v, prev);
      prev = v;
    }
    B.tri(c, first, prev);
  };
  /** Bras d'un carrefour, triés par angle : { r, k, d, dx, dz, th, nx, nz, avail } (n = normale vers le bras suivant). */
  function junctionArms(e) {
    const arms = [], px = e.p[0], pz = e.p[1];
    for (let i = 0; i < e.rk.length; i += 2) {
      const r = roads[e.rk[i]], k = e.rk[i + 1], n = r.points.length;
      for (const d of [1, -1]) {
        if ((d > 0 && k >= n - 1) || (d < 0 && k <= 0)) continue;
        let q = r.points[k + d], dx = q[0] - px, dz = q[1] - pz, l = Math.hypot(dx, dz);
        if (l < 1) { PT(r, Math.min(r._len, Math.max(0, r._cum[k] + d * 4)), 0, pm); dx = pm.x - px; dz = pm.z - pz; l = Math.hypot(dx, dz); }
        if (l < 1e-3) continue;
        dx /= l; dz /= l;
        arms.push({ r, k, d, dx, dz, th: Math.atan2(dz, dx), nx: -dz, nz: dx, avail: d > 0 ? r._len - r._cum[k] : r._cum[k] });
      }
    }
    arms.sort((a, b) => a.th - b.th);
    return arms;
  }
  /** Point de latéralités (la par rapport au bras a, côté b ; lb par rapport au bras b, côté a). */
  const cornerPt = (px, pz, a, b, la, lb) => {
    // (X·nA) = la ; (X·(-nB)) = lb
    const a1 = a.nx, b1 = a.nz, a2 = -b.nx, b2 = -b.nz, det = a1 * b2 - b1 * a2;
    if (Math.abs(det) < 1e-4) return null;
    return [px + (la * b2 - b1 * lb) / det, pz + (a1 * lb - la * a2) / det];
  };
  /** Polygone convexe [[x, z]…] coupé au demi-plan nx·x + nz·z ≥ c (Sutherland–Hodgman). */
  const clipHalf = (poly, nx, nz, c) => {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const P = poly[i], Q = poly[(i + 1) % poly.length], dp = nx * P[0] + nz * P[1] - c, dq = nx * Q[0] + nz * Q[1] - c;
      if (dp >= 0) out.push(P);
      if ((dp >= 0) !== (dq >= 0)) { const t = dp / (dp - dq); out.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t]); }
    }
    return out;
  };
  const polyArea = (P) => { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) / 2; };
  /**
   * Partition d'un polygone convexe P par l'emprise « capsule carrée » d'un segment (a -> b, demi-largeur h, prolongé
   * de h à chaque bout) : { out: morceaux hors emprise, ins: morceau dans l'emprise (ou null) }.
   */
  const splitRect = (P, ax, az, bx, bz, h, ext = h) => {
    let ux = bx - ax, uz = bz - az; const L = Math.hypot(ux, uz) || 1; ux /= L; uz /= L;
    const vx = -uz, vz = ux, u0 = ux * ax + uz * az, v0 = vx * ax + vz * az, out = [];
    const keep = (Q) => { if (Q.length >= 3 && polyArea(Q) > 0.01) out.push(Q); };
    keep(clipHalf(P, -ux, -uz, -(u0 - ext)));               // u ≤ -ext
    const r1 = clipHalf(P, ux, uz, u0 - ext);
    keep(clipHalf(r1, ux, uz, u0 + L + ext));                // u ≥ L + ext
    const r2 = clipHalf(r1, -ux, -uz, -(u0 + L + ext));
    keep(clipHalf(r2, vx, vz, v0 + h));                    // v ≥ h
    keep(clipHalf(r2, -vx, -vz, -(v0 - h)));               // v ≤ -h
    const ins = clipHalf(clipHalf(r2, -vx, -vz, -(v0 + h)), vx, vz, v0 - h);
    return { out, ins: ins.length >= 3 && polyArea(ins) > 0.01 ? ins : null };
  };
  const fillPt = { _k: 0 };
  /**
   * Pastille de carrefour : polygone passant par les coins réels entre bras consécutifs (plus de disque de 12 côtés au
   * rayon de la voie la plus large). Secteur aigu/obtus entre a et b : triangles (centre, bord de a, coin) et (centre,
   * coin, bord de b), de la classe la plus BASSE des deux ; secteur rentrant (≥ 180°) : classe la plus basse des deux.
   * Une pastille d'une classe donnée est en outre privée de la demi-bande de chaque bras de classe PLUS BASSE (pastille
   * par classe : jamais de bitume posé sur la chaussée d'une voie pavée, même entre deux bras bitume).
   * Puis coin de trottoir (parallélogramme entre les deux bandes de trottoir) à Y_WALK, vérifié sur une grille de 1 m
   * (ni chaussée, ni eau, ni place), réduit au besoin ; aussi dans l'épingle d'une même route.
   */
  function junctionPatch(e) {
    const arms = junctionArms(e); if (arms.length < 2) return;
    const px = e.p[0], pz = e.p[1], ev = e.e, lim = 3 * e.maxHw + 2;
    // nœud dénivelé : chaque sommet sur la couche des niveaux, comme les rubans des bras (ribbon) ; à plat au niveau du
    // nœud, la pastille passait jusqu'à 6 cm au-dessus des rampes qui en partent (O.N.I.A.)
    const JY = (x, z) => { const own = net.deckY(x, z, px, pz, ev); return levels && ev !== 0 ? levels.near(x, z, own) : own; };
    const V = (x, z, yOff, layer, bias) => B.v(x, JY(x, z) + yOff, z, x, z, layer, bias, 0, WHITE);
    // triangle (sens donné) subdivisé en 4 tant que la surface (relief, rampe) s'écarte de plus de 3 mm du plan au milieu
    // d'une arête de plus de 1,5 m : les rubans dessous suivent le relief, les pièces de carrefour aussi (sinon deux
    // classes de chaussée à 8 mm l'une de l'autre se croisent en pente)
    const flatEnough = ev === 0 && !heightmap && Math.abs(baseHeightAt(px, pz)) < 0.02; // Paris à plat : rien à subdiviser
    const subTri = (A, Bp, C, yOff, layer, bias, depth = 0) => {
      if (!flatEnough && depth < 5) {
        const far = (U, W) => (U[0] - W[0]) ** 2 + (U[1] - W[1]) ** 2 > 2.25 && Math.abs(JY((U[0] + W[0]) / 2, (U[1] + W[1]) / 2) - (JY(U[0], U[1]) + JY(W[0], W[1])) / 2) > 0.003;
        if (far(A, Bp) || far(Bp, C) || far(C, A)) {
          const m = (U, W) => [(U[0] + W[0]) / 2, (U[1] + W[1]) / 2], ab = m(A, Bp), bc = m(Bp, C), ca = m(C, A);
          subTri(A, ab, ca, yOff, layer, bias, depth + 1); subTri(ab, Bp, bc, yOff, layer, bias, depth + 1); subTri(ca, bc, C, yOff, layer, bias, depth + 1); subTri(ab, bc, ca, yOff, layer, bias, depth + 1);
          return;
        }
      }
      B.tri(V(A[0], A[1], yOff, layer, bias), V(Bp[0], Bp[1], yOff, layer, bias), V(C[0], C[1], yOff, layer, bias));
    };
    // chaussées de classe basse (pavées, piétonnes) au même niveau autour du nœud : leur emprise (capsule carrée) n'est
    // jamais recouverte par une pastille de classe plus haute ; la part retirée est reposée dans leur classe
    // (classe < e.cls filtrée d'abord : même liste, dans le même ordre, que le filtre de la liste complète ; celle-ci
    // n'est construite que s'il y a une voie de classe basse)
    const lows = e.cls > 0 ? net.segmentsNear(px, pz, lim + 2, ev, e.cls) : [], near = lows.length ? net.segmentsNear(px, pz, lim + 2, ev) : [];
    // morceau de classe basse : la part sous la chaussée d'une voie de classe plus haute (rectangle de son segment, sans
    // prolongement : c'est l'emprise de son ruban) est retirée, le ruban la couvre déjà. Sinon, en pente, le pavage du
    // bout prolongé d'une rue pavée passait sous le bitume d'un boulevard à moins de 4 mm (scintillement, Montmartre)
    const highsOf = (cls) => near.filter((sg) => sg[5] > cls && !net.roads[sg[6]]._ped);
    const shave = (P, cls, hs, from, next) => {
      for (let i = from; i < hs.length; i++) {
        const sg = hs[i], { out, ins } = splitRect(P, sg[0], sg[1], sg[2], sg[3], sg[4] - 0.05, 0);
        if (!ins) continue;
        for (const Q of out) shave(Q, cls, hs, i + 1, next);
        return;
      }
      place(P, cls, next);
    };
    const emit = (P, cls) => {
      const [cy, cb] = ROAD_CLASS[cls], layer = cls === 2 ? L_ASPHALT : L_PAVE;
      for (let i = 1; i + 1 < P.length; i++) {
        const A = P[0], Bp = P[i], C = P[i + 1], cr = (Bp[0] - A[0]) * (C[1] - A[1]) - (Bp[1] - A[1]) * (C[0] - A[0]);
        if (Math.abs(cr) < 1e-4) continue;
        if (cr < 0) subTri(A, Bp, C, cy, layer, cb); else subTri(A, C, Bp, cy, layer, cb); // face vers le haut (+Y)
      }
    };
    const place = (P, cls, from = 0) => {
      for (let i = from; i < lows.length; i++) {
        const sg = lows[i]; if (sg[5] >= cls) continue;
        const { out, ins } = splitRect(P, sg[0], sg[1], sg[2], sg[3], sg[4]);
        if (!ins) continue; // pas de recouvrement : on passe au suivant
        for (const Q of out) place(Q, cls, i + 1);
        const hs = highsOf(sg[5]);
        if (hs.length) shave(ins, sg[5], hs, 0, i + 1); else place(ins, sg[5], i + 1);
        return;
      }
      emit(P, cls);
    };
    const tri = (pts, cls) => place(pts, cls);
    const hasWalk = (r) => r._sw > 0 && !(r._len < 10 && r._contA < 0 && r._contB < 0);
    // coin de trottoir : aucun point (grille de 1 m, bords exclus) dans une autre chaussée, l'eau, une place revêtue ; ni
    // à plus de 0,5 m dans la chaussée de a ou b (bras courbes). Zones et eau : sondées seulement si elles sont à portée.
    let zoneNear = false;
    for (const q of net.zones || []) if (Math.hypot(q.x - px, q.z - pz) < q.r + 3 * lim + 30) { zoneNear = true; break; }
    // segments candidats autour du nœud (une seule requête par carrefour, au premier coin testé) : tous les points des
    // coins sont à moins de lim + 2·sw + 3 m du nœud ; segsInBox élargit chaque segment de hw + 8 m (même résultat que
    // net.cornerBlocked, qui parcourt la case de chaque point)
    let jc = null; const jq = [];
    const fillOk = (Q, a, b) => {
      if (!jc && net.cornerBlockedIn) { let m = 0; for (const x of arms) m = Math.max(m, x.r._sw || 0); const R = lim + 2 * m + 3; jc = []; net.segsInBox(px - R, pz - R, px + R, pz + R, jc); }
      const ux = Q[1][0] - Q[0][0], uz = Q[1][1] - Q[0][1], vx = Q[3][0] - Q[0][0], vz = Q[3][1] - Q[0][1];
      const nu = Math.max(2, Math.ceil(Math.hypot(ux, uz))), nv = Math.max(2, Math.ceil(Math.hypot(vx, vz)));
      const wet = water.maybe(Q[0][0], Q[0][1], Q[2][0], Q[2][1]) || water.maybe(Q[1][0], Q[1][1], Q[3][0], Q[3][1]);
      // candidats de ce coin : segments qui approchent le parallélogramme à portée (distance exacte) ; aucun, ni eau ni
      // zone : rien à sonder
      if (jc) net.cornerCands(jc, Q[0][0], Q[0][1], ux, uz, vx, vz, a, b, jq);
      // épingle d'une même route : le segment d'un autre bras qui PART du nœud, le coin entièrement derrière son départ, ne
      // bloque pas (sa capsule, bout arrondi de demi-largeur hw derrière le nœud, n'est pas une chaussée : ruelle en épingle
      // au départ d'une avenue large, place d'Iéna)
      if (a === b && jq.length) for (const x of arms) {
        const sx = x.r._seg0 + (x.d > 0 ? x.k : x.k - 1), qi = jq.indexOf(sx); if (qi < 0) continue;
        if (Q.every((q) => (q[0] - px) * x.dx + (q[1] - pz) * x.dz <= 0)) jq.splice(qi, 1);
      }
      const blk = !jc || jq.length > 0;
      if (!blk && !zoneNear && !wet) return true;
      for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
        const u = 0.04 + (0.92 * i) / nu, v = 0.04 + (0.92 * j) / nv, x = Q[0][0] + ux * u + vx * v, z = Q[0][1] + uz * u + vz * v;
        if ((blk && (jc ? net.cornerBlockedIn(jq, x, z, a, b, 0) : net.cornerBlocked(x, z, a, b, 0))) || (zoneNear && net.inZone(x, z)) || (wet && water.test(x, z))) return false;
      }
      return true;
    };
    // voie d'une place : même règle que walkRuns, le coin n'est comblé que s'il n'ouvre pas sur l'espace piéton de la
    // place (bissectrice qui rencontre une chaussée, ou qui sort du polygone de la place)
    const plazaOk = (a, b, Q, len) => {
      if (!a.r._plaza && !b.r._plaza) return true;
      let dx = Q[2][0] - Q[0][0], dz = Q[2][1] - Q[0][1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      const x = Q[0][0] + dx * 0.45, z = Q[0][1] + dz * 0.45, raw = net.clearance(x, z, dx, dz, len, 0);
      return raw < len - 1e-6 || !net.inPlaza(x, z) || !net.inPlaza(x + dx * len, z + dz * len);
    };
    const cornerOf = new Array(arms.length).fill(null); // coin entre le bras i et le suivant
    for (let i = 0; i < arms.length; i++) {
      const a = arms[i], b = arms[(i + 1) % arms.length];
      let phi = b.th - a.th; if (phi <= 0) phi += Math.PI * 2;
      if (arms.length === 2 && i === 1 && phi < 1e-3) continue;
      const ha = a.r._hw, hb = b.r._hw;
      const A0 = [px + a.nx * ha, pz + a.nz * ha], B0 = [px - b.nx * hb, pz - b.nz * hb];
      // bras presque alignés de largeurs différentes (coin rejeté au loin) : biseau du bord large vers le bord étroit
      const taper = () => {
        const Lt = Math.min(lim, Math.max(4, 3 * Math.abs(ha - hb))), cl = Math.min(a.r._cls, b.r._cls);
        tri([[px, pz], A0, B0], cl);
        if (Math.abs(ha - hb) < 0.5) return;
        if (ha > hb) tri([A0, [B0[0] + b.dx * Lt, B0[1] + b.dz * Lt], B0], cl); else tri([A0, [A0[0] + a.dx * Lt, A0[1] + a.dz * Lt], B0], cl);
      };
      if (phi < Math.PI - 0.05) {
        let C = cornerPt(px, pz, a, b, ha, hb);
        if (!C || Math.hypot(C[0] - px, C[1] - pz) > lim) { taper(); continue; }
        // classes différentes : classe la plus basse (le coin est sous les deux rubans, le plus haut l'emporte)
        const cl = Math.min(a.r._cls, b.r._cls);
        tri([[px, pz], A0, C], cl); tri([[px, pz], C, B0], cl); cornerOf[i] = C;
        // coin de trottoir entre deux rues différentes, ou dans l'épingle d'une même route (cadre discontinu au sommet)
        const hairpin = a.r === b.r && a.k === b.k && a.r._hpv && a.r._hpv[a.k];
        if (hasWalk(a.r) && hasWalk(b.r) && (a.r !== b.r || hairpin) && Math.abs(ev) < 0.25 && phi > 0.1 && phi < Math.PI - 0.2) {
          const P = (q) => [q[0], JY(q[0], q[1]) + Y_WALK, q[1]];
          let done = false;
          if (phi > 0.35) for (const f of [1, 0.6, 0.35]) {
            const sa = a.r._sw * f, sb = b.r._sw * f;
            const Q = [C, cornerPt(px, pz, a, b, ha + sa, hb), cornerPt(px, pz, a, b, ha + sa, hb + sb), cornerPt(px, pz, a, b, ha, hb + sb)];
            if (Q.some((q) => !q || Math.hypot(q[0] - px, q[1] - pz) > lim + sa + sb)) continue;
            if (f === 1 && !plazaOk(a, b, Q, Math.max(sa, sb) + 0.6)) { done = true; break; }
            if (!fillOk(Q, a.r._i, b.r._i)) continue;
            B.flatQuad(P(Q[0]), P(Q[1]), P(Q[2]), P(Q[3]), L_SIDEWALK, 4, WALK);
            done = true; break;
          }
          // coin aigu (< 34°) : pointe entre les deux bordures, tronquée à la largeur de trottoir
          // (+ 1,5 m) depuis le coin ; les deux trottoirs s'y rejoignent au lieu de laisser un V de terre
          if (!done && phi < 0.6) for (const f of [1, 0.6, 0.35]) {
            const D = Math.max(a.r._sw, b.r._sw) * f + 1.5 * f, bx = a.dx + b.dx, bz = a.dz + b.dz, bl = Math.hypot(bx, bz);
            if (bl < 1e-3) break;
            const Q = [C, [C[0] + b.dx * D, C[1] + b.dz * D], [C[0] + (bx / bl) * D, C[1] + (bz / bl) * D], [C[0] + a.dx * D, C[1] + a.dz * D]]; // même sens que le parallélogramme (Q[1] côté b)
            if (f === 1 && !plazaOk(a, b, Q, D + 0.6)) break;
            if (!fillOk(Q, a.r._i, b.r._i)) continue;
            B.flatQuad(P(Q[0]), P(Q[1]), P(Q[2]), P(Q[3]), L_SIDEWALK, 4, WALK);
            break;
          }
        }
      } else if (phi < Math.PI + 0.6) taper();
      else tri([[px, pz], A0, B0], Math.min(a.r._cls, b.r._cls));
    }
    // voie de classe haute (bitume, posé au-dessus) qui entre dans la chaussée d'une voie de classe plus basse au moins
    // aussi large (avenue pavée) : le pavage de celle-ci est reposé PAR-DESSUS dans son emprise (hauteur des places,
    // même texture en coordonnées monde : raccord invisible), sinon une bande de bitume de la largeur de la rue
    // traverse la moitié de l'avenue pavée (Galilée sur les Champs-Élysées)
    for (const x of arms) for (const y of arms) {
      if (y.r === x.r || y.r._cls >= x.r._cls || y.r._hw < x.r._hw - 1e-3) continue;
      const hx = x.r._hw, Lx = Math.min(x.avail, lim), hy = y.r._hw;
      let P = [[px + x.nx * hx, pz + x.nz * hx], [px + x.nx * hx + x.dx * Lx, pz + x.nz * hx + x.dz * Lx], [px - x.nx * hx + x.dx * Lx, pz - x.nz * hx + x.dz * Lx], [px - x.nx * hx, pz - x.nz * hx]];
      const dc = y.dx * px + y.dz * pz, nc = y.nx * px + y.nz * pz;
      P = clipHalf(clipHalf(clipHalf(P, y.dx, y.dz, dc), -y.nx, -y.nz, -(nc + hy)), y.nx, y.nz, nc - hy);
      if (P.length < 3 || polyArea(P) < 0.05) continue;
      // en pente : subdivisé comme les pièces de carrefour (subTri)
      for (let k = 1; k + 1 < P.length; k++) {
        const A = P[0], Bp = P[k], C = P[k + 1], cr = (Bp[0] - A[0]) * (C[1] - A[1]) - (Bp[1] - A[1]) * (C[0] - A[0]);
        if (Math.abs(cr) < 1e-4) continue;
        if (cr < 0) subTri(A, Bp, C, Y_ZONE, L_PAVE, 4); else subTri(A, C, Bp, Y_ZONE, L_PAVE, 4);
      }
    }
    // bras trop court pour atteindre ses coins (tronçon de raccord entre deux nœuds d'un même carrefour) : on comble
    // aussi sa « bouche » entre les deux coins voisins, dans la classe la plus basse des trois
    if (arms.length >= 3) for (let i = 0; i < arms.length; i++) {
      const b = arms[i], ip = (i + arms.length - 1) % arms.length, Cl = cornerOf[ip], Cr = cornerOf[i];
      if (!Cl || !Cr) continue;
      const reach = Math.max((Cl[0] - px) * b.dx + (Cl[1] - pz) * b.dz, (Cr[0] - px) * b.dx + (Cr[1] - pz) * b.dz);
      if (b.avail >= reach + 0.5) continue;
      tri([[px, pz], Cl, Cr], Math.min(b.r._cls, arms[ip].r._cls, arms[(i + 1) % arms.length].r._cls));
    }
  }
  /** Générateur : ajoute la voirie de la tuile (ix, iz) au constructeur `mine` et ses collisions par niveau à `col`. */
  function* buildInto(ix, iz, mine, col) {
    const key = tileKeyI(ix, iz);
    let n = 0;
    for (const [ri, sA, sB] of net.tilePieces.get(key) || []) { B = mine; roadPiece(col, roads[ri], sA, sB); if ((++n & 1) === 0) yield; }
    B = mine;
    // pastilles aux carrefours (comblent les coins entre rubans, voir junctionPatch)
    for (const e of net.tileJunctions.get(key) || []) junctionPatch(e);
    yield; B = mine;
    // places entièrement revêtues : disque pavé + plateau central surélevé à bordure de granit
    for (const q of net.tileZones.get(key) || []) {
      fan(q.x, q.z, q.r, Y_ZONE, 0, L_PAVE, 4, WHITE, 64); // au-dessus de tous les rubans : pavage uniforme, sans raccords
      if (q.island) {
        fan(q.x, q.z, q.island, Y_WALK, 0, L_PAVE, 4, [215, 208, 196], 64);
        const h0 = baseHeightAt(q.x, q.z);
        for (let i = 0; i < 64; i++) { // bordure
          const a0 = (i / 64) * Math.PI * 2, a1 = ((i + 1) / 64) * Math.PI * 2;
          const P = (a, R, y) => [q.x + Math.cos(a) * R, h0 + y, q.z + Math.sin(a) * R];
          B.flatQuad(P(a0, q.island + 0.35, Y_ZONE), P(a1, q.island + 0.35, Y_ZONE), P(a1, q.island, Y_CURB), P(a0, q.island, Y_CURB), L_PLAIN, 5, CURB);
        }
      }
    }
    for (const [rl, sA, sB] of railPieces.get(key) || []) { B = mine; railPiece(rl, sA, sB, col); if ((++n & 3) === 0) yield; }
    B = null;
  }
  /** Générateur : voirie d'un groupe de k×k tuiles (ix, iz en unités de k·TILE) ; retourne { geo, col }. */
  function* buildTile(ix, iz, k = 1) {
    const mine = new SurfBuilder(4096), col = [];
    for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) yield* buildInto(ix * k + a, iz * k + b, mine, col);
    return { geo: mine.build(THREE), col };
  }
  const hasOne = (ix, iz) => { const k = tileKeyI(ix, iz); return net.tilePieces.has(k) || net.tileJunctions.has(k) || net.tileZones.has(k) || railPieces.has(k); };
  return {
    buildTile, walkRuns,
    /** Débogage / audits : géométrie de la seule pastille du carrefour e (positions, aSurf, indices). */
    debugJunction(e) { const prev = B; B = new SurfBuilder(256); junctionPatch(e); const g = { pos: B.pos, surf: B.surf, idx: B.idx }; B = prev; return g; },
    hasGroup: (ix, iz, k) => { for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) if (hasOne(ix * k + a, iz * k + b)) return true; return false; },
    has: (ix, iz) => { const k = tileKeyI(ix, iz); return net.tilePieces.has(k) || net.tileJunctions.has(k) || net.tileZones.has(k) || railPieces.has(k); },
    stone: L_STONE,
  };
}
