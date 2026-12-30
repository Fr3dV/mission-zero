// Outils de coiffure : nappes modelées par un filet de contrôle, mèches en feuille, boucles, queues et tresses.
// Repère « cheveux » : [x, s, z] — une direction (x, z) autour de la tête et s (1 sommet, 0 centre du crâne, négatif dessous, −10 par
// mètre) ; tout point est projeté sur le crâne puis décollé d'une épaisseur. Aucune pièce ne converge au sommet : pas d'étoile.
// Les formes ne dépendent pas de la morphologie (le crâne est commun) : hair.js les met en cache.
import { MeshBuilder, smooth, lerp } from './mesh.js';
import { BONE, TILE, COL, REF } from './rig.js';
import { rng } from './atlas-kit.js';
import { grainV, CURL_V } from './head.js';
import { CY, CZ, AX, AY, AF, AB, DEG, crown, lower, sOf, REF_TAB, skullNormal } from './skull.js';

const { CH, HD } = BONE;
export const headSkin = (x, y, z, S) => { S.b0 = HD; S.b1 = CH; S.w0 = smooth(1.4, 1.54, y); };
/** Point du crâne à `deg` degrés du nez (positif : +X), hauteur y, épaisseur th (mm). */
export function at(deg, y, th = 0) { const a = deg * DEG, s = sOf(y), h = s > 0 ? Math.sqrt(1 - s * s) : 1; return [Math.sin(a) * h, s, -Math.cos(a) * h, th]; }

// tombé des cheveux longs : ils quittent la nuque et passent derrière les épaules — y, demi-largeur, derrière, devant (z)
const DRAPE = [[1.675, 0.0755, 0.106, -0.092], [1.63, 0.077, 0.108, -0.08], [1.58, 0.081, 0.113, -0.072], [1.53, 0.089, 0.123, -0.07], [1.49, 0.1, 0.134, -0.072], [1.45, 0.112, 0.144, -0.084], [1.4, 0.118, 0.15, -0.098], [1.3, 0.12, 0.152, -0.105], [1.2, 0.12, 0.152, -0.108]];
function drape(hx, hz, y, out) {
  let i = 0; while (i < DRAPE.length - 2 && DRAPE[i + 1][0] > y) i++;
  const a = DRAPE[i], b = DRAPE[i + 1], t = Math.min(1, Math.max(0, (y - a[0]) / (b[0] - a[0]))), e = t * t * (3 - 2 * t);
  const rx = lerp(a[1], b[1], e), zb = lerp(a[2], b[2], e), zf = lerp(a[3], b[3], e), q = 1 + 0.12 * hx * hx * hz * hz;
  out[0] = hx * rx * q; out[1] = y; out[2] = CZ + hz * q * (hz < 0 ? CZ - zf : zb - CZ);
}

