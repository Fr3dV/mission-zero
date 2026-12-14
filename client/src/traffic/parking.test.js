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
const { trafficBandRight, curbOffset, curbSlot, bendAhead, onTrafficBand, onOtherBand, swerveRange, dodgeStep, bandLimits, turnFit, aroundRange, roadRange, parkSide, SWERVE_MARGIN, PARK_MIN_FREE, PARK_ROAD_MIN } = await import('./cars.js');
const { ALL_VEHICLE_BY_ID } = await import('../../../shared/catalog.js');
const { createSecours } = await import('./secours.js');
const { createPolice } = await import('./police.js');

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
  // 3,6 m à sens unique : 0,2 m de caisse sur la chaussée, le flanc au bord de la bande, 88 % d'une citadine sur le trottoir
  { const G4 = street([[0, 0], [0, 100]], { width: 3.6, oneway: true, sidewalk: 4, facadeWidth: 13 });
    const w = 1.7, off = curbOffset(G4, 0, w);
    assert.ok(off > 0 && Math.abs(off - w / 2 - 1.6) < 1e-6 && 1.8 - (off - w / 2) >= PARK_ROAD_MIN - 1e-6);
    assert.ok((off + w / 2 - 1.8) / w < 0.9, 'moins de 90 % sur le trottoir'); }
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

test('pas de stationnement à l’intérieur d’un virage (17 m entre le pare-chocs et un coude de plus de 15°)', () => {
  // ligne droite de 60 m vers le nord, coude de 35° vers l'est (à droite en montant), ligne droite de 60 m
  const a = 35 * Math.PI / 180;
  const G = street([[0, 0], [0, -60], [60 * Math.sin(a), -60 - 60 * Math.cos(a)]], { width: 8, oneway: true, sidewalk: 3 });
  // h = 0 : premier tronçon vers le coude ; sa bordure droite (est) est à l'intérieur du virage, celle de h = 1 à l'extérieur
  assert.ok(G.hUz[0] < 0, 'h = 0 va vers le nord');
  assert.ok(bendAhead(G, 0, 5) > 0.5 && bendAhead(G, 0, 5, 1) > 0.5 && bendAhead(G, 0, 5, -1) < -0.5);
  const L = 4.7;
  assert.equal(curbSlot(G, 0, 55, 1.85, L), -1, 'à 5 m du coude, intérieur');
  assert.equal(curbSlot(G, 0, 45, 1.85, L), -1, 'à 15 m du coude, intérieur');
  // mesuré depuis le pare-chocs, pas depuis le centre : centre à 19 m du coude, pare-chocs avant à 16,65 m → refusé
  assert.equal(curbSlot(G, 0, 60 - 19, 1.85, L), -1, 'pare-chocs à 16,65 m du coude');
  assert.ok(curbSlot(G, 0, 60 - 20, 1.85, L) > 0, 'pare-chocs à 17,65 m du coude');
  assert.ok(curbSlot(G, 0, 30, 1.85, L) > 0, 'à 30 m du coude');
  // bordure opposée (h = 1, de l'autre côté de la rue) : à l'extérieur du virage, la trajectoire s'en éloigne
  assert.ok(curbSlot(G, 1, 9, 1.85, L) > 0, 'extérieur du virage, près du coude');
  // second tronçon (h = 2, après le coude) : sa bordure droite est à l'intérieur en venant du coude
  assert.equal(curbSlot(G, 2, 9, 1.85, L), -1, 'intérieur, juste après le coude');
  assert.ok(curbSlot(G, 3, 60 - 9, 1.85, L) > 0, 'extérieur, juste après le coude');
  // longueur par défaut (2,6 w) : majorant prudent
  assert.equal(curbSlot(G, 0, 60 - 19, 1.85), -1);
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
  // voiture garée au bord de la bande : ce n'est pas assez, il faut du jeu (SWERVE_MARGIN : rue Lepic, une voiture qui
  // s'écartait à 2,2 m/s jusqu'au bord de la bande déplaçait de 0,16 m la voiture garée à 9 m du nœud 3733 ; 0,35 m sur les
  // rectangles des caisses pour qu'il reste 0,25 m sur les cercles de collision d'une caisse un peu inclinée)
  assert.ok(SWERVE_MARGIN >= 0.35);
  const G = street([[0, 0], [0, -200]], { width: 7, oneway: true, sidewalk: 2.9, facadeWidth: 14.1 });
  const h = dirH(G), off = G.hOff0[h];
  for (const hw of [0.85, 0.925, 0.99]) { // citadine, berline, SUV
    const [lo, hi] = swerveRange(G, h, off, hw);
    if (hw < 0.95) assert.ok(hi >= 0.3, `écart à droite encore possible (${hi.toFixed(2)} m, hw=${hw})`);
    assert.ok(off + hi + hw <= trafficBandRight(G, h) - SWERVE_MARGIN + 1e-6, 'flanc droit à SWERVE_MARGIN du bord de la bande');
    assert.ok(off + lo - hw >= -trafficBandRight(G, h ^ 1) + SWERVE_MARGIN - 1e-6, 'flanc gauche à SWERVE_MARGIN du bord de la bande');
    for (const w of WIDTHS) { // et donc jamais à moins de 0,35 m d'une voiture garée de part et d'autre
      assert.ok(off + hi + hw <= curbOffset(G, h, w) - w / 2 - 0.35 + 1e-6);
      assert.ok(off + lo - hw >= -(curbOffset(G, h ^ 1, w) - w / 2) + 0.35 - 1e-6);
    }
  }
  // un SUV (1 m de demi-largeur et plus) n'a plus la place de s'écarter (moins de 0,3 m) : il ne s'écarte pas
  assert.ok(swerveRange(G, h, off, 0.99)[1] < 0.3 && swerveRange(G, h, off, 1.1)[1] < 0.3);
  // double sens : on reste sur sa moitié de chaussée
  const G2 = street([[0, 0], [150, 0]], { width: 10, oneway: false, lanes: 2, sidewalk: 3 });
  const o2 = G2.hOff0[0], r2 = swerveRange(G2, 0, o2, 1);
  assert.ok(o2 + r2[0] - 1 >= -1e-6 && o2 + r2[1] + 1 <= trafficBandRight(G2, 0) - SWERVE_MARGIN + 1e-6);
});

