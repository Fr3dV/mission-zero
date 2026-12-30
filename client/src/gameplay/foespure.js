// Adversaires des missions armées : calculs purs (ni DOM, ni three), testés dans foespure.test.js.
// Vagues, jetons d'attaque, équité, grille de marche et chemins, abris, tir et visée, Grand Métronome.

// ------------------------------------------------------------------------------------------------ tirage déterministe
export function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export function rng(seed) { let a = seed | 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/** Tirage de répliques : pick(liste) ne redit jamais une des deux dernières de la même liste. */
export function createPicker(rnd = Math.random) {
  const seen = new Map(); // liste -> [dernière, avant-dernière, déjà dites (bits)]
  return (a) => {
    let s = seen.get(a); if (!s) seen.set(a, s = [-1, -1, 0, 0]);
    if (s[2] === (1 << a.length) - 1) s[2] = 0; // toutes dites : on recommence, sauf les deux dernières
    let i = Math.floor(rnd() * a.length); if (a.length > 2) while (i === s[0] || i === s[1] || s[2] & (1 << i)) { i = (i + 1) % a.length; if (++s[3] > a.length) { s[2] = 0; s[3] = 0; } }
    s[3] = 0; s[2] |= 1 << i; s[1] = s[0]; s[0] = i; return a[i];
  };
}
export const between = (r, rnd = Math.random) => r[0] + (r[1] - r[0]) * rnd();

// ------------------------------------------------------------------------------------------------ vagues
const ORDER = ['grand', 'metronome', 'sourdine', 'pantoufle', 'cornet'];
/** { sourdine: 2, cornet: 1 } -> ['sourdine', 'cornet', 'sourdine'] : rôles mêlés, pour qu'une vague coupée en deux reste variée. */
export function unroll(wave, out = []) {
  const left = {}; let n = 0;
  for (const r of ORDER) { left[r] = Math.max(0, wave[r] | 0); n += left[r]; }
  while (n > 0) for (const r of ORDER) if (left[r] > 0) { out.push(r); left[r]--; n--; }
  return out;
}
/**
 * File des vagues. `up` = adversaires encore debout. Le nombre de restants compte ceux qui attendent leur tour, pour qu'une
 * vague « at: 1 » ne parte pas trop tôt quand la qualité limite les adversaires simultanés.
 */
export function createWaves(list, live) {
  const queue = [];
  let next = 0, total = 0;
  const later = () => { let n = 0; for (let i = next; i < list.length; i++) for (const r of ORDER) n += list[i][r] | 0; return n; };
  for (const w of list) for (const r of ORDER) total += w[r] | 0;
  return {
    get total() { return total; },
    get started() { return next; },
    get count() { return list.length; },
    get queued() { return queue.length; },
    /** Restants en tout : debout, en file, et vagues à venir. */
    remaining: (up) => up + queue.length + later(),
    /** Ouvre la vague suivante si c'est l'heure : rend son numéro (0, 1…), ou -1. */
    advance(up) {
      if (next >= list.length) return -1;
      const w = list[next];
      if (w.at !== 'start' && up + queue.length > (w.at | 0)) return -1;
      if (w.at !== 'start' && next === 0) { /* première vague : toujours au départ */ }
      unroll(w, queue);
      return next++;
    },
    /** Prochain rôle à faire entrer, ou null (file vide ou trop de monde). */
    pull(up) { return up < live && queue.length ? queue.shift() : null; },
    /** Renforts (Grand Métronome) : s'ajoutent au total. */
    add(wave) { const n = queue.length; unroll(wave, queue); total += queue.length - n; return queue.length - n; },
    drop() { const n = queue.length; queue.length = 0; next = list.length; return n; },
  };
}

// ------------------------------------------------------------------------------------------------ jetons d'attaque et équité
/** Au plus `max` attaquants en même temps. Un jeton oublié expire seul. */
export function createTokens(max) {
  const held = new Map();
  return {
    max,
    get count() { return held.size; },
    take(id, now, ttl = 4) {
      for (const [k, t] of held) if (t <= now) held.delete(k);
      if (held.has(id)) return true;
      if (held.size >= this.max) return false;
      held.set(id, now + ttl);
      return true;
    },
    free(id) { held.delete(id); },
    clear() { held.clear(); },
  };
}
/**
 * Un adversaire peut-il ANNONCER une attaque ? off = secondes depuis sa sortie de l'écran (0 = visible).
 * Juste après être sorti de l'écran, jamais ; plus tard, seulement si personne de visible n'attaque.
 */
export function mayAttack({ off, grace, hushed, safe, visibleAttackers }) {
  if (hushed || safe) return false;
  if (off <= 0) return true;
  return off >= grace && !(visibleAttackers > 0);
}
/** Durée de l'annonce : jamais sous le minimum, plus longue hors de l'écran et au premier combat. */
export const warnTime = (base, min, off, ease) => Math.max(min, base * (off > 0 ? 1.45 : 1) * (ease ? 1.3 : 1));

// ------------------------------------------------------------------------------------------------ grille de marche
/** Grille carrée de `cell` m autour de (cx, cz) : 0 = libre, 1 = bloqué. Toutes les cases sont bloquées au départ. */
export function createGrid(cx, cz, R, cell = 1) {
  const h = Math.ceil(R / cell), n = h * 2 + 1, N = n * n, x0 = cx - h * cell, z0 = cz - h * cell;
  const block = new Uint8Array(N).fill(1), gs = new Float32Array(N), from = new Int32Array(N), seen = new Uint32Array(N), shut = new Uint32Array(N);
  const heap = new Int32Array(N * 2), prio = new Float32Array(N * 2), tmp = new Int32Array(N);
  let run = 0, hn = 0;
  const ix = (x) => Math.round((x - x0) / cell), idx = (x, z) => { const a = ix(x), b = Math.round((z - z0) / cell); return a < 0 || b < 0 || a >= n || b >= n ? -1 : b * n + a; };
  const wx = (i) => x0 + (i % n) * cell, wz = (i) => z0 + ((i / n) | 0) * cell;
  const push = (i, p) => { let k = hn++; if (hn >= heap.length) { hn--; return; } while (k > 0) { const q = (k - 1) >> 1; if (prio[q] <= p) break; heap[k] = heap[q]; prio[k] = prio[q]; k = q; } heap[k] = i; prio[k] = p; };
  const pop = () => {
    const r = heap[0], i = heap[--hn], p = prio[hn]; let k = 0;
    for (;;) { let c = 2 * k + 1; if (c >= hn) break; if (c + 1 < hn && prio[c + 1] < prio[c]) c++; if (prio[c] >= p) break; heap[k] = heap[c]; prio[k] = prio[c]; k = c; }
    heap[k] = i; prio[k] = p;
    return r;
  };
  const G = {
    n, cell, x0, z0, R, block, idx, wx, wz,
    free(x, z) { const i = idx(x, z); return i >= 0 && block[i] === 0; },
    /** Ligne droite praticable ? */
    line(ax, az, bx, bz) {
      const d = Math.hypot(bx - ax, bz - az), k = Math.ceil(d / (cell * 0.45)) || 1;
      for (let i = 1; i <= k; i++) { const t = i / k; if (!G.free(ax + (bx - ax) * t, az + (bz - az) * t)) return false; }
      return true;
    },
    /** Case libre la plus proche (indice), ou -1. */
    near(x, z, max = 8) {
      const i0 = idx(x, z);
      if (i0 >= 0 && !block[i0]) return i0;
      const a = ix(x), b = Math.round((z - z0) / cell), m = Math.ceil(max / cell);
      let best = -1, bd = Infinity;
      for (let r = 1; r <= m && best < 0; r++) for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
        const c = a + i, e = b + j; if (c < 0 || e < 0 || c >= n || e >= n || block[e * n + c]) continue;
        const d = i * i + j * j; if (d < bd) { bd = d; best = e * n + c; }
      }
      return best;
    },
    /**
     * Chemin de (ax, az) vers (bx, bz) : écrit au plus out.length / 2 points de passage [x, z…] dans `out` et rend leur nombre
     * (0 = pas de chemin). Les points alignés à vue sont sautés. Rien n'est alloué.
     */
    path(ax, az, bx, bz, out) {
      if (G.free(ax, az) && G.free(bx, bz) && G.line(ax, az, bx, bz)) { out[0] = bx; out[1] = bz; return 1; }
      const s = G.near(ax, az), e = G.near(bx, bz);
      if (s < 0 || e < 0) return 0;
      if (s === e) { out[0] = wx(e); out[1] = wz(e); return 1; }
      run++; hn = 0; gs[s] = 0; from[s] = -1; seen[s] = run; push(s, 0);
      const ex = e % n, ez = (e / n) | 0;
      let ok = false, guard = 9000;
      while (hn > 0 && guard-- > 0) {
        const c = pop();
        if (c === e) { ok = true; break; }
        if (shut[c] === run) continue;
        shut[c] = run;
        const x = c % n, z = (c / n) | 0;
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
          if (!i && !j) continue;
          const a = x + i, b = z + j; if (a < 0 || b < 0 || a >= n || b >= n) continue;
          const q = b * n + a;
          if (block[q] || shut[q] === run) continue;
          if (i && j && (block[z * n + a] || block[b * n + x])) continue; // pas de coin coupé
          const g = gs[c] + (i && j ? 1.414 : 1);
          if (seen[q] === run && g >= gs[q]) continue;
          gs[q] = g; from[q] = c; seen[q] = run;
          const hx = Math.abs(a - ex), hz = Math.abs(b - ez);
          push(q, g + Math.max(hx, hz) + 0.414 * Math.min(hx, hz));
        }
      }
      if (!ok) return 0;
      let m = 0; for (let c = e; c >= 0 && m < N; c = from[c]) tmp[m++] = c; // de l'arrivée au départ
      let k = 0, i = m - 1;
      while (i > 0 && k * 2 + 1 < out.length) {
        let j = 0; // le plus loin possible à vue
        while (j < i - 1 && !G.line(wx(tmp[i]), wz(tmp[i]), wx(tmp[j]), wz(tmp[j]))) j++;
        out[k * 2] = wx(tmp[j]); out[k * 2 + 1] = wz(tmp[j]); k++; i = j;
      }
      return k;
    },
  };
  return G;
}

