// Grammaire des liens (contrat v7) — UN seul analyseur, exécuté UNE fois à l'import. FIGÉ : propriété intégrateur.
// Aucun autre fichier ne lit `location.search` ni `ctx.params` pour at, near ou track.
//
// Grammaire, dans cet ordre à l'écriture : ?city=<ville>&room=<salle>&at=<lat>,<lon>&near=<CODE>&track=<CODE|jour>
//   at    WGS84, 5 décimales, point décimal, séparateur virgule ; rejeté s'il sort de l'emprise de la ville.
//   near  code d'invitation : 6 caractères de ABCDEFGHJKMNPQRSTUVWXYZ23456789 (l'entrée est mise en majuscules).
//   track code de tracé (même alphabet) ou le mot réservé `jour` (insensible à la casse, rendu en minuscules).
//   tp    id de monument, ou `x,z` en mètres du repère de la ville (mise au point).
// Un lien n'est jamais plus précis qu'un carrefour : build() repasse toujours `at` par snapPlace().
//
// Les modules partagés sont importés par chemin relatif pour que links.test.js tourne sous Node.
import { CITY_ID, geoFor } from '../../../shared/cities.js';

const CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;
const AT_RE = /^-?\d{1,2}\.\d{1,7},-?\d{1,3}\.\d{1,7}$/;
const XZ_RE = /^-?\d{1,6}(\.\d{1,3})?,-?\d{1,6}(\.\d{1,3})?$/;
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const r5 = (v) => Math.round(v * 1e5) / 1e5;
const inside = (B, x, z) => x >= B.minX && x <= B.maxX && z >= B.minZ && z <= B.maxZ;

/**
 * Analyse une chaîne de requête. Pur.
 * @param {string} search  '?a=b…'
 * @param {{ BOUNDS, lonLatToXZ, xzToLonLat }} geo  objet de geoFor(ville)
 * @returns {{ at: { lat, lon, x, z } | null, near: string | null, track: string | null, tp: { id } | { x, z } | null, errors: string[] }}
 *   errors = noms des paramètres présents mais rejetés.
 */
export function parseLink(search, geo) {
  const out = { at: null, near: null, track: null, tp: null, errors: [] };
  let q;
  try { q = new URLSearchParams(typeof search === 'string' ? search : ''); } catch { return out; }

  const at = q.get('at');
  if (at != null) {
    let ok = false;
    if (AT_RE.test(at) && geo) {
      const [a, b] = at.split(',');
      const lat = r5(+a), lon = r5(+b);
      const [x, z] = geo.lonLatToXZ(lon, lat);
      if (Number.isFinite(x) && Number.isFinite(z) && inside(geo.BOUNDS, x, z)) { out.at = { lat, lon, x, z }; ok = true; }
    }
    if (!ok) out.errors.push('at');
  }

  const near = q.get('near');
  if (near != null) {
    const c = near.toUpperCase();
    if (CODE_RE.test(c)) out.near = c; else out.errors.push('near');
  }

  const track = q.get('track');
  if (track != null) {
    const c = track.toUpperCase();
    if (c === 'JOUR') out.track = 'jour';
    else if (CODE_RE.test(c)) out.track = c;
    else out.errors.push('track');
  }

  const tp = q.get('tp');
  if (tp != null) {
    if (XZ_RE.test(tp)) { const [x, z] = tp.split(',').map(Number); out.tp = { x, z }; }
    else if (ID_RE.test(tp)) out.tp = { id: tp };
    else out.errors.push('tp');
  }
  return out;
}

const loc = () => (typeof location !== 'undefined' && location ? location : null);
const deepFreeze = (o) => { for (const v of Object.values(o)) if (v && typeof v === 'object') Object.freeze(v); return Object.freeze(o); };

/** Lien de la page courante (figé). Sous Node : tout à null. */
export const LINK = deepFreeze(loc() ? parseLink(loc().search || '', geoFor(CITY_ID)) : { at: null, near: null, track: null, tp: null, errors: [] });

/**
 * @returns {{ link, build(o) -> string, snapPlace(x, z) -> { x, z, lat, lon, label }, startPref: { get(), set(p) } }}
 */
