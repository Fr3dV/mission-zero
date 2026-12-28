// Réalisateur du sauvetage d'un chat (joueur seulement ; vehicles/rescue.js) : des plans choisis à l'avance, surveillés pendant
// qu'ils tournent. Un plan = des points à garder dans le cadre (fit) ; pour chacun, on classe les meilleures places de caméra
// (LIST), en étalant la recherche sur plusieurs images (SLICE). Une voiture, un passant ou un arbre passe devant : coupe franche vers la suivante.
//
// createCatCine(ctx) -> {
//   plan(name, spec)        à chercher (file d'attente) ; spec : { fit: [{x, y, z, w?, own?, who?, end?}], R: [m], H: [m], pref: rad|null,
//                           prefW, box: {x, y0, y1} (part de l'image, -1..1, laissée aux points), fov: [min, max] degrés, road (éviter la
//                           chaussée), man: {x, y, z} pompier de la nacelle (il ne doit pas cacher les points, sauf ceux à man: false), from: {x, y, z} point suivi au moment du cadrage, alt: nom du plan de rechange, cut: toujours une coupe franche }
//   go(name) -> bool        passe à ce plan dès qu'il est prêt (glissé si la voie est libre, coupe franche sinon)
//   follow(x, y, z)         point suivi, en direct ; watch(i, x, y, z, who) : point i (0..2) qui doit rester visible ; unwatch()
//   update(dt), stop(), clear(), on, shot, age (s dans le plan), people (gens à ne pas prendre pour des décors), truck }
// La caméra est écrite après celle du joueur (ordre des modules) ; la souris et le manche droit tournent la tête ; accélérer,
// reculer ou descendre rend la main. La touche d'action, elle, ne coupe jamais un plan.

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), smooth = (u) => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };
const wrap = (a) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;
const GLIDE = 1.3, KEEP = 9, AZ = 24;      // s : passage d'un plan à l'autre ; places gardées ; azimuts essayés
const CUT_MIN = 0.9, CUT_FAST = 0.35;      // s : entre deux coupes ; quand une voiture arrive sur la caméra
const SLICE = 3;                           // ms de recherche par image, au plus (un azimut au moins)
const CAR_NEAR = 1.3;                      // m : une voiture plus près que cela remplit l'image

let T0 = 0, T1 = 1;
/** Réduit [T0, T1] à la part du segment p + d·t comprise entre lo et hi ; faux s'il n'en reste rien. */
function slab(p, d, lo, hi) {
  if (Math.abs(d) < 1e-9) return p >= lo && p <= hi;
  const a = (lo - p) / d, b = (hi - p) / d;
  T0 = Math.max(T0, Math.min(a, b)); T1 = Math.min(T1, Math.max(a, b));
  return T0 <= T1;
}
/** Le segment a -> b passe-t-il dans la boîte du véhicule w, agrandie de m, avancé de `s` secondes ? */
export function carOnSegment(w, ax, ay, az, bx, by, bz, m, s = 0) {
  const px = w.pos.x + (w.vel?.x || 0) * s, pz = w.pos.z + (w.vel?.z || 0) * s, sn = Math.sin(w.yaw), cs = Math.cos(w.yaw), hw = w.spec.width * 0.5 + m, hl = w.spec.length * 0.5 + m;
  const x0 = (ax - px) * cs - (az - pz) * sn, z0 = (ax - px) * sn + (az - pz) * cs, x1 = (bx - px) * cs - (bz - pz) * sn, z1 = (bx - px) * sn + (bz - pz) * cs;
  T0 = 0; T1 = 1;
  return slab(x0, x1 - x0, -hw, hw) && slab(z0, z1 - z0, -hl, hl) && slab(ay, by - ay, w.pos.y - 0.2, w.pos.y + w.spec.height + m);
}
/** Le segment a -> b passe-t-il sur quelqu'un debout en (x, y, z) (rayon r) ? */
export function manOnSegment(p, ax, ay, az, bx, by, bz, r = 0.36) {
  const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1, t = clamp(((p.x - ax) * dx + (p.z - az) * dz) / L, 0, 1), y = ay + (by - ay) * t;
  return Math.hypot(ax + dx * t - p.x, az + dz * t - p.z) < r && y > p.y - 0.1 && y < p.y + 1.85;
}
/**
 * Cadre les points `fit` vus de c : écrit dans o le point visé (lx, ly, lz) et le champ vertical (fov, degrés) pour qu'ils tiennent
 * tous dans box. Rend false si c'est impossible dans [min, max] degrés, ou si un point est trop près.
 */
