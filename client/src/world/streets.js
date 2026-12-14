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
/** Bord extérieur du raccord arrière d'un trottoir (relief + Y_RAC) : 1,6 cm au-dessus des sommets du maillage du sol. */
export const Y_RAC = -0.014;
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

/** Grille d'altitudes chargée ({ x0, z0, cell }) si la ville a une heightmap, sinon null (relief analytique ou plat). */
const G_OF = (ctx, hm) => { const t = hm && ctx.worldData && ctx.worldData.terrain; return t && t.cell > 0 && Number.isFinite(+t.x0) && Number.isFinite(+t.z0) ? t : null; };
/**
 * Écarts tolérés (m) entre une surface de voirie dessinée et le relief exact (bilinéaire, = physique), au-dessus
 * (roues et pieds enfoncés) et au-dessous. Le maillage du sol est 3 cm (sommets) à 7,5 cm sous le relief exact : une
 * surface dessinée doit rester AU-DESSUS de relief - 3 cm, avec une marge (sinon le sol la recouvre par endroits).
 *  - chaussée : au plus 2 cm de la physique (relief + hauteur nominale de sa classe) vers le haut (TOL_DRAPE) et vers le
 *    bas (TOL_DN : piétonne pavée 1,9 cm, au plus 1,1 cm sous le relief ; pavée et bitume 2 cm) ; à 3,5 cm, une roue ou
 *    un pied s'enfonçait ou flottait de 3,5 à 4 cm au milieu des grandes facettes (4 998 échantillons > 2 cm autour de
 *    la Concorde) ;
 *  - trottoir : +5 / -5 cm (nominal 9,5 à 11 cm) ;
 *  - TOL_TIGHT (symétrique) là où deux classes de revêtement se recouvrent (carrefour mixte, place revêtue, rails de
 *    tram, pavage reposé sur le bitume) : leur écart de hauteur nominal n'est que de 8 mm.
 */
export const TOL_DRAPE = 0.02, TOL_DN = [0.019, 0.02, 0.02], TOL_DRAPE_DN = TOL_DN[2], TOL_WALK = 0.05, TOL_WALK_DN = 0.05, TOL_TIGHT = 0.004;

/**
 * Moteur de « drapé » sur la grille d'altitudes g ({ x0, z0, cell }), relief h(x, z) bilinéaire par maille.
 * Une facette plane posée sur des sommets EXACTS (h aux sommets) s'écarte du relief : aux plis des lignes de la grille
 * (pente discontinue d'une maille à l'autre) et, dans une maille, de la torsion. L'écart d'une facette est calculé
 * EXACTEMENT (et non plus au seul milieu de la corde, que les profils en S tirés de la grille trompaient) :
 *  - le long d'une arête, le relief est quadratique entre deux lignes de la grille : extremum de la parabole par morceau ;
 *  - à l'intérieur, l'écart (bilinéaire moins plan) n'a pas d'extremum dans une maille (point selle) ; le long d'une ligne
 *    de la grille il est linéaire entre deux nœuds : il suffit d'ajouter les nœuds de la grille dans la facette.
 * st.up / st.dn : écarts extrêmes (dessin - relief) au-dessus (≥ 0) et au-dessous (≤ 0) ; st.diag : diagonale choisie ;
 * st.lat : écart des deux arêtes en travers d'un quad (seul, il ne dépend pas de la découpe en long).
 * Retourne null sans grille (repli analytique : l'ancien critère du milieu reste en usage).
 */
