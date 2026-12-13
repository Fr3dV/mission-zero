// Tests purs de l'assise sur le relief : bâtiments (footing, buildings.js), travées de rez-de-chaussée (bayMode,
// facade.js), mobilier (furnitureFit et cisaillement de Geo, props.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
// buildings.js / props.js importent '@shared/terrain.js' (carte d'import du navigateur) : même correspondance pour Node
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { if (s.startsWith('@shared/')) return n(${JSON.stringify(pathToFileURL(ROOT).href)} + 'shared/' + s.slice(8), c); return n(s, c); }`));
const { footing, FOOT_TOL, FOOT_TOL_TALL, FOOT_PLINTH_T, footTol, footPlinth } = await import('./buildings.js');
const F = await import('./facade.js');
const { bayMode, bayLayout, SHOP_DROP, LOWER_LEVEL, LOW_MIN, LOW_MIN_HOUSE, LOW_SHOP, LOW_AWNING, SHOP_CAP, SHOP_CLEAR, AWNING_CLEAR } = F;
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

test('footing : rez-de-chaussée enterré d\'au plus la tolérance côté amont, aucun vide sous les murs', () => {
  const cases = [[plane(0.12, 0, 35), 40, 12], [plane(0.05, -0.08), 25, 60], [bowl, 20, 20], [plane(0, 0, 3), 15, 15], [plane(0.3, 0.1), 8, 8]];
  for (const tol of [FOOT_TOL, FOOT_TOL_TALL]) for (const [H, w, d] of cases) for (const rot of [0, 0.4, Math.PI / 2, 2.2]) {
    const c = Math.cos(rot), s = Math.sin(rot), f = footing(H, 7, -3, w, d, c, s, undefined, tol), r = groundRange(H, 7, -3, w, d, c, s);
    assert.ok(r.hi - f.base <= tol + 0.02, `enterré de ${(r.hi - f.base).toFixed(2)} m (${w}×${d}, rot ${rot}, tol ${tol})`);
    assert.ok(f.base <= f.hi + 1e-6 && f.base >= f.lo - 1e-6, 'base dans la plage du sol');
    assert.ok(f.base >= H(7, -3) - 1e-9, 'jamais sous le sol au centre (assise d\'avant le relief)');
    assert.ok(f.bottom <= r.lo - 0.5, `vide sous le socle : bas ${f.bottom.toFixed(2)}, sol ${r.lo.toFixed(2)}`); // murs ≥ 0,5 m sous le point bas réel
  }
  // grille de relief (pentes jusqu'à ~18 %) : l'échantillonnage (pas ≤ 5 m) peut manquer une crête entre deux points ; l'écart reste faible
  // (en jeu, mesuré en échantillonnage dense sur tous les bâtiments de Paris et Toulouse : voir l'audit r2-vbat)
  let worst = 0;
  for (let k = 0; k < 400; k++) {
    const x = ((k * 37) % 200) - 100, z = ((k * 53) % 200) - 100, w = 6 + (k % 9) * 7, d = 6 + ((k * 5) % 7) * 6, rot = k * 0.37;
    const c = Math.cos(rot), s = Math.sin(rot), f = footing(grid, x, z, w, d, c, s), r = groundRange(grid, x, z, w, d, c, s);
    worst = Math.max(worst, r.hi - f.base);
    assert.ok(f.base <= f.hi + 1e-6 && f.base >= f.lo - 1e-6, 'base dans la plage du sol');
    assert.ok(f.bottom <= r.lo, `vide sous le socle : bas ${f.bottom.toFixed(2)}, sol ${r.lo.toFixed(2)}`);
  }
  assert.ok(worst <= FOOT_TOL + 0.25, `grille : enterré de ${worst.toFixed(2)} m`);
  // terrain plat : base = sol, rien d'enterré, pas de drapeau de pente
  const f = footing(plane(0, 0, 3), 0, 0, 20, 10, 1, 0);
  assert.equal(f.base, 3); assert.equal(f.bottom, 2); assert.equal(f.sloped, false);
  // pente faible (amont à moins de tol au-dessus du centre) : la base reste au centre, comme avant le relief
  const g = footing(plane(0.02, 0, 5), 0, 0, 20, 10, 1, 0); // sol de 4,8 à 5,2
  assert.equal(g.base, 5); assert.equal(g.sloped, true);
  // pente forte : la base ne monte que de ce qu'il faut (amont enterré de tol exactement), pas jusqu'au point haut
  const t = footing(plane(0.1, 0), 0, 0, 20, 10, 1, 0, undefined, FOOT_TOL_TALL); // sol de −1 à 1
  assert.ok(Math.abs(t.base - (1 - FOOT_TOL_TALL)) < 1e-9, `base ${t.base}`);
});

test('footTol : tolérance selon le rez-de-chaussée dessiné (immeubles 4,4 m, maisons et petits bâtiments)', () => {
  assert.equal(footTol(4.4), FOOT_TOL_TALL); assert.equal(footTol(3.3), FOOT_TOL); assert.equal(footTol(2.9), FOOT_TOL);
  assert.ok(FOOT_TOL_TALL < 1, 'au plus 1 m d\'enfouissement amont (critère : ≤ 100 bâtiments au-delà de 1 m)');
  // le miroir JS de mzLayout / mzRoof : immeuble parisien de 20 m → rez-de-chaussée de 4,4 m ; maison toulousaine → 2,9 m
  assert.equal(F.rdcOf(20, 1), 4.4); assert.equal(F.rdcOf(8, 1), 3.3); assert.equal(F.rdcOf(9, 6.05), 2.9); assert.equal(F.rdcOf(12, 5.05), 4.4);
  // porte d'un immeuble sur le trottoir amont le plus haut : encore ≥ 2,1 m sous l'entablement (rdc − 0,35)
  assert.ok(4.4 - 0.35 - (FOOT_TOL_TALL + 0.1) >= 2.1);
});

test('footing : socle plafonné (styles ≥ 5) — ni enfouissement ni socle au-delà de l\'assise au centre', () => {
  assert.equal(footPlinth(1), Infinity); assert.equal(footPlinth(0), Infinity); assert.equal(footPlinth(5.05), FOOT_PLINTH_T); assert.equal(footPlinth(6.1), FOOT_PLINTH_T);
  const head = (H, x, z, w, d, c, s) => { const r = groundRange(H, x, z, w, d, c, s), gc = H(x, z); return { bur: r.hi - gc, pl: gc - r.lo }; };
  let changed = 0;
  for (let k = 0; k < 300; k++) {
    const x = ((k * 37) % 200) - 100, z = ((k * 53) % 200) - 100, w = 6 + (k % 9) * 7, d = 6 + ((k * 5) % 7) * 6, rot = k * 0.37, c = Math.cos(rot), s = Math.sin(rot);
    const H = (k % 3) ? grid : plane(0.04 + 0.02 * (k % 5), 0.01 * (k % 4));
    for (const tol of [FOOT_TOL, FOOT_TOL_TALL]) {
      const f = footing(H, x, z, w, d, c, s, undefined, tol, FOOT_PLINTH_T), r = groundRange(H, x, z, w, d, c, s), h0 = head(H, x, z, w, d, c, s);
      const bur = r.hi - f.base, pl = f.base - r.lo;
      assert.ok(bur <= h0.bur + 1e-9, `enfouissement accru : ${bur.toFixed(2)} > ${h0.bur.toFixed(2)}`);
      assert.ok(pl <= Math.max(h0.pl, FOOT_PLINTH_T) + 0.25, `socle accru au-delà du seuil : ${pl.toFixed(2)} (centre ${h0.pl.toFixed(2)})`);
      if (f.base > H(x, z) + 1e-6) changed++;
    }
  }
  assert.ok(changed > 20, 'le relèvement agit encore (enfouissement réduit) sous le seuil de socle');
  assert.ok(FOOT_PLINTH_T < 2, 'socles de plus de 2 m : pas plus qu\'avec l\'assise au centre');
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

test('bayMode : travée au sol, soubassement traité, niveau bas', () => {
  assert.equal(bayMode(0), 0); assert.equal(bayMode(-0.3), 0); assert.equal(bayMode(-SHOP_DROP + 0.01), 0);
  assert.equal(bayMode(-SHOP_DROP - 0.01), 1); assert.equal(bayMode(-LOWER_LEVEL + 0.01), 1);
  assert.equal(bayMode(-LOWER_LEVEL - 0.01), 2); assert.equal(bayMode(-8), 2);
  assert.ok(SHOP_DROP <= 1.2 && SHOP_DROP < LOWER_LEVEL);
});

test('bayLayout : niveau de rue ni écrasé ni étiré, étages bas alignés sur toute la façade', () => {
  for (const [fH, sr] of [[3.05, 1], [2.9, 0], [3.4, 3], [2.8, 6.05], [2.8, 7.05]]) {
    const house = sr > 5.5, fl = F.lowStorey(fH);
    for (let D = LOWER_LEVEL + 0.001; D < 25; D += 0.05) {
      const b = bayLayout(-D, fH, sr);
      assert.equal(b.mode, 2);
      // le niveau de rue occupe [LOW_MIN, LOW_MIN + un étage) ; les étages bas font exactement fl (lignes communes à la façade)
      assert.ok(b.ls >= (house ? LOW_MIN_HOUSE : LOW_MIN) - 1e-9 && b.ls < (house ? LOW_MIN_HOUSE : LOW_MIN) + fl + 1e-9, `niveau de rue ${b.ls} (D ${D})`);
      assert.ok(Math.abs(b.ls + b.k * b.fl - D) < 1e-9 && b.fl === fl);
      if (b.shop) {
        assert.ok(!house && b.ls >= LOW_SHOP);
        assert.ok(b.shopTop <= SHOP_CAP + 1e-9 && b.shopTop >= LOW_SHOP, `devanture ${b.shopTop}`);   // jamais étirée (≤ 4,6 m)
        assert.ok(b.shopTop - 1.25 >= 2.3, 'hauteur libre sous l\'enseigne ≥ 2,3 m (porte de 2,25 m)');  // jamais écrasée
        if (b.awning) assert.ok(b.shopTop >= LOW_AWNING && b.shopTop - 1.25 - 0.75 >= 2.3 - 1e-9, 'store au-dessus de 2,3 m');
      } else assert.ok(house || b.ls < LOW_SHOP);
    }
  }
  // grand dénivelé : plusieurs étages bas, jamais un seul niveau de 8-16 m
  const deep = bayLayout(-16.4, 3.0, 7.05); assert.ok(deep.k >= 4 && deep.ls < 6, JSON.stringify(deep));
  // mode 0 côté amont : pas de store au-dessus d'un trottoir montant, pas de devanture sous 1,9 m de hauteur libre
  // (bord bas du store en volume : rdc − 1,9 au-dessus de la base)
  for (let g = 0.01; g < 1; g += 0.01) for (const rdc of [3.3, 4.4]) { const b = bayLayout(g, 3, 1, rdc); if (b.awning) assert.ok(rdc - 1.9 - g >= AWNING_CLEAR - 1e-9); if (b.shop) assert.ok(rdc - 1.25 - g >= SHOP_CLEAR - 1e-9); }
  assert.equal(bayLayout(0.5, 3, 1, 4.4).awning, false);
  assert.equal(bayLayout(0.2, 3, 1, 4.4).awning, true);
  assert.equal(bayLayout(0.1, 3, 5.05, 3.3).awning, false); // petit bâtiment : pas de store au-dessus d'un trottoir montant
  assert.equal(bayLayout(0.5, 3, 5.05, 3.3).shop, false); // 3,3 − 1,25 − 0,5 < SHOP_CLEAR
  assert.equal(bayLayout(0.9, 3, 1, 4.4).shop, true);
  assert.ok(4.4 - 1.25 - (FOOT_TOL_TALL + 0.1) >= SHOP_CLEAR);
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
