// Construit shared/world/<ville>/terrain.json : relief réel (IGN RGE ALTI) ramené au repère du moteur, où les quais
// sont à y = 0 et l'eau à −4 partout. À lancer après roads.mjs (lit roads.json pour l'eau, les voies et les rails).
//
// 1. Surface de référence de l'eau : chaque plan d'eau (fleuve, lacs), canal et rivière impose son altitude
//    réelle ; entre eux, la surface est interpolée de façon harmonique (équation de Laplace). C'est la
//    généralisation du « plan incliné ajusté sur le fleuve » : elle suit la pente de la Garonne (≈ 20 m du sud au
//    nord), les biefs du canal du Midi (perché ≈ 14 m au-dessus du fleuve) et chaque lac.
// 2. relief = altitude − (surface de l'eau + 4 m), borné à ≥ 0 : hauteur au-dessus du niveau des quais.
// 3. Forçage à 0 à moins de 60 m des grands plans d'eau et des canaux, fondu jusqu'à 300 m (15 m / 80 m pour les
//    petits plans d'eau et les rivières étroites).
// 4. Les remblais et tranchées des autoroutes, bretelles, voies ferrées et des tronçons dénivelés (ele ≠ 0) sont
//    gommés (interpolation depuis les bords du couloir) : les niveaux superposés viennent du seul champ `ele`.
// 5. Lissage léger, moyenne par blocs à 30 m, entiers au pas de 0,1 m.
// Usage : node tools/osm/build.mjs --city toulouse --only terrain
//         node tools/osm/v5/terrain.mjs --city paris [--out fichier.json]
//
// PARIS (ancien format : shared/world/paris.json produit par tools/osm/build.mjs, pas de roads.json v5) :
//   - eau = river.polygons de paris.json (la Seine, celle que dessine river.js), îles retirées ; les canaux et bassins
//     (canal Saint-Martin, bassins des Récollets / des Marais) ne sont retenus que s'ils sont DANS l'emprise de jeu
//     (ils sont à l'est de BOUNDS, dans la seule marge du MNT, et le jeu ne les dessine pas : ignorés) ;
//   - « niveau des quais » mesuré : Paris a de hauts quais (≈ 6 à 7 m au-dessus de la Seine), alors que le moteur met
//     l'eau 4 m sous les quais. La surface de référence = eau + hauteur médiane des voies kind="quay" au-dessus de
//     l'eau : la Concorde et les quais hauts tombent naturellement à 0 ;
//   - forçage à 0 sur les îles et à moins de 40 m de la Seine, fondu jusqu'à 200 m (300 m effacerait les jardins du
//     Trocadéro et le pied de la colline de Chaillot, à 250-450 m du fleuve). Le fondu ne crée AUCUNE bosse : chaque
//     cellule de la bande est bornée par son voisin le plus haut situé plus loin de l'eau, et les bourrelets de moins
//     de 1,5 m qui touchent la bande (quai plus haut que l'esplanade des Invalides…) sont arasés à leur col. Les quatre
//     nœuds de toute maille qui touche la zone des 40 m sont à 0 : base = 0 partout à moins de 40 m de l'eau ;
//   - bruit : fermeture morphologique (rayon 30 m) qui comble les fosses étroites (patios, trémies), et son pendant,
//     un filtre de dynamique qui arase les bosses de moins de 0,8 m au-dessus de leur col (bruit du MNT sous les
//     bâtiments retirés) ; les buttes plus marquées restent intactes, sommet compris ;
//   - gommage : rails réels (OSM Overpass, .data/osm-paris/rails.json : faisceaux en tranchée de Saint-Lazare
//     / des Batignolles, du Nord, de l'Est) y compris les tronçons COUVERTS courts (dalle de la place de l'Europe,
//     boulevard des Batignolles : le MNT, sol nu, y montre le fond de la tranchée) et leurs talus (fermeture de 60 m
//     à moins de 40 m des voies, fondue jusqu'à 70 m), ponts et trémies routiers
//     (tunnel=yes de .data/osm/roads.json). Les rues qui traversent ou longent un couloir sont résolues d'abord, le
//     long du réseau des rues, depuis leurs bouts hors couloir : elles fixent le gommage au niveau de la rue au lieu
//     du fond des voies (place de l'Europe, ponts Cardinet, des Batignolles, Legendre). Puis le faisceau des Batignolles est
//     relevé à la surface de ses berges (relief à plus de 60 m des voies et sol des rues, interpolés) là où le gommage
//     restait plus bas ; aucune rue ne bouge, et les faisceaux du Nord et de l'Est ne sont pas touchés ;
//   - finitions sur la grille de 30 m : bosses de bruit de 0,4 à 2 m (que ni le sol des rues ni le MNT lissé à 150 m ne
//     montrent) remplacées par le relief qui les entoure — aucune aujourd'hui : toutes les bosses de la grille sont
//     réelles ; place de la Concorde et ses trottoirs ≤ 0,3 m (terrasses des Tuileries gardées).
//   Diagnostic : --dump <préfixe> écrit le relief brut à 10 m (.bin + .json).
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { OUT, ROOT, BOUNDS, CITY_ID, readJSON, writeAtomic, argOpt, lonLatToXZ, cached, cachePath } from './common.mjs';
import { loadDem } from './shapes.mjs';
import { polyArea, pointInPoly } from '../geom.mjs';

const t0 = Date.now(), log = (...a) => console.log(...a);
const dem = loadDem();
if (!dem) { console.error('Pas de MNT en cache (fetch.mjs --only dem) : terrain.json non généré, le monde restera plat.'); process.exit(1); }
const LEGACY = !existsSync(join(OUT, 'roads.json')) && existsSync(join(ROOT, 'shared', 'world', CITY_ID + '.json'));
const world = LEGACY ? legacyWorld() : readJSON(join(OUT, 'roads.json'));

