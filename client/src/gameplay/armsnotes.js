// Missions d'agent : les notes en liberté. Trois petites choses qui apprennent le jeu sans page d'aide :
//   - la GAMME : cinq bulles de musique (do, ré, mi, fa, sol) flottent le long du chemin vers le premier combat. Une Pichenette
//     les éclate — ou on passe dedans. On sait viser et tirer avant de voir le premier voleur. Aucune obligation, aucun gain ;
//   - le LEURRE : une étape « suivre » (step.lure) fait voler la note volée devant le joueur ; elle l'attend s'il traîne ;
//   - le FINALE : la note rendue monte dans le ciel, avec toute la gamme ;
//   - le GALA : après le Grand Métronome, huit fusées de fête éclatent devant le joueur, une par note.
// Tout est dessiné par les réserves de armsfx.js (fx.glyph) : ni maillage, ni matière, ni appel de dessin en plus.
//
// Gamme et leurre suivent le ruban du guidage (path : [[x, z], …]) : au bout d'une rue, jamais derrière une façade.
//
// createNotes(g, { fx }) -> { scale(from, to, clear, path), lure(to), finale(x, y, z), gala(), raycast(...) -> t | -1, pop(), update(dt, p, path), clear(), popped, left, luring }
import { raySphere } from './foespure.js';
import { projectOnPath } from './gps.js';

export const GAMME = [1, 9 / 8, 5 / 4, 4 / 3, 3 / 2, 5 / 3, 15 / 8, 2]; // do ré mi fa sol la si do
const COL = ['#ff7f6b', '#ffb03a', '#ffe14d', '#8dff7a', '#5fd8ff'];
const LA = '#ffe27a', ARC = [...COL, LA, '#b48cff', '#ff8ad0']; // la gamme entière, en arc dans le ciel
const ARC_AT = (i) => 0.05 + i * 0.125 + (i > 5 ? 0.295 : 0), ARC_POP = 1.95; // calé sur le son gamme_fin (le « la » dure plus)
const R = 0.62, AHEAD = 7.5, FIRST = 15, GAP = 11, WIDE = 22, LONG = 150;
const SHELLS = [[1.9, -7, 6], [2.25, 8, 7.5], [2.6, 1, 9], [3.0, -12, 7.5], [3.3, 12, 6], [3.7, -5, 8.5], [4.0, 6, 8], [4.35, 0, 7]]; // fusées : instant, côté, hauteur

const W = { x: 0, z: 0, ux: 0, uz: 1 };
/** Point à `d` mètres le long du ruban, à partir du segment i (fraction k), et sens de la marche ; rend W. */
export function along(path, d, i = 0, k = 0) {
  for (;; i++, k = 0) {
    const a = path[i], b = path[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz), left = l * (1 - k);
    if (l > 0) { W.ux = dx / l; W.uz = dz / l; }
    if (d <= left || i + 2 >= path.length) { const u = l > 0 ? Math.min(1, k + d / l) : 1; W.x = a[0] + dx * u; W.z = a[1] + dz * u; return W; }
    d -= left;
  }
}
const pathLen = (path) => { let l = 0; for (let i = 1; i < path.length; i++) l += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]); return l; };