export function createLinks(ctx) {
  const geo = geoFor(CITY_ID);
  const CELL = 100, SNAP_R = 250, NODE_R = 400;
  let idx = null;

  // Index paresseux des nœuds du graphe routier : grille de 100 m (tri par comptage), arêtes par nœud (deux sens confondus).
  function index() {
    if (idx) return idx;
    const graph = ctx.worldData?.graph, nodes = graph?.nodes || [], edges = graph?.edges || [], n = nodes.length;
    const start = new Int32Array(n + 1);
    for (let i = 0; i < edges.length; i++) { const e = edges[i]; if (e[0] < n && e[1] < n) { start[e[0] + 1]++; start[e[1] + 1]++; } }
    for (let i = 0; i < n; i++) start[i + 1] += start[i];
    const fill = start.slice(0, n), adjN = new Int32Array(start[n]), adjR = new Int32Array(start[n]);
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i], a = e[0], b = e[1];
      if (!(a < n && b < n)) continue;
      let k = fill[a]++; adjN[k] = b; adjR[k] = e[2];
      k = fill[b]++; adjN[k] = a; adjR[k] = e[2];
    }
    // degré = nombre de voisins DISTINCTS
    const deg = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      let d = 0;
      for (let k = start[i], e = start[i + 1]; k < e; k++) {
        const v = adjN[k];
        if (v === i) continue;
        let seen = false;
        for (let j = start[i]; j < k; j++) if (adjN[j] === v) { seen = true; break; }
        if (!seen) d++;
      }
      deg[i] = Math.min(255, d);
    }
    // grille
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < n; i++) { const p = nodes[i]; if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0]; if (p[1] < minZ) minZ = p[1]; if (p[1] > maxZ) maxZ = p[1]; }
    if (!n) { minX = minZ = 0; maxX = maxZ = 0; }
    const gw = Math.floor((maxX - minX) / CELL) + 1, gh = Math.floor((maxZ - minZ) / CELL) + 1;
    const cellOf = new Int32Array(n), cellStart = new Int32Array(gw * gh + 1);
    for (let i = 0; i < n; i++) { const c = Math.floor((nodes[i][1] - minZ) / CELL) * gw + Math.floor((nodes[i][0] - minX) / CELL); cellOf[i] = c; cellStart[c + 1]++; }
    for (let c = 0; c < gw * gh; c++) cellStart[c + 1] += cellStart[c];
    const cfill = cellStart.slice(0, gw * gh), items = new Int32Array(n);
    for (let i = 0; i < n; i++) items[cfill[cellOf[i]]++] = i;
    idx = { nodes, n, start, adjR, deg, minX, minZ, gw, gh, cellStart, items, names: null };
    return idx;
  }

  /** Nœud le plus proche à `radius` au plus, de degré >= minDeg ; -1 sinon. */
  function nearestNode(I, x, z, radius, minDeg) {
    if (!I.n) return -1;
    const cx = Math.floor((x - I.minX) / CELL), cz = Math.floor((z - I.minZ) / CELL), span = Math.ceil(radius / CELL);
    let best = -1, bd = radius * radius;
    for (let iz = Math.max(0, cz - span), ez = Math.min(I.gh - 1, cz + span); iz <= ez; iz++) {
      for (let ix = Math.max(0, cx - span), ex = Math.min(I.gw - 1, cx + span); ix <= ex; ix++) {
        const c = iz * I.gw + ix;
        for (let k = I.cellStart[c], e = I.cellStart[c + 1]; k < e; k++) {
          const i = I.items[k];
          if (I.deg[i] < minDeg) continue;
          const dx = I.nodes[i][0] - x, dz = I.nodes[i][1] - z, d = dx * dx + dz * dz;
          if (d <= bd) { bd = d; best = i; }
        }
      }
    }
    return best;
  }

  /** « A / B » (les deux noms distincts les plus fréquents au nœud), sinon le nom de la rue, sinon « carrefour ». */
  function labelOf(I, i) {
    if (!I.names) {
      I.names = new Map();
      for (const r of ctx.worldData?.roads || []) if (r && typeof r.name === 'string' && r.name.trim()) I.names.set(r.id, r.name.trim());
    }
    const count = new Map();
    for (let k = I.start[i], e = I.start[i + 1]; k < e; k++) {
      const name = I.names.get(I.adjR[k]);
      if (name) count.set(name, (count.get(name) || 0) + 1);
    }
    const top = [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map((e) => e[0]); // tri stable : à égalité, ordre des arêtes
    return top.length === 2 ? `${top[0]} / ${top[1]}` : top[0] || 'carrefour';
  }

  const place = (x, z, label) => { const [lon, lat] = geo.xzToLonLat(x, z); return { x, z, lat: r5(lat), lon: r5(lon), label }; };

  /**
   * Arrondi au carrefour : nœud du graphe ayant au moins 3 voisins distincts le plus proche à 250 m au plus, sinon nœud
   * le plus proche à 400 m, sinon point de chaussée le plus proche.
   */
  function snapPlace(x, z) {
    x = +x; z = +z;
    if (!Number.isFinite(x) || !Number.isFinite(z)) { x = 0; z = 0; }
    const I = index();
    let i = nearestNode(I, x, z, SNAP_R, 3);
    if (i < 0) i = nearestNode(I, x, z, NODE_R, 0);
    if (i >= 0) return place(I.nodes[i][0], I.nodes[i][1], labelOf(I, i));
    let r = null;
    try { r = ctx.world?.nearestRoadPoint?.(x, z) || null; } catch { r = null; }
    const name = typeof r?.road?.name === 'string' && r.road.name.trim() ? r.road.name.trim() : 'carrefour';
    return place(r?.x ?? x, r?.z ?? z, name);
  }

  /** URL absolue : city toujours présent, puis room, at, near, track. */
  function build(o = {}) {
    const l = loc();
    let url = (l ? `${l.origin || ''}${l.pathname || '/'}` : '/') + '?city=' + CITY_ID;
    const room = o.room === true ? ctx.store?.room : o.room;
    if (typeof room === 'string' && room) url += '&room=' + encodeURIComponent(room);
    if (o.at && Number.isFinite(+o.at.x) && Number.isFinite(+o.at.z)) {
      const s = snapPlace(+o.at.x, +o.at.z);
      url += `&at=${s.lat.toFixed(5)},${s.lon.toFixed(5)}`;
    }
    if (typeof o.near === 'string' && CODE_RE.test(o.near.toUpperCase())) url += '&near=' + o.near.toUpperCase();
    if (typeof o.track === 'string') {
      const c = o.track.toUpperCase();
      if (c === 'JOUR') url += '&track=jour'; else if (CODE_RE.test(c)) url += '&track=' + c;
    }
    return url;
  }

  // Départ retenu : localStorage `mz.start.<ville>` = { lat, lon, label }.
  const KEY = 'mz.start.' + CITY_ID;
  const ls = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; } };
  const startPref = {
    get() {
      try {
        const v = JSON.parse(ls()?.getItem(KEY) || 'null');
        if (!v || typeof v.lat !== 'number' || typeof v.lon !== 'number') return null;
        const [x, z] = geo.lonLatToXZ(v.lon, v.lat);
        if (!Number.isFinite(x) || !Number.isFinite(z) || !inside(geo.BOUNDS, x, z)) return null;
        return { x, z, lat: v.lat, lon: v.lon, label: typeof v.label === 'string' && v.label ? v.label.slice(0, 80) : 'carrefour' };
      } catch { return null; }
    },
    /** p = { x, z, label? } | null. Le point repasse TOUJOURS par snapPlace ; le label fourni est gardé s'il existe. */
    set(p) {
      try {
        if (!p || !Number.isFinite(+p.x) || !Number.isFinite(+p.z)) { ls()?.removeItem(KEY); return; }
        const s = snapPlace(+p.x, +p.z);
        ls()?.setItem(KEY, JSON.stringify({ lat: s.lat, lon: s.lon, label: typeof p.label === 'string' && p.label ? p.label : s.label }));
      } catch { /* stockage indisponible (navigation privée) : le départ n'est pas retenu */ }
    },
  };

  return { link: LINK, build, snapPlace, startPref };
}