/** Monde au format v5 minimal ({ river, waterways, roads, rails }) depuis l'ancien format (Paris). */
function legacyWorld() {
  const w = readJSON(join(ROOT, 'shared', 'world', CITY_ID + '.json'));
  const inB = (x, z) => x >= BOUNDS.minX && x <= BOUNDS.maxX && z >= BOUNDS.minZ && z <= BOUNDS.maxZ;
  const geomPts = (e) => (e.geometry || []).filter(Boolean).map((g) => lonLatToXZ(g.lon, g.lat));
  const roads = w.roads.map((r) => ({ kind: r.kind, width: r.width || 6, points: r.points, bridge: !!r.bridge, name: r.name || '', sidewalk: r.sidewalk || 0 }));
  // trémies et souterrains (exclus de paris.json) : la tranchée d'accès est dans le MNT
  const raw = join(ROOT, '.data', 'osm', 'roads.json'); let nT = 0;
  if (existsSync(raw)) for (const e of readJSON(raw).elements) {
    const t = e.tags || {}; if (e.type !== 'way' || !t.tunnel || t.tunnel === 'no') continue;
    const pts = geomPts(e); if (pts.length < 2) continue;
    roads.push({ kind: /trunk|_link/.test(t.highway) ? 'ramp' : 'street', width: 7, points: pts, tunnel: true }); nT++;
  }
  const rails = [], covered = []; let nR = 0, nC = 0;
  if (cached('rails.json')) for (const e of readJSON(cachePath('rails.json')).elements) {
    const t = e.tags || {}; if (e.type !== 'way' || !/^(rail|subway|light_rail)$/.test(t.railway || '')) continue;
    if (t.bridge && t.bridge !== 'no') continue; // viaduc (métro aérien) : le sol dessous est la rue
    const pts = geomPts(e); if (pts.length < 2) continue;
    const yard = /^(yard|siding|crossover|spur)$/.test(t.service || '');
    if (t.tunnel && t.tunnel !== 'no' && !t.cutting) { // couvert : en général le MNT montre la surface au-dessus…
      if (t.railway === 'rail' && (t.layer || '-1') === '-1') covered.push({ kind: 'train', points: pts, yard }); // …sauf sous une dalle (plus bas)
      continue;
    }
    rails.push({ kind: t.railway === 'rail' ? 'train' : 'metro', points: pts, yard }); nR++;
  }
  // Tronçons couverts d'une tranchée (place de l'Europe, boulevard des Batignolles, approches de l'Est) : le MNT est un
  // sol nu, la dalle ou le tablier est retiré et il montre le FOND de la tranchée. On les gomme comme les voies à ciel
  // ouvert s'ils sont courts et que leurs deux bouts sont proches d'une voie à ciel ouvert ; les vrais souterrains
  // (layer ≤ -2 : RER, EOLE ; longs tronçons couverts du RER C le long des quais) restent tels que le MNT les montre.
  { const open = []; for (const r of rails) if (r.kind === 'train') alongLine(r.points, 20, (x, z) => open.push([x, z]));
    const cell = 100, idx = new Map(); for (const p of open) { const k = Math.floor(p[0] / cell) + ',' + Math.floor(p[1] / cell); (idx.get(k) || idx.set(k, []).get(k)).push(p); }
    const near = (p, d) => { const a = Math.floor(p[0] / cell), b = Math.floor(p[1] / cell); for (let i = a - 2; i <= a + 2; i++) for (let j = b - 2; j <= b + 2; j++) for (const q of idx.get(i + ',' + j) || []) if (Math.hypot(q[0] - p[0], q[1] - p[1]) <= d) return true; return false; };
    for (const r of covered) { let L = 0; for (let k = 1; k < r.points.length; k++) L += Math.hypot(r.points[k][0] - r.points[k - 1][0], r.points[k][1] - r.points[k - 1][1]);
      if (L <= 250 && near(r.points[0], 120) && near(r.points[r.points.length - 1], 120)) { rails.push(r); nC++; } } }
  // canaux / bassins : seulement s'ils sont dans l'emprise de jeu (le jeu ne dessine que la Seine)
  const waterways = []; const wf = join(ROOT, '.data', 'osm', 'water.json'); let nOut = 0;
  if (existsSync(wf)) for (const e of readJSON(wf).elements) {
    const t = e.tags || {}; if (t.water !== 'canal' && t.waterway !== 'canal') continue;
    const pts = geomPts(e); if (pts.length < 2) continue;
    const c = pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length], [0, 0]);
    if (inB(c[0], c[1])) waterways.push({ kind: 'canal', width: 20, points: pts }); else nOut++;
  }
  log(`ancien format (${CITY_ID}.json) : ${w.roads.length} routes, ${nT} tunnels/trémies, ${nR} voies ferrées à ciel ouvert, ${nC} tronçons couverts de tranchée, ${waterways.length} canaux dans l'emprise (${nOut} hors emprise ignorés)`);
  return { river: { polygons: w.river.polygons, islands: (w.river.islands || []).map((i) => i.polygon || i) }, waterways, roads, rails, plazas: w.plazas || [], parks: w.parks || [] };
}
const { nx, nz, cell: C, x0, z0 } = dem, N = nx * nz;
const H = new Float32Array(N);
{ // trous éventuels du MNT : valeur du voisin précédent
  let last = 140; for (let i = 0; i < N; i++) { const v = dem.data[i]; if (v > -500 && v < 5000) { H[i] = v; last = v; } else H[i] = last; } }
const ix = (x) => Math.round((x - x0) / C), iz = (z) => Math.round((z - z0) / C);
const inGrid = (i, j) => i >= 0 && j >= 0 && i < nx && j < nz;

// ───── rastérisation ─────
function fillPoly(poly, fn) { // cellules dont le centre est dans le polygone
  let zmin = Infinity, zmax = -Infinity; for (const p of poly) { if (p[1] < zmin) zmin = p[1]; if (p[1] > zmax) zmax = p[1]; }
  for (let j = Math.max(0, Math.ceil((zmin - z0) / C)); j <= Math.min(nz - 1, Math.floor((zmax - z0) / C)); j++) {
    const z = z0 + j * C, xs = [];
    for (let k = 0, n = poly.length; k < n; k++) { const a = poly[k], b = poly[(k + 1) % n]; if ((a[1] > z) !== (b[1] > z)) xs.push(a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0])); }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) for (let i = Math.max(0, Math.ceil((xs[k] - x0) / C)); i <= Math.min(nx - 1, Math.floor((xs[k + 1] - x0) / C)); i++) fn(i, j);
  }
}
function alongLine(points, step, fn) { for (let k = 1; k < points.length; k++) { const [ax, az] = points[k - 1], [bx, bz] = points[k], L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / step)); for (let s = k === 1 ? 0 : 1; s <= n; s++) fn(ax + ((bx - ax) * s) / n, az + ((bz - az) * s) / n); } }
function disc(x, z, r, fn) { const ci = ix(x), cj = iz(z), n = Math.ceil(r / C); for (let dj = -n; dj <= n; dj++) for (let di = -n; di <= n; di++) { const i = ci + di, j = cj + dj; if (inGrid(i, j) && Math.hypot(x0 + i * C - x, z0 + j * C - z) <= r) fn(i, j); } }
const median = (v) => { const s = Array.from(v).sort((a, b) => a - b); return s[s.length >> 1]; };

// ───── 1. niveaux de l'eau ─────
const level = new Float32Array(N).fill(NaN); // altitude de la surface de l'eau là où elle est connue
const bigMask = new Uint8Array(N), smallMask = new Uint8Array(N), wetMask = new Uint8Array(N);
let nBig = 0, nSmall = 0;
const islandMask = new Uint8Array(N); // îles dans l'emprise du fleuve (ancien format : non retirées des polygones)
for (const isl of (LEGACY && world.river.islands) || []) fillPoly(isl, (i, j) => { islandMask[j * nx + i] = 1; });
for (const poly of world.river.polygons) {
  const area = Math.abs(polyArea(poly)), cells = [];
  fillPoly(poly, (i, j) => { if (!islandMask[j * nx + i]) cells.push(j * nx + i); });
  if (!cells.length) continue;
  const lv = median(cells.map((c) => H[c]));
  const isRiver = area > 250000; // la Garonne : niveau variable le long du cours (pente, chaussées du Bazacle…)
  for (const c of cells) { level[c] = isRiver ? H[c] : lv; wetMask[c] = 1; if (area >= 10000) bigMask[c] = 1; else smallMask[c] = 1; }
  if (area >= 10000) nBig++; else nSmall++;
}
// fleuve : médiane locale (rayon 40 m) parmi les cellules en eau, pour ignorer piles de ponts et îlots
{ const src = level.slice(); const R = 4;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const c = j * nx + i; if (!bigMask[c] || Number.isNaN(src[c])) continue; const v = []; for (let dj = -R; dj <= R; dj += 2) for (let di = -R; di <= R; di += 2) { const a = i + di, b = j + dj; if (inGrid(a, b) && wetMask[b * nx + a] && !Number.isNaN(src[b * nx + a])) v.push(src[b * nx + a]); } if (v.length >= 3) level[c] = median(v); } }
let nCanal = 0, nRiver = 0;
for (const w of world.waterways || []) {
  if (w.kind === 'stream') continue;
  const pts = []; alongLine(w.points, C, (x, z) => pts.push([x, z]));
  // surface de l'eau = point le plus bas du MNT à moins de 10 m de l'axe, puis médiane glissante (± 150 m)
  const raw = pts.map(([x, z]) => { let m = Infinity; const ci = ix(x), cj = iz(z); for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) if (inGrid(ci + di, cj + dj)) m = Math.min(m, H[(cj + dj) * nx + ci + di]); return m; });
  const sm = raw.map((_, k) => median(raw.slice(Math.max(0, k - 15), k + 16)));
  const r = Math.max(C * 0.75, w.width / 2 + 3);
  pts.forEach(([x, z], k) => disc(x, z, r, (i, j) => { const c = j * nx + i; if (wetMask[c]) return; level[c] = sm[k]; if (w.kind === 'canal') bigMask[c] = 1; else smallMask[c] = 1; }));
  if (w.kind === 'canal') nCanal++; else nRiver++;
}
log(`eau : ${nBig} grands plans d'eau, ${nSmall} petits, ${nCanal} canaux, ${nRiver} rivières imposent leur niveau`);

