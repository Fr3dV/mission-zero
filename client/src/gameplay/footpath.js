// Chemin à pied, hors du réseau des rues : pour les courts trajets des missions d'agent, quand un immeuble, un monument ou
// l'eau barre la ligne droite et que la chaussée en fait un tour absurde (le Capitole : 1 280 m au lieu de 130).
// A* sur une grille posée à la demande : seules les cases visitées sont sondées. Pur : tout le terrain passe par `free`.
//
// footpath(ax, az, bx, bz, free, { cell, max, margin }) -> [[x, z], ...] (de a à b) | null
//   free(x, z) -> hauteur du sol si l'on peut s'y tenir, sinon NaN ; une marche de plus de STEP m par case est infranchissable.
// Cases de 1 m : à 2 m, un passage étroit et de biais (celui du Capitole : 1,5 m utile) n'était vu qu'une fois sur deux ou trois selon
// l'endroit d'où partait la grille, et le guidage renvoyait alors le joueur par les rues.

const STEP = 0.7, NEAR = 6; // NEAR (m) : recherche d'une case libre autour du départ et de l'arrivée
const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];

export function footpath(ax, az, bx, bz, free, { cell = 1, max = 36000, margin = 70 } = {}) {
  const x0 = Math.min(ax, bx) - margin, z0 = Math.min(az, bz) - margin, w = Math.ceil((Math.abs(bx - ax) + 2 * margin) / cell) + 1, h = Math.ceil((Math.abs(bz - az) + 2 * margin) / cell) + 1;
  const H = new Float32Array(w * h).fill(Infinity), G = new Float32Array(w * h).fill(Infinity), from = new Int32Array(w * h).fill(-1), shut = new Uint8Array(w * h);
  const at = (k) => { if (H[k] === Infinity) H[k] = free(x0 + (k % w) * cell, z0 + Math.floor(k / w) * cell); return H[k]; };
  /** Case libre la plus proche (le départ ou l'arrivée peut toucher un tronc). */
  const near = (x, z) => {
    const ci = Math.round((x - x0) / cell), cj = Math.round((z - z0) / cell); const n = Math.ceil(NEAR / cell); let best = -1, bd = 1e9;
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) { const a = ci + i, b = cj + j, d = Math.hypot(x0 + a * cell - x, z0 + b * cell - z); if (d < bd && a >= 0 && b >= 0 && a < w && b < h && Number.isFinite(at(b * w + a))) { bd = d; best = b * w + a; } }
    return best;
  };
  const s = near(ax, az), e = near(bx, bz); if (s < 0 || e < 0) return null;
  const ex = e % w, ez = Math.floor(e / w), guess = (k) => { const dx = Math.abs((k % w) - ex), dz = Math.abs(Math.floor(k / w) - ez); return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz); };
  const heap = [], F = [];
  const push = (k, f) => { let i = heap.length; heap.push(k); F.push(f); while (i) { const p = (i - 1) >> 1; if (F[p] <= f) break; heap[i] = heap[p]; F[i] = F[p]; i = p; } heap[i] = k; F[i] = f; };
  const pop = () => {
    const top = heap[0], k = heap.pop(), f = F.pop(), n = heap.length;
    if (n) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && F[c + 1] < F[c]) c++; if (F[c] >= f) break; heap[i] = heap[c]; F[i] = F[c]; i = c; } heap[i] = k; F[i] = f; }
    return top;
  };
  G[s] = 0; push(s, guess(s)); let seen = 0;
  while (heap.length) {
    const k = pop(); if (k === e) break; if (shut[k]) continue; shut[k] = 1; if (++seen > max) return null;
    const i = k % w, j = Math.floor(k / w), y = H[k];
    for (const [di, dj, c] of NB) {
      const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= w || b >= h) continue;
      const q = b * w + a; if (shut[q] || !(Math.abs(at(q) - y) <= STEP)) continue;
      if (di && dj && !(Number.isFinite(at(j * w + a)) && Number.isFinite(at(b * w + i)))) continue; // pas de coin coupé
      const g = G[k] + c; if (g < G[q]) { G[q] = g; from[q] = k; push(q, g + guess(q)); }
    }
  }
  if (e !== s && from[e] < 0) return null;
  // on tend la corde : un sommet n'est gardé que si la ligne droite ne passe pas
  const P = [[bx, bz]]; for (let k = e; k >= 0; k = from[k]) P.push([x0 + (k % w) * cell, z0 + Math.floor(k / w) * cell]); P.push([ax, az]); P.reverse();
  const clear = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(l / (cell / 2)); let y = NaN; for (let i = 0; i <= n; i++) { const v = free(a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n); if (!Number.isFinite(v) || Math.abs(v - y) > STEP) return false; y = v; } return true; };
  const out = [P[0]]; let i = 0;
  while (i < P.length - 1) { let j = Math.min(P.length - 1, i + 90); while (j > i + 1 && !clear(P[i], P[j])) j -= j - i > 12 ? 4 : 1; j = Math.max(j, i + 1); out.push(P[j]); i = j; }
  return out;
}