// ------------------------------------------------------------------------------------------------ abris
/** Place d'un adversaire derrière un abri : du côté opposé au joueur, contre la face la plus proche. Écrit out { x, z }. */
export function behindCover(c, tx, tz, out, gap = 0.55) {
  const dx = c.x - tx, dz = c.z - tz, d = Math.hypot(dx, dz) || 1, ux = dx / d, uz = dz / d;
  const co = Math.cos(c.rot || 0), si = Math.sin(c.rot || 0);
  const lx = ux * co - uz * si, lz = ux * si + uz * co; // direction dans le repère de la caisse
  const kx = Math.abs(lx) > 1e-6 ? (c.hw + gap) / Math.abs(lx) : Infinity, kz = Math.abs(lz) > 1e-6 ? (c.hd + gap) / Math.abs(lz) : Infinity;
  const k = Math.min(kx, kz);
  out.x = c.x + ux * k; out.z = c.z + uz * k;
  return out;
}
/**
 * Choisit un abri : à bonne distance du joueur, proche de l'adversaire, libre. Rend l'indice, ou -1.
 * taken(i) = déjà occupé ; ok(x, z) = place praticable ; flank (−1..1) : préférence pour un côté du joueur.
 */
export function pickCover(covers, foe, target, range, taken, ok, tmp = { x: 0, z: 0 }, flank = 0) {
  let best = -1, bs = Infinity;
  const ax = foe.x - target.x, az = foe.z - target.z, al = Math.hypot(ax, az) || 1;
  for (let i = 0; i < covers.length; i++) {
    if (taken && taken(i)) continue;
    const c = covers[i];
    behindCover(c, target.x, target.z, tmp);
    const dt = Math.hypot(tmp.x - target.x, tmp.z - target.z);
    if (dt < range[0] * 0.8 || dt > range[1] * 1.15) continue;
    if (ok && !ok(tmp.x, tmp.z)) continue;
    const df = Math.hypot(tmp.x - foe.x, tmp.z - foe.z), mid = (range[0] + range[1]) / 2;
    const side = ((c.x - target.x) * -az + (c.z - target.z) * ax) / (al * dt); // −1..1 : de quel côté du joueur
    const s = df + Math.abs(dt - mid) * 0.5 - side * flank * 9;
    if (s < bs) { bs = s; best = i; }
  }
  return best;
}

