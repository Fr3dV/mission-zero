// Drapage de la voirie sur le relief en grille (createDrape, streets.js), sans navigateur.
// Contrôle l'écart exact d'une facette plane contre le relief bilinéaire par échantillonnage dense, et les découpes.
// node --test client/src/world/drape.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    if (spec.startsWith('@shared/')) return next(new URL('../../../shared/' + spec.slice(8), ${JSON.stringify(import.meta.url)}).href, ctx);
    return next(spec, ctx);
  }`));
const { createDrape, TOL_DRAPE, TOL_DRAPE_DN, TOL_DN, TOL_TIGHT } = await import('./streets.js');

// Grille synthétique (même format que les fichiers terrain) : relief vallonné pseudo-aléatoire, pentes jusqu'à ~15 %
// (butte Montmartre) avec des plis de 1 m d'une maille à l'autre.
function grid(seed = 7, flat = false, noise = 10, amp = 80) {
  const nx = 24, nz = 24, data = new Array(nx * nz);
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) data[j * nx + i] = flat ? 120 : Math.round(400 + amp * Math.sin(i * 0.45) * Math.cos(j * 0.35) + noise * rnd());
  const g = { x0: -360, z0: -360, cell: 30, nx, nz, scale: 0.1, data };
  // relief bilinéaire exact (copie de shared/terrain.js gridHeight)
  const h = (x, z) => {
    let fx = (x - g.x0) / g.cell, fz = (z - g.z0) / g.cell;
    fx = Math.min(Math.max(fx, 0), nx - 1.001); fz = Math.min(Math.max(fz, 0), nz - 1.001);
    const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, i = iz * nx + ix;
    const a = data[i] + (data[i + 1] - data[i]) * tx, b = data[i + nx] + (data[i + nx + 1] - data[i + nx]) * tx;
    return (a + (b - a) * tz) * g.scale;
  };
  return { g, h };
}
// écart (haut, bas) d'un triangle plan par échantillonnage dense
function brute(h, T, n = 160) {
  let up = 0, dn = 0;
  const H = T.map(([x, z]) => h(x, z));
  for (let i = 0; i <= n; i++) for (let j = 0; i + j <= n; j++) {
    const a = i / n, b = j / n, c = 1 - a - b;
    const x = T[0][0] * c + T[1][0] * a + T[2][0] * b, z = T[0][1] * c + T[1][1] * a + T[2][1] * b;
    const e = H[0] * c + H[1] * a + H[2] * b - h(x, z);
    if (e > up) up = e; if (e < dn) dn = e;
  }
  return { up, dn };
}

test('sans grille : pas de drapage (repli historique)', () => {
  assert.equal(createDrape(null, () => 0), null);
});

test('écart exact d\'un triangle = échantillonnage dense (bornes atteintes, jamais dépassées)', () => {
  const { g, h } = grid();
  const D = createDrape(g, h);
  let s = 3;
  const rnd = () => ((s = (s * 69069 + 1) >>> 0) / 4294967296);
  for (let t = 0; t < 300; t++) {
    const cx = -250 + 500 * rnd(), cz = -250 + 500 * rnd(), L = 2 + 70 * rnd();
    const T = [0, 1, 2].map(() => [cx + L * (rnd() - 0.5), cz + L * (rnd() - 0.5)]);
    D.st.w = 1;
    const e = D.tri(T[0][0], T[0][1], h(...T[0]), T[1][0], T[1][1], h(...T[1]), T[2][0], T[2][1], h(...T[2]));
    const b = brute(h, T);
    // l'échantillonnage ne peut que sous-estimer : exact ≥ brute, et l'écart reste dans la résolution d'échantillonnage
    assert.ok(D.st.up >= b.up - 1e-9 && D.st.dn <= b.dn + 1e-9, `t${t} exact ${D.st.up}/${D.st.dn} < brute ${b.up}/${b.dn}`);
    assert.ok(D.st.up - b.up < 5e-3 + 0.01 * b.up && b.dn - D.st.dn < 5e-3 + 0.01 * -b.dn, `t${t} exact ${D.st.up}/${D.st.dn} vs brute ${b.up}/${b.dn}`);
    assert.ok(Math.abs(e - Math.max(D.st.up, -D.st.dn)) < 1e-12);
  }
});

test('quad : la diagonale retenue a un écart ≤ l\'autre', () => {
  const { g, h } = grid(11);
  const D = createDrape(g, h);
  const P = [[-40, -10], [-40, 12], [25, 14], [25, -8]];
  D.st.w = 1;
  const e = D.quad(...P.flatMap(([x, z]) => [x, z, h(x, z)]));
  const eAC = Math.max(...[[0, 1, 2], [0, 2, 3]].map((ix) => { const b = brute(h, ix.map((k) => P[k])); return Math.max(b.up, -b.dn); }));
  const eBD = Math.max(...[[0, 1, 3], [1, 2, 3]].map((ix) => { const b = brute(h, ix.map((k) => P[k])); return Math.max(b.up, -b.dn); }));
  assert.ok(e <= Math.min(eAC, eBD) + 5e-3, `quad ${e} AC ${eAC} BD ${eBD}`);
  if (Math.abs(eAC - eBD) > 0.01) assert.equal(D.st.diag, eBD < eAC ? 1 : 0);
});

// route droite synthétique : axe de (ax, az) à (bx, bz), normale unitaire ; morceaux linéaires pour DRP.plan (un
// sommet intermédiaire au tiers : cadre d'onglet identique de part et d'autre, route droite)
function road(ax, az, bx, bz) {
  const L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L;
  const fr = (s) => [ax + ux * s, az + uz * s, -uz, ux];
  const segs = [0, L / 3, ...fr(0), ...fr(L / 3), L / 3, L, ...fr(L / 3), ...fr(L)];
  return { L, segs, p: (s, o) => { const [x, z, nx, nz] = fr(s); return [x + nx * o, z + nz * o]; } };
}
const lines = (o0, o1) => (k) => Float64Array.from({ length: k + 1 }, (_, j) => o0 + ((o1 - o0) * j) / k);
/** Écart exact (brute) de chaque quad du plan, avec la diagonale retenue. */
function worstOf(h, R, P, s0 = -Infinity, s1 = Infinity) {
  const { K, dg, OFF } = P, G = OFF.length - 1;
  let up = 0, dn = 0;
  for (let i = 0; i + 1 < K.length; i++) {
    if (K[i + 1] <= s0 || K[i] >= s1) continue;
    for (let g = 0; g < G; g++) {
      const A = R.p(K[i], OFF[g]), Bq = R.p(K[i], OFF[g + 1]), C = R.p(K[i + 1], OFF[g + 1]), Dq = R.p(K[i + 1], OFF[g]);
      const tris = dg[i * G + g] ? [[A, Bq, Dq], [Bq, C, Dq]] : [[A, Bq, C], [A, C, Dq]];
      for (const T of tris) { const b = brute(h, T, 60); if (b.up > up) up = b.up; if (b.dn < dn) dn = b.dn; }
    }
  }
  return { up, dn };
}

/** Pire écart (brute) des arêtes en travers du plan (cordes entre lignes voisines aux coupes) : plancher sans coupe en long. */
function latOf(h, R, P) {
  const { K, OFF } = P; let e = 0;
  for (const s of K) for (let g = 0; g + 1 < OFF.length; g++) {
    const A = R.p(s, OFF[g]), Bq = R.p(s, OFF[g + 1]), ha = h(...A), hb = h(...Bq);
    for (let t = 0; t <= 200; t++) { const u = t / 200, d = ha + (hb - ha) * u - h(A[0] + (Bq[0] - A[0]) * u, A[1] + (Bq[1] - A[1]) * u); e = Math.max(e, d, -d * TOL_DRAPE / TOL_DN[0]); }
  }
  return e;
}
test('plan de bande : chaque quad (diagonale retenue) tient la tolérance haute et basse', () => {
  const { g, h } = grid(5);
  const D = createDrape(g, h);
  for (const [ax, az, bx, bz, hw] of [[-300, -200, 280, 150, 6], [-100, 300, 120, -310, 6], [-320, 10, 320, 40, 13.5]]) {
    const R = road(ax, az, bx, bz);
    const P = D.plan(R.segs, lines(-hw, hw), 1, 8, TOL_DRAPE, TOL_DRAPE / TOL_DN[0], null);
    for (let i = 1; i < P.K.length; i++) assert.ok(P.K[i] > P.K[i - 1]);
    assert.equal(P.K[0], 0); assert.ok(Math.abs(P.K[P.K.length - 1] - R.L) < 1e-9);
    // sommet de la polyligne : toujours une coupe
    assert.ok(P.K.some((s) => Math.abs(s - R.L / 3) < 1e-9));
    const w = worstOf(h, R, P), lat = P.k < 8 ? P.lat : latOf(h, R, P);
    // haut ≤ TOL_DRAPE, bas ≤ TOL_DN (piétonne pavée), sauf l'écart en travers seul (plafond de parts : 8)
    if (P.k < 8) assert.ok(lat <= TOL_DRAPE + 1e-9, `travers ${lat} avec k ${P.k} < 8`);
    assert.ok(w.up <= TOL_DRAPE + 1e-4 || lat > TOL_DRAPE, `haut ${w.up} (k ${P.k}, travers ${lat})`);
    assert.ok(-w.dn <= TOL_DN[0] + 1e-4 || lat > TOL_DRAPE, `bas ${w.dn} (k ${P.k}, travers ${lat})`);
    // la découpe reste économe : bien moins d'une coupe par mètre
    assert.ok(P.K.length < R.L / 4, `${P.K.length} coupes pour ${R.L} m`);
  }
});

test('plan : tolérance serrée sur une plage (écart ≤ TOL_TIGHT, en long et diagonales, dans la plage)', () => {
  const { g, h } = grid(9);
  const D = createDrape(g, h);
  const R = road(-250, -120, 260, 90);
  const P = D.plan(R.segs, lines(-3, 3), 1, 8, TOL_DRAPE, TOL_DRAPE / TOL_DRAPE_DN, (a, b) => b > 100 && a < 160);
  // l'écart en travers ne dépend pas des coupes en long : seule la part en long est serrée
  let worst = 0;
  for (let i = 0; i + 1 < P.K.length; i++) {
    if (!(P.K[i + 1] > 100 && P.K[i] < 160)) continue;
    const w = worstOf(h, R, P, P.K[i], P.K[i + 1]); worst = Math.max(worst, w.up, -w.dn);
  }
  assert.ok(worst <= Math.max(TOL_TIGHT, P.lat) + 1e-3, `plage serrée : écart ${worst} (travers ${P.lat})`);
});

test('plan : relief plat, aucune coupe hors sommets, une seule part en travers', () => {
  const { g, h } = grid(1, true);
  const D = createDrape(g, h);
  const R = road(-300, -300, 300, 280);
  const P = D.plan(R.segs, lines(-8, 8), 1, 8, TOL_DRAPE, 1, null);
  assert.equal(P.k, 1);
  assert.deepEqual(P.K.map((v) => +v.toFixed(6)), [0, +(R.L / 3).toFixed(6), +R.L.toFixed(6)]);
});

test('disque polaire (place pavée, îlot) : chaque secteur tient la tolérance', () => {
  // relief de place (dôme doux, ~2 % de pente) ; sur 5 à 12 % de pente, même la grille polaire la plus fine (128 x 24)
  // ne tient pas 2,5 cm sur 110 m de rayon (plis bilinéaires de 5 % d'une maille à l'autre)
  const { g, h } = grid(13, false, 0, 15);
  const D = createDrape(g, h);
  for (const [R, tol] of [[110, TOL_DRAPE], [47, TOL_DRAPE], [40, TOL_TIGHT]]) {
    const r = D.disc(10, -20, R, 64, tol);
    assert.ok(r && r.N >= 64 && r.nr >= 1);
    assert.ok(r.N * r.nr < 128 * 24, `disque R=${R} tol ${tol} : repli sur la grille la plus fine`);
    // revérifie la grille polaire rendue (rayon intérieur : triangles depuis le centre)
    const px = (rr, i) => 10 + Math.cos((i / r.N) * Math.PI * 2) * rr, pz = (rr, i) => -20 + Math.sin((i / r.N) * Math.PI * 2) * rr;
    let worst = 0;
    for (let j = 0; j < r.nr; j++) for (let i = 0; i < r.N; i++) {
      const r0 = (R * j) / r.nr, r1 = (R * (j + 1)) / r.nr;
      const A = [px(r1, i), pz(r1, i)], Bq = [px(r1, i + 1), pz(r1, i + 1)];
      const tris = j === 0 ? [[[10, -20], A, Bq]] : (() => { const Dq = [px(r0, i), pz(r0, i)], Q = [px(r0, i + 1), pz(r0, i + 1)]; return r.diag[j * r.N + i] ? [[Dq, A, Q], [A, Bq, Q]] : [[Dq, A, Bq], [Dq, Bq, Q]]; })();
      for (const T of tris) { const b = brute(h, T, 40); worst = Math.max(worst, b.up, -b.dn); }
    }
    // dernier recours (combinaison la plus fine) : pas de garantie, mais le relief synthétique reste dans la tolérance
    assert.ok(worst <= tol + 1e-3, `disque R=${R} : écart ${worst} > ${tol} (N ${r.N}, nr ${r.nr})`);
  }
});