// ───── surface de référence : interpolation harmonique (grille grossière de 80 m, puis affinage) ─────
const F = 8, cx = Math.ceil(nx / F), cz = Math.ceil(nz / F);
const cv = new Float64Array(cx * cz), cfix = new Uint8Array(cx * cz);
{ const sum = new Float64Array(cx * cz), cnt = new Uint32Array(cx * cz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const v = level[j * nx + i]; if (!Number.isNaN(v)) { const k = Math.floor(j / F) * cx + Math.floor(i / F); sum[k] += v; cnt[k]++; } }
  let tot = 0, n = 0; for (let k = 0; k < cv.length; k++) if (cnt[k]) { cv[k] = sum[k] / cnt[k]; cfix[k] = 1; tot += cv[k]; n++; }
  const mean = tot / n; for (let k = 0; k < cv.length; k++) if (!cfix[k]) cv[k] = mean;
  for (let it = 0; it < 4000; it++) { // Gauss-Seidel avec sur-relaxation, bords en miroir
    let maxd = 0;
    for (let j = 0; j < cz; j++) for (let i = 0; i < cx; i++) { const k = j * cx + i; if (cfix[k]) continue; const a = cv[j * cx + (i > 0 ? i - 1 : i + 1)], b = cv[j * cx + (i < cx - 1 ? i + 1 : i - 1)], c = cv[(j > 0 ? j - 1 : j + 1) * cx + i], d = cv[(j < cz - 1 ? j + 1 : j - 1) * cx + i]; const nv = cv[k] + 1.85 * ((a + b + c + d) / 4 - cv[k]); maxd = Math.max(maxd, Math.abs(nv - cv[k])); cv[k] = nv; }
    if (maxd < 0.002) { log(`surface de référence : convergence en ${it} itérations`); break; }
  } }
const datum = new Float32Array(N);
for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { // bilinéaire depuis la grille grossière (valeurs au centre des blocs)
  const fx = Math.max(0, Math.min(cx - 1.001, (i + 0.5) / F - 0.5)), fz = Math.max(0, Math.min(cz - 1.001, (j + 0.5) / F - 0.5)), a = fx | 0, b = fz | 0, tx = fx - a, tz = fz - b;
  const p = cv[b * cx + a] + (cv[b * cx + a + 1] - cv[b * cx + a]) * tx, q = cv[(b + 1) * cx + a] + (cv[(b + 1) * cx + a + 1] - cv[(b + 1) * cx + a]) * tx;
  const c = j * nx + i; datum[c] = Number.isNaN(level[c]) ? p + (q - p) * tz : level[c];
}
for (let it = 0; it < 40; it++) for (let j = 1; j < nz - 1; j++) for (let i = 1; i < nx - 1; i++) { const c = j * nx + i; if (!Number.isNaN(level[c])) continue; datum[c] = (datum[c - 1] + datum[c + 1] + datum[c - nx] + datum[c + nx]) / 4; }

// ───── 2. relief au-dessus du niveau des quais ─────
let BANK = 4;
if (LEGACY) { // hauteur réelle des quais hauts au-dessus de l'eau : médiane du MNT le long des voies kind="quay"
  const d = []; for (const r of world.roads) if (r.kind === 'quay' && !r.bridge) alongLine(r.points, C, (x, z) => { const i = ix(x), j = iz(z); if (inGrid(i, j) && !wetMask[j * nx + i]) d.push(H[j * nx + i] - datum[j * nx + i]); });
  if (d.length > 50) BANK = Math.round(median(d) * 10) / 10;
  log(`quais hauts : ${BANK} m au-dessus de l'eau (médiane de ${d.length} points ; 4 m dans le moteur)`);
}
let R = new Float32Array(N);
for (let c = 0; c < N; c++) R[c] = Math.max(0, H[c] - datum[c] - BANK);
const R0 = Float32Array.from(H, (v, c) => v - datum[c] - BANK); // relief brut (MNT sans aucun filtre), pour --dump
if (LEGACY) { // fermeture morphologique (rayon 30 m) : comble patios, trémies et fosses étroites, ne touche pas aux buttes
  const morph = (src, r, max) => { const out = new Float32Array(N); for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { let v = max ? -Infinity : Infinity; for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) { if (di * di + dj * dj > r * r + 0.5) continue; const a = Math.max(0, Math.min(nx - 1, i + di)), b = Math.max(0, Math.min(nz - 1, j + dj)); const w = src[b * nx + a]; v = max ? Math.max(v, w) : Math.min(v, w); } out[j * nx + i] = v; } return out; };
  const r = Math.round(30 / C), closed = morph(morph(R, r, true), r, false); let n = 0;
  for (let c = 0; c < N; c++) { if (closed[c] - R[c] > 0.5) n++; R[c] = closed[c]; }
  log(`fermeture morphologique : ${(n * C * C / 1e6).toFixed(2)} km² de fosses comblées (> 0,5 m)`);
  // pendant de la fermeture pour les BOSSES : filtre de dynamique. Une bosse (maximum régional) qui dépasse de moins de
  // DYN son col le plus haut vers le reste du relief est arasée à ce col ; les buttes plus marquées (Montmartre,
  // Chaillot, Sainte-Geneviève, et même un talus de 1 m) restent INTACTES, sommet compris. Cible : le bruit du MNT
  // sous les bâtiments retirés (bosses de 0,3 à 0,8 m en zone plate) — R = max(0, …) garde les bosses et perd les creux.
  const DYN = 0.8, fl = flattenDomes(R, DYN);
  log(`filtre de dynamique : ${fl.domes} bosses de moins de ${DYN} m arasées (${(fl.cells * C * C / 1e6).toFixed(2)} km²)`);
}
/**
 * Arase (en place) les bosses de R dont la dynamique — hauteur au-dessus du col le plus haut qui les relie à un relief
 * plus élevé — est inférieure à dyn : chaque bosse descend exactement à son col, le reste de R n'est pas modifié.
 * keep(c) optionnel : une bosse n'est arasée que si l'une de ses cellules vérifie keep.
 */
