// Collisions statiques 2D (plan XZ) avec grille spatiale.
// Les obstacles sont des boîtes orientées (OBB) ou des cercles, avec une plage verticale [bottom, top].
const CELL = 40;
const grid = new Map();
let nextId = 1;
let stamp = 0; // numéro du rayon en cours : une forme présente dans plusieurs cellules n'est testée qu'une fois
const key = (cx, cz) => cx * 73856093 ^ cz * 19349663;

function cellsFor(s) {
  const r = s.kind === 'circle' ? s.r : Math.hypot(s.hw, s.hd);
  const x0 = Math.floor((s.x - r) / CELL), x1 = Math.floor((s.x + r) / CELL);
  const z0 = Math.floor((s.z - r) / CELL), z1 = Math.floor((s.z + r) / CELL);
  const out = [];
  for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) out.push(key(cx, cz));
  return out;
}
function insert(s) {
  s.id = nextId++;
  s.cells = cellsFor(s);
  for (const k of s.cells) {
    let a = grid.get(k);
    if (!a) grid.set(k, (a = []));
    a.push(s);
  }
  return s;
}

export const collision = {
  /** Boîte orientée. x,z = centre ; hw,hd = demi-largeur (X local) / demi-profondeur (Z local) ; rot = rotation Y (rad). */
  addBox({ x, z, hw, hd, rot = 0, bottom = -Infinity, top = Infinity, tag = '', data = null }) {
    return insert({ kind: 'box', x, z, hw, hd, rot, cos: Math.cos(rot), sin: Math.sin(rot), bottom, top, tag, data, rs: 0 });
  },
  addCircle({ x, z, r, bottom = -Infinity, top = Infinity, tag = '', data = null }) {
    return insert({ kind: 'circle', x, z, r, bottom, top, tag, data, rs: 0 });
  },
  remove(s) {
    if (!s?.cells) return;
    for (const k of s.cells) {
      const a = grid.get(k);
      if (!a) continue;
      const i = a.indexOf(s);
      if (i >= 0) a.splice(i, 1);
    }
    s.cells = null;
  },
  clear() { grid.clear(); },

  /**
   * Repousse un cercle (x,z,r) à hauteur y hors des obstacles.
   * @returns {{x:number,z:number,hit:boolean,nx:number,nz:number,tag:string,shape:object|null}} position corrigée + normale du dernier contact.
   * `shape` = l'obstacle touché (champs x, z, tag, data) : le passer à collision.remove(shape) pour le supprimer.
   */
  resolveCircle(x, z, r, y = 0.5) {
    let hit = false, nx = 0, nz = 0, tag = '', shape = null;
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      const x0 = Math.floor((x - r) / CELL), x1 = Math.floor((x + r) / CELL);
      const z0 = Math.floor((z - r) / CELL), z1 = Math.floor((z + r) / CELL);
      for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
        const a = grid.get(key(cx, cz));
        if (!a) continue;
        for (const s of a) {
          if (y < s.bottom || y > s.top) continue;
          let px, pz;
          if (s.kind === 'circle') {
            const dx = x - s.x, dz = z - s.z, d = Math.hypot(dx, dz), min = r + s.r;
            if (d >= min) continue;
            const ux = d > 1e-6 ? dx / d : 1, uz = d > 1e-6 ? dz / d : 0;
            px = ux * (min - d); pz = uz * (min - d);
          } else {
            // passage en repère local de la boîte
            const dx = x - s.x, dz = z - s.z;
            const lx = dx * s.cos - dz * s.sin, lz = dx * s.sin + dz * s.cos;
            const qx = Math.max(-s.hw, Math.min(s.hw, lx)), qz = Math.max(-s.hd, Math.min(s.hd, lz));
            let ox = lx - qx, oz = lz - qz;
            const d = Math.hypot(ox, oz);
            let plx, plz;
            if (d > 1e-6) {
              if (d >= r) continue;
              plx = (ox / d) * (r - d); plz = (oz / d) * (r - d);
            } else {
              // centre à l'intérieur : sortir par la face la plus proche
              const ex = s.hw - Math.abs(lx), ez = s.hd - Math.abs(lz);
              if (ex < ez) { plx = Math.sign(lx || 1) * (ex + r); plz = 0; }
              else { plx = 0; plz = Math.sign(lz || 1) * (ez + r); }
            }
            px = plx * s.cos + plz * s.sin; pz = -plx * s.sin + plz * s.cos;
          }
          x += px; z += pz;
          const l = Math.hypot(px, pz) || 1;
          nx = px / l; nz = pz / l; hit = true; moved = true; tag = s.tag; shape = s;
        }
      }
      if (!moved) break;
    }
    return { x, z, hit, nx, nz, tag, shape };
  },
  /** true si le cercle touche un obstacle. */
  test(x, z, r, y = 0.5) { return this.resolveCircle(x, z, r, y).hit; },

  /**
   * Rayon exact contre les obstacles statiques (missions armées) : premier obstacle rencontré depuis (x0, y0, z0) dans la
   * direction UNITAIRE (dx, dy, dz), à `max` mètres au plus. Rien n'est alloué : le résultat est écrit dans `out`
   * { t, shape, tag, ax } (ax : 0 = face ±X locale, 1 = ±Z locale, 2 = dessus ou dessous). skip = { tag: 1 } facultatif.
   * Un départ à l'intérieur d'une forme l'ignore. Le SOL et les VÉHICULES n'y sont pas : ctx.heightAt et rayVehicles().
   */
  ray(x0, y0, z0, dx, dy, dz, max, out, skip) {
    const h = Math.hypot(dx, dz);
    let best = max;
    out.shape = null; out.tag = ''; out.ax = 0; stamp++;
    let cx = Math.floor(x0 / CELL), cz = Math.floor(z0 / CELL);
    const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
    let tx = dx ? ((cx + (dx > 0 ? 1 : 0)) * CELL - x0) / dx : Infinity, tz = dz ? ((cz + (dz > 0 ? 1 : 0)) * CELL - z0) / dz : Infinity;
    const ddx = dx ? CELL / Math.abs(dx) : Infinity, ddz = dz ? CELL / Math.abs(dz) : Infinity;
    for (let guard = 0; guard < 64; guard++) {
      const a = grid.get(key(cx, cz));
      if (a) for (let i = 0; i < a.length; i++) {
        const s = a[i];
        if (s.rs === stamp) continue;
        s.rs = stamp;
        if (skip && skip[s.tag]) continue;
        const top = s.top - (s.tag === 'parapet' ? 0.6 : s.tag === 'banc' ? 0.2 : 0); // collision plus haute que l'objet visible
        const ox = x0 - s.x, oz = z0 - s.z;
        let t0, t1, ax = 0;
        if (s.kind === 'circle') {
          const A = h * h;
          if (A < 1e-9) continue;
          const b = ox * dx + oz * dz, c = ox * ox + oz * oz - s.r * s.r, D = b * b - A * c;
          if (D < 0) continue;
          const q = Math.sqrt(D); t0 = (-b - q) / A; t1 = (-b + q) / A;
        } else {
          const lx = ox * s.cos - oz * s.sin, lz = ox * s.sin + oz * s.cos, vx = dx * s.cos - dz * s.sin, vz = dx * s.sin + dz * s.cos;
          t0 = -Infinity; t1 = Infinity;
          if (Math.abs(vx) < 1e-9) { if (Math.abs(lx) > s.hw) continue; } else { const p = (-s.hw - lx) / vx, q = (s.hw - lx) / vx; t0 = Math.min(p, q); t1 = Math.max(p, q); }
          if (Math.abs(vz) < 1e-9) { if (Math.abs(lz) > s.hd) continue; } else {
            const p = (-s.hd - lz) / vz, q = (s.hd - lz) / vz, lo = Math.min(p, q), hi = Math.max(p, q);
            if (lo > t0) { t0 = lo; ax = 1; }
            if (hi < t1) t1 = hi;
          }
        }
        if (Math.abs(dy) < 1e-9) { if (y0 < s.bottom || y0 > top) continue; } else {
          const p = (s.bottom - y0) / dy, q = (top - y0) / dy, lo = Math.min(p, q), hi = Math.max(p, q);
          if (lo > t0) { t0 = lo; ax = 2; }
          if (hi < t1) t1 = hi;
        }
        if (t0 > t1 || t1 < 0 || t0 < 0 || t0 >= best) continue; // départ à l'intérieur : ignoré
        best = t0; out.shape = s; out.tag = s.tag; out.ax = ax;
      }
      const tn = Math.min(tx, tz);
      if (tn > best) break;
      if (tx < tz) { cx += sx; tx += ddx; } else { cz += sz; tz += ddz; }
    }
    out.t = best;
    return out.shape !== null;
  },
};