test('écart réflexe : la caisse inclinée pendant le déport ne balaie pas au-delà de la bande (coins avant et arrière)', () => {
  // rue Lepic : écart à droite jusqu'au bord permis puis retour, à 2,2 m/s (pas de 1/60 s) ; à chaque pas, le coin le plus
  // à droite (et le plus à gauche) de la caisse — centre décalé de dodge, inclinée de atan(pente) — reste dans [lo, hi] ± hw
  const G = street([[0, 0], [0, -200]], { width: 7.8, oneway: true, sidewalk: 3.5, facadeWidth: 15 });
  const h = dirH(G), off = G.hOff0[h];
  for (const [hw, hl] of [[0.85, 1.85], [0.925, 2.35], [0.995, 2.51]]) {
    const [lo, hi] = swerveRange(G, h, off, hw);
    let d = 0, steps = 0, maxR = -9, minL = 9;
    for (const target of [hi, 0]) {
      for (let k = 0; k < 2000 && d !== target; k++, steps++) {
        const ds = 2.2 / 60, st = dodgeStep(target - d, d, ds, hl, Math.min(lo, 0), Math.max(hi, 0));
        d += st;
        const a = Math.atan(Math.abs(st / ds)), ext = hw * Math.cos(a) + hl * Math.sin(a);
        maxR = Math.max(maxR, d + ext); minL = Math.min(minL, d - ext);
      }
      assert.equal(d, target, 'geste terminé');
    }
    assert.ok(maxR <= hi + hw + 0.05 * hl + 1e-6, `coin droit à ${(maxR - hi - hw).toFixed(3)} m au-delà (hw=${hw})`);
    assert.ok(minL >= Math.min(lo, 0) - hw - 0.05 * hl - 1e-6, `coin gauche (hw=${hw})`);
    // il reste au moins 0,35 − 0,05·hl ≈ 0,23 m entre le coin et le bord de la bande, donc d'une voiture garée
    assert.ok(trafficBandRight(G, h) - (off + maxR) >= SWERVE_MARGIN - 0.05 * hl - 1e-6);
    assert.ok(steps < 2000 && steps / 60 < 6, `durée du geste ${(steps / 60).toFixed(1)} s`);
  }
  // l'ancienne loi (0,8 m par mètre parcouru jusqu'au bout) : le coin avant passait ~1 m au-delà de la cible
  const hl = 2.35, ds = 2.2 / 60; let d = 0, worst = 0;
  while (d < 0.43) { const st = Math.min(0.43 - d, ds * 0.8); d += st; const a = Math.atan(st / ds); worst = Math.max(worst, d + 0.925 * Math.cos(a) + hl * Math.sin(a) - 0.43 - 0.925); }
  assert.ok(worst > 0.8);
  // sans bornes : 0,8 m/m ; pente maximale imposée (contournement par une file de stationnement vide : 0,25 m/m)
  assert.ok(Math.abs(dodgeStep(1, 0, 0.1, 2) - 0.08) < 1e-12);
  assert.ok(Math.abs(dodgeStep(1, 0, 0.1, 2, -Infinity, Infinity, 0.25) - 0.025) < 1e-12);
});