export function createNotes(g, { fx }) {
  const { ctx } = g;
  const B = COL.map((c, i) => ({ on: false, i, c, x: 0, y: 0, z: 0, t: 0, s: 0 }));
  const L = { on: false, x: 0, y: 0, z: 0, tx: 0, tz: 0, t: 0, ring: 0, seen: false }, hit = { b: null };
  const F = { on: false, t: 0, x: 0, y: 0, z: 0, sx: 0, sz: 0, fx: 0, fz: 0, n: 0, pop: 0 };
  const K = { on: false, t: 0, n: 0, x: 0, y: 0, z: 0, fx: 0, fz: 0 };
  let t = 0, popped = 0;
  const snd = (n, o) => { try { ctx.audio?.play?.(n, o); } catch { /* sans son */ } };
  const ground = (x, z, y) => { const h = ctx.heightAt(x, z, y); return Number.isFinite(h) ? h : y ?? 0; };

  function burst(b, by) {
    b.on = false; popped++;
    snd('gamme', { pitch: GAMME[b.i], x: b.x, z: b.z });
    fx.pop(b.x, b.y, b.z, b.c); fx.note(b.x, b.y, b.z, b.x + (Math.random() - 0.5) * 6, b.y + 14, b.z + (Math.random() - 0.5) * 6);
    ctx.bus.emit('arms:note', { i: b.i, n: popped, by });
  }
  const api = {
    get bubbles() { return B; },
    get popped() { return popped; },
    get luring() { return L.on; },
    get left() { let n = 0; for (const b of B) if (b.on) n++; return n; },
    /** Sème la gamme de `from` vers `to`, sans approcher `to` à moins de `clear` mètres ; décalée d'un côté, puis de l'autre. */
    scale(from, to, clear, path, wide = WIDE) {
      const P = path?.length > 1 ? path : [[from.x, from.z], [to.x, to.z]], l = pathLen(P) || 1;
      popped = 0; const room = Math.max(0, l - clear), first = Math.min(FIRST, room * 0.45), span = room - first, gap = Math.max(3, Math.min(GAP, span / 4), Math.min(wide, span / 6)); // chemin court (Capitole) : bulles plus serrées ; long (quai Branly) : plus espacées
      for (const b of B) {
        const d = first + b.i * gap; b.on = false; if (d > l - clear) continue;
        const { x: wx, z: wz, ux, uz } = along(P, d); if (Math.hypot(wx - to.x, wz - to.z) < clear) continue;
        for (let k = 0; k < 6; k++) { // place dégagée (tronc, lampadaire) : on cherche un peu plus loin sur le côté
          const side = (b.i % 2 ? 1 : -1) * (k % 2 ? -1 : 1) * (1.5 + (k >> 1) * 0.8), x = wx - uz * side, z = wz + ux * side, y = ground(x, z, from.y + 1);
          if (ctx.collision.test(x, z, 0.8, y + 1.6)) continue;
          b.on = true; b.x = x; b.z = z; b.y = y + 1.75 + (b.i % 2) * 0.35; b.t = b.i * 0.7; b.s = 0; break;
        }
      }
    },
    /** Long trajet (plus de LONG m) derrière la note : elle sème la gamme en route, de quoi tirer en marchant. */
    trail(p, to, clear, path) { if (path?.length > 1 && pathLen(path) > LONG) api.scale(p, to, clear, path, 60); },
    /** La note volée s'échappe de (x, y, z) et mène le joueur jusqu'à `to`. */
    lure(x, y, z, to) { L.on = true; L.x = x; L.y = y; L.z = z; L.tx = to.x; L.tz = to.z; L.t = 0; L.ring = 0.2; },
    /** Où est la note qui mène ? (la suite la fait aspirer par le pavillon) */
    get at() { return L; },
    endLure(x, y, z) { if (!L.on) return; L.on = false; if (Number.isFinite(x)) { snd('gamme_vole', { x: L.x, z: L.z }); fx.pop(L.x, L.y, L.z, LA); fx.note(L.x, L.y, L.z, x, y, z); } },
    finale(x, y, z) {
      snd('gamme_fin');
      // devant la caméra, à sept mètres du joueur : l'arc se dessine note après note, puis éclate
      const c = ctx.camera, e = c.matrixWorld.elements, l = Math.hypot(e[8], e[10]) || 1, p = ctx.player.pos;
      F.on = true; F.t = 0; F.n = F.pop = 0; F.sx = e[10] / l; F.sz = -e[8] / l; F.x = p.x - (e[8] / l) * 7; F.z = p.z - (e[10] / l) * 7; F.y = p.y + 2.1; F.fx = -e[8] / l; F.fz = -e[10] / l;
      for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.283; fx.note(x + Math.cos(a) * 1.2, y + 0.3, z + Math.sin(a) * 1.2, x + Math.cos(a) * 9, y + 16 + (i % 3) * 3, z + Math.sin(a) * 9); }
      fx.ring(x, y - 1, z, 7, LA, 1.1);
    },
    /** Fusées de fête : elles montent derrière l'arc de la gamme et éclatent en étoiles, une couleur par note. */
    gala() { const e = ctx.camera.matrixWorld.elements, l = Math.hypot(e[8], e[10]) || 1, p = ctx.player.pos; K.on = true; K.t = 0; K.n = 0; K.x = p.x; K.y = p.y; K.z = p.z; K.fx = -e[8] / l; K.fz = -e[10] / l; },
    /** Première bulle sur un rayon, avant `max` ; rend sa distance ou −1 (elle est retenue pour pop()). */
    raycast(ox, oy, oz, dx, dy, dz, max) {
      let best = max, f = null;
      for (const b of B) { if (!b.on || b.s < 0.6) continue; const k = raySphere(ox, oy, oz, dx, dy, dz, b.x, b.y, b.z, R + 0.12); if (k >= 0 && k < best) { best = k; f = b; } }
      hit.b = f; return f ? best : -1;
    },
    pop() { if (hit.b?.on) burst(hit.b, 'shot'); hit.b = null; },
    update(dt, p, path) {
      t += dt;
      for (const b of B) {
        if (!b.on) continue;
        b.t += dt; b.s = Math.min(1, b.s + dt * 1.6);
        const y = b.y + Math.sin(b.t * 1.7) * 0.14, s = b.s * (1 + 0.035 * Math.sin(b.t * 5));
        fx.glyph(b.x, y, b.z, R * 2 * s, b.c, 1, true);
        if (Math.hypot(p.x - b.x, p.z - b.z) < 0.95 && Math.abs(p.y + 1.2 - b.y) < 1.8) burst(b, 'touch');
      }
      if (F.on) {
        F.t += dt; F.x = p.x + F.fx * 7; F.z = p.z + F.fz * 7; // (l'arc accompagne le joueur s'il court)
        for (let i = 0; i < 8; i++) {
          const a0 = ARC_AT(i), u = Math.min(1, (F.t - a0) / 0.22), out = ARC_POP + i * 0.06; if (u <= 0 || F.t > out + 0.1) continue;
          const a = Math.PI * (1 - (i + 0.5) / 8), x = F.x + F.sx * Math.cos(a) * 4.6, z = F.z + F.sz * Math.cos(a) * 4.6, y = F.y + Math.sin(a) * 2.5, la = i === 5;
          if (F.t >= out && F.pop === i) { F.pop++; fx.pop(x, y, z, ARC[i]); fx.note(x, y, z, x + Math.cos(a) * 5, y + 9, z); continue; }
          if (F.n === i) { F.n++; fx.pop(x, y, z, ARC[i], true); }
          fx.glyph(x, y, z, (la ? 1.75 : 1.1) * u * (1 + 0.35 * Math.sin(u * Math.PI) + (la ? 0.06 * Math.sin(F.t * 9) : 0)), ARC[i], 1, true);
        }
        if (F.t > ARC_POP + 0.7) F.on = false;
      }
      if (K.on) {
        K.t += dt;
        for (let i = K.n; i < SHELLS.length; i++) {
          const [at, side, h] = SHELLS[i], up = 0.55, u = (K.t - (at - up)) / up; if (u < 0) break;
          const x = K.x + K.fx * 24 - K.fz * side, z = K.z + K.fz * 24 + K.fx * side, y = K.y + h * Math.min(1, u) * (2 - Math.min(1, u));
          if (u < 1) { fx.glyph(x, y, z, 0.8, ARC[i], 1, false); fx.sparkle(x, y, z, ARC[i], dt * 2); } else if (i === K.n) { K.n++; fx.bouquet(x, y, z, ARC[i]); snd('bouquet', { pitch: GAMME[i], x, z }); }
        }
        if (K.n >= SHELLS.length) K.on = false;
      }
      if (!L.on) return;
      L.t += dt;
      // elle vise un point du chemin, devant le joueur ; elle ralentit s'il traîne et tournoie autour de l'arrivée
      const dx = L.tx - p.x, dz = L.tz - p.z, d = Math.hypot(dx, dz) || 1, a = Math.min(d, AHEAD), w = Math.sin(L.t * 1.9) * Math.min(1.7, d * 0.12);
      let gx, gz;
      if (path?.length > 1 && d > AHEAD) { const j = projectOnPath(path, p.x, p.z); along(path, AHEAD, j.index, j.t); gx = W.x - W.uz * w; gz = W.z + W.ux * w; } else { gx = p.x + (dx / d) * a - (dz / d) * w; gz = p.z + (dz / d) * a + (dx / d) * w; }
      const k = 1 - Math.exp(-2.6 * dt);
      L.x += (gx - L.x) * k; L.z += (gz - L.z) * k;
      const gy = ground(L.x, L.z, p.y + 1) + 2 + Math.sin(L.t * 3.1) * 0.35; L.y += (gy - L.y) * k;
      fx.glyph(L.x, L.y, L.z, 1.35 + 0.08 * Math.sin(L.t * 7), LA, 1.15, false);
      fx.sparkle(L.x, L.y, L.z, LA, dt);
      if ((L.ring -= dt) <= 0) { L.ring = 1.5; fx.pop(L.x, L.y, L.z, LA, true); snd('gamme', { pitch: GAMME[5], x: L.x, z: L.z, volume: 0.6 }); }
    },
    clear() { for (const b of B) b.on = false; L.on = F.on = K.on = false; hit.b = null; },
  };
  return api;
}
