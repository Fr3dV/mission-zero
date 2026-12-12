// Liens (contrat v7) : analyseur unique, arrondi au carrefour, aller-retour build -> parseLink. Tourne sous Node,
// dans les deux villes (MZ_CITY=toulouse node --test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CITY_ID, geoFor } from '../../../shared/cities.js';
import { parseLink, LINK, createLinks } from './links.js';

const TLS = geoFor('toulouse'), PAR = geoFor('paris'), GEO = geoFor(CITY_ID);

test('parseLink : at valide, projeté à ± 1 m et arrondi à 5 décimales', () => {
  const l = parseLink('?city=toulouse&at=43.63701,1.39302', TLS);
  const [x, z] = TLS.lonLatToXZ(1.39302, 43.63701);
  assert.ok(Math.abs(l.at.x - x) < 1 && Math.abs(l.at.z - z) < 1);
  assert.equal(l.at.lat, 43.63701); assert.equal(l.at.lon, 1.39302);
  assert.deepEqual(l.errors, []);
  const r = parseLink('?at=48.8656049,2.3212049', PAR);
  assert.equal(r.at.lat, 48.8656); assert.equal(r.at.lon, 2.3212);
});

test('parseLink : at hors emprise ou mal formé -> null et erreur', () => {
  for (const q of ['?at=48.8656,2.3212', '?at=43.9,1.44', '?at=43.6,9.0']) {
    const l = parseLink(q, TLS);
    assert.equal(l.at, null, q); assert.deepEqual(l.errors, ['at'], q);
  }
  for (const q of ['?at=43,1', '?at=43.6045;1.444', '?at=43,6045,1,444', '?at=abc', '?at=', '?at=43.6045,1.444,7', '?at=1e2,3.0', '?at=43.60450000001,1.444']) {
    const l = parseLink(q, TLS);
    assert.equal(l.at, null, q); assert.deepEqual(l.errors, ['at'], q);
  }
});

test('parseLink : near mis en majuscules, rejeté hors alphabet ou hors longueur', () => {
  assert.equal(parseLink('?near=abcdef', TLS).near, 'ABCDEF');
  assert.equal(parseLink('?near=K7M2QP', TLS).near, 'K7M2QP');
  for (const bad of ['ABCDE', 'ABCDEFG', 'ABCDEO', 'ABCDE0', 'ABCDE1', 'ABCDEI', 'ABCDEL', 'AB CDE', '']) {
    const l = parseLink('?near=' + encodeURIComponent(bad), TLS);
    assert.equal(l.near, null, bad); assert.deepEqual(l.errors, ['near'], bad);
  }
});

test('parseLink : track = code ou « jour » (insensible à la casse), sinon null et erreur', () => {
  assert.equal(parseLink('?track=abc234', TLS).track, 'ABC234');
  assert.equal(parseLink('?track=JOUR', TLS).track, 'jour');
  assert.equal(parseLink('?track=Jour', TLS).track, 'jour');
  for (const bad of ['abc12', 'jours', 'ABCDEO', '<b>x</b>']) {
    const l = parseLink('?track=' + encodeURIComponent(bad), TLS);
    assert.equal(l.track, null, bad); assert.deepEqual(l.errors, ['track'], bad);
  }
});

test('parseLink : tp = id de monument ou x,z ; absent = null sans erreur', () => {
  assert.deepEqual(parseLink('?tp=eiffel', PAR).tp, { id: 'eiffel' });
  assert.deepEqual(parseLink('?tp=-120.5,340', PAR).tp, { x: -120.5, z: 340 });
  assert.deepEqual(parseLink('?tp=%3Cscript%3E', PAR), { at: null, near: null, track: null, tp: null, errors: ['tp'] });
  assert.deepEqual(parseLink('', PAR), { at: null, near: null, track: null, tp: null, errors: [] });
  assert.deepEqual(parseLink('?city=paris&room=amis&name=Zed', PAR), { at: null, near: null, track: null, tp: null, errors: [] });
  assert.deepEqual(parseLink(undefined, PAR).errors, []);
});

test('parseLink : plusieurs paramètres, erreurs cumulées dans l\'ordre at, near, track', () => {
  const l = parseLink('?city=toulouse&room=amis&at=43.60450,1.44400&near=k7m2qp&track=jour', TLS);
  assert.equal(l.near, 'K7M2QP'); assert.equal(l.track, 'jour'); assert.ok(l.at);
  assert.deepEqual(parseLink('?at=0.0,0.0&near=x&track=y', TLS).errors, ['at', 'near', 'track']);
});