export function frame(c, fit, box, aspect, min, max, o) {
  let sx = 0, sz = 0; for (const p of fit) { sx += p.x; sz += p.z; }
  const base = Math.atan2(sx / fit.length - c.x, sz / fit.length - c.z);
  let a0 = 9, a1 = -9, e0 = 9, e1 = -9, hm = 0;
  for (const p of fit) {
    const dx = p.x - c.x, dz = p.z - c.z, h = Math.hypot(dx, dz); if (h < 1) return false;
    const a = wrap(Math.atan2(dx, dz) - base), e = Math.atan2(p.y - c.y, h); hm += h / fit.length;
    if (a < a0) a0 = a; if (a > a1) a1 = a; if (e < e0) e0 = e; if (e > e1) e1 = e;
  }
  if (a1 - a0 > 1.9 || e1 - e0 > 1.5) return false;
  const tx = Math.tan((a1 - a0) / 2) / (aspect * box.x), t0 = Math.tan(min * Math.PI / 360), em = (e0 + e1) / 2;
  let p = em, t = t0;
  for (let i = 0; i < 3; i++) { t = Math.max(t0, tx, (Math.tan(e1 - p) - Math.tan(e0 - p)) / (box.y1 - box.y0)); p = em - Math.atan(t * (box.y0 + box.y1) / 2); }
  const fov = Math.atan(t) * 360 / Math.PI;
  if (fov > max) return false;
  const a = base + (a0 + a1) / 2;
  o.lx = c.x + Math.sin(a) * hm; o.lz = c.z + Math.cos(a) * hm; o.ly = c.y + Math.tan(p) * hm; o.fov = fov;
  return true;
}

