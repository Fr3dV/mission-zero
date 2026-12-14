// Tests purs de l'assise sur le relief : bâtiments (footing, buildings.js), grille d'étages et travées du niveau de rue
// (streetTop, bayPlan, facade.js), stores de terrasse (awningY, terraces.js), mobilier (furnitureFit, Geo, props.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
// buildings.js / props.js importent '@shared/terrain.js' (carte d'import du navigateur) : même correspondance pour Node
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { if (s.startsWith('@shared/')) return n(${JSON.stringify(pathToFileURL(ROOT).href)} + 'shared/' + s.slice(8), c); return n(s, c); }`));
const { footing, FOOT_TOL, FOOT_UP, FOOT_KEEP, FOOT_MARGIN, FOOT_PLINTH, FOOT_LOWER, footTol, footTolBlind, footPlinth } = await import('./buildings.js');
const F = await import('./facade.js');
const { STREET_MIN, STREET_MIN_HOUSE, SHOP_MIN, AWNING_CLEAR, streetMin } = F;
const { awningY, AWN_EDGE } = await import('./terraces.js');
const { furnitureFit, FURN_TOL, Geo } = await import('./props.js');

// reliefs d'essai : plan incliné, cuvette, et grille bilinéaire de 30 m comme shared/terrain.js (pentes jusqu'à ~18 %,
// crêtes et creux sur les lignes de la grille : le point haut peut tomber au milieu d'un côté, pas à un coin)
const plane = (a, b, c0 = 0) => (x, z) => c0 + a * x + b * z;
const bowl = (x, z) => 0.02 * (x * x + z * z);
const node = (i, j) => 2.5 * Math.sin(i * 1.7 + j * 0.9) + Math.cos(i * 0.4 - j * 2.3);
const grid = (x, z) => {
  const fx = (x + 300) / 30, fz = (z + 300) / 30, i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
  const a = node(i, j) + (node(i + 1, j) - node(i, j)) * tx, b = node(i, j + 1) + (node(i + 1, j + 1) - node(i, j + 1)) * tx;
  return a + (b - a) * tz;
};
// sol réel sous l'emprise, même échantillonnage dense que l'audit (pas de 1 m)
function groundRange(H, x, z, w, d, c, s) {
  let hi = -Infinity, lo = Infinity;
  for (let lx = -w / 2; lx <= w / 2 + 1e-9; lx += w / 40) for (let lz = -d / 2; lz <= d / 2 + 1e-9; lz += d / 40) {
    const g = H(x + lx * c + lz * s, z - lx * s + lz * c); hi = Math.max(hi, g); lo = Math.min(lo, g);
  }
  return { hi, lo };
}

test('footing : base au sol du centre (descendue au plus jusqu\'à lo + FOOT_PLINTH), relevée d\'au plus ce qu\'il faut pour enterrer l\'amont d\'au plus tol ; aucun vide sous les murs', () => {
  const cases = [[plane(0.12, 0, 35), 40, 12], [plane(0.05, -0.08), 25, 60], [bowl, 20, 20], [plane(0, 0, 3), 15, 15], [plane(0.3, 0.1), 8, 8]];
  for (const tol of [FOOT_TOL, 1.5, FOOT_UP]) for (const [H, w, d] of cases) for (const rot of [0, 0.4, Math.PI / 2, 2.2]) {
    const c = Math.cos(rot), s = Math.sin(rot), f = footing(H, 7, -3, w, d, c, s, undefined, tol), r = groundRange(H, 7, -3, w, d, c, s);
    assert.ok(r.hi - f.base <= tol + 0.02, `enterré de ${(r.hi - f.base).toFixed(2)} m (${w}×${d}, rot ${rot}, tol ${tol})`);
    assert.ok(f.base <= f.hi + 1e-6 && f.base >= f.lo - 1e-6, 'base dans la plage du sol');
    assert.ok(f.base >= Math.min(H(7, -3), f.lo + FOOT_PLINTH) - 1e-9, 'jamais sous le sol au centre (assise d\'avant le relief), sauf pour ramener le socle aval à FOOT_PLINTH');
    assert.ok(f.base <= Math.max(H(7, -3), f.hi - tol) + 1e-9, 'jamais au-dessus de l\'assise d\'avant');
    assert.ok(f.bottom <= r.lo - 0.5, `vide sous le socle : bas ${f.bottom.toFixed(2)}, sol ${r.lo.toFixed(2)}`);
  }
  // grille de relief (pentes jusqu'à ~18 %) : l'échantillonnage (pas ≤ 5 m) peut manquer une crête entre deux points ; l'écart reste faible
  let worst = 0;
  for (let k = 0; k < 400; k++) {
    const x = ((k * 37) % 200) - 100, z = ((k * 53) % 200) - 100, w = 6 + (k % 9) * 7, d = 6 + ((k * 5) % 7) * 6, rot = k * 0.37;
    const c = Math.cos(rot), s = Math.sin(rot), f = footing(grid, x, z, w, d, c, s), r = groundRange(grid, x, z, w, d, c, s);
    worst = Math.max(worst, r.hi - f.base);
    assert.ok(f.base <= f.hi + 1e-6 && f.base >= f.lo - 1e-6, 'base dans la plage du sol');
    assert.ok(f.bottom <= r.lo, `vide sous le socle : bas ${f.bottom.toFixed(2)}, sol ${r.lo.toFixed(2)}`);
  }
  assert.ok(worst <= FOOT_TOL + 0.25, `grille : enterré de ${worst.toFixed(2)} m`);
  const f = footing(plane(0, 0, 3), 0, 0, 20, 10, 1, 0);
  assert.equal(f.base, 3); assert.equal(f.bottom, 2); assert.equal(f.sloped, false);
  const g = footing(plane(0.02, 0, 5), 0, 0, 20, 10, 1, 0); // sol de 4,8 à 5,2 : amont à moins de tol, la base reste au centre
  assert.equal(g.base, 5); assert.equal(g.sloped, true);
  const t = footing(plane(0.1, 0), 0, 0, 20, 10, 1, 0, undefined, FOOT_TOL); // sol de −1 à 1 : base relevée juste de ce qu'il faut
  assert.ok(Math.abs(t.base - (1 - FOOT_TOL)) < 1e-9, `base ${t.base}`);
  assert.equal(footing(plane(0.1, 0), 0, 0, 20, 10, 1, 0, undefined, 1.5).base, 0); // amont à moins de tol : au centre
});

test('footTol / footPlinth : enfouissement amont borné (2,4 m, moins pour les petits bâtiments), aucun plafond de socle', () => {
  assert.equal(footTol(3), FOOT_TOL); assert.equal(footTol(2.9, 6.05), FOOT_TOL); assert.equal(footTol(30, 6.05), FOOT_UP);
  assert.ok(Math.abs(footTol(4, 6.05) - (4 - FOOT_KEEP)) < 1e-9);
  // hors maisons : au plus rdc − STREET_MIN − marge (1,9 m sous un rez-de-chaussée de 4,4 m, 0,8 m sous un rez-de-chaussée de 3,3 m)
  assert.ok(Math.abs(footTol(30, 1) - (4.4 - STREET_MIN - FOOT_MARGIN)) < 1e-9 && Math.abs(footTol(7, 2) - (3.3 - STREET_MIN - FOOT_MARGIN)) < 1e-9);
  assert.ok(FOOT_MARGIN >= 0.0625, 'marge ≥ pas des demi-flottants de la texture de relief à 100 m');
  for (const sr of [0, 1, 2, 3, 4, 5.05, 6.05, 7.05, 9.1]) for (let he = 2.5; he < 40; he += 0.1) {
    const t = footTol(he, sr);
    assert.ok(t >= FOOT_TOL - 1e-9 && t <= FOOT_UP + 1e-9);
    assert.ok(he - t >= Math.min(he - FOOT_TOL, FOOT_KEEP) - 1e-9, `petit bâtiment trop enterré (he ${he.toFixed(1)}, tol ${t})`);
    if (sr <= 5.5) assert.ok(t <= Math.max(FOOT_TOL, F.layoutOf(he, sr).rdc - STREET_MIN - FOOT_MARGIN) + 1e-9, `style ${sr}, he ${he.toFixed(1)} : tol ${t}`);
  }
  // la grille d'étages porte l'amont : la ligne T de la rue la plus haute (base + tol) reste sous l'égout, porte comprise
  for (const [h, sr] of [[20, 1], [12, 0], [8, 1], [9, 6.05], [6, 6.05], [14, 7.05], [12, 5.05]]) {
    const he = F.heOf(h, sr), { rdc, fH } = F.layoutOf(he, sr), t = footTol(he, sr), T = F.streetTop(t, rdc, fH, he, sr);
    assert.ok(T - t >= streetMin(sr) - 1e-9 || T === he, `h ${h} style ${sr} : niveau de rue ${T - t}`);
    if (sr <= 5.5) assert.equal(T, rdc, `h ${h} style ${sr} : l'amont ne fait jamais sauter le niveau de rue d'un étage`);
  }
  for (const sr of [0, 1, 4, 5.05, 6.1, 7.05, 9.1]) assert.equal(footPlinth(sr), Infinity);
  // sans plafond, le socle aval ne dépasse celui de l'assise au centre que du dénivelé que tol ne couvre pas
  for (let k = 0; k < 300; k++) {
    const x = ((k * 37) % 200) - 100, z = ((k * 53) % 200) - 100, w = 6 + (k % 9) * 7, d = 6 + ((k * 5) % 7) * 6, rot = k * 0.37, c = Math.cos(rot), s = Math.sin(rot);
    const H = (k % 3) ? grid : plane(0.04 + 0.02 * (k % 5), 0.01 * (k % 4)), tol = [FOOT_TOL, 1.5, FOOT_UP][k % 3];
    const f = footing(H, x, z, w, d, c, s, undefined, tol), gc = H(x, z);
    assert.ok(f.base - f.lo <= Math.max(gc - f.lo, f.hi - f.lo - tol) + 1e-9);
  }
});

test('footing : point haut entre deux échantillons (pas ≤ 5 m)', () => {
  const ridge = (x) => 3 - Math.abs(x - 1.3) * 0.15; // crête à x = 1,3, hors de la grille d'échantillonnage
  const f = footing(ridge, 0, 0, 30, 8, 1, 0, undefined, FOOT_TOL), r = groundRange(ridge, 0, 0, 30, 8, 1, 0);
  assert.ok(r.hi - f.base <= FOOT_TOL + 0.4, `enterré de ${(r.hi - f.base).toFixed(2)}`);
});

test('footing : sol aux 4 coins relatif à la base (repère local : X = (c, −s))', () => {
  const H = plane(0.1, 0), f = footing(H, 0, 0, 20, 10, 1, 0, undefined, 0.3); // x de −10 à 10 : sol −1 à 1
  assert.ok(Math.abs(f.hi - 1) < 1e-9 && Math.abs(f.lo + 1) < 1e-9);
  assert.ok(Math.abs(f.base - 0.7) < 1e-9);
  const g = f.g.map((v) => +v.toFixed(6));
  assert.deepEqual(g, [-1.7, 0.3, 0.3, -1.7]);
});

test('streetTop : ligne de la grille d\'étages, la plus basse qui laisse un niveau de rue complet', () => {
  for (const [rdc, fH, he, sr] of [[4.4, 3.05, 20, 0], [4.4, 2.9, 14, 1], [3.3, 3.0, 8, 3], [2.9, 2.8, 8.5, 6.05], [2.9, 2.8, 14, 7.05], [4.4, 3.1, 12, 5.05]]) {
    const m = streetMin(sr), l = F.lowStorey(fH);
    for (let f = -14; f < 4; f += 0.01) {
      const T = F.streetTop(f, rdc, fH, he, sr);
      const onGrid = Math.abs(T - rdc) < 1e-9 || T === he || (T > rdc && Math.abs(((T - rdc) / fH) - Math.round((T - rdc) / fH)) < 1e-9) || (T <= 0 && Math.abs(T / l - Math.round(T / l)) < 1e-9);
      assert.ok(onGrid, `T ${T} hors de la grille (f ${f})`);
      assert.ok(T - f >= m - 1e-9 || T === he, `niveau de rue écrasé : ${T - f} (f ${f})`);
      const below = F.lineBelow(T, rdc, fH);
      if (T !== he && Math.abs(T - rdc) > 1e-9 && T !== 0) assert.ok(below - f < m + 1e-9, `pas minimal : ${below} − ${f}`);
      if (T < rdc) assert.ok(T - f < m + l + 1e-9, `niveau de rue étiré : ${T - f}`);
      if (Math.abs(T - rdc) < 1e-9) assert.ok(T - f < m + rdc + 1e-9, `niveau de rue étiré : ${T - f}`);
      if (T > rdc) assert.ok(T - f < m + Math.max(fH, 0.5) + 1e-9, `niveau de rue étiré : ${T - f}`);
    }
  }
});

test('streetTop : un niveau de rue se raccourcit jusqu\'à STREET_MIN avant de changer de ligne (pas de saut d\'étage pour 30 cm de pente)', () => {
  assert.ok(STREET_MIN >= 2.4 && STREET_MIN_HOUSE >= 2.3 && STREET_MIN < 2.6, 'porte de 2 m sous l\'entablement');
  // rez-de-chaussée de 3,3 m (bâtiments bas) et de 4,4 m, maisons : montée de 0 à rdc − m sous la travée → rdc
  for (const [rdc, fH, he, sr] of [[3.3, 4.0, 7.3, 2], [3.3, 2.6, 8.5, 0], [4.4, 3.05, 20, 1], [3.3, 3.5, 6.8, 5.05], [2.9, 2.8, 5.7, 6.05]]) {
    for (let k = 0; k / 100 <= rdc - streetMin(sr) - 1e-9; k++) { const f = k / 100; assert.equal(F.streetTop(f, rdc, fH, he, sr), rdc, `rdc ${rdc} style ${sr}, montée ${f.toFixed(2)}`); }
  }
  // cas du contre-audit (bâtiments de 2 niveaux, montée de 0,24 à 0,7 m) : plus de devanture de 7 m, l'étage reste
  for (const f of [0.24, 0.32, 0.35, 0.41, 0.5, 0.58, 0.7]) {
    const P = F.bayPlan({ gM: f, gHi: f, gLo: f - 0.2, rdc: 3.3, fH: 4.0, he: 7.3, s: 2, sh0: 0.1, sh2: 0.2, nS: 4, si: 1, seed: 0.37, L: 21.6 });
    assert.equal(P.T, 3.3); assert.equal(P.mode, 0); assert.ok(P.T - f <= 3.3 + 1e-9);
  }
  // petits bâtiments (égout sous rdc) : la ligne T ne descend jamais sous rdc à cause de l'égout (niveau de rue d'avant le relief)
  for (const [rdc, he, sr] of [[3.3, 2.1, 0], [3.3, 2.7, 2], [3.22, 3.2, 6.05]]) for (let f = 0; f < 3; f += 0.05) assert.ok(F.streetTop(f, rdc, 3, he, sr) >= rdc - 1e-9);
});

// balayage des travées : sol le plus haut f et dénivelé sous la travée, toutes typologies, tous tirages de boutique
function* bays() {
  const types = [[20, 0], [20, 1], [12, 1], [8, 1], [16, 3], [9, 6.05], [6.5, 6.05], [14, 7.05], [12, 5.05], [7, 9.1]];
  let n = 0;
  for (const [h, s] of types) {
    const he = F.heOf(h, s), { rdc, fH } = F.layoutOf(he, s);
    for (let f = -12; f <= footTol(he, s) + 0.01; f += 0.07) for (const drop of [0, 0.3, 0.8, 1.5, 2.2]) for (const [sh0, sh2] of [[0.1, 0.2], [0.5, 0.7], [0.62, 0.95], [0.7, 0.3], [0.9, 0.5]]) {
      const nS = 4, si = n++ % nS;
      yield { h, s, he, rdc, fH, q: { gM: f - drop / 2, gHi: f, gLo: f - drop, rdc, fH, he, s, sh0, sh2, nS, si, seed: 0.37, L: 21.6 } };
    }
  }
}

test('bayPlan : aucun socle aveugle, ni vitrine sous le trottoir, ni store bas, ni niveau de rue écrasé', () => {
  let shops = 0, awn = 0, lows = 0, compact = 0;
  for (const { s, q } of bays()) {
    const P = F.bayPlan(q), f = q.gHi, m = streetMin(s);
    assert.ok(P.T - f >= m - 1e-9 || P.T === q.he, `niveau de rue ${P.T - f}`);
    if (s <= 5.5) assert.ok(P.T <= q.rdc + 1e-9, `style ${s} : niveau de rue au-dessus de rdc (${P.T}, montée ${f.toFixed(2)})`);
    // niveau de rue au plus m + l'intervalle de la grille qu'il traverse (rdc ou étage bas)
    assert.ok(P.T - f <= m + (P.mode === 2 ? F.lowStorey(q.fH) : q.rdc) + 1e-9 || P.mode === 1, `niveau de rue étiré : ${(P.T - f).toFixed(2)} m`);
    // socle aveugle : de la plus basse ouverture au sol le plus bas sous la travée (≤ 1,6 m jusqu'à 28 % de pente sur une
    // travée de 5,4 m, ≤ 2,5 m au-delà)
    assert.ok(P.lowest - q.gLo <= (q.gHi - q.gLo <= 1.5 ? 1.6 : 2.5) + 1e-9, `socle aveugle de ${(P.lowest - q.gLo).toFixed(2)} m (f ${f.toFixed(2)}, dénivelé ${(f - q.gLo).toFixed(1)}, style ${s})`);
    if (q.gHi - q.gLo <= 0.8) assert.ok(P.lowest - q.gLo <= F.LOW_OPEN + 0.01, `socle aveugle ${P.lowest - q.gLo}`);
    if (P.shop) {
      shops++;
      assert.equal(P.shopFoot, f); // la devanture descend jusqu'au trottoir le plus haut, jamais dessous
      assert.ok(P.glassBottom >= f + 0.55 - 1e-9, 'vitrine sous le trottoir');
      assert.ok(P.glassTop - P.glassBottom >= 1.2 - 1e-9, `vitrine écrasée : ${(P.glassTop - P.glassBottom).toFixed(2)} m`);
      assert.ok(P.doorTop - f >= 1.95 - 1e-9 && P.doorTop <= P.T - 0.45 + 1e-9, `porte de ${(P.doorTop - f).toFixed(2)} m`);
      assert.ok(P.T - f >= (P.compact ? F.SHOP_LOW : SHOP_MIN) - 1e-9 && s <= 5.5, 'devanture écrasée ou maison');
      // devanture basse (niveau de rue raccourci par la pente) : sans enseigne ni store ; sinon enseigne sur la ligne T
      if (P.compact) { compact++; assert.equal(P.sign.length, 0); assert.equal(P.awnLow, null); assert.ok(P.T - f < SHOP_MIN); }
      else assert.ok(P.T - 1.25 - f >= 2.0, 'hauteur libre sous l\'enseigne ≥ 2 m');
    }
    if (P.awnLow !== null) { awn++; assert.ok(P.awnLow - (f + F.Y_WALK_F) >= 2.0, `store à ${(P.awnLow - f - F.Y_WALK_F).toFixed(2)} m du trottoir`); assert.equal(P.mode, 0); }
    // rue qui monte en s'éloignant de la façade : le lambrequin (à AWN_OUT du mur) garde 2 m au-dessus du trottoir sous lui
    for (const rise of [0.1, 0.26, 0.5]) {
      const R = F.bayPlan({ ...q, gOut: f + rise });
      if (R.awnLow !== null) assert.ok(R.awnLow - (f + rise + F.Y_WALK_F) >= 2.0, `lambrequin à ${(R.awnLow - f - rise - F.Y_WALK_F).toFixed(2)} m`);
      else if (P.awnLow !== null) assert.ok(P.awnLow - (f + rise + F.Y_WALK_F) < 2.05, 'store retiré sans raison');
    }
    if (P.low) { lows++; assert.ok(P.low[0] >= q.gLo + 0.3 - 1e-9 && P.low[1] - P.low[0] >= F.LOW_MIN - 1e-9 && P.low[1] - P.low[0] <= 2.4 + 1e-9); }
  }
  assert.ok(shops > 1000 && awn > 200 && lows > 1000 && compact > 100, `couverture : ${shops} boutiques (${compact} basses), ${awn} stores, ${lows} baies basses`);
  assert.ok(AWNING_CLEAR >= 2.0 + F.Y_WALK_F);
});

test('bayPlan : une seule grille d\'étages par bâtiment (linteaux et enseignes alignés d\'une travée à l\'autre)', () => {
  const byB = new Map();
  for (const { h, s, q } of bays()) {
    const P = F.bayPlan(q), k = `${h}/${s}`;
    let M = byB.get(k); if (!M) byB.set(k, (M = { lint: new Map(), sign: new Map() }));
    for (const [top, y] of P.win) { const v = M.lint.get(top.toFixed(4)); if (v === undefined) M.lint.set(top.toFixed(4), y); else assert.ok(Math.abs(v - y) < 1e-6, `${k} : linteaux ${v} / ${y} sous la ligne ${top}`); }
    for (const [top, y] of P.sign) { const v = M.sign.get(top.toFixed(4)); if (v === undefined) M.sign.set(top.toFixed(4), y); else assert.ok(Math.abs(v - y) < 1e-6, `${k} : enseignes ${v} / ${y}`); }
    // les lignes elles-mêmes sont celles de la grille du bâtiment
    for (const [top] of P.win) assert.ok(Math.abs(top - q.rdc) < 1e-9 || top === q.he || Math.abs(((top - q.rdc) / q.fH) - Math.round((top - q.rdc) / q.fH)) < 1e-6 || Math.abs(top / F.lowStorey(q.fH) - Math.round(top / F.lowStorey(q.fH))) < 1e-6, `${k} : ligne ${top}`);
  }
});

// fonctions GLSL de COMMON traduites telles quelles en JS (float → let, vec4(…) → […], #define → constantes) : on
// exécute le source même du shader, pas une copie
function glslFns(names) {
  const src = F.COMMON, defs = [...src.matchAll(/#define (MZ_\w+) ([-\d.]+)/g)];
  const body = names.map((n) => {
    const i = src.search(new RegExp(`\\b(?:float|vec4) ${n}\\(`)); assert.ok(i >= 0, n);
    let k = src.indexOf('{', i), d = 0;
    for (; k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}' && --d === 0) break; }
    return src.slice(i, k + 1);
  }).join('\n')
    .replace(/\b(?:float|vec4) (\w+)\(([^)]*)\)\s*\{/g, (_, n, a) => `function ${n}(${a.replace(/\bfloat\s+/g, '')}) {`)
    .replace(/\bfloat\s+/g, 'let ').replace(/return vec4\(([^;]*)\);/g, 'return [$1];');
  assert.ok(!/\b(?:vec[234]|float|step|mix|fract)\b/.test(body), 'GLSL non traduit');
  const lib = 'const clamp = (x, a, b) => Math.min(Math.max(x, a), b), { max, min, floor, ceil, abs } = Math;';
  return new Function(`${lib}\n${defs.map((m) => `const ${m[1]} = ${m[2]};`).join('\n')}\n${body}\nreturn { ${names.join(', ')} };`)();
}

test('shader : le GLSL (mzTop, mzBelow, mzLint, mzWin) calcule exactement streetTop, lineBelow, lintelOff, winLevels', () => {
  const G = glslFns(['mzTop', 'mzBelow', 'mzLint', 'mzWin', 'mzGlass']);
  const styOf = (r) => (r > 4.5 ? (r < 5.5 ? 1 : (r < 6.5 || r > 8.5) ? 2 : 4) : r); // fStyle (shader)
  let n = 0;
  for (const [h, sr] of [[20, 0], [20, 1], [12, 2], [8, 1], [16, 3], [11, 4], [9, 6.05], [6.5, 6.05], [3.4, 6.05], [14, 7.05], [12, 5.05], [7, 5.05], [7, 9.1], [3.3, 0], [2.6, 2]]) {
    const he = F.heOf(h, sr), { rdc, fH } = F.layoutOf(he, sr), sty = styOf(sr);
    for (let f = -12; f <= 4; f += 0.013) {
      const T = F.streetTop(f, rdc, fH, he, sr);
      assert.equal(G.mzTop(f, rdc, fH, he, sr), T, `mzTop (h ${h}, style ${sr}, f ${f})`);
      assert.equal(G.mzBelow(T, rdc, fH), F.lineBelow(T, rdc, fH));
      assert.equal(G.mzLint(T, rdc, sr, sty), F.lintelOff(T, rdc, sr));
      for (const drop of [0, 0.4, 1.2, 2.6]) for (const [dl, dh] of [[0, 0], [0.3, 0.6], [-0.2, 0.9], [0.8, 1.9]]) {
        const wLo = f - drop + dl, wHi = f - drop + dh;
        const w = F.winLevels(T, f, f - drop, rdc, fH, sr, wLo, wHi), g = G.mzWin(T, f, f - drop, wLo, wHi, rdc, fH, sr, sty);
        assert.deepEqual(g, [w.y0, w.y1, w.l0, w.l1], `mzWin (h ${h}, style ${sr}, f ${f}, dénivelé ${drop}, fenêtre ${dl}/${dh})`);
        n++;
      }
      for (const [hi, lo] of [[f, f], [f, f - 0.3], [f - 0.2, f - 0.9], [f, f - 3], [f + 0.1, f - 0.5]]) assert.equal(G.mzGlass(T - 1.31, f, hi, lo), F.shopGlassBottom(T - 1.31, f, hi, lo), 'mzGlass');
    }
  }
  assert.ok(n > 10000);
  // le fragment se sert de ces fonctions (et des mêmes règles de boutique, de vitrine et de store que bayPlan)
  const src = F.COMMON + F.FRAG_PARS + F.FRAG_MAIN;
  for (const id of ['sTop = mzTop(gHi, rdc, fH, fHe, fStyleRaw)', 'mzWin(T, f, gLo, wLo, wHi, rdc, fH, fStyleRaw, fStyle)', 'w0 = fGnd(wc - ww), w1 = fGnd(wc), w2 = fGnd(wc + ww)', 'float wc = (bi + 0.5) * bw',
    'mzBelow(T, rdc, fH)', 'T - f < MZ_SHOP_LOW', 'step(T - f, MZ_SHOP_MIN - 1e-4)', 'cmp > 0.5 ? T - 0.45 : T - 1.25, glassTop = cmp > 0.5 ? T - 0.62 : signY0 - 0.06;', 'float gBot = mzGlass(glassTop, f, cHi, cLo)',
    'ck = floor((sx + sw * 0.5) / MZ_SHOP_CELL), cA = clamp(ck * MZ_SHOP_CELL, pil + 0.12, sw - pil - 0.12)', 'fract((sq.x + sw * 0.5) / 1.35)', 'textureLod(uHgt, (xz - uHgtR.xy) * uHgtR.zw, 0.0).rg',
    'max(1.95, (cmp > 0.5 ? T - 0.45 : signY0 - 0.08) - f)', 'float sgnB = fBox(y, signY0, T - 0.52, ah) * (1.0 - cmp)', 'float hasAw = (1.0 - cmp) *',
    'abs(mzTop(gHi, rdc, fH, fHe, fStyleRaw) - rdc) > 1e-3) discard', 'rdc - MZ_AW_LOW - max(gHi, gOut) < MZ_AW_CLEAR) discard', 'step(MZ_AW_CLEAR, T - MZ_AW_LOW - gOut)',
    'fGndN(u0 + sw - ins, MZ_AW_OUT)', 'fGndN(u0 + sw - ins, kO)', 'MZ_LOW_OPEN']) assert.ok(src.includes(id), id);
  assert.ok(F.COMMON.includes(`#define MZ_AW_OUT ${F.AWN_OUT.toFixed(2)}`));
  assert.equal(F.SHOP_CELL, 1.35, 'carreaux de vitrine = pas des meneaux peints');
  for (const [k, d] of [['LOW_MIN', 'LBAY_MIN'], ['SHOP_CELL', 'SHOP_CELL'], ['SHOP_PANEL', 'SHOP_PANEL']]) assert.ok(F.COMMON.includes(`#define MZ_${d} ${F[k].toFixed(2)}`), k);
  for (const id of ['MZ_SHOP_DROP', 'MZ_LOWER', 'MZ_LOW_SHOP', 'MZ_SHOP_CAP', 'MZ_SHOP_CLEAR', 'MZ_LOW_MIN', 'bMode', 'lowLvl']) assert.ok(!src.includes(id), id);
  assert.ok(F.COMMON.includes(`#define MZ_AW_CLEAR ${AWNING_CLEAR.toFixed(3)}`));
  assert.ok(F.COMMON.includes(`#define MZ_STREET_MIN ${STREET_MIN.toFixed(2)}`) && F.COMMON.includes(`#define MZ_STREET_MIN_H ${STREET_MIN_HOUSE.toFixed(2)}`));
});