function flattenDomes(R, dyn, keep) {
  const low = reconstructByDilation(R.map((v) => v - dyn), R);
  const lab = new Int32Array(N).fill(-1), peak = [], hit = [];
  for (let c0 = 0; c0 < N; c0++) { // composantes connexes (8-voisins) de { R > low }
    if (lab[c0] >= 0 || R[c0] - low[c0] <= 1e-4) continue;
    const id = peak.length, st = [c0]; let m = 0, k = !keep; lab[c0] = id;
    while (st.length) { const c = st.pop(), i = c % nx, j = (c / nx) | 0; m = Math.max(m, R[c] - low[c]); if (!k && keep(c)) k = true;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (!inGrid(a, b)) continue; const q = b * nx + a; if (lab[q] < 0 && R[q] - low[q] > 1e-4) { lab[q] = id; st.push(q); } } }
    peak.push(m); hit.push(k);
  }
  const ok = peak.map((m, id) => m < dyn - 1e-3 && hit[id]); let cells = 0;
  for (let c = 0; c < N; c++) if (lab[c] >= 0 && ok[lab[c]]) { R[c] = low[c]; cells++; }
  return { domes: ok.filter(Boolean).length, cells };
}
/** Reconstruction morphologique par dilatation de marker (≤ mask) sous mask, 8-voisins (passes avant / arrière). */
function reconstructByDilation(marker, mask) {
  const J = Float32Array.from(marker, (v, c) => Math.min(v, mask[c]));
  for (let pass = 0; pass < 500; pass++) {
    let changed = 0;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const c = j * nx + i; let v = J[c];
      if (i > 0) v = Math.max(v, J[c - 1]); if (j > 0) { v = Math.max(v, J[c - nx]); if (i > 0) v = Math.max(v, J[c - nx - 1]); if (i < nx - 1) v = Math.max(v, J[c - nx + 1]); }
      v = Math.min(v, mask[c]); if (v > J[c]) { J[c] = v; changed++; } }
    for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) { const c = j * nx + i; let v = J[c];
      if (i < nx - 1) v = Math.max(v, J[c + 1]); if (j < nz - 1) { v = Math.max(v, J[c + nx]); if (i < nx - 1) v = Math.max(v, J[c + nx + 1]); if (i > 0) v = Math.max(v, J[c + nx - 1]); }
      v = Math.min(v, mask[c]); if (v > J[c]) { J[c] = v; changed++; } }
    if (!changed) break;
  }
  return J;
}

// ───── 4. gommage des remblais / tranchées d'infrastructure (avant le forçage près de l'eau) ─────
const infra = new Uint8Array(N);
const mark = (points, r, pred) => { let k = 0; alongLine(points, C, (x, z) => { if (!pred || pred(x, z)) disc(x, z, r, (i, j) => { infra[j * nx + i] = 1; }); k++; }); };
for (const r of world.roads) {
  if (r.kind === 'motorway' || r.kind === 'trunk') mark(r.points, 45);
  else if (r.kind === 'ramp') mark(r.points, 28);
  else if (LEGACY) { if (r.bridge || r.tunnel) mark(r.points, 18 + r.width / 2); } // ancien format : pas de `ele`
  else if (r.ele) for (let k = 1; k < r.points.length; k++) if (Math.abs(r.ele[k - 1]) > 0.3 || Math.abs(r.ele[k]) > 0.3) mark([r.points[k - 1], r.points[k]], 22 + r.width / 2);
  else if (r.bridge || r.tunnel) mark(r.points, 18 + r.width / 2);
}
for (const r of world.rails || []) if (r.kind === 'train' || r.kind === 'metro') mark(r.points, r.yard ? 14 : 24);
if (LEGACY) { // « couvercle » des tranchées ferroviaires : le couloir gommé (24 m autour des voies) ne couvre pas toujours les
  // talus et murs de soutènement, que le MNT à 10 m étale sur 20 à 40 m : ses bords restaient à mi-pente et le gommage
  // laissait une rigole de 2 à 3 m entre les ponts. Fermeture morphologique de rayon 60 m (comble ce qui est plus étroit
  // que 120 m, ne change ni les pentes ni les buttes) appliquée à moins de 40 m des voies, fondue jusqu'à 70 m.
  const RL = 60, W0 = 40, W1 = 70;
  const onRail = new Uint8Array(N); for (const r of world.rails) if (r.kind === 'train') alongLine(r.points, C, (x, z) => { const i = ix(x), j = iz(z); if (inGrid(i, j)) onRail[j * nx + i] = 1; });
  const dR = distanceTo(onRail), rc = Math.round(RL / C), off = []; for (let dj = -rc; dj <= rc; dj++) for (let di = -rc; di <= rc; di++) if (di * di + dj * dj <= rc * rc + 0.5) off.push([di, dj]);
  const morph = (src, max, zone) => { const out = Float32Array.from(src); for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const c = j * nx + i; if (!zone(c)) continue; let v = max ? -Infinity : Infinity; for (const [di, dj] of off) { const w = src[Math.max(0, Math.min(nz - 1, j + dj)) * nx + Math.max(0, Math.min(nx - 1, i + di))]; v = max ? Math.max(v, w) : Math.min(v, w); } out[c] = v; } return out; };
  const closed = morph(morph(R, true, (c) => dR[c] < W1 + RL + C), false, (c) => dR[c] < W1);
  let n = 0; for (let c = 0; c < N; c++) { if (dR[c] >= W1) continue; const t = Math.max(0, Math.min(1, (dR[c] - W0) / (W1 - W0))), v = R[c] + (closed[c] - R[c]) * (1 - t * t * (3 - 2 * t)); if (v - R[c] > 0.5) n++; R[c] = v; }
  log(`couvercle des tranchées : ${(n * C * C / 1e6).toFixed(2)} km² relevés (> 0,5 m)`);
}
{ let n = 0; for (let c = 0; c < N; c++) n += infra[c];
  // Paris : les rues qui franchissent ou longent un couloir (place de l'Europe, ponts Cardinet, des Batignolles…) sont au
  // niveau de la rue, pas au fond de la tranchée que montre le MNT (sol nu, tabliers retirés). On les résout D'ABORD,
  // seules : interpolation harmonique le long du réseau des rues rastérisé (1D), bornée par les cellules de rue hors
  // couloir ; puis elles servent de valeurs imposées au gommage 2D. Sans elles, le gommage tirait le couloir vers le
  // fond des voies et la gare Saint-Lazare (≈ 2 m) : place de l'Europe 5 à 7 m sous ses rues d'accès.
  const fixed = new Uint8Array(N);
  if (LEGACY) {
    const road = new Uint8Array(N);
    for (const r of world.roads) if (!r.tunnel) alongLine(r.points, C / 2, (x, z) => disc(x, z, Math.max(C * 0.75, r.width / 2), (i, j) => { road[j * nx + i] = 1; }));
    const U = []; for (let c = 0; c < N; c++) if (road[c] && infra[c]) U.push(c);
    // composantes (4-voisins) des cellules de rue dans le couloir : seules celles qui touchent une rue hors couloir sont résolues
    const comp = new Int32Array(N).fill(-1), anchored = []; const nb = (c) => { const i = c % nx, j = (c / nx) | 0, o = []; if (i > 0) o.push(c - 1); if (i < nx - 1) o.push(c + 1); if (j > 0) o.push(c - nx); if (j < nz - 1) o.push(c + nx); return o; };
    for (const c0 of U) { if (comp[c0] >= 0) continue; const id = anchored.length, st = [c0]; let a = false; comp[c0] = id;
      while (st.length) { const c = st.pop(); for (const q of nb(c)) { if (!road[q]) continue; if (!infra[q]) a = true; else if (comp[q] < 0) { comp[q] = id; st.push(q); } } }
      anchored.push(a); }
    const V = U.filter((c) => anchored[comp[c]]), adj = V.map((c) => nb(c).filter((q) => road[q]));
    for (let it = 0; it < 20000; it++) { let md = 0;
      for (let k = 0; k < V.length; k++) { const c = V[k], a = adj[k]; let s = 0; for (const q of a) s += R[q]; const nv = R[c] + 1.5 * (s / a.length - R[c]); md = Math.max(md, Math.abs(nv - R[c])); R[c] = nv; }
      if (md < 1e-3) { log(`rues dans les couloirs : ${V.length} cellules imposées (convergence en ${it} itérations)`); break; } }
    for (const c of V) fixed[c] = 1;
  }
  // interpolation harmonique à l'intérieur du masque (les valeurs du bord sont conservées)
  for (let it = 0; it < 400; it++) for (let j = 1; j < nz - 1; j++) for (let i = 1; i < nx - 1; i++) { const c = j * nx + i; if (!infra[c] || fixed[c]) continue; R[c] += 1.6 * ((R[c - 1] + R[c + 1] + R[c - nx] + R[c + nx]) / 4 - R[c]); }
  for (let c = 0; c < N; c++) if (R[c] < 0) R[c] = 0;
  log(`infrastructures gommées : ${(n * C * C / 1e6).toFixed(1)} km² de couloirs`); }