export function createDrape(g, h) {
  if (!g) return null;
  const X0 = +g.x0, Z0 = +g.z0, C = +g.cell, I = 1 / C;
  // st.w : poids de l'écart vers le bas (tolérance haute / tolérance basse) ; coût = max(up, -dn·w) comparé à la
  // tolérance haute
  const st = { up: 0, dn: 0, diag: 0, lat: 0, w: 1 };
  // vrai pendant le plan d'une plage épinglée (planSubs) : ses sommets d'arête épinglée ne sont pas sur le relief
  let segFree = false;
  const cost = () => Math.max(st.up, -st.dn * st.w);
  // relief bilinéaire en coordonnées de grille (copie exacte de gridHeight, shared/terrain.js : bornage compris)
  const NX = g.nx | 0, NXm = NX - 1.001, NZm = (g.nz | 0) - 1.001, DATA = g.data, SC = g.scale ?? 1;
  const H = (fx, fz) => {
    if (fx < 0) fx = 0; else if (fx > NXm) fx = NXm;
    if (fz < 0) fz = 0; else if (fz > NZm) fz = NZm;
    const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, i = iz * NX + ix;
    const a = DATA[i] + (DATA[i + 1] - DATA[i]) * tx, b = DATA[i + NX] + (DATA[i + NX + 1] - DATA[i + NX]) * tx;
    return (a + (b - a) * tz) * SC;
  };
  /**
   * Arête de (x0, z0, h0) à (x1, z1, h1), sommets exacts : entre deux croisements consécutifs des lignes de la grille
   * (fusion des croisements en x et en z, chacun déjà dans l'ordre), l'écart est une parabole en t.
   */
  function seg(x0, z0, h0, x1, z1, h1) {
    const ax = (x0 - X0) * I, az = (z0 - Z0) * I, dX = (x1 - x0) * I, dZ = (z1 - z0) * I, dh = h1 - h0;
    // prochain croisement en x (ix, pas sx) et en z
    let ix = 0, sx = 0, iz = 0, sz = 0;
    if (dX > 0) { ix = Math.floor(ax) + 1; sx = 1; } else if (dX < 0) { ix = Math.ceil(ax) - 1; sx = -1; }
    if (dZ > 0) { iz = Math.floor(az) + 1; sz = 1; } else if (dZ < 0) { iz = Math.ceil(az) - 1; sz = -1; }
    let tx = sx ? (ix - ax) / dX : 2, tz = sz ? (iz - az) / dZ : 2;
    // bouts : sur le relief (écart nul), sauf sommets épinglés d'un plan partiel (segFree : bouts lus)
    let t0 = 0, e0 = segFree ? h0 - H(ax, az) : 0, up = st.up, dn = st.dn;
    if (e0 > up) up = e0; if (e0 < dn) dn = e0;
    for (let guard = 0; guard < 100000; guard++) {
      let t1 = tx < tz ? tx : tz;
      if (t1 >= 1) t1 = 1;
      if (t1 === tx) { ix += sx; tx = (ix - ax) / dX; }
      if (t1 === tz) { iz += sz; tz = (iz - az) / dZ; }
      if (t1 - t0 >= 1e-9) {
        const tm = (t0 + t1) * 0.5;
        const em = h0 + dh * tm - H(ax + dX * tm, az + dZ * tm);
        const e1 = t1 >= 1 && !segFree ? 0 : h0 + dh * t1 - H(ax + dX * t1, az + dZ * t1);
        if (em > up) up = em; if (em < dn) dn = em; if (e1 > up) up = e1; if (e1 < dn) dn = e1;
        // parabole par (0, e0), (1/2, em), (1, e1) : extremum intérieur
        const A = 2 * (e0 + e1) - 4 * em, Bq = 4 * em - 3 * e0 - e1;
        if (A > 1e-12 || A < -1e-12) { const u = -Bq / (2 * A); if (u > 0 && u < 1) { const e = e0 + (Bq + A * u) * u; if (e > up) up = e; if (e < dn) dn = e; } }
        t0 = t1; e0 = e1;
      }
      if (t1 >= 1) break;
    }
    st.up = up; st.dn = dn;
  }
  /** Nœuds de la grille dans le triangle (sommets exacts). */
  function nodes(ax, az, ha, bx, bz, hb, cx, cz, hc) {
    const i0 = Math.ceil((Math.min(ax, bx, cx) - X0) * I - 1e-9), i1 = Math.floor((Math.max(ax, bx, cx) - X0) * I + 1e-9);
    if (i0 > i1) return;
    const j0 = Math.ceil((Math.min(az, bz, cz) - Z0) * I - 1e-9), j1 = Math.floor((Math.max(az, bz, cz) - Z0) * I + 1e-9);
    if (j0 > j1) return;
    const det = (bx - ax) * (cz - az) - (cx - ax) * (bz - az); if (Math.abs(det) < 1e-9) return;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = X0 + i * C, z = Z0 + j * C;
      const l1 = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / det, l2 = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / det;
      if (l1 < -1e-9 || l2 < -1e-9 || l1 + l2 > 1 + 1e-9) continue;
      const e = ha + l1 * (hb - ha) + l2 * (hc - ha) - H(i, j);
      if (e > st.up) st.up = e; if (e < st.dn) st.dn = e;
    }
  }
  /**
   * Borne de l'écart |.| d'une facette plane (triangle ou quad, sommets EXACTS sur le relief) tenue dans UNE maille : le
   * relief y est bilinéaire, h = … + c·u·v (u, v en mailles), et l'interpolation linéaire d'une forme quadratique sur un
   * triangle s'écarte d'au plus max(|eᵀHe|)/6 sur ses arêtes e, soit |c|·max|du·dv|/3. Infinity si plusieurs mailles (plis
   * de la grille : contrôle exact). Rejet rapide sans changer le résultat : borne ≤ tolérance => contrôle exact ≤ aussi.
   */
  function cellBound(ax, az, bx, bz, cx, cz, dx, dz) {
    const ua = (ax - X0) * I, va = (az - Z0) * I, ub = (bx - X0) * I, vb = (bz - Z0) * I, uc = (cx - X0) * I, vc = (cz - Z0) * I, ud = (dx - X0) * I, vd = (dz - Z0) * I;
    const iu = Math.floor(ua), iv = Math.floor(va);
    if (iu < 0 || iv < 0 || iu > NX - 3 || iv > NZm - 2 || Math.floor(ub) !== iu || Math.floor(uc) !== iu || Math.floor(ud) !== iu || Math.floor(vb) !== iv || Math.floor(vc) !== iv || Math.floor(vd) !== iv) return Infinity;
    const i = iv * NX + iu, c = Math.abs((DATA[i] - DATA[i + 1] - DATA[i + NX] + DATA[i + NX + 1]) * SC);
    if (c === 0) return 0;
    const p = (u0, v0, u1, v1) => Math.abs((u1 - u0) * (v1 - v0));
    return (c * Math.max(p(ua, va, ub, vb), p(ub, vb, uc, vc), p(uc, vc, ud, vd), p(ud, vd, ua, va), p(ua, va, uc, vc), p(ub, vb, ud, vd))) / 3;
  }
  /** Écart max |.| d'un triangle. */
  function tri(ax, az, ha, bx, bz, hb, cx, cz, hc) {
    st.up = st.dn = 0;
    seg(ax, az, ha, bx, bz, hb); seg(bx, bz, hb, cx, cz, hc); seg(cx, cz, hc, ax, az, ha); nodes(ax, az, ha, bx, bz, hb, cx, cz, hc);
    return cost();
  }
  /** Écart max |.| d'un quad A B C D (en boucle ; AB et CD en travers) avec la meilleure des deux diagonales (st.diag : 0 = A–C, 1 = B–D). */
  function quad(ax, az, ha, bx, bz, hb, cx, cz, hc, dx, dz, hd) {
    st.up = st.dn = 0;
    seg(ax, az, ha, bx, bz, hb); seg(cx, cz, hc, dx, dz, hd);
    st.lat = cost();
    seg(bx, bz, hb, cx, cz, hc); seg(dx, dz, hd, ax, az, ha);
    const u = st.up, d = st.dn;
    seg(ax, az, ha, cx, cz, hc); nodes(ax, az, ha, bx, bz, hb, cx, cz, hc); nodes(ax, az, ha, cx, cz, hc, dx, dz, hd);
    const u1 = st.up, d1 = st.dn, e1 = cost();
    st.up = u; st.dn = d;
    seg(bx, bz, hb, dx, dz, hd); nodes(ax, az, ha, bx, bz, hb, dx, dz, hd); nodes(bx, bz, hb, cx, cz, hc, dx, dz, hd);
    const e2 = cost();
    if (e2 < e1 - 1e-6) { st.diag = 1; return e2; }
    st.up = u1; st.dn = d1; st.diag = 0; return e1;
  }
  /**
   * Plan de découpe d'une bande (chaussée, trottoir, plateforme) qui longe une polyligne. segs : morceaux linéaires, par
   * morceau a, b puis le cadre (x, z, nx, nz) en a et en b : entre deux sommets, point d'axe et normale d'onglet sont
   * linéaires en s, donc chaque ligne en long (décalage OFF[j], croissants) est un segment de droite. linesFor(k) : les
   * lignes pour k parts en travers (k de kMin à kMax).
   *  1. Profil de chaque ligne : le relief bilinéaire y est QUADRATIQUE entre deux croisements des lignes de la grille.
   *     Candidats de coupe = bouts des morceaux et croisements de toutes les lignes ; relief lu une fois aux candidats et
   *     aux milieux (parabole exacte par morceau). Le contrôle d'une corde ne relit plus le relief.
   *  2. Coupes gloutonnes : depuis une coupe, le candidat le plus lointain (pas doublés puis dichotomie) dont la corde
   *     tient, sur CHAQUE ligne, l'écart haut tU et bas tU / w (TOL_TIGHT symétrique là où tightAt).
   *  3. Contrôle exact de chaque quad retenu (arêtes en travers, diagonale, nœuds de la grille dedans ; arêtes en long
   *     après une coupe ajoutée) : diagonale A–C si elle tient, sinon B–D ; sinon coupe au milieu (≥ 2·minLen).
   *     Un écart EN TRAVERS au-delà de tU (hors plage serrée) relance avec plus de parts.
   * Retourne { K : coupes (bouts compris), dg : diagonale par (tranche i, part g) (0 : bas en K[i] – haut en K[i+1]),
   * tw : quad tordu par (tranche, part) (virage serré, lignes croisées : pas de surface du plan, relief exact), hs / he :
   * sommets (x, z, relief) des lignes au début / à la fin de chaque tranche (3·m par tranche), OFF, k, lat : pire écart
   * en travers }.
   */
  let PB = new Float64Array(64);
  const grow = (a, n) => (a.length >= n ? a : new Float64Array(Math.max(n, a.length * 2)));
  let LO = new Float64Array(16), HI = new Float64Array(16), LOt = new Float64Array(16), HIt = new Float64Array(16);
  let HV = new Float64Array(256), HM = new Float64Array(256), CA = new Float64Array(256), PA = new Float64Array(64), LA = new Float64Array(32), LB = new Float64Array(32), BT = new Uint8Array(32), TW = new Uint8Array(32);
  /**
   * Plan d'une bande en PLANS PARTIELS consécutifs { K, dg, tw, OFF, hs, he, k } (subs) : le nombre de parts en travers
   * n'est plus le même sur toute la bande. Plan à kMin parts d'abord ; seules les tranches dont l'écart EN TRAVERS dépasse
   * tU (bouts de tranche gardés à tU / 2 près : voir plus bas) sont replanifiées avec plus de parts, par plages (une
   * plage qui couvre l'essentiel de la bande : toute la bande, comme avant). Au raccord de deux plans partiels, l'arête
   * commune est celle du plan grossier : les sommets du plan fin sur cette arête sont posés SUR elle (sommets épinglés,
   * pas de fente en T) et le contrôle exact de ses tranches en tient compte. Une avenue large ne prend plus 8 parts sur
   * toute sa longueur pour un seul pli de la grille.
   */
  function plan(segs, linesFor, kMin, kMax, tU, w, tightAt, minLen = 0.5) {
    const subs = [];
    planSubs(segs, linesFor, kMin, kMax, tU, w, tightAt, minLen, null, null, subs, 0);
    let k = 0;
    for (const p of subs) { if (p.k > k) k = p.k; p.l0 = p.l1 = p.li = null; }
    return { subs, k };
  }
  /** Bornes [s0, s1] d'une liste de morceaux (format de plan) restreinte (cadres interpolés aux nouveaux bouts). */
  function restrictSegs(S, s0, s1) {
    const out = [];
    for (let q = 0; q < S.length; q += 10) {
      const a = S[q], b = S[q + 1], u = Math.max(a, s0), v = Math.min(b, s1); if (!(v - u > 1e-5)) continue;
      if (u === a && v === b) { for (let j = 0; j < 10; j++) out.push(S[q + j]); continue; }
      const fr = (t, j) => S[q + 2 + j] + (S[q + 6 + j] - S[q + 2 + j]) * ((t - a) / (b - a));
      out.push(u, v, fr(u, 0), fr(u, 1), fr(u, 2), fr(u, 3), fr(v, 0), fr(v, 1), fr(v, 2), fr(v, 3));
    }
    return out;
  }
  /** Tranches iA..iB - 1 du plan P (mêmes lignes). */
  function cutPlan(P, iA, iB) {
    const m = P.OFF.length, G = m - 1;
    return { K: P.K.slice(iA, iB + 1), dg: P.dg.slice(iA * G, iB * G), tw: P.tw.slice(iA * G, iB * G), OFF: P.OFF, hs: P.hs.slice(3 * m * iA, 3 * m * iB), he: P.he.slice(3 * m * iA, 3 * m * iB), k: P.k, lat: P.lat };
  }
  /** Arête en travers du plan P (début de la tranche i si end = 0, fin sinon) : { OFF, h } (épinglage d'un plan plus fin). */
  function edgeOf(P, i, end) { const m = P.OFF.length, H = end ? P.he : P.hs, h = new Float64Array(m); for (let j = 0; j < m; j++) h[j] = H[3 * (i * m + j) + 2]; return { OFF: P.OFF, h }; }
  function planSubs(segs, linesFor, k, kMax, tU, w, tightAt, minLen, pin0, pin1, out, depth) {
    for (let guard = 0; guard < 12; guard++) {
      const OFF = linesFor(k);
      kPin0 = pin0; kPin1 = pin1; kPinS0 = segs[0]; kPinS1 = segs[segs.length - 9]; segFree = !!(pin0 || pin1);
      const res = planK(segs, OFF, tU, w, tightAt, minLen, k >= kMax);
      kPin0 = kPin1 = null; segFree = false;
      res.k = k;
      if (res.lat <= tU || k >= kMax) { out.push(res); return; }
      const NI = res.K.length - 1, L0 = res.l0, L1 = res.l1, LI = res.li, K = res.K;
      // plages de tranches trop tordues en travers, étendues tant que leur arête de bout dépasse tU / 2 (sommets épinglés
      // à moins de tU / 2 du relief), réunies si moins de 2 tranches ou 8 m les séparent
      const runs = [];
      for (let i = 0; i < NI; i++) {
        if (Math.max(L0[i], L1[i], LI[i]) <= tU) continue;
        let a = i, b = i; while (b + 1 < NI && Math.max(L0[b + 1], L1[b + 1], LI[b + 1]) > tU) b++;
        while (a > 0 && L0[a] > tU * 0.5) a--;
        while (b < NI - 1 && L1[b] > tU * 0.5) b++;
        const last = runs[runs.length - 1];
        if (last && (a - last[1] <= 2 || K[a] - K[last[1] + 1] < 8)) last[1] = Math.max(last[1], b); else runs.push([a, b]);
        i = b;
      }
      let bad = 0, lat = 0; for (const [a, b] of runs) { bad += K[b + 1] - K[a]; for (let i = a; i <= b; i++) lat = Math.max(lat, L0[i], L1[i], LI[i]); }
      // écart en travers ~ proportionnel à la largeur d'une part (pli de la grille au milieu)
      const k2 = Math.min(kMax, Math.max(k + 1, Math.ceil((k * lat) / tU)));
      if (depth >= 3 || bad > 0.6 * (K[NI] - K[0])) { k = Math.min(kMax, Math.max(k + 1, Math.ceil((k * res.lat) / tU))); continue; }
      let i = 0;
      for (const [a, b] of runs) {
        if (a > i) out.push(cutPlan(res, i, a));
        const p0 = a > 0 || pin0 ? edgeOf(res, a, 0) : null, p1 = b < NI - 1 || pin1 ? edgeOf(res, b, 1) : null;
        planSubs(restrictSegs(segs, K[a], K[b + 1]), linesFor, k2, kMax, tU, w, tightAt, minLen, p0, p1, out, depth + 1);
        i = b + 1;
      }
      if (i < NI) out.push(cutPlan(res, i, NI));
      return;
    }
  }
  // état du plan en cours (planK) et du morceau de polyligne en cours : fonctions sans fermetures recréées
  let kOFF = null, kM = 0, kG = 0, kK = null, kDg = null, kTw = null, kHs = null, kHe = null, kLat = 0, kTU = 0, kW = 1, kTight = null, kMin = 0.5, kNoLat = false, kL0 = null, kL1 = null, kLI = null;
  // arêtes épinglées (bouts de la plage replanifiée) : { OFF, h } du plan grossier voisin, aux abscisses kPinS0 / kPinS1
  let kPin0 = null, kPin1 = null, kPinS0 = 0, kPinS1 = 0;
  // sommets sur le relief exact (les sommets « libres » à ±tolérance du relief ne retiraient que 2,5 % des triangles et
  // doublaient la part de la surface à la limite de la tolérance) ; seules les arêtes épinglées d'un plan partiel n'y
  // sont pas. SH : hauteurs du début de la tranche en cours, BH : celles de la coupe retenue, FT : hauteurs imposées au
  // bout du tronçon (relief ou arête épinglée), kSetH : hauteurs posées par fillK.
  let SH = new Float64Array(16), BH = new Float64Array(16), FT = new Float64Array(16), CH = new Float64Array(16), kSetH = null, fFin = -1;
  const pinH = (pin, o) => { const O = pin.OFF, n = O.length; let g = 0; while (g < n - 2 && o > O[g + 1]) g++; const t = (o - O[g]) / (O[g + 1] - O[g] || 1); return pin.h[g] + (pin.h[g + 1] - pin.h[g]) * t; };
  const SPP = [], SPL = []; let kSP = 0;
  let qA = 0, qL = 1, qXa = 0, qZa = 0, qNxa = 0, qNza = 0, qDxs = 0, qDzs = 0, qDnx = 0, qDnz = 0, qN = 0, qC = null;
  // relief exact des lignes à l'abscisse s du morceau, écarts en travers de chaque part
  function fillK(s, P, Lt) {
    const m = kM, G = kG, OFF = kOFF, t = (s - qA) / qL, x = qXa + qDxs * t, z = qZa + qDzs * t, nx = qNxa + qDnx * t, nz = qNza + qDnz * t;
    for (let j = 0; j < m; j++) { const px = x + nx * OFF[j], pz = z + nz * OFF[j]; P[3 * j] = px; P[3 * j + 1] = pz; P[3 * j + 2] = H((px - X0) * I, (pz - Z0) * I); }
    const pin = kPin0 && s === kPinS0 ? kPin0 : kPin1 && s === kPinS1 ? kPin1 : null;
    if (pin) for (let j = 0; j < m; j++) P[3 * j + 2] = pinH(pin, OFF[j]);
    else if (kSetH) for (let j = 0; j < m; j++) P[3 * j + 2] = kSetH[j];
    kSetH = null;
    // (écart en travers : seulement s'il peut encore relancer avec plus de parts)
    if (!kNoLat) for (let g = 0, k3 = 0; g < G; g++, k3 += 3) { st.up = st.dn = 0; seg(P[k3], P[k3 + 1], P[k3 + 2], P[k3 + 3], P[k3 + 4], P[k3 + 5]); Lt[2 * g] = st.up; Lt[2 * g + 1] = st.dn; }
    else for (let g = 0; g < 2 * G; g++) Lt[g] = 0;
  }
  // contrôle exact d'une tranche [sa, sb] (bouts déjà remplis dans P0/L0 et P1/L1) ; lines : arêtes en long aussi
  function checkK(sa, sb, P0, L0, P1, L1, lines, depth) {
    const m = kM, G = kG, w = kW, tol = kTight && kTight(sa, sb) ? TOL_TIGHT : kTU, tight = tol < kTU;
    st.w = tight ? 1 : w;
    let worst = 0, latC = 0;
    for (let g = 0, k3 = 0; g < G; g++, k3 += 3) {
      const ax = P0[k3], az = P0[k3 + 1], ha = P0[k3 + 2], bx = P0[k3 + 3], bz = P0[k3 + 4], hb = P0[k3 + 5];
      const dx = P1[k3], dz = P1[k3 + 1], hd = P1[k3 + 2], cx = P1[k3 + 3], cz = P1[k3 + 4], hc = P1[k3 + 5];
      const lu = Math.max(L0[2 * g], L1[2 * g]), ld = Math.min(L0[2 * g + 1], L1[2 * g + 1]);
      const lc = Math.max(lu, -ld * w); if (lc > latC) latC = lc;
      // quad dans une seule maille et assez plat : diagonale A–C acceptée sans contrôle exact (il tiendrait aussi)
      // (sommets libres : la borne s'applique au plan par les sommets exacts ; l'écart des sommets s'y ajoute)
      let bnd = cellBound(ax, az, bx, bz, cx, cz, dx, dz);
      if (segFree && bnd < Infinity) {
        const ea = ha - H((ax - X0) * I, (az - Z0) * I), eb = hb - H((bx - X0) * I, (bz - Z0) * I), ec = hc - H((cx - X0) * I, (cz - Z0) * I), ed = hd - H((dx - X0) * I, (dz - Z0) * I);
        bnd += Math.max(Math.abs(ea), Math.abs(eb), Math.abs(ec), Math.abs(ed));
      }
      if (bnd * (tight ? 1 : Math.max(1, w)) <= tol) {
        BT[g] = 0; if (bnd > worst) worst = bnd;
        const t1 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax), t2 = (dx - ax) * (cz - az) - (dz - az) * (cx - ax);
        TW[g] = t1 * t2 >= 0 ? 1 : 0;
        continue;
      }
      st.up = st.dn = 0;
      if (lines) { seg(ax, az, ha, dx, dz, hd); seg(bx, bz, hb, cx, cz, hc); }
      const u = st.up, d = st.dn;
      // diagonale 0 : A (bas, sa) – C (haut, sb)
      seg(ax, az, ha, cx, cz, hc); nodes(ax, az, ha, bx, bz, hb, cx, cz, hc); nodes(ax, az, ha, cx, cz, hc, dx, dz, hd);
      let e = cost(), bit = 0;
      if (e > tol) {
        st.up = u; st.dn = d;
        seg(bx, bz, hb, dx, dz, hd); nodes(ax, az, ha, bx, bz, hb, dx, dz, hd); nodes(bx, bz, hb, cx, cz, hc, dx, dz, hd);
        const e2 = cost(); if (e2 < e) { e = e2; bit = 1; }
      }
      BT[g] = bit; if (e > worst) worst = e;
      // quad tordu (onglet d'un virage serré : lignes croisées) : les deux autres sommets du même côté de la diagonale
      const t1 = bit ? (cx - bx) * (dz - bz) - (cz - bz) * (dx - bx) : (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
      const t2 = bit ? (ax - bx) * (dz - bz) - (az - bz) * (dx - bx) : (dx - ax) * (cz - az) - (dz - az) * (cx - ax);
      TW[g] = t1 * t2 >= 0 ? 1 : 0;
    }
    // (écart en travers compté aussi sur les plages serrées : contre tU, sinon une chaussée en dévers sur une marche du
    // relief s'enfonçait de 17 cm, Chevalier-de-la-Barre)
    if (latC > kLat) kLat = latC;
    if (worst > tol && depth < 6 && sb - sa > 2 * kMin) {
      // parties égales : l'écart d'une facette plane au relief courbe croît comme le carré de sa longueur, d'où
      // ~sqrt(worst / tol) parties d'emblée (au lieu de moitiés successives, chacune recontrôlée)
      const np = Math.max(2, Math.min(8, Math.ceil(Math.sqrt(worst / tol) * 1.05), Math.floor((sb - sa) / kMin)));
      // (tampons en pile : la récursion rend ce qu'elle prend)
      let Pp = P0, Lp = L0; const base = kSP;
      for (let q = 1; q <= np; q++) {
        let Pq = P1, Lq = L1, sq = sb;
        if (q < np) {
          sq = sa + ((sb - sa) * q) / np;
          if (kSP >= SPP.length) { SPP.push(new Float64Array(3 * m)); SPL.push(new Float64Array(2 * G)); }
          if (SPP[kSP].length < 3 * m) { SPP[kSP] = new Float64Array(3 * m); SPL[kSP] = new Float64Array(2 * G); }
          Pq = SPP[kSP]; Lq = SPL[kSP]; kSP++;
          fillK(sq, Pq, Lq);
        }
        checkK(q === 1 ? sa : sa + ((sb - sa) * (q - 1)) / np, sq, Pp, Lp, Pq, Lq, true, depth + 1);
        Pp = Pq; Lp = Lq;
      }
      kSP = base;
      return;
    }
    kK.push(sb); for (let g = 0; g < G; g++) { kDg.push(BT[g]); kTw.push(TW[g]); }
    let e0 = 0, e1 = 0; for (let g = 0; g < G; g++) { e0 = Math.max(e0, L0[2 * g], -L0[2 * g + 1] * w); e1 = Math.max(e1, L1[2 * g], -L1[2 * g + 1] * w); }
    kL0.push(e0); kL1.push(e1);
    // tranche gardée au-delà de tU (trop courte pour d'autres coupes en long : nœud ou pli de la grille DANS le quad, loin
    // de ses sommets ; jusqu'à 2,6 cm sur la chaussée à Paris, 13 cm à Toulouse le long d'une ligne de la grille) : écart
    // compté comme écart en travers (kLI), la tranche est replanifiée avec plus de parts (quads plus étroits)
    const li = worst > kTU ? worst : 0; kLI.push(li); if (li > kLat) kLat = li;
    for (let j = 0; j < 3 * m; j++) { kHs.push(P0[j]); kHe.push(P1[j]); }
  }
  // cône des pentes admissibles (par ligne) des cordes issues du candidat i0 : chaque point du profil (candidats, et
  // quart, milieu, trois quarts de chaque morceau, lus sur sa parabole exacte) borne la pente de la corde ; une corde
  // vers i1 tient si sa pente est dans le cône des points d'avant i1. Balayage unique, O(n·m) ; cône serré en
  // parallèle sur les plages kTight (il est inclus dans l'autre : fin du balayage quand l'autre est vide).
  let fI0 = 0, fTD = 0, fTl = false;
  // borne le cône de la ligne j par le point v du profil (inv = 1 / (t - t0)) ; faux si le cône est vide
  function addK(j, inv, v) {
    const h0 = SH[j], tU = kTU, T = TOL_TIGHT;
    let q = (v - fTD - h0) * inv; if (q > LO[j]) LO[j] = q;
    q = (v + tU - h0) * inv; if (q < HI[j]) HI[j] = q;
    if (fTl) { q = (v - T - h0) * inv; if (q > LOt[j]) LOt[j] = q; q = (v + T - h0) * inv; if (q < HIt[j]) HIt[j] = q; }
    return LO[j] <= HI[j];
  }
  // borne EXACTE du cône par l'intérieur d'un morceau du profil (parabole e(u) = e0 + (Bq + A·u)·u, u dans ]0, 1[, à la
  // distance al + d·u du départ) : extremum de g(u) = (e(u) + c) / (al + d·u), aux racines de A·d·u² + 2·A·al·u + Bq·al - d·c
  function bndP(A, Bq, e0, c, al, d, hi, ARR, j) {
    const a2 = A * d, b2 = 2 * A * al, c2 = Bq * al - d * (e0 + c);
    // départ sur le bord de la tolérance (sommet libre) : la pente de départ du profil borne aussi la corde
    if (al < 1e-12 && Math.abs(e0 + c) < 1e-9) { const g = Bq / d; if (hi ? g < ARR[j] : g > ARR[j]) ARR[j] = g; }
    let r1 = NaN, r2 = NaN;
    if (Math.abs(a2) < 1e-14) { if (Math.abs(b2) > 1e-14) r1 = -c2 / b2; }
    else { const D = b2 * b2 - 4 * a2 * c2; if (D >= 0) { const q = -0.5 * (b2 + (b2 >= 0 ? 1 : -1) * Math.sqrt(D)); r1 = q / a2; if (q !== 0) r2 = c2 / q; } }
    // (les deux racines, sans tableau)
    for (let w = 0; w < 2; w++) {
      const u = w ? r2 : r1;
      if (!(u > 0 && u < 1)) continue;
      const den = al + d * u; if (!(den > 1e-12)) continue;
      const g = (e0 + (Bq + A * u) * u + c) / den;
      if (hi ? g < ARR[j] : g > ARR[j]) ARR[j] = g;
    }
  }
  // (profil convexe, A > 0 : sous sa corde, seule la borne haute du cône peut se resserrer à l'intérieur du morceau ;
  // concave : seule la basse. De l'autre côté, la borne intérieure est au moins celle d'un bout, déjà posée : même cône)
  function addP(j, e0, em, e1, al, d) {
    const A = 2 * (e0 + e1) - 4 * em, Bq = 4 * em - 3 * e0 - e1, h0 = SH[j];
    if (A > 0) { bndP(A, Bq, e0, kTU - h0, al, d, true, HI, j); if (fTl) bndP(A, Bq, e0, TOL_TIGHT - h0, al, d, true, HIt, j); }
    else if (A < 0) { bndP(A, Bq, e0, -fTD - h0, al, d, false, LO, j); if (fTl) bndP(A, Bq, e0, -TOL_TIGHT - h0, al, d, false, LOt, j); }
    return LO[j] <= HI[j];
  }
  function farK(i0, sa) {
    const C = qC, n = qN, m = kM, t0 = C[i0];
    fI0 = i0; fTD = kTU / kW; fTl = !!kTight;
    for (let j = 0; j < m; j++) { LO[j] = LOt[j] = -Infinity; HI[j] = HIt[j] = Infinity; }
    let best = i0;
    for (let p = i0; p < n - 1; p++) {
      const ta = C[p], tb = C[p + 1], d = tb - ta;
      const ib = 1 / (tb - t0), al = ta - t0;
      let alive = true;
      for (let j = 0; j < m && alive; j++) alive = addP(j, HV[j * n + p], HM[j * n + p], HV[j * n + p + 1], al, d);
      if (!alive) break;
      const tight = fTl && kTight(sa, qA + tb * qL), L0 = tight ? LOt : LO, H0 = tight ? HIt : HI;
      let ok = true;
      if (p + 1 === fFin) {
        // bout du tronçon : hauteurs imposées
        for (let j = 0; j < m && ok; j++) { const sl = (FT[j] - SH[j]) * ib; ok = sl >= L0[j] && sl <= H0[j]; }
        if (ok) for (let j = 0; j < m; j++) BH[j] = FT[j];
      } else {
        // sommet sur le relief : la corde tient si sa pente est dans le cône
        for (let j = 0; j < m && ok; j++) { const sl = (HV[j * n + p + 1] - SH[j]) * ib; ok = sl >= L0[j] && sl <= H0[j]; }
        if (ok) for (let j = 0; j < m; j++) BH[j] = HV[j * n + p + 1];
      }
      if (ok) best = p + 1;
      for (let j = 0; j < m && alive; j++) alive = addK(j, ib, HV[j * n + p + 1]);
      if (!alive) break;
    }
    return best;
  }
  function planK(segs, OFF, tU, w, tightAt, minLen, noLat = false) {
    const m = OFF.length, G = m - 1;
    kOFF = OFF; kM = m; kG = G; kK = []; kDg = []; kTw = []; kHs = []; kHe = []; kL0 = []; kL1 = []; kLI = []; kLat = 0; kTU = tU; kW = w; kTight = tightAt; kMin = minLen; kNoLat = noLat;
    PA = grow(PA, 3 * m); PB = grow(PB, 3 * m); SH = grow(SH, m); BH = grow(BH, m); FT = grow(FT, m); CH = grow(CH, m);
    let qLast = -1; for (let q = 0; q < segs.length; q += 10) if (segs[q + 1] - segs[q] > 1e-6) qLast = q;
    // morceau suivi d'un morceau qui ne le prolonge pas exactement (même abscisse, même cadre) : bout exact aussi
    const contAfter = (q) => {
      let r = q + 10; while (r < segs.length && !(segs[r + 1] - segs[r] > 1e-6)) r += 10;
      if (r >= segs.length) return false;
      if (Math.abs(segs[r] - segs[q + 1]) > 1e-9) return false;
      for (let k = 0; k < 4; k++) if (Math.abs(segs[r + 2 + k] - segs[q + 6 + k]) > 1e-7) return false;
      return true;
    };
    let carry = false; LO = grow(LO, m); HI = grow(HI, m); LOt = grow(LOt, m); HIt = grow(HIt, m); LA = grow(LA, 2 * G); LB = grow(LB, 2 * G); if (BT.length < G) { BT = new Uint8Array(2 * G); TW = new Uint8Array(2 * G); }
    for (let q = 0; q < segs.length; q += 10) {
      const a = segs[q], b = segs[q + 1], L = b - a;
      if (!(L > 1e-6)) continue;
      const xa = segs[q + 2], za = segs[q + 3], nxa = segs[q + 4], nza = segs[q + 5];
      const dxs = segs[q + 6] - xa, dzs = segs[q + 7] - za, dnx = segs[q + 8] - nxa, dnz = segs[q + 9] - nza;
      qA = a; qL = L; qXa = xa; qZa = za; qNxa = nxa; qNza = nza; qDxs = dxs; qDzs = dzs; qDnx = dnx; qDnz = dnz;
      if (!kK.length) kK.push(a);
      else if (carry) { for (let j = 0; j < m; j++) CH[j] = PA[3 * j + 2]; kSetH = CH; } // suite de la polyligne : mêmes sommets
      fillK(a, PA, LA);
      // candidats (t dans [0, 1]) : croisements des lignes de la grille par chaque ligne en long
      let n = 2; CA[0] = 0; CA[1] = 1;
      for (let j = 0; j < m; j++) {
        const o = OFF[j];
        for (let ax = 0; ax < 2; ax++) {
          const u0 = ax ? (za + nza * o - Z0) * I : (xa + nxa * o - X0) * I, u1 = ax ? (za + dzs + (nza + dnz) * o - Z0) * I : (xa + dxs + (nxa + dnx) * o - X0) * I;
          if (u0 === u1) continue;
          const lo = Math.min(u0, u1), hi = Math.max(u0, u1), inv = 1 / (u1 - u0);
          for (let i = Math.floor(lo) + 1; i < hi; i++) { if (n >= CA.length) { const c = new Float64Array(CA.length * 2); c.set(CA); CA = c; } CA[n++] = (i - u0) * inv; }
        }
      }
      // tri par insertion (peu de candidats, déjà triés ligne par ligne) : ni sous-tableau ni tri natif par morceau
      const C = CA;
      for (let i = 1; i < n; i++) { const v = C[i]; let j = i - 1; while (j >= 0 && C[j] > v) { C[j + 1] = C[j]; j--; } C[j + 1] = v; }
      // fusion des candidats à moins de 5 cm (le dernier reste 1)
      const dt = 0.002 / L; let nn = 1;
      for (let i = 1; i < n; i++) { if (C[i] - C[nn - 1] >= dt) C[nn++] = C[i]; else if (C[i] === 1) C[nn - 1] = 1; }
      if (nn < 2 || C[nn - 1] !== 1) { C[0] = 0; C[1] = 1; nn = 2; }
      n = nn; qN = n; qC = C;
      // relief aux candidats et aux milieux, ligne par ligne
      HV = grow(HV, m * n); HM = grow(HM, m * n);
      for (let j = 0; j < m; j++) {
        const o = OFF[j], x0 = xa + nxa * o, z0 = za + nza * o, dx = dxs + dnx * o, dz = dzs + dnz * o;
        for (let i = 0; i < n; i++) {
          const t = C[i]; HV[j * n + i] = H((x0 + dx * t - X0) * I, (z0 + dz * t - Z0) * I);
          if (i + 1 < n) { const tm = (t + C[i + 1]) * 0.5; HM[j * n + i] = H((x0 + dx * tm - X0) * I, (z0 + dz * tm - Z0) * I); }
        }
      }
      // bout du tronçon (dernier morceau) : sommets sur le relief, ou sur l'arête épinglée
      carry = q !== qLast && contAfter(q);
      fFin = carry ? -1 : n - 1;
      if (fFin >= 0) for (let j = 0; j < m; j++) FT[j] = kPin1 && q === qLast ? pinH(kPin1, OFF[j]) : HV[j * n + n - 1];
      let i0 = 0;
      while (i0 < n - 1) {
        const sa = a + C[i0] * L;
        for (let j = 0; j < m; j++) SH[j] = PA[3 * j + 2];
        let good = farK(i0, sa);
        // même un seul morceau ne tient pas (parabole d'une maille tordue, en biais) : contrôle des arêtes en long aussi,
        // coupé au milieu au besoin
        const forced = good === i0; if (forced) { good = i0 + 1; for (let j = 0; j < m; j++) BH[j] = good === fFin ? FT[j] : HV[j * n + good]; }
        const sb = good === n - 1 ? b : a + C[good] * L;
        // morceau seul trop courbe (relief raide, plage serrée) : parties égales d'emblée, d'après la courbure exacte des
        // lignes (parabole : écart de la corde = |A|·f²/4 sur une fraction f), au lieu de moitiés successives
        let ns = 1;
        if (forced) {
          let Am = 0;
          for (let j = 0; j < m; j++) { const A = Math.abs(2 * (HV[j * n + i0] + HV[j * n + i0 + 1]) - 4 * HM[j * n + i0]); if (A > Am) Am = A; }
          const tl = kTight && kTight(sa, sb) ? TOL_TIGHT : Math.min(tU, tU / w);
          if (Am > 4 * tl) ns = Math.min(Math.ceil(Math.sqrt(Am / tl) * 0.5 / 0.9), Math.max(1, Math.floor((sb - sa) / minLen)), 64);
        }
        for (let q = 1; q <= ns; q++) {
          const s0 = q === 1 ? sa : sa + ((sb - sa) * (q - 1)) / ns, s1 = q === ns ? sb : sa + ((sb - sa) * q) / ns;
          if (q === ns) kSetH = BH;
          fillK(s1, PB, LB);
          checkK(s0, s1, PA, LA, PB, LB, forced, 0);
          // la fin devient le début de la tranche suivante
          const tp = PA; PA = PB; PB = tp; const tl = LA; LA = LB; LB = tl;
        }
        i0 = good;
      }
    }
    const res = { K: kK, dg: kDg, tw: kTw, OFF, lat: kLat, hs: kHs, he: kHe, l0: kL0, l1: kL1, li: kLI };
    kK = kDg = kTw = kHs = kHe = kL0 = kL1 = kLI = null; kOFF = null; kTight = null;
    return res;
  }
  /**
   * Disque (centre, rayon R) en grille polaire : N secteurs (N0 ou 2·N0), nr anneaux égaux ; la plus légère qui tient tol.
   * Retourne { N, nr, diag } (diag[j·N + i] : diagonale du quad du secteur i, anneau j ≥ 1).
   */
  const discMemo = new Map();
  function disc(cx, cz, R, N0, tol) {
    // (places fixes : même résultat à chaque reconstruction de la tuile)
    const key = cx + ',' + cz + ',' + R + ',' + N0 + ',' + tol, got = discMemo.get(key);
    if (got !== undefined) return got;
    const res = discSearch(cx, cz, R, N0, tol); discMemo.set(key, res); return res;
  }
  function discSearch(cx, cz, R, N0, tol) {
    st.w = 1;
    const combos = [];
    for (const N of [N0, 2 * N0]) for (const nr of [1, 2, 3, 4, 6, 8, 12, 16, 24]) combos.push([N * (2 * nr - 1), N, nr]);
    combos.sort((p, q) => p[0] - q[0]);
    const hc = h(cx, cz);
    for (let c = 0; c < combos.length; c++) {
      const [, N, nr] = combos[c], last = c === combos.length - 1, diag = new Uint8Array(N * nr);
      const px = (r, i) => cx + Math.cos((i / N) * Math.PI * 2) * r, pz = (r, i) => cz + Math.sin((i / N) * Math.PI * 2) * r;
      let ok = true;
      // anneaux de l'extérieur vers le centre : les grands quads du bord échouent les premiers (rejet rapide)
      for (let j = nr - 1; j >= 0 && (ok || last); j--) {
        const r0 = (R * j) / nr, r1 = (R * (j + 1)) / nr;
        for (let i = 0; i < N && (ok || last); i++) {
          const ax = px(r1, i), az = pz(r1, i), bx = px(r1, i + 1), bz = pz(r1, i + 1);
          let e;
          // (facette dans une seule maille, sous la tolérance d'après la borne : ni contrôle exact ni choix de diagonale)
          if (j === 0) { e = cellBound(cx, cz, ax, az, bx, bz, bx, bz); if (e > tol) e = tri(cx, cz, hc, ax, az, h(ax, az), bx, bz, h(bx, bz)); }
          else {
            const dx = px(r0, i), dz = pz(r0, i), qx = px(r0, i + 1), qz = pz(r0, i + 1);
            e = cellBound(dx, dz, ax, az, bx, bz, qx, qz);
            if (e > tol) { e = quad(dx, dz, h(dx, dz), ax, az, h(ax, az), bx, bz, h(bx, bz), qx, qz, h(qx, qz)); diag[j * N + i] = st.diag; }
          }
          if (e > tol) ok = false;
        }
      }
      if (ok || last) return { N, nr, diag };
    }
    return null;
  }
  /** Borne rapide (Infinity : inconnue) de l'écart du triangle a b c (sommets sur le relief), voir cellBound. */
  const triBound = (ax, az, bx, bz, cx, cz) => cellBound(ax, az, bx, bz, cx, cz, cx, cz);
  return { st, seg, tri, triBound, quad, plan, disc, cell: C };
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
  const pa = { _k: 0 }, pb = { _k: 0 }, pc = { _k: 0 }, pd = { _k: 0 }, c0 = { _k: 0 }, c1 = { _k: 0 }, pm = { _k: 0 }, pm2 = { _k: 0 };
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
  const DRP = createDrape(G_OF(ctx, heightmap), baseHeightAt);
  let B = null; // constructeur de la tuile en cours
  /** Point décalé de off depuis le point d'axe c (rempli par PT à off = 0) : même calcul, au bit près, que PT(r, s, off). */
  const offPt = (c, off, o) => { o.x = c.x + c.nx * off; o.z = c.z + c.nz * off; o.e = c.e; o.dx = c.dx; o.dz = c.dz; o.k = c.k; o.nx = c.nx; o.nz = c.nz; return o; };
  // Peinture, bandes cyclables, passages piétons : hauteur HÉRITÉE du plan de la chaussée au lieu du relief vrai sous
  // chaque trait. La chaussée est un seul quad en travers : sur la heightmap (Toulouse) le relief vrai passe au-dessus
  // ou au-dessous de ce plan de plusieurs centimètres, et la peinture s'enfonçait sous le bitume ou s'en approchait à
  // moins de 4 mm (scintillement). ROADQ enregistre les quads de chaussée du tronçon (s0, s1, hauteurs des 4 coins) ;
  // paintRibbon pose la peinture sur ces mêmes plans (mêmes coupures en long, même diagonale), décalée de yOff.
  let INH = 0, REC = null, ROADQ = null, ROADP = null, RSUB = -1;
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
    // relief en grille, tronçon au sol préparé (drapeFor) : plan de la bande en cours, voir drapeRibbon
    if (DR && DR.K && DR.r === r && !INH && s0 >= DR.K[0] - 1e-6 && s1 <= DR.K[DR.K.length - 1] + 1e-6) {
      // plans partiels consécutifs (DRP.plan) : chacun sa portion du ruban
      const save = DR, SB = save.subs;
      for (let q = 0; q < SB.length; q++) {
        const P = SB[q], a = Math.max(s0, P.K[0]), b = Math.min(s1, P.K[P.K.length - 1]);
        if (SB.length > 1 && b - a < 1e-3) continue;
        DR = P; RSUB = q; drapeRibbon(r, a, b, vary, s0, s1, offA1, offB1, yA, yB, offA, offB, layer, bias, col, mode, period);
      }
      DR = save; RSUB = -1; return;
    }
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
    // route dénivelée au ras du sol sur relief : le quad pris entre les deux bords de la chaussée passait sous le relief
    // bombé en travers (jusqu'à 13 cm au milieu d'une 2×2 voies), chaussée et marquages cachés sous le maillage du sol
    // (Toulouse) : coupé en travers (≤ 4 parts) tant que le relief dépasse la corde de plus de 1 cm au milieu
    const cross = !!lvl && hill && !INH;
    // raccord arrière d'un trottoir hors plan de bande (route dénivelée au ras du sol, Toulouse) : bord extérieur au relief
    // EXACT + Y_RAC (le plan du tablier, incliné vers l'axe, le laissait jusqu'à 9 cm sous le relief côté amont) et corde
    // tenue par racEnd, comme dans drapeRibbon (racMode 1) ; rampe en remblai jusqu'à 1,5 m : bord extérieur relevé au
    // relief + Y_RAC s'il passait dessous (-28 cm en dévers) (racMode 2) ; tranchée, ouvrage : inchangé (0)
    const rac = RAC && !!DRP && !inh;
    const racMode = (a, b) => { const ea = PT(r, a + 1e-4, 0, pm).e, eb = PT(r, b - 1e-4, 0, pm).e; return Math.abs(ea) < 0.25 && Math.abs(eb) < 0.25 ? 1 : Math.min(ea, eb) > -0.25 && Math.max(ea, eb) < 1.5 ? 2 : 0; };
    const racOn = (a, b) => racMode(a, b) === 1;
    const lvlWalk = !!lvl && !!DRP && !inh;
    const quad = (a, b, f0 = 0, f1 = 1, depth = 0) => {
      const ex = rac && f1 === 1 ? racMode(a, b) : 0;
      // léger recul pour rester dans le bon segment (cadres d'onglet)
      const sa = a + 1e-4, sb = b - 1e-4;
      PT(r, sa, 0, c0); PT(r, sb, 0, c1);
      const oa0 = oA(sa), oa1 = oB(sa), ob1 = oB(sb), ob0 = oA(sb);
      const aA = oa0 + (oa1 - oa0) * f0, aB = oa0 + (oa1 - oa0) * f1, bB = ob0 + (ob1 - ob0) * f1, bA = ob0 + (ob1 - ob0) * f0;
      if (cross && depth < 5 && Math.abs(c0.e) < 0.3 && Math.abs(c1.e) < 0.3) {
        let bulge = 0;
        for (const [c, u, v] of [[c0, aA, aB], [c1, bA, bB]]) {
          offPt(c, u, pa); offPt(c, v, pb); offPt(c, (u + v) / 2, pm2);
          bulge = Math.max(bulge, Y(pm2, c, 0) - (Y(pa, c, 0) + Y(pb, c, 0)) / 2);
        }
        // (et écart EXACT de chaque arête en travers au relief, dessus comme dessous : sur une cuvette en travers, la chaussée
        // de 12,5 m du Fil d'Ariane flottait 13 cm au-dessus du relief entre ses bords, -4436 ; -1221,6)
        if (Math.abs(bulge) <= 0.01) for (const [c, u, v] of [[c0, aA, aB], [c1, bA, bB]]) {
          offPt(c, u, pa); offPt(c, v, pb); DRP.st.up = DRP.st.dn = 0; DRP.seg(pa.x, pa.z, baseHeightAt(pa.x, pa.z), pb.x, pb.z, baseHeightAt(pb.x, pb.z));
          if (DRP.st.up > 0.015 || -DRP.st.dn > 0.012) { bulge = 1; break; }
        }
        if (Math.abs(bulge) > 0.01) { const fm = (f0 + f1) / 2; quad(a, b, f0, fm, depth + 1); quad(a, b, fm, f1, depth + 1); return; }
      }
      offPt(c0, aA, pa); offPt(c0, aB, pb); offPt(c1, bB, pc); offPt(c1, bA, pd);
      const A = [pa.x, YO(pa, c0, sa, aA) + yA, pa.z], Bq = [pb.x, YO(pb, c0, sa, aB) + yB, pb.z];
      const C = [pc.x, YO(pc, c1, sb, bB) + yB, pc.z], Dq = [pd.x, YO(pd, c1, sb, bA) + yA, pd.z];
      if (ex === 1) { Bq[1] = baseHeightAt(pb.x, pb.z) + yB; C[1] = baseHeightAt(pc.x, pc.z) + yB; }
      else if (ex === 2) { Bq[1] = Math.max(Bq[1], baseHeightAt(pb.x, pb.z) + yB); C[1] = Math.max(C[1], baseHeightAt(pc.x, pc.z) + yB); }
      // route dénivelée au ras du sol ou en remblai (racMode 1 ou 2), côté déblai (relief plus haut que le tablier en
      // travers) : bord extérieur du trottoir et bord
      // intérieur de son raccord (mêmes sommets, même règle : pas de fente) jamais sous relief + Y_RAC ; ils passaient
      // jusqu'à 6,4 cm sous le relief, sous le maillage du sol (Toulouse, avenue Jacques Chirac, 2571 ; 224)
      if (lvlWalk && racMode(a, b) !== 0) for (const [V, yo] of [[A, yA], [Bq, yB], [C, yB], [Dq, yA]]) if (yo >= Y_WALK - 1e-6 && yo < Y_CURB - 1e-6) V[1] = Math.max(V[1], baseHeightAt(V[0], V[2]) + Y_RAC);
      // route dénivelée au ras du sol (cross), sommets au relief : écart EXACT au relief du quad tel qu'il est tracé
      // (diagonale A–C, nœuds de la grille dedans) ; au-delà de 1,9 cm, coupé en long (au-dessus de 1 m), sinon en travers
      // (les contrôles ci-dessus ne voient que les arêtes en travers et l'axe : 3,2 à 5 cm au Fil d'Ariane, -4436 ; -1222)
      if (cross && !ex && depth < 9) {
        const ha = A[1] - yA, hb = Bq[1] - yB, hcq = C[1] - yB, hd = Dq[1] - yA;
        if (Math.abs(ha - baseHeightAt(pa.x, pa.z)) < 5e-3 && Math.abs(hb - baseHeightAt(pb.x, pb.z)) < 5e-3 && Math.abs(hcq - baseHeightAt(pc.x, pc.z)) < 5e-3 && Math.abs(hd - baseHeightAt(pd.x, pd.z)) < 5e-3) {
          DRP.st.w = 1;
          // (borne rapide d'abord, quad dans une maille : écart du relief à son plan, plus 5 mm d'écart des sommets)
          const e = Math.max(DRP.triBound(pa.x, pa.z, pb.x, pb.z, pc.x, pc.z), DRP.triBound(pa.x, pa.z, pc.x, pc.z, pd.x, pd.z)) <= 0.014 ? 0
            : Math.max(DRP.tri(pa.x, pa.z, ha, pb.x, pb.z, hb, pc.x, pc.z, hcq), DRP.tri(pa.x, pa.z, ha, pc.x, pc.z, hcq, pd.x, pd.z, hd));
          if (e > 0.019) {
            if (b - a > 1) { const m = (a + b) / 2; quad(a, m, f0, f1, depth + 1); quad(m, b, f0, f1, depth + 1); }
            else { const fm = (f0 + f1) / 2; quad(a, b, f0, fm, depth + 1); quad(a, b, fm, f1, depth + 1); }
            return;
          }
        }
      }
      const u0 = offA + (offB - offA) * f0, u1 = offA + (offB - offA) * f1;
      const uvs = mode >= 2 ? [[u0, a / period], [u1, a / period], [u1, b / period], [u0, b / period]] : null;
      if (REC) REC.push(a, b, aA, aB, 0, A[1] - yA, Bq[1] - yB, C[1] - yB, Dq[1] - yA, -1, -1, -1);
      B.flatQuad(A, Bq, C, Dq, layer, bias, col, mode, uvs);
    };
    const span = (a, b, depth) => {
      if (rac && b - a > 1 && racOn(a, b)) { const b2 = racEnd(r, a, b, oB); if (b2 < b - 1e-3) { span(a, b2, depth); span(b2, b, depth); return; } }
      if (depth < 7 && b - a > 2.4) {
        const m = (a + b) / 2;
        // routes dénivelées : morceaux ≤ 5 m, et plus courts tant que le profil en long s'écarte de plus de 5 mm de la corde
        // (pied et tête de rampe, profil courbe : la corde d'un quad de 5 m passait jusqu'à 6 cm au-dessus du profil de
        // la route, bombement aux bouts de tablier, Blagnac, Garigliano)
        let ramp = false;
        if (lvl) { const ea = he(a), eb = he(b); if (Math.abs(ea) > 0.02 || Math.abs(eb) > 0.02) ramp = b - a > 5 || Math.abs(he(m) - (ea + eb) / 2) > 0.005; }
        // route dénivelée au ras du sol sur relief : corde de l'axe contre le relief EXACT (une bosse hors du milieu d'un
        // segment de 100 m laissait la chaussée et ses marquages 7 cm sous le relief, sous le maillage du sol)
        // (au-dessus aussi, et sur les bords du ruban : sur une cuvette, un quad de 12 m de large flottait 13 cm au-dessus
        // du relief, Toulouse, Le Fil d'Ariane, -4436 ; -1221,6)
        if (!ramp && cross && depth < 6) {
          PT(r, a + 1e-4, 0, pm); const xa = pm.x, za = pm.z; PT(r, b - 1e-4, 0, pm); DRP.st.up = DRP.st.dn = 0; DRP.seg(xa, za, baseHeightAt(xa, za), pm.x, pm.z, baseHeightAt(pm.x, pm.z));
          ramp = -DRP.st.dn > 0.012;
          // quad entier (bords du ruban, meilleure diagonale, nœuds de la grille dedans) : écart EXACT au relief
          if (!ramp) {
            const P4 = [[a + 1e-4, oA(a + 1e-4)], [a + 1e-4, oB(a + 1e-4)], [b - 1e-4, oB(b - 1e-4)], [b - 1e-4, oA(b - 1e-4)]].map(([u, o]) => { PT(r, u, o, pm); return [pm.x, pm.z, baseHeightAt(pm.x, pm.z)]; });
            DRP.st.w = 1; ramp = DRP.quad(...P4[0], ...P4[1], ...P4[2], ...P4[3]) > 0.015;
          }
        }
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
   * Relief en grille (DRP), tronçon de route ou de voie ferrée au sol : les rubans d'une même bande (chaussée ; ou un
   * trottoir avec sa bordure et son raccord ; ou la plateforme ferroviaire) partagent le plan de leur bande (DR.K, DR.dg,
   * DR.OFF : coupes en long, diagonales, lignes en long), calculé une fois par DRP.plan avec l'écart EXACT au relief :
   * leurs arêtes communes coïncident, la chaussée large est découpée en travers, et sur le plat (Concorde) les coupes se
   * réduisent aux sommets de la polyligne. La peinture se pose sur les quads de chaussée enregistrés (ROADQ).
   * Sans grille (repli analytique, tests Node), ou route dénivelée : ancien chemin (ribbon, critère du milieu).
   */
  let DR = null;
  /**
   * Portions [s0, s1, …] de r où sa chaussée en recouvre une d'une autre classe (TOL_TIGHT) : autour des carrefours au
   * sol entre classes de revêtement différentes (demi-largeur de la voie la plus large + 2 m : le bout d'une voie
   * pavée sous le bitume d'un boulevard, et le boulevard au-dessus) et dans les places revêtues (disque à Y_ZONE, 8 mm
   * au-dessus du bitume). Calculé une fois pour tout le réseau.
   */
  let tightMap = null;
  // (pas de mémoire des plans ni des bandes de trottoir d'une construction à l'autre : à froid, la garder (LRU de
  // 16 000 entrées) coûtait ~3 % de la construction, objets retenus repris par le ramasse-miettes, pour un gain seulement
  // à la reconstruction d'une tuile déjà vue)
  function tightOf(r) {
    if (r._i === undefined) return null;
    if (!tightMap) {
      tightMap = new Map();
      const add = (ri, s0, s1) => { let a = tightMap.get(ri); if (!a) tightMap.set(ri, (a = [])); a.push(s0, s1); };
      const zs = net.zones || [];
      for (const e of net.junctions || []) {
        if (e.e !== 0) continue;
        let lo = 9, hi = -1;
        for (let i = 0; i < e.rk.length; i += 2) { const c = roads[e.rk[i]]._cls; if (c < lo) lo = c; if (c > hi) hi = c; }
        if (lo === hi && !zs.some((q) => Math.hypot(q.x - e.p[0], q.z - e.p[1]) < q.r + 3 * e.maxHw + 2)) continue;
        // recouvrement : bout de la voie de classe basse sous la chaussée de l'autre, et réciproquement
        const R = e.maxHw + 2;
        for (let i = 0; i < e.rk.length; i += 2) { const s = roads[e.rk[i]]._cum[e.rk[i + 1]]; add(e.rk[i], s - R, s + R); }
      }
      // places revêtues : abscisses où le bord de la chaussée entre dans le disque (pas de 2 m)
      const o = { _k: 0 };
      for (const q of zs) for (const rr of roads) {
        const m = q.r + rr._hw + 3; let near = false;
        for (const p of rr.points) if (Math.abs(p[0] - q.x) < m + 400 && Math.abs(p[1] - q.z) < m + 400) { near = true; break; }
        if (!near) continue;
        let st = -1;
        for (let s = 0; ; s = Math.min(rr._len, s + 2)) {
          PT(rr, s, 0, o); const inside = Math.hypot(o.x - q.x, o.z - q.z) < m;
          if (inside && st < 0) st = Math.max(0, s - 2);
          if ((!inside || s >= rr._len) && st >= 0) { add(rr._i, st, Math.min(rr._len, s + 2)); st = -1; }
          if (s >= rr._len) break;
        }
      }
    }
    return tightMap.get(r._i) || null;
  }
  /**
   * Prépare DR pour r sur [sA, sB] (null : ancien chemin) : cadre de la route aux bouts de chaque segment de la
   * polyligne (morceaux linéaires de DRP.plan). Les bandes qui longent la route reçoivent ensuite chacune leur plan
   * (band) : la chaussée, puis chaque trottoir avec sa bordure et son raccord.
   */
  function drapeFor(r, sA, sB, allTight = false) {
    DR = null;
    if (!DRP || r._ele || r._eadj || !(sB - sA > 0.05)) return null;
    const cum = r._cum, segs = [];
    let k = 0; while (k < cum.length - 2 && cum[k + 1] <= sA + 1e-6) k++;
    for (; k < cum.length - 1 && cum[k] < sB - 1e-6; k++) {
      const a = Math.max(sA, cum[k]), b = Math.min(sB, cum[k + 1]); if (!(b - a > 1e-5)) continue;
      // cadre lu juste à l'intérieur du segment (comme les rubans), prolongé linéairement jusqu'aux bouts
      const e = Math.min(1e-4, (b - a) / 4), L = b - a - 2 * e;
      PT(r, a + e, 0, c0); PT(r, b - e, 0, c1);
      const f = e / L;
      segs.push(a, b, c0.x - (c1.x - c0.x) * f, c0.z - (c1.z - c0.z) * f, c0.nx - (c1.nx - c0.nx) * f, c0.nz - (c1.nz - c0.nz) * f,
        c1.x + (c1.x - c0.x) * f, c1.z + (c1.z - c0.z) * f, c1.nx + (c1.nx - c0.nx) * f, c1.nz + (c1.nz - c0.nz) * f);
    }
    if (!segs.length) return null;
    DR = { r, sA, sB, segs, tight: allTight ? null : tightOf(r), allTight, K: null, subs: null };
    return DR;
  }
  /** Morceaux de DR.segs restreints à [s0, s1] (cadres interpolés aux nouveaux bouts). */
  function segsIn(s0, s1) {
    const S = DR.segs; if (s0 <= DR.sA + 1e-9 && s1 >= DR.sB - 1e-9) return S;
    const out = [];
    for (let q = 0; q < S.length; q += 10) {
      const a = S[q], b = S[q + 1], u = Math.max(a, s0), v = Math.min(b, s1); if (!(v - u > 1e-5)) continue;
      const fr = (s, j) => S[q + 2 + j] + (S[q + 6 + j] - S[q + 2 + j]) * ((s - a) / (b - a));
      out.push(u, v, fr(u, 0), fr(u, 1), fr(u, 2), fr(u, 3), fr(v, 0), fr(v, 1), fr(v, 2), fr(v, 3));
    }
    return out;
  }
  /**
   * Plan (DRP.plan) d'une bande de la route préparée, lignes en long linesFor(k), k de kMin à kMax parts en travers,
   * écart haut tU et bas tD ; tight : la bande recouvre d'autres classes de revêtement (chaussée) -> TOL_TIGHT sur les
   * portions de tightOf (ou partout : tram). Pose DR.K (coupes, bouts compris), DR.dg, DR.OFF (null : ancien chemin).
   */
  function band(linesFor, kMin, kMax, tight, s0, s1, tU, tD) {
    const d = DR;
    const T = tight ? d.tight : null, all = tight && d.allTight;
    const tightAt = all ? () => true : T && T.length ? (a, b) => { for (let i = 0; i < T.length; i += 2) if (a < T[i + 1] && b > T[i]) return true; return false; } : null;
    const SG = segsIn(Math.max(d.sA, s0), Math.min(d.sB, s1)), P = DRP.plan(SG, linesFor, kMin, kMax, tU, tU / tD, tightAt);
    if (!P || !P.subs.length) { d.K = null; return 1; }
    const SB = P.subs, L = SB[SB.length - 1];
    d.subs = SB; d.K = [SB[0].K[0], L.K[L.K.length - 1]];
    return P.k;
  }
  /** Lignes en long : k parts égales de [o0, o1] (croissants), plus le décalage extra s'il est donné (triées). */
  const evenLines = (o0, o1, k, extra) => {
    const a = [];
    for (let j = 0; j <= k; j++) a.push(o0 + ((o1 - o0) * j) / k);
    if (extra !== undefined) { a.push(extra); a.sort((p, q) => p - q); }
    return a;
  };
  /**
   * Surface d'un plan de bande PL ({ K, dg, OFF, hs, he }) : tranche i, part g. planeAt : plan du triangle du côté sd de
   * la diagonale (sd > 0 : côté du sommet B pour la diagonale A–C, de A pour B–D), en (x, z) ; diagSide : distance signée
   * à cette diagonale (> 0 du côté de ce sommet). A, B : lignes g, g + 1 au début ; C, D : lignes g + 1, g à la fin.
   * Quad tordu (tw) : relief exact.
   */
  function planeAt(PL, i, g, sd, x, z) {
    const m = PL.OFF.length, G = m - 1, HS = PL.hs, HE = PL.he, b0 = 3 * (i * m + g), d = PL.dg[i * G + g];
    if (PL.tw[i * G + g]) return baseHeightAt(x, z);
    const o0 = d ? b0 + 3 : b0, o1 = d ? b0 : b0 + 3, T2 = sd > 0 ? HS : HE, o2 = d ? (sd > 0 ? b0 : b0 + 3) : (sd > 0 ? b0 + 3 : b0);
    const x0 = HS[o0], z0 = HS[o0 + 1], h0 = HS[o0 + 2], ex = HE[o1] - x0, ez = HE[o1 + 1] - z0, fx = T2[o2] - x0, fz = T2[o2 + 1] - z0;
    const det = ex * fz - ez * fx; if (Math.abs(det) < 1e-9) return baseHeightAt(x, z);
    const px = x - x0, pz = z - z0;
    return h0 + ((px * fz - pz * fx) / det) * (HE[o1 + 2] - h0) + ((ex * pz - ez * px) / det) * (T2[o2 + 2] - h0);
  }
  function diagSide(PL, i, g, x, z) {
    const m = PL.OFF.length, G = m - 1, HS = PL.hs, HE = PL.he, b0 = 3 * (i * m + g), d = PL.dg[i * G + g];
    const x0 = d ? HS[b0 + 3] : HS[b0], z0 = d ? HS[b0 + 4] : HS[b0 + 1], x1 = d ? HE[b0] : HE[b0 + 3], z1 = d ? HE[b0 + 1] : HE[b0 + 4];
    const tx = d ? HS[b0] : HS[b0 + 3], tz = d ? HS[b0 + 1] : HS[b0 + 4];
    const ex = x1 - x0, ez = z1 - z0, el = Math.sqrt(ex * ex + ez * ez) || 1, ref = ex * (tz - z0) - ez * (tx - x0);
    return ((ex * (z - z0) - ez * (x - x0)) / el) * (ref >= 0 ? 1 : -1);
  }
  /** Hauteur de la surface du plan PL à l'abscisse s (tranche contenant s), décalage off, point (x, z). */
  function planH(PM, s, off, x, z) {
    const SB = PM.subs; let q = 0; while (q < SB.length - 1 && s > SB[q].K[SB[q].K.length - 1]) q++;
    const PL = SB[q], K = PL.K, OFF = PL.OFF, G = OFF.length - 1;
    let lo = 0, hi = K.length - 2;
    while (lo < hi) { const md = (lo + hi + 1) >> 1; if (K[md] <= s) lo = md; else hi = md - 1; }
    let g = 0; while (g < G - 1 && off > OFF[g + 1]) g++;
    return planeAt(PL, lo, g, diagSide(PL, lo, g, x, z), x, z);
  }
  /**
   * Ruban drapé (plan DR) : posé EXACTEMENT sur la surface contrôlée du plan (quads du plan, diagonale retenue : à moins
   * de la tolérance du relief partout), et non sur le relief exact aux sommets : un ruban qui ne suit pas les lignes du
   * plan (dessus de bordure, trottoir rétréci ou en biseau, raccord, ruban commencé au milieu d'une tranche) ne tend
   * ainsi pas de corde au-dessus d'un pli. Par tranche K[i]..K[i+1] (segments de droite en x, z : cadres linéaires), le
   * quad du ruban est coupé aux lignes du plan qu'il traverse, puis chaque morceau à la diagonale de sa part (pas un
   * ruban de moins d'un mètre, raccord, dessus de bordure : un quad, sommets sur le plan ; sauf exact : peinture) ; chaque polygone est dans un triangle du plan, relief = plan de ce
   * triangle. Le quad d'une part entière (cas courant : chaussée, trottoir de pleine largeur) reste un quad. Hors de la
   * bande (pied de face de bordure, 3 cm) : plan prolongé.
   */
  // (bornes en travers d'une tranche : tableaux typés réutilisés, nRB bornes ; un tableau vidé puis rempli à chaque
  // tranche réallouait son stockage)
  const on = (f) => Math.abs(f) <= E_CUT;
  let RB0 = new Float64Array(32), RB1 = new Float64Array(32), nRB = 0;
  const E_CUT = 2e-3;
  /** Part g du plan (lignes OFF) qui contient [u, v] (5 cm de marge : face de bordure), -1 sinon. */
  function gapIn(OFF, u, v) { const p = Math.min(u, v), q = Math.max(u, v); for (let g = 0; g < OFF.length - 1; g++) if (p >= OFF[g] - 0.05 && q <= OFF[g + 1] + 0.05) return g; return -1; }
  /** Coupe le polygone convexe P (sommets [x, z, off, yo, u, w]) par F (distances signées par sommet) : [f ≥ 0, f ≤ 0]. */
  function cutPoly(P, F) {
    const pos = [], neg = [], n = P.length, E = E_CUT;
    for (let k = 0; k < n; k++) {
      const U = P[k], W = P[(k + 1) % n], fu = F[k], fw = F[(k + 1) % n];
      if (fu >= -E) pos.push(U); if (fu <= E) neg.push(U);
      if ((fu > E && fw < -E) || (fu < -E && fw > E)) { const t = fu / (fu - fw), q = U.map((v, c) => v + (W[c] - v) * t); pos.push(q); neg.push(q); }
    }
    return [pos, neg];
  }
  const sArea = (P) => { let A2 = 0; for (let k = 0; k < P.length; k++) { const U = P[k], W = P[(k + 1) % P.length]; A2 += U[0] * W[1] - W[0] * U[1]; } return A2 / 2; };
  /** Distance signée à la ligne j du plan PL dans la tranche i (> 0 vers les décalages croissants). */
  function lineSide(PL, i, j, x, z) {
    const m = PL.OFF.length, G = m - 1, HS = PL.hs, HE = PL.he, b0 = 3 * (i * m + j), x0 = HS[b0], z0 = HS[b0 + 1], ex = HE[b0] - x0, ez = HE[b0 + 1] - z0, el = Math.sqrt(ex * ex + ez * ez) || 1;
    const jr = j < G ? j + 1 : j - 1, rx = HS[3 * (i * m + jr)], rz = HS[3 * (i * m + jr) + 1], ref = (ex * (rz - z0) - ez * (rx - x0)) * (jr > j ? 1 : -1);
    return ((ex * (z - z0) - ez * (x - x0)) / el) * (ref >= 0 ? 1 : -1);
  }
  /** Polygone P dans la part g (tranche i) du plan PL : coupé à la diagonale, chaque morceau au plan de son triangle. */
  function emitGap(PL, i, P, g, layer, bias, col, mode) {
    const F = P.map((q) => diagSide(PL, i, g, q[0], q[1]));
    const [pos, neg] = cutPoly(P, F);
    for (let side = 0; side < 2; side++) {
      const Q = side ? neg : pos, sd = side ? -1 : 1;
      if (Q.length < 3 || Math.abs(sArea(Q)) < 1e-4) continue;
      const id = Q.map((q) => B.v(q[0], planeAt(PL, i, g, sd, q[0], q[1]) + q[3], q[1], q[4], q[5], layer, bias, mode, col));
      for (let k = 1; k + 1 < Q.length; k++) {
        const P0 = Q[0], P1 = Q[k], P2 = Q[k + 1], cr = (P1[0] - P0[0]) * (P2[1] - P0[1]) - (P1[1] - P0[1]) * (P2[0] - P0[0]);
        if (Math.abs(cr) < 1e-8) continue;
        if (cr < 0) B.tri(id[0], id[k], id[k + 1]); else B.tri(id[0], id[k + 1], id[k]);
      }
    }
  }
  /** Hauteur de la surface du plan PL dans la tranche i, au décalage off, point (x, z). */
  function planAtOff(PL, i, off, x, z) { const OFF = PL.OFF, G = OFF.length - 1; if (off < OFF[0] - 0.05 || off > OFF[G] + 0.05) return baseHeightAt(x, z); let g = 0; while (g < G - 1 && off > OFF[g + 1]) g++; return planeAt(PL, i, g, diagSide(PL, i, g, x, z), x, z); }
  /**
   * Quad A B C D de FQ (5 nombres par sommet : x, y, z, u, w), émis comme B.flatQuad(A, B, C, D) (rot 0) ou
   * B.flatQuad(B, C, D, A) (rot 1, diagonale B–D) ; uv : u, w donnés (sinon x, z monde). Sans tableaux intermédiaires.
   */
  const FQ = new Float64Array(20), FI = new Int32Array(4);
  function emitFQ(rot, uv, layer, bias, col, mode) {
    for (let k = 0; k < 4; k++) { const o = 5 * ((k + rot) & 3); FI[k] = B.v(FQ[o], FQ[o + 1], FQ[o + 2], uv ? FQ[o + 3] : FQ[o], uv ? FQ[o + 4] : FQ[o + 2], layer, bias, mode, col); }
    const a = 5 * rot, b = 5 * ((rot + 1) & 3), d = 5 * ((rot + 3) & 3);
    const ux = FQ[b] - FQ[a], uz = FQ[b + 2] - FQ[a + 2], vx = FQ[d] - FQ[a], vz = FQ[d + 2] - FQ[a + 2];
    if (uz * vx - ux * vz >= 0) B.idx.push(FI[0], FI[1], FI[2], FI[0], FI[2], FI[3]);
    else B.idx.push(FI[0], FI[2], FI[1], FI[0], FI[3], FI[2]);
  }
  /** Remplit FQ : sommets pa, pb, pc, pd aux hauteurs hA.. (+ y0..), uv (uA, va) (uB, va) (uC, vb) (uD, vb). */
  function setFQ(hA, hB, hC, hD, y0, y1, y2, y3, uA, uB, uC, uD, va, vb) {
    FQ[0] = pa.x; FQ[1] = hA + y0; FQ[2] = pa.z; FQ[3] = uA; FQ[4] = va;
    FQ[5] = pb.x; FQ[6] = hB + y1; FQ[7] = pb.z; FQ[8] = uB; FQ[9] = va;
    FQ[10] = pc.x; FQ[11] = hC + y2; FQ[12] = pc.z; FQ[13] = uC; FQ[14] = vb;
    FQ[15] = pd.x; FQ[16] = hD + y3; FQ[17] = pd.z; FQ[18] = uD; FQ[19] = vb;
  }
  /**
   * Quad convexe (sommets k = 0..3 : QX, QZ, QY décalage au-dessus du plan, QU, QW uv ; QF distance signée à la
   * diagonale de la part g, tranche i, du plan PL) coupé par cette diagonale : deux polygones (≤ 5 sommets), chacun au
   * plan de son triangle. Sans tableaux intermédiaires (cas fréquent : trottoir rétréci, peinture large).
   */
  const QX = new Float64Array(4), QZ = new Float64Array(4), QY = new Float64Array(4), QU = new Float64Array(4), QW = new Float64Array(4), QF = new Float64Array(4);
  const SX = new Float64Array(6), SZ = new Float64Array(6), SY = new Float64Array(6), SU = new Float64Array(6), SW = new Float64Array(6), SI = new Int32Array(6);
  function splitQuad(PL, i, g, layer, bias, col, mode) {
    const E = E_CUT;
    for (let side = 0; side < 2; side++) {
      const sg = side ? -1 : 1; let n = 0;
      for (let k = 0; k < 4; k++) {
        const k1 = (k + 1) & 3, fu = sg * QF[k], fw = sg * QF[k1];
        if (fu >= -E) { SX[n] = QX[k]; SZ[n] = QZ[k]; SY[n] = QY[k]; SU[n] = QU[k]; SW[n] = QW[k]; n++; }
        if ((fu > E && fw < -E) || (fu < -E && fw > E)) {
          const t = fu / (fu - fw);
          SX[n] = QX[k] + (QX[k1] - QX[k]) * t; SZ[n] = QZ[k] + (QZ[k1] - QZ[k]) * t; SY[n] = QY[k] + (QY[k1] - QY[k]) * t; SU[n] = QU[k] + (QU[k1] - QU[k]) * t; SW[n] = QW[k] + (QW[k1] - QW[k]) * t; n++;
        }
      }
      if (n < 3) continue;
      let A2 = 0; for (let k = 0; k < n; k++) { const k1 = (k + 1) % n; A2 += SX[k] * SZ[k1] - SX[k1] * SZ[k]; }
      if (Math.abs(A2) < 2e-4) continue;
      for (let k = 0; k < n; k++) SI[k] = B.v(SX[k], planeAt(PL, i, g, sg, SX[k], SZ[k]) + SY[k], SZ[k], SU[k], SW[k], layer, bias, mode, col);
      // éventail, face vers le haut (sens selon le signe de l'aire)
      for (let k = 1; k + 1 < n; k++) { if (A2 > 0) B.tri(SI[0], SI[k + 1], SI[k]); else B.tri(SI[0], SI[k], SI[k + 1]); }
    }
  }
  /**
   * Un seul quad suffit-il ? Quad A B C D (sommets k = 0..3 : FX, FZ, FO décalage, FH hauteur du plan au sommet) dans la
   * tranche i du plan PL, sur les parts gLo..gHi : écart EXACT entre le quad (deux triangles, diagonale A–C si dq = 0,
   * B–D sinon) et la surface du plan (plis aux lignes du plan et aux diagonales de ses parts). Deux surfaces linéaires
   * par morceaux s'écartent le plus aux sommets de leur superposition : croisements des plis avec les bords et avec la
   * diagonale du quad (coins : sur le plan). Retourne la diagonale dont l'écart tient eps, -1 sinon (le quad est coupé à
   * ses plis, chemin exact). Sur le plat ou une pente régulière, les plis sont nuls : un quad au lieu de 4 à 6 triangles.
   */
  const FX = new Float64Array(4), FZ = new Float64Array(4), FO = new Float64Array(4), FH = new Float64Array(4);
  function foldSeg(PL, i, gLo, gHi, k0, k1) {
    const OFF = PL.OFF, E = E_CUT, xU = FX[k0], zU = FZ[k0], oU = FO[k0], hU = FH[k0], xW = FX[k1], zW = FZ[k1], oW = FO[k1], hW = FH[k1];
    // (sans fermeture : écart au point t de l'arête, deux fois par part, écrit en ligne)
    let m = 0;
    for (let g = gLo; g <= gHi; g++) {
      // diagonale de la part g (droite) : croisement gardé s'il tombe dans la part
      const fu = diagSide(PL, i, g, xU, zU), fw = diagSide(PL, i, g, xW, zW);
      if ((fu > E && fw < -E) || (fu < -E && fw > E)) {
        const t = fu / (fu - fw), o = oU + (oW - oU) * t;
        if (o >= OFF[g] - 0.05 && o <= OFF[g + 1] + 0.05) { const d = Math.abs(hU + (hW - hU) * t - planAtOff(PL, i, o, xU + (xW - xU) * t, zU + (zW - zU) * t)); if (d > m) m = d; }
      }
      // ligne du plan entre les parts g et g + 1
      if (g < gHi) {
        const L = OFF[g + 1], fa = oU - L, fb = oW - L;
        if ((fa > 1e-6 && fb < -1e-6) || (fa < -1e-6 && fb > 1e-6)) { const t = fa / (fa - fb), d = Math.abs(hU + (hW - hU) * t - planAtOff(PL, i, oU + (oW - oU) * t, xU + (xW - xU) * t, zU + (zW - zU) * t)); if (d > m) m = d; }
      }
    }
    return m;
  }
  function foldFit(PL, i, gLo, gHi, eps) {
    const G = PL.OFF.length - 1;
    for (let g = gLo; g <= gHi; g++) if (PL.tw[i * G + g]) return -1;
    let e = 0;
    for (let k = 0; k < 4 && e <= eps; k++) e = Math.max(e, foldSeg(PL, i, gLo, gHi, k, (k + 1) & 3));
    if (e > eps) return -1;
    const d0 = foldSeg(PL, i, gLo, gHi, 0, 2), d1 = d0 > 1e-4 ? foldSeg(PL, i, gLo, gHi, 1, 3) : Infinity;
    if (d0 <= eps && d0 <= d1) return 0;
    return d1 <= eps ? 1 : -1;
  }
  /** Parts du plan PL touchées par les décalages [o0, o1] : FG[0]..FG[1]. */
  const FG = [0, 0];
  function partsOf(OFF, o0, o1) {
    const G = OFF.length - 1; let lo = 0, hi = G - 1;
    while (lo < G - 1 && o0 >= OFF[lo + 1] - 1e-6) lo++;
    while (hi > lo && o1 <= OFF[hi] + 1e-6) hi--;
    FG[0] = lo; FG[1] = hi; return FG;
  }
  /** Écart toléré entre un quad unique et le plan de sa bande : peinture (1,8 cm au-dessus de la chaussée), autres. */
  const FOLD_PAINT = 0.006, FOLD_SURF = 0.004;
  /**
   * Relief du plan PL sur l'arête en travers au début (end 0) ou à la fin (end 1) de la tranche i, au décalage off :
   * arête d'un triangle du plan, donc linéaire entre les sommets des deux lignes (prolongée jusqu'à 5 cm hors de la
   * bande : pied de la face de bordure) ; plus loin (bout du raccord arrière) ou quad tordu : NaN (relief exact).
   */
  function edgeH(PL, i, end, off) {
    const OFF = PL.OFF, G = OFF.length - 1, H = end ? PL.he : PL.hs;
    if (off < OFF[0] - 0.05 || off > OFF[G] + 0.05) return NaN;
    let g = 0; while (g < G - 1 && off > OFF[g + 1]) g++;
    if (PL.tw[i * G + g]) return NaN;
    const b0 = 3 * (i * (G + 1) + g) + 2;
    return H[b0] + ((H[b0 + 3] - H[b0]) * (off - OFF[g])) / (OFF[g + 1] - OFF[g]);
  }
  /**
   * PT(r, s, 0, o) aux bouts d'une tranche entière i du plan PL (end 0 : K[i] + 1e-4, 1 : K[i + 1] - 1e-4), gardé sur le
   * plan : chaque ruban de la bande (faces et dessus de bordure, trottoir, raccord) reprenait les mêmes points d'axe.
   * Mêmes valeurs au bit près (point d'axe : fonction de r et s seulement). ok faux (bout hors coupe) : PT direct.
   * Une seule mémoire (le dernier plan servi : les rubans d'une bande se suivent), valable le temps d'un tronçon (ptGen,
   * roadPiece : le plan est gardé d'une construction à l'autre) ; entrées datées (PS), rien à effacer au changement.
   */
  let ptGen = 0, ptPL = null, ptR = null, ptG = -1, ptStamp = 0, PC = new Float64Array(8 * 64), PS = new Uint32Array(64);
  function ptSlice(r, PL, i, end, s, ok, o) {
    if (!ok) return PT(r, s, 0, o);
    if (PL !== ptPL || r !== ptR || ptG !== ptGen) {
      ptPL = PL; ptR = r; ptG = ptGen; ptStamp++;
      const n = 2 * (PL.K.length - 1); if (PS.length < n) { const m = Math.max(n, 2 * PS.length); PC = new Float64Array(8 * m); PS = new Uint32Array(m); }
    }
    const v = 2 * i + end, q = 8 * v, C = PC;
    if (PS[v] === ptStamp) { o.x = C[q]; o.z = C[q + 1]; o.e = C[q + 2]; o.dx = C[q + 3]; o.dz = C[q + 4]; o.k = C[q + 5]; o.nx = C[q + 6]; o.nz = C[q + 7]; return o; }
    PT(r, s, 0, o);
    C[q] = o.x; C[q + 1] = o.z; C[q + 2] = o.e; C[q + 3] = o.dx; C[q + 4] = o.dz; C[q + 5] = o.k; C[q + 6] = o.nx; C[q + 7] = o.nz; PS[v] = ptStamp;
    return o;
  }
  // bords du ruban : offA, offB, ou (vary) linéaires en s de (offA, offB) en rs0 à (offA1, offB1) en rs1 (même calcul que
  // les fonctions oA / oB de ribbon, en paramètres : appels sans fermeture)
  function drapeRibbon(r, s0, s1, vary, rs0, rs1, offA1, offB1, yA, yB, offA, offB, layer, bias, col, mode, period, exact = false) {
    const PL = DR, K = PL.K, OFF = PL.OFF, G = OFF.length - 1, DG = PL.dg, TWI = PL.tw, HS = PL.hs, HE = PL.he, m = G + 1, NI = K.length - 1, E = E_CUT;
    let lo = 0, hi = NI - 1;
    while (lo < hi) { const md = (lo + hi + 1) >> 1; if (K[md] <= s0 + 1e-4) lo = md; else hi = md - 1; }
    let i = lo, a = s0;
    for (;;) {
      const kb = K[i + 1]; let b = kb < s1 - 1e-4 ? kb : s1;
      // raccord arrière de trottoir : bord extérieur (relief exact aux sommets) recoupé là où sa corde passe sous le relief
      if (RAC) b = racEnd(r, a, b, vary ? (s) => offB + ((offB1 - offB) * (s - rs0)) / (rs1 - rs0) : () => offB);
      const sa = a + 1e-4, sb = b - 1e-4;
      ptSlice(r, PL, i, 0, sa, a === K[i], c0); ptSlice(r, PL, i, 1, sb, b === K[i + 1], c1);
      const fa = vary ? offA + ((offA1 - offA) * (sa - rs0)) / (rs1 - rs0) : offA, ga = vary ? offB + ((offB1 - offB) * (sa - rs0)) / (rs1 - rs0) : offB;
      const fb = vary ? offA + ((offA1 - offA) * (sb - rs0)) / (rs1 - rs0) : offA, gb = vary ? offB + ((offB1 - offB) * (sb - rs0)) / (rs1 - rs0) : offB;
      // bornes en travers aux deux bouts : bords du ruban et lignes du plan strictement dedans aux deux bouts
      const narrow = !exact && Math.abs(ga - fa) < 1 && Math.abs(gb - fb) < 1;
      const inLo = narrow ? Infinity : Math.max(Math.min(fa, ga), Math.min(fb, gb)) + 0.05, inHi = Math.min(Math.max(fa, ga), Math.max(fb, gb)) - 0.05;
      if (RB0.length < G + 3) { RB0 = new Float64Array(2 * G + 6); RB1 = new Float64Array(2 * G + 6); }
      nRB = 0; RB0[nRB] = fa; RB1[nRB++] = fb;
      if (ga >= fa) { for (let g = 0; g <= G; g++) if (OFF[g] > inLo && OFF[g] < inHi) { RB0[nRB] = OFF[g]; RB1[nRB++] = OFF[g]; } }
      else for (let g = G; g >= 0; g--) if (OFF[g] > inLo && OFF[g] < inHi) { RB0[nRB] = OFF[g]; RB1[nRB++] = OFF[g]; }
      RB0[nRB] = ga; RB1[nRB++] = gb;
      const NRB = nRB;
      const da = ga - fa || 1, db = gb - fb || 1;
      // bouts de la tranche entière : sommets sur les arêtes en travers du plan (relief linéaire entre les lignes)
      const fullA = a <= K[i] + 1e-4, fullB = b >= K[i + 1] - 1e-4;
      for (let j = 0; j + 1 < NRB; j++) {
        const qa0 = RB0[j], qa1 = RB0[j + 1], qb0 = RB1[j], qb1 = RB1[j + 1];
        const t0 = (qa0 - fa) / da, t1 = (qa1 - fa) / da, e0 = (qb0 - fb) / db, e1 = (qb1 - fb) / db;
        const y0 = yA + (yB - yA) * t0, y1 = yA + (yB - yA) * t1, y2 = yA + (yB - yA) * e1, y3 = yA + (yB - yA) * e0;
        offPt(c0, qa0, pa); offPt(c0, qa1, pb); offPt(c1, qb1, pc); offPt(c1, qb0, pd);
        const uA = offA + (offB - offA) * t0, uB = offA + (offB - offA) * t1, uC = offA + (offB - offA) * e1, uD = offA + (offB - offA) * e0;
        const g = gapIn(OFF, qa0, qa1), whole = g >= 0 && g === gapIn(OFF, qb0, qb1);
        // cas courant : quad entier du plan (tranche entière, bords sur deux lignes voisines) : sommets et diagonale du plan
        if (whole && qa0 === qb0 && qa1 === qb1 && a <= K[i] + 1e-4 && b >= K[i + 1] - 1e-4 && !TWI[i * G + g]) {
          const up = qa0 < qa1, lo = up ? qa0 : qa1, hi2 = up ? qa1 : qa0;
          if (Math.abs(lo - OFF[g]) < 1e-6 && Math.abs(hi2 - OFF[g + 1]) < 1e-6) {
            const bs = 3 * (i * m + g) + 2, j0 = up ? bs : bs + 3, j1 = up ? bs + 3 : bs;
            const hA = HS[j0], hB = HS[j1], hC = HE[j1], hD = HE[j0], dg = DG[i * G + g] ^ (up ? 0 : 1);
            if (REC) REC.push(a, b, qa0, qa1, dg, hA, hB, hC, hD, i, g, RSUB);
            setFQ(hA, hB, hC, hD, y0, y1, y2, y3, uA, uB, uC, uD, a / period, b / period);
            emitFQ(dg, mode >= 2, layer, bias, col, mode);
            continue;
          }
        }
        const va = a / period, vb = b / period, uvOn = mode >= 2;
        if (narrow) {
          // ruban étroit (raccord, dessus de bordure) : un quad, sommets à la surface du plan (écart au plan < pli × 0,45 m)
          let hA = fullA ? edgeH(PL, i, 0, qa0) : planAtOff(PL, i, qa0, pa.x, pa.z), hB = fullA ? edgeH(PL, i, 0, qa1) : planAtOff(PL, i, qa1, pb.x, pb.z);
          let hC = fullB ? edgeH(PL, i, 1, qb1) : planAtOff(PL, i, qb1, pc.x, pc.z), hD = fullB ? edgeH(PL, i, 1, qb0) : planAtOff(PL, i, qb0, pd.x, pd.z);
          if (hA !== hA) hA = baseHeightAt(pa.x, pa.z); if (hB !== hB) hB = baseHeightAt(pb.x, pb.z); if (hC !== hC) hC = baseHeightAt(pc.x, pc.z); if (hD !== hD) hD = baseHeightAt(pd.x, pd.z);
          // raccord arrière : bord extérieur au relief exact même dans la bande (trottoir rétréci : le plan y est jusqu'à 5 cm
          // sous le relief, le raccord passait sous le maillage du sol) ; sa corde est tenue par racEnd
          if (RAC) { hB = baseHeightAt(pb.x, pb.z); hC = baseHeightAt(pc.x, pc.z); }
          let dg;
          if (whole) dg = DG[i * G + g] ^ (qa0 > qa1 ? 1 : 0);
          else { const hc = baseHeightAt((pa.x + pb.x + pc.x + pd.x) / 4, (pa.z + pb.z + pc.z + pd.z) / 4); dg = Math.abs(hB + hD - 2 * hc) < Math.abs(hA + hC - 2 * hc) ? 1 : 0; }
          if (REC) REC.push(a, b, qa0, qa1, dg, hA, hB, hC, hD, i, whole ? g : -1, RSUB);
          setFQ(hA, hB, hC, hD, y0, y1, y2, y3, uA, uB, uC, uD, va, vb);
          emitFQ(dg, uvOn, layer, bias, col, mode);
          continue;
        }
        if (whole) {
          const fA = diagSide(PL, i, g, pa.x, pa.z), fB = diagSide(PL, i, g, pb.x, pb.z), fC = diagSide(PL, i, g, pc.x, pc.z), fD = diagSide(PL, i, g, pd.x, pd.z);
          const pos = (fA > E) + (fB > E) + (fC > E) + (fD > E), neg = (fA < -E) + (fB < -E) + (fC < -E) + (fD < -E);
          const tw = TWI[i * G + g];
          const hA = fullA && !tw ? edgeH(PL, i, 0, qa0) : planeAt(PL, i, g, fA, pa.x, pa.z), hB = fullA && !tw ? edgeH(PL, i, 0, qa1) : planeAt(PL, i, g, fB, pb.x, pb.z);
          const hC = fullB && !tw ? edgeH(PL, i, 1, qb1) : planeAt(PL, i, g, fC, pc.x, pc.z), hD = fullB && !tw ? edgeH(PL, i, 1, qb0) : planeAt(PL, i, g, fD, pd.x, pd.z);
          const dg = DG[i * G + g] ^ (qa0 > qa1 ? 1 : 0);
          if (REC) REC.push(a, b, qa0, qa1, dg, hA, hB, hC, hD, i, g, RSUB);
          // dans un seul triangle du plan, ou la diagonale du plan passe par deux sommets opposés : un quad
          if (!pos || !neg || (on(fA) && on(fC)) || (on(fB) && on(fD))) {
            setFQ(hA, hB, hC, hD, y0, y1, y2, y3, uA, uB, uC, uD, va, vb);
            emitFQ(on(fB) && on(fD) && pos && neg ? 1 : 0, uvOn, layer, bias, col, mode);
            continue;
          }
          // plis du plan négligeables sous ce quad (plat, pente régulière) : un quad, sans coupe à la diagonale
          if (!tw && hA === hA && hB === hB && hC === hC && hD === hD) {
            FX[0] = pa.x; FZ[0] = pa.z; FO[0] = qa0; FH[0] = hA; FX[1] = pb.x; FZ[1] = pb.z; FO[1] = qa1; FH[1] = hB;
            FX[2] = pc.x; FZ[2] = pc.z; FO[2] = qb1; FH[2] = hC; FX[3] = pd.x; FZ[3] = pd.z; FO[3] = qb0; FH[3] = hD;
            const dq = foldFit(PL, i, g, g, exact ? FOLD_PAINT : FOLD_SURF);
            if (dq >= 0) { setFQ(hA, hB, hC, hD, y0, y1, y2, y3, uA, uB, uC, uD, va, vb); emitFQ(dq, uvOn, layer, bias, col, mode); continue; }
          }
          const UV = uvOn ? [[uA, va], [uB, va], [uC, vb], [uD, vb]] : [[pa.x, pa.z], [pb.x, pb.z], [pc.x, pc.z], [pd.x, pd.z]];
          if (tw) { emitGap(PL, i, [[pa.x, pa.z, qa0, y0, ...UV[0]], [pb.x, pb.z, qa1, y1, ...UV[1]], [pc.x, pc.z, qb1, y2, ...UV[2]], [pd.x, pd.z, qb0, y3, ...UV[3]]], g, layer, bias, col, mode); continue; }
          QX[0] = pa.x; QZ[0] = pa.z; QY[0] = y0; QF[0] = fA; QX[1] = pb.x; QZ[1] = pb.z; QY[1] = y1; QF[1] = fB;
          QX[2] = pc.x; QZ[2] = pc.z; QY[2] = y2; QF[2] = fC; QX[3] = pd.x; QZ[3] = pd.z; QY[3] = y3; QF[3] = fD;
          for (let k = 0; k < 4; k++) { QU[k] = UV[k][0]; QW[k] = UV[k][1]; }
          splitQuad(PL, i, g, layer, bias, col, mode);
          continue;
        }
        // à cheval sur plusieurs parts (biseau, ruban étroit sur une ligne) : coupé aux lignes du plan qu'il traverse
        const omin = Math.min(qa0, qa1, qb0, qb1), omax = Math.max(qa0, qa1, qb0, qb1);
        // dans la bande et plis négligeables : un quad, sommets sur le plan
        if (omin >= OFF[0] - 0.05 && omax <= OFF[G] + 0.05) {
          const P2 = partsOf(OFF, omin, omax);
          const hA = planAtOff(PL, i, qa0, pa.x, pa.z), hB = planAtOff(PL, i, qa1, pb.x, pb.z), hC = planAtOff(PL, i, qb1, pc.x, pc.z), hD = planAtOff(PL, i, qb0, pd.x, pd.z);
          FX[0] = pa.x; FZ[0] = pa.z; FO[0] = qa0; FH[0] = hA; FX[1] = pb.x; FZ[1] = pb.z; FO[1] = qa1; FH[1] = hB;
          FX[2] = pc.x; FZ[2] = pc.z; FO[2] = qb1; FH[2] = hC; FX[3] = pd.x; FZ[3] = pd.z; FO[3] = qb0; FH[3] = hD;
          const dq = foldFit(PL, i, P2[0], P2[1], exact ? FOLD_PAINT : FOLD_SURF);
          if (dq >= 0) { setFQ(hA, hB, hC, hD, y0, y1, y2, y3, uA, uB, uC, uD, va, vb); emitFQ(dq, uvOn, layer, bias, col, mode); continue; }
        }
        const UV = uvOn ? [[uA, va], [uB, va], [uC, vb], [uD, vb]] : [[pa.x, pa.z], [pb.x, pb.z], [pc.x, pc.z], [pd.x, pd.z]];
        let parts = [[[pa.x, pa.z, qa0, y0, ...UV[0]], [pb.x, pb.z, qa1, y1, ...UV[1]], [pc.x, pc.z, qb1, y2, ...UV[2]], [pd.x, pd.z, qb0, y3, ...UV[3]]]];
        for (let jl = 0; jl <= G; jl++) {
          if (!(OFF[jl] > omin + E && OFF[jl] < omax - E)) continue;
          const nx = [];
          for (const P of parts) for (const Q of cutPoly(P, P.map((q) => lineSide(PL, i, jl, q[0], q[1])))) if (Q.length >= 3 && Math.abs(sArea(Q)) > 1e-4) nx.push(Q);
          parts = nx;
        }
        for (const P of parts) {
          let o = 0; for (const q of P) o += q[2]; o /= P.length;
          let gg = 0; while (gg < G - 1 && o > OFF[gg + 1]) gg++;
          emitGap(PL, i, P, gg, layer, bias, col, mode);
        }
      }
      if (b >= s1 - 1e-4) break;
      if (b >= K[i + 1] - 1e-4) { if (i + 1 >= NI) break; i++; }
      a = b;
    }
  }
  /**
   * Raccord arrière d'un trottoir (RAC) : son bord extérieur (décalage o(s), relief exact + Y_RAC aux sommets) est une
   * corde ; là où le relief la dépasse de plus de RAC_DN (bosse entre deux sommets), le raccord passait sous le maillage du
   * sol (3 cm sous le relief à ses sommets, jusqu'à 7,5 cm entre eux) et le trottoir semblait coupé net. Fin b' ≤ b du
   * morceau commencé en a dont la corde tient (écart EXACT, DRP.seg ; longueur réduite comme la racine de l'écart,
   * morceaux ≥ 1 m). Bord extérieur au pire à Y_RAC - RAC_DN = -4,4 cm du relief : au plus 1,4 cm sous le sol.
   */
  const RAC_DN = 0.03;
  let RAC = false;
  function racEnd(r, a, b, o) {
    PT(r, a + 1e-4, 0, c0); offPt(c0, o(a + 1e-4), pa);
    const xa = pa.x, za = pa.z, ha = baseHeightAt(xa, za);
    for (let it = 0; it < 8 && b - a > 1; it++) {
      PT(r, b - 1e-4, 0, c1); offPt(c1, o(b - 1e-4), pb);
      DRP.st.up = DRP.st.dn = 0; DRP.seg(xa, za, ha, pb.x, pb.z, baseHeightAt(pb.x, pb.z));
      const dn = -DRP.st.dn; if (dn <= RAC_DN) break;
      b = a + Math.max(1, (b - a) * Math.min(0.7, Math.sqrt(RAC_DN / dn) * 0.9));
    }
    return b;
  }
  /**
   * Ruban de marquage entre les décalages offA et offB, posé sur les plans des quads de chaussée enregistrés (ROADQ),
   * yOff au-dessus. Sur relief, un trait étroit est coupé là où il croise la diagonale du quad (pli de la chaussée).
   * Hors de la portion enregistrée (passage piéton à cheval sur deux tuiles) : plan entre les bords à la même abscisse.
   * ROADQ : par quad [s0, s1, décalage côté A, décalage côté B, diagonale (0 A–C, 1 B–D), hauteurs A B C D, tranche et
   * part du plan (-1 : à cheval)] ; la
   * chaussée drapée peut avoir plusieurs quads en travers (voies larges) : la peinture est coupée à leurs bords.
   */
  /**
   * Cas courant de onPlan (passage piéton, ligne d'arrêt) : trait de décalages constants [offA, offB] dans une seule
   * tranche et une seule part (non tordue) du plan PL. Même géométrie que drapeRibbon(exact) dans ce cas (bouts hors des
   * coupes : sommets au plan de leur triangle ; quad entier si la diagonale ne le traverse pas, sinon coupé par elle),
   * sans son appareil général. Faux : pas ce cas (drapeRibbon).
   */
  function paintQuad(PL, r, a, b, offA, offB, yOff, layer, bias, col, mode, period) {
    const K = PL.K, OFF = PL.OFF, G = OFF.length - 1, NI = K.length - 1, E = E_CUT;
    let lo = 0, hi = NI - 1;
    while (lo < hi) { const md = (lo + hi + 1) >> 1; if (K[md] <= a + 1e-4) lo = md; else hi = md - 1; }
    const i = lo;
    if (!(K[i + 1] >= b - 1e-4) || a <= K[i] + 1e-4 || b >= K[i + 1] - 1e-4) return false; // bouts aux coupes : chemin général
    const g = gapIn(OFF, offA, offB); if (g < 0 || PL.tw[i * G + g]) return false;
    const sa = a + 1e-4, sb = b - 1e-4;
    PT(r, sa, 0, c0); PT(r, sb, 0, c1);
    offPt(c0, offA, pa); offPt(c0, offB, pb); offPt(c1, offB, pc); offPt(c1, offA, pd);
    const fA = diagSide(PL, i, g, pa.x, pa.z), fB = diagSide(PL, i, g, pb.x, pb.z), fC = diagSide(PL, i, g, pc.x, pc.z), fD = diagSide(PL, i, g, pd.x, pd.z);
    const pos = (fA > E) + (fB > E) + (fC > E) + (fD > E), neg = (fA < -E) + (fB < -E) + (fC < -E) + (fD < -E);
    const uvOn = mode >= 2, va = a / period, vb = b / period;
    if (!pos || !neg || (on(fA) && on(fC)) || (on(fB) && on(fD))) {
      setFQ(planeAt(PL, i, g, fA, pa.x, pa.z), planeAt(PL, i, g, fB, pb.x, pb.z), planeAt(PL, i, g, fC, pc.x, pc.z), planeAt(PL, i, g, fD, pd.x, pd.z), yOff, yOff, yOff, yOff, offA, offB, offB, offA, va, vb);
      emitFQ(on(fB) && on(fD) && pos && neg ? 1 : 0, uvOn, layer, bias, col, mode);
      return true;
    }
    // pli de la chaussée négligeable sous le trait : un quad
    {
      const hA = planeAt(PL, i, g, fA, pa.x, pa.z), hB = planeAt(PL, i, g, fB, pb.x, pb.z), hC = planeAt(PL, i, g, fC, pc.x, pc.z), hD = planeAt(PL, i, g, fD, pd.x, pd.z);
      FX[0] = pa.x; FZ[0] = pa.z; FO[0] = offA; FH[0] = hA; FX[1] = pb.x; FZ[1] = pb.z; FO[1] = offB; FH[1] = hB;
      FX[2] = pc.x; FZ[2] = pc.z; FO[2] = offB; FH[2] = hC; FX[3] = pd.x; FZ[3] = pd.z; FO[3] = offA; FH[3] = hD;
      const dq = foldFit(PL, i, g, g, FOLD_PAINT);
      if (dq >= 0) { setFQ(hA, hB, hC, hD, yOff, yOff, yOff, yOff, offA, offB, offB, offA, va, vb); emitFQ(dq, uvOn, layer, bias, col, mode); return true; }
    }
    QX[0] = pa.x; QZ[0] = pa.z; QF[0] = fA; QX[1] = pb.x; QZ[1] = pb.z; QF[1] = fB; QX[2] = pc.x; QZ[2] = pc.z; QF[2] = fC; QX[3] = pd.x; QZ[3] = pd.z; QF[3] = fD;
    for (let k = 0; k < 4; k++) QY[k] = yOff;
    if (uvOn) { QU[0] = offA; QW[0] = va; QU[1] = offB; QW[1] = va; QU[2] = offB; QW[2] = vb; QU[3] = offA; QW[3] = vb; }
    else for (let k = 0; k < 4; k++) { QU[k] = QX[k]; QW[k] = QZ[k]; }
    splitQuad(PL, i, g, layer, bias, col, mode);
    return true;
  }
  function paintRibbon(r, s0, s1, offA, offB, yOff, layer, bias, col, mode = 0, period = 1) {
    if (s1 - s0 < 0.05) return;
    const Q = ROADQ, hw = r._hw, NQ = 12;
    // posée exactement sur un plan de chaussée PL (coupée à ses lignes et diagonales, voir drapeRibbon)
    const onPlan = (PM, a0, b0) => {
      for (const PL of PM.subs) {
        const a = Math.max(a0, PL.K[0]), b = Math.min(b0, PL.K[PL.K.length - 1]); if (b - a < 1e-6) continue;
        if (paintQuad(PL, r, a, b, offA, offB, yOff, layer, bias, col, mode, period)) continue;
        const save = DR; DR = PL; drapeRibbon(r, a, b, false, a, b, offA, offB, yOff, yOff, offA, offB, layer, bias, col, mode, period, true); DR = save;
      }
    };
    if (!Q || !Q.length || s0 < Q[0] - 1e-3 || s1 > Q[Q.length - NQ + 1] + 1e-3) {
      // hors de la portion de la tuile (passage piéton à cheval sur deux tuiles), chaussée drapée : chaque part sur le
      // plan du tronçon qui la porte (celui de la tuile voisine recalculé : même découpe que la chaussée dessinée là)
      if (ROADP && ROADP.r === r) {
        for (const [u, v] of roadPieces(r)) {
          const a = Math.max(s0, u), b = Math.min(s1, v); if (b - a < 1e-3) continue;
          const PL = u === ROADP.sA && v === ROADP.sB ? ROADP : roadPlan(r, u, v);
          if (PL) onPlan(PL, a, b); else { INH = hw; ribbon(r, a, b, offA, yOff, offB, yOff, layer, bias, col, mode, period); INH = 0; }
        }
        return;
      }
      INH = hw; ribbon(r, s0, s1, offA, yOff, offB, yOff, layer, bias, col, mode, period); INH = 0; return;
    }
    const hill = onHill(r), pLo = Math.min(offA, offB), pHi = Math.max(offA, offB);
    /** Hauteur de la chaussée enregistrée (quad i de ROADQ) à (s, off). */
    const RP = ROADP;
    const H = (i, s, off) => {
      // chaussée drapée : surface de son plan au point même (x, z) du trait (triangles du plan en x, z)
      if (RP) {
        const pi = Q[i + 9], g = Q[i + 10];
        if (g >= 0) {
          // point (x, z) du quad du plan (tranche pi, part g) : bilinéaire en (s, décalage), cadres linéaires par segment
          const SP = RP.subs[Q[i + 11]], K = SP.K, OFF = SP.OFF, m = OFF.length, HS = SP.hs, HE = SP.he, b0 = 3 * (pi * m + g);
          const u = (s - K[pi]) / (K[pi + 1] - K[pi]), v = (off - OFF[g]) / (OFF[g + 1] - OFF[g]);
          const xa = HS[b0] + (HS[b0 + 3] - HS[b0]) * v, za = HS[b0 + 1] + (HS[b0 + 4] - HS[b0 + 1]) * v, xb = HE[b0] + (HE[b0 + 3] - HE[b0]) * v, zb = HE[b0 + 1] + (HE[b0 + 4] - HE[b0 + 1]) * v;
          const x = xa + (xb - xa) * u, z = za + (zb - za) * u;
          return planeAt(SP, pi, g, diagSide(SP, pi, g, x, z), x, z);
        }
        const sc = Math.min(Q[i + 1] - 1e-4, Math.max(Q[i] + 1e-4, s)); PT(r, sc, off, pm); return planH(RP, sc, off, pm.x, pm.z);
      }
      const qa = Q[i], L = Q[i + 1] - qa || 1, o0 = Q[i + 2], u = (s - qa) / L, v = (off - o0) / (Q[i + 3] - o0 || 1);
      const hA = Q[i + 5], hB = Q[i + 6], hC = Q[i + 7], hD = Q[i + 8];
      if (Q[i + 4]) return u + v <= 1 ? hA + u * (hD - hA) + v * (hB - hA) : hC - (1 - u) * (hC - hB) - (1 - v) * (hC - hD);
      return v >= u ? hA + u * (hC - hB) + v * (hB - hA) : hA + u * (hD - hA) + v * (hC - hD);
    };
    const quadAt = (u, v, hAu, hBu, hBv, hAv, pA, pB) => {
      PT(r, u + 1e-4, 0, c0); PT(r, v - 1e-4, 0, c1); offPt(c0, pA, pa); offPt(c0, pB, pb); offPt(c1, pB, pc); offPt(c1, pA, pd);
      const uvs = mode >= 2 ? [[pA, u / period], [pB, u / period], [pB, v / period], [pA, v / period]] : null;
      B.flatQuad([pa.x, hAu + yOff, pa.z], [pb.x, hBu + yOff, pb.z], [pc.x, hBv + yOff, pc.z], [pd.x, hAv + yOff, pd.z], layer, bias, col, mode, uvs);
    };
    // cas courant : le trait tient dans une seule part en travers de la chaussée. Profil de la chaussée le long de ses deux
    // bords (linéaire par morceaux : sommets aux coupes et aux croisements des diagonales) puis fusion gloutonne des
    // morceaux tant que la corde reste entre -6 mm et +15 mm du profil (jamais sous le bitume, 1,8 cm sous la peinture),
    // sans franchir un sommet de la polyligne (cadre d'onglet) : la découpe fine de la chaussée en relief ne se recopie
    // pas dans chaque trait de peinture.
    const P = [];
    // (trait étroit seulement : un passage piéton ou une bande large croise la diagonale du quad, voir plus bas)
    let chain = pHi - pLo < 0.6;
    // fenêtre des quads qui recouvrent [s0, s1] de plus de 1 mm (les autres sont sautés de toute façon)
    let qi0 = 0;
    if (Q.sorted) { let lo = 0, hi = Q.length / NQ; while (lo < hi) { const md = (lo + hi) >> 1; if (Q[md * NQ + 1] < s0 + 1e-3) lo = md + 1; else hi = md; } qi0 = lo * NQ; }
    const qEnd = (i) => Q.sorted && Q[i] > s1 - 1e-3;
    for (let i = qi0; i < Q.length && chain; i += NQ) {
      if (qEnd(i)) break;
      const qa = Q[i], qb = Q[i + 1], a = Math.max(s0, qa), b = Math.min(s1, qb); if (b - a < 1e-3) continue;
      const lo = Math.min(Q[i + 2], Q[i + 3]), hi = Math.max(Q[i + 2], Q[i + 3]);
      if (pHi <= lo + 1e-6 || pLo >= hi - 1e-6) continue; // autre part en travers
      if (pLo < lo - 1e-6 || pHi > hi + 1e-6) { chain = false; break; } // à cheval sur deux parts : par quad
      P.push({ s: a, hA: H(i, a, offA), hB: H(i, a, offB), m: false });
      // croisements de la diagonale par les deux bords du trait
      const L = qb - qa || 1, dg = Q[i + 4], o0 = Q[i + 2], do1 = Q[i + 3] - o0 || 1, xs = [];
      if (hill) for (let w = 0; w < 2; w++) { const vv = ((w ? offB : offA) - o0) / do1, uc = qa + (dg ? 1 - vv : vv) * L; if (uc > a + 0.02 && uc < b - 0.02) xs.push(uc); }
      if (xs.length === 2 && xs[1] < xs[0]) { const t = xs[0]; xs[0] = xs[1]; xs[1] = t; }
      for (const sx of xs) P.push({ s: sx, hA: H(i, sx, offA), hB: H(i, sx, offB), m: false });
      P.push({ s: b, hA: H(i, b, offA), hB: H(i, b, offB), m: false });
    }
    if (chain && P.length >= 2) {
      // ruptures obligatoires : sommets de la polyligne
      const cum = r._cum, isV = (s) => { for (let k = 1; k < cum.length - 1; k++) if (Math.abs(cum[k] - s) < 1e-3) return true; return false; };
      for (const p of P) p.m = isV(p.s);
      // un même s apparaît deux fois (fin d'un quad, début du suivant) : sommets communs, mêmes hauteurs
      const U = []; for (const p of P) if (!U.length || p.s - U[U.length - 1].s > 1e-6) U.push(p);
      let i = 0;
      while (i < U.length - 1) {
        let best = i + 1;
        for (let j = i + 2; j < U.length; j++) {
          if (U[j - 1].m) break; // sommet de la polyligne entre i et j
          let ok = true;
          for (let m = i + 1; m < j && ok; m++) {
            const t = (U[m].s - U[i].s) / (U[j].s - U[i].s);
            const dA = U[i].hA + (U[j].hA - U[i].hA) * t - U[m].hA, dB = U[i].hB + (U[j].hB - U[i].hB) * t - U[m].hB;
            if (dA < -0.006 || dB < -0.006 || dA > 0.015 || dB > 0.015) ok = false;
          }
          if (!ok) break;
          best = j;
        }
        quadAt(U[i].s, U[best].s, U[i].hA, U[i].hB, U[best].hB, U[best].hA, offA, offB);
        i = best;
      }
      return;
    }
    // trait large (passage piéton, bande cyclable) ou à cheval sur deux parts : exactement sur le plan de la chaussée
    if (ROADP && ROADP.r === r) { onPlan(ROADP, s0, s1); return; }
    for (let i = qi0; i < Q.length; i += NQ) {
      if (qEnd(i)) break;
      const qa = Q[i], qb = Q[i + 1], a = Math.max(s0, qa), b = Math.min(s1, qb); if (b - a < 1e-3) continue;
      const o0 = Q[i + 2], o1 = Q[i + 3], dg = Q[i + 4], lo = Math.min(o0, o1), hi = Math.max(o0, o1);
      // part de la peinture dans ce quad en travers
      const pA = Math.min(hi, Math.max(lo, offA)), pB = Math.min(hi, Math.max(lo, offB)); if (Math.abs(pA - pB) < 1e-3) continue;
      const hA = Q[i + 5], hB = Q[i + 6], hC = Q[i + 7], hD = Q[i + 8], L = qb - qa || 1;
      // quad plan (ou relief sans pli) : un quad ; sinon la part de peinture est coupée par la diagonale du quad de
      // chaussée (v = u ou u + v = 1 en coordonnées du quad) : chaque morceau est sur UN triangle de la chaussée, à yOff
      // au-dessus partout (un passage piéton en travers d'un quad plié passait sous le bitume)
      if (!(hill && Math.abs(hA - hB - (hD - hC)) > 0.002)) { quadAt(a, b, H(i, a, pA), H(i, a, pB), H(i, b, pB), H(i, b, pA), pA, pB); continue; }
      const dv = o1 - o0 || 1, f = (s, o) => (dg ? (s - qa) / L + (o - o0) / dv - 1 : (o - o0) / dv - (s - qa) / L);
      const R4 = [[a, pA], [a, pB], [b, pB], [b, pA]];
      for (const sg of [1, -1]) {
        const P = [];
        for (let k = 0; k < 4; k++) {
          const U = R4[k], W = R4[(k + 1) % 4], fu = sg * f(U[0], U[1]), fw = sg * f(W[0], W[1]);
          if (fu >= 0) P.push(U);
          if ((fu >= 0) !== (fw >= 0)) { const t = fu / (fu - fw); P.push([U[0] + (W[0] - U[0]) * t, U[1] + (W[1] - U[1]) * t]); }
        }
        if (P.length < 3) continue;
        const id = P.map(([ss, o]) => { PT(r, Math.min(qb - 1e-4, Math.max(qa + 1e-4, ss)), o, pm); const y = H(i, ss, o) + yOff; return [pm.x, pm.z, B.v(pm.x, y, pm.z, mode >= 2 ? o : pm.x, mode >= 2 ? ss / period : pm.z, layer, bias, mode, col)]; });
        for (let k = 1; k + 1 < id.length; k++) {
          const A = id[0], Bp = id[k], C = id[k + 1], cr = (Bp[0] - A[0]) * (C[1] - A[1]) - (Bp[1] - A[1]) * (C[0] - A[0]);
          if (Math.abs(cr) < 1e-6) continue;
          if (cr < 0) B.tri(A[2], Bp[2], C[2]); else B.tri(A[2], C[2], Bp[2]);
        }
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
  let bufN = 0, S_ = null, ST_ = null, TOP_ = null, E = null;
  const bufs = (n) => { if (n > bufN) { bufN = Math.max(n, bufN * 2, 64); S_ = new Float64Array(bufN); ST_ = new Float64Array(bufN); TOP_ = new Uint8Array(bufN); E = new Float64Array(bufN); } };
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
    rc.nP = nP; rc.ri = r._i; rc.sA = wA; rc.sB = wB; if (frRec === rc) frRec = null;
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
  let frRec = null; const FRS = new Float64Array(2);
  function frame(s) {
    const F = rec.F, last = (rec.nP - 1) * 13;
    // (abscisse croissante dans la même tranche : le parcours reprend au morceau précédent, même résultat)
    let f = rec === frRec && s >= FRS[0] ? FRS[1] : 0;
    while (f < last && s > F[f + 1] + 1e-6) f += 13; // sommet : segment précédent (comme pointAtD)
    frRec = rec; FRS[0] = s; FRS[1] = f;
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
    // (tampons en constantes locales : boucles sans relecture des variables du module)
    bufs(n + 1); const e = E, S = S_, st = ST_, top = TOP_;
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
        // (cône des pentes admissibles tenu au fil des nœuds : contrôle direct des nœuds intermédiaires seulement quand la
        // pente touche un bord du cône, au lieu de les reprendre tous pour chaque bout candidat, en n³ sur une longue bande)
        KK = [K[0], K[1]];
        for (let p0 = 0; p0 + 2 < K.length;) {
          let best = p0 + 2, cLo = -Infinity, cHi = Infinity;
          for (let q = p0 + 4; q < K.length; q += 2) {
            const mq = q - 2, dm = K[mq] - K[p0], ca = (K[mq + 1] - SW_TOL - K[p0 + 1]) / dm, cb = (K[mq + 1] + 1e-6 - K[p0 + 1]) / dm;
            if (ca > cLo) cLo = ca; if (cb < cHi) cHi = cb;
            const sl = (K[q + 1] - K[p0 + 1]) / (K[q] - K[p0] || 1);
            let ok = sl > cLo + 1e-9 && sl < cHi - 1e-9;
            if (!ok && !(sl < cLo - 1e-9 || sl > cHi + 1e-9)) {
              ok = true;
              for (let m = p0 + 2; m < q; m += 2) { const w = K[p0 + 1] + ((K[q + 1] - K[p0 + 1]) * (K[m] - K[p0])) / (K[q] - K[p0] || 1); if (w > K[m + 1] + 1e-6 || w < K[m + 1] - SW_TOL) { ok = false; break; } }
            }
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
  /**
   * Triangle de surface au sol [x, y, z] (y = relief exact + décalage, linéaire entre les sommets) drapé sur le relief en
   * grille : coupé en 4 tant que son écart EXACT dépasse la tolérance du trottoir (bouts en biais d'un parvis de 25 m,
   * coins de trottoir des carrefours : un seul grand triangle plan s'enterrait ou flottait de 15 à 25 cm). Sans grille,
   * ou sommet dénivelé (tablier) : flatTri.
   */
  function drapeTri(A, Bp, C, layer, bias, col, depth = 0) {
    if (DRP && depth < 6) {
      const hA = baseHeightAt(A[0], A[2]), hB = baseHeightAt(Bp[0], Bp[2]), hC = baseHeightAt(C[0], C[2]);
      if (Math.abs(A[1] - hA) < 0.5 && Math.abs(Bp[1] - hB) < 0.5 && Math.abs(C[1] - hC) < 0.5) {
        const l2 = Math.max((A[0] - Bp[0]) ** 2 + (A[2] - Bp[2]) ** 2, (Bp[0] - C[0]) ** 2 + (Bp[2] - C[2]) ** 2, (C[0] - A[0]) ** 2 + (C[2] - A[2]) ** 2);
        DRP.st.w = TOL_WALK / TOL_WALK_DN;
        if (l2 > 2.25 && DRP.tri(A[0], A[2], hA, Bp[0], Bp[2], hB, C[0], C[2], hC) > TOL_WALK) {
          // milieux : relief exact + décalage moyen
          const m = (U, hU, W, hW) => { const x = (U[0] + W[0]) / 2, z = (U[2] + W[2]) / 2; return [x, baseHeightAt(x, z) + (U[1] - hU + W[1] - hW) / 2, z]; };
          const ab = m(A, hA, Bp, hB), bc = m(Bp, hB, C, hC), ca = m(C, hC, A, hA);
          drapeTri(A, ab, ca, layer, bias, col, depth + 1); drapeTri(ab, Bp, bc, layer, bias, col, depth + 1); drapeTri(ca, bc, C, layer, bias, col, depth + 1); drapeTri(ab, bc, ca, layer, bias, col, depth + 1);
          return;
        }
      }
    }
    flatTri(A, Bp, C, layer, bias, col);
  }
  /** Quad de surface au sol (A B C D en boucle) drapé : deux triangles drapeTri (diagonale A–C). */
  const drapeQuad = (A, Bp, C, D4, layer, bias, col) => { if (!DRP) { B.flatQuad(A, Bp, C, D4, layer, bias, col); return; } drapeTri(A, Bp, C, layer, bias, col); drapeTri(A, C, D4, layer, bias, col); };
  /** About de trottoir : face quasi verticale (5 cm de fruit) le long de la ligne de coupe (en biais), du trottoir à la chaussée. */
  function walkCap(r, sgn, si, so, w, d, ry) {
    const hw = r._hw;
    PT(r, si, 0, c0); offPt(c0, sgn * hw, pa); PT(r, so, 0, c1); offPt(c1, sgn * (hw + w), pb);
    const y0 = net.deckY(pa.x, pa.z, c0.x, c0.z, c0.e), y1 = net.deckY(pb.x, pb.z, c1.x, c1.z, c1.e);
    const ex = pa.dx * d * 0.05, ez = pa.dz * d * 0.05;
    // relief en grille, about au sol : coupé en n morceaux (sommets au relief exact) si sa corde s'écarte de plus de 8 mm
    // du relief (about de 12 m d'un parvis : le pied passait 7 cm sous le relief, sous le maillage du sol)
    let n = 1;
    if (DRP && c0.e === 0 && c1.e === 0) { DRP.st.up = DRP.st.dn = 0; DRP.seg(pa.x, pa.z, y0, pb.x, pb.z, y1); const dv = Math.max(DRP.st.up, -DRP.st.dn); if (dv > 0.008) n = Math.min(8, Math.ceil(Math.sqrt(dv / 0.008) * 1.5)); }
    if (n === 1) { B.flatQuad([pa.x, y0 + Y_WIN, pa.z], [pb.x, y1 + Y_WALK, pb.z], [pb.x + ex, y1 + ry - 0.01, pb.z + ez], [pa.x + ex, y0 + ry - 0.01, pa.z + ez], L_PLAIN, 5, CURB); return; }
    const ax = pa.x, az = pa.z, bx = pb.x, bz = pb.z;
    let px = ax, pz = az, py = y0, pt = Y_WIN;
    for (let k = 1; k <= n; k++) {
      const t = k / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t, y = k === n ? y1 : baseHeightAt(x, z), yt = Y_WIN + (Y_WALK - Y_WIN) * t;
      B.flatQuad([px, py + pt, pz], [x, y + yt, z], [x + ex, y + ry - 0.01, z + ez], [px + ex, py + ry - 0.01, pz + ez], L_PLAIN, 5, CURB);
      px = x; pz = z; py = y; pt = yt;
    }
  }
  /**
   * Trottoirs abaissés au ras du relief (Y_FLUSH) là où l'escalier d'un monument débouche sur un trottoir : la physique
   * des piétons est le relief (heightAt) ; un trottoir surélevé de 11 cm y engloutissait les pieds au sortir des marches
   * (escalier central du square Louise-Michel × rue du Cardinal-Dubois : 0,118 m). Rectangles en repère local du monument
   * (comme sacrecoeur.js : x vers la droite, z vers le bas du square), [x0, x1, z0, z1].
   */
  const FLUSH_LM = [['sacrecoeur', -8, 8, 76, 104]];
  const flushRects = [];
  for (const [id, x0, x1, z0, z1] of FLUSH_LM) { const l = ctx.LANDMARK_BY_ID?.[id]; if (l) flushRects.push({ x: l.x, z: l.z, cs: Math.cos(l.rot || 0), sn: Math.sin(l.rot || 0), x0, x1, z0, z1, R: Math.hypot(Math.max(-x0, x1), Math.max(-z0, z1)) }); }
  const inFlush = (X, Z) => { for (const f of flushRects) { const dx = X - f.x, dz = Z - f.z, lx = dx * f.cs - dz * f.sn, lz = dx * f.sn + dz * f.cs; if (lx >= f.x0 && lx <= f.x1 && lz >= f.z0 && lz <= f.z1) return true; } return false; };
  /** Plages [s0, s1] du trottoir de r (côté sgn) dont le milieu de la bande est dans un rectangle abaissé. */
  function flushIv(r, sA, sB, sgn) {
    if (!flushRects.length) return null;
    PT(r, (sA + sB) / 2, 0, pm);
    if (!flushRects.some((f) => Math.hypot(pm.x - f.x, pm.z - f.z) < f.R + (sB - sA) / 2 + r._hw + r._sw + 5)) return null;
    const out = [], o = sgn * (r._hw + r._sw / 2); let a = null;
    for (let s = sA; s <= sB + 1e-9; s += 0.25) {
      const u = Math.min(s, sB); PT(r, u, o, pm); const inz = inFlush(pm.x, pm.z);
      if (inz && a === null) a = u;
      if ((!inz || u >= sB) && a !== null) { const b = inz ? u : u - 0.25; if (b - a > 0.5) out.push(a, b); a = null; }
    }
    return out.length ? out : null;
  }
  /** [u, v] moins les plages fl : morceaux [a, b, abaissé ?]. */
  const splitFlush = (u, v, fl) => {
    if (!fl) return [[u, v, false]];
    const out = []; let a = u;
    for (let i = 0; i < fl.length; i += 2) {
      const f0 = Math.max(u, fl[i]), f1 = Math.min(v, fl[i + 1]); if (!(f1 - f0 > 1e-3)) continue;
      if (f0 - a > 1e-3) out.push([a, f0, false]);
      out.push([f0, f1, true]); a = f1;
    }
    if (v - a > 1e-3) out.push([a, v, false]);
    return out;
  };
  const Y_FLUSH = Y_ROAD;
  /** Trottoirs de r sur [sA, sB] (bandes de walkRuns) : bordure, trottoir, raccord arrière, abouts. */
  function sidewalks(r, sA, sB, ry) {
    const hw = r._hw, sw = r._sw;
    for (let side = 0; side < 2; side++) {
      const sgn = side ? -1 : 1;
      // corps du trottoir depuis le bord de chaussée hw, son bord intérieur 1,5 cm plus bas (Y_WIN, pente invisible vers
      // la bordure) : il passe SOUS le dessus de bordure (Y_CURB) à 1,7 cm au moins, et là où le dessus
      // est omis (coin d'une route prioritaire), c'est lui qui se voit (pas de liseré nu, sans pièce de plus)
      const runs = walkRuns(r, sA, sB, sgn), inner = sgn * (hw + 0.25), body = sgn * hw, tops = runs.tops;
      if (DR && runs.length) {
        let lo = Infinity, hi = -Infinity; for (const R of runs) { lo = Math.min(lo, R[0], R[6]); hi = Math.max(hi, R[1], R[7]); }
        for (const t of tops) { lo = Math.min(lo, t[0]); hi = Math.max(hi, t[1]); }
        // relief en grille : plan propre à ce trottoir (bordure, corps en k parts égales : parvis de 25 m sur la butte ;
        // raccord arrière jusqu'à 0,9 m au-delà), écart TOL_WALK
        band((k) => (sgn > 0 ? evenLines(hw, hw + sw, k) : evenLines(-(hw + sw), -hw, k)), 1, Math.max(1, Math.ceil(sw / 1.5)), false, lo, hi, TOL_WALK, TOL_WALK_DN);
      }
      const fl = flushIv(r, sA, sB, sgn), DR0 = DR;
      for (let t = 0; t < tops.length; t++) for (const [u, v, f] of splitFlush(tops[t][0], tops[t][1], fl)) if (!f) ribbon(r, u, v, sgn * hw, Y_CURB, inner, Y_CURB, L_PLAIN, 5, CURB); // dessus de bordure (granit)
      for (let q = 0; q < runs.length; q++) {
        const R = runs[q], b = R[0], a = R[1], cap0 = R[3], cap1 = R[4], K = R[5], bo = R[6], ao = R[7];
        // face de bordure (relief en grille : pied 3 cm sous la chaussée, dont la découpe diffère de celle du trottoir) ;
        // trottoir abaissé : ni face ni dessus de bordure, abouts aux deux bouts de la plage
        for (const [u, v, f] of splitFlush(b, a, fl)) {
          if (!f) { ribbon(r, u, v, sgn * (hw - 0.03), DRP ? ry - 0.03 : ry, sgn * hw, Y_CURB, L_PLAIN, 5, CURB); continue; }
          const wAt = (s) => { let w = K[1]; for (let j = 0; j + 3 < K.length; j += 2) if (s >= K[j] && s <= K[j + 2]) { w = K[j + 1] + ((K[j + 3] - K[j + 1]) * (s - K[j])) / (K[j + 2] - K[j] || 1); break; } return w; };
          if (u > b + 1e-3) walkCap(r, sgn, u, u, wAt(u), 1, ry);
          if (v < a - 1e-3) walkCap(r, sgn, v, v, wAt(v), -1, ry);
        }
        // là où le dessus de bordure est omis (coin d'une route prioritaire, voir walkRuns), le corps du trottoir, qui part
        // du bord de chaussée, couvre la bande de 0,25 m : pas de liseré nu au coin, sans pièce de plus
        // bouts en biais : triangle entre le bord intérieur (b ou a) et le bord extérieur (bo ou ao)
        const wA = K[1], wB = K[K.length - 1];
        if (bo - b > 0.02) drapeTri(surfPt(r, b, body, Y_WIN), surfPt(r, bo, body, Y_WIN), surfPt(r, bo, sgn * (hw + wA), Y_WALK), L_SIDEWALK, 4, WALK);
        if (a - ao > 0.02) drapeTri(surfPt(r, ao, body, Y_WIN), surfPt(r, a, body, Y_WIN), surfPt(r, ao, sgn * (hw + wB), Y_WALK), L_SIDEWALK, 4, WALK);
        // corps : plateaux et biseaux, trottoir puis raccord arrière en pente douce
        for (let j = 0; j + 3 < K.length; j += 2) {
          const u0 = K[j], w00 = K[j + 1], v0 = K[j + 2], w10 = K[j + 3]; if (v0 - u0 < 0.02) continue;
          for (const [u, v, f] of splitFlush(u0, v0, fl)) {
            const w0 = w00 + ((w10 - w00) * (u - u0)) / (v0 - u0), w1 = w00 + ((w10 - w00) * (v - u0)) / (v0 - u0), yb = f ? Y_FLUSH : Y_WALK;
            // trottoir abaissé : relief exact aux sommets (tracé hors plan de bande, tolérance 1,2 cm), pas de plan à ±5 cm
            if (f) DR = null;
            ribbon(r, u, v, body, f ? Y_FLUSH : Y_WIN, sgn * (hw + w0), yb, L_SIDEWALK, 4, WALK, 0, 1, body, sgn * (hw + w1));
            // (pas de raccord au-dessus de l'eau sur un pont : le parapet borde le trottoir)
            if (!(r.bridge && water.test(PT(r, (u + v) / 2, sgn * (hw + (w0 + w1) / 2 + 0.45), pm).x, pm.z))) {
              RAC = true; ribbon(r, u, v, sgn * (hw + w0), yb, sgn * (hw + w0 + 0.9), Y_RAC, L_SIDEWALK, 4, WALK, 0, 1, sgn * (hw + w1), sgn * (hw + w1 + 0.9)); RAC = false;
            }
            DR = DR0;
          }
        }
        // abouts : face quasi verticale (5 cm de fruit) le long de la ligne de coupe (en biais), du trottoir à la chaussée
        if (cap0) walkCap(r, sgn, b, bo, wA, -1, ry);
        if (cap1) walkCap(r, sgn, a, ao, wB, 1, ry);
      }
    }
  }

  // tronçons de r dans les tuiles ([sA, sB], dans l'ordre), et plan de la chaussée de l'un d'eux (comme roadPiece)
  let PIECES = null;
  function roadPieces(r) {
    if (!PIECES) { PIECES = new Map(); for (const list of net.tilePieces.values()) for (const [ri, a, b] of list) { let l = PIECES.get(ri); if (!l) PIECES.set(ri, (l = [])); l.push([a, b]); } for (const l of PIECES.values()) l.sort((p, q) => p[0] - q[0]); }
    return PIECES.get(r._i) || [];
  }
  function roadPlan(r, sA, sB) {
    const save = DR; let PL = null;
    if (drapeFor(r, sA, sB)) { band((k) => evenLines(-r._hw, r._hw, k), 1, 8, true, sA, sB, TOL_DRAPE, TOL_DN[r._cls] ?? TOL_DRAPE_DN); if (DR.K) PL = { r, sA, sB, subs: DR.subs }; }
    DR = save; return PL;
  }
  // ------------------------------------------------------------------ un tronçon de route dans la tuile
  function roadPiece(col, r, sA, sB) {
    ptGen++;
    const pave = r._surf === 'sett', hw = r._hw, sw = r._sw;
    const [ry, rb] = ROAD_CLASS[r._cls]; r._y = ry; r._pave = pave;
    const baseL = pave ? L_PAVE : L_ASPHALT;
    // relief en grille : plan de la chaussée (k parts égales en travers : avenues larges), puis un par trottoir
    if (drapeFor(r, sA, sB)) band((k) => evenLines(-hw, hw, k), 1, 8, true, sA, sB, TOL_DRAPE, TOL_DN[r._cls] ?? TOL_DRAPE_DN);
    ROADQ = REC = []; ribbon(r, sA, sB, hw, ry, -hw, ry, baseL, rb, WHITE); REC = null;
    // quads rangés par abscisse (cas normal : un seul ruban, tranche après tranche) : la peinture n'en parcourt qu'une fenêtre
    { let ok = true; for (let i = 12; i < ROADQ.length && ok; i += 12) ok = ROADQ[i] >= ROADQ[i - 12] && ROADQ[i + 1] >= ROADQ[i - 11]; ROADQ.sorted = ok; }
    // plan de la chaussée, pour la peinture (les trottoirs posent le leur dans DR)
    ROADP = DR && DR.r === r && DR.K ? { r, sA, sB, subs: DR.subs } : null;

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

    DR = null;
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
      // sol évidé au-dessus d'une rampe peu profonde (levels.voidedAt) : murets et couronnement comme une tranchée
      const vd = em < 0.25 && !!levels && !!levels.voidedAt && levels.voidedAt(r._i, a, b);
      if (Math.abs(em) < 0.25 && !vd) { prevCovered = null; prevVia = null; return; }
      // accotement jusqu'au bord de l'ouvrage (routes sans trottoir)
      if (sw <= 0) for (const sg of [1, -1]) ribbon(r, a, b, sg * hw, ry, sg * (W + 0.25), ry, L_ASPHALT, r._cls + 1, [225, 225, 225]);
      if (em > 0 && !vd) {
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
            const ta = covered ? cu : Math.max(yu - 0.04, baseHeightAt(pa.x, pa.z) + 0.02), tb = covered ? cv : Math.max(yv - 0.04, baseHeightAt(pb.x, pb.z) + 0.02);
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
      // relief en grille : découpe partagée (plateforme, traverses, rails) ; tram sur chaussée : tolérance serrée
      if (drapeFor(rl, sA, sB, tram)) band((k) => evenLines(-2.6, 2.6, k), 2, 4, tram, sA, sB, TOL_DRAPE, TOL_DRAPE_DN);
      if (tram) ribbon(rl, sA, sB, 1.35, Y_ZONE, -1.35, Y_ZONE, L_PAVE, 4, [205, 200, 190]);
      else {
        // plateforme ferroviaire : ballast légèrement surélevé, traverses
        ribbon(rl, sA, sB, 1.9, 0.22, -1.9, 0.22, L_GRAVEL, 4, [118, 108, 100]);
        for (const sg of [1, -1]) ribbon(rl, sA, sB, sg * 1.9, 0.22, sg * 2.6, Y_GROUND + 0.006, L_GRAVEL, 4, [118, 108, 100]);
        ribbon(rl, sA, sB, 1.25, 0.235, -1.25, 0.235, L_GRAVEL, 5, [70, 52, 40], 2, 0.62);
      }
      const yr = tram ? Y_PAINT : 0.3;
      for (const o of [0.7175, -0.7175]) ribbon(rl, sA, sB, o + 0.05, yr, o - 0.05, yr, L_PLAIN, 6, STEEL, 4);
      DR = null;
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
  /**
   * Disque de surface (place revêtue, îlot) au sol : relief en grille, grille polaire (DRP.disc) qui suit le relief à tol
   * près, sommets sur le relief exact ; sans grille, éventail (fan). Retourne le nombre de secteurs (bordure assortie).
   * L'éventail d'un disque de 110 m passait sous le dôme du relief (corde sous le plateau de l'Étoile : pavage caché).
   */
  function disc(x, z, R, yOff, layer, bias, col, N0, tol) {
    const m = DRP && DRP.disc(x, z, R, N0, tol);
    if (!m) { fan(x, z, R, yOff, 0, layer, bias, col, N0); return N0; }
    const { N, nr, diag } = m, ring = [];
    const vx = (px, pz) => B.v(px, baseHeightAt(px, pz) + yOff, pz, px, pz, layer, bias, 0, col);
    const up = (i0, i1, i2) => { const p = B.pos; const cr = (p[i1 * 3] - p[i0 * 3]) * (p[i2 * 3 + 2] - p[i0 * 3 + 2]) - (p[i1 * 3 + 2] - p[i0 * 3 + 2]) * (p[i2 * 3] - p[i0 * 3]); if (cr < 0) B.tri(i0, i1, i2); else B.tri(i0, i2, i1); };
    for (let j = 1; j <= nr; j++) { const r = (R * j) / nr, row = []; for (let i = 0; i < N; i++) { const a = (i / N) * Math.PI * 2; row.push(vx(x + Math.cos(a) * r, z + Math.sin(a) * r)); } ring.push(row); }
    const c = vx(x, z);
    for (let i = 0; i < N; i++) up(c, ring[0][i], ring[0][(i + 1) % N]);
    for (let j = 1; j < nr; j++) for (let i = 0; i < N; i++) {
      // quad (anneau j-1, i) (anneau j, i) (anneau j, i+1) (anneau j-1, i+1), diagonale choisie par DRP.disc
      const i1 = (i + 1) % N, a = ring[j - 1][i], b = ring[j][i], cc = ring[j][i1], d = ring[j - 1][i1];
      if (diag[j * N + i]) { up(a, b, d); up(b, cc, d); } else { up(a, b, cc); up(a, cc, d); }
    }
    return N;
  }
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
    // d'une arête de plus de 1,5 m (relief en grille : écart exact, arêtes dès 0,5 m : sur les plis raides de Montmartre
    // un triangle de 1,5 m s'écartait encore de 2,6 cm) : les rubans dessous suivent le relief, les pièces de carrefour aussi (sinon deux
    // classes de chaussée à 8 mm l'une de l'autre se croisent en pente)
    const flatEnough = ev === 0 && !heightmap && Math.abs(baseHeightAt(px, pz)) < 0.02; // Paris à plat : rien à subdiviser
    // relief en grille, nœud au sol : écart EXACT du triangle au relief (DRP.tri) au lieu du milieu des arêtes à 3 mm (qui
    // se déclenchait sur le bruit du MNT et laissait de grands triangles plans à travers les plis de la grille, aspect
    // « origami ») ; tolérance serrée seulement si la pastille côtoie une autre classe de revêtement ou une place revêtue
    const exactJ = !!DRP && ev === 0;
    let tolJ = -1;
    const subTri = (A, Bp, C, yOff, layer, bias, depth = 0, tl = 0) => {
      if (exactJ) {
        // les pièces de classe basse sont déjà privées de l'emprise des chaussées de classe plus haute (shave) : seule une
        // place revêtue voisine (disque 8 mm au-dessus) ou le pavage reposé par-dessus (tl) demandent la tolérance serrée
        if (tolJ < 0) tolJ = zoneNear ? TOL_TIGHT : TOL_DRAPE;
        const l2 = Math.max((A[0] - Bp[0]) ** 2 + (A[1] - Bp[1]) ** 2, (Bp[0] - C[0]) ** 2 + (Bp[1] - C[1]) ** 2, (C[0] - A[0]) ** 2 + (C[1] - A[1]) ** 2);
        // écart vers le bas selon la classe (piétonne pavée 0,8 cm au-dessus du relief : jamais sous le sol)
        DRP.st.w = tl || tolJ <= TOL_TIGHT ? 1 : TOL_DRAPE / (yOff < Y_SETT - 1e-6 ? TOL_DN[0] : yOff < Y_ROAD - 1e-6 ? TOL_DN[1] : TOL_DN[2]);
        if (depth < 6 && l2 > 0.25 && DRP.triBound(A[0], A[1], Bp[0], Bp[1], C[0], C[1]) * Math.max(1, DRP.st.w) > (tl || tolJ) && DRP.tri(A[0], A[1], JY(A[0], A[1]), Bp[0], Bp[1], JY(Bp[0], Bp[1]), C[0], C[1], JY(C[0], C[1])) > (tl || tolJ)) {
          const m = (U, W) => [(U[0] + W[0]) / 2, (U[1] + W[1]) / 2], ab = m(A, Bp), bc = m(Bp, C), ca = m(C, A);
          subTri(A, ab, ca, yOff, layer, bias, depth + 1, tl); subTri(ab, Bp, bc, yOff, layer, bias, depth + 1, tl); subTri(ca, bc, C, yOff, layer, bias, depth + 1, tl); subTri(ab, bc, ca, yOff, layer, bias, depth + 1, tl);
          return;
        }
      } else if (!flatEnough && depth < 5) {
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
            drapeQuad(P(Q[0]), P(Q[1]), P(Q[2]), P(Q[3]), L_SIDEWALK, 4, WALK);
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
            drapeQuad(P(Q[0]), P(Q[1]), P(Q[2]), P(Q[3]), L_SIDEWALK, 4, WALK);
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
        if (cr < 0) subTri(A, Bp, C, Y_ZONE, L_PAVE, 4, 0, TOL_TIGHT); else subTri(A, C, Bp, Y_ZONE, L_PAVE, 4, 0, TOL_TIGHT);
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
    let n = 0, tY = performance.now();
    // tranches courtes (plans de bande, pastilles exactes) : la main est rendue après chaque tronçon, et dans les pastilles
    // et les places dès ~0,5 ms de travail
    const due = () => performance.now() - tY > 0.5;
    for (const [ri, sA, sB] of net.tilePieces.get(key) || []) { B = mine; roadPiece(col, roads[ri], sA, sB); n++; yield; tY = performance.now(); }
    B = mine;
    // pastilles aux carrefours (comblent les coins entre rubans, voir junctionPatch)
    for (const e of net.tileJunctions.get(key) || []) { junctionPatch(e); if (due()) { yield; tY = performance.now(); B = mine; } }
    yield; tY = performance.now(); B = mine;
    // places entièrement revêtues : disque pavé + plateau central surélevé à bordure de granit
    for (const q of net.tileZones.get(key) || []) {
      // au-dessus de tous les rubans : pavage uniforme, sans raccords (tolérance serrée : 8 mm au-dessus du bitume)
      disc(q.x, q.z, q.r, Y_ZONE, L_PAVE, 4, WHITE, 64, TOL_TIGHT);
      if (due()) { yield; tY = performance.now(); B = mine; }
      if (q.island) {
        const N = disc(q.x, q.z, q.island, Y_WALK, L_PAVE, 4, [215, 208, 196], 64, TOL_WALK);
        // bordure : sommets sur le relief exact (au lieu de la hauteur du centre pour tout le tour : sur le plateau en dôme
        // de l'Étoile elle flottait de 0,3 à 0,7 m), mêmes secteurs que l'îlot
        for (let i = 0; i < N; i++) {
          const a0 = (i / N) * Math.PI * 2, a1 = ((i + 1) / N) * Math.PI * 2;
          const P = (a, R, y) => { const x = q.x + Math.cos(a) * R, z = q.z + Math.sin(a) * R; return [x, baseHeightAt(x, z) + y, z]; };
          B.flatQuad(P(a0, q.island + 0.35, Y_ZONE), P(a1, q.island + 0.35, Y_ZONE), P(a1, q.island, Y_CURB), P(a0, q.island, Y_CURB), L_PLAIN, 5, CURB);
        }
      }
      if (due()) { yield; tY = performance.now(); B = mine; }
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
    /** Débogage / tests : géométrie de tous les tronçons de la route d'indice ri (chaussée, marquages, trottoirs). */
    debugRoad(ri) { const prev = B; B = new SurfBuilder(256); const col = []; for (const l of net.tilePieces.values()) for (const [i, a, b] of l) if (i === ri) roadPiece(col, roads[ri], a, b); const g = { pos: B.pos, surf: B.surf, idx: B.idx }; B = prev; DR = null; return g; },
    hasGroup: (ix, iz, k) => { for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) if (hasOne(ix * k + a, iz * k + b)) return true; return false; },
    has: (ix, iz) => { const k = tileKeyI(ix, iz); return net.tilePieces.has(k) || net.tileJunctions.has(k) || net.tileZones.has(k) || railPieces.has(k); },
    stone: L_STONE,
  };
}