// façade sur une rue en pente régulière p (sol relatif à la base : g(u) = g0 + p·u le long de la face), lu comme le shader
function slopeBay(p, g0, sw, si, nW) {
  const g = (u) => g0 + p * u, u0 = si * sw, ins = Math.min(F.BAY_INSET, sw * 0.25), gs = [g(u0 + ins), g(u0 + sw * 0.5), g(u0 + sw - ins)];
  const bw = sw / nW, ww = Math.min(0.62, bw * 0.27), win = [];
  for (let k = 0; k < nW; k++) { const c = u0 + (k + 0.5) * bw, v = [g(c - ww), g(c), g(c + ww)]; win.push([Math.min(...v), Math.max(...v)]); }
  const cells = F.shopCells(sw).map(([a, b]) => { const v = [g(u0 + a), g(u0 + (a + b) / 2), g(u0 + b)]; return [Math.min(...v), Math.max(...v)]; });
  return { g, ww, bw, gM: gs[1], gHi: Math.max(...gs), gLo: Math.min(...gs), win, cells };
}

test('bayPlan : soupiraux et baies basses posés sur le sol de LEUR fenêtre (jamais coupés ni enterrés côté amont)', () => {
  let n = 0, cut = 0, dropped = 0;
  for (const [h, s] of [[20, 0], [20, 1], [12, 2], [16, 3], [8, 1], [9, 6.05], [6.5, 6.05], [12, 5.05]]) {
    const he = F.heOf(h, s), { rdc, fH } = F.layoutOf(he, s), house = s > 5.5 && (s < 6.5 || s > 8.5);
    for (const p of [-0.45, -0.3, -0.18, -0.08, 0.08, 0.18, 0.3, 0.45]) for (let g0 = -6; g0 <= 1.5; g0 += 0.11) {
      const sw = house ? 4.2 : 5.4, nW = house ? 1 : 2, B = slopeBay(p, g0, sw, 1, nW);
      const P = F.bayPlan({ ...B, rdc, fH, he, s, sh0: 0.9, sh2: 0.5, nS: 3, si: 1, seed: 0.37, L: 3 * sw });
      if (P.kind !== 'win') continue;
      assert.equal(P.lows.length, nW);
      const y0 = F.winLevels(P.T, B.gHi, B.gLo, rdc, fH, s).y0;
      for (let k = 0; k < nW; k++) {
        const [wLo, wHi] = B.win[k], L = P.lows[k];
        // sol exact sous l'ouverture (soupirail : demi-largeur ≤ 0,42 m) : 0,3 m sous son bas au moins
        if (L) {
          n++;
          const c = 1 * sw + (k + 0.5) * B.bw, lw = L[1] - L[0] > 0.8 ? B.ww : Math.min(0.42, B.ww);
          const gs = Math.max(B.g(c - lw), B.g(c + lw));
          if (gs > L[0] - 0.3 + 1e-9) cut++;
          assert.ok(L[1] - L[0] >= F.LOW_MIN - 1e-9 && L[1] <= y0 - 0.7 + 1e-9, `baie basse ${L} sous l'allège ${y0}`);
          assert.ok(L[0] >= wHi + 0.3 - 1e-9, `baie basse coupée : bas ${L[0].toFixed(2)}, sol ${wHi.toFixed(2)}`);
        } else if (y0 - Math.min(B.gLo, wLo) > F.LOW_OPEN) {
          dropped++; // pas la place : l'allège est à moins de 1,3 m du sol le plus haut sous la fenêtre
          assert.ok(y0 - wHi < 0.7 + 0.3 + F.LOW_MIN + 1e-9, `baie basse supprimée sans raison (allège ${y0.toFixed(2)}, sol ${wHi.toFixed(2)})`);
        }
        // mur plein sous la fenêtre : au plus LOW_OPEN, ou le dénivelé sous la baie + 1,3 m (pente forte, pas de place)
        const bottom = L ? L[0] : y0;
        assert.ok(bottom - wLo <= Math.max(F.LOW_OPEN, 0.3 + (wHi - wLo), 1.3 + (wHi - wLo)) + 1e-9, `mur plein de ${(bottom - wLo).toFixed(2)} m sous la fenêtre`);
      }
      // grille unique : la baie basse « sur la grille » a le même linteau dans toute la travée
      for (const [top, y] of P.win) if (Math.abs(top - P.T) > 1e-9) assert.ok(Math.abs(y - (top - F.lintelOff(top, rdc, s))) < 1e-9);
    }
  }
  assert.equal(cut, 0);
  assert.ok(n > 2000 && dropped < n, `couverture : ${n} baies basses, ${dropped} supprimées`);
  // sol uniforme sous la travée (pas de q.win) : comme avant (baie basse à gLo + 0,3)
  const P = F.bayPlan({ gM: -2, gHi: -2, gLo: -2, rdc: 4.4, fH: 3, he: 20, s: 0, sh0: 0.9, sh2: 0.5, nS: 3, si: 1, seed: 0.37, L: 16.2 });
  assert.ok(Math.abs(P.low[0] - (-2 + 0.3)) < 1e-9);
});