// ------------------------------------------------------------------------------------------------ tirs
/** Direction (unitaire) vers une cible qui bouge : lead 0..1 = part de l'anticipation. Écrit out { x, y, z }. */
export function aimAt(sx, sy, sz, tx, ty, tz, vx, vz, speed, lead, out) {
  const d = Math.hypot(tx - sx, ty - sy, tz - sz), t = (d / speed) * lead;
  const dx = tx + vx * t - sx, dy = ty - sy, dz = tz + vz * t - sz, l = Math.hypot(dx, dy, dz) || 1;
  out.x = dx / l; out.y = dy / l; out.z = dz / l;
  return out;
}
/** Écarte une direction de `ang` radians à plat (sens = signe) et garde sa longueur. */
export function skew(o, ang) { const c = Math.cos(ang), s = Math.sin(ang), x = o.x * c - o.z * s, z = o.x * s + o.z * c; o.x = x; o.z = z; return o; }
/** Angle qui fait passer un tir à `m` mètres d'une cible située à d mètres. */
export const missAngle = (d, m) => Math.atan2(m, Math.max(1.5, d));

/** Distance entre le segment A→B et un segment vertical (px, py0..py1, pz). */
export function segToPole(ax, ay, az, bx, by, bz, px, py0, py1, pz) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, H = py1 - py0;
  const rx = ax - px, ry = ay - py0, rz = az - pz;
  const a = dx * dx + dy * dy + dz * dz, e = H * H, f = H * ry;
  let s = 0, t = 0;
  if (a < 1e-9) t = e > 1e-9 ? f / e : 0;
  else {
    const c = dx * rx + dy * ry + dz * rz, b = H * dy, den = a * e - b * b;
    s = den > 1e-9 ? Math.max(0, Math.min(1, (b * f - c * e) / den)) : 0;
    t = e > 1e-9 ? (b * s + f) / e : 0;
    if (t < 0) { t = 0; s = Math.max(0, Math.min(1, -c / a)); } else if (t > 1) { t = 1; s = Math.max(0, Math.min(1, (b - c) / a)); }
  }
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(rx + dx * s, ry + dy * s - H * t, rz + dz * s);
}
/** Rayon (direction unitaire) contre une sphère : distance, ou -1. Départ à l'intérieur : 0. */
export function raySphere(ox, oy, oz, dx, dy, dz, x, y, z, r) {
  const a = ox - x, b = oy - y, c = oz - z, p = a * dx + b * dy + c * dz, q = a * a + b * b + c * c - r * r;
  if (q <= 0) return 0;
  const D = p * p - q;
  if (D < 0 || p > 0) return -1;
  return -p - Math.sqrt(D);
}
/** Rayon contre une capsule verticale (axe de y0 à y1, rayon r, extrémités rondes comprises DANS [y0 − r, y1 + r]) : distance, ou -1. */
export function rayPole(ox, oy, oz, dx, dy, dz, x, z, y0, y1, r) {
  const rx = ox - x, rz = oz - z, A = dx * dx + dz * dz, B = rx * dx + rz * dz, C = rx * rx + rz * rz - r * r;
  let best = -1;
  if (A > 1e-9) {
    const D = B * B - A * C;
    if (D >= 0) { const t = (-B - Math.sqrt(D)) / A, y = oy + dy * t; if (t >= 0 && y >= y0 && y <= y1) best = t; else if (C <= 0 && oy >= y0 && oy <= y1) return 0; }
  }
  const s0 = raySphere(ox, oy, oz, dx, dy, dz, x, y0, z, r), s1 = raySphere(ox, oy, oz, dx, dy, dz, x, y1, z, r);
  if (s0 >= 0 && (best < 0 || s0 < best)) best = s0;
  if (s1 >= 0 && (best < 0 || s1 < best)) best = s1;
  return best;
}