if (LEGACY) { // « berges » des faisceaux ferroviaires : le gommage part du bord du couloir (24 m des voies), souvent encore sur
  // le talus ; le couvercle (fermeture 60 m) ne comble que ce qui est plus étroit que 120 m. Les faisceaux larges (Batignolles,
  // entre les ponts Cardinet et Mère-Teresa) gardaient une cuvette de 1 à 1,5 m sous leurs berges. Surface des berges =
  // interpolation harmonique du relief pris à plus de WB m de toute voie ET du sol de toutes les rues (elles passent par
  // la surface à leur niveau actuel : une rue n'est jamais déplacée, place de l'Europe et ponts compris) ; le couloir est
  // relevé à cette surface là où il est plus bas (jamais abaissé). Limité au faisceau Saint-Lazare / Batignolles (voies à
  // l'ouest de x = 600 et au nord de z = −1300, la gare elle-même exclue) : les faisceaux du Nord et de l'Est n'ont pas
  // de cuvette, et les relever déplaçait des rues réelles qui sont au vrai sol dans un creux naturel (rue de Maubeuge
  // +1,4 m, Cité de la Chapelle +0,7 m ; rues de Rome et de Stockholm +0,7 m quand la surface ne passait pas par les rues).
  const WB = 60, onT = new Uint8Array(N), SL = (x, z) => x > -1100 && x < 600 && z < -1300;
  for (const r of world.rails) if (r.kind === 'train') alongLine(r.points, C, (x, z) => { const i = ix(x), j = iz(z); if (SL(x, z) && inGrid(i, j)) onT[j * nx + i] = 1; });
  const onS = new Uint8Array(N); // sol des rues (hors souterrains et chemins piétons), demi-largeur au moins 5 m
  for (const r of world.roads) if (!r.tunnel && r.kind !== 'footway') alongLine(r.points, C / 2, (x, z) => disc(x, z, Math.max(5, r.width / 2), (i, j) => { onS[j * nx + i] = 1; }));
  const dT = distanceTo(onT), M = []; for (let c = 0; c < N; c++) { const i = c % nx, j = (c / nx) | 0; if (dT[c] <= WB && !onS[c] && i > 0 && j > 0 && i < nx - 1 && j < nz - 1) M.push(c); }
  const ref = Float32Array.from(R);
  for (let it = 0; it < 3000; it++) { let md = 0; for (const c of M) { const nv = ref[c] + 1.8 * ((ref[c - 1] + ref[c + 1] + ref[c - nx] + ref[c + nx]) / 4 - ref[c]); md = Math.max(md, Math.abs(nv - ref[c])); ref[c] = nv; } if (md < 1e-3) break; }
  let n = 0; for (const c of M) if (ref[c] > R[c]) { if (ref[c] - R[c] > 0.5) n++; R[c] = ref[c]; }
  log(`berges du faisceau Saint-Lazare / Batignolles : ${(n * C * C / 1e6).toFixed(2)} km² relevés de plus de 0,5 m (rues fixes)`);
}

// ───── 3. forçage à 0 près de l'eau (distance par transformée de chanfrein) ─────
function distanceTo(mask) {
  const D = new Float32Array(N).fill(1e9); for (let c = 0; c < N; c++) if (mask[c]) D[c] = 0;
  const a = C, b = C * Math.SQRT2;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const c = j * nx + i; let d = D[c]; if (i > 0) d = Math.min(d, D[c - 1] + a); if (j > 0) { d = Math.min(d, D[c - nx] + a); if (i > 0) d = Math.min(d, D[c - nx - 1] + b); if (i < nx - 1) d = Math.min(d, D[c - nx + 1] + b); } D[c] = d; }
  for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) { const c = j * nx + i; let d = D[c]; if (i < nx - 1) d = Math.min(d, D[c + 1] + a); if (j < nz - 1) { d = Math.min(d, D[c + nx] + a); if (i < nx - 1) d = Math.min(d, D[c + nx + 1] + b); if (i > 0) d = Math.min(d, D[c + nx - 1] + b); } D[c] = d; }
  return D;
}
const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const dBig = distanceTo(bigMask), dSmall = distanceTo(smallMask);
const fade = new Float32Array(N);
const [F0, F1] = LEGACY ? [40, 160] : [60, 240]; // Paris : 40 m, fondu jusqu'à 200 m (voir l'en-tête)
for (let c = 0; c < N; c++) fade[c] = islandMask[c] ? 0 : Math.min(smooth((dBig[c] - F0) / F1), smooth((dSmall[c] - 15) / 65));
for (let c = 0; c < N; c++) R[c] *= fade[c];
if (LEGACY) { // fondu SANS bosse : R × fondu crée un bourrelet partout où le relief réel DESCEND en s'éloignant de l'eau
  // (esplanade des Invalides plus basse que le quai d'Orsay, terrasse des Tuileries, bruit du MNT : 0 imposé côté eau,
  // relief faible côté terre, maximum entre les deux). Chaque cellule du fondu est bornée par son voisin le plus haut
  // situé plus loin de l'eau (traitées de l'extérieur vers l'eau) : aucun maximum local ne peut naître dans la bande,
  // tout point y rejoint la terre ferme par un chemin qui ne descend jamais. Les pentes qui montent depuis l'eau
  // (Chaillot, Sainte-Geneviève) ne sont pas touchées.
  const band = []; for (let c = 0; c < N; c++) if (fade[c] > 0 && fade[c] < 1) band.push(c);
  band.sort((a, b) => fade[b] - fade[a]); let n = 0;
  for (const c of band) { const i = c % nx, j = (c / nx) | 0; let m = -1;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if ((di || dj) && inGrid(a, b) && fade[b * nx + a] > fade[c]) m = Math.max(m, R[b * nx + a]); }
    if (m >= 0 && R[c] > m) { R[c] = m; n++; } }
  // …et le bourrelet qui reste au bord EXTÉRIEUR du fondu quand le relief continue de descendre au-delà (quai d'Orsay
  // → esplanade des Invalides, plus basse que le quai) : une bosse de moins de 1,5 m qui touche la bande est arasée à
  // son col. Les vraies buttes (dynamique ≥ 1,5 m) et tout ce qui ne touche pas la bande sont conservés.
  const fl = flattenDomes(R, 1.5, (c) => fade[c] < 1);
  log(`fondu Seine : ${(n * C * C / 1e6).toFixed(2)} km² abaissés, ${fl.domes} bourrelets arasés (${(fl.cells * C * C / 1e6).toFixed(2)} km²)`);
}