test('bayPlan : vitrine en gradins là où la pente l\'exige, panneau plein ≤ SHOP_PANEL sous chaque carreau, jamais sous le trottoir', () => {
  let n = 0, stepped = 0;
  for (const [h, s] of [[20, 0], [20, 1], [12, 2], [16, 3], [8, 1], [12, 5.05], [7, 5.05]]) {
    const he = F.heOf(h, s), { rdc, fH } = F.layoutOf(he, s);
    for (const sw of [3.6, 5.4, 7.6]) for (const p of [-0.6, -0.45, -0.31, -0.2, -0.1, 0, 0.1, 0.2, 0.31, 0.45, 0.6]) for (let g0 = -5; g0 <= 2; g0 += 0.13) {
      const B = slopeBay(p, g0, sw, 0, 2), P = F.bayPlan({ ...B, rdc, fH, he, s, sh0: 0.1, sh2: 0.7, nS: 1, si: 0, seed: 0.37, L: sw });
      if (!P.shop) continue;
      const cells = F.shopCells(sw);
      assert.equal(P.glassCells.length, cells.length);
      assert.ok(cells[0][0] === 0.46 && Math.abs(cells[cells.length - 1][1] - (sw - 0.46)) < 1e-9);
      for (let k = 0; k < cells.length; k++) {
        n++;
        const [a, b] = cells[k], bot = P.glassCells[k];
        // sol exact sous le carreau (dormant compris pour le premier et le dernier : de 0,34 m du bord)
        const a2 = k === 0 ? 0.34 : a, b2 = k === cells.length - 1 ? sw - 0.34 : b, lo = Math.min(B.g(a2), B.g(b2)), hi = Math.max(B.g(a), B.g(b));
        assert.ok(bot - lo <= F.SHOP_PANEL + Math.abs(p) * 0.12 + 1e-9, `panneau de ${(bot - lo).toFixed(2)} m (pente ${p}, carreau ${k})`);
        assert.ok(bot - hi >= 0.3 - 1e-9, `vitrine à ${(bot - hi).toFixed(2)} m du trottoir`);
        assert.ok(P.glassTop - bot >= 1.2 - 1e-9, `vitrine écrasée : ${(P.glassTop - bot).toFixed(2)} m`);
        if (Math.abs(bot - P.glassCells[0]) > 0.05) stepped++;
        // bas horizontal (celui de la travée) tant que le panneau le permet
        if (P.glassBottom - lo <= F.SHOP_PANEL - Math.abs(p) * 0.12) assert.ok(Math.abs(bot - P.glassBottom) < 1e-9 || bot > P.glassBottom, `gradin inutile (pente ${p}, carreau ${k})`);
      }
      if (Math.abs(p) < 1e-9) for (const bot of P.glassCells) assert.ok(Math.abs(bot - P.glassBottom) < 1e-9, 'sol plat : un seul bas de vitrine');
    }
  }
  assert.ok(n > 5000 && stepped > 1000, `couverture : ${n} carreaux, ${stepped} en gradin`);
  // cas de la rue Drevet (contre-audit : 2,69 m de panneau sous une vitrine de 7,6 m sur 31 % de pente) : ≤ SHOP_PANEL
  const B = slopeBay(-0.31, 0, 7.6, 0, 2), P = F.bayPlan({ ...B, rdc: 4.4, fH: 3.3, he: 17, s: 2, sh0: 0.1, sh2: 0.7, nS: 1, si: 0, seed: 0.37, L: 7.6 });
  assert.ok(P.shop && Math.max(...P.glassCells.map((bot, k) => bot - Math.min(...B.cells[k]))) <= F.SHOP_PANEL + 1e-9);
  assert.ok(P.glassBottom - B.gLo > 2, 'sans gradins, le panneau dépasserait 2 m');
});

