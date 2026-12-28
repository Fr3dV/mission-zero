// Outils de dessin partagés par les deux moitiés de l'atlas (atlas.js : peau du corps, tissus, chaussures ; atlas-head.js : tête).
// Repère d'une tuile : 256 × 256 unités quelle que soit sa taille en pixels, origine en haut à gauche ; X(u), Y(v) y mènent
// depuis les uv locaux (v = 0 en bas). Fichier commun : on y AJOUTE des motifs, on ne modifie pas ceux qui servent à l'autre lot.
import { RECT, TILE, isExact, inner } from './layout.js';

export const TS = 256;
export function rng(seed) { let a = seed | 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** A, Hc, R : contextes albedo, hauteur, rugosité, tous en pixels de l'atlas (l'échelle réelle est réglée par atlas.js). */
export function createKit(A, Hc, R, rnd) {
  /** Calque des grands plis (demi-définition, moitié haute de l'atlas) : agrandi en douceur, il ne montre pas les paliers du dessin. */
  const fold = document.createElement('canvas'), F = fold.getContext('2d'), FK = 0.5; fold.width = 2048 * FK; fold.height = 1024 * FK;
  const X = (u) => u * TS, Y = (v) => (1 - v) * TS;

  /**
   * Dessine une tuile : fn(a, h, r) reçoit les contextes albedo, hauteur et rugosité, tous trois en unités 0..256.
   * rough : rugosité de fond ; base : teinte de fond de l'albedo (null = gris clair commun) ; skin = 1 : matière « peau »
   * (canal bleu : lueur chaude). Le contexte r peint `rgb(0, rugosité, peau)`.
   */
  function tile(i, rough, base, fn, skin = 0) {
    const [x, y, w, h] = RECT[i], [ix, iy, iw, ih] = isExact(i) ? inner(i) : RECT[i];
    for (const c of [A, Hc, R]) { c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); }
    if (base) { A.fillStyle = base; A.fillRect(x, y, w, h); }
    if (y < 1024) { F.save(); F.setTransform((iw / TS) * FK, 0, 0, (ih / TS) * FK, ix * FK, iy * FK); F.beginPath(); F.rect(((x - ix) * TS) / iw, ((y - iy) * TS) / ih, (w * TS) / iw, (h * TS) / ih); F.clip(); }
    R.fillStyle = `rgb(0,${Math.round(rough * 255)},${skin ? 255 : 0})`; R.fillRect(x, y, w, h);
    for (const c of [A, Hc, R]) { c.translate(ix, iy); c.scale(iw / TS, ih / TS); }
    if (fn) fn(A, Hc, R);
    for (const c of [A, Hc, R]) c.restore();
    if (y < 1024) F.restore();
  }
  /**
   * Fin du lot corps : pose le calque des plis, puis prolonge chaque tuile dans sa marge. Les tuiles de tissu font le tour du corps :
   * la marge gauche reprend le bord droit et inversement, sinon la couture du dos (u = 0 / 1) se voit.
   */
  function finishBody() {
    Hc.drawImage(fold, 0, 0, 2048, 1024);
    const k = A.canvas.width / 2048;
    for (const c of [A, Hc]) {
      const s = document.createElement('canvas'); s.width = 2048 * k; s.height = 1024 * k; s.getContext('2d').drawImage(c.canvas, 0, 0);
      const cp = (sx, sy, dx, dy, w, h, sw = w, sh = h) => c.drawImage(s, sx * k, sy * k, sw * k, sh * k, dx, dy, w, h);
      for (const i of [...Array(32).keys(), TILE.SHOE]) {
        if (!isExact(i)) continue;
        const [x, y, w, h] = RECT[i], [ix, iy, iw, ih] = inner(i), p = ix - x;
        if (i === TILE.FREE3) continue; // motif découpé : marge transparente
        cp(ix + iw - p, iy, x, iy, p, ih); cp(ix, iy, ix + iw, iy, p, ih);
        cp(ix, iy + 0.5, ix, y, iw, p, iw, 0.5); cp(ix, iy + ih - 1, ix, iy + ih, iw, p, iw, 0.5);
      }
    }
  }
  // --- motifs de base
  const line = (c, x0, y0, x1, y1, w, style) => { c.strokeStyle = style; c.lineWidth = w; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); };
  const both = (a, h, fn, dark, depth) => { fn(a, `rgba(0,0,0,${dark})`); fn(h, depth < 0 ? `rgba(0,0,0,${-depth})` : `rgba(255,255,255,${depth})`); };
  const speckle = (a, h, n, alpha, size = 2) => { for (let i = 0; i < n; i++) { const x = rnd() * TS, y = rnd() * TS, s = 1 + rnd() * size, d = rnd(); a.fillStyle = `rgba(0,0,0,${alpha * d})`; a.fillRect(x, y, s, s); h.fillStyle = d > 0.5 ? `rgba(255,255,255,${alpha * 2})` : `rgba(0,0,0,${alpha * 2})`; h.fillRect(x, y, s, s); } };
  const weave = (a, h, pitch = 3, k = 1) => {
    for (let p = 0; p < TS; p += pitch) { line(h, p, 0, p, TS, 1, `rgba(255,255,255,${0.2 * k})`); line(h, 0, p, TS, p, 1, `rgba(0,0,0,${0.2 * k})`); line(a, 0, p, TS, p, 1, `rgba(0,0,0,${0.035 * k})`); }
    speckle(a, h, 900, 0.035 * k);
  };
  const twill = (a, h, pitch = 4, k = 1) => {
    for (let p = -TS; p < TS; p += pitch) { line(h, p, TS, p + TS, 0, 1.6, `rgba(255,255,255,${0.3 * k})`); line(a, p, TS, p + TS, 0, 1, `rgba(0,0,0,${0.07 * k})`); }
    speckle(a, h, 1400, 0.05 * k);
  };
  const knit = (a, h, cw = 8, rh = 6) => {
    for (let x = 0; x < TS; x += cw) for (let y = -rh; y < TS; y += rh) {
      for (const c of [h, a]) { c.strokeStyle = c === h ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.07)'; c.lineWidth = c === h ? 1.5 : 1; c.beginPath(); c.moveTo(x, y); c.lineTo(x + cw / 2, y + rh); c.lineTo(x + cw, y); c.stroke(); }
    }
    for (let x = 0; x < TS; x += cw) line(h, x, 0, x, TS, 1, 'rgba(0,0,0,0.35)');
  };
  const ribs = (a, h, v0, v1, pitch = 5) => { for (let x = 0; x < TS; x += pitch) { both(a, h, (c, st) => line(c, x, Y(v1), x, Y(v0), 2, st), 0.16, -0.5); } both(a, h, (c, st) => line(c, 0, Y(v1), TS, Y(v1), 1.5, st), 0.25, -0.6); };
  const felt = (a, h, k = 1) => { speckle(a, h, 5000, 0.06 * k, 3); };
  const stitch = (a, h, pts, dbl = false, dark = 0.3) => {
    const path = (c, off) => { c.beginPath(); pts.forEach(([u, v], i) => { const x = X(u) + off, y = Y(v) + off; if (i) c.lineTo(x, y); else c.moveTo(x, y); }); c.stroke(); };
    for (const off of dbl ? [0, 3] : [0]) {
      a.strokeStyle = `rgba(0,0,0,${dark})`; a.lineWidth = 1.3; a.setLineDash([3, 2]); path(a, off); a.setLineDash([]);
      h.strokeStyle = 'rgba(0,0,0,0.55)'; h.lineWidth = 2; path(h, off);
    }
  };
  const seam = (a, h, u0, v0, u1, v1, dark = 0.22) => both(a, h, (c, st) => line(c, X(u0), Y(v0), X(u1), Y(v1), 1.6, st), dark, -0.6);
  const button = (a, h, u, v, r = 3.2) => {
    a.fillStyle = 'rgba(20,20,20,0.75)'; a.beginPath(); a.arc(X(u), Y(v), r, 0, 7); a.fill();
    a.fillStyle = 'rgba(255,255,255,0.25)'; a.beginPath(); a.arc(X(u) - 0.8, Y(v) - 0.8, r * 0.4, 0, 7); a.fill();
    h.fillStyle = 'rgba(255,255,255,0.9)'; h.beginPath(); h.arc(X(u), Y(v), r, 0, 7); h.fill();
  };
  const zipper = (a, h, u, v0, v1) => {
    both(a, h, (c, st) => line(c, X(u), Y(v0), X(u), Y(v1), 5, st), 0.35, -0.4);
    a.strokeStyle = 'rgba(190,190,190,0.9)'; a.lineWidth = 2; a.setLineDash([2, 2]); a.beginPath(); a.moveTo(X(u), Y(v0)); a.lineTo(X(u), Y(v1)); a.stroke(); a.setLineDash([]);
    line(h, X(u), Y(v0), X(u), Y(v1), 2, 'rgba(255,255,255,0.8)');
  };
  const sideSeams = (a, h) => { seam(a, h, 0.25, 0, 0.25, 0.86, 0.14); seam(a, h, 0.75, 0, 0.75, 0.86, 0.14); };
  const shade = (a, x, y, rx, ry, color) => { const g = a.createRadialGradient(x, y, 0, x, y, 1); g.addColorStop(0, color); g.addColorStop(1, color.replace(/[\d.]+\)$/, '0)')); a.save(); a.translate(x, y); a.scale(rx, ry); a.translate(-x, -y); a.fillStyle = g; a.beginPath(); a.arc(x, y, 1, 0, 7); a.fill(); a.restore(); };
  return { A, Hc, R, F, finishBody, rnd, X, Y, tile, line, both, speckle, weave, twill, knit, ribs, felt, stitch, seam, button, zipper, sideSeams, shade };
}
