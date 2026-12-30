// Tuiles du lot corps : peau, mains, tissus, chaussures, sacs. Principe : aucune trame visible à plus d'un mètre ; ce qui se lit,
// ce sont les grands plis (fondus, ombre et lumière), les ourlets, les coutures, les poches.
// Buste : u = 0 / 1 dos, 0,25 et 0,75 côtés, 0,5 devant ; v = 0 ourlet, 1 encolure. Manche et jambe : u = 0 intérieur, 0,25 dos, 0,5 extérieur, 0,75 devant.
import { TILE } from './layout.js';
import { TS } from './atlas-kit.js';
import { BT } from './cloth.js';

export function paintBody(kit) {
  const { rnd, F, X, Y, tile, line, both, speckle, stitch, seam, button, zipper, shade } = kit;
  const wrap = (fn) => { fn(0); fn(-1); fn(1); }; // motif à cheval sur la couture du dos
  /** Pli fondu en fuseau (il naît et meurt en pointe) : creux de a à b en passant près de m, bourrelet clair le long. w en unités, k force. */
  const crease = (a, h, u0, v0, um, vm, u1, v1, w = 9, k = 1) => {
    const x0 = X(u0), y0 = Y(v0), x1 = X(u1), y1 = Y(v1), mx = X(um), my = Y(vm), l = Math.hypot(x1 - x0, y1 - y0) || 1, nx = -(y1 - y0) / l, ny = (x1 - x0) / l, up = ny > 0 ? -1 : 1;
    const lens = (c, off, ww, st, n = 4) => { const ox = nx * off * up, oy = ny * off * up; c.fillStyle = st; for (let i = 1; i <= n; i++) { const d = (ww * i) / n; c.beginPath(); c.moveTo(x0, y0); c.quadraticCurveTo(mx + ox + nx * d, my + oy + ny * d, x1, y1); c.quadraticCurveTo(mx + ox - nx * d, my + oy - ny * d, x0, y0); c.fill(); } };
    lens(F, 0, w * 1.5, `rgba(0,0,0,${0.085 * k})`, 7); lens(F, w * 1.2, w * 1.5, `rgba(255,255,255,${0.07 * k})`, 7);
    lens(a, 0, w * 1.3, `rgba(0,0,0,${0.036 * k})`); lens(a, w * 1.1, w * 1.2, `rgba(255,255,255,${0.045 * k})`);
  };
  const cr = (a, h, ...p) => wrap((d) => { const [u0, v0, um, vm, u1, v1, w, k] = p; if (Math.max(u0, um, u1) + d > -0.05 && Math.min(u0, um, u1) + d < 1.05) crease(a, h, u0 + d, v0, um + d, vm, u1 + d, v1, w, k); });
  const grain = (a, h, k = 1) => { for (let i = 0; i < 1400; i++) { const x = rnd() * TS, y = rnd() * TS; h.fillStyle = rnd() < 0.5 ? `rgba(255,255,255,${0.05 * k})` : `rgba(0,0,0,${0.05 * k})`; h.fillRect(x, y, 1.4, 1.4); } speckle(a, h, 260, 0.018 * k); };
  /** Ligne nette : couture (sillon + ombre). */
  const sew = (a, h, pts, dark = 0.22) => both(a, h, (c, st) => { c.strokeStyle = st; c.lineWidth = 1.5; c.beginPath(); pts.forEach(([u, v], i) => (i ? c.lineTo(X(u), Y(v)) : c.moveTo(X(u), Y(v)))); c.stroke(); }, dark, -0.55);
  const ribs = (a, h, v0, v1, pitch = 4, k = 1) => { for (let x = 0; x < TS; x += pitch) both(a, h, (c, st) => line(c, x, Y(v1), x, Y(v0), pitch * 0.4, st), 0.1 * k, -0.4 * k); };
  const hemLine = (a, h, v, dbl = true) => { stitch(a, h, [[0, v], [1, v]], dbl, 0.16); };
  /** Plis d'un haut souple : tension sous les bras, tassement des reins, tombé devant. */
  const bodyFolds = (a, h, k = 1) => {
    // dos : tension des aisselles vers les reins, tissu qui blouse au creux du dos
    cr(a, h, -0.2, 0.66, -0.14, 0.53, -0.05, 0.47, 14, 0.62 * k); cr(a, h, 0.21, 0.63, 0.15, 0.5, 0.07, 0.42, 15, 0.62 * k);
    cr(a, h, -0.13, 0.27, -0.02, 0.2, 0.08, 0.25, 13, 0.6 * k); cr(a, h, 0.0, 0.16, 0.08, 0.11, 0.18, 0.17, 12, 0.6 * k); cr(a, h, -0.21, 0.17, -0.15, 0.1, -0.08, 0.13, 12, 0.5 * k);
    // devant : deux grands plis obliques, un creux à la taille
    cr(a, h, 0.29, 0.6, 0.36, 0.47, 0.46, 0.4, 15, 0.5 * k); cr(a, h, 0.7, 0.36, 0.63, 0.2, 0.57, 0.12, 15, 0.55 * k); cr(a, h, 0.33, 0.2, 0.38, 0.12, 0.45, 0.12, 13, 0.45 * k);
    for (const u of [0.25, 0.75]) shade(a, X(u), Y(0.6), 26, 90, `rgba(0,0,0,${0.1 * k})`);
    for (const u of [0.07, 0.93]) shade(a, X(u), Y(0.76), 20, 26, 'rgba(255,255,255,0.12)');
  };
  /** Plis de manche : faisceau au creux du coude (devant), tension à l'arrière du bras, tassement au poignet. */
  const sleeveFolds = (a, h, k = 1) => {
    for (const [v, b, w] of [[0.47, 0.03, 9], [0.43, 0.0, 10], [0.385, -0.03, 9]]) cr(a, h, 0.56, v + b, 0.76, v, 0.98, v + b * 1.4, w, 0.9 * k);
    cr(a, h, 0.15, 0.36, 0.28, 0.42, 0.46, 0.4, 9, 0.6 * k); cr(a, h, 0.3, 0.78, 0.42, 0.7, 0.6, 0.74, 11, 0.6 * k); cr(a, h, 0.62, 0.66, 0.74, 0.62, 0.9, 0.68, 9, 0.6 * k);
    cr(a, h, 0.1, 0.12, 0.3, 0.09, 0.5, 0.13, 8, 0.8 * k); cr(a, h, 0.55, 0.16, 0.75, 0.12, 0.95, 0.15, 8, 0.7 * k);
  };

  // ------------------------------------------------------------------ peau
  tile(TILE.HAND, 0.6, '#ebebeb', (a, h) => {
    // moitié basse : un doigt (v 0 racine → 0,44 bout ; u = 0 / 1 dessus) ; moitié haute : la paume et le dos de la main
    wrap((d) => {
      for (const c of [a, h]) { c.fillStyle = c === a ? 'rgba(255,226,214,0.75)' : 'rgba(255,255,255,0.5)'; c.beginPath(); c.ellipse(X(d), Y(0.375), 34, 13, 0, 0, 7); c.fill(); }
      a.strokeStyle = 'rgba(120,60,50,0.25)'; a.lineWidth = 1.4; a.beginPath(); a.ellipse(X(d), Y(0.375), 35, 14, 0, 0, 7); a.stroke();
      for (const v of [0.18, 0.3]) for (const o of [-0.012, 0.004]) line(a, X(d - 0.16), Y(v + o), X(d + 0.16), Y(v + o), 1.6, 'rgba(110,55,45,0.13)');
    });
    for (const v of [0.18, 0.3]) line(a, X(0.3), Y(v), X(0.7), Y(v), 3, 'rgba(110,55,45,0.14)');
    shade(a, X(0.25), Y(0.52), 60, 16, 'rgba(150,70,55,0.14)');
    for (const u of [0.13, 0.21, 0.29, 0.37]) shade(a, X(u), Y(0.56), 6, 9, 'rgba(255,255,255,0.16)');
    for (const p of [[0.62, 0.62, 0.75, 0.7, 0.88, 0.62], [0.64, 0.74, 0.76, 0.76, 0.86, 0.7]]) { a.strokeStyle = 'rgba(120,60,50,0.22)'; a.lineWidth = 2; a.beginPath(); a.moveTo(X(p[0]), Y(p[1])); a.quadraticCurveTo(X(p[2]), Y(p[3]), X(p[4]), Y(p[5])); a.stroke(); }
  }, 1);

  // main de la version éloignée, vue à plat : u = 0 côté index → 1 petit doigt, v = 0 bout des doigts → 1 poignet ; doigts découpés
  tile(TILE.HANDFAR, 0.62, '#ebebeb', (a, h) => {
    a.clearRect(-12, Y(0.47), TS + 24, TS);
    const F4 = [[0.13, 0.075, 0.052], [0.385, 0.02, 0.05], [0.635, 0.06, 0.0525], [0.875, 0.17, 0.062]]; // axe, bout, écart vers le haut
    a.lineCap = 'round';
    for (const [u, v, g] of F4) {
      const l = (w, st, dv = 0, top = 0.56) => { a.strokeStyle = st; a.lineWidth = w; a.beginPath(); a.moveTo(X(u), Y(v + dv)); a.lineTo(X(u), Y(top)); a.stroke(); };
      l((0.25 - g * 0.3) * TS, '#ebebeb', 0.118); a.globalCompositeOperation = 'source-atop';
      for (const s of [-1, 1]) { const gr = a.createLinearGradient(X(u + s * 0.115), 0, X(u + s * 0.04), 0); gr.addColorStop(0, 'rgba(120,55,42,0.3)'); gr.addColorStop(1, 'rgba(120,55,42,0)'); a.fillStyle = gr; a.fillRect(Math.min(X(u), X(u + s * 0.13)), Y(0.44), X(0.13), TS); }
      for (const t of [0.42, 0.7]) line(a, X(u - 0.09), Y(v + (0.47 - v) * t), X(u + 0.09), Y(v + (0.47 - v) * t), 3, 'rgba(110,55,45,0.2)');
      shade(a, X(u), Y(v + 0.045), 20, 12, 'rgba(255,214,200,0.6)');
      a.globalCompositeOperation = 'source-over';
    }
    a.lineCap = 'butt';
    for (const u of [0.257, 0.51, 0.757]) { shade(a, X(u), Y(0.47), 12, 24, 'rgba(110,50,40,0.5)'); }
    for (const [u] of F4) shade(a, X(u), Y(0.54), 22, 14, 'rgba(255,240,230,0.35)');
    shade(a, X(0.5), Y(0.98), 150, 26, 'rgba(120,60,48,0.16)');
  }, 1);

  // ------------------------------------------------------------------ hauts
  const RIBV = 0.075;
  tile(BT.RIB, 0.95, null, (a, h) => ribs(a, h, 0, 1, 5.12, 1.1));
  tile(TILE.COTTON, 0.94, null, (a, h) => { grain(a, h); sleeveFolds(a, h); });
  const tee = (a, h) => { grain(a, h); bodyFolds(a, h); for (const u of [0.25, 0.75]) seam(a, h, u, 0, u, 0.66, 0.1); hemLine(a, h, 0.04); };
  tile(TILE.TSHIRT, 0.94, null, tee);
  tile(BT.STRIPE, 0.94, null, (a, h) => { for (let v = 0.12; v < 0.8; v += 0.078) { a.fillStyle = 'rgba(26,34,58,0.8)'; a.fillRect(0, Y(v + 0.034), TS, Y(v) - Y(v + 0.034)); } tee(a, h); });
  // motif découpé (transparence nette) : un soleil rayé, posé sur la poitrine ou entre les omoplates
  tile(BT.GRAPHIC, 0.9, null, (a) => {
    a.clearRect(-8, -8, TS + 16, TS + 16);
    a.fillStyle = '#f4f4f4'; a.beginPath(); a.arc(128, 122, 88, 0, 7); a.fill();
    a.globalCompositeOperation = 'destination-out';
    for (const [y, t] of [[128, 7], [148, 10], [170, 13], [194, 14]]) a.fillRect(0, y, TS, t);
    a.beginPath(); a.moveTo(28, 128); a.quadraticCurveTo(84, 82, 128, 108); a.quadraticCurveTo(178, 138, 230, 92); a.lineTo(230, 106); a.quadraticCurveTo(178, 152, 128, 121); a.quadraticCurveTo(84, 96, 28, 142); a.fill();
    a.globalCompositeOperation = 'source-over';
  });
  tile(TILE.SHIRT, 0.86, '#ececec', (a, h) => {
    grain(a, h, 0.6); bodyFolds(a, h, 0.9);
    seam(a, h, 0.476, 0, 0.476, 1, 0.2); seam(a, h, 0.524, 0, 0.524, 1, 0.2); a.fillStyle = 'rgba(255,255,255,0.12)'; a.fillRect(X(0.476), 0, X(0.048), TS);
    for (let v = 0.1; v < 1; v += 0.13) button(a, h, 0.5, v, 2.2);
    sew(a, h, [[0.575, 0.77], [0.575, 0.6], [0.605, 0.575], [0.635, 0.6], [0.635, 0.77], [0.575, 0.77]]);
    wrap((d) => { sew(a, h, [[d - 0.22, 0.81], [d, 0.795], [d + 0.22, 0.81]], 0.26); crease(a, h, d, 0.79, d + 0.004, 0.5, d, 0.1, 8, 0.8); }); // empiècement et pli creux du dos
    hemLine(a, h, 0.03, false);
  });
  tile(BT.CHECK, 0.92, '#e4e4e4', (a, h) => {
    for (let k = 0; k < 16; k++) { const p = k * 16; a.fillStyle = 'rgba(16,20,34,0.42)'; a.fillRect(p, 0, 7, TS); a.fillRect(0, p, TS, 7); a.fillStyle = 'rgba(255,255,255,0.35)'; a.fillRect(p + 11, 0, 1.4, TS); a.fillRect(0, p + 11, TS, 1.4); }
    grain(a, h); bodyFolds(a, h, 0.8); seam(a, h, 0.476, 0, 0.476, 1, 0.3); seam(a, h, 0.524, 0, 0.524, 1, 0.3); for (let v = 0.1; v < 1; v += 0.13) button(a, h, 0.5, v, 2);
    wrap((d) => sew(a, h, [[d - 0.22, 0.81], [d, 0.795], [d + 0.22, 0.81]], 0.3));
  });
  const knitted = (a, h) => { for (let x = 0; x < TS; x += 5.12) { line(h, x, 0, x, TS, 2, 'rgba(0,0,0,0.22)'); line(a, x, 0, x, TS, 1.6, 'rgba(0,0,0,0.045)'); } for (let y = 0; y < TS; y += 4) line(h, 0, y, TS, y, 1.2, 'rgba(0,0,0,0.12)'); speckle(a, h, 500, 0.03); };
  tile(TILE.KNIT, 0.98, null, (a, h) => { knitted(a, h); bodyFolds(a, h, 1.1); ribs(a, h, 0, RIBV, 5.12); });
  tile(TILE.KNITS, 0.98, null, (a, h) => { knitted(a, h); sleeveFolds(a, h, 1.1); ribs(a, h, 0, 0.1, 8.5); });
  tile(TILE.HOODIE, 0.97, null, (a, h) => {
    grain(a, h); bodyFolds(a, h, 1.25); ribs(a, h, 0, RIBV, 4.27, 1.2);
    const pk = [[0.36, 0.09], [0.405, 0.35], [0.595, 0.35], [0.64, 0.09]];
    a.fillStyle = 'rgba(255,255,255,0.08)'; a.beginPath(); pk.forEach(([u, v], i) => (i ? a.lineTo(X(u), Y(v)) : a.moveTo(X(u), Y(v)))); a.fill();
    sew(a, h, [...pk, pk[0]], 0.3); for (const s of [-1, 1]) crease(a, h, 0.5 + s * 0.142, 0.1, 0.5 + s * 0.116, 0.22, 0.5 + s * 0.097, 0.34, 5, 1.6);
    wrap((d) => sew(a, h, [[d - 0.21, 0.86], [d, 0.84], [d + 0.21, 0.86]], 0.12));
  });
  tile(TILE.BLOUSON, 0.66, '#e6e6e6', (a, h) => {
    grain(a, h, 0.7); bodyFolds(a, h, 1.1); ribs(a, h, 0, RIBV, 4.27, 1.2); zipper(a, h, 0.5, 0.0, 1);
    for (const s of [-1, 1]) { crease(a, h, 0.5 + s * 0.1, 0.38, 0.5 + s * 0.12, 0.27, 0.5 + s * 0.145, 0.16, 5, 1.7); sew(a, h, [[0.5 + s * 0.1, 0.38], [0.5 + s * 0.145, 0.16]], 0.35); }
    wrap((d) => sew(a, h, [[d - 0.24, 0.8], [d, 0.775], [d + 0.24, 0.8]], 0.2));
  });
  tile(BT.JACKET, 0.92, '#c4c4c4', (a, h) => { // blouson en jean : empiècements, poches à rabat, ceinture, surpiqûres claires
    for (let p = -TS; p < TS; p += 2.6) line(a, p, TS, p + TS, 0, 0.8, 'rgba(0,0,0,0.05)');
    speckle(a, h, 700, 0.02); bodyFolds(a, h, 1.2);
    for (const u of [0.1, 0.9, 0.38, 0.62]) shade(a, X(u), Y(0.6), 22, 54, 'rgba(255,255,255,0.26)');
    const st2 = (pts) => { sew(a, h, pts, 0.32); for (const c of [a]) { c.strokeStyle = 'rgba(255,240,214,0.75)'; c.lineWidth = 1; c.setLineDash([3, 1.6]); c.beginPath(); pts.forEach(([u, v], i) => (i ? c.lineTo(X(u), Y(v) + 3) : c.moveTo(X(u), Y(v) + 3))); c.stroke(); c.setLineDash([]); } };
    a.fillStyle = 'rgba(255,255,255,0.1)'; a.fillRect(0, Y(0.085), TS, TS); st2([[0, 0.085], [1, 0.085]]);
    wrap((d) => { st2([[d - 0.24, 0.775], [d, 0.745], [d + 0.24, 0.775]]); for (const s of [-1, 1]) st2([[d + s * 0.105, 0.75], [d + s * 0.06, 0.085]]); });
    for (const s of [-1, 1]) {
      st2([[0.5 + s * 0.02, 0.72], [0.5 + s * 0.24, 0.72]]); st2([[0.5 + s * 0.07, 0.72], [0.5 + s * 0.045, 0.085]]); st2([[0.5 + s * 0.175, 0.72], [0.5 + s * 0.09, 0.085]]);
      st2([[0.5 + s * 0.08, 0.72], [0.5 + s * 0.08, 0.66], [0.5 + s * 0.123, 0.625], [0.5 + s * 0.166, 0.66], [0.5 + s * 0.166, 0.72]]); button(a, h, 0.5 + s * 0.123, 0.65, 2.4);
    }
    seam(a, h, 0.478, 0, 0.478, 1, 0.3); seam(a, h, 0.522, 0, 0.522, 1, 0.3); for (let v = 0.045; v < 1; v += 0.155) button(a, h, 0.5, v, 2.8);
  });
  tile(TILE.COAT, 0.97, null, (a, h) => {
    grain(a, h, 1.1);
    for (const u of [0.25, 0.75]) shade(a, X(u), Y(0.72), 26, 60, 'rgba(0,0,0,0.12)');
    for (const s of [-1, 1]) {
      cr(a, h, s * 0.2, 0.83 + s * 0.01, s * 0.14, 0.75, s * (0.07 + s * 0.02), 0.73, 13, 0.55); cr(a, h, s * 0.17, 0.5, s * 0.16, 0.25, s * 0.18, 0.02, 13, 1); cr(a, h, s * 0.08, 0.46, s * 0.075, 0.2, s * 0.095, 0.02, 11, 0.8); cr(a, h, 0.5 + s * 0.16, 0.42, 0.5 + s * 0.15, 0.2, 0.5 + s * 0.17, 0.02, 12, 0.9);
      sew(a, h, [[0.5 + s * 0.085, 0.47], [0.5 + s * 0.165, 0.455], [0.5 + s * 0.163, 0.415], [0.5 + s * 0.085, 0.43], [0.5 + s * 0.085, 0.47]], 0.3);
    }
    wrap((d) => { seam(a, h, d, 0, d, 0.95, 0.2); crease(a, h, d, 0.3, d + 0.004, 0.15, d + 0.01, 0, 9, 1.6); }); // couture et fente du dos
    seam(a, h, 0.54, 0, 0.54, 0.72, 0.3); for (const v of [0.5, 0.6, 0.7]) button(a, h, 0.512, v, 4);
    hemLine(a, h, 0.022, false);
  });
  tile(TILE.WOOL, 0.96, null, (a, h) => { grain(a, h, 1.2); sleeveFolds(a, h, 0.9); seam(a, h, 0.25, 0, 0.25, 1, 0.12); for (const v of [0.045, 0.085]) button(a, h, 0.28, v, 3); });
  tile(TILE.SUIT, 0.94, null, (a, h) => {
    grain(a, h, 0.8);
    for (const u of [0.25, 0.75]) shade(a, X(u), Y(0.55), 24, 70, 'rgba(0,0,0,0.12)');
    for (const s of [-1, 1]) {
      cr(a, h, s * 0.2, 0.7, s * 0.14, 0.59, s * (0.07 + s * 0.02), 0.56, 12, 0.5); sew(a, h, [[s < 0 ? 0.86 : 0.14, 0.78], [s < 0 ? 0.89 : 0.11, 0.45], [s < 0 ? 0.87 : 0.13, 0]], 0.14);
      sew(a, h, [[0.5 + s * 0.135, 0.62], [0.5 + s * 0.125, 0.3]], 0.12); cr(a, h, 0.5 + s * 0.2, 0.52, 0.5 + s * 0.12, 0.47, 0.5 + s * 0.04, 0.45, 8, 0.7);
      sew(a, h, [[0.5 + s * 0.085, 0.3], [0.5 + s * 0.17, 0.29], [0.5 + s * 0.168, 0.24], [0.5 + s * 0.085, 0.25], [0.5 + s * 0.085, 0.3]], 0.3);
    }
    wrap((d) => seam(a, h, d, 0, d, 0.95, 0.2)); for (const u of [0.13, 0.87]) crease(a, h, u, 0.24, u, 0.1, u, 0, 6, 1.4); // fentes
    seam(a, h, 0.528, 0, 0.525, 0.5, 0.32); for (const v of [0.36, 0.5]) button(a, h, 0.508, v, 3.4);
    sew(a, h, [[0.575, 0.735], [0.625, 0.745]], 0.3); hemLine(a, h, 0.025, false);
  });
  tile(TILE.PUFFER, 0.62, '#eaeaea', (a, h) => { // 8 boudins : couture froncée, lumière sur le dessus
    for (let k = 0; k < 8; k++) {
      const y0 = Y((k + 1) / 8), y1 = Y(k / 8), ga = a.createLinearGradient(0, y0, 0, y1);
      ga.addColorStop(0, 'rgba(0,0,0,0.3)'); ga.addColorStop(0.12, 'rgba(0,0,0,0.04)'); ga.addColorStop(0.3, 'rgba(255,255,255,0.2)'); ga.addColorStop(0.7, 'rgba(0,0,0,0.05)'); ga.addColorStop(1, 'rgba(0,0,0,0.34)'); a.fillStyle = ga; a.fillRect(0, y0, TS, y1 - y0);
      for (let i = 0; i < 17; i++) { const x = (i + rnd() * 0.8) * 15.5, l = 0.035 + rnd() * 0.03, v = rnd() < 0.6 ? (k + 1) / 8 : k / 8, s = v > k / 8 ? -1 : 1; crease(a, h, x / TS, v, x / TS + 0.004, v + s * l * 0.5, x / TS + 0.008, v + s * l, 2.6, 0.8); }
    }
    a.lineCap = h.lineCap = 'butt'; zipper(a, h, 0.5, 0, 1);
  });
  tile(TILE.LEATHER, 0.62, '#e6e6e6', (a, h) => { grain(a, h, 0.8); sleeveFolds(a, h, 1.2); });
  tile(TILE.DRESS, 0.88, null, (a, h) => {
    grain(a, h, 0.6);
    for (let i = 0; i < 8; i++) { const u = (i + 0.5) / 8; for (const [c, st0, w] of [[a, '0,0,0,0.055', 16], [a, '0,0,0,0.06', 8], [h, '0,0,0,0.12', 14]]) { const p = st0.split(','), g = c.createLinearGradient(0, Y(0.44), 0, Y(0)); g.addColorStop(0, `rgba(${p[0]},${p[1]},${p[2]},0)`); g.addColorStop(1, `rgba(${st0})`); c.strokeStyle = g; c.lineWidth = w; c.beginPath(); c.moveTo(X(u), Y(0.44)); c.lineTo(X(u), Y(0)); c.stroke(); } }
    for (const s of [-1, 1]) { cr(a, h, s * 0.2, 0.74, s * 0.14, 0.65, s * (0.08 + s * 0.02), 0.62, 11, 0.45); cr(a, h, 0.5 + s * 0.22, 0.72, 0.5 + s * 0.16, 0.62, 0.5 + s * 0.12, 0.53, 8, 0.6); }
    sew(a, h, [[0, 0.515], [1, 0.515]], 0.2); hemLine(a, h, 0.02, false);
  });

  // ------------------------------------------------------------------ bas
  const legFolds = (a, h, k = 1) => {
    cr(a, h, 0.12, 0.575, 0.24, 0.55, 0.4, 0.565, 9, 0.75 * k); cr(a, h, 0.08, 0.52, 0.26, 0.525, 0.38, 0.5, 9, 0.75 * k); // derrière le genou
    cr(a, h, 0.62, 0.46, 0.75, 0.43, 0.9, 0.47, 9, 0.6 * k); cr(a, h, 0.55, 0.97, 0.72, 0.9, 0.95, 0.86, 10, 0.8 * k); cr(a, h, 0.12, 0.9, 0.26, 0.86, 0.45, 0.93, 11, 0.8 * k);
    for (const [u, v] of [[0.3, 0.12], [0.75, 0.1], [0.55, 0.15], [0.05, 0.13], [0.85, 0.16], [0.35, 0.18]]) cr(a, h, u - 0.16, v + 0.012, u, v - 0.02, u + 0.15, v + 0.008, 8, 0.9 * k); // tassement sur la chaussure
    shade(a, X(0), Y(0.7), 26, 120, 'rgba(0,0,0,0.14)'); shade(a, X(1), Y(0.7), 26, 120, 'rgba(0,0,0,0.14)');
  };
  const twill = (a, h) => { for (let p = -TS; p < TS; p += 2.6) line(a, p, TS, p + TS, 0, 0.8, 'rgba(0,0,0,0.05)'); speckle(a, h, 700, 0.02); };
  tile(TILE.DENIM, 0.92, '#c4c4c4', (a, h) => {
    shade(a, X(0.75), Y(0.74), 46, 62, 'rgba(255,255,255,0.42)'); shade(a, X(0.75), Y(0.5), 34, 28, 'rgba(255,255,255,0.3)'); shade(a, X(0.27), Y(0.8), 38, 48, 'rgba(255,255,255,0.26)'); shade(a, X(0.25), Y(0.3), 28, 46, 'rgba(255,255,255,0.12)');
    twill(a, h); legFolds(a, h, 1.1); sew(a, h, [[0.5, 0], [0.5, 1]], 0.26); seam(a, h, 0, 0, 0, 1, 0.2); seam(a, h, 1, 0, 1, 1, 0.2);
    sew(a, h, [[0, 0.055], [1, 0.055]], 0.3); a.fillStyle = 'rgba(255,255,255,0.12)'; a.fillRect(0, Y(0.05), TS, 12);
  });
  tile(TILE.CHINO, 0.9, null, (a, h) => { grain(a, h, 0.7); legFolds(a, h); sew(a, h, [[0.5, 0], [0.5, 1]], 0.16); crease(a, h, 0.75, 0.08, 0.755, 0.45, 0.75, 0.9, 4, 0.5); sew(a, h, [[0, 0.075], [1, 0.075]], 0.14); });
  tile(BT.JOG, 0.97, null, (a, h) => { grain(a, h); legFolds(a, h, 1.35); for (const u of [0.475, 0.525]) line(a, X(u), 0, X(u), TS, 3.4, 'rgba(0,0,0,0.3)'); ribs(a, h, 0, 0.088, 8.5, 1.2); sew(a, h, [[0, 0.09], [1, 0.09]], 0.25); });
  const hip = (a, h, jean) => {
    a.fillStyle = 'rgba(255,255,255,0.1)'; a.fillRect(0, 0, TS, Y(0.8)); sew(a, h, [[0, 0.8], [1, 0.8]], 0.32);
    for (const u of [0, 0.13, 0.4, 0.6, 0.87, 1]) { a.fillStyle = 'rgba(0,0,0,0.14)'; a.fillRect(X(u) - 3, 0, 6, Y(0.78)); h.fillStyle = 'rgba(255,255,255,0.6)'; h.fillRect(X(u) - 3, 0, 6, Y(0.78)); }
    button(a, h, 0.5, 0.9, 3.4); sew(a, h, [[0.5, 0.8], [0.5, 0.15]], 0.26); sew(a, h, [[0.527, 0.8], [0.527, 0.42], [0.515, 0.32], [0.5, 0.28]], 0.18);
    seam(a, h, 0.25, 0, 0.25, 0.8, 0.2); seam(a, h, 0.75, 0, 0.75, 0.8, 0.2); wrap((d) => sew(a, h, [[d, 0], [d, 0.8]], 0.26));
    for (const u of [0.068, 0.932]) { // poches du dos
      if (jean) { const p = [[-0.047, 0.62], [0.047, 0.62], [0.043, 0.2], [0, 0.11], [-0.043, 0.2], [-0.047, 0.62]].map(([x, v]) => [u + x, v]); a.fillStyle = 'rgba(255,255,255,0.13)'; a.beginPath(); p.forEach(([x, v], i) => (i ? a.lineTo(X(x), Y(v)) : a.moveTo(X(x), Y(v)))); a.fill(); sew(a, h, p, 0.4); sew(a, h, [[u - 0.036, 0.42], [u, 0.34], [u + 0.036, 0.42]], 0.2); }
      else { sew(a, h, [[u - 0.043, 0.55], [u + 0.043, 0.55]], 0.45); sew(a, h, [[u - 0.043, 0.51], [u + 0.043, 0.51]], 0.3); button(a, h, u, 0.46, 2.2); }
      shade(a, X(u), Y(0.45), 22, 60, 'rgba(255,255,255,0.12)');
    }
  };
  tile(TILE.JEANHIP, 0.92, '#c4c4c4', (a, h) => { twill(a, h); hip(a, h, true); wrap((d) => sew(a, h, [[d - 0.24, 0.76], [d, 0.66], [d + 0.24, 0.76]], 0.3)); for (const s of [-1, 1]) { sew(a, h, [[0.5 + s * 0.09, 0.8], [0.5 + s * 0.12, 0.6], [0.5 + s * 0.18, 0.52], [0.5 + s * 0.245, 0.52]], 0.34); crease(a, h, 0.5 + s * 0.04, 0.1, 0.5 + s * 0.1, 0.12, 0.5 + s * 0.2, 0.26, 7, 0.9); } });
  tile(TILE.CHINOHIP, 0.9, null, (a, h) => { grain(a, h, 0.7); hip(a, h, false); for (const s of [-1, 1]) { sew(a, h, [[0.5 + s * 0.13, 0.8], [0.5 + s * 0.225, 0.3]], 0.34); crease(a, h, 0.5 + s * 0.04, 0.1, 0.5 + s * 0.1, 0.12, 0.5 + s * 0.2, 0.26, 7, 0.9); } });

  // ------------------------------------------------------------------ chaussures, accessoires
  // tige déroulée autour du pied : u = 0 / 1 talon, 0,5 pointe ; v = 0 à la semelle, 1 au bord de la cheville
  const curve = (c, st, w, p) => { c.strokeStyle = st; c.lineWidth = w; c.beginPath(); c.moveTo(X(p[0]), Y(p[1])); for (let i = 2; i < p.length; i += 4) c.quadraticCurveTo(X(p[i]), Y(p[i + 1]), X(p[i + 2]), Y(p[i + 3])); c.stroke(); };
  const panel = (a, h, color, p) => { for (const c of [a, h]) { c.fillStyle = c === a ? color : 'rgba(255,255,255,0.2)'; c.beginPath(); c.moveTo(X(p[0]), Y(p[1])); for (let i = 2; i < p.length; i += 4) c.quadraticCurveTo(X(p[i]), Y(p[i + 1]), X(p[i + 2]), Y(p[i + 3])); c.closePath(); c.fill(); } };
  /** Couture : un sillon et son arête claire (pas de pointillé : la tuile est très étirée le long du pied). */
  const shoeSew = (a, h, p, dark = 0.4) => { a.save(); a.translate(-1.6, 1.5); curve(a, 'rgba(255,255,255,0.3)', 1.6, p); a.restore(); both(a, h, (c, st) => curve(c, st, 1.7, p), dark, -0.45); };
  const laces = (a, h, hw, vs, k) => { for (const v of vs) for (const s of [-1, 1]) { const w = hw * (1 - 0.25 * v); for (const c of [a, h]) { c.strokeStyle = c === a ? 'rgba(0,0,0,0.42)' : 'rgba(0,0,0,0.5)'; c.lineWidth = 7 * k; c.beginPath(); c.moveTo(X(0.5 - s * w), Y(v - 0.045)); c.lineTo(X(0.5 + s * w), Y(v + 0.035)); c.stroke(); c.strokeStyle = 'rgba(255,255,255,0.95)'; c.lineWidth = 4.6 * k; c.stroke(); } a.fillStyle = 'rgba(0,0,0,0.55)'; a.beginPath(); a.arc(X(0.5 + s * (w + 0.012)), Y(v), 2 * k, 0, 7); a.fill(); } };
  tile(TILE.SNEAKER, 0.78, '#dcdcdc', (a, h) => {
    grain(a, h, 0.8);
    for (const s of [-1, 1]) { // renforts : contrefort du talon, garant des œillets, quartier
      const U = (d) => 0.5 + s * d;
      panel(a, h, 'rgba(255,255,255,0.32)', [U(0.5), 0, U(0.4), 0, U(0.37), 0.04, U(0.385), 0.62, U(0.46), 0.74, U(0.48), 0.8, U(0.5), 0.8]);
      shoeSew(a, h, [U(0.36), 0.02, U(0.375), 0.62, U(0.45), 0.72, U(0.47), 0.8, U(0.5), 0.8]);
      panel(a, h, 'rgba(255,255,255,0.4)', [U(0.066), 0.36, U(0.15), 0.4, U(0.19), 0.02, U(0.27), 0.02, U(0.28), 0.02, U(0.2), 0.5, U(0.16), 1, U(0.1), 1, U(0.05), 1]);
      shoeSew(a, h, [U(0.27), 0.02, U(0.2), 0.5, U(0.16), 1]); shoeSew(a, h, [U(0.066), 0.34, U(0.15), 0.38, U(0.185), 0.02]);
      for (let k = 0; k < 6; k++) { a.fillStyle = 'rgba(0,0,0,0.35)'; a.beginPath(); a.arc(X(U(0.025 + 0.03 * (k % 3))), Y(0.2 + 0.055 * (k > 2) - 0.02 * (k % 3)), 1.7, 0, 7); a.fill(); } // aérations
    }
    panel(a, h, 'rgba(0,0,0,0.2)', [0.436, 0.36, 0.5, 0.29, 0.564, 0.36, 0.56, 0.7, 0.55, 1, 0.5, 1, 0.45, 1, 0.44, 0.7, 0.436, 0.36]); // languette
    laces(a, h, 0.062, [0.44, 0.58, 0.72, 0.86], 1);
    curve(a, 'rgba(0,0,0,0.3)', 7, [0, 0.015, 0.5, 0.015, 1, 0.015]); shade(a, X(0.5), Y(0.12), 52, 20, 'rgba(255,255,255,0.35)');
  });
  tile(TILE.SHOE, 0.42, '#d8d8d8', (a, h) => {
    grain(a, h, 0.5); shade(a, X(0.5), Y(0.14), 46, 30, 'rgba(255,255,255,0.5)'); for (const u of [0, 1]) shade(a, X(u), Y(0.3), 40, 50, 'rgba(255,255,255,0.3)');
    shoeSew(a, h, [0.3, 0.02, 0.36, 0.3, 0.5, 0.31, 0.64, 0.3, 0.7, 0.02]); // bout droit
    for (const s of [-1, 1]) { const U = (d) => 0.5 + s * d; shoeSew(a, h, [U(0.055), 1, U(0.06), 0.55, U(0.13), 0.48, U(0.24), 0.36, U(0.26), 0.02], 0.26); shoeSew(a, h, [U(0.41), 0.02, U(0.43), 0.6, U(0.46), 1], 0.24); crease(a, h, U(0.04), 0.36, U(0.12), 0.34, U(0.2), 0.2, 5, 0.8); }
    panel(a, h, 'rgba(0,0,0,0.28)', [0.46, 0.5, 0.5, 0.44, 0.54, 0.5, 0.545, 0.8, 0.54, 1, 0.5, 1, 0.46, 1, 0.455, 0.8, 0.46, 0.5]);
    laces(a, h, 0.044, [0.58, 0.74, 0.9], 0.8);
    curve(a, 'rgba(0,0,0,0.35)', 8, [0, 0.01, 0.5, 0.01, 1, 0.01]);
  });
  tile(TILE.RUBBER, 0.88, '#e8e8e8', (a, h) => { both(a, h, (c, st) => { line(c, 0, Y(0.8), TS, Y(0.8), 14, st); line(c, 0, Y(0.38), TS, Y(0.38), 12, st); }, 0.22, -0.6); for (let x = 2; x < TS; x += 6) line(a, x, Y(0.34), x, Y(0.06), 1.4, 'rgba(0,0,0,0.16)'); a.fillStyle = 'rgba(0,0,0,0.2)'; a.fillRect(0, Y(0.14), TS, TS); });
  tile(TILE.BAG, 0.86, '#e2e2e2', (a, h) => {
    grain(a, h); wrap((d) => { both(a, h, (c, st) => { c.strokeStyle = st; c.lineWidth = 4; c.beginPath(); c.moveTo(X(d - 0.24), Y(0.6)); c.quadraticCurveTo(X(d - 0.2), Y(0.93), X(d), Y(0.93)); c.quadraticCurveTo(X(d + 0.2), Y(0.93), X(d + 0.24), Y(0.6)); c.stroke(); }, 0.4, -0.7); a.strokeStyle = 'rgba(255,255,255,0.35)'; a.lineWidth = 1.2; a.setLineDash([2, 2]); a.beginPath(); a.moveTo(X(d - 0.24), Y(0.6)); a.quadraticCurveTo(X(d - 0.2), Y(0.93), X(d), Y(0.93)); a.quadraticCurveTo(X(d + 0.2), Y(0.93), X(d + 0.24), Y(0.6)); a.stroke(); a.setLineDash([]); });
    for (const u of [0.27, 0.73]) seam(a, h, u, 0, u, 1, 0.25); sew(a, h, [[0, 0.1], [1, 0.1]], 0.25);
  });
  tile(TILE.SCARF, 0.98, null, (a, h) => { for (let x = 0; x < TS; x += 8.53) { line(h, x, 0, x, TS, 3, 'rgba(0,0,0,0.3)'); line(a, x, 0, x, TS, 2.4, 'rgba(0,0,0,0.07)'); } speckle(a, h, 700, 0.04); for (let x = 0; x < TS; x += 7) line(a, x, Y(0.045), x, TS, 3, 'rgba(0,0,0,0.35)'); });
  tile(TILE.PLAIN, 0.8, '#ececec', (a, h) => grain(a, h, 0.7));
}