test('footing : socle aval ramené vers FOOT_PLINTH ; enfouissement borné par tol au pied des seules faces à ouvertures', () => {
  // dos d'âne : centre (point haut) 3 m au-dessus des deux bouts : descendue jusqu'à lo + FOOT_PLINTH (amont ≤ tol)
  const ridge = (x) => -0.3 * Math.abs(x), f = footing(ridge, 0, 0, 20, 10, 1, 0, undefined, 1.93);
  assert.ok(Math.abs(f.base - (-3 + FOOT_PLINTH)) < 1e-9 && f.hi - f.base <= 1.93 + 1e-9, `base ${f.base}`);
  const H = plane(0.2, 0); // x de −10 à 10 : sol −2 à 2
  // amont trop haut pour descendre : relevée comme avant
  assert.ok(Math.abs(footing(H, 0, 0, 20, 10, 1, 0, undefined, 1.0).base - (2 - 1.0)) < 1e-9);
  // descente sous le centre bornée par FOOT_LOWER au pied des faces à ouvertures (maisons : tol jusqu'à 2,4 m)
  const H2 = (x) => (x < 0 ? 0.4 * x : 0.15 * x), f2 = footing(H2, 0, 0, 20, 10, 1, 0, undefined, 2.4); // sol −4 à 1,5, centre 0
  assert.ok(Math.abs(f2.base - (1.5 - FOOT_LOWER)) < 1e-9 && f2.base < 0, `base ${f2.base}`);
  // seule la face aval (−X, bit 1) a des ouvertures (amont et côtés mitoyens) : seul son pied borne la base par tol,
  // l'amont aveugle l'est par tolAll
  const tol = 0.83, all = footTolBlind(7.3);
  const g = footing(H, 0, 0, 20, 10, 1, 0, undefined, tol, Infinity, 0b0010, all);
  assert.ok(g.base < footing(H, 0, 0, 20, 10, 1, 0, undefined, tol).base - 0.5, 'base abaissée');
  assert.ok(g.hiO - g.base <= tol + 1e-9 && g.hi - g.base <= all + 1e-9, `faces à ouvertures enterrées de ${(g.hiO - g.base).toFixed(2)}, amont de ${(g.hi - g.base).toFixed(2)}`);
  // toutes faces à ouvertures, tolAll > tol : le pied des quatre faces reste borné par tol (seul l'intérieur, sans façade, peut l'être plus)
  for (let k = 0; k < 200; k++) {
    const x = ((k * 37) % 200) - 100, z = ((k * 53) % 200) - 100, w = 6 + (k % 9) * 7, d = 6 + ((k * 5) % 7) * 6, rot = k * 0.37, c = Math.cos(rot), s = Math.sin(rot);
    const a = footing(grid, x, z, w, d, c, s, undefined, 0.83, Infinity, 15, 2.4), b = footing(grid, x, z, w, d, c, s, undefined, 0.83);
    assert.ok(a.base <= Math.max(b.base, a.hiO - 0.83) + 1e-9 && a.hiO - a.base <= 0.83 + 1e-9 && a.hi - a.base <= 2.4 + 1e-9, `faces à ouvertures (${k}) : enterrées de ${(a.hiO - a.base).toFixed(2)}`);
    // faces à ouvertures : sol (pas de 0,25 m) jamais à plus de tol + 2 cm au-dessus de la base ; ailleurs ≤ tolAll
    const m = Math.ceil(Math.max(w, d) / 0.25);
    for (let j = 0; j <= m; j++) for (const [lx, lz] of [[w / 2, -d / 2 + (d * j) / m], [-w / 2, -d / 2 + (d * j) / m], [-w / 2 + (w * j) / m, d / 2], [-w / 2 + (w * j) / m, -d / 2]]) {
      const gg = grid(x + lx * c + lz * s, z - lx * s + lz * c);
      assert.ok(gg - a.base <= 0.83 + 0.02, `pied de façade enterré de ${(gg - a.base).toFixed(2)} m`);
    }
  }
  assert.equal(footTolBlind(30), FOOT_UP); assert.equal(footTolBlind(2), FOOT_TOL); assert.ok(Math.abs(footTolBlind(4) - (4 - FOOT_KEEP)) < 1e-9);
  assert.ok(FOOT_PLINTH <= 2 - 0.05, 'socle aval visé sous 2 m');
});