test('LINK sous Node : tout à null, objet figé', () => {
  assert.deepEqual(LINK, { at: null, near: null, track: null, tp: null, errors: [] });
  assert.ok(Object.isFrozen(LINK));
});

// Petit quartier d'essai autour de l'origine de la ville (dans l'emprise des deux villes).
//   0 (0,0) carrefour à 4 branches ; 1..4 ses voisins ; 5 (600,0) bout d'impasse relié à 6 (700,0) ; 7 (300,0) nœud de degré 2.
function fakeCtx() {
  const nodes = [[0, 0], [100, 0], [-100, 0], [0, 100], [0, -100], [600, 0], [700, 0], [300, 0]];
  const edges = [[0, 1, 1], [1, 0, 1], [0, 2, 1], [2, 0, 1], [0, 3, 2], [3, 0, 2], [0, 4, 2], [1, 7, 1], [7, 1, 1], [5, 6, 3], [6, 5, 3]];
  const roads = [{ id: 1, name: 'Rue des Tilleuls' }, { id: 2, name: 'Avenue du Canal' }, { id: 3, name: 'Impasse des Lilas' }];
  return { worldData: { graph: { nodes, edges }, roads }, store: { room: 'amis' }, world: { nearestRoadPoint: (x, z) => ({ x: x + 1, z, road: { name: 'Chemin du Bout' } }) } };
}
function fakeStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}

test('snapPlace : carrefour (>= 3 voisins) à 250 m, sinon nœud à 400 m, sinon chaussée', () => {
  const links = createLinks(fakeCtx());
  const a = links.snapPlace(60, 20); // le nœud 1 (100, 0) est plus près, mais n'a que 2 voisins
  assert.equal(a.x, 0); assert.equal(a.z, 0);
  assert.equal(a.label, 'Rue des Tilleuls / Avenue du Canal');
  assert.ok(!/angle/i.test(a.label));
  const [lon, lat] = GEO.xzToLonLat(0, 0);
  assert.equal(a.lat, Math.round(lat * 1e5) / 1e5); assert.equal(a.lon, Math.round(lon * 1e5) / 1e5);
  const b = links.snapPlace(640, 10); // aucun carrefour à 250 m : nœud le plus proche
  assert.equal(b.x, 600); assert.equal(b.label, 'Impasse des Lilas');
  const c = links.snapPlace(2000, 2000); // rien à 400 m : chaussée la plus proche
  assert.equal(c.x, 2001); assert.equal(c.label, 'Chemin du Bout');
  const d = createLinks({ worldData: { graph: { nodes: [], edges: [] }, roads: [] } }).snapPlace(5, 6); // ni graphe ni monde
  assert.equal(d.x, 5); assert.equal(d.z, 6); assert.equal(d.label, 'carrefour');
});

test('build -> parseLink : aller-retour avec un faux location, at toujours arrondi au carrefour', () => {
  globalThis.location = { origin: 'https://exemple.test', pathname: '/jeu/', search: '' };
  try {
    const links = createLinks(fakeCtx());
    const url = links.build({ at: { x: 40, z: -30 }, room: true, near: 'k7m2qp', track: 'Jour' });
    assert.ok(url.startsWith(`https://exemple.test/jeu/?city=${CITY_ID}&room=amis&at=`), url);
    assert.match(url, /&at=-?\d+\.\d{5},-?\d+\.\d{5}&near=K7M2QP&track=jour$/);
    const l = parseLink(url.slice(url.indexOf('?')), GEO);
    assert.deepEqual(l.errors, []);
    assert.ok(Math.hypot(l.at.x, l.at.z) < 1, 'at à moins de 1 m du carrefour');
    assert.equal(l.near, 'K7M2QP'); assert.equal(l.track, 'jour');
    assert.equal(new URLSearchParams(url.slice(url.indexOf('?'))).get('room'), 'amis');
    // codes invalides et salle absente : omis
    const ctx = fakeCtx(); ctx.store.room = null;
    assert.equal(createLinks(ctx).build({ room: true, near: 'nope', track: 'abc12' }), `https://exemple.test/jeu/?city=${CITY_ID}`);
    assert.equal(links.build({ room: 'salle privée', track: 'abc234' }), `https://exemple.test/jeu/?city=${CITY_ID}&room=salle%20priv%C3%A9e&track=ABC234`);
    assert.equal(links.build(), `https://exemple.test/jeu/?city=${CITY_ID}`);
  } finally { delete globalThis.location; }
});

