// Réseau routier : index spatial typé sur les segments (toute la ville, instantané partout), requêtes
// (roadAt, plus proche point, point aléatoire), continuités entre tronçons, découpe aux carrefours,
// niveaux superposés (`ele` par sommet) et répartition des tronçons par tuile pour la construction paresseuse.
import { baseHeightAt } from '@shared/terrain.js';
import { mulberry32, TILE, tileKey } from './util.js';

const CELL = 48, PAD = 8;
const LEVEL_GAP = 2.2; // deux chaussées à plus de 2,2 m d'écart vertical ne se « voient » pas (pont / rue en dessous)
// Seuil des tests de raccord des OUVRAGES (parapets, garde-corps, rives) : aligné sur levels.js (GAP = 3 m), qui fond en
// une seule surface deux chaussées à moins de 3 m d'écart. Avec 2,2 m, une bretelle à 2,5 m sous un tablier était
// fondue dans la surface (physique) mais restait « séparée » pour le parapet, qui tombait alors en travers de la voie.
// LEVEL_GAP (roadAt, roadAtPad, edgeDistance : physique et placement) reste à 2,2 m : la physique ne change pas.
export const JOIN_GAP = 3.0;

export function sidewalkWidth(r) {
  if (r.kind === 'pedestrian' || r.kind === 'motorway' || r.kind === 'trunk' || r.kind === 'ramp') return 0;
  if (r.kind === 'avenue' || r.kind === 'boulevard') return r.width >= 9 ? 5 : 4;
  if (r.kind === 'quay') return 3;
  return r.width >= 9 ? 3.2 : 2.3;
}

function applyProfile(r, profile) {
  let p = null;
  for (const [re, prof] of profile.roadProfiles || []) if (re.test(r.name || '')) { p = prof; break; }
  r._w = r.width; r._lanes = r.lanes | 0;
  r._mw = r.kind === 'motorway' || r.kind === 'trunk' || r.kind === 'ramp';
  r._trees = r.kind === 'pedestrian' || r._mw ? 0 : (r.kind === 'avenue' || r.kind === 'boulevard' || r.kind === 'quay') ? 1 : 0;
  r._surf = r.kind === 'pedestrian' ? 'sett' : 'asphalt';
  let sw = sidewalkWidth(r);
  if (p) {
    if (p.width && !r.oneway && r.width < p.width) { r._w = p.width; r._lanes = p.lanes || r._lanes; }
    if (p.sidewalk) sw = p.sidewalk;
    if (p.trees !== undefined) r._trees = p.trees;
    if (p.surface) r._surf = p.surface;
  }
  // données enrichies (contrats v3 / v5) : prioritaires sur les valeurs par défaut
  if (typeof r.sidewalk === 'number' && r.sidewalk >= 0 && r.kind !== 'pedestrian' && !r._mw) sw = Math.min(25, r.sidewalk);
  if (r.surface === 'sett' || r.surface === 'paving_stones' || r.surface === 'cobblestone') r._surf = 'sett'; else if (r.surface === 'asphalt' && !(p && p.surface)) r._surf = 'asphalt';
  if (typeof r.treeLined === 'boolean' && !(p && p.trees !== undefined)) r._trees = r.treeLined ? Math.max(1, r._trees) : 0;
  // voies de desserte (parkings, zones d'activité, aéroport), sites propres bus, boucles de demi-tour : ni trottoir ni arbres
  if (r.service || r.busway || r.uturn) { sw = 0; r._trees = 0; }
  if (sw < (profile.minSidewalk || 0)) sw = 0; // un « trottoir » de quelques décimètres n'est qu'une bordure : pas de ruban
  if (r.bridge || r._mw || r.tunnel) r._trees = 0;
  if (r._mw) r._surf = 'asphalt';
  r._sw = r.kind === 'pedestrian' || r._mw ? 0 : sw;
  r._hw = Math.max(1.2, r._w / 2);
}

const KEYS = ['_plaza', '_hpv', '_i', '_hw', '_sw', '_ped', '_cum', '_len', '_seg0', '_contA', '_contB', '_mx', '_mz', '_runs', '_hill', '_pave', '_w', '_lanes', '_trees', '_surf', '_y', '_ele', '_mw', '_info', '_cls', '_rb', '_eadj'];