test('terrasses : store au-dessus du point le plus haut du trottoir sous lui (lambrequin ≥ 2 m)', () => {
  const t = { fx: 0, fz: 0, dx: 1, dz: 0, nx: 0, nz: 1, width: 9, off: 0.11 }, out = 3.2;
  for (const H of [plane(0.1, 0), plane(-0.12, 0.05), plane(0, -0.08), grid, plane(0, 0, 2)]) {
    const y = awningY(H, t, out);
    assert.ok(y >= H(0, 0) + t.off - 1e-9, 'jamais sous le pied de façade');
    for (let s = -t.width / 2; s <= t.width / 2 + 1e-9; s += 0.25) for (let d = 0.05; d <= 0.05 + out + 1e-9; d += 0.25) {
      const g = H(t.dx * s - t.nx * d, t.dz * s - t.nz * d) + t.off;
      assert.ok(y + AWN_EDGE - g >= 2.0 + 0.11 - 0.06, `lambrequin à ${(y + AWN_EDGE - g).toFixed(2)} m (s ${s}, d ${d})`);
    }
  }
  assert.ok(Math.abs(awningY(plane(0, 0, 2), t, out) - 2.11) < 1e-9); // plat : inchangé
});

test('furnitureFit : plan moyen exact sur un plan incliné, résidu sur une rupture de pente', () => {
  for (const yaw of [0, 0.7, Math.PI / 2, 2.5]) {
    const H = plane(0.08, -0.05, 12), f = furnitureFit(H, 4, -9, yaw, 1.5, 2.7);
    assert.ok(f.res < 1e-9, `résidu ${f.res}`);
    assert.ok(Math.abs(f.y0 - H(4, -9)) < 1e-9);
    // les 4 coins du plan d'assise (repère de Geo.at : X local = (cos, −sin), Z local = (sin, cos)) sont sur le sol
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    for (const [lx, lz] of [[-1.5, -2.7], [1.5, -2.7], [1.5, 2.7], [-1.5, 2.7]]) {
      const x = 4 + lx * cs + lz * sn, z = -9 - lx * sn + lz * cs;
      assert.ok(Math.abs(f.y0 + f.kx * lx + f.kz * lz - H(x, z)) < 1e-9);
    }
  }
  const kink = furnitureFit((x) => (x > 0 ? 0.3 * x : 0), 0, 0, 0, 1.5, 2.7);
  assert.ok(kink.res > FURN_TOL - 0.05, `rupture de pente non détectée (${kink.res})`);
  const flat = furnitureFit(plane(0, 0, 2), 0, 0, 1, 0.95, 0.25);
  assert.equal(flat.kx, 0); assert.equal(flat.kz, 0); assert.equal(flat.hi - flat.lo, 0);
});

