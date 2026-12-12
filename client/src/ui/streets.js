// Index des noms de rues et de leurs carrefours (contrat v7, chantier V1) — module PUR (aucun import, testable sous Node).
// Sert au sélecteur de départ de l'accueil : la recherche ne quitte jamais l'appareil, et un départ n'est jamais plus précis
// qu'un carrefour (un nœud du graphe routier commun à deux rues de noms différents).
//
// buildStreetIndex(worldData) -> { count, search(q) -> [{ name, key }] (8 au plus),
//                                  crossings(key) -> [{ x, z, with, label }] (12 au plus, dans l'ordre le long de la rue) }
// Un seul passage sur les arêtes (118 710 à Toulouse), tableaux typés ; rien n'est fait au chargement du module.

export const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const MAX_RESULTS = 8, MAX_CROSSINGS = 12, DEDUPE_M = 15;

export function buildStreetIndex(worldData) {
  const roads = worldData?.roads || [], nodes = worldData?.graph?.nodes || [], edges = worldData?.graph?.edges || [];
  const n = nodes.length;

  // ---- noms : un indice par nom normalisé (les tronçons de même nom sont regroupés) ; bretelles et voies sans nom exclues
  let maxId = 0;
  for (let i = 0; i < roads.length; i++) { const id = roads[i]?.id; if (id > maxId) maxId = id; }
  const nameOfRoad = new Int32Array(maxId + 1).fill(-1);
  const byKey = new Map(), names = [], keys = [];
  for (let i = 0; i < roads.length; i++) {
    const r = roads[i];
    if (!r || r.kind === 'ramp' || typeof r.name !== 'string' || !(r.id >= 0)) continue;
    const name = r.name.trim(); if (!name) continue;
    const key = norm(name); if (!key) continue;
    let k = byKey.get(key);
    if (k === undefined) { k = names.length; byKey.set(key, k); names.push(name); keys.push(key); }
    nameOfRoad[r.id] = k;
  }

  // ---- un passage sur les arêtes : les deux premiers noms distincts vus à chaque nœud (un troisième et au-delà : table d'appoint)
  const nA = new Int32Array(n).fill(-1), nB = new Int32Array(n).fill(-1), deg = new Uint8Array(n);
  const extra = new Map();
  const see = (i, k) => {
    if (deg[i] < 255) deg[i]++;
    if (k < 0) return;
    if (nA[i] < 0) { nA[i] = k; return; }
    if (nA[i] === k) return;
    if (nB[i] < 0) { nB[i] = k; return; }
    if (nB[i] === k) return;
    const l = extra.get(i);
    if (!l) extra.set(i, [k]); else if (!l.includes(k)) l.push(k);
  };
  for (let e = 0; e < edges.length; e++) {
    const ed = edges[e], a = ed[0], b = ed[1], rid = ed[2];
    if (!(a < n && b < n) || a === b) continue;
    const k = rid >= 0 && rid <= maxId ? nameOfRoad[rid] : -1;
    see(a, k); see(b, k);
  }

  // ---- carrefours par nom (liste compacte : début par nom, puis nœuds)
  const cnt = new Int32Array(names.length + 1);
  for (let i = 0; i < n; i++) if (nB[i] >= 0) { cnt[nA[i] + 1]++; cnt[nB[i] + 1]++; }
  for (const [, l] of extra) for (const k of l) cnt[k + 1]++;
  for (let k = 0; k < names.length; k++) cnt[k + 1] += cnt[k];
  const fill = cnt.slice(0, names.length), xn = new Int32Array(cnt[names.length]);
  for (let i = 0; i < n; i++) if (nB[i] >= 0) { xn[fill[nA[i]]++] = i; xn[fill[nB[i]]++] = i; }
  for (const [i, l] of extra) for (const k of l) xn[fill[k]++] = i;

  // ---- liste de recherche : seulement les rues qui ont au moins un carrefour
  const list = [];
  for (let k = 0; k < names.length; k++) if (cnt[k + 1] > cnt[k]) list.push(k);
  list.sort((a, b) => (keys[a] < keys[b] ? -1 : keys[a] > keys[b] ? 1 : 0));

  function search(q) {
    const nq = norm(q);
    if (nq.length < 2) return [];
    const toks = nq.split(' '), res = [];
    for (let j = 0; j < list.length; j++) {
      const k = list[j], key = keys[k];
      let ok = true;
      for (let t = 0; t < toks.length; t++) if (!key.includes(toks[t])) { ok = false; break; }
      if (!ok) continue;
      const sc = (key.startsWith(nq) ? 0 : (' ' + key).includes(' ' + nq) ? 2 : 8) + key.length * 0.01;
      res.push([sc, k]);
    }
    res.sort((a, b) => a[0] - b[0] || (keys[a[1]] < keys[b[1]] ? -1 : 1));
    return res.slice(0, MAX_RESULTS).map((r) => ({ name: names[r[1]], key: keys[r[1]] }));
  }

  /** Autre nom au nœud i (pas k) : le premier trouvé. */
  function other(i, k) {
    if (nA[i] !== k) return nA[i];
    if (nB[i] !== k) return nB[i];
    const l = extra.get(i);
    if (l) for (const o of l) if (o !== k) return o;
    return -1;
  }

  function crossings(key) {
    const k = byKey.get(norm(key));
    if (k === undefined) return [];
    let ids = Array.from(xn.subarray(cnt[k], cnt[k + 1]));
    if (!ids.length) return [];
    // un vrai carrefour (au moins trois arêtes) passe avant un simple changement de nom en pleine rue
    const real = ids.filter((i) => deg[i] >= 3);
    if (real.length) ids = real;
    // ordre le long de la rue : projection sur l'axe principal du nuage des carrefours
    let mx = 0, mz = 0;
    for (const i of ids) { mx += nodes[i][0]; mz += nodes[i][1]; }
    mx /= ids.length; mz /= ids.length;
    let sxx = 0, szz = 0, sxz = 0;
    for (const i of ids) { const dx = nodes[i][0] - mx, dz = nodes[i][1] - mz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; }
    const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz), ux = Math.cos(ang), uz = Math.sin(ang);
    ids.sort((a, b) => (nodes[a][0] * ux + nodes[a][1] * uz) - (nodes[b][0] * ux + nodes[b][1] * uz) || a - b);
    // dédoublonnage : à 15 m près, puis une seule entrée par rue croisée (chaussées séparées, tronçons répétés)
    const out = [], seen = new Set();
    for (const i of ids) {
      const x = nodes[i][0], z = nodes[i][1], o = other(i, k);
      if (o < 0 || seen.has(o)) continue;
      let dup = false;
      for (const c of out) if (Math.hypot(c.x - x, c.z - z) < DEDUPE_M) { dup = true; break; }
      if (dup) continue;
      seen.add(o);
      out.push({ x, z, with: names[o], label: `${names[k]} / ${names[o]}` });
    }
    if (out.length <= MAX_CROSSINGS) return out;
    // plus de douze : douze répartis d'un bout à l'autre de la rue
    const pick = [];
    for (let j = 0; j < MAX_CROSSINGS; j++) pick.push(out[Math.round(j * (out.length - 1) / (MAX_CROSSINGS - 1))]);
    return pick;
  }

  return { count: list.length, search, crossings };
}