export function createRoadNet(ctx, profile) {
  const roads = (ctx.worldData.roads || []).filter((r) => r.points && r.points.length >= 2);
  // --- données dérivées par route
  let nSeg = 0, x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, nLeveled = 0;
  for (let i = 0; i < roads.length; i++) {
    const r = roads[i];
    // champs dérivés non énumérables : les objets route restent « propres » (JSON, Object.keys) pour les autres modules
    for (const k of KEYS) Object.defineProperty(r, k, { value: undefined, writable: true, enumerable: false, configurable: true });
    r._i = i; applyProfile(r, profile);
    r._ped = r.kind === 'pedestrian';
    const n = r.points.length, cum = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const p = r.points[k];
      if (k) cum[k] = cum[k - 1] + Math.hypot(p[0] - r.points[k - 1][0], p[1] - r.points[k - 1][1]);
      if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < z0) z0 = p[1]; if (p[1] > z1) z1 = p[1];
    }
    r._cum = cum; r._len = cum[n - 1]; r._seg0 = nSeg; nSeg += n - 1;
    r._contA = -1; r._contB = -1;
    // élévation par sommet (pont routier, rampe, trémie) : null si la route reste au sol
    r._ele = null;
    if (Array.isArray(r.ele) && r.ele.length === n) { let any = false; for (let k = 0; k < n; k++) if (Math.abs(r.ele[k]) > 0.05) { any = true; break; } if (any) { r._ele = Float32Array.from(r.ele, (v) => +v || 0); nLeveled++; } }
    if (r._ele) {
      // ouvrages : pas de large esplanade sur un tablier ni au fond d'une trémie (le trottoir réel reste au niveau du sol)
      let mn = 0; for (let k = 0; k < n; k++) if (r._ele[k] < mn) mn = r._ele[k];
      r._sw = mn < -1 ? 0 : Math.min(r._sw, 1.8);
      // trémie à une voie : chaussée à la largeur de la voie (la largeur des données est celle de l'avenue en surface)
      if (mn < -1.5 && r.oneway && (r.lanes | 0) <= 1 && r._w > 5) { r._w = 4.6; r._hw = 2.3; r._lanes = 1; }
    }
    r._cls = r._surf === 'sett' ? (r._ped ? 0 : 1) : 2; // classe de revêtement : 0 piétonne pavée, 1 pavée, 2 bitume
  }
  if (!roads.length) { x0 = z0 = -100; x1 = z1 = 100; }
  const sax = new Float32Array(nSeg), saz = new Float32Array(nSeg), sbx = new Float32Array(nSeg), sbz = new Float32Array(nSeg);
  const shw = new Float32Array(nSeg), sroad = new Int32Array(nSeg), se0 = new Float32Array(nSeg), se1 = new Float32Array(nSeg), scov = new Float32Array(nSeg);
  // --- grille CSR (tableaux typés) : pour chaque case, les segments dont la boîte élargie la touche
  const gx0 = Math.floor((x0 - 64) / CELL), gz0 = Math.floor((z0 - 64) / CELL);
  const gw = Math.floor((x1 + 64) / CELL) - gx0 + 1, gh = Math.floor((z1 + 64) / CELL) - gz0 + 1;
  const cellStart = new Int32Array(gw * gh + 1);
  const eachCell = (s, fn) => {
    const e = shw[s] + PAD;
    const cx0 = Math.floor((Math.min(sax[s], sbx[s]) - e) / CELL) - gx0, cx1 = Math.floor((Math.max(sax[s], sbx[s]) + e) / CELL) - gx0;
    const cz0 = Math.floor((Math.min(saz[s], sbz[s]) - e) / CELL) - gz0, cz1 = Math.floor((Math.max(saz[s], sbz[s]) + e) / CELL) - gz0;
    for (let cz = Math.max(0, cz0); cz <= Math.min(gh - 1, cz1); cz++) for (let cx = Math.max(0, cx0); cx <= Math.min(gw - 1, cx1); cx++) fn(cz * gw + cx);
  };
  for (const r of roads) for (let k = 0; k < r.points.length - 1; k++) {
    const s = r._seg0 + k, a = r.points[k], b = r.points[k + 1];
    sax[s] = a[0]; saz[s] = a[1]; sbx[s] = b[0]; sbz[s] = b[1]; shw[s] = r._hw; sroad[s] = r._i;
    scov[s] = r._hw + Math.min(7, r._sw + (r._sw > 0 ? 0.55 : 0.8));
    if (r._ele) { se0[s] = r._ele[k]; se1[s] = r._ele[k + 1]; }
    eachCell(s, (c) => { cellStart[c + 1]++; });
  }
  // longueur et direction unitaire de chaque segment (rayCapsule, lineCapsule : mêmes valeurs, calculées une fois)
  const sL = new Float64Array(nSeg), sux = new Float64Array(nSeg), suz = new Float64Array(nSeg);
  for (let s = 0; s < nSeg; s++) { const ux0 = sbx[s] - sax[s], uz0 = sbz[s] - saz[s], L = Math.hypot(ux0, uz0); sL[s] = L; if (L > 1e-6) { sux[s] = ux0 / L; suz[s] = uz0 / L; } }
  for (let c = 0; c < gw * gh; c++) cellStart[c + 1] += cellStart[c];
  const cellItems = new Int32Array(cellStart[gw * gh]);
  { const fill = cellStart.slice(0, gw * gh); for (let s = 0; s < nSeg; s++) eachCell(s, (c) => { cellItems[fill[c]++] = s; }); }
  // --- voies qui traversent une place (profile.plazaRoads + polygones plazas des données, peints en pavage par masks.js) :
  // la place est un seul pavage, sans trottoirs ni bordures au milieu (S4).
  const plazas = (ctx.worldData.plazas || []).filter((p) => Array.isArray(p.polygon) && p.polygon.length >= 3).map((p) => {
    let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity; for (const q of p.polygon) { a = Math.min(a, q[0]); b = Math.max(b, q[0]); c = Math.min(c, q[1]); d = Math.max(d, q[1]); }
    return { poly: p.polygon, x0: a, x1: b, z0: c, z1: d };
  });
  const inPoly = (pl, x, z) => { if (x < pl.x0 || x > pl.x1 || z < pl.z0 || z > pl.z1) return false; let ins = false; const P = pl.poly; for (let i = 0, k = P.length - 1; i < P.length; k = i++) { const xi = P[i][0], zi = P[i][1], xk = P[k][0], zk = P[k][1]; if ((zi > z) !== (zk > z) && x < ((xk - xi) * (z - zi)) / (zk - zi) + xi) ins = !ins; } return ins; };
  // grille (64 m) des places : requêtes ponctuelles rapides (inPlaza)
  const PG = 64, plazaGrid = new Map(), pgk = (cx, cz) => (cx + 4096) * 8192 + cz + 4096;
  for (const pl of plazas) for (let cx = Math.floor(pl.x0 / PG); cx <= Math.floor(pl.x1 / PG); cx++) for (let cz = Math.floor(pl.z0 / PG); cz <= Math.floor(pl.z1 / PG); cz++) { const k = pgk(cx, cz); let a = plazaGrid.get(k); if (!a) plazaGrid.set(k, (a = [])); a.push(pl); }
  /** Le point est-il dans le polygone d'une place (données plazas) ? */
  const inPlaza = (x, z) => { const a = plazaGrid.get(pgk(Math.floor(x / PG), Math.floor(z / PG))); if (a) for (const pl of a) if (inPoly(pl, x, z)) return true; return false; };
  /** Une place (boîte englobante de son polygone) touche-t-elle le rectangle [x0, x1] × [z0, z1] ? */
  const plazaNear = (x0, z0, x1, z1) => {
    if (!plazas.length) return false;
    for (let cx = Math.floor(x0 / PG); cx <= Math.floor(x1 / PG); cx++) for (let cz = Math.floor(z0 / PG); cz <= Math.floor(z1 / PG); cz++) {
      const a = plazaGrid.get(pgk(cx, cz)); if (a) for (const pl of a) if (pl.x0 <= x1 && pl.x1 >= x0 && pl.z0 <= z1 && pl.z1 >= z0) return true;
    }
    return false;
  };
  if (profile.plazaRoads) {
    if (plazas.length) for (const r of roads) {
      if (r._ele || r._mw || r.bridge || !profile.plazaRoads.test(r.name || '')) continue;
      let n = 0, inn = 0;
      for (let k = 0; k < r.points.length - 1; k++) { const a = r.points[k], b = r.points[k + 1]; for (const t of [0.25, 0.75]) { const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t; n++; if (inPlaza(x, z)) inn++; } }
      // drapeau seul (lu par streets.js : ni trottoir ni bordure ni marquage) ; revêtement, largeur de trottoir (_sw, lue
      // par les bâtiments, le mobilier, la végétation) et arbres inchangés : une place routière (Alma) reste en bitume
      if (n && inn / n >= 0.5) r._plaza = true;
    }
  }
  /** Indice de case de (x,z), ou -1 hors grille. */
  const cellOf = (x, z) => { const cx = Math.floor(x / CELL) - gx0, cz = Math.floor(z / CELL) - gz0; return cx < 0 || cz < 0 || cx >= gw || cz >= gh ? -1 : cz * gw + cx; };

  // distance² point-segment + paramètre
  let _t = 0;
  function segDist2(s, x, z) {
    const ax = sax[s], az = saz[s], dx = sbx[s] - ax, dz = sbz[s] - az;
    const l2 = dx * dx + dz * dz;
    let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t; _t = t;
    const px = ax + dx * t - x, pz = az + dz * t - z;
    return px * px + pz * pz;
  }
  const segE = (s) => se0[s] + (se1[s] - se0[s]) * _t; // élévation du segment au paramètre de la dernière projection
  /** Distance entre les segments [a, b] et [c, d] (0 s'ils se croisent). */
  function segSegD(ax, az, bx, bz, cx, cz, dx, dz) {
    const o1 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax), o2 = (bx - ax) * (dz - az) - (bz - az) * (dx - ax);
    const o3 = (dx - cx) * (az - cz) - (dz - cz) * (ax - cx), o4 = (dx - cx) * (bz - cz) - (dz - cz) * (bx - cx);
    if (o1 * o2 < 0 && o3 * o4 < 0) return 0;
    return Math.sqrt(Math.min(ps2(ax, az, cx, cz, dx, dz), ps2(bx, bz, cx, cz, dx, dz), ps2(cx, cz, ax, az, bx, bz), ps2(dx, dz, ax, az, bx, bz)));
  }
  function ps2(x, z, ux, uz, vx, vz) { const ex = vx - ux, ez = vz - uz, l2 = ex * ex + ez * ez; let t = l2 > 0 ? ((x - ux) * ex + (z - uz) * ez) / l2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t; const qx = ux + ex * t - x, qz = uz + ez * t - z; return qx * qx + qz * qz; }

  // --- continuités : deux extrémités seules sur un même nœud (et au même niveau) = même rue qui continue
  const nodeMap = new Map();
  const nkey = (p, e) => Math.round(p[0] * 5) * 200003 + Math.round(p[1] * 5) + Math.round(e / 3) * 7919;
  for (const r of roads) {
    const n = r.points.length;
    for (let k = 0; k < n; k++) {
      const ev = r._ele ? r._ele[k] : 0, key = nkey(r.points[k], ev);
      let e = nodeMap.get(key); if (!e) nodeMap.set(key, (e = { arms: 0, ends: [], rk: [], p: r.points[k], e: ev, maxHw: 0, hwc: [0, 0, 0], ped: true, cls: 0, tun: false }));
      e.cls = Math.max(e.cls, r._cls);
      if (r._hw > e.hwc[r._cls]) e.hwc[r._cls] = r._hw; // demi-largeur maximale PAR classe de revêtement (pastille)
      e.rk.push(r._i, k);
      const isEnd = k === 0 || k === n - 1;
      e.arms += isEnd ? 1 : 2; if (isEnd) e.ends.push([r._i, k === 0 ? 0 : 1]);
      if (r._hw > e.maxHw) e.maxHw = r._hw; if (!r._ped) e.ped = false; if (r.tunnel) e.tun = true;
      if (r._ele && Math.abs(ev) > 0.05) (e.lv || (e.lv = [])).push(r._i, k);
    }
  }
  // places entièrement revêtues (disque pavé, pas de trottoirs ni d'arbres dedans), fournies par le profil de la ville
  const zones = profile.zones ? profile.zones(ctx, roads) : [];
  const inZone = zones.length ? (x, z, pad = 0) => { for (const q of zones) if ((x - q.x) ** 2 + (z - q.z) ** 2 < (q.r + pad) ** 2) return q; return null; } : () => null;
  const junctions = []; // nœuds à ≥ 3 branches (pastille de revêtement)
  for (const e of nodeMap.values()) {
    if (e.arms === 2 && e.ends.length === 2 && e.ends[0][0] !== e.ends[1][0]) {
      const [[ra, ea], [rb, eb]] = e.ends;
      if (ea === 0) roads[ra]._contA = rb; else roads[ra]._contB = rb;
      if (eb === 0) roads[rb]._contA = ra; else roads[rb]._contB = ra;
    } else if (e.arms >= 3 && e.ends.length >= 1) junctions.push(e);
  }
  /** direction (unitaire) du tronçon voisin à l'extrémité (0 = début, 1 = fin), dans le sens de parcours de r. */
  function contDir(r, end) {
    const ci = end === 0 ? r._contA : r._contB; if (ci < 0) return null;
    const c = roads[ci], p = end === 0 ? r.points[0] : r.points[r.points.length - 1];
    const n = c.points.length;
    const atStart = Math.abs(c.points[0][0] - p[0]) + Math.abs(c.points[0][1] - p[1]) < 0.5;
    let a, b;
    if (atStart) { a = c.points[0]; b = c.points[1]; } else { a = c.points[n - 1]; b = c.points[n - 2]; }
    let dx = b[0] - a[0], dz = b[1] - a[1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    return end === 0 ? [-dx, -dz] : [dx, dz];
  }
  // --- cadres par sommet : normale gauche « en onglet » (miter) pour décaler proprement la polyligne
  for (const r of roads) {
    const n = r.points.length, mx = new Float32Array(n), mz = new Float32Array(n);
    const dir = (k) => { const a = r.points[k], b = r.points[k + 1]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
    for (let k = 0; k < n; k++) {
      let d0 = k > 0 ? dir(k - 1) : contDir(r, 0), d1 = k < n - 1 ? dir(k) : contDir(r, 1);
      if (!d0) d0 = d1; if (!d1) d1 = d0;
      // normale gauche de (dx,dz) = (dz, -dx)  [+X est, +Z sud : gauche d'un véhicule allant vers d]
      const n0x = d0[1], n0z = -d0[0], n1x = d1[1], n1z = -d1[0];
      const dot = n0x * n1x + n0z * n1z;
      const sc = 1 / Math.max(0.35, 1 + dot);
      mx[k] = (n0x + n1x) * sc; mz[k] = (n0z + n1z) * sc;
      if (dot < -0.6) { mx[k] = n1x; mz[k] = n1z; (r._hpv || (r._hpv = new Uint8Array(n)))[k] = 1; }
    }
    r._mx = mx; r._mz = mz;
  }

  let _disc = false;
  /** Comme pointAt, avec le cadre discontinu aux épingles (voirie dessinée : streets.js). */
  function pointAtD(r, s, off, out) { _disc = true; pointAt(r, s, off, out); _disc = false; return out; }
  /** Point de la route r à l'abscisse s, décalé latéralement de `off` (>0 = gauche). Remplit out (x, z, dx, dz, k, e, nx, nz). */
  function pointAt(r, s, off, out) {
    const cum = r._cum, n = cum.length;
    let k = out._k | 0;
    if (k > n - 2 || cum[k] > s) {
      // indice de départ invalide (autre route, abscisse en arrière) : recherche dichotomique du premier segment dont la
      // fin atteint s, soit exactement le résultat du parcours linéaire depuis 0, sans son coût sur les longues polylignes
      let lo = 0, hi = n - 2;
      while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m + 1] < s) lo = m + 1; else hi = m; }
      k = lo;
    }
    while (k < n - 2 && cum[k + 1] < s) k++;
    out._k = k;
    const a = r.points[k], b = r.points[k + 1], L = cum[k + 1] - cum[k] || 1;
    const t = Math.min(1, Math.max(0, (s - cum[k]) / L));
    const dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L;
    let mxa = r._mx[k], mza = r._mz[k], mxb = r._mx[k + 1], mzb = r._mz[k + 1];
    // pointAtD (voirie dessinée seulement) : sommet en épingle (demi-tour, > ~127°), cadre DISCONTINU, chaque segment
    // garde sa propre normale à ce bout (l'interpolation vers la normale du segment retourné faisait pivoter le décalage
    // sur tout le segment : trottoir, bordure et glissière tombaient en travers de la chaussée). pointAt (physique,
    // fleuve, canaux, mobilier, bâtiments) garde le cadre continu d'origine.
    // (la position à off = 0 ne dépend pas de la normale : la substitution n'y change rien)
    if (_disc && r._hpv) { if (r._hpv[k]) { mxa = dz; mza = -dx; } if (r._hpv[k + 1]) { mxb = dz; mzb = -dx; } }
    const nx = mxa * (1 - t) + mxb * t, nz = mza * (1 - t) + mzb * t, ox = nx * off, oz = nz * off;
    out.x = a[0] + (b[0] - a[0]) * t + ox; out.z = a[1] + (b[1] - a[1]) * t + oz;
    out.dx = dx; out.dz = dz; out.k = k;
    out.nx = nx; out.nz = nz; // normale (non unitaire) du cadre au point : x(off) = x(0) + nx·off
    out.e = r._ele ? r._ele[k] + (r._ele[k + 1] - r._ele[k]) * t : 0;
    if (r._eadj) out.e += deltaAt(r._eadj, s);
    return out;
  }
  /** Correction d'élévation (m) à l'abscisse s : listes [s0, δ0, s1, δ1, …] triées, nulles en dehors. */
  function deltaAt(lists, s) {
    let d = 0;
    for (const L of lists) {
      const n = L.length; if (s <= L[0] || s >= L[n - 2]) continue;
      let i = 0; while (L[i + 2] < s) i += 2;
      d += L[i + 1] + ((L[i + 3] - L[i + 1]) * (s - L[i])) / (L[i + 2] - L[i] || 1);
    }
    return d;
  }
  // --- bretelles et voies qui se détachent d'une chaussée dénivelée plus large : dans les données elles montent ou
  // descendent dès le nœud commun, alors qu'elles sont encore DANS l'emprise de l'autre chaussée (une marche de
  // plusieurs mètres en travers de la voie). On les garde au niveau de la chaussée mère tant que leur axe n'en est pas
  // sorti, puis on rejoint leur profil par une pente supplémentaire de 10 %.
  {
    let _pd = 0, _pe = 0;
    const projectOn = (T, kHint, x, z) => {
      let bd = Infinity;
      for (let k = Math.max(0, kHint - 14), ke = Math.min(T.points.length - 2, kHint + 14); k <= ke; k++) {
        const a = T.points[k], b = T.points[k + 1], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
        let t = l2 > 0 ? ((x - a[0]) * dx + (z - a[1]) * dz) / l2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const px = a[0] + dx * t - x, pz = a[1] + dz * t - z, d2 = px * px + pz * pz;
        if (d2 < bd) { bd = d2; _pe = T._ele[k] + (T._ele[k + 1] - T._ele[k]) * t; }
      }
      _pd = Math.sqrt(bd);
    };
    const pr = { _k: 0 };
    let nAdj = 0;
    for (const e of nodeMap.values()) {
      if (!e.lv || e.lv.length < 4) continue;
      for (let a = 0; a < e.lv.length; a += 2) {
        const R = roads[e.lv[a]], kR = e.lv[a + 1];
        if (kR !== 0 && kR !== R.points.length - 1) continue; // seulement une route qui se termine à ce nœud
        let best = null, bestPeak = 0.3;
        for (let b = 0; b < e.lv.length; b += 2) {
          const T = roads[e.lv[b]], kT = e.lv[b + 1];
          if (T === R) continue;
          const WT = T._hw + T._sw + 0.8; if (WT < R._hw + 0.5) continue;
          const list = [0, 0]; let peak = 0, dc = -1, gc = 0;
          const dMax = Math.min(90, R._len - 1);
          for (let d = 2; d <= dMax; d += 2) {
            pointAt(R, kR === 0 ? d : R._len - d, 0, pr); projectOn(T, kT, pr.x, pr.z);
            const gap = _pe - pr.e;
            if (_pd >= WT || Math.abs(gap) > 4.5) { dc = d; break; }
            list.push(d, gap); gc = gap; if (Math.abs(gap) > peak) peak = Math.abs(gap);
          }
          if (peak <= bestPeak) continue;
          if (dc < 0) dc = list[list.length - 2] + 2;
          // retour au profil des données : pente supplémentaire de 10 %, et toujours avant l'autre bout de la route
          const Lr = Math.min(Math.abs(gc) / 0.1, Math.max(2, R._len - 1 - dc));
          for (let d = dc, i = 0; i < 60; i++, d += 2) { const f = 1 - (d - dc + 2) / (Lr + 2); if (f <= 0) { list.push(d, 0); break; } list.push(d, gc * f); }
          if (list[list.length - 1] !== 0) list.push(list[list.length - 2] + 0.5, 0);
          best = list; bestPeak = peak;
        }
        if (!best) continue;
        // abscisses croissantes
        const n = best.length / 2, L = new Float32Array(best.length);
        for (let i = 0; i < n; i++) { const j = kR === 0 ? i : n - 1 - i; L[i * 2] = kR === 0 ? best[j * 2] : R._len - best[j * 2]; L[i * 2 + 1] = best[j * 2 + 1]; }
        (R._eadj || (R._eadj = [])).push(L); nAdj++;
      }
    }
    // élévations par segment (tests de niveau) recalées sur le profil corrigé
    if (nAdj) for (const r of roads) { if (!r._eadj) continue; for (let k = 0; k < r.points.length - 1; k++) { se0[r._seg0 + k] = r._ele[k] + deltaAt(r._eadj, r._cum[k]); se1[r._seg0 + k] = r._ele[k + 1] + deltaAt(r._eadj, r._cum[k + 1]); } }
  }
  const tmpE = { _k: 0 };
  /** Élévation (m au-dessus du relief) de la route r à l'abscisse s. */
  const eleAt = (r, s) => (r._ele ? pointAt(r, s, 0, tmpE).e : 0);
  /**
   * Hauteur absolue de la chaussée de r en un point (x,z) de sa section à l'abscisse s (axe en cx,cz, élévation e).
   * Au sol la chaussée épouse le relief en travers ; dès qu'elle s'élève (ou s'enfonce) le tablier est de niveau.
   */
  function deckY(x, z, cx, cz, e) {
    if (e === 0) return baseHeightAt(x, z);
    const w = Math.min(1, Math.abs(e) * 2);
    return baseHeightAt(x, z) * (1 - w) + baseHeightAt(cx, cz) * w + e;
  }

  /**
   * Le point est-il sur la chaussée d'une AUTRE route du même niveau (marge pad ≤ 8) ?
   * Retourne l'indice de la route trouvée ou -1. self, ex1, ex2 = indices exclus ; ped = inclure les rues piétonnes ;
   * lv = élévation du point au-dessus du relief (0 = au sol).
   */
  function insideOther(x, z, pad, self, ex1 = -1, ex2 = -1, ped = false, lv = 0, opt = null) {
    const c = cellOf(x, z); if (c < 0) return -1;
    // opt (facultatif) : { selfS, selfTol } la route elle-même compte comme « autre » loin de l'abscisse selfS (épingles :
    // deux sens fusionnés en une polyligne qui revient sur elle-même) ; cover : emprise praticable (trottoirs / accotement
    // compris) au lieu de la seule chaussée ; gap : écart de niveau toléré (défaut LEVEL_GAP)
    const selfS = opt && opt.selfS !== undefined ? opt.selfS : -1, tol = opt && opt.selfTol !== undefined ? opt.selfTol : 1;
    const cover = !!(opt && opt.cover), gap = opt && opt.gap ? opt.gap : LEVEL_GAP;
    for (let i = cellStart[c], e = cellStart[c + 1]; i < e; i++) {
      const s = cellItems[i], ri = sroad[s];
      if (ri === ex1 || ri === ex2) continue;
      const lim = (cover ? scov[s] : shw[s]) + pad; if (lim <= 0) continue;
      if (ri === self) {
        if (selfS < 0) continue;
        if (segDist2(s, x, z) >= lim * lim) continue;
        const r = roads[ri], k = s - r._seg0, sp = r._cum[k] + (r._cum[k + 1] - r._cum[k]) * _t;
        if (Math.abs(sp - selfS) <= tol || Math.abs(segE(s) - lv) > gap) continue;
        return ri;
      }
      if (segDist2(s, x, z) < lim * lim) { if ((!ped && roads[ri]._ped) || Math.abs(segE(s) - lv) > gap) continue; return ri; }
    }
    return -1;
  }
  /**
   * Coin de trottoir : le point est-il dans la chaussée (demi-largeur - 0,1 m) d'une route carrossable autre que a et b, ou
   * à plus de 0,5 m dans celle de n'importe quelle route carrossable (a et b comprises), au niveau lv ? Un seul parcours
   * de la case, même résultat que insideOther(x, z, -0.1, a, b) >= 0 || insideOther(x, z, -0.5) >= 0.
   */
  function cornerBlocked(x, z, a, b, lv = 0) {
    const c = cellOf(x, z); if (c < 0) return false;
    for (let i = cellStart[c], e = cellStart[c + 1]; i < e; i++) {
      const s = cellItems[i], ri = sroad[s];
      const lim = shw[s] + (ri === a || ri === b ? -0.5 : -0.1); if (lim <= 0) continue;
      if (segDist2(s, x, z) < lim * lim && !roads[ri]._ped && Math.abs(segE(s) - lv) <= LEVEL_GAP) return true;
    }
    return false;
  }
  /** Segments de list dont l'axe passe à moins de R + hw du point (x, z) -> out. */
  function segsNearList(list, x, z, R, out) {
    out.length = 0;
    for (let i = 0; i < list.length; i++) { const s = list[i], l = R + shw[s]; if (segDist2(s, x, z) < l * l) out.push(s); }
    return out;
  }
  /**
   * Segments de list qui peuvent bloquer un point du parallélogramme Q0 + u·U + v·V (u, v ∈ [0, 1]) au sens de
   * cornerBlocked (distance exacte segment / parallélogramme < demi-largeur - 0,1, ou - 0,5 pour a et b) -> out.
   */
  function cornerCands(list, q0x, q0z, ux, uz, vx, vz, a, b, out) {
    out.length = 0;
    const det = ux * vz - uz * vx, ok = Math.abs(det) >= 1e-9;
    const x1 = q0x + ux, z1 = q0z + uz, x2 = x1 + vx, z2 = z1 + vz, x3 = q0x + vx, z3 = q0z + vz;
    const bx0 = Math.min(q0x, x1, x2, x3), bx1 = Math.max(q0x, x1, x2, x3), bz0 = Math.min(q0z, z1, z2, z3), bz1 = Math.max(q0z, z1, z2, z3);
    for (let i = 0; i < list.length; i++) {
      const s = list[i], ri = sroad[s]; if (roads[ri]._ped) continue;
      const lim = shw[s] + (ri === a || ri === b ? -0.5 : -0.1); if (lim <= 0) continue;
      const ax = sax[s], az = saz[s], bx = sbx[s], bz = sbz[s];
      if (Math.min(ax, bx) - lim > bx1 || Math.max(ax, bx) + lim < bx0 || Math.min(az, bz) - lim > bz1 || Math.max(az, bz) + lim < bz0) continue;
      let hit = false;
      if (ok) for (let k = 0; k < 2 && !hit; k++) { const px = (k ? bx : ax) - q0x, pz = (k ? bz : az) - q0z, u = (px * vz - pz * vx) / det, v = (ux * pz - uz * px) / det; hit = u >= 0 && u <= 1 && v >= 0 && v <= 1; }
      if (!hit) hit = segSegD(ax, az, bx, bz, q0x, q0z, x1, z1) < lim || segSegD(ax, az, bx, bz, x1, z1, x2, z2) < lim || segSegD(ax, az, bx, bz, x2, z2, x3, z3) < lim || segSegD(ax, az, bx, bz, x3, z3, q0x, q0z) < lim;
      if (hit) out.push(s);
    }
    return out;
  }
  /** cornerBlocked restreint aux segments de list (segsInBox d'une boîte qui contient le point). */
  function cornerBlockedIn(list, x, z, a, b, lv = 0) {
    for (let i = 0; i < list.length; i++) {
      const s = list[i], ri = sroad[s];
      const lim = shw[s] + (ri === a || ri === b ? -0.5 : -0.1); if (lim <= 0) continue;
      if (segDist2(s, x, z) < lim * lim && !roads[ri]._ped && Math.abs(segE(s) - lv) <= LEVEL_GAP) return true;
    }
    return false;
  }
  /**
   * Le point est-il sur le TROTTOIR (bande hw..hw+sw) d'une autre route du même niveau qui a la priorité sur self
   * (emprise hw+sw plus grande, à égalité indice plus petit) ? Indice de cette route, ou -1.
   */
  function walkOwner(x, z, self, lv = 0) {
    const c = cellOf(x, z); if (c < 0) return -1;
    const me = roads[self], mine = me._hw + me._sw;
    for (let i = cellStart[c], e = cellStart[c + 1]; i < e; i++) {
      const s = cellItems[i], ri = sroad[s]; if (ri === self) continue;
      const o = roads[ri]; if (!(o._sw > 0) || o._plaza) continue;
      const theirs = o._hw + o._sw; if (theirs < mine || (theirs === mine && ri > self)) continue;
      const outer = shw[s] + Math.min(o._sw, PAD - 0.2), d2 = segDist2(s, x, z);
      if (d2 < outer * outer && d2 > (shw[s] + 0.3) ** 2 && Math.abs(segE(s) - lv) <= LEVEL_GAP) return ri;
    }
    return -1;
  }
  /** Entrée du rayon (x, z) + t·(dx, dz), t ≤ tMax, dans la capsule de rayon R du segment s (Infinity si aucune). */
  function rayCapsule(s, x, z, dx, dz, R, tMax) {
    const ax = sax[s], az = saz[s], bx = sbx[s], bz = sbz[s], L = sL[s];
    let tin = Infinity;
    // disques des extrémités
    for (let k = 0; k < 2; k++) {
      const px = x - (k ? bx : ax), pz = z - (k ? bz : az), b = dx * px + dz * pz, cc = px * px + pz * pz - R * R;
      if (cc <= 0) return 0;
      const disc = b * b - cc; if (disc < 0) continue;
      const t = -b - Math.sqrt(disc); if (t >= 0 && t < tin) tin = t;
    }
    // rectangle du segment (dalles en u et en v)
    if (L > 1e-6) {
      const ux = sux[s], uz = suz[s], pu = (x - ax) * ux + (z - az) * uz, pv = (x - ax) * -uz + (z - az) * ux, du = dx * ux + dz * uz, dv = dx * -uz + dz * ux;
      let lo = 0, hi = tMax;
      if (Math.abs(dv) < 1e-9) { if (pv < -R || pv > R) hi = -1; } else { let t1 = (-R - pv) / dv, t2 = (R - pv) / dv; if (t1 > t2) { const q = t1; t1 = t2; t2 = q; } if (t1 > lo) lo = t1; if (t2 < hi) hi = t2; }
      if (Math.abs(du) < 1e-9) { if (pu < 0 || pu > L) hi = -1; } else { let t1 = -pu / du, t2 = (L - pu) / du; if (t1 > t2) { const q = t1; t1 = t2; t2 = q; } if (t1 > lo) lo = t1; if (t2 < hi) hi = t2; }
      if (lo <= hi && lo < tin) tin = lo;
    }
    return tin;
  }
  /**
   * Dégagement d'un rayon : longueur libre (≤ len) de (x, z) + t·(dx, dz) (direction unitaire) avant d'entrer dans la
   * chaussée (demi-largeur - 0,1 m) d'une route carrossable du même niveau. Calcul exact rayon / capsule (rectangle du
   * segment + disques des extrémités). La route self compte aussi (épingle, courbe serrée qui revient vers le rayon).
   */
  function clearance(x, z, dx, dz, len, lv = 0) {
    let best = len;
    const ex = x + dx * len, ez = z + dz * len, rx0 = Math.min(x, ex), rx1 = Math.max(x, ex), rz0 = Math.min(z, ez), rz1 = Math.max(z, ez);
    const c0 = cellOf(x, z), c1 = cellOf(x + dx * len * 0.5, z + dz * len * 0.5), c2 = cellOf(ex, ez);
    for (const c of [c0, c1 === c0 ? -1 : c1, c2 === c0 || c2 === c1 ? -1 : c2]) {
      if (c < 0) continue;
      for (let i = cellStart[c], e = cellStart[c + 1]; i < e; i++) {
        const s = cellItems[i], R = shw[s] - 0.1; if (R <= 0) continue;
        // rejet rapide : boîtes (segment élargi de R) et (rayon)
        if (Math.min(sax[s], sbx[s]) - R > rx1 || Math.max(sax[s], sbx[s]) + R < rx0 || Math.min(saz[s], sbz[s]) - R > rz1 || Math.max(saz[s], sbz[s]) + R < rz0) continue;
        if (roads[sroad[s]]._ped) continue;
        const tin = rayCapsule(s, x, z, dx, dz, R, best);
        if (!(tin < best)) continue;
        // même niveau ? (élévation du segment au point d'entrée)
        segDist2(s, x + dx * tin, z + dz * tin); if (Math.abs(segE(s) - lv) > LEVEL_GAP) continue;
        best = tin;
      }
    }
    return best;
  }
  // --- requêtes groupées (voirie : bandes de trottoir) : la liste des segments candidats d'une portion de route est
  // extraite UNE fois (segsInBox), puis chaque échantillon ne teste que ces candidats (clearanceIn, walkOwnerIn) au lieu
  // de parcourir toute la case de 48 m. Résultats identiques à clearance / walkOwner pour un point (et un rayon) DANS la
  // boîte : tout segment dont l'emprise peut l'atteindre a sa boîte, élargie de hw + 8 m, qui touche la boîte demandée.
  const stamp = new Int32Array(Math.max(1, nSeg)); let stampN = 0;
  /**
   * Remplit out avec les segments dont la boîte élargie de (hw + 8 m) touche [x0, x1] × [z0, z1]. Rend le nombre de ces
   * segments qui ne sont PAS les segments k0..k1 de la route self (autres routes, ou la même plus loin : épingle, boucle).
   */
  const ssDist = (s, px, pz, qx, qz) => {
    // distance entre le segment s et le segment [p, q] (min des 4 distances point-segment ; exacte s'ils ne se croisent pas)
    const ax = sax[s], az = saz[s], bx = sbx[s], bz = sbz[s];
    const ps = (x, z, ux, uz, vx, vz) => { const dx = vx - ux, dz = vz - uz, l2 = dx * dx + dz * dz; let t = l2 > 0 ? ((x - ux) * dx + (z - uz) * dz) / l2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t; const ex = ux + dx * t - x, ez = uz + dz * t - z; return ex * ex + ez * ez; };
    const o = (x1, z1, x2, z2, x3, z3) => (x2 - x1) * (z3 - z1) - (z2 - z1) * (x3 - x1);
    if (o(ax, az, bx, bz, px, pz) * o(ax, az, bx, bz, qx, qz) < 0 && o(px, pz, qx, qz, ax, az) * o(px, pz, qx, qz, bx, bz) < 0) return 0;
    return Math.sqrt(Math.min(ps(ax, az, px, pz, qx, qz), ps(bx, bz, px, pz, qx, qz), ps(px, pz, ax, az, bx, bz), ps(qx, qz, ax, az, bx, bz)));
  };
  /** axe : [px, pz, qx, qz, mRayon, mBordure] facultatif ; un segment n'est alors « étranger » que s'il approche cet axe à moins de hw + mRayon (rayons de clearance) ou de sa portée de trottoir + mBordure (walkOwner). */
  function segsInBox(x0, z0, x1, z1, out, self = -1, k0 = 0, k1 = -1, axis = null) {
    out.length = 0; let foreign = 0;
    if (++stampN > 2e9) { stamp.fill(0); stampN = 1; }
    const cx0 = Math.max(0, Math.floor(x0 / CELL) - gx0), cx1 = Math.min(gw - 1, Math.floor(x1 / CELL) - gx0);
    const cz0 = Math.max(0, Math.floor(z0 / CELL) - gz0), cz1 = Math.min(gh - 1, Math.floor(z1 / CELL) - gz0);
    for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
      const c = cz * gw + cx;
      for (let i = cellStart[c], e = cellStart[c + 1]; i < e; i++) {
        const s = cellItems[i]; if (stamp[s] === stampN) continue; stamp[s] = stampN;
        const m = shw[s] + 8;
        if (Math.min(sax[s], sbx[s]) - m > x1 || Math.max(sax[s], sbx[s]) + m < x0 || Math.min(saz[s], sbz[s]) - m > z1 || Math.max(saz[s], sbz[s]) + m < z0) continue;
        out.push(s);
        // « étranger » : un segment qui peut réellement agir dans la boîte (rayon de sa chaussée, ou de son trottoir pour
        // walkOwner) ; une voie piétonne n'agit sur aucune des deux requêtes
        const o = roads[sroad[s]]; if (o._ped) continue;
        const reach = shw[s] + Math.max(0, Math.min(o._sw || 0, PAD - 0.2));
        if (Math.min(sax[s], sbx[s]) - reach > x1 || Math.max(sax[s], sbx[s]) + reach < x0 || Math.min(saz[s], sbz[s]) - reach > z1 || Math.max(saz[s], sbz[s]) + reach < z0) continue;
        if (axis && ssDist(s, axis[0], axis[1], axis[2], axis[3]) > Math.max(shw[s] + axis[4], reach + axis[5])) continue;
        if (sroad[s] !== self) foreign++; else { const k = s - roads[self]._seg0; if (k < k0 || k > k1) foreign++; }
      }
    }
    return foreign;
  }
  // Intervalle [_u0, _u1] (⊂ [0, 1], vide si _u0 > _u1) des paramètres u du segment P + u·(Q - P) à moins de rho du
  // segment s (capsule : rectangle du segment ∪ disques de ses bouts ; convexe, donc un seul intervalle).
  let _u0 = 1, _u1 = 0;
  function lineCapsule(px, pz, qx, qz, s, rho) {
    const ax = sax[s], az = saz[s], bx = sbx[s], bz = sbz[s], Dx = qx - px, Dz = qz - pz, D2 = Dx * Dx + Dz * Dz;
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < 2; k++) {
      const ox = px - (k ? bx : ax), oz = pz - (k ? bz : az), c = ox * ox + oz * oz - rho * rho;
      if (D2 < 1e-12) { if (c < 0) { lo = 0; hi = 1; } continue; }
      const bb = Dx * ox + Dz * oz, disc = bb * bb - D2 * c; if (disc <= 0) continue;
      const sq = Math.sqrt(disc), u0 = (-bb - sq) / D2, u1 = (-bb + sq) / D2;
      if (u0 < lo) lo = u0; if (u1 > hi) hi = u1;
    }
    const L = sL[s];
    if (L > 1e-6) {
      const ux = sux[s], uz = suz[s];
      const pu = (px - ax) * ux + (pz - az) * uz, pv = -(px - ax) * uz + (pz - az) * ux, du = Dx * ux + Dz * uz, dv = -Dx * uz + Dz * ux;
      let a0 = -Infinity, a1 = Infinity;
      if (Math.abs(dv) < 1e-12) { if (pv <= -rho || pv >= rho) a1 = -Infinity; } else { let t1 = (-rho - pv) / dv, t2 = (rho - pv) / dv; if (t1 > t2) { const t = t1; t1 = t2; t2 = t; } a0 = t1; a1 = t2; }
      if (Math.abs(du) < 1e-12) { if (pu < 0 || pu > L) a1 = -Infinity; } else { let t1 = -pu / du, t2 = (L - pu) / du; if (t1 > t2) { const t = t1; t1 = t2; t2 = t; } if (t1 > a0) a0 = t1; if (t2 < a1) a1 = t2; }
      if (a0 < a1) { if (a0 < lo) lo = a0; if (a1 > hi) hi = a1; }
    }
    _u0 = lo < 0 ? 0 : lo; _u1 = hi > 1 ? 1 : hi;
  }
  /**
   * Candidats d'une tranche de bande de trottoir (voirie, streets.js walkRuns), par côté. pieces (nP morceaux de 11
   * nombres) : [Mx0, Mz0, Mx1, Mz1, Cx0, Cz0, Cx1, Cz1, rM, s0, s1] où M est la ligne médiane des rayons de dégagement
   * (tout point du rayon à l'abscisse s est à moins de rM du point de même paramètre de ce segment) et C la ligne de
   * bordure (où walkOwner est interrogé), de l'abscisse s0 à s1. Parmi les segments de list (segsInBox), garde dans outC
   * ceux dont la chaussée (R = hw - 0,1) peut toucher un rayon, dans outW ceux dont le trottoir prioritaire peut couvrir
   * la ligne de bordure, et ajoute à outI les intervalles d'abscisse [a, b] où ils le peuvent (intersection exacte
   * ligne / capsule). Hors de ces intervalles, clearanceIn(list) = len et walkOwnerIn(list) = -1 ; dedans, clearanceIn(outC)
   * = clearanceIn(list) et walkOwnerIn(outW) = walkOwnerIn(list).
   */
  function sideCands(list, pieces, nP, self, outC, outW, outI, bx0 = -Infinity, bz0 = -Infinity, bx1 = Infinity, bz1 = Infinity) {
    outC.length = 0; outW.length = 0; outI.length = 0;
    const me = roads[self], mine = me._hw + me._sw;
    for (let i = 0; i < list.length; i++) {
      const s = list[i], ri = sroad[s], o = roads[ri]; if (o._ped) continue; // les deux requêtes ignorent les voies piétonnes
      const R = shw[s] - 0.1;
      let w = ri !== self && o._sw > 0 && !o._plaza; if (w) { const th = o._hw + o._sw; w = th > mine || (th === mine && ri < self); }
      const outer = shw[s] + Math.min(o._sw, PAD - 0.2) + 0.05;
      if (!(R > 0) && !w) continue;
      const sx0 = Math.min(sax[s], sbx[s]), sx1 = Math.max(sax[s], sbx[s]), sz0 = Math.min(saz[s], sbz[s]), sz1 = Math.max(saz[s], sbz[s]);
      // boîte du côté (lignes médianes ± rM, lignes de bordure) : hors de portée (outer ≥ R) -> écarté
      if (sx0 - outer > bx1 || sx1 + outer < bx0 || sz0 - outer > bz1 || sz1 + outer < bz0) continue;
      let gotC = false, gotW = false;
      for (let p = 0; p < nP; p++) {
        const q = p * 11, s0 = pieces[q + 9], ds = pieces[q + 10] - s0;
        // rejet rapide par boîtes (morceau élargi de sa portée, segment)
        let m = R + pieces[q + 8];
        if (R > 0 && !(Math.min(pieces[q], pieces[q + 2]) - m > sx1 || Math.max(pieces[q], pieces[q + 2]) + m < sx0 || Math.min(pieces[q + 1], pieces[q + 3]) - m > sz1 || Math.max(pieces[q + 1], pieces[q + 3]) + m < sz0)) { lineCapsule(pieces[q], pieces[q + 1], pieces[q + 2], pieces[q + 3], s, R + pieces[q + 8]); if (_u0 <= _u1) { gotC = true; outI.push(s0 + ds * _u0 - 1e-4, s0 + ds * _u1 + 1e-4); } }
        m = outer;
        if (w && !(Math.min(pieces[q + 4], pieces[q + 6]) - m > sx1 || Math.max(pieces[q + 4], pieces[q + 6]) + m < sx0 || Math.min(pieces[q + 5], pieces[q + 7]) - m > sz1 || Math.max(pieces[q + 5], pieces[q + 7]) + m < sz0)) { lineCapsule(pieces[q + 4], pieces[q + 5], pieces[q + 6], pieces[q + 7], s, outer); if (_u0 <= _u1) { gotW = true; outI.push(s0 + ds * _u0 - 1e-4, s0 + ds * _u1 + 1e-4); } }
      }
      if (gotC) outC.push(s);
      if (gotW) outW.push(s);
    }
  }
  /** clearance restreint aux segments de list (voir segsInBox). */
  function clearanceIn(list, x, z, dx, dz, len, lv = 0) {
    let best = len;
    const ex = x + dx * len, ez = z + dz * len, rx0 = Math.min(x, ex), rx1 = Math.max(x, ex), rz0 = Math.min(z, ez), rz1 = Math.max(z, ez);
    for (let i = 0; i < list.length; i++) {
      const s = list[i], R = shw[s] - 0.1; if (R <= 0) continue;
      if (Math.min(sax[s], sbx[s]) - R > rx1 || Math.max(sax[s], sbx[s]) + R < rx0 || Math.min(saz[s], sbz[s]) - R > rz1 || Math.max(saz[s], sbz[s]) + R < rz0) continue;
      if (roads[sroad[s]]._ped) continue;
      const t = rayCapsule(s, x, z, dx, dz, R, best);
      if (!(t < best)) continue;
      segDist2(s, x + dx * t, z + dz * t); if (Math.abs(segE(s) - lv) > LEVEL_GAP) continue;
      best = t;
    }
    return best;
  }
  /** walkOwner restreint aux segments de list (voir segsInBox). */
  function walkOwnerIn(list, x, z, self, lv = 0) {
    const me = roads[self], mine = me._hw + me._sw;
    for (let i = 0; i < list.length; i++) {
      const s = list[i], ri = sroad[s]; if (ri === self) continue;
      const o = roads[ri]; if (!(o._sw > 0) || o._plaza) continue;
      const theirs = o._hw + o._sw; if (theirs < mine || (theirs === mine && ri > self)) continue;
      const outer = shw[s] + Math.min(o._sw, PAD - 0.2), d2 = segDist2(s, x, z);
      if (d2 < outer * outer && d2 > (shw[s] + 0.3) ** 2 && Math.abs(segE(s) - lv) <= LEVEL_GAP) return ri;
    }
    return -1;
  }
  /** Segments (toutes routes, ou de classe < clsBelow) dont la chaussée approche (x, z) à moins de R, au niveau lv : [[ax, az, bx, bz, hw, cls, ri]]. */
  function segmentsNear(x, z, R, lv = 0, clsBelow = 3) { // clsBelow : seulement les routes de classe < clsBelow
    const out = [];
    if (++stampN > 2e9) { stamp.fill(0); stampN = 1; }
    const cx0 = Math.floor((x - R) / CELL) - gx0, cx1 = Math.floor((x + R) / CELL) - gx0, cz0 = Math.floor((z - R) / CELL) - gz0, cz1 = Math.floor((z + R) / CELL) - gz0;
    for (let cz = Math.max(0, cz0); cz <= Math.min(gh - 1, cz1); cz++) for (let cx = Math.max(0, cx0); cx <= Math.min(gw - 1, cx1); cx++) {
      const c = cz * gw + cx;
      for (let i = cellStart[c], e = cellStart[c + 1]; i < e; i++) {
        const s = cellItems[i]; if (stamp[s] === stampN) continue; stamp[s] = stampN;
        if (roads[sroad[s]]._cls >= clsBelow) continue;
        const lim = R + shw[s]; if (segDist2(s, x, z) > lim * lim || Math.abs(segE(s) - lv) > LEVEL_GAP) continue;
        const r = roads[sroad[s]]; out.push([sax[s], saz[s], sbx[s], sbz[s], shw[s], r._cls, r._i]);
      }
    }
    return out;
  }
  /** Route (carrossable ou piétonne) sous le point au niveau lv (0 = sol), ou null. pad = marge ajoutée à la demi-largeur. */
  function roadAtPad(x, z, pad = 0, drivableOnly = false, lv = 0) {
    const c = cellOf(x, z); if (c < 0) return null;
    let best = null, bd = Infinity;
    for (let i = cellStart[c], e = cellStart[c + 1]; i < e; i++) {
      const s = cellItems[i], r = roads[sroad[s]];
      if (drivableOnly && r._ped) continue;
      const lim = shw[s] + pad, d2 = segDist2(s, x, z);
      if (d2 <= lim * lim && d2 < bd && Math.abs(segE(s) - lv) <= LEVEL_GAP) { bd = d2; best = r; }
    }
    return best;
  }
  /** Route sous le point ; avec y (hauteur de l'appelant) on choisit la chaussée du niveau le plus proche. */
  function roadAt(x, z, y) {
    const c = cellOf(x, z); if (c < 0) return null;
    const lv = y === undefined ? 0 : y - baseHeightAt(x, z);
    let best = null, bd = Infinity;
    for (let i = cellStart[c], e = cellStart[c + 1]; i < e; i++) {
      const s = cellItems[i];
      if (segDist2(s, x, z) > shw[s] * shw[s]) continue;
      const d = Math.abs(segE(s) - lv); if (d < bd) { bd = d; best = roads[sroad[s]]; }
    }
    return best && (y === undefined ? bd <= LEVEL_GAP : bd <= 4) ? best : null;
  }
  /**
   * Recouvrement du point par une chaussée restée au sol (trottoirs compris) : marge en mètres jusqu'à son bord
   * (> 0 = dessus), 0 sinon ; out reçoit la direction (dx, dz) de la chaussée. Sert aux raccords avec les rampes et aux rues
   * qui enjambent une tranchée.
   */
  function groundCover(x, z, out) {
    const c = cellOf(x, z); if (c < 0) return 0;
    let best = 0, bs = -1;
    for (let i = cellStart[c], e = cellStart[c + 1]; i < e; i++) {
      const s = cellItems[i]; if (se0[s] !== 0 || se1[s] !== 0) continue;
      const lim = scov[s], d2 = segDist2(s, x, z);
      if (d2 < lim * lim) {
        // plein poids sur la chaussée ; sur le trottoir la rue reste une surface (pont au-dessus d'une tranchée) mais ne
        // l'emporte jamais sur la chaussée d'une voie dénivelée qu'elle longe
        const d = Math.sqrt(d2), core = shw[s] + 0.8 - d, w = core > 0.3 ? core : Math.min(0.3, lim - d);
        if (w > best) { best = w; bs = s; }
      }
    }
    if (out && bs >= 0) { const dx = sbx[bs] - sax[bs], dz = sbz[bs] - saz[bs], l = Math.hypot(dx, dz) || 1; out.dx = dx / l; out.dz = dz / l; }
    return best;
  }
  /** Le segment k de la route r est-il resté au sol (élévation nulle à ses deux bouts) ? */
  const segFlat = (r, k) => se0[r._seg0 + k] === 0 && se1[r._seg0 + k] === 0;
  /** Distance au bord de chaussée le plus proche du même niveau (négatif = sur la chaussée), bornée à PAD. */
  function edgeDistance(x, z, includePed = true, lv = 0) {
    const c = cellOf(x, z); if (c < 0) return PAD;
    let best = PAD;
    for (let i = cellStart[c], e = cellStart[c + 1]; i < e; i++) {
      const s = cellItems[i]; if (!includePed && roads[sroad[s]]._ped) continue;
      const d = Math.sqrt(segDist2(s, x, z)) - shw[s]; if (d < best && Math.abs(segE(s) - lv) <= LEVEL_GAP) best = d;
    }
    return best;
  }

  const yawOf = (dx, dz) => Math.atan2(-dx, -dz);
  /**
   * Point de chaussée le plus proche : { x, z, y, yaw, road, dist }. Le 3e argument est soit la hauteur y de l'appelant
   * (la recherche privilégie alors les chaussées proches de cette hauteur), soit des options { drivable, y }.
   */
  function nearestRoadPoint(x, z, a3) {
    const opts = a3 && typeof a3 === 'object' ? a3 : null, y = typeof a3 === 'number' ? a3 : opts?.y;
    const drivable = !opts || opts.drivable !== false;
    const lv = y === undefined ? undefined : y - baseHeightAt(x, z);
    let best = -1, bd = Infinity, bt = 0, braw = 0;
    const cx = Math.floor(x / CELL) - gx0, cz = Math.floor(z / CELL) - gz0;
    for (let ring = 0; ring < 90; ring++) {
      for (let ix = cx - ring; ix <= cx + ring; ix++) for (let iz = cz - ring; iz <= cz + ring; iz++) {
        if (Math.max(Math.abs(ix - cx), Math.abs(iz - cz)) !== ring || ix < 0 || iz < 0 || ix >= gw || iz >= gh) continue;
        const c = iz * gw + ix;
        for (let i = cellStart[c], e = cellStart[c + 1]; i < e; i++) {
          const s = cellItems[i]; if (drivable && roads[sroad[s]]._ped) continue;
          const d2 = segDist2(s, x, z);
          // écart de niveau : pénalité (un pont 6 m au-dessus n'est « proche » que s'il n'y a rien d'autre)
          let cost = d2; if (lv !== undefined) { const dl = Math.abs(segE(s) - lv); if (dl > 1.5) cost = (Math.sqrt(d2) + dl * 6) ** 2; }
          if (cost < bd) { bd = cost; best = s; bt = _t; braw = d2; }
        }
      }
      if (best >= 0 && Math.sqrt(bd) < (ring - 0.5) * CELL) break;
    }
    if (best < 0) return null;
    const dx = sbx[best] - sax[best], dz = sbz[best] - saz[best], px = sax[best] + dx * bt, pz = saz[best] + dz * bt;
    const br = roads[sroad[best]], bk = best - br._seg0;
    return { x: px, z: pz, y: baseHeightAt(px, pz) + eleAt(br, br._cum[bk] + (br._cum[bk + 1] - br._cum[bk]) * bt), yaw: yawOf(dx, dz), road: br, dist: Math.sqrt(braw) };
  }
  // tirage aléatoire pondéré par la longueur parmi les routes carrossables (hors ponts sur l'eau et tunnels)
  const pick = roads.filter((r) => !r._ped && !r.bridge && !r.tunnel && r._len > 12);
  const pickCum = new Float64Array(pick.length); { let acc = 0; pick.forEach((r, i) => { acc += r._len; pickCum[i] = acc; }); }
  const rnd = mulberry32((Math.random() * 1e9) | 0);
  const tmp = { _k: 0 };
  /** Point aléatoire sur une chaussée carrossable (voie de droite, hors carrefours) : { x, z, y, yaw, road }. */
  function randomRoadPoint() {
    if (!pick.length) return { x: 0, z: 0, y: baseHeightAt(0, 0), yaw: 0, road: null };
    for (let tries = 0; tries < 12; tries++) {
      const v = rnd() * pickCum[pick.length - 1];
      let lo = 0, hi = pick.length - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (pickCum[m] < v) lo = m + 1; else hi = m; }
      const r = pick[lo], s = 5 + rnd() * (r._len - 10);
      // voie de droite si double sens, sinon axe de la voie (largeur des données : compatible avec le graphe du trafic)
      const off = r.oneway ? 0 : -r.width * 0.25;
      pointAt(r, s, off, tmp);
      if (tries < 11 && insideOther(tmp.x, tmp.z, 2, r._i, r._contA, r._contB, false, tmp.e) >= 0) continue; // pas au milieu d'un carrefour
      const e = tmp.e, x = tmp.x, z = tmp.z, dx = tmp.dx, dz = tmp.dz;
      pointAt(r, s, 0, tmp);
      return { x, z, y: deckY(x, z, tmp.x, tmp.z, e), yaw: yawOf(dx, dz), road: r };
    }
  }

  /** Élévation de la route ri au point de son axe le plus proche de (x, z) (0 si elle ne passe pas dans la case). */
  function eleOn(ri, x, z) {
    const c = cellOf(x, z); if (c < 0) return 0;
    let bd = Infinity, be = 0;
    for (let i = cellStart[c], e = cellStart[c + 1]; i < e; i++) { const s = cellItems[i]; if (sroad[s] !== ri) continue; const d = segDist2(s, x, z); if (d < bd) { bd = d; be = segE(s); } }
    return be;
  }
  let waterTest = null, waterBox = null; // (x, z) -> eau ? posé par streets.js (masques) avant la première tuile
  // segments qui peuvent barrer un passage piéton (voie rapide, dénivelé, eau à moins de 4 m de leur axe) : 0 inconnu,
  // 1 non, 2 peut-être (alors le test exact de barred s'applique)
  let segDanger = new Uint8Array(nSeg), cellDanger = new Uint8Array(gw * gh);
  const danger = (sg) => {
    let v = segDanger[sg]; if (v) return v === 2;
    const o = roads[sroad[sg]];
    let d = o._mw || Math.abs(se0[sg]) > 0.25 || Math.abs(se1[sg]) > 0.25;
    if (!d && waterTest) d = waterBox ? waterBox(Math.min(sax[sg], sbx[sg]) - 4.5, Math.min(saz[sg], sbz[sg]) - 4.5, Math.max(sax[sg], sbx[sg]) + 4.5, Math.max(saz[sg], sbz[sg]) + 4.5) : true;
    segDanger[sg] = d ? 2 : 1; return d;
  };
  /** Intervalles [s0,s1,finCoupéeDébut,finCoupéeFin,autreDébut,autreFin] de l'axe de r hors carrefours (même niveau). */
  function freeRuns(r) {
    if (r._runs) return r._runs;
    const runs = [], o = { _k: 0 }, STEP = 2;
    const n = Math.max(1, Math.ceil(r._len / STEP));
    const test = (s) => { pointAt(r, s, 0, o); return insideOther(o.x, o.z, 0.3, r._i, r._contA, r._contB, false, o.e); };
    let prevS = 0, prevIn = test(0), start = prevIn < 0 ? 0 : -1, startCut = false, startOther = -1;
    for (let i = 1; i <= n; i++) {
      const s = (r._len * i) / n, inn = test(s);
      if ((inn >= 0) !== (prevIn >= 0)) {
        let a = prevS, b = s; // bissection
        for (let it = 0; it < 5; it++) { const m = (a + b) / 2; if ((test(m) >= 0) === (prevIn >= 0)) a = m; else b = m; }
        const edge = (a + b) / 2;
        if (inn >= 0) { if (start >= 0) runs.push([start, edge, startCut, true, startOther, inn]); start = -1; }
        else { start = edge; startCut = true; startOther = prevIn; }
      }
      prevS = s; prevIn = inn;
    }
    if (start >= 0) runs.push([start, r._len, startCut, false, startOther, -1]);
    r._runs = runs;
    return runs;
  }
  /**
   * Tronçons libres enrichis : passages piétons, lignes d'arrêt, feux. Partagé par les marquages (streets.js) et le
   * mobilier (props.js) : [{ s0, s1, a, b, cwA, cwB, lightA, lightB }] où [a,b] est la portion qui reçoit les lignes de voie.
   */
  function runsInfo(r) {
    if (r._info) return r._info;
    const out = [], pa = { _k: 0 };
    const noCross = r._ped || r._mw || !!r.tunnel || !!r.roundabout || !!r._plaza;
    // pas de passage piéton sur un ouvrage ni au pied d'un tablier : ni sur une route dénivelée à cet endroit, ni contre
    // une autre chaussée dénivelée (ses parapets et garde-corps barreraient le passage)
    const leveled = (s, o) => { pointAt(r, s, 0, pa); if (Math.abs(pa.e) > 0.25) return true; return o >= 0 && roads[o]._ele ? Math.abs(eleOn(o, pa.x, pa.z)) > 0.25 : false; };
    // ni à travers les barrières d'une voie rapide ou d'un ouvrage voisin (glissière, parapet, garde-corps de trémie) :
    // bande du passage (chaussée + trottoirs) sondée tous les 2 m à ses deux bords contre l'emprise de ces voies (+ 0,8 m)
    const bPts = [], bCand = [];
    const barred = (sa, sb) => {
      const half = r._hw + r._sw;
      // points sondés, puis segments candidats d'un seul coup (segsInBox : boîte élargie de hw + 8 m, au-delà de la
      // portée scov + 0,8 m ; même résultat que le parcours de la case de chaque point)
      // préfiltre : aucun segment « dangereux » dans la boîte de la bande (axe aux deux abscisses ± demi-bande, onglet
      // compris : ± 3·demi-bande) -> rien ne peut barrer
      {
        pointAt(r, sa, 0, pa); let x0 = pa.x, x1 = pa.x, z0 = pa.z, z1 = pa.z; pointAt(r, sb, 0, pa);
        x0 = Math.min(x0, pa.x); x1 = Math.max(x1, pa.x); z0 = Math.min(z0, pa.z); z1 = Math.max(z1, pa.z);
        const m = 3 * half + 1;
        // cases de la grille : une case sans segment « dangereux » (calculé une fois par case) ne peut rien barrer
        let any = false;
        const cx0 = Math.max(0, Math.floor((x0 - m) / CELL) - gx0), cx1 = Math.min(gw - 1, Math.floor((x1 + m) / CELL) - gx0);
        const cz0 = Math.max(0, Math.floor((z0 - m) / CELL) - gz0), cz1 = Math.min(gh - 1, Math.floor((z1 + m) / CELL) - gz0);
        for (let cz = cz0; cz <= cz1 && !any; cz++) for (let cx = cx0; cx <= cx1 && !any; cx++) {
          const c = cz * gw + cx; let v = cellDanger[c];
          if (!v) { v = 1; for (let i = cellStart[c], e = cellStart[c + 1]; i < e; i++) if (danger(cellItems[i])) { v = 2; break; } cellDanger[c] = v; }
          if (v === 2) any = true;
        }
        if (!any) return false;
      }
      bPts.length = 0; let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const s of [sa, sb]) for (let off = -half; off <= half + 1e-6; off += Math.max(0.5, (2 * half) / Math.ceil((2 * half) / 2))) {
        pointAt(r, s, off, pa); if (cellOf(pa.x, pa.z) < 0) continue;
        bPts.push(pa.x, pa.z); if (pa.x < x0) x0 = pa.x; if (pa.x > x1) x1 = pa.x; if (pa.z < z0) z0 = pa.z; if (pa.z > z1) z1 = pa.z;
      }
      if (!bPts.length) return false;
      segsInBox(x0, z0, x1, z1, bCand);
      // seuls les segments « dangereux » peuvent répondre vrai ci-dessous (voie rapide, |élévation| > 0,25 m, eau proche)
      let n = 0; for (let i = 0; i < bCand.length; i++) if (sroad[bCand[i]] !== r._i && danger(bCand[i])) bCand[n++] = bCand[i];
      bCand.length = n; if (!n) return false;
      for (let p = 0; p < bPts.length; p += 2) {
        const x = bPts[p], z = bPts[p + 1];
        for (let i = 0; i < n; i++) {
          const sg = bCand[i], o = roads[sroad[sg]];
          const lim = scov[sg] + 0.8; if (segDist2(sg, x, z) >= lim * lim) continue;
          if (o._mw || Math.abs(segE(sg)) > 0.25) return true;
          // tête de pont (fleuve, canal) : ses parapets partent du bord de l'eau, contre la bande du passage
          if (waterTest) { const qx = sax[sg] + (sbx[sg] - sax[sg]) * _t, qz = saz[sg] + (sbz[sg] - saz[sg]) * _t; if (waterTest(qx, qz) || waterTest(qx + 4, qz) || waterTest(qx - 4, qz) || waterTest(qx, qz + 4) || waterTest(qx, qz - 4)) return true; }
        }
      }
      return false;
    };
    for (const [s0, s1, cutA, cutB, oA, oB] of freeRuns(r)) {
      const okW = !noCross && r._w >= 4.4 && s1 - s0 > 16;
      const okO = (o) => o >= 0 && !roads[o]._ped && !roads[o]._mw;
      let cwA = okW && cutA && okO(oA), cwB = okW && cutB && okO(oB);
      if (cwA && (inZone(pointAt(r, s0 + 3, 0, pa).x, pa.z, -2) || leveled(s0 + 3, oA) || leveled(s0, oA) || barred(s0 + 1.3, s0 + 4.3))) cwA = false;
      if (cwB && (inZone(pointAt(r, s1 - 3, 0, pa).x, pa.z, -2) || leveled(s1 - 3, oB) || leveled(s1, oB) || barred(s1 - 4.3, s1 - 1.3))) cwB = false;
      let a = s0 + (cwA ? 6.4 : 0.6), b = s1 - (cwB ? 6.4 : 0.6);
      // pas de lignes de voie sur le pavage des places (zones)
      if (zones.length) { while (b - a > 3 && inZone(pointAt(r, a, 0, pa).x, pa.z, 1)) a += 2; while (b - a > 3 && inZone(pointAt(r, b, 0, pa).x, pa.z, 1)) b -= 2; }
      const big = (o) => r._lanes >= 3 || (roads[o]._lanes | 0) >= 3 || (r._lanes >= 2 && (roads[o]._lanes | 0) >= 2);
      out.push({ s0, s1, a, b, cwA, cwB, lightB: cwB && big(oB), lightA: cwA && !r.oneway && big(oA) });
    }
    r._info = out;
    return out;
  }

  // --- répartition par tuile (construction paresseuse) : tronçons [route, sA, sB], carrefours, zones
  const tilePieces = new Map(), tileJunctions = new Map(), tileZones = new Map();
  const push = (map, key, v) => { let a = map.get(key); if (!a) map.set(key, (a = [])); a.push(v); };
  const ts = [];
  for (const r of roads) {
    let curKey = -1, sStart = 0;
    for (let k = 0; k < r.points.length - 1; k++) {
      const a = r.points[k], b = r.points[k + 1], L = r._cum[k + 1] - r._cum[k];
      ts.length = 0; ts.push(0, 1);
      const cut = (pa, pb) => { if (pa === pb) return; const lo = Math.min(pa, pb), hi = Math.max(pa, pb); for (let g = Math.floor(lo / TILE) + 1; g * TILE < hi; g++) ts.push((g * TILE - pa) / (pb - pa)); };
      cut(a[0], b[0]); cut(a[1], b[1]);
      if (ts.length > 2) ts.sort((p, q) => p - q);
      for (let i = 0; i + 1 < ts.length; i++) {
        const tm = (ts[i] + ts[i + 1]) / 2, key = tileKey(a[0] + (b[0] - a[0]) * tm, a[1] + (b[1] - a[1]) * tm);
        if (key !== curKey) { const s = r._cum[k] + L * ts[i]; if (curKey >= 0 && s > sStart) push(tilePieces, curKey, [r._i, sStart, s]); curKey = key; sStart = s; }
      }
    }
    if (curKey >= 0) push(tilePieces, curKey, [r._i, sStart, r._len]);
  }
  for (const e of junctions) push(tileJunctions, tileKey(e.p[0], e.p[1]), e);
  for (const q of zones) push(tileZones, tileKey(q.x, q.z), q);

  return {
    roads, junctions, zones, inZone, inPlaza, plazaNear, pointAt, pointAtD, eleAt, deckY, insideOther, cornerBlocked, cornerBlockedIn, cornerCands, segsNearList, walkOwner, clearance, segsInBox, sideCands, clearanceIn, walkOwnerIn, segmentsNear, roadAtPad, roadAt, edgeDistance, groundCover, segFlat, freeRuns, runsInfo,
    setWaterTest(fn, box = null) { if (waterTest !== fn || waterBox !== box) { waterTest = fn; waterBox = box; segDanger = new Uint8Array(nSeg); cellDanger = new Uint8Array(gw * gh); for (const r of roads) r._info = undefined; } },
    nearestRoadPoint, randomRoadPoint, tilePieces, tileJunctions, tileZones, leveled: nLeveled,
    bounds: { x0, x1, z0, z1 },
  };
}