test('contournement d’un obstacle fixe par une voiture IA : dans la bande roulante là où l’on peut être garé', () => {
  // rue Lepic (7 m, sens unique) : avant, la cible de contournement pouvait aller jusqu'à W/2 − hw + 0,6 m de l'axe — 2,2 à
  // 2,3 m, en plein dans la file des voitures garées (bord de la bande à 1,6 m) : la voiture IA accrochait une voiture
  // garée puis restait plantée en travers (181 s). Désormais : bande roulante, à SWERVE_MARGIN de son bord.
  const G = street([[0, 0], [0, -200]], { width: 7, oneway: true, sidewalk: 2.9, facadeWidth: 14.1 });
  const h = dirH(G), off = G.hOff0[h];
  assert.ok(parkSide(G, h) && parkSide(G, h ^ 1), 'rue garable des deux côtés');
  for (const hw of [0.85, 0.925, 0.99, 1.1]) {
    const [lo, hi] = aroundRange(G, h, off, hw), [rlo, rhi] = roadRange(G, h, off, hw);
    for (const w of WIDTHS) {
      assert.ok(off + hi + hw <= curbOffset(G, h, w) - w / 2 - SWERVE_MARGIN + 1e-6, `flanc droit hors de la file garée (hw=${hw}, w=${w})`);
      assert.ok(off + lo - hw >= -(curbOffset(G, h ^ 1, w) - w / 2) + SWERVE_MARGIN - 1e-6, `flanc gauche (hw=${hw}, w=${w})`);
    }
    assert.ok(rhi + off + hw > curbOffset(G, h, 1.7) - 0.85, 'l’ancienne borne (toute la chaussée) entrait dans la file garée');
    assert.ok(rlo < lo && rhi > hi);
  }
  // citadine abandonnée au milieu de la file (demi-largeur 0,85) : une voiture IA de 0,925 qui la laisserait à 0,5 m doit
  // s'écarter de 2,28 m — hors de la bande : pas de contournement par la bande (elle attend, ou passe par la file de
  // stationnement là où elle est vide : laneEmpty) ; l'ancienne règle l'envoyait à 2,28 m de l'axe, sur les voitures garées
  const hw = 0.925, [lo, hi] = aroundRange(G, h, off, hw), nr = 0.85 + hw + 0.5, nl = -nr;
  assert.ok(nr > hi && nl < lo);
  assert.ok(nr <= roadRange(G, h, off, hw)[1] && off + nr + hw > trafficBandRight(G, h) + 1);
  // rue sans stationnement possible (trottoir trop étroit pour monter à cheval, chaussée de 4 m) : toute la chaussée, comme avant
  const G2 = street([[0, 0], [0, -200]], { width: 4, oneway: true, sidewalk: 0.2 });
  const h2 = dirH(G2), o2 = G2.hOff0[h2];
  assert.ok(!parkSide(G2, h2) && !parkSide(G2, h2 ^ 1));
  assert.deepEqual(aroundRange(G2, h2, o2, 0.9), roadRange(G2, h2, o2, 0.9));
  // rue large à double sens (12 m, 2 × 2 voies) : la bande entière (file d'en face comprise) reste permise
  const G3 = street([[0, 0], [0, -200]], { width: 12, oneway: false, lanes: 4, sidewalk: 3 });
  const h3 = 0, o3 = G3.hOff0[h3] + G3.hLaneW[h3], [lo3, hi3] = aroundRange(G3, h3, o3, 0.9);
  assert.ok(o3 + lo3 < 0, 'contournement possible par la gauche, sur la file d’en face');
  assert.ok(o3 + hi3 + 0.9 <= trafficBandRight(G3, h3) - SWERVE_MARGIN + 1e-6);
});