test('Geo : le cisaillement pose les pieds sur la pente, montants verticaux, normales unitaires', () => {
  const g = new Geo(), H = plane(0.1, 0.05), yaw = 0.6, f = furnitureFit(H, 3, 2, yaw, 1.5, 2.7);
  g.at(3, f.y0, 2, yaw, f.kx, f.kz);
  g.box(1.4, 0.5, 2.6, 0.1, 1, 0.1, [0, 0, 0]); // montant d'angle : 1 m de haut, pied à y = 0 local
  const p = g.p, n = g.n;
  let minY = Infinity, xs = new Set();
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    if (y < minY) minY = y;
    xs.add(`${x.toFixed(4)},${z.toFixed(4)}`);
    // chaque sommet du pied (bas du montant) est à moins de 2 cm du sol
    if (Math.abs(y - H(x, z)) < 0.5) assert.ok(Math.abs(y - H(x, z)) < 0.02, `pied à ${(y - H(x, z)).toFixed(3)} m du sol`);
  }
  assert.ok(xs.size <= 4, 'montant vertical : 4 arêtes, mêmes (x, z) en haut et en bas');
  for (let i = 0; i < n.length; i += 3) assert.ok(Math.abs(Math.hypot(n[i], n[i + 1], n[i + 2]) - 1) < 1e-6);
  // sans cisaillement (appel par défaut) : rien ne change par rapport à l'ancien comportement
  const h = new Geo(); h.at(0, 1, 0, 0); h.box(0, 0.5, 0, 1, 1, 1, [0, 0, 0]);
  assert.equal(Math.min(...h.p.filter((_, i) => i % 3 === 1)), 1);
  assert.equal(h.kx, 0); assert.equal(h.kz, 0);
});