// ───── finitions de Paris sur la grille de 30 m ─────
// Bosses résiduelles : le filtre de dynamique (0,8 m, à 10 m) ne voit pas les bosses que recréent ensuite le gommage, le
// couvercle et le lissage, ni le bruit de 0,8 à 2 m sous les grands bâtiments retirés du MNT. Sur la grille finale, chaque
// bosse dont la dynamique (sommet − col le plus haut vers un relief plus haut) est comprise entre BUMP_MIN et BUMP_MAX est
// comparée à son remplissage harmonique (emprise + 1 maille, depuis le pourtour) ; elle n'est du BRUIT que si AUCUN des deux
// témoins du sol réel ne la montre :
//   - le MNT brut sur l'axe des rues (sol vrai : aucun bâtiment retiré sous une rue) dépasse ce remplissage de moins de la
//     moitié de la bosse du jeu, sur au moins 5 points de rue dans l'emprise (moins de 5 points : on ne conclut pas), et
//   - le MNT brut lissé à grande échelle (moyenne glissante de 150 m), rempli depuis un anneau à 60 m au-delà de l'emprise,
//     en montre moins de 30 %.
// Le bruit est remplacé par le remplissage harmonique : une fonction harmonique n'a pas de maximum intérieur et reprend la
// pente du pourtour (une pente réelle qui traverse l'emprise est conservée). Les vraies bosses — monceaux du centre
// (Saint-Merri, rue de Choiseul, rue Montmartre…), place de l'Étoile, éperons de Chaillot, Carrousel du Louvre,
// Faubourg-Saint-Honoré, rue du Rocher — et les buttes et terrasses de plus de 2 m ne sont pas touchées. Les trois mesures
// (jeu, rues, MNT lissé) sont prises depuis le même anneau, sinon le rapport compare des bosses de définitions différentes.
const BUMP_MIN = 0.4, BUMP_MAX = 2.0, WIDE = 2; // WIDE : anneau du MNT lissé, en mailles de 30 m au-delà de l'emprise
/** MNT brut lissé (moyenne glissante de 150 m) aux nœuds de la grille, et points de rue (pas de 10 m) avec le MNT brut. */
function realGround(w, h, gx0, gz0) {
  const r = 7, tmp = new Float32Array(N), S = new Float32Array(N); // moyenne glissante (2r + 1) × 10 m, séparable
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { let s = 0, n = 0; for (let d = -r; d <= r; d++) { const a = i + d; if (a >= 0 && a < nx) { s += R0[j * nx + a]; n++; } } tmp[j * nx + i] = s / n; }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { let s = 0, n = 0; for (let d = -r; d <= r; d++) { const b = j + d; if (b >= 0 && b < nz) { s += tmp[b * nx + i]; n++; } } S[j * nx + i] = s / n; } // non borné à 0 : un relief sous le niveau des quais compte aussi
  const at = (A, x, z) => A[Math.max(0, Math.min(nz - 1, iz(z))) * nx + Math.max(0, Math.min(nx - 1, ix(x)))];
  const S150 = new Float32Array(w * h); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) S150[j * w + i] = at(S, gx0 + i * CELL, gz0 + j * CELL);
  const street = new Map(); // nœud de grille le plus proche -> [[x, z, MNT brut], …]
  for (const rd of world.roads) { if (rd.bridge || rd.tunnel || rd.kind === 'footway') continue; alongLine(rd.points, 10, (x, z) => { const i = Math.round((x - gx0) / CELL), j = Math.round((z - gz0) / CELL); if (i < 0 || j < 0 || i >= w || j >= h) return; const k = j * w + i; (street.get(k) || street.set(k, []).get(k)).push([x, z, at(R0, x, z)]); }); }
  return { S150, street };
}
/** Proéminence de chaque maximum régional (union-find par hauteur décroissante, 8-voisins) : { col, tops }. */
function prominence(G, w, h) {
  const n = w * h, order = Array.from({ length: n }, (_, k) => k).sort((a, b) => G[b] - G[a] || a - b);
  const par = new Int32Array(n).fill(-1), top = new Int32Array(n), col = new Float32Array(n), tops = [];
  const find = (a) => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
  for (const c of order) { par[c] = c; top[c] = c; const i = c % w, j = (c / w) | 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if ((!di && !dj) || a < 0 || b < 0 || a >= w || b >= h) continue; const q = b * w + a; if (par[q] < 0) continue;
      const ra = find(c), rb = find(q); if (ra === rb) continue; const [hi, lo] = G[top[ra]] >= G[top[rb]] ? [ra, rb] : [rb, ra];
      if (top[lo] !== c) { col[top[lo]] = G[c]; tops.push(top[lo]); } par[lo] = hi; } }
  col[order[0]] = 0; tops.push(order[0]); return { col, tops };
}
/** Plan z = a + b·x + c·z ajusté aux moindres carrés sur [[x, z, v], …] (coordonnées centrées) ; null si dégénéré. */
function planeFit(P) {
  const mx = P.reduce((s, p) => s + p[0], 0) / P.length, mz = P.reduce((s, p) => s + p[1], 0) / P.length, mv = P.reduce((s, p) => s + p[2], 0) / P.length;
  let sxx = 0, sxz = 0, szz = 0, sxv = 0, szv = 0; for (const [x, z, v] of P) { const a = x - mx, b = z - mz, d = v - mv; sxx += a * a; sxz += a * b; szz += b * b; sxv += a * d; szv += b * d; }
  const det = sxx * szz - sxz * sxz; if (Math.abs(det) < 1e-6 * (sxx * szz + 1)) return [mv, 0, 0].map((v, k) => (k ? 0 : v)); // points alignés : plan horizontal
  const b = (sxv * szz - szv * sxz) / det, c = (szv * sxx - sxv * sxz) / det; return [mv - b * mx - c * mz, b, c];
}
function residualBumps(G, w, h, editable, gx0, gz0, real) {
  let n = 0, passes = 0, kept = 0; const fillOf = (A, inner) => { const F = new Map(inner.map((c) => [c, A[c]])), get = (q) => (F.has(q) ? F.get(q) : A[q]);
    for (let it = 0; it < 2000; it++) { let md = 0; for (const c of inner) { const v = F.get(c), nv = v + 1.6 * ((get(c - 1) + get(c + 1) + get(c - w) + get(c + w)) / 4 - v); md = Math.max(md, Math.abs(nv - v)); F.set(c, nv); } if (md < 1e-4) break; }
    return F; };
  const bil = (A, x, z) => { const fx = (x - gx0) / CELL, fz = (z - gz0) / CELL, i = Math.max(0, Math.min(w - 2, fx | 0)), j = Math.max(0, Math.min(h - 2, fz | 0)), tx = fx - i, tz = fz - j, k = j * w + i; return (A[k] * (1 - tx) + A[k + 1] * tx) * (1 - tz) + (A[k + w] * (1 - tx) + A[k + w + 1] * tx) * tz; };
  for (; passes < 8; passes++) {
    const { col, tops } = prominence(G, w, h); let k = 0; kept = 0;
    for (const t of tops) {
      const dyn = G[t] - col[t]; if (dyn < BUMP_MIN || dyn > BUMP_MAX) continue;
      const foot = new Set([t]), st = [t];
      while (st.length) { const c = st.pop(), i = c % w, j = (c / w) | 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= w || b >= h) continue; const q = b * w + a; if (!foot.has(q) && G[q] > col[t]) { foot.add(q); st.push(q); } } }
      const reg = new Set(); for (const c of foot) { const i = c % w, j = (c / w) | 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a < w && b < h) reg.add(b * w + a); } }
      const inner = [...reg].filter((c) => { const i = c % w, j = (c / w) | 0; return i > 0 && j > 0 && i < w - 1 && j < h - 1 && editable(c) && reg.has(c - 1) && reg.has(c + 1) && reg.has(c - w) && reg.has(c + w); });
      // MNT lissé : remplissage depuis un anneau à WIDE mailles AU-DELÀ de l'emprise. L'emprise d'une bosse de 0,5 m n'est
      // guère plus large que le noyau de lissage (150 m) : son propre pourtour est déjà sur les flancs de la bosse lissée, et
      // un remplissage depuis ce pourtour sous-estimait le relief réel (Faubourg-Saint-Honoré : 0,08 m pour 0,68 m réels).
      let wide = new Set(reg); for (let g = 0; g < WIDE; g++) { const nx2 = new Set(wide); for (const c of wide) { const i = c % w, j = (c / w) | 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a < w && b < h) nx2.add(b * w + a); } } wide = nx2; }
      const innerW = [...wide].filter((c) => { const i = c % w, j = (c / w) | 0; return i > 0 && j > 0 && i < w - 1 && j < h - 1 && wide.has(c - 1) && wide.has(c + 1) && wide.has(c - w) && wide.has(c + w); });
      // le jeu est mesuré depuis le même anneau (egW) : on compare des bosses de même définition.
      const F = fillOf(G, inner), FS = fillOf(real.S150, innerW), FG = fillOf(G, innerW); let eg = 0, es = 0, egW = 0;
      for (const [c, v] of F) eg = Math.max(eg, G[c] - v);
      for (const c of foot) if (FS.has(c)) { es = Math.max(es, real.S150[c] - FS.get(c)); egW = Math.max(egW, G[c] - FG.get(c)); }
      if (eg <= 1e-3) continue;
      // rues : plan ajusté (moindres carrés) sur le MNT brut des points de rue de l'anneau (élargi, hors emprise), puis
      // dépassement des points de rue de l'emprise au-dessus de ce plan. Ni la grille du jeu (bornée à 0, fermée, lissée) ni
      // un remplissage depuis le seul pourtour ne servent de référence : la pente réelle de la rue est jugée sur elle-même.
      const ring = [], ins = []; for (const c of wide) for (const p of real.street.get(c) || []) (foot.has(c) ? ins : ring).push(p);
      // même mesure sur la grille du jeu aux mêmes points (gr) : la rue montre-t-elle la bosse que montre le jeu ?
      let er = -Infinity, gr = -Infinity; const nr = ring.length >= 8 ? ins.length : 0, pl = nr ? planeFit(ring) : null, plG = nr ? planeFit(ring.map(([x, z]) => [x, z, bil(G, x, z)])) : null;
      if (pl) for (const [x, z, v] of ins) { er = Math.max(er, v - (pl[0] + pl[1] * x + pl[2] * z)); gr = Math.max(gr, bil(G, x, z) - (plG[0] + plG[1] * x + plG[2] * z)); }
      // bruit seulement si AUCUN des deux témoins du sol réel ne montre la bosse : ni les rues (au moins 5 points dans
      // l'emprise et 8 dans l'anneau, sinon on ne conclut pas : rue du Rocher, 1 point à 2,5 m), ni le MNT lissé (30 %).
      const noise = nr >= 5 && gr > 0.1 && er < 0.5 * gr && es < 0.3 * egW;
      if (process.env.MZ_DEBUG) log(`  bosse (${(gx0 + (t % w) * CELL).toFixed(0)}, ${(gz0 + ((t / w) | 0) * CELL).toFixed(0)}) dyn ${dyn.toFixed(2)} jeu ${eg.toFixed(2)} | anneau : jeu ${egW.toFixed(2)} MNT150 ${es.toFixed(2)} | rues(${nr}) jeu ${gr.toFixed(2)} MNT ${er.toFixed(2)} -> ${noise ? "bruit" : "réelle"}`);
      if (!noise) { kept++; continue; }
      for (const [c, v] of F) if (v < G[c]) G[c] = v;
      k++;
    }
    n += k; if (!k) break;
  }
  return { n, passes, kept };
}
// Place de la Concorde : la place et ses trottoirs sont plats (≤ 0,3 m dans le jeu), mais les terrasses du Jeu de Paume et
// de l'Orangerie, dans le jardin des Tuileries juste à l'est, sont réellement hautes (≈ 2,5 m sur la grille). Avec des
// mailles de 30 m, l'interpolation bilinéaire étalait la terrasse sur le bord est de la place (1,3 m à x ≈ 133). Les
// nœuds sont abaissés (projections successives, au plus juste) pour que tout point de la place, de son trottoir
// périphérique (10 m) et des voies « Place de la Concorde » (demi-largeur + trottoir), jardin des Tuileries exclu, reste
// sous PLAZA_MAX : la terrasse garde son sommet et commence au bord du jardin.
const PLAZA_MAX = 0.24; // + arrondi au 0,1 m (≤ 0,05) : ≤ 0,3 m dans le jeu
function plazaSamples() {
  const place = (world.plazas || []).find((p) => p.name === 'Place de la Concorde'); if (!place) return [];
  const tuil = (world.parks || []).find((p) => p.name === 'Jardin des Tuileries'), poly = place.polygon;
  const croads = world.roads.filter((r) => r.name === 'Place de la Concorde');
  const segD = (x, z, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz, t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)) : 0; return Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz); };
  const polyD = (x, z, p) => { let d = Infinity; for (let k = 0; k < p.length; k++) d = Math.min(d, segD(x, z, p[k], p[(k + 1) % p.length])); return d; };
  const lineD = (x, z, p) => { let d = Infinity; for (let k = 1; k < p.length; k++) d = Math.min(d, segD(x, z, p[k - 1], p[k])); return d; };
  const inRegion = (x, z) => { if (tuil && pointInPoly(x, z, tuil.polygon)) return false;
    if (pointInPoly(x, z, poly) || polyD(x, z, poly) <= 10) return true;
    for (const r of croads) if (lineD(x, z, r.points) <= r.width / 2 + (r.sidewalk || 4)) return true; return false; };
  let x0p = Infinity, x1p = -Infinity, z0p = Infinity, z1p = -Infinity; for (const p of [poly, ...croads.map((r) => r.points)]) for (const [x, z] of p) { x0p = Math.min(x0p, x); x1p = Math.max(x1p, x); z0p = Math.min(z0p, z); z1p = Math.max(z1p, z); }
  const out = []; for (let z = Math.floor(z0p) - 20; z <= z1p + 20; z += 2) for (let x = Math.floor(x0p) - 20; x <= x1p + 20; x += 2) if (inRegion(x, z)) out.push([x, z]); return out;
}
function flattenPlaza(G, w, h, gx0, gz0) {
  const S = plazaSamples(), at = ([x, z]) => { const fx = (x - gx0) / CELL, fz = (z - gz0) / CELL, i = fx | 0, j = fz | 0, tx = fx - i, tz = fz - j, k = j * w + i;
    return { ks: [k, k + 1, k + w, k + w + 1], ws: [(1 - tx) * (1 - tz), tx * (1 - tz), (1 - tx) * tz, tx * tz] }; };
  const val = ({ ks, ws }) => ks.reduce((s, k, m) => s + G[k] * ws[m], 0), B = S.map(at);
  const before = B.reduce((m, b) => Math.max(m, val(b)), 0), touched = new Set();
  for (let it = 0; it < 500; it++) { let worst = 0;
    for (const b of B) { const v = val(b) - PLAZA_MAX; if (v <= 1e-4) continue; worst = Math.max(worst, v); const s2 = b.ws.reduce((s, x) => s + x * x, 0);
      b.ks.forEach((k, m) => { if (b.ws[m] > 0 && G[k] > 0) { G[k] = Math.max(0, G[k] - (v * b.ws[m]) / s2); touched.add(k); } }); }
    if (worst <= 1e-4) break; }
  return { samples: S.length, before, after: B.reduce((m, b) => Math.max(m, val(b)), 0), nodes: touched.size };
}