// ------------------------------------------------------------------------------------------------ onde au sol
/**
 * L'onde passe-t-elle sur le joueur pendant ce pas ? r0 → r1 = rayon avant et après, d = distance du joueur au centre,
 * hy = hauteur de ses pieds au-dessus du sol, h = hauteur de l'onde. Rend '' (pas encore ou déjà passée), 'jump' (sautée),
 * 'dodge' (roulade) ou 'hit'.
 */
export function waveTouch(r0, r1, d, hy, h, safe) {
  if (!(d > r0 && d <= r1)) return '';
  if (safe) return 'dodge';
  return hy > h * 0.6 ? 'jump' : 'hit'; // un peu de marge : l'œil juge au milieu de l'onde
}

// ------------------------------------------------------------------------------------------------ Grand Métronome
const RINGS = [[2], [1, 3], [1, 3]], FANS = [[], [2], [2]]; // temps (0..3) qui lancent une onde, selon l'étape du combat
/**
 * Machine du mini-boss. step(dt) remplit `ev` : beat (0..3 ou −1), ring (onde maintenant), fan (salve maintenant), hop (l'onde
 * part dans `hopLead` s), opened, closed ('time' | 'cap'), call (renforts). hurt(dmg, weak) rend l'aplomb perdu.
 */
/** Partition de la Diva : elle vocalise d'abord (trois boules en éventail), et son onde tombe en fin de mesure. */
export const DIVA_SCORE = { rings: [[3], [1, 3], [1, 3]], fans: [[1], [2], [0]] };
export function createBossClock(def, score = null) {
  const RG = score?.rings || RINGS, FN = score?.fans || FANS;
  const W = def.wave, hopLead = 0.6;
  const ev = { beat: -1, ring: false, hop: false, fan: false, opened: false, closed: '', call: false };
  const b = {
    phase: 'attack', t: 0, beat: -1, stage: 0, aplomb: def.aplomb, max: def.aplomb, took: 0, windows: 0, forced: 0, ev, hopLead, hopIn: -1,
    get k() { return Math.max(0, b.aplomb / b.max); },
    /** Durée d'un temps : il accélère à chaque étape. */
    get beatSec() { return W.beat * (W.tempo?.[Math.min(b.stage, W.tempo.length - 1)] ?? 1); },
    get open() { return b.phase === 'open'; },
    get rings() { return RG[Math.min(b.stage, RG.length - 1)]; },
    step(dt) {
      ev.beat = -1; ev.ring = ev.hop = ev.fan = ev.opened = ev.call = false; ev.closed = '';
      const t0 = b.t; b.t += dt;
      if (b.phase === 'attack') {
        const B = b.beatSec;
        const n = Math.min(W.beats - 1, Math.floor(b.t / B));
        if (n !== b.beat) { b.beat = n; ev.beat = n; if (b.rings.includes(n)) ev.ring = true; if (FN[Math.min(b.stage, FN.length - 1)].includes(n)) ev.fan = true; }
        b.hopIn = -1;
        for (const r of b.rings) { const at = r * B - hopLead; if (t0 <= Math.max(0, at) && b.t > Math.max(0, at)) ev.hop = true; if (b.t >= at && b.t < r * B) b.hopIn = r * B - b.t; }
        if (b.t >= W.beats * B) { b.phase = 'open'; b.t = 0; b.took = 0; b.windows++; ev.opened = true; }
      } else if (b.phase === 'open') {
        const full = b.took >= def.cap && b.t > 0.35;
        if (full || b.t >= def.open + b.forced) { b.forced = 0; ev.closed = full ? 'cap' : 'time'; b.phase = 'shut'; b.t = full ? -0.45 : 0; }
      } else if (b.phase === 'shut') { // il se redresse et claque son volet
        if (b.t >= 0.5) {
          b.t = 0; b.beat = -1;
          if (b.stage < def.stages.length && b.k <= def.stages[b.stage]) { b.stage++; b.phase = 'call'; ev.call = true; } else b.phase = 'attack';
        }
      } else if (b.phase === 'call' && b.t >= 1.8) { b.phase = 'attack'; b.t = 0; b.beat = -1; }
      return ev;
    },
    /** Filet : il s'ouvre aussitôt, `sec` de plus. Refusé pendant l'ouverture et l'appel. */
    force(sec) { if (b.phase !== 'attack') return false; b.phase = 'open'; b.t = 0; b.took = 0; b.windows++; b.forced = sec - def.open; ev.opened = true; return true; },
    hurt(dmg, weak) {
      if (b.phase === 'call') return 0;
      let d = dmg;
      if (b.phase !== 'open') d *= def.front;
      else { if (!weak) d *= 0.5; d = Math.min(d, Math.max(0, def.cap - b.took)); b.took += d; }
      d = Math.min(d, b.aplomb); b.aplomb -= d;
      return d;
    },
  };
  return b;
}