test('véhicules de secours et unités de police : centre borné dans la bande roulante, à SWERVE_MARGIN de ses bords', () => {
  const G = street([[0, 0], [0, -200]], { width: 7.8, oneway: true, sidewalk: 3.5, facadeWidth: 15 });
  const h = dirH(G), band = trafficBandRight(G, h), bandL = trafficBandRight(G, h ^ 1);
  for (const hw of [0.9, 1.0, 1.25]) {
    const [lo, hi] = bandLimits(G, h, hw);
    assert.ok(hi + hw <= band - SWERVE_MARGIN + 1e-6 && lo - hw >= -bandL + SWERVE_MARGIN - 1e-6, `hw=${hw}`);
    for (const w of WIDTHS) assert.ok(hi + hw <= curbOffset(G, h, w) - w / 2 - SWERVE_MARGIN + 1e-6);
  }
  // gabarit plus large que la bande moins les marges : au milieu de la bande
  const [a, b] = bandLimits(G, h, 1.5);
  assert.ok(Math.abs(a - b) < 1e-9 && Math.abs(a - (band - bandL) / 2) < 1e-9);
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
  // capacité (places × gabarits tirés) rapportée à l'ancienne règle, repli citadine compris : ≥ 80 % dans les deux villes.
  // Toulouse : l'ancienne capacité reposait à 57 % sur des places qui empiétaient sur la bande ; avec 0,3 m de caisse
  // gardés sur la chaussée et la portée de virage à 20 m, il en restait 73 % ; 0,2 m (pneu intérieur encore à moitié sur
  // la chaussée, au plus 88 % de la caisse sur le trottoir) et 17 m (au-delà du début des raccords de la circulation) : 80 %.
  const ratio = (okNew + okFb) / okOld;
  assert.ok(ratio >= 0.8, `capacité ${okNew}+${okFb} / ${okOld} (${(100 * ratio).toFixed(1)} %)`);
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

// ---------------------------------------------------------------- véhicules de secours et voitures garées (simulation)
/**
 * Carrefour synthétique : rue à sens unique A (largeur w1, vers le nord, x = 0, de z = 300 au nœud (0, 0)), puis rue à
 * double sens B (largeur w2) vers l'est (turn 'right') ou l'ouest ('left') ; sans turn, A continue tout droit (C).
 */
function junction(w1, w2, turn) {
  if (turn === 'oblique') {
    // comme au nœud 3724 (rue Joseph de Maistre → rue Lepic) : A à sens unique de deux voies (w2, file de gauche), puis
    // tourne-à-gauche de 67° dans B, à sens unique d'une voie (w1)
    const di = [0.38, -0.92], dout = [-0.70, -0.71];
    const a0 = [-230 * di[0], -230 * di[1]], a1 = [-120 * di[0], -120 * di[1]], b1 = [250 * dout[0], 250 * dout[1]];
    return buildGraph({ roads: [
      { id: 1, name: 'A', kind: 'street', lanes: 2, bridge: false, oneway: true, width: w2, sidewalk: 2.5, facadeWidth: w2 + 5, points: [a0, a1, [0, 0]] },
      { id: 2, name: 'B', kind: 'street', lanes: 1, bridge: false, oneway: true, width: w1, sidewalk: 2.9, facadeWidth: w1 + 6, points: [[0, 0], b1] },
    ], graph: { nodes: [a0, a1, [0, 0], b1], edges: [[0, 1, 1], [1, 2, 1], [2, 3, 2]] } });
  }
  const m = turn === 'left' ? -1 : 1;
  const roads = [{ id: 1, name: 'A', kind: 'street', lanes: 1, bridge: false, oneway: true, width: w1, sidewalk: 2.9, facadeWidth: w1 + 6, points: [[0, 300], [0, 150], [0, 0]] }];
  const nodes = [[0, 300], [0, 150], [0, 0]], edges = [[0, 1, 1], [1, 2, 1]];
  if (turn) { roads.push({ id: 2, name: 'B', kind: 'street', lanes: 2, bridge: false, oneway: false, width: w2, sidewalk: 2.5, facadeWidth: w2 + 5, points: [[0, 0], [150 * m, 0], [400 * m, 0]] }); nodes.push([150 * m, 0], [400 * m, 0]); edges.push([2, 3, 2], [3, 4, 2]); }
  else { roads.push({ id: 3, name: 'C', kind: 'street', lanes: 1, bridge: false, oneway: true, width: w1, sidewalk: 2.9, facadeWidth: w1 + 6, points: [[0, 0], [0, -150]] }); nodes.push([0, -150]); edges.push([2, 3, 3]); }
  return buildGraph({ roads, graph: { nodes, edges } });
}
/** Écart (m) entre deux rectangles orientés (centre, cap unitaire, demi-longueur, demi-largeur) ; < 0 : ils se chevauchent. */
function rectGap(ax, az, afx, afz, ahl, ahw, bx, bz, bfx, bfz, bhl, bhw) {
  let best = -1e9;
  const dx = bx - ax, dz = bz - az;
  for (const [ux, uz] of [[afx, afz], [-afz, afx], [bfx, bfz], [-bfz, bfx]]) {
    const ra = ahl * Math.abs(afx * ux + afz * uz) + ahw * Math.abs(-afz * ux + afx * uz);
    const rb = bhl * Math.abs(bfx * ux + bfz * uz) + bhw * Math.abs(-bfz * ux + bfx * uz);
    best = Math.max(best, Math.abs(dx * ux + dz * uz) - ra - rb);
  }
  return best;
}
/**
 * Une intervention (type imposé) vers le joueur à pied en (px, pz), voitures garées (SUV de 1,98 × 5 m) partout où
 * curbSlot le permet, à 9 m au moins des nœuds comme dans le jeu : plus petit écart caisse / voiture garée, et position finale.
 */
/** Voitures garées (SUV de 1,98 × 5 m) partout où curbSlot le permet, tous les 6 m à partir de 9 m des nœuds, comme dans le jeu. */
function parkAll(G, pw = 1.98, pl = 5) {
  const parked = [];
  for (let h = 0; h < G.hCount; h++) {
    if (!G.hDrive[h] && !G.hDrive[h ^ 1]) continue;
    for (let s = 9; s <= G.hLen[h] - 9; s += 6) {
      const off = curbSlot(G, h, s, pw, pl); if (off < 0) continue;
      const n = G.hFrom[h], ux = G.hUx[h], uz = G.hUz[h];
      parked.push({ x: G.nx[n] + ux * s - uz * off, z: G.nz[n] + uz * s + ux * off, ux, uz, hl: pl / 2, hw: pw / 2 });
    }
  }
  return parked;
}
/** Véhicule à l'arrêt sans conducteur pour ctx.vehicles.list (voiture garée ou abandonnée), comme le module véhicules. */
const stillCar = (c) => ({ driver: null, speed: 0, spec: { length: 2 * c.hl, width: 2 * c.hw }, yaw: Math.atan2(-c.ux, -c.uz), pos: { x: c.x, y: 0, z: c.z } });
function secoursRun(G, type, px, pz, opt = {}) {
  const rnd = Math.random;
  let r = 7; Math.random = () => ((r = (r * 16807) % 2147483647) / 2147483647);
  try {
    const parked = parkAll(G), extra = opt.still || [];
    const spec = ALL_VEHICLE_BY_ID[type], list = opt.listParked ? [...parked, ...extra].map(stillCar) : extra.map(stillCar);
    let pose = null, speed = 0;
    const ctx = {
      params: { get: (k) => (k === 'autostart' ? '1' : null) }, quality: 'high', bus: { on() {}, emit() {} },
      player: { mode: 'walk', pos: { x: px, y: 0, z: pz } }, heightAt: () => 0,
      vehicles: { list, spawn(t, x, z) { const v = { spec, pos: { x, y: 0, z }, setTransform(x, z, yaw, sp) { this.pos.x = x; this.pos.z = z; pose = [x, z, yaw]; speed = sp; } }; list.push(v); return v; }, remove(v) { list.splice(list.indexOf(v), 1); } },
    };
    const peds = opt.peds || [];
    const S = createSecours({ ctx, G, inView: () => false, peds, trams: [] }, null, null);
    assert.ok(S.api.trigger(type), `départ (${type})`);
    let worst = 1e9, worstX = 1e9, worstP = 1e9, last = null, stop = 0, maxStop = 0, passed = false;
    for (let k = 0; k < 60 * (opt.secs || 60) && S.api.active; k++) {
      S.update(1 / 60);
      if (!pose) continue;
      last = pose;
      const fx = -Math.sin(pose[2]), fz = -Math.cos(pose[2]);
      for (const c of parked) worst = Math.min(worst, rectGap(pose[0], pose[1], fx, fz, spec.length / 2, spec.width / 2, c.x, c.z, c.ux, c.uz, c.hl, c.hw));
      for (const c of extra) worstX = Math.min(worstX, rectGap(pose[0], pose[1], fx, fz, spec.length / 2, spec.width / 2, c.x, c.z, c.ux, c.uz, c.hl, c.hw));
      for (const p of peds) { worstP = Math.min(worstP, rectGap(pose[0], pose[1], fx, fz, spec.length / 2, spec.width / 2, p.x, p.z, 0, -1, 0.25, 0.25)); if (opt.passZ != null && pose[1] < opt.passZ) passed = true; }
      if (speed < 0.5) { stop += 1 / 60; maxStop = Math.max(maxStop, stop); } else stop = 0;
    }
    return { worst, worstX, worstP, last, parked: parked.length, maxStop, passed };
  } finally { Math.random = rnd; }
}

test('véhicules de secours : jamais par-dessus les voitures garées (rue étroite : il suit ; virages : pas de balayage)', () => {
  // rue à sens unique de 7,8 m (rue Lepic), garée des deux côtés, joueur à pied au milieu de la chaussée : avant, le
  // fourgon pompe-tonne se déportait de 2,45 m pour le contourner, en plein dans la file des voitures garées (−1,98 m) ;
  // désormais il reste dans la bande roulante et s'arrête derrière lui
  for (const type of ['pompier_fpt', 'police_fourgon', 'police_patrouille']) {
    const R = secoursRun(junction(7.8, 0, null), type, 0, 100);
    assert.ok(R.parked > 50);
    assert.ok(R.worst >= SWERVE_MARGIN - 0.05, `${type} : écart ${R.worst.toFixed(2)} m aux voitures garées`);
    assert.ok(R.last[1] > 100 + ALL_VEHICLE_BY_ID[type].length / 2, `${type} : arrêté derrière le joueur (z = ${R.last[1].toFixed(1)})`);
  }
  // virage à droite, à gauche ou en biais (67°, depuis la file de gauche d'un sens unique de deux voies : nœud 3724) vers
  // une rue étroite, voitures garées jusqu'à 9 m du nœud : avant, l'arrière ou l'avant d'un fourgon pompe-tonne mordait
  // jusqu'à 0,57 m sur une voiture garée (grande échelle : 1,1 m, en biais : 2,7 m) ; essieux sur la ligne, cap sans
  // retard, pans coupés à 3 m et bande roulante tenue hors du carrefour : plus de contact (grande échelle de 10 m : moins
  // de 0,2 m dans les rues de 6 à 7,8 m, où elle ne peut pas tourner sans toucher)
  for (const turn of ['right', 'left', 'oblique']) for (const [w1, w2] of [[6, 8], [7.8, 9]]) for (const type of ['pompier_echelle', 'pompier_fpt', 'pompier_vsav', 'police_fourgon', 'police_patrouille']) {
    const R = secoursRun(junction(w1, w2, turn), type, ...(turn === 'oblique' ? [-24.3, -32] : [5.2, 40]));
    assert.ok(R, `${type} ${turn} : départ`);
    assert.ok(Math.hypot(R.last[0], R.last[1]) > 60, `${type} ${turn} ${w1}/${w2} : virage pris (fin en ${R.last[0].toFixed(1)}, ${R.last[1].toFixed(1)})`);
    const min = type === 'pompier_echelle' ? -0.2 : 0.05;
    assert.ok(R.worst >= min, `${type} ${turn} ${w1}/${w2} : écart ${R.worst.toFixed(2)} m aux voitures garées`);
  }
});

test('voiture IA dans un virage serré : le raccord ne coupe plus l’angle sur la file des voitures garées (turnFit)', () => {
  // comme rue Robert Planquette (double sens de 5,1 m) × rue Lepic (sens unique de 7 m) : virage à droite à 90°, SUV garé
  // côté intérieur à 9 m du nœud. Raccord de cars.js (setupTurn : congé symétrique autour de l'intersection des files,
  // courbe de Bézier de curveCtl) : avec 10 m de demi-longueur, le coin intérieur de la voiture IA mordait de 0,65 m sur
  // le SUV garé ; turnFit le raccourcit jusqu'à ce que la caisse reste dans la bande roulante là où l'on peut être garé.
  const G = buildGraph({ roads: [
    { id: 1, name: 'A', kind: 'street', lanes: 2, bridge: false, oneway: false, width: 5.1, sidewalk: 2, facadeWidth: 9.1, points: [[200, 0], [0, 0], [-200, 0]] },
    { id: 2, name: 'B', kind: 'street', lanes: 1, bridge: false, oneway: true, width: 7, sidewalk: 2.9, facadeWidth: 12.8, points: [[0, 200], [0, 0], [0, -200]] },
  ], graph: { nodes: [[200, 0], [0, 0], [0, -200], [-200, 0], [0, 200]], edges: [[0, 1, 1], [1, 2, 2], [1, 3, 1], [4, 1, 2]] } });
  const h = G.hUx[0] < 0 ? 0 : 1, n = G.hDrive[2] ? 2 : 3;
  assert.ok(G.hDrive[h] && G.hDrive[n] && G.hTo[h] === G.hFrom[n]);
  const offA = G.hOff0[h], offB = G.hOff0[n];
  const uax = G.hUx[h], uaz = G.hUz[h], ubx = G.hUx[n], ubz = G.hUz[n];
  const wx = G.pointX(n, 0, offB) - G.pointX(h, 0, offA), wz = G.pointZ(n, 0, offB) - G.pointZ(h, 0, offA);
  const D = uax * ubz - uaz * ubx, sI = (wx * ubz - wz * ubx) / D, tI = (wx * uaz - wz * uax) / D;
  const dd0 = Math.min(10, sI - 0.55 * G.hLen[h], 0.45 * G.hLen[n] - tI), th = Math.acos(uax * ubx + uaz * ubz);
  assert.equal(dd0, 10);
  const off = curbSlot(G, n, 9, 1.98, 5);
  assert.ok(off > 0, 'SUV garé côté intérieur à 9 m du nœud');
  const px = G.pointX(n, 9, off), pz = G.pointZ(n, 9, off);
  /** Plus petit écart entre la caisse (hl, hw) qui suit le raccord de demi-longueur d et le SUV garé. */
  const sweep = (d, hl, hw) => {
    const p0x = G.pointX(h, sI - d, offA), p0z = G.pointZ(h, sI - d, offA), p3x = G.pointX(n, tI + d, offB), p3z = G.pointZ(n, tI + d, offB);
    const chord = Math.hypot(p3x - p0x, p3z - p0z), k = Math.min(chord * (2 / 3) * Math.tan(th / 4) / Math.max(Math.sin(th / 2), 0.05), chord * 0.75);
    const B = [p0x, p0z, p0x + uax * k, p0z + uaz * k, p3x - ubx * k, p3z - ubz * k, p3x, p3z];
    let w = 1e9;
    for (let i = 0; i <= 200; i++) {
      const t = i / 200, u = 1 - t;
      const x = u * u * u * B[0] + 3 * u * u * t * B[2] + 3 * u * t * t * B[4] + t * t * t * B[6], z = u * u * u * B[1] + 3 * u * u * t * B[3] + 3 * u * t * t * B[5] + t * t * t * B[7];
      let dx = 3 * u * u * (B[2] - B[0]) + 6 * u * t * (B[4] - B[2]) + 3 * t * t * (B[6] - B[4]), dz = 3 * u * u * (B[3] - B[1]) + 6 * u * t * (B[5] - B[3]) + 3 * t * t * (B[7] - B[5]);
      const l = Math.hypot(dx, dz); dx /= l; dz /= l;
      w = Math.min(w, rectGap(x, z, dx, dz, hl, hw, px, pz, ubx, ubz, 2.5, 0.99));
    }
    return w;
  };
  for (const id of ['citadine', 'taxi', 'tesla_models']) {
    const sp = ALL_VEHICLE_BY_ID[id], hl = sp.length / 2, hw = sp.width / 2;
    const dd = turnFit(G, h, n, offA, offB, sI, tI, dd0, hl, hw);
    assert.ok(sweep(dd0, hl, hw) < 0, `${id} : contact avec le raccord de 10 m (${sweep(dd0, hl, hw).toFixed(2)})`);
    assert.ok(dd < dd0 && dd >= 2, `${id} : raccord raccourci (${dd.toFixed(2)} m)`);
    assert.ok(sweep(dd, hl, hw) >= 0.1, `${id} : écart ${sweep(dd, hl, hw).toFixed(2)} m avec un raccord de ${dd.toFixed(2)} m`);
  }
  // rue sans stationnement possible (pas de trottoir garable) : raccord inchangé
  const G2 = buildGraph({ roads: [
    { id: 1, name: 'A', kind: 'street', lanes: 2, bridge: false, oneway: false, width: 5.1, sidewalk: 0, points: [[200, 0], [0, 0], [-200, 0]] },
    { id: 2, name: 'B', kind: 'street', lanes: 1, bridge: false, oneway: true, width: 3.2, sidewalk: 0, points: [[0, 200], [0, 0], [0, -200]] },
  ], graph: { nodes: [[200, 0], [0, 0], [0, -200], [-200, 0], [0, 200]], edges: [[0, 1, 1], [1, 2, 2], [1, 3, 1], [4, 1, 2]] } });
  assert.equal(turnFit(G2, h, n, offA, offB, sI, tI, dd0, 1.85, 0.85), dd0);
});

test('véhicules de secours : voiture abandonnée et piéton planté sur la chaussée (rue Lepic garnie)', () => {
  // citadine abandonnée au milieu de la file d'une rue à sens unique de 7,8 m garée des deux côtés : avant, elle n'existait
  // pas pour lui (corridor ne voyait que voitures IA, joueur, piétons, trams) — une patrouille à 14 m/s la poussait sur
  // 25 à 34 m. Désormais il s'arrête derrière (pas la place de la contourner dans la bande), sans la toucher.
  const G = junction(7.8, 0, null), h = dirH(G);
  const ab = { x: G.pointX(h, 160, G.hOff0[h]), z: G.pointZ(h, 160, G.hOff0[h]), ux: G.hUx[h], uz: G.hUz[h], hl: 1.85, hw: 0.85 };
  for (const type of ['police_patrouille', 'pompier_fpt']) {
    const R = secoursRun(G, type, 0, 60, { still: [ab], listParked: true, secs: 40 });
    assert.ok(R.worstX >= 0.25, `${type} : écart ${R.worstX.toFixed(2)} m à la voiture abandonnée`);
    assert.ok(R.worst >= 0.25, `${type} : écart ${R.worst.toFixed(2)} m aux voitures garées`);
    assert.ok(R.last[1] > ab.z + 1.85, `${type} : arrêté derrière elle (z = ${R.last[1].toFixed(1)})`);
  }
  // rue large à sens unique (12 m, deux voies), voiture abandonnée sur sa ligne (file de gauche) : il la contourne par la
  // file de droite, dans la bande roulante, et passe
  const G2 = junction(12, 0, null);
  G2.hLanes.fill(2);
  const h2 = dirH(G2), off2 = G2.hOff0[h2];
  const ab2 = { x: G2.pointX(h2, 160, off2), z: G2.pointZ(h2, 160, off2), ux: G2.hUx[h2], uz: G2.hUz[h2], hl: 1.85, hw: 0.85 };
  const R2 = secoursRun(G2, 'police_patrouille', 3.6, 40, { still: [ab2], listParked: true, secs: 40 });
  assert.ok(R2.worstX >= 0.25 && R2.worst >= 0.25, `rue large : écarts ${R2.worstX.toFixed(2)} / ${R2.worst.toFixed(2)} m`);
  assert.ok(R2.last[1] < ab2.z - 5, `rue large : passée (z = ${R2.last[1].toFixed(1)})`);
  // piéton planté au bord de la bande (contre une voiture garée, il ne traverse plus) : le véhicule l'attend PED_SQUEEZE s
  // (marge de 0,8 m), puis réduit la marge et le dépasse au pas, sans le toucher — avant, il attendait indéfiniment (55 à
  // 68 s rue Lepic)
  const band = trafficBandRight(G, h), ped = { active: true, onRoad: true, mode: 0, x: G.pointX(h, 150, band - 0.3), y: 0, z: G.pointZ(h, 150, band - 0.3) };
  const R3 = secoursRun(G, 'pompier_vsav', 5.5, 40, { peds: [ped], passZ: ped.z - 6, secs: 50 }); // (joueur sur le trottoir)
  assert.ok(R3.passed, `piéton dépassé (fin en z = ${R3.last[1].toFixed(1)})`);
  assert.ok(R3.maxStop < 10, `arrêt le plus long ${R3.maxStop.toFixed(1)} s`);
  assert.ok(R3.worstP >= 0, `écart au piéton (0,5 × 0,5 m) ${R3.worstP.toFixed(2)} m`);
  assert.ok(R3.worst >= SWERVE_MARGIN - 0.05, `écart aux voitures garées ${R3.worst.toFixed(2)} m`);
});

/**
 * Poursuite (police.js) : le joueur à pied suit la polyligne `trace` (points [x, z]) à `v` m/s, puis la poursuite démarre
 * (niveau `level`) et dure `secs` s, le joueur restant au bout de la trace ; voitures garées partout (parkAll) dans
 * ctx.vehicles.list. Plus petit écart entre les caisses des unités et les voitures garées.
 */
function policeRun(G, trace, v, level, secs, still = []) {
  const rnd = Math.random;
  let r = 11; Math.random = () => ((r = (r * 16807) % 2147483647) / 2147483647);
  try {
    const parked = parkAll(G), list = [...parked, ...still].map(stillCar), poses = new Map();
    const pos = { x: trace[0][0], y: 0, z: trace[0][1] };
    const ctx = {
      params: { get: () => null }, quality: 'high', bus: { on() {}, emit() {} },
      player: { mode: 'walk', pos, grounded: true }, heightAt: () => 0,
      vehicles: { list, spawn(t, x, z, yaw) { const v = { spec: ALL_VEHICLE_BY_ID[t], typeId: t, driver: null, pos: { x, y: 0, z }, yaw, speed: 0, setTransform(x, z, yaw, sp) { this.pos.x = x; this.pos.z = z; this.yaw = yaw; this.speed = sp; } }; list.push(v); return v; }, remove(v) { const i = list.indexOf(v); if (i >= 0) list.splice(i, 1); } },
    };
    const P = createPolice({ ctx, G, inView: () => false });
    const dt = 1 / 60;
    let seg = 0, t = 0;
    const walk = () => {
      let left = v * dt;
      while (left > 0 && seg < trace.length - 1) {
        const [bx, bz] = trace[seg + 1], dx = bx - pos.x, dz = bz - pos.z, d = Math.hypot(dx, dz);
        if (d <= left) { pos.x = bx; pos.z = bz; seg++; left -= d; } else { pos.x += dx / d * left; pos.z += dz / d * left; left = 0; }
      }
    };
    while (seg < trace.length - 1 && t < 120) { walk(); P.update(dt); t += dt; }
    P.api.start(level);
    let worst = 1e9, at = null, n = 0, worstX = 1e9;
    for (let k = 0; k < secs * 60; k++) {
      P.update(dt);
      for (const u of P.api.units) {
        const sp = u.spec, fx = -Math.sin(u.yaw), fz = -Math.cos(u.yaw);
        n++;
        for (const c of parked) {
          if (Math.abs(c.x - u.pos.x) > 9 || Math.abs(c.z - u.pos.z) > 9) continue;
          const g = rectGap(u.pos.x, u.pos.z, fx, fz, sp.length / 2, sp.width / 2, c.x, c.z, c.ux, c.uz, c.hl, c.hw);
          if (g < worst) { worst = g; at = { type: u.typeId, x: +u.pos.x.toFixed(1), z: +u.pos.z.toFixed(1), sp: +u.speed.toFixed(1) }; }
        }
        for (const c of still) worstX = Math.min(worstX, rectGap(u.pos.x, u.pos.z, fx, fz, sp.length / 2, sp.width / 2, c.x, c.z, c.ux, c.uz, c.hl, c.hw));
        poses.set(u, [u.pos.x, u.pos.z]);
      }
    }
    return { worst, at, n, worstX, parked: parked.length, end: [...poses.values()] };
  } finally { Math.random = rnd; }
}

test('unités de police : la trace du joueur passe par la file des voitures garées, elles restent dans la bande', () => {
  // rue à sens unique de 7,8 m garée des deux côtés : le joueur à pied remonte la chaussée puis gagne le trottoir de droite
  // en coupant la file des voitures garées (comme rue Lepic, joueur sur le trottoir près du nœud 3733) ; les unités
  // rejouent sa trace (approche à 20 m/s et plus, camion compris au niveau 3). Sans recalage, elles traversaient les
  // voitures garées ; avec le centre seul recalé, sans anticipation : 0,1 m à 14 m/s. Désormais : SWERVE_MARGIN − 0,1 au moins.
  const G = junction(7.8, 0, null), h = dirH(G), band = trafficBandRight(G, h);
  const x = (s, lat) => G.pointX(h, s, lat), z = (s, lat) => G.pointZ(h, s, lat);
  const trace = [[x(5, 0), z(5, 0)], [x(200, 0), z(200, 0)], [x(214, band + 2.6), z(214, band + 2.6)], [x(232, band + 2.6), z(232, band + 2.6)]];
  for (const level of [1, 3]) {
    const R = policeRun(G, trace, 6, level, 30);
    assert.ok(R.n > 600, `unités en route (${R.n} poses)`);
    assert.ok(R.worst >= SWERVE_MARGIN - 0.1, `niveau ${level} : écart ${R.worst.toFixed(2)} m aux voitures garées (${JSON.stringify(R.at)})`);
  }
  // virage à droite vers une rue étroite garée jusqu'à 9 m du nœud, joueur qui coupe l'angle puis s'arrête sur la chaussée
  const J = junction(7, 9, 'right'), hA = dirH(J);
  const tr2 = [[J.pointX(hA, 120, 0), J.pointZ(hA, 120, 0)], [J.pointX(hA, 296, 0), J.pointZ(hA, 296, 0)], [3, -1.5], [9, -2], [22, -2]];
  for (const level of [1, 3]) {
    const R = policeRun(J, tr2, 7, level, 30);
    assert.ok(R.n > 600, `virage : unités en route (${R.n} poses)`);
    assert.ok(R.worst >= SWERVE_MARGIN - 0.1, `virage, niveau ${level} : écart ${R.worst.toFixed(2)} m (${JSON.stringify(R.at)})`);
  }
  // citadine abandonnée au milieu de la rue étroite, le joueur passé à pied à côté : pas de recalage dans la bande qui
  // l'évite, les unités s'arrêtent derrière sans la toucher (avant : une patrouille la poussait sur 25 à 34 m rue Lepic)
  const ab = { x: x(150, G.hOff0[h]), z: z(150, G.hOff0[h]), ux: G.hUx[h], uz: G.hUz[h], hl: 1.85, hw: 0.85 };
  for (const level of [1, 3]) {
    const R = policeRun(G, trace, 6, level, 30, [ab]);
    assert.ok(R.worstX >= 0.25, `voiture abandonnée, niveau ${level} : écart ${R.worstX.toFixed(2)} m`);
    assert.ok(R.worst >= SWERVE_MARGIN - 0.1, `voiture abandonnée, niveau ${level} : écart ${R.worst.toFixed(2)} m aux voitures garées`);
    for (const [ex, ez] of R.end) assert.ok((ex - ab.x) * G.hUx[h] + (ez - ab.z) * G.hUz[h] < 0, `arrêtée derrière elle (${ex.toFixed(1)}, ${ez.toFixed(1)})`);
  }
});