export class HairKit {
  /** o : { q niveau de détail, seed, mir (−1 : coiffure en miroir), hatY (cheveux écrasés au-dessus), helmet } */
  constructor(o) {
    this.mb = new MeshBuilder(); this.q = o.q; this.rnd = rng(o.seed || 7); this.mir = o.mir || 1; this.hatY = o.hatY || 0; this.helmet = !!o.helmet; this.bulk = o.bulk || 0; this.short = o.short || 1; // bulk : épaisseur du vêtement sous les cheveux ; short : cheveux raccourcis par un sac à dos
    if (!o.q && this.bulk) this.bulk += 0.008; /* de loin, les facettes coupent les courbes : plus d'écart avec la capuche */ this.hang = false; this.P = [0, 0, 0]; this.N = [0, 0, 0]; this.tile = TILE.HAIR; this.col = COL.HAIR;
    this.cover = null; // ligne d'implantation [deg, y] : sous les cheveux, le crâne n'est pas construit
    this.top = 0.01;   // épaisseur au sommet (casque audio)
    this.round = 0.45; // adoucissement des facettes (seal) ; moins pour les boucles, dont le relief doit se lire
  }
  /** Projette (x, s, z) à l'épaisseur th (mm) : P et N. */
  surf(x, s, z, th) {
    const { P, N } = this; let hx, hz, y;
    if (s > 0) {
      const l = 1 / Math.hypot(x, s, z); x *= l; s *= l; z *= l;
      const h = Math.hypot(x, z); if (h < 1e-5) { hx = 0; hz = 1; } else { hx = x / h; hz = z / h; }
      crown(hx, hz, s, P); y = P[1];
      N[0] = x / AX; N[1] = s / AY; N[2] = z / (z < 0 ? AF : AB);
    } else {
      const h = Math.hypot(x, z) || 1; hx = x / h; hz = z / h; y = CY + s * 0.1;
      if (this.hang) { drape(hx, hz, y, P); const k = this.bulk * smooth(1.61, 1.5, y); if (k) { P[0] += hx * k * 0.35; P[2] += hz * k * (hz > 0 ? 1 : 0.4); } } else lower(REF_TAB, hx, hz, Math.max(1.53, y), P);
      P[1] = y; N[0] = hx / AX; N[1] = this.hang ? 0 : -5 * smooth(1.66, 1.61, y); N[2] = hz / 0.1;
    }
    const n = 1 / Math.hypot(N[0], N[1], N[2]); N[0] *= n; N[1] *= n; N[2] *= n;
    let t = th * 0.001; if (!this.q && t < 0.0034) t = 0.0034; // de loin, les larges facettes rentrent sous le crâne : la racine garde de l'épaisseur
    if (this.hatY) t = Math.min(t, lerp(this.q || !this.hang ? 0.0035 : -0.006, 0.03, smooth(this.hatY - (this.q ? 0.012 : 0.02), this.hatY - 0.06, y)));
    if (this.helmet) t = Math.min(t, lerp(0.0075, 0.016, smooth(1.64, 1.6, y)));
    P[0] += N[0] * t; P[1] += N[1] * t; P[2] += N[2] * t;
    P[0] *= this.mir; N[0] *= this.mir;
    return P;
  }
  vert(u, v, tone, col = this.col, skin = this.hang ? headSkin : HDONLY) {
    const { P, N, mb } = this; mb.tone = tone;
    if (this.helmet && P[1] > 1.664) { // tout sommet, relief compris, reste sous la coque (uniform.js, vehicles/firefighter.js)
      const S = REF.skull, dy = P[1] - S.y, dz = P[2] - S.z, r = Math.hypot(P[0], dy, dz), m = S.r - 0.0058; if (r > m) { const k = m / r; P[0] *= k; P[1] = S.y + dy * k; P[2] = S.z + dz * k; }
    }
    mb.vert(P[0], P[1], P[2], this.tile, u, this.tile === TILE.HAIRC ? v * (CURL_V - 0.01) : v, skin, col); mb.tone = 1;
    (this.nn ||= []).push(N[0], N[1], N[2]);
  }
  /** Calotte continue autour de la tête : rows = [y(deg), épaisseur(deg, i), v, couleur, teinte] de bas en haut, le dernier au sommet. */
  shell(rows, nu, wrap = 1) {
    const base = this.mb.count, list = Array.isArray(nu) ? nu : null; if (list) nu = list.length - 1; // nu : nombre de colonnes, ou leurs angles (0 → 360, symétriques)
    for (const [fy, ft, v, col, tone] of rows) for (let i = 0; i <= nu; i++) { const d = list ? list[i] - 360 * (list[i] > 180) : i / nu * 360 - 180, a = at(d, fy(d), 0); this.surf(a[0], a[1], a[2], ft(d, i % nu)); const w = i / nu * wrap % 2; this.vert(wrap > 1 ? (w > 1 ? 2 - w : w) : i / nu, v, tone ?? 1, col); }
    this.seal(base, nu + 1, rows.length);
  }
  /**
   * Cheveux ras : voile posé sur le crâne, teinté peu à peu et grené (moitié haute de la tuile BROW). rows = [y(deg), épaisseur(deg), densité 0..1, couleur],
   * du bord vers le plein ; angles croissants. Aux bords, normales du crâne et épaisseur nulle : la lisière se fond dans la peau, sans marche ni liseré.
   */
  scalp(rows, angles, soft = rows.length) {
    const base = this.mb.count, t = this.tile, n = angles.length; this.tile = TILE.BROW;
    rows.forEach(([fy, ft, g, col], j) => { for (let i = 0; i < n; i++) {
      const d = angles[i] - 360 * (angles[i] > 180), a = at(d, fy(d), 0); this.surf(a[0], a[1], a[2], ft(d));
      this.vert([0, 0.25, 0.5, 0.75, 1, 0.75, 0.5, 0.25][i % 8], grainV(g), 1, col); if (j < soft) { const n = skullNormal(d, fy(d), SN); this.mb.setNormal(this.mb.count - 1, n[0] * this.mir, n[1], n[2], j < 3 ? 1 : 0.7); }
    } });
    this.seal(base, n, rows.length, 0); this.tile = t;
  }
  /** Ferme une grille cols × rows posée depuis `base`, normales du côté de N. */
  seal(base, cols, rows, round = this.round) { // round : part de la normale du volume d'ensemble — les mèches se lisent sans facettes
    const { mb } = this, i0 = mb.idx.length, p = mb.p, idx = mb.idx, nn = this.nn;
    mb.quadGrid(base, cols, rows); if (round) for (let i = 0; i < cols * rows; i++) mb.setNormal(base + i, nn[i * 3], nn[i * 3 + 1], nn[i * 3 + 2], round);
    let s = 0;
    for (let t = i0; t < idx.length; t += 3) {
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3, m = (idx[t] - base) * 3;
      const e1x = p[b] - p[a], e1y = p[b + 1] - p[a + 1], e1z = p[b + 2] - p[a + 2], e2x = p[c] - p[a], e2y = p[c + 1] - p[a + 1], e2z = p[c + 2] - p[a + 2];
      s += (e1y * e2z - e1z * e2y) * nn[m] + (e1z * e2x - e1x * e2z) * nn[m + 1] + (e1x * e2y - e1y * e2x) * nn[m + 2];
    }
    if (s < 0) for (let t = i0; t < idx.length; t += 3) { const k = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = k; }
    this.nn = null;
  }