/**
 * Rayon contre les véhicules (absents de la grille ci-dessus) : boîtes orientées de `list` (ctx.vehicles.list, chacune
 * { pos, yaw, spec: { width, length, height } }). Partagé par les tirs du joueur (gameplay/arms.js) et par les adversaires
 * (gameplay/foes.js) : ligne de vue, boules, tirs. Direction UNITAIRE ; écrit out { t, vehicle, nx, ny, nz } (normale de la face)
 * sans rien allouer et rend true si un véhicule est touché avant `max`. Un départ à l'intérieur d'une caisse l'ignore.
 * `skip` : véhicule à ignorer (celui de l'appelant), facultatif.
 */
export function rayVehicles(list, x0, y0, z0, dx, dy, dz, max, out, skip) {
  let best = max;
  out.vehicle = null; out.nx = 0; out.ny = 0; out.nz = 0;
  if (list) for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (!o || o === skip || !o.pos) continue;
    const ox = x0 - o.pos.x, oz = z0 - o.pos.z, sp = o.spec || EMPTY;
    const hw = (sp.width || 1.8) / 2, hd = (sp.length || 4.2) / 2, r = hw + hd;
    // écart rapide : le rayon passe-t-il à portée du cercle qui contient la caisse ?
    const along = -(ox * dx + oz * dz);
    if (along < -r || along > best + r) continue;
    if (ox * ox + oz * oz > (best + r) * (best + r)) continue;
    const c = Math.cos(o.yaw || 0), s = Math.sin(o.yaw || 0);
    const lx = ox * c - oz * s, lz = ox * s + oz * c, vx = dx * c - dz * s, vz = dx * s + dz * c;
    const y = o.pos.y || 0, top = y + (sp.height || 1.45);
    let t0 = -Infinity, t1 = Infinity, ax = -1, sg = 1;
    if (Math.abs(vx) < 1e-9) { if (Math.abs(lx) > hw) continue; } else {
      const p = (-hw - lx) / vx, q = (hw - lx) / vx;
      t0 = Math.min(p, q); t1 = Math.max(p, q); ax = 0; sg = vx > 0 ? -1 : 1;
    }
    if (Math.abs(vz) < 1e-9) { if (Math.abs(lz) > hd) continue; } else {
      const p = (-hd - lz) / vz, q = (hd - lz) / vz, lo = Math.min(p, q), hi = Math.max(p, q);
      if (lo > t0) { t0 = lo; ax = 1; sg = vz > 0 ? -1 : 1; }
      if (hi < t1) t1 = hi;
    }
    if (Math.abs(dy) < 1e-9) { if (y0 < y || y0 > top) continue; } else {
      const p = (y - y0) / dy, q = (top - y0) / dy, lo = Math.min(p, q), hi = Math.max(p, q);
      if (lo > t0) { t0 = lo; ax = 2; sg = dy > 0 ? -1 : 1; }
      if (hi < t1) t1 = hi;
    }
    if (t0 > t1 || t0 < 0 || t0 >= best) continue;
    best = t0; out.vehicle = o;
    // repère local → monde : X local = (cos, −sin), Z local = (sin, cos)
    out.nx = ax === 0 ? sg * c : ax === 1 ? sg * s : 0;
    out.ny = ax === 2 ? sg : 0;
    out.nz = ax === 0 ? -sg * s : ax === 1 ? sg * c : 0;
  }
  out.t = best;
  return out.vehicle !== null;
}
const EMPTY = {};
collision.rayVehicles = rayVehicles; // aussi par ctx.collision.rayVehicles(ctx.vehicles.list, …)