test('startPref : set repasse par snapPlace et calcule lat / lon, get reprojette, null efface', () => {
  globalThis.localStorage = fakeStorage();
  try {
    const links = createLinks(fakeCtx());
    assert.equal(links.startPref.get(), null);
    links.startPref.set({ x: 30, z: 40 });
    const raw = JSON.parse(globalThis.localStorage.getItem('mz.start.' + CITY_ID));
    assert.deepEqual(Object.keys(raw).sort(), ['label', 'lat', 'lon']);
    assert.equal(raw.label, 'Rue des Tilleuls / Avenue du Canal');
    const g = links.startPref.get();
    assert.ok(Math.hypot(g.x, g.z) < 1); assert.equal(g.label, raw.label); assert.equal(g.lat, raw.lat);
    links.startPref.set({ x: 30, z: 40, label: 'Mon coin' }); // label fourni gardé
    assert.equal(links.startPref.get().label, 'Mon coin');
    links.startPref.set(null);
    assert.equal(links.startPref.get(), null);
    // valeur hors emprise ou abîmée : rejetée
    globalThis.localStorage.setItem('mz.start.' + CITY_ID, JSON.stringify({ lat: 10, lon: 10, label: 'x' }));
    assert.equal(links.startPref.get(), null);
    globalThis.localStorage.setItem('mz.start.' + CITY_ID, '{oups');
    assert.equal(links.startPref.get(), null);
  } finally { delete globalThis.localStorage; }
});

test('graphe réel de la ville : 50 points -> lien relu à moins de 1 m d\'un carrefour ; index < 40 ms, appel < 1 ms', () => {
  const file = CITY_ID === 'toulouse' ? 'shared/world/toulouse/roads.json' : 'shared/world/paris.json';
  let data;
  try { data = JSON.parse(readFileSync(new URL('../../../' + file, import.meta.url))); } catch { return; } // données absentes : rien à vérifier
  globalThis.location = { origin: 'http://localhost:8760', pathname: '/', search: '' };
  try {
    const links = createLinks({ worldData: data, store: {} });
    const t0 = performance.now(); links.snapPlace(0, 0); const built = performance.now() - t0;
    const nodes = data.graph.nodes, nb = nodes.map(() => new Set());
    for (const [a, b] of data.graph.edges) { if (a !== b) { nb[a].add(b); nb[b].add(a); } }
    const B = GEO.BOUNDS;
    let seed = 12345; const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    let snapped = 0, callMs = 0;
    for (let k = 0; k < 50; k++) {
      // tirage dans le cœur de l'emprise (les bords de l'emprise peuvent être à plus de 250 m de toute rue)
      const x = B.minX + (0.2 + 0.6 * rnd()) * (B.maxX - B.minX), z = B.minZ + (0.2 + 0.6 * rnd()) * (B.maxZ - B.minZ);
      const t1 = performance.now(); const url = links.build({ at: { x, z } }); callMs += performance.now() - t1;
      const l = parseLink(url.slice(url.indexOf('?')), GEO);
      assert.ok(l.at, url);
      let best = Infinity, bi = -1;
      for (let i = 0; i < nodes.length; i++) { const d = Math.hypot(nodes[i][0] - l.at.x, nodes[i][1] - l.at.z); if (d < best) { best = d; bi = i; } }
      assert.ok(best < 1, `at à ${best.toFixed(2)} m d'un nœud`);
      // un carrefour (>= 3 voisins) existe-t-il à 250 m du point tiré ? Alors le lien DOIT en désigner un.
      let has3 = false;
      for (let i = 0; i < nodes.length && !has3; i++) if (nb[i].size >= 3 && Math.hypot(nodes[i][0] - x, nodes[i][1] - z) <= 250) has3 = true;
      if (has3) { snapped++; assert.ok(nb[bi].size >= 3, `nœud ${bi} : ${nb[bi].size} voisin(s)`); }
    }
    assert.ok(snapped >= 40, `${snapped} points sur 50 avaient un carrefour à 250 m`);
    assert.ok(built < 40 * 5, `index construit en ${built.toFixed(1)} ms`); // marge x5 : machine de test chargée (douze lots en parallèle)
    assert.ok(callMs / 50 < 1 * 5, `appel moyen ${(callMs / 50).toFixed(3)} ms`);
    console.log(`[links ${CITY_ID}] index ${built.toFixed(1)} ms, build moyen ${(callMs / 50).toFixed(3)} ms, ${snapped}/50 au carrefour`);
  } finally { delete globalThis.location; }
});