export function createCatCine(ctx) {
  const shots = new Map(), queue = [], people = [], C = { x: 0, y: 0, z: 0 }, F = { lx: 0, ly: 0, lz: 0, fov: 50 };
  const W = [0, 1, 2].map(() => ({ on: false, x: 0, y: 0, z: 0, who: null })), fol = { x: 0, y: 0, z: 0, set: false };
  const cam = { on: false, x: 0, y: 0, z: 0, lx: 0, ly: 0, lz: 0, ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0, t: 0, yaw: 0, pitch: 0, fov: 60, fov0: 60 };
  const bm = { on: false, ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0 };
  let wantT = 0, cur = null, place = null, want = null, truck = null, cutT = 9, badT = 0, shotT = 0, tick = 0, cuts = 0;
  const hit = (x, y, z, r) => !!ctx.collision?.test?.(x, z, r, y), leafy = (ax, ay, az, bx, by, bz) => !!ctx.cityEvents?.leafy?.(ax, ay, az, bx, by, bz);
  const cars = () => ctx.vehicles?.list || [], road = (x, z) => !!ctx.traffic?.graph?.onCarriageway?.(x, z, 0);

  // ------------------------------------------------------------------ ce qui cache
  /** Décor ou feuillage entre a et b, sauf sur les `end` derniers mètres ? */
  function blocked(a, bx, by, bz, end) {
    const dx = bx - a.x, dy = by - a.y, dz = bz - a.z, d = Math.hypot(dx, dy, dz) || 1, u1 = Math.max(0, 1 - end / d), n = Math.ceil(d * u1 / 0.55);
    for (let i = 1; i <= n; i++) { const u = u1 * i / n; if (hit(a.x + dx * u, a.y + dy * u, a.z + dz * u, 0.14)) return true; }
    return leafy(a.x, a.y, a.z, a.x + dx * u1, a.y + dy * u1, a.z + dz * u1);
  }
  /** Véhicule (maintenant ou dans s secondes) entre a et b ? own : le point est sur notre camion, il ne se cache pas lui-même. */
  function carBetween(a, bx, by, bz, own, s) {
    for (const w of cars()) {
      if (w.group?.visible === false || (own && w === truck) || Math.abs(w.pos.x - a.x) > 40 || Math.abs(w.pos.z - a.z) > 40) continue;
      if (carOnSegment(w, a.x, a.y, a.z, bx, by, bz, 0.12, s)) return true;
    }
    return false;
  }
  /** Une voiture sur la caméra (dans s secondes) ? */
  function carAt(c, s) {
    for (const w of cars()) if (w.group?.visible !== false && Math.abs(w.pos.x - c.x) < 30 && Math.abs(w.pos.z - c.z) < 30 && carOnSegment(w, c.x, c.y, c.z, c.x, c.y, c.z, w === truck ? 0.7 : CAR_NEAR, s)) return true;
    return false;
  }
  /** Un passant tout contre l'objectif, devant lui ? */
  function manAt(c) {
    const L = ctx.traffic?.pedestrians; if (!L) return false;
    const lx = c.lx - c.x, lz = c.lz - c.z, l = Math.hypot(lx, lz) || 1;
    for (let i = 0; i < L.length; i++) {
      const p = L[i]; if (!p.active) continue;
      const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz);
      if (d < 2 && Math.abs(p.y + 0.9 - c.y) < 1.5 && (d < 0.6 || (dx * lx + dz * lz) / (l * d) > 0.45)) return true;
    }
    return false;
  }
  /** Le bras de l'échelle à moins de m du segment p -> q ? (top < 1 : sans le bout du bras, où se tient la nacelle) */
  function nearBoom(p, q, m, top = 1) {
    if (!bm.on) return false;
    for (let i = 0; i <= 10; i++) {
      const u = i / 10, x = p.x + (q.x - p.x) * u, y = p.y + (q.y - p.y) * u, z = p.z + (q.z - p.z) * u, dx = bm.bx - bm.ax, dy = bm.by - bm.ay, dz = bm.bz - bm.az;
      const t = clamp(((x - bm.ax) * dx + (y - bm.ay) * dy + (z - bm.az) * dz) / (dx * dx + dy * dy + dz * dz || 1), 0, top);
      if (Math.hypot(bm.ax + dx * t - x, bm.ay + dy * t - y, bm.az + dz * t - z) < m) return true;
    }
    return false;
  }
  /** Une voiture tout près, dans le cadre : elle en remplit une bonne part. */
  function carFills(c) {
    const lx = c.lx - c.x, lz = c.lz - c.z, l = Math.hypot(lx, lz) || 1;
    for (const w of cars()) {
      if (w === truck || w.group?.visible === false) continue;
      const dx = w.pos.x - c.x, dz = w.pos.z - c.z, d = Math.hypot(dx, dz);
      if (d < 7.5 && Math.abs(w.pos.y - c.y) < 4 && (dx * lx + dz * lz) / (l * d) > 0.68) return true;
    }
    return false;
  }
  /** Notre camion tout contre la caméra C, dans le cadre (direction dx, dz de longueur H) : son avant bouche l'image. */
  function truckFills(dx, dz, H) {
    if (!truck?.spec) return false;
    const sn = Math.sin(truck.yaw), cs = Math.cos(truck.yaw), L = truck.spec.length * 0.5, t = clamp((C.x - truck.pos.x) * sn + (C.z - truck.pos.z) * cs, -L, L), X = truck.pos.x + sn * t - C.x, Z = truck.pos.z + cs * t - C.z, d = Math.hypot(X, Z);
    return d < 6.5 && (X * dx + Z * dz) / (d * H || 1) > 0.72;
  }
  function manBetween(a, bx, by, bz, who) {
    for (const p of people) if (p !== who && manOnSegment(p, a.x, a.y, a.z, bx, by, bz)) return true;
    const L = ctx.traffic?.pedestrians;
    if (L) for (let i = 0; i < L.length; i++) { const p = L[i]; if (p.active && Math.abs(p.x - a.x) < 9 && Math.abs(p.z - a.z) < 9 && manOnSegment(p, a.x, a.y, a.z, bx, by, bz)) return true; }
    return false;
  }
  const inLeaf = (c, m) => leafy(c.x - m, c.y, c.z, c.x + m, c.y, c.z) || leafy(c.x, c.y, c.z - m, c.x, c.y, c.z + m) || leafy(c.x, c.y - m * 0.5, c.z, c.x, c.y + m, c.z);

  // ------------------------------------------------------------------ choix des places
  /** Note de la place C pour le plan S (F : son cadrage) ; -Infinity si elle est exclue ; floor : inutile d'aller plus loin en dessous. */
  function rate(S, R, h, floor) {
    const asp = ctx.camera.aspect || 1.6;
    if (!frame(C, S.fit, S.box, asp, S.fov[0], S.fov[1], F)) return -Infinity;
    const a = Math.atan2(C.x - S.cx, C.z - S.cz);
    let s = -Math.abs(F.fov - 44) * 0.05 - R * 0.05 - Math.abs(h - S.H[0]) * 0.35;
    if (S.pref !== null) { let m = -1; for (const p of S.pref) m = Math.max(m, Math.cos(a - p)); s += S.prefW * m; }
    if (s < floor) return s;
    const g = ctx.heightAt?.(C.x, C.z, C.y); if (Number.isFinite(g) && C.y < g + 0.45) return -Infinity;
    if (hit(C.x, C.y, C.z, 0.55) || inLeaf(C, 1.5) || carAt(C, 0)) return -Infinity;
    for (const p of S.fit) { // chacun compte ; un point principal caché élimine presque la place
      if (blocked(C, p.x, p.y, p.z, p.end ?? 0.5)) s -= 9 * (p.w ?? 1); else if (carBetween(C, p.x, p.y, p.z, p.own, 0)) s -= 6 * (p.w ?? 1);
      if (manBetween(C, p.x, p.y, p.z, p.who || null) || (S.man && p.man !== false && manOnSegment(S.man, C.x, C.y, C.z, p.x, p.y, p.z, 0.38))) s -= 5 * (p.w ?? 1);
      if (s < floor) return s;
    }
    // bords de l'image : ni feuillage, ni mur, ni tronc tout près de l'objectif
    const dx = F.lx - C.x, dy = F.ly - C.y, dz = F.lz - C.z, d = Math.hypot(dx, dy, dz) || 1, H = Math.hypot(dx, dz) || 1, ty = Math.tan(F.fov * Math.PI / 360) * d, tx = ty * asp, L = 0.75;
    for (const [i, j] of EDGES) {
      const X = C.x + (dx - dz / H * tx * i) * L, Y = C.y + (dy + ty * j) * L, Z = C.z + (dz + dx / H * tx * i) * L;
      if (leafy(C.x, C.y, C.z, X, Y, Z)) s -= 1.7;
      if (j <= 0) for (const u of [0.25, 0.5, 0.8]) if (hit(C.x + (X - C.x) * u, C.y + (Y - C.y) * u, C.z + (Z - C.z) * u, 0.2)) { s -= u < 0.4 ? 2 : 0.9; break; }
      if (carBetween(C, X, Y, Z, false, 0)) s -= 0.8;
    }
    for (const p of S.man ? [...people, S.man] : people) { // quelqu'un tout près, dans le cadre ou à son bord (un bras qui applaudit) : trop gros
      const X = p.x - C.x, Z = p.z - C.z, q = Math.hypot(X, Z); if (q > 3.2 || Math.abs(p.y + 1 - C.y) > 1.9) continue;
      if (q < 0.9 || Math.acos(clamp((X * dx + Z * dz) / (q * H), -1, 1)) < Math.atan(tx / d) + Math.atan(0.75 / q)) s -= q < 2.4 ? 6 : 4.5;
    }
    if (truckFills(dx, dz, H)) s -= 3;
    if (carFills({ x: C.x, y: C.y, z: C.z, lx: F.lx, lz: F.lz })) s -= 3.5;
    // réverbères et poteaux : leur pied suffit à les trouver
    if (Number.isFinite(g)) for (let i = 1; i < H - 1.2; i += 0.6) if (hit(C.x + dx * i / H, g + 1, C.z + dz * i / H, 0.3)) { s -= i < 4 ? 1.6 : 0.7; }
    // la chaussée : une voiture finirait par y passer
    if (S.road) { if (road(C.x, C.z)) s -= 2.6; for (const u of [0.35, 0.65, 0.9]) if (road(C.x + dx * u, C.z + dz * u)) { s -= 2; break; } }
    return s;
  }
  const EDGES = [[-0.85, 0], [0.85, 0], [-0.8, 0.8], [0.8, 0.8], [0, 0.85], [-0.8, -0.7], [0.8, -0.7]];
  /** Avance la recherche du plan S, un azimut à la fois ; vrai quand elle est finie. */
  function search(S) {
    const t0 = performance.now(), best = S.best;
    if (!S.az) { S.cx = S.cy = S.cz = 0; for (const p of S.fit) { S.cx += p.x / S.fit.length; S.cy += p.y / S.fit.length; S.cz += p.z / S.fit.length; } }
    do {
      const a = S.az * Math.PI * 2 / AZ; let b = null, bs = S.min; // (la meilleure place de cet azimut)
      for (const R of S.R) for (const h of S.H) {
        C.x = S.cx + Math.sin(a) * R; C.z = S.cz + Math.cos(a) * R; C.y = S.cy + h;
        const s = rate(S, R, h, bs);
        if (s > bs) { bs = s; b = { x: C.x, y: C.y, z: C.z, lx: F.lx, ly: F.ly, lz: F.lz, fov: F.fov, s, a }; }
      }
      if (b) best.push(b);
    } while (++S.az < AZ && performance.now() - t0 < SLICE);
    if (S.az < AZ) return false;
    best.sort((p, q) => q.s - p.s); if (best.length > KEEP) best.length = KEEP;
    S.list = best; S.ready = true; return true;
  }

  // ------------------------------------------------------------------ en direct
  /** Ce qui gâche la place c maintenant : 0 rien, 1 un point surveillé est caché, 2 une voiture ou un passant est dessus (ou y arrive). fine : décor compris. */
  function spoiled(c, fine) {
    if (carAt(c, 0) || carAt(c, 0.45) || manAt(c) || nearBoom(c, c, 1.7)) return 2;
    if (carFills(c)) return 1;
    for (const p of W) if (p.on && nearBoom(c, p, 0.75, 0.8)) return 1; // (le bras passe devant l'enfant ou le chat)
    for (const p of W) if (p.on && (carBetween(c, p.x, p.y, p.z, false, 0) || manBetween(c, p.x, p.y, p.z, p.who) || (fine && blocked(c, p.x, p.y, p.z, 0.55)))) return 1;
    return 0;
  }
  /** Meilleure place encore bonne du plan S (hors `not`) ; à défaut, la moins mauvaise si force. */
  function choose(S, not, force) {
    let worst = null;
    for (const c of S.list) { if (c === not) continue; const b = spoiled(c, true) || (carAt(c, 1.1) ? 1 : 0); if (!b) return c; if (!worst && b < 2) worst = c; }
    return force ? worst || S.list[0] || null : null;
  }
  /** Rien entre la caméra et la place c ? (sinon, coupe franche) */
  function way(c) {
    if (Math.hypot(c.x - cam.x, c.y - cam.y, c.z - cam.z) > 14 || nearBoom(cam, c, 2) || blocked(cam, c.x, c.y, c.z, 0) || carBetween(cam, c.x, c.y, c.z, false, 0)) return false;
    C.x = (cam.x + c.x) / 2; C.y = (cam.y + c.y) / 2; C.z = (cam.z + c.z) / 2; return !inLeaf(C, 1);
  }
  function setPlace(S, c, glide) {
    if (!cam.on) {
      const p = ctx.camera.position, e = ctx.camera.matrixWorld.elements;
      cam.x = p.x; cam.y = p.y; cam.z = p.z; cam.lx = p.x - e[8] * 9; cam.ly = p.y - e[9] * 9; cam.lz = p.z - e[10] * 9; cam.fov = ctx.camera.fov; cam.yaw = cam.pitch = 0; cam.on = true;
    }
    cam.ax = cam.x; cam.ay = cam.y; cam.az = cam.z; cam.bx = cam.lx; cam.by = cam.ly; cam.bz = cam.lz; cam.fov0 = cam.fov;
    cam.t = glide && way(c) ? 0 : GLIDE;
    if (cam.t) { cam.yaw = cam.pitch = 0; cuts++; }
    if (S !== cur) { shotT = 0; S.age = 1; }
    cur = S; place = c; cutT = 0; badT = 0;
  }
  function stop() {
    want = null; wantT = 0; if (!cam.on) return;
    cam.on = false; cur = place = null;
    const rig = ctx.player?.camera, v = truck, d = v ? Math.hypot(cam.x - v.pos.x, cam.y - v.pos.y, cam.z - v.pos.z) : 99;
    if (d > 13 && rig?.snap) { rig.snap(); return; }
    ctx.camera.position.set(cam.x, cam.y, cam.z); rig?.transition?.();
  }
  /** Les promeneurs ne traversent pas le plan (ni ceux qui viennent) : ils s'arrêtent au bord et regardent. */
  function clearWay() {
    const hold = ctx.traffic?.holdPeds; if (!hold) return;
    for (const p of W) if (p.on) hold(place.x, place.z, p.x, p.z, 2, place.y - 1);
    const kid = people[0]; if (kid) hold(kid.x, kid.z, kid.x, kid.z, 2.6, kid.y);
    for (const [, n] of shots) { const c = n.ready && n !== cur && n.age === 0 ? n.list[0] : null; if (c) hold(c.x, c.z, c.lx, c.lz, 2.2, n.fit[n.fit.length - 1].y); }
  }
  function update(dt) {
    if (queue.length) { if (search(queue[0])) queue.shift(); tick = 0; }
    if (want && ctx.camera && ctx.player?.camera) {
      const S = shots.get(want);
      if (!S) want = null;
      else if (S.ready) {
        if (!S.list.length) { want = S.alt && S.alt !== want ? S.alt : null; if (!want && !cam.on) return; } else if (!wantT || tick === 4) {
          // aucune place libre dans le plan suivant (le bras passe, une voiture…) mais le plan en cours est encore bon : on y reste, deux secondes au plus (moins avant le saut)
          const late = wantT > (S.name === 'saut' ? 0.7 : 2) || !cam.on, c = choose(S, null, late || spoiled(place, true) > 0);
          if (c || late) { want = null; wantT = 0; if (c) setPlace(S, c, !S.cut); } else wantT = Math.max(wantT, 1e-3);
        }
        if (want) wantT += dt;
      }
    }
    if (!cam.on) return;
    const pl = ctx.player, st = pl?.input?.state, v = truck;
    if (pl?.vehicle !== v || (st && (st.throttle > 0.05 || st.brake > 0.05)) || Math.abs(v?.speed || 0) > 0.8) { stop(); return; }
    if (pl.photo?.on) return;
    shotT += dt; cutT += dt; cam.t += dt;
    // surveillance : voitures et passants à chaque image, décor de temps en temps
    const b = spoiled(place, (tick = (tick + 1) % 8) === 0);
    if (b) { badT += dt * (tick === 0 ? 8 : 1); if ((b === 2 && cutT > CUT_FAST) || (badT > 0.14 && cutT > CUT_MIN)) { const c = choose(cur, place, b === 2); if (c) setPlace(cur, c, false); badT = 0; } } else if (tick === 0) badT = 0;
    if (tick === 0) clearWay();
    const S = place, f = cur.from, k = fol.set && f ? 1 : 0, Lx = S.lx + (k ? fol.x - f.x : 0), Ly = S.ly + (k ? fol.y - f.y : 0), Lz = S.lz + (k ? fol.z - f.z : 0);
    const u = smooth(cam.t / GLIDE), w = shotT * 0.32, sw = Math.min(1, shotT / 3), al = Math.atan2(Lx - S.x, Lz - S.z), m = Math.sin(w) * 0.22 * sw; // (respiration : quelques centimètres)
    cam.x = cam.ax + (S.x - Math.cos(al) * m - cam.ax) * u; cam.y = cam.ay + (S.y + Math.sin(w * 1.3) * 0.08 * sw - cam.ay) * u; cam.z = cam.az + (S.z + Math.sin(al) * m - cam.az) * u;
    cam.lx = cam.bx + (Lx - cam.bx) * u; cam.ly = cam.by + (Ly - cam.by) * u; cam.lz = cam.bz + (Lz - cam.bz) * u;
    if (st) {
      cam.yaw = clamp(cam.yaw - st.lookDX * 0.0022, -1.2, 1.2); cam.pitch = clamp(cam.pitch - st.lookDY * 0.0022, -0.7, 0.6);
      if (pl.input.idleLook > 1.4) { const e = Math.exp(-2.4 * dt); cam.yaw *= e; cam.pitch *= e; }
    }
    const dx = cam.lx - cam.x, dy = cam.ly - cam.y, dz = cam.lz - cam.z, ya = Math.atan2(dx, dz) + cam.yaw, el = clamp(Math.atan2(dy, Math.hypot(dx, dz)) + cam.pitch, -1.4, 1.4), c = ctx.camera;
    c.position.set(cam.x, cam.y, cam.z);
    c.lookAt(cam.x + Math.sin(ya) * Math.cos(el), cam.y + Math.sin(el), cam.z + Math.cos(ya) * Math.cos(el));
    cam.fov = cam.fov0 + (S.fov - cam.fov0) * u;
    if (Math.abs(c.fov - cam.fov) > 0.02) { c.fov = cam.fov; c.updateProjectionMatrix(); }
    c.updateMatrixWorld(true);
  }

  return {
    people,
    set truck(v) { truck = v; },
    plan(name, spec) { const S = { R: [6], H: [0.6], pref: null, prefW: 2, box: { x: 0.7, y0: -0.6, y1: 0.6 }, fov: [34, 60], road: false, cut: false, from: null, alt: '', min: -8, list: [], best: [], az: 0, ready: false, age: 0, cx: 0, cy: 0, cz: 0, ...spec, name }; const o = shots.get(name), i = queue.indexOf(o); if (i >= 0) queue.splice(i, 1); shots.set(name, S); queue.push(S); },
    /** Le bras de l'échelle, de la tourelle à la nacelle : la caméra ne s'en approche pas, ne passe pas au travers. */
    boom(ax, ay, az, bx, by, bz) { bm.on = true; bm.ax = ax; bm.ay = ay; bm.az = az; bm.bx = bx; bm.by = by; bm.bz = bz; },
    go(name) { for (let S = shots.get(name), i = 0; S?.ready && !S.list.length && S.alt && i < 4; i++) { name = S.alt; S = shots.get(name); } if (cur?.name === name && cam.on) return true; if (want !== name) wantT = 0; want = name; return shots.has(name); },
    follow(x, y, z) { fol.x = x; fol.y = y; fol.z = z; fol.set = true; },
    watch(i, x, y, z, who = null) { const p = W[i]; p.on = true; p.x = x; p.y = y; p.z = z; p.who = who; },
    unwatch() { for (const p of W) p.on = false; fol.set = false; },
    update, stop,
    /** Oublie les plans (la caméra en cours reste où elle est). */
    clear() { shots.clear(); queue.length = 0; want = null; wantT = 0; people.length = 0; bm.on = false; for (const p of W) p.on = false; fol.set = false; },
    get on() { return cam.on; }, get shot() { return cam.on && cur ? cur.name : ''; }, get age() { return cam.on ? shotT : 0; },
    _debug: { shots, cam, spoiled, get place() { return place; }, get cuts() { return cuts; } },
  };
}