// ───── 5. lissage, passage à 30 m, quantification ─────
const blur = (src, w, h) => { const out = new Float32Array(src.length), tmp = new Float32Array(src.length); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const c = j * w + i; tmp[c] = (src[j * w + Math.max(0, i - 1)] + 2 * src[c] + src[j * w + Math.min(w - 1, i + 1)]) / 4; } for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const c = j * w + i; out[c] = (tmp[Math.max(0, j - 1) * w + i] + 2 * tmp[c] + tmp[Math.min(h - 1, j + 1) * w + i]) / 4; } return out; };
R = blur(blur(R, nx, nz), nx, nz);
const CELL = 30, MARGIN = 300, K = CELL / C;
const ox = BOUNDS.minX - MARGIN, oz = BOUNDS.minZ - MARGIN;
const gx = Math.ceil((BOUNDS.maxX - BOUNDS.minX + 2 * MARGIN) / CELL) + 1, gz = Math.ceil((BOUNDS.maxZ - BOUNDS.minZ + 2 * MARGIN) / CELL) + 1;
let G = new Float32Array(gx * gz), Gf = new Float32Array(gx * gz);
for (let j = 0; j < gz; j++) for (let i = 0; i < gx; i++) { // moyenne des cellules de 10 m dans un carré de 30 m centré sur le point de grille
  const ci = Math.round((ox + i * CELL - x0) / C), cj = Math.round((oz + j * CELL - z0) / C); let s = 0, n = 0, f = 1;
  for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = Math.max(0, Math.min(nx - 1, ci + di)), b = Math.max(0, Math.min(nz - 1, cj + dj)); s += R[b * nx + a]; n++; f = Math.min(f, fade[b * nx + a]); }
  // Paris : un point à moins de F0 de l’eau interpole les 4 nœuds de sa maille, distants d’au plus CELL·√2 : ils sont tous à 0 (+ C/2 : erreur de la distance de chanfrein)
  if (LEGACY && dBig[Math.max(0, Math.min(nz - 1, cj)) * nx + Math.max(0, Math.min(nx - 1, ci))] < F0 + CELL * Math.SQRT2 + C / 2) f = 0;
  G[j * gx + i] = s / n; Gf[j * gx + i] = f;
}
G = blur(G, gx, gz);
if (LEGACY) { // finitions sur la grille de 30 m elle-même (c'est elle que le jeu interpole)
  for (let k = 0; k < G.length; k++) if (Gf[k] < 0.02) G[k] = 0;
  const fl = residualBumps(G, gx, gz, (k) => Gf[k] >= 0.02, ox, oz, realGround(gx, gz, ox, oz));
  log(`bosses résiduelles (grille 30 m) : ${fl.n} bosses de bruit de ${BUMP_MIN} à ${BUMP_MAX} m remplacées par le relief qui les entoure, ${fl.kept} gardées (le sol réel les montre)`);
  const cc = flattenPlaza(G, gx, gz, ox, oz);
  log(`place de la Concorde : ${cc.samples} points, max ${cc.before.toFixed(2)} → ${cc.after.toFixed(2)} m (${cc.nodes} nœuds abaissés)`);
}
const data = new Array(gx * gz); let max = 0, sum = 0, zeros = 0;
for (let k = 0; k < G.length; k++) { const v = Math.max(0, Math.round(G[k] * (Gf[k] < 0.02 ? 0 : 1) * 10)); data[k] = v; if (v > max) max = v; sum += v; if (!v) zeros++; }
const meta = {
  source: 'IGN RGE ALTI® (Géoplateforme, WMS ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES) — Licence Ouverte 2.0', city: CITY_ID, generated: new Date().toISOString().slice(0, 10), generator: 'tools/osm/v5/terrain.mjs',
  note: 'Hauteurs relatives au niveau des quais (0 au bord de l’eau, eau à −4), PAS des altitudes NGF : on a retranché une surface de référence qui passe par toutes les surfaces d’eau (Garonne en pente, biefs des canaux, lacs, rivières) + 4 m, puis forcé 0 à moins de 60 m des grands plans d’eau et des canaux (fondu jusqu’à 300 m). Les remblais et tranchées des autoroutes, bretelles, voies ferrées et tronçons dénivelés sont gommés : les niveaux superposés viennent de `ele` dans roads.json.',
  ...(LEGACY ? { note: `Hauteurs relatives au niveau des quais hauts de la Seine (0 au bord de l’eau, eau à −4 dans le moteur), PAS des altitudes NGF : surface de référence = niveau de la Seine (interpolé, îles exclues) + ${BANK} m (hauteur médiane mesurée des voies de quai au-dessus de l’eau), puis forçage à 0 sur les îles et à moins de 40 m de la Seine (fondu jusqu’à 200 m). Fondu sans bosse (borné vers la terre, bourrelets < 1,5 m arasés). Tranchées ferroviaires (Saint-Lazare, Nord, Est, tronçons couverts courts compris), ponts, trémies et souterrains routiers gommés, au niveau des rues qui les franchissent ; fosses étroites comblées (fermeture 30 m), bosses de moins de 0,8 m arasées (filtre de dynamique), faisceau des Batignolles relevé à ses berges (rues inchangées), place de la Concorde ≤ 0,3 m. Le canal Saint-Martin et ses bassins sont hors de l’emprise de jeu : non pris en compte.`, quayHeightAboveWater: BANK } : {}),
  maxHeight: max / 10, meanHeight: Math.round(sum / data.length) / 10, flatShare: Math.round((100 * zeros) / data.length) + ' %',
};
const OUT_FILE = argOpt('out', null) || join(OUT, 'terrain.json');
if (argOpt('dump', null)) { // diagnostic : relief brut à 10 m (Float32, nx × nz, origine x0/z0 du MNT) + en-tête JSON
  const f = argOpt('dump', null); writeAtomic(f + '.bin', Buffer.from(R0.buffer)); writeAtomic(f + '.json', JSON.stringify({ nx, nz, cell: C, x0, z0, bank: BANK }));
}
const size = writeAtomic(OUT_FILE, JSON.stringify({ meta, x0: Math.round(ox * 10) / 10, z0: Math.round(oz * 10) / 10, cell: CELL, nx: gx, nz: gz, scale: 0.1, data }));
log(`terrain.json : ${gx} × ${gz} points (pas ${CELL} m), max ${max / 10} m, moyenne ${meta.meanHeight} m, ${meta.flatShare} à 0 ; ${(size / 1e6).toFixed(2)} Mo ; fait en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
// quelques points témoins
const at = (x, z) => { const fx = (x - ox) / CELL, fz = (z - oz) / CELL, i = Math.round(fx), j = Math.round(fz); return data[j * gx + i] / 10; };
const WITNESSES = CITY_ID === 'paris' ? [['Sacré-Cœur (parvis)', 48.88670, 2.34310], ['Place du Tertre', 48.88650, 2.34070], ['Pigalle', 48.88220, 2.33750], ['Arc de Triomphe (Étoile)', 48.87379, 2.29503], ['Trocadéro (parvis)', 48.86200, 2.28870], ['Panthéon', 48.84622, 2.34613], ['Concorde', 48.86563, 2.32114], ['Opéra', 48.872069, 2.331715], ['Gare du Nord', 48.88060, 2.35510], ['Saint-Lazare', 48.876271, 2.325166], ['Pont de l\'Europe (tranchée)', 48.87900, 2.32150], ['Châtelet', 48.8583, 2.3470], ['Notre-Dame', 48.85297, 2.34990], ['Tour Eiffel', 48.85837, 2.29448]] : null;
for (const [name, lat, lon] of WITNESSES || [['Capitole', 43.6045, 1.444], ['Pech-David (belvédère)', 43.5553, 1.4458], ['Jolimont (observatoire)', 43.6122, 1.4625], ['Côte Pavée', 43.5935, 1.4735], ['Matabiau', 43.6113, 1.4537], ['Pont Neuf (Garonne)', 43.5993, 1.4388], ['Blagnac aéroport', 43.6294, 1.3676], ['Balma (coteaux)', 43.611, 1.5], ['Vieille-Toulouse / Pouvourville', 43.547, 1.452], ['Saint-Cyprien', 43.5978, 1.431], ['Purpan', 43.6105, 1.4005]]) { const [x, z] = lonLatToXZ(lon, lat); log(`  ${name} : ${at(x, z)} m (MNT ${dem.at(x, z).toFixed(0)} m NGF, surface de l’eau ${datum[iz(z) * nx + ix(x)].toFixed(1)} m)`); }