  /**
   * Nappe : rows = rangs de points de contrôle [x, s, z, th] (tous de même longueur), interpolés dans les deux sens.
   * Les cheveux coulent d'un rang à l'autre (v = 1 au premier rang, 0 au dernier) ; along = true : ils coulent le long des rangs.
   * clumps : nombre de mèches en travers ; amp : relief (part de l'épaisseur) ; cols : couleur par rang [début..fin] ;
   * tip : allongement des mèches au dernier rang (m, sur s) ; wave [amplitude mm, longueurs d'onde] ; edge : teinte aux creux.
   */
  net(rows, o = {}) {
    const q = this.q, R = rows.length, C = rows[0].length, along = !!o.along, cl = o.clumps || 0;
    const nAcross = cl && q ? cl * 2 : o.na || (q ? 12 : 6), nFlow = q ? o.nf || 7 : o.fnf || Math.min(6, o.nf || 3);
    const nu = along ? nFlow : nAcross, nv = along ? nAcross : nFlow, base = this.mb.count, w = [0, 0, 0, 0], amp = q ? (o.amp ?? 0.35) * 0.75 : 0, rnd = this.rnd;
    const edge = (o.edge ?? 0.76) + 0.07, off = [], hue = [], len = [];
    for (let k = 0; k <= nAcross; k++) { off.push(cl && k > 0 && k < nAcross ? (rnd() - 0.5) * (q ? 0.75 : 0.2) / nAcross : 0); hue.push(0.94 + rnd() * 0.12); len.push(rnd()); }
    const crv = (g, n, t) => { const i = Math.min(n - 2, Math.floor(t * (n - 1))), f = t * (n - 1) - i, f2 = f * f, f3 = f2 * f; g.i = i; w[0] = -0.5 * f3 + f2 - 0.5 * f; w[1] = 1.5 * f3 - 2.5 * f2 + 1; w[2] = -1.5 * f3 + 2 * f2 + 0.5 * f; w[3] = 0.5 * f3 - 0.5 * f2; g.a = w[0]; g.b = w[1]; g.c = w[2]; g.d = w[3]; };
    const gu = {}, gv = {}, X = [0, 0, 0, 0], ck = (i, n) => (i < 0 ? 0 : i >= n ? n - 1 : i);
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const kA = along ? j : i, across = kA / nAcross + off[kA], flow = along ? i / nu : j / nv;
      let uu = along ? flow : across, vv = along ? across : flow;
      crv(gu, C, uu); crv(gv, R, vv);
      for (let c = 0; c < 4; c++) {
        let s = 0;
        for (let m = 0; m < 4; m++) { const row = rows[ck(gv.i + m - 1, R)], k = m === 0 ? gv.a : m === 1 ? gv.b : m === 2 ? gv.c : gv.d; s += k * (gu.a * (row[ck(gu.i - 1, C)][c] || 0) + gu.b * (row[gu.i][c] || 0) + gu.c * (row[gu.i + 1][c] || 0) + gu.d * (row[ck(gu.i + 2, C)][c] || 0)); }
        X[c] = s;
      }
      const ridge = cl && q ? kA % 2 : 0.7, inner = o.ends === false ? 1 : smooth(0, 0.1, flow) * 1; // creux et crêtes
      let th = Math.max(o.min ?? 0.4, X[3]), tone = cl && q ? lerp(edge, 1.05, ridge) : 0.96;
      if (cl && q) th *= 1 + amp * (ridge - 0.5) * 2 * lerp(0.4, 1, inner);
      if (o.wave) th += o.wave[0] * Math.sin(flow * o.wave[1] * 6.283 + (o.wave[2] ?? 0) + kA * (o.wave[3] ?? 0.15)) * smooth(0.12, 0.35, flow);
      if (o.wave && o.wave[4]) { const a = o.wave[4] * Math.cos(flow * o.wave[1] * 6.283 + kA * 0.3) * smooth(0.2, 0.5, flow), nx = X[0] + X[2] * a, nz = X[2] - X[0] * a; X[0] = nx; X[2] = nz; }
      if (o.tip && flow > 0.75) X[1] -= o.tip * 10 * (flow - 0.75) * 4 * (cl && q ? (ridge ? 0.5 + 0.4 * len[kA] : 0.34 + 0.36 * len[kA]) : 0.6);
      if (o.root) tone *= lerp(o.root, 1, smooth(0, 0.3, flow));
      if (o.tipTone) tone *= lerp(1, o.tipTone, smooth(0.45, 1, flow));
      this.surf(X[0], X[1], X[2], th);
      const cols = o.cols, col = q && o.sides && (kA === 0 || kA === nAcross) ? COL.HAIR2 : cols ? cols[Math.min(cols.length - 1, Math.round(flow * (cols.length - 1)))] : undefined;
      const e = cols && col === COL.SKIN ? 1 : tone * hue[kA];
      this.vert(o.u0 != null ? lerp(o.u0, o.u1, across) : across, o.v0 != null ? lerp(o.v0, o.v1, flow) : 1 - flow * 0.97, e, col);
    }
    this.seal(base, nu + 1, nv + 1);
  }

  /**
   * Mèche en feuille : pts = points de contrôle [x, s, z, th] ; w demi-largeur, h relief (mm), n tronçons.
   * prof(k) : largeur relative (défaut : fuseau pointu au bout) ; tone : teinte générale ; abs : points en mètres [x, y, z] + normale.
   */
  lock(pts, o = {}) {
    if (!this.q && !o.far) return;
    const n = this.q ? o.n || 4 : 2, C = pts.length, base = this.mb.count, w = (o.w || 9) * 0.00112, h = (o.h || 4) * 0.00078, tn = (o.tone || 1) * (0.93 + this.rnd() * 0.14), side = o.edge || 0.82, u0 = 0.06 + this.rnd() * 0.8;
    const Q = [];
    for (let j = 0; j <= n; j++) {
      const t = j / n, i = Math.min(C - 2, Math.floor(t * (C - 1))), f = t * (C - 1) - i, a = pts[Math.max(0, i - 1)], b = pts[i], c = pts[i + 1], d = pts[Math.min(C - 1, i + 2)], X = [0, 0, 0, 0];
      for (let k = 0; k < 4; k++) X[k] = 0.5 * (2 * b[k] + (c[k] - a[k]) * f + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * f * f + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * f * f * f);
      this.surf(X[0], X[1], X[2], Math.max(0.5, X[3]));
      Q.push([this.P[0], this.P[1], this.P[2], this.N[0], this.N[1], this.N[2]]);
    }
    for (let j = 0; j <= n; j++) {
      const t = j / n, c = Q[j], a = Q[Math.max(0, j - 1)], b = Q[Math.min(n, j + 1)];
      let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
      let sx = c[4] * tz - c[5] * ty, sy = c[5] * tx - c[3] * tz, sz = c[3] * ty - c[4] * tx; const l = 1 / (Math.hypot(sx, sy, sz) || 1); sx *= l; sy *= l; sz *= l;
      const k = w * (o.prof ? o.prof(t) : (0.5 + 0.75 * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.62))) * (1 - 0.93 * smooth(0.55, 1, t))), hh = h * (1 - 0.55 * smooth(0.5, 1, t)) * smooth(-0.35, 0.25, t) * (this.hatY ? lerp(0.15, 1, smooth(this.hatY - 0.01, this.hatY - 0.05, c[1])) : 1);
      const tone = tn * lerp(0.84, 1.06, smooth(0, 0.5, t));
      for (let m = -1; m <= 1; m++) {
        const e = m ? -h * 0.55 : hh;
        this.P[0] = c[0] + sx * k * m + c[3] * e; this.P[1] = c[1] + sy * k * m + c[4] * e; this.P[2] = c[2] + sz * k * m + c[5] * e;
        this.N[0] = c[3]; this.N[1] = c[4]; this.N[2] = c[5];
        this.vert(u0 + m * 0.045, 0.97 - t * 0.8, tone * (m ? side : 1.03));
      }
    }
    this.seal(base, 3, n + 1);
  }

  /** Boucle ou touffe ronde posée au point X = [x, s, z, th], rayon r (mm). */
  blob(X, r, o = {}) {
    const seg = this.q ? o.seg || 6 : 4, base = this.mb.count, tn = (o.tone || 1) * (0.9 + this.rnd() * 0.2), rot = this.rnd() * 6.283, u0 = 0.15 + this.rnd() * 0.6, v0 = 0.15 + this.rnd() * 0.6;
    this.surf(X[0], X[1], X[2], X[3]); const { P, N } = this, p = [P[0], P[1], P[2]], n = [N[0], N[1], N[2]]; if (this.hatY && p[1] > this.hatY - r * 0.001) return; // sous le chapeau
    let ax = -n[2], ay = 0, az = n[0]; let l = Math.hypot(ax, az); if (l < 0.05) { ax = 1; az = 0; l = 1; } ax /= l; az /= l;
    const bx = n[1] * az - n[2] * ay, by = n[2] * ax - n[0] * az, bz = n[0] * ay - n[1] * ax, rr = r * 0.001, ry = rr * (o.flat || 0.8);
    const jag = []; for (let i = 0; i < seg; i++) jag.push(0.78 + this.rnd() * 0.44);
    for (const [e0, k, tone] of [[1, -0.35, 0.8], [0.8, 0.5, 0.98], [0.02, 1, 1.08]]) for (let i = 0; i <= seg; i++) {
      const e = e0 * jag[i % seg], a = rot + i / seg * 6.283, c = Math.cos(a) * e * rr, s = Math.sin(a) * e * rr;
      P[0] = p[0] + ax * c + bx * s + n[0] * ry * k; P[1] = p[1] + ay * c + by * s + n[1] * ry * k; P[2] = p[2] + az * c + bz * s + n[2] * ry * k;
      N[0] = n[0]; N[1] = n[1]; N[2] = n[2];
      this.vert(u0 + 0.09 * e * Math.cos(a), v0 + 0.09 * e * Math.sin(a), tn * tone);
    }
    this.seal(base, seg + 1, 3);
  }

  /**
   * Masse de cheveux libre (queue, tresse, chignon étiré) le long de path = [[x, y, z, r mm], …] en mètres (repère du corps).
   * o : clumps cannelures, amp, twist (tours), wave [mm, périodes], braid (nœuds), seg, n, tip (longueur dispersée des pointes).
   */
  tail(path, o = {}) {
    if (this.bulk || this.short !== 1) path = path.map(([x, y, z, r]) => [x, y < 1.6 ? 1.6 - (1.6 - y) * this.short : y, z + this.bulk * 0.8 * smooth(1.62, 1.5, y), r]);
    const q = this.q, C = path.length, cl = o.clumps || 6, seg = q ? o.seg || cl * 2 : 5, n = q ? o.n || 8 : Math.min(5, o.far || 4), base = this.mb.count, Q = [], v3 = [0, 0, 0, 0];
    for (let j = 0; j <= n; j++) {
      const t = j / n, i = Math.min(C - 2, Math.floor(t * (C - 1))), f = t * (C - 1) - i, a = path[Math.max(0, i - 1)], b = path[i], c = path[i + 1], d = path[Math.min(C - 1, i + 2)];
      for (let k = 0; k < 4; k++) v3[k] = 0.5 * (2 * b[k] + (c[k] - a[k]) * f + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * f * f + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * f * f * f);
      if (o.wave) { v3[0] += o.wave[0] * 0.001 * Math.sin(t * o.wave[1] * 6.283) * smooth(0, 0.2, t); }
      Q.push(v3.slice());
    }
    const len = []; for (let i = 0; i <= seg; i++) len.push(this.rnd()); len[seg] = len[0];
    const px = o.side || [1, 0, 0];
    for (let j = 0; j <= n; j++) {
      const t = j / n, c = Q[j], a = Q[Math.max(0, j - 1)], b = Q[Math.min(n, j + 1)];
      let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2]; let l = 1 / (Math.hypot(tx, ty, tz) || 1); tx *= l; ty *= l; tz *= l;
      let d = px[0] * tx + px[1] * ty + px[2] * tz, ux = px[0] - d * tx, uy = px[1] - d * ty, uz = px[2] - d * tz; l = 1 / (Math.hypot(ux, uy, uz) || 1); ux *= l; uy *= l; uz *= l;
      const wx = ty * uz - tz * uy, wy = tz * ux - tx * uz, wz = tx * uy - ty * ux;
      for (let i = 0; i <= seg; i++) {
        const ang = i / seg * 6.283 + (o.twist || 0) * t * 6.283, ridge = q && !o.braid ? i % 2 : 0.6;
        let r = Math.max(0.0006, c[3] * 0.001) * (1 + (o.amp ?? 0.16) * (ridge - 0.5) * 2 * (o.braid ? 0 : 1)), tone = o.braid ? 1 : lerp(0.72, 1.06, ridge), flat = o.flat || 0.82;
        if (o.braid) { const k = Math.abs(Math.sin(t * o.braid * Math.PI)); r *= 0.72 + 0.4 * k; tone = lerp(0.66, 1.06, k); }
        const e = o.tip && t > 0.7 && !o.braid ? (t - 0.7) / 0.3 * o.tip * (ridge ? 0.5 + len[i] : len[i] * 0.4) : 0, cs = Math.cos(ang) * r, sn = Math.sin(ang) * r * flat;
        const P = this.P, N = this.N; N[0] = ux * cs + wx * sn; N[1] = uy * cs + wy * sn; N[2] = uz * cs + wz * sn; l = 1 / (Math.hypot(N[0], N[1], N[2]) || 1);
        P[0] = c[0] + N[0] + tx * e; P[1] = c[1] + N[1] + ty * e; P[2] = c[2] + N[2] + tz * e; N[0] *= l; N[1] *= l; N[2] *= l; P[0] *= this.mir; N[0] *= this.mir;
        this.vert(i / seg, o.braid ? 1 - t : 0.97 - 0.85 * t, tone * lerp(0.86, 1.04, smooth(0, 0.3, t)), o.col || this.col, headSkin);
      }
    }
    this.seal(base, seg + 1, n + 1);
  }
  /** Boule de cheveux enroulée (chignon), centre et rayons en mètres ; axis : direction du dessus. */
  bun(c, r, o = {}) {
    const q = this.q, seg = q ? 14 : 6, n = q ? 7 : 3, base = this.mb.count, sw = o.swirl ?? 0.5, A = o.axis || [0, 0.5, 0.86];
    let l = 1 / Math.hypot(...A); const ax = A[0] * l, ay = A[1] * l, az = A[2] * l; let bx = 1 - ax * ax, by = -ax * ay, bz = -ax * az; l = 1 / Math.hypot(bx, by, bz); bx *= l; by *= l; bz *= l;
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
    for (let j = 0; j <= n; j++) { const e = lerp(-0.42, 0.5, j / n) * Math.PI, ce = Math.max(0.03, Math.cos(e)), se = Math.sin(e);
      for (let i = 0; i <= seg; i++) {
        const a = i / seg * 6.283 + sw * j, ridge = q ? i % 2 : 0.6, k = r * (1 + (o.amp ?? 0.09) * (ridge - 0.5) * 2) * (o.messy ? 1 + o.messy * Math.sin(i * 5.1 + j * 2.3) * ce : 1), u = Math.cos(a) * ce, w = Math.sin(a) * ce, h = se * (o.flat || 0.8);
        const P = this.P, N = this.N; N[0] = bx * u + cx * w + ax * h; N[1] = by * u + cy * w + ay * h; N[2] = bz * u + cz * w + az * h;
        P[0] = (c[0] + N[0] * k) * this.mir; P[1] = c[1] + N[1] * k; P[2] = c[2] + N[2] * k; N[0] *= this.mir;
        this.vert(i / seg, 0.1 + 0.8 * j / n, lerp(0.7, 1.06, ridge) * lerp(0.82, 1.03, j / n), this.col);
      } }
    this.seal(base, seg + 1, n + 1);
  }
  /** Anneau (élastique, chouchou) autour de c, normale `axis`. */
  ring(c, r, th, axis, col) {
    if (!this.q) return; const path = []; if (c[1] < 1.6) c = [c[0], 1.6 - (1.6 - c[1]) * this.short, c[2] + this.bulk * 0.8 * smooth(1.62, 1.5, c[1])]; let l = 1 / Math.hypot(...axis); const ax = axis[0] * l, ay = axis[1] * l, az = axis[2] * l; let bx = 1 - ax * ax, by = -ax * ay, bz = -ax * az; l = 1 / Math.hypot(bx, by, bz); bx *= l; by *= l; bz *= l;
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
    for (let i = 0; i < 9; i++) { const a = i / 9 * 6.283, u = Math.cos(a) * r, w = Math.sin(a) * r; path.push({ x: (c[0] + bx * u + cx * w) * this.mir, y: c[1] + by * u + cy * w, z: c[2] + bz * u + cz * w, rx: th * (1 + 0.18 * (i % 2)) }); }
    this.mb.sweep(path, { seg: 5, closed: true, tile: TILE.STUBBLE, col, skin: headSkin, up: [ax, ay, az] });
  }
}
const HDONLY = [HD], SN = [0, 0, 0];
export { smooth, lerp, sOf, DEG };
