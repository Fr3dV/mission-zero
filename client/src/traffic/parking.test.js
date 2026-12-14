// Tests purs du stationnement le long du trottoir (client/src/traffic/cars.js : trafficBandRight, curbOffset, curbSlot) :
// jamais sur la bande roulante centrale (≥ 3,2 m laissés au trafic), le long de la bordure, à cheval sur le trottoir
// seulement roues intérieures sur la chaussée et s'il reste un passage aux piétons, pas à l'intérieur d'un virage (mesuré
// depuis le pare-chocs), jamais sur la chaussée d'une autre rue ; vérifié sur des rues synthétiques et sur la carte réelle de la ville (MZ_CITY, Paris par défaut :
// rue Lepic comprise), avec la capacité de stationnement et la part de caisse sur le trottoir.
// node --test client/src/traffic/parking.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';

// « @shared/ » est un alias de la carte d'imports du navigateur : on le résout vers shared/ pour Node
register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    if (spec.startsWith('@shared/')) return next(new URL('../../../shared/' + spec.slice(8), ${JSON.stringify(import.meta.url)}).href, ctx);
    return next(spec, ctx);
  }`));
const { buildGraph, KIND_PEDESTRIAN, F_BRIDGE, F_TUNNEL, F_FAST, F_ROUND, F_ELEV, F_NOAI, F_UTURN } = await import('./graph.js');
const { trafficBandRight, curbOffset, curbSlot, bendAhead, onTrafficBand, onOtherBand, swerveRange, PARK_MIN_FREE, PARK_ROAD_MIN } = await import('./cars.js');
const { ALL_VEHICLE_BY_ID } = await import('../../../shared/catalog.js');

// gabarits du parc garé (traffic/index.js, parkTypes), du plus étroit au plus large
const WIDTHS = ['citadine', 'tesla_model3', 'taxi', 'porsche_taycan', 'porsche_cayenne', 'tesla_models', 'tesla_cybertruck'].map((id) => ALL_VEHICLE_BY_ID[id].width);

/** Rue synthétique : polyligne de points [x, z], une seule route. */
function street(points, road) {
  const nodes = points.map(([x, z]) => [x, z]);
  const edges = []; for (let i = 0; i + 1 < points.length; i++) edges.push([i, i + 1, 1]);
  return buildGraph({ roads: [{ id: 1, name: 'Rue test', kind: 'street', lanes: 1, bridge: false, points, ...road }], graph: { nodes, edges } });
}
const dirH = (G) => (G.hDrive[0] ? 0 : 1);

test('rue à sens unique d’une voie (rue Lepic, 7 m) : bande centrale de 3,2 m, voitures garées hors de la bande', () => {
  const G = street([[0, 0], [0, -200]], { width: 7, oneway: true, sidewalk: 2.9, facadeWidth: 14.1 });
  for (const h of [0, 1]) {
    assert.equal(trafficBandRight(G, h), PARK_MIN_FREE / 2);
    for (const w of WIDTHS) {
      const off = curbOffset(G, h, w);
      assert.ok(off > 0, `garable (w=${w})`);
      assert.ok(off - w / 2 >= PARK_MIN_FREE / 2 - 1e-6, `flanc intérieur ${off - w / 2} hors de la bande (w=${w})`);
    }
  }
  // des deux côtés à la fois : il reste au moins 3,2 m de chaussée libre
  const w = Math.max(...WIDTHS);
  assert.ok((curbOffset(G, 0, w) - w / 2) + (curbOffset(G, 1, w) - w / 2) >= PARK_MIN_FREE - 1e-6);
});

test('rue large : la voiture est le long de la bordure (à 0,2 m), dans la chaussée', () => {
  const G = street([[0, 0], [200, 0]], { width: 12, oneway: true, lanes: 2, sidewalk: 3 });
  const h = dirH(G), w = 1.7, off = curbOffset(G, h, w);
  assert.ok(Math.abs(off + w / 2 - (6 - 0.2)) < 1e-6, `flanc extérieur à 0,2 m de la bordure (off=${off})`);
  assert.ok(off - w / 2 >= trafficBandRight(G, h) - 1e-6);
});

test('rue trop étroite pour garer et laisser 3,2 m : pas de stationnement', () => {
  // 4,5 m à sens unique, trottoirs de 1,2 m : il faudrait monter de 1,4 m sur un trottoir qui n'en offre que 0,3
  const G = street([[0, 0], [0, 100]], { width: 4.5, oneway: true, sidewalk: 1.2, facadeWidth: 6.9 });
  for (const h of [0, 1]) for (const w of WIDTHS) assert.equal(curbOffset(G, h, w), -1);
  // façades connues : jamais contre le mur, même avec un trottoir annoncé large
  const G2 = street([[0, 0], [0, 100]], { width: 5, oneway: true, sidewalk: 3, facadeWidth: 5.4 });
  for (const w of WIDTHS) assert.equal(curbOffset(G2, 0, w), -1);
});

test('à cheval sur le trottoir : flanc intérieur au bord de la bande, roues intérieures sur la chaussée, 0,9 m aux piétons', () => {
  // 4 m à sens unique (classe courante à Toulouse) : 0,4 m de caisse sur la chaussée
  const G = street([[0, 0], [0, 100]], { width: 4, oneway: true, sidewalk: 3, facadeWidth: 10 });
  let n = 0;
  for (const w of WIDTHS) {
    const off = curbOffset(G, 0, w);
    if (off < 0) continue;
    n++;
    assert.ok(Math.abs(off - w / 2 - 1.6) < 1e-6, `flanc intérieur au bord de la bande (w=${w}, off=${off})`);
    assert.ok(2 - (off - w / 2) >= PARK_ROAD_MIN - 1e-6, 'roues intérieures sur la chaussée');
    assert.ok(off + w / 2 <= 10 / 2 - 0.9 + 1e-6, 'passage piéton');
  }
  assert.ok(n >= 5, `gabarits garables : ${n}`);
  // il faudrait monter presque entièrement (ou entièrement) sur le trottoir : pas de stationnement, même sur un trottoir
  // très large (3,2 m et 3,5 m à sens unique : 0 et 0,15 m de chaussée hors de la bande de 3,2 m)
  for (const W of [3.2, 3.5]) {
    const G2 = street([[0, 0], [0, 100]], { width: W, oneway: true, sidewalk: 6, facadeWidth: W + 12 });
    for (const w of WIDTHS) assert.equal(curbOffset(G2, 0, w), -1, `chaussée de ${W} m (w=${w})`);
  }
  // double sens de 5,5 m (deux voies de 2,75 m) : 0,13 m de chaussée hors des voies, la voiture serait à 93 % sur le
  // trottoir et sur la ligne de marche des piétons (rue des Peupliers, Toulouse) : pas de stationnement
  for (const sw of [2.5, 3, 4.4]) {
    const G3 = street([[0, 0], [100, 0]], { width: 5.5, oneway: false, lanes: 2, sidewalk: sw });
    for (const h of [0, 1]) for (const w of WIDTHS) assert.equal(curbOffset(G3, h, w), -1, `5,5 m double sens, trottoir ${sw} m (w=${w})`);
  }
});

test('double sens : la file d’en face et la sienne restent libres', () => {
  const G = street([[0, 0], [150, 0]], { width: 10, oneway: false, lanes: 2, sidewalk: 3 });
  for (const h of [0, 1]) {
    const lane = G.hOff0[h] + (G.hLanes[h] - 1) * G.hLaneW[h];
    for (const w of WIDTHS) { const off = curbOffset(G, h, w); if (off > 0) assert.ok(off - w / 2 >= lane + 1.25 - 1e-6); }
  }
});

test('pas de stationnement à l’intérieur d’un virage (20 m entre le pare-chocs et un coude de plus de 15°)', () => {
  // ligne droite de 60 m vers le nord, coude de 35° vers l'est (à droite en montant), ligne droite de 60 m
  const a = 35 * Math.PI / 180;
  const G = street([[0, 0], [0, -60], [60 * Math.sin(a), -60 - 60 * Math.cos(a)]], { width: 8, oneway: true, sidewalk: 3 });
  // h = 0 : premier tronçon vers le coude ; sa bordure droite (est) est à l'intérieur du virage, celle de h = 1 à l'extérieur
  assert.ok(G.hUz[0] < 0, 'h = 0 va vers le nord');
  assert.ok(bendAhead(G, 0, 5) > 0.5 && bendAhead(G, 0, 5, 1) > 0.5 && bendAhead(G, 0, 5, -1) < -0.5);
  const L = 4.7;
  assert.equal(curbSlot(G, 0, 55, 1.85, L), -1, 'à 5 m du coude, intérieur');
  assert.equal(curbSlot(G, 0, 45, 1.85, L), -1, 'à 15 m du coude, intérieur');
  // mesuré depuis le pare-chocs, pas depuis le centre : centre à 21 m du coude, pare-chocs avant à 18,65 m → refusé
  assert.equal(curbSlot(G, 0, 60 - 21, 1.85, L), -1, 'pare-chocs à 18,65 m du coude');
  assert.ok(curbSlot(G, 0, 60 - 23, 1.85, L) > 0, 'pare-chocs à 20,65 m du coude');
  assert.ok(curbSlot(G, 0, 30, 1.85, L) > 0, 'à 30 m du coude');
  // bordure opposée (h = 1, de l'autre côté de la rue) : à l'extérieur du virage, la trajectoire s'en éloigne
  assert.ok(curbSlot(G, 1, 9, 1.85, L) > 0, 'extérieur du virage, près du coude');
  // second tronçon (h = 2, après le coude) : sa bordure droite est à l'intérieur en venant du coude
  assert.equal(curbSlot(G, 2, 9, 1.85, L), -1, 'intérieur, juste après le coude');
  assert.ok(curbSlot(G, 3, 60 - 9, 1.85, L) > 0, 'extérieur, juste après le coude');
  // longueur par défaut (2,6 w) : majorant prudent
  assert.equal(curbSlot(G, 0, 60 - 21, 1.85), -1);
});

test('jamais sur la chaussée d’une autre rue (deux branches d’une place qui partent du même nœud à 20°)', () => {
  // nœud 0 (0, 0) ; branche A vers le nord (nœud 1), branche B à 20° vers l'est de A (nœud 2), et une rue tout droit vers
  // le sud (nœud 3) pour que la règle de virage ne masque rien. Place Saint-Étienne (Toulouse) : la voiture garée à 9 m du
  // nœud le long de A, côté B, était à 0,9 m de l'axe de B.
  const a = 20 * Math.PI / 180, pts = [[0, 0], [0, -60], [60 * Math.sin(a), -60 * Math.cos(a)], [0, 60]];
  const G = buildGraph({ roads: [{ id: 1, name: 'Place test', kind: 'street', lanes: 1, bridge: false, points: pts, width: 4, oneway: true, sidewalk: 3 }],
    graph: { nodes: pts, edges: [[0, 1, 1], [0, 2, 1], [0, 3, 1]] } });
  const hA = 0; // nœud 0 → nœud 1, vers le nord : sa bordure droite (est) fait face à B
  assert.ok(G.hUz[hA] < -0.99);
  const w = 1.7, l = 3.7, off = curbOffset(G, hA, w);
  assert.ok(off > 0, 'garable hors de la place');
  assert.equal(onOtherBand(G, hA, 9, off, w, l), true, 'à 9 m du nœud, sur la chaussée de B');
  assert.equal(curbSlot(G, hA, 9, w, l), -1);
  assert.equal(onOtherBand(G, hA, 45, off, w, l), false, 'à 45 m, B est à 15 m');
  assert.ok(curbSlot(G, hA, 45, w, l) > 0);
  assert.equal(onOtherBand(G, hA ^ 1, 60 - 9, off, w, l), false, 'bordure opposée (ouest), loin de B');
});

test('écart réflexe d’une voiture qui roule (laisser passer les pompiers) : jamais dans la file des voitures garées', () => {
  // rue Lepic (7 m, sens unique, voie au milieu) : avant, l'écart à droite allait jusqu'à 0,5 m au-delà de la bordure et la
  // voiture qui se serrait accrochait les voitures garées
  const G = street([[0, 0], [0, -200]], { width: 7, oneway: true, sidewalk: 2.9, facadeWidth: 14.1 });
  const h = dirH(G), off = G.hOff0[h], hw = 1.1;
  const [lo, hi] = swerveRange(G, h, off, hw);
  assert.ok(hi >= 0.3, `écart à droite encore possible (${hi.toFixed(2)} m)`);
  assert.ok(off + hi + hw <= trafficBandRight(G, h) + 1e-6, 'flanc droit dans la bande');
  assert.ok(off + lo - hw >= -trafficBandRight(G, h ^ 1) - 1e-6, 'flanc gauche dans la bande');
  for (const w of WIDTHS) { // et donc jamais sur une voiture garée de part et d'autre
    assert.ok(off + hi + hw <= curbOffset(G, h, w) - w / 2 + 1e-6);
    assert.ok(off + lo - hw >= -(curbOffset(G, h ^ 1, w) - w / 2) - 1e-6);
  }
  // double sens : on reste sur sa moitié de chaussée
  const G2 = street([[0, 0], [150, 0]], { width: 10, oneway: false, lanes: 2, sidewalk: 3 });
  const o2 = G2.hOff0[0], r2 = swerveRange(G2, 0, o2, 1);
  assert.ok(o2 + r2[0] - 1 >= -1e-6 && o2 + r2[1] + 1 <= trafficBandRight(G2, 0) + 1e-6);
});

test('parking en surface qui déborde sur la rue : pas de place sur la bande roulante', () => {
  // rue est-ouest de 12 m à double sens ; une emprise de parking dessinée par-dessus la chaussée
  const G = street([[0, 0], [200, 0]], { width: 12, oneway: false, lanes: 2, sidewalk: 3 });
  const band = trafficBandRight(G, 0);
  // voiture de parking (axe nord-sud) au milieu de la chaussée, puis au bord de la bande, puis sur le trottoir
  assert.equal(onTrafficBand(G, 100, 0.5, 0, 1, 1.85, 4.7), true);
  assert.equal(onTrafficBand(G, 100, -(band + 2.3), 0, 1, 1.85, 4.7), true, 'le capot mord sur la bande');
  assert.equal(onTrafficBand(G, 100, band + 2.4, 0, 1, 1.85, 4.7), false);
  // dans l'axe de la rue (rangée parallèle) : seul le flanc compte
  assert.equal(onTrafficBand(G, 100, band + 1.0, 1, 0, 1.85, 4.7), false);
  assert.equal(onTrafficBand(G, 100, 40, 0, 1, 1.85, 4.7), false, 'loin de la rue');
});

// ---- carte réelle de la ville testée
const CITY = (process.env.MZ_CITY || 'paris').toLowerCase();
const FILE = CITY === 'toulouse' ? '../../../shared/world/toulouse/roads.json' : '../../../shared/world/paris.json';
const G = buildGraph(JSON.parse(readFileSync(new URL(FILE, import.meta.url), 'utf8')));
// parc garé de la ville (traffic/index.js, TUNE.*.parkTypes : chaque entrée a la même probabilité)
const PARK_MIX = (CITY === 'toulouse'
  ? ['citadine', 'citadine', 'citadine', 'citadine', 'tesla_model3', 'porsche_cayenne', 'tesla_cybertruck', 'porsche_cayenne']
  : ['citadine', 'citadine', 'citadine', 'tesla_model3', 'porsche_cayenne', 'taxi', 'tesla_models', 'porsche_taycan']).map((id) => ALL_VEHICLE_BY_ID[id].width);
const BAD = F_BRIDGE | F_TUNNEL | F_FAST | F_ROUND | F_ELEV | F_NOAI | F_UTURN;
const parkable = (h) => G.hKind[h] !== KIND_PEDESTRIAN && (G.hDrive[h] || G.hDrive[h ^ 1]) && G.hLen[h] >= 24 && !(G.hFlag[h] & BAD);
/** Formule d'avant (HEAD a8abe65), référence de capacité : voie extérieure + 2,2 m, à cheval si le trottoir le permet. */
function oldOffset(h, w) {
  const { hDrive, hOff0, hLanes, hLaneW, hWidth, hWalk } = G;
  const outer = hDrive[h] ? hOff0[h] + (hLanes[h] - 1) * hLaneW[h] : -hOff0[h ^ 1];
  const off = Math.max(hWidth[h] / 2 - w / 2 - 0.25, outer + 2.2);
  return off + w / 2 > hWidth[h] / 2 + Math.max(0.55, 2 * (hWalk[h] - hWidth[h] / 2) - 0.9) ? -1 : off;
}

const LENS = new Map(Object.values(ALL_VEHICLE_BY_ID).map((v) => [v.width, v.length]));
test(`${CITY} : aucune voiture garée sur la bande roulante centrale ni presque entièrement sur le trottoir ; capacité`, () => {
  let slots = 0, okNew = 0, okFb = 0, okOld = 0, bad = 0, worst = 0, walkFull = 0, walkOld90 = 0, walk90 = 0, onRoadMin = 9, ped = 0;
  for (let h = 0; h < G.hCount; h++) {
    if (!parkable(h)) continue;
    const band = trafficBandRight(G, h), len = G.hLen[h], R = G.hWidth[h] / 2;
    for (let s = 9; s <= len - 9; s += 7) for (const w of PARK_MIX) { // places tous les 7 m, comme tryPark (9 m des nœuds)
      slots++;
      const o = oldOffset(h, w);
      if (o > 0) { okOld++; if ((o + w / 2 - R) / w >= 0.9) walkOld90++; }
      let ww = w, off = curbSlot(G, h, s, w, LENS.get(w));
      if (off < 0) { ww = PARK_MIX[0]; off = curbSlot(G, h, s, ww, LENS.get(ww)); if (off >= 0) okFb++; } // repli citadine (tryPark)
      if (off < 0) continue;
      if (ww === w) okNew++;
      const enc = band - (off - ww / 2);
      if (enc > 1e-6) { bad++; worst = Math.max(worst, enc); }
      const onRoad = Math.min(ww, R - (off - ww / 2));
      onRoadMin = Math.min(onRoadMin, onRoad);
      if (onRoad <= 1e-6) walkFull++;
      if ((ww - onRoad) / ww >= 0.9) walk90++;
      if (off + ww / 2 > R + 2 * (G.hWalk[h] - R) - 0.9 + 1e-6) ped++; // trottoir (largeur 2·(hWalk − R)) : 0,9 m laissés
    }
  }
  assert.ok(slots > 1000);
  assert.equal(bad, 0, `${bad} places empiètent (jusqu'à ${worst.toFixed(2)} m)`);
  assert.equal(walkFull, 0, 'voiture entièrement sur le trottoir');
  assert.equal(walk90, 0, 'voiture à 90 % ou plus sur le trottoir');
  assert.ok(onRoadMin >= PARK_ROAD_MIN - 1e-6, `caisse sur la chaussée ≥ ${PARK_ROAD_MIN} m (min ${onRoadMin.toFixed(2)})`);
  assert.equal(ped, 0, 'passage piéton');
  // capacité (places × gabarits tirés) rapportée à l'ancienne règle, repli citadine compris. Paris ≥ 80 %. Toulouse :
  // l'ancienne capacité reposait à 57 % sur des places qui empiétaient sur la bande et à 11,5 % sur des voitures à 90 % et
  // plus sur le trottoir ; sans elles (et sans règle de virage) le plafond est de 74,5 % — on garde ≥ 72 %.
  const ratio = (okNew + okFb) / okOld;
  assert.ok(ratio >= (CITY === 'toulouse' ? 0.72 : 0.8), `capacité ${okNew}+${okFb} / ${okOld} (${(100 * ratio).toFixed(1)} %)`);
  assert.ok(walkOld90 > 0 || CITY !== 'toulouse');
});

test(`${CITY} : rue Lepic garnie des deux côtés, chaussée libre ≥ 3,2 m au milieu`, { skip: CITY !== 'paris' }, () => {
  let n = 0;
  for (let h = 0; h < G.hCount; h++) {
    const ri = G.eRoad[h >> 1];
    if (ri < 0 || G.roads[ri].name !== 'Rue Lepic' || !parkable(h)) continue;
    for (let s = 9; s <= G.hLen[h] - 9; s += 7) for (const w of WIDTHS) {
      const off = curbSlot(G, h, s, w, LENS.get(w));
      if (off < 0) continue;
      n++;
      assert.ok(off - w / 2 >= PARK_MIN_FREE / 2 - 1e-6, `rue Lepic h=${h} s=${s} : flanc à ${(off - w / 2).toFixed(2)} m de l'axe`);
      assert.ok(off + w / 2 <= G.roads[ri].facadeWidth / 2 - 0.9 + 1e-6, 'passage piéton');
    }
  }
  assert.ok(n > 50, `places rue Lepic : ${n}`);
});
