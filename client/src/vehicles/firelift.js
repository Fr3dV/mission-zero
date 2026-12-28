// Extinction d'un incendie depuis la nacelle de la grande échelle, MÊME scène pour le joueur (gameplay/duty.js) et les secours
// IA (traffic/secours.js) : où poser la nacelle, le canon tenu par le pompier, le jet, et les plans de caméra du joueur.
//
// createFireLift(ctx, { cine }) -> {
//   begin(v, ev) -> bool          place trouvée devant la fenêtre ev.fx (hors des murs et des feuillages, canon dans l'axe) ; false : mal garé
//   advise(v, ev) -> { x, z, d } | null   où garer le camion pour que ça marche (d m, > 0 avancer, < 0 reculer), le long de sa rue
//   step(dt, eau, clé) -> phase   à chaque image : 'jacks' | 'raise' | 'turn' | 'reach' | 'there' ; eau : la gâchette du canon
//   flowing                       l'eau sort (l'appelant baisse alors le feu : cityEvents.douse)
//   finish()                      feu éteint : on reste HOLD_END s sur la façade noircie, puis tout se range (update)
//   cancel(vite), update(dt), active, ending, dispose() }
// Caméra (cine, joueur seulement) : plan large pendant que l'échelle se dresse, plan proche derrière l'épaule du pompier
// pendant l'arrosage. Elle est écrite après celle du joueur (ordre des modules : player, vehicles, traffic, gameplay) ; la
// souris et le manche droit tournent toujours la tête ; accélérer ou reculer rend la main.
import { solve, tip, DECK_Y, PIV_Y, TURRET_Z, BASKET } from './aerial.js';
import { jetArc } from '../gameplay/firepure.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), smooth = (u) => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };
const wrap = (a) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;
const fin = Number.isFinite;
const NOZ = 1.26;                      // m : le canon au-dessus du plancher de la nacelle
const OUTS = [4.6, 5.8, 3.6, 7.4, 9.4], SIDES = [0, 1.6, -1.6, 3.2, -3.2, 5, -5, 7, -7], DYS = [-2.3, -1.3, -0.2, 1.2, 2.8, 4.4]; // m : devant le mur, de côté, plancher vu du centre de la fenêtre
const SHIFTS = [3, -3, 6, -6, 9, -9, 12, -12, 15, -15, 18, -18, 21, -21, 24, -24, 28, -28]; // m : déplacements du camion essayés pour le conseil
const OK_COST = 22, OK_PATH = 9;
const HOLD_END = 3.6;                  // s devant la façade éteinte
const GLIDE = 1.5;                     // s : passage d'un plan à l'autre
export const POWER = 1.7;              // force du jet (gameplay/eventsfx.js spray)

export function createFireLift(ctx, opts = {}) {
  let v = null, ev = null, ae = null, k = 0, T = 6, phase = '', t = 0, endT = 0, key = 'canon', jet = false, flow = false, ready = 0;
  const P = { x: 0, y: 0, z: 0 }, C = { x: 0, y: 0, z: 0 }, tur = { x: 0, y: 0, z: 0 }, to = { x: 0, y: 0, z: 0, nx: 0, nz: 1 }, noz = { x: 0, y: 0, z: 0 }, arc = { T: 1, vx: 0, vy: 0, vz: 0, d: 0 };
  const sol = { az: 0, el: 0, ext: 0, short: 0, close: 0 }, pt = { x: 0, y: 0, z: 0 };
  const hit = (x, y, z, r) => !!ctx.collision?.test?.(x, z, r, y);
  const leafy = (ax, ay, az, bx, by, bz) => !!ctx.cityEvents?.leafy?.(ax, ay, az, bx, by, bz);

  // ------------------------------------------------------------------ où poser la nacelle
  /** Normale du mur (vers la rue) : celle de l'événement ; à défaut, de la fenêtre vers le camion. */
  function wall(e, out) {
    const f = e.fx; let nx = f.nx, nz = f.nz;
    if (!fin(nx) || !fin(nz)) { nx = tur.x - f.x; nz = tur.z - f.z; const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l; }
    out.nx = nx; out.nz = nz;
  }
  /** Coût de la place c pour une tourelle posée en `tur`, camion de lacet yaw : Infinity si la nacelle ne peut pas y être. */
  function cost(c, yaw, f, best) {
    const dx = c.x - tur.x, dz = c.z - tur.z, r = Math.hypot(dx, dz);
    if (r < 3) return Infinity;
    // articulation : BASKET.fwd en arrière du plancher, sur le même rayon
    const s = Math.sin(yaw), co = Math.cos(yaw), g = (r - BASKET.fwd) / r, lx = (dx * co - dz * s) * g, lz = (dx * s + dz * co) * g, ly = c.y - BASKET.floor - tur.y;
    solve(lx, ly, lz, sol); tip(sol.az, sol.el, sol.ext, pt);
    if (Math.hypot(pt.x - lx, pt.y - ly, pt.z - lz) > 0.2) return Infinity;
    // canon : le jet part à moins de CANNON_YAW de l'axe de la nacelle
    const a = Math.abs(wrap(Math.atan2(f.x - c.x, f.z - c.z) - Math.atan2(dx, dz)));
    if (a > 1.05) return Infinity;
    const d = Math.hypot(f.x - c.x, f.y - c.y - NOZ, f.z - c.z);
    let w = Math.max(0, a - 0.55) * 9 + Math.abs(d - 5.6) * 1.1 + Math.abs(c.y - f.y + 1.9) * 0.9;
    if (w >= best) return Infinity;
    if (hit(c.x, c.y + 0.3, c.z, 1.15) || hit(c.x, c.y + 1.6, c.z, 0.75)) return Infinity;
    for (let i = 1; i < 4; i++) { const u = i / 4; if (hit(c.x + (f.x + to.nx * 0.5 - c.x) * u, c.y + NOZ + (f.y - c.y - NOZ) * u, c.z + (f.z + to.nz * 0.5 - c.z) * u, 0.15)) return Infinity; }
    for (let i = 5; i < 20; i++) { const u = i / 20; if (hit(tur.x + dx * u, tur.y + (c.y - BASKET.floor - tur.y) * u, tur.z + dz * u, 0.4)) { w += 14; break; } }
    if (w >= best) return Infinity;
    // feuillage : ni la nacelle dedans, ni le jet au travers ; l'échelle, on évite
    if (leafy(c.x - 1.2, c.y + 0.9, c.z, c.x + 1.2, c.y + 0.9, c.z)) return Infinity;
    if (leafy(c.x, c.y + NOZ, c.z, f.x, f.y, f.z)) w += 18;
    if (leafy(tur.x, tur.y, tur.z, c.x - dx * 0.12, c.y - 0.3, c.z - dz * 0.12)) w += 5;
    return w;
  }
  const LIST = [];
  /** Meilleures places (au plus `keep`, dans LIST) pour la tourelle `tur`, lacet yaw ; keep = 1 : y en a-t-il une bonne ? */
  function seek(yaw, e, keep) {
    const f = e.fx, gx = -to.nz, gz = to.nx; // (le long du mur)
    LIST.length = 0;
    let best = OK_COST;
    for (const o of OUTS) for (const l of SIDES) for (const dy of DYS) {
      C.x = f.x + to.nx * o + gx * l; C.z = f.z + to.nz * o + gz * l; C.y = f.y + dy;
      if (C.y < tur.y - DECK_Y - PIV_Y + 1.6) continue;
      const w = cost(C, yaw, f, keep > 1 ? OK_COST : best) + Math.abs(l) * 0.12;
      if (!(w < OK_COST)) continue;
      if (w < best) best = w;
      if (keep > 1) LIST.push({ x: C.x, y: C.y, z: C.z, c: w }); else if (w < OK_COST - 6) return true; // (conseil : une seule bonne place suffit)
    }
    LIST.sort((a, b) => a.c - b.c);
    if (LIST.length > keep) LIST.length = keep;
    return LIST.length > 0;
  }
  function begin(veh, e) {
    cancel(true);
    const a = veh?.group?.userData?.aerial || null;
    if (!a || !e?.fx || !fin(e.fx.x)) return false;
    a.turretAt(tur); wall(e, to); a.guard = null;
    seek(veh.yaw, e, 6);
    let b = OK_COST, found = false;
    for (const c of LIST) { // (départagées par le trajet : ni mur ni toit touchés en chemin)
      if (c.c >= b || a.check(c).gap > 0.4) continue;
      const w = a.plan(c, null).cost;
      if (w > OK_PATH || c.c + w >= b) continue;
      b = c.c + w; P.x = c.x; P.y = c.y; P.z = c.z; found = true;
    }
    LIST.length = 0;
    if (!found) return false;
    v = veh; ev = e; ae = a; k = 0; phase = 'up'; t = 0; endT = 0; ready = 0; flow = jet = false;
    T = clamp(a.plan(P, null).T * 0.72, 4, 9);
    if (opts.cine) startCine();
    return true;
  }
  const tip_ = { x: 0, z: 0, d: 0 };
  function advise(veh, e) {
    const a = veh?.group?.userData?.aerial;
    if (!a || !e?.fx) return null;
    a.turretAt(tur); wall(e, to);
    const x0 = tur.x, y0 = tur.y, z0 = tur.z, fx = -Math.sin(veh.yaw), fz = -Math.cos(veh.yaw), hw = (veh.spec?.width || 2.5) * 0.5, hl = (veh.spec?.length || 9) * 0.5;
    const road = (x, z) => { const G = ctx.traffic?.graph; return !G?.onCarriageway || G.onCarriageway(x, z, 0); };
    let out = null;
    for (const d of SHIFTS) {
      const cx = veh.pos.x + fx * d, cz = veh.pos.z + fz * d, g = ctx.heightAt ? ctx.heightAt(cx, cz, veh.pos.y + 0.5) : veh.pos.y;
      if (!road(cx, cz) || !road(cx + fx * hl, cz + fz * hl) || hit(cx, g + 1, cz, hw) || hit(cx + fx * hl * 0.7, g + 1, cz + fz * hl * 0.7, hw) || hit(cx - fx * hl * 0.7, g + 1, cz - fz * hl * 0.7, hw)) continue;
      tur.x = x0 + fx * d; tur.z = z0 + fz * d; tur.y = y0 + (fin(g) ? g - veh.pos.y : 0);
      if (seek(veh.yaw, e, 1)) { tip_.x = cx; tip_.z = cz; tip_.d = d; out = tip_; break; }
    }
    LIST.length = 0;
    return out;
  }

  // ------------------------------------------------------------------ une image
  function step(dt, water, who = 'canon') {
    if (phase !== 'up') return '';
    key = who; t += dt;
    k = Math.min(1, k + dt / T);
    ae.aim(P, k);
    const cr = ae.crew, there = k >= 1;
    if (cr) cr.pose = 'cannon';
    ready = there ? ready + dt : 0;
    flow = there && ready > 0.35 && water;
    aimJet(flow);
    return ae.phase(k);
  }
  /** Le canon balaie doucement la fenêtre ; le jet part de sa buse. */
  function aimJet(on) {
    const f = ev.fx, hw = f.hw || 0.6, hh = f.hh || 0.9, s = Math.sin(t * 0.9) * 0.55 * hw, h = Math.sin(t * 1.37 + 1) * 0.28 * hh;
    to.x = f.x - to.nz * s + to.nx * 0.12; to.y = f.y + h; to.z = f.z + to.nx * s + to.nz * 0.12;
    ae.nozzle(noz);
    jetArc(noz.x, noz.y, noz.z, to.x, to.y, to.z, arc);
    if (k > 0.75) ae.aimCannon(arc.vx, arc.vy, arc.vz, on ? 1 : 0); else ae.aimCannon(null);
    if (on) { jet = true; try { ctx.cityEvents?.spray?.(key, noz, to, POWER); } catch (e) { console.warn('[secours] jet', e); } } else cut();
  }
  function cut() { if (!jet) return; jet = false; flow = false; try { ctx.cityEvents?.spray?.(key, null, to); } catch { /* repli sans jet */ } }
  function finish() {
    if (phase !== 'up') return;
    cut(); flow = false; phase = 'end'; endT = HOLD_END; ae.aimCannon(arc.vx, arc.vy, arc.vz, 0);
  }
  function cancel(fast = true) {
    if (!phase) return;
    cut(); stopCine();
    ae?.aimCannon(null); if (ae?.crew) ae.crew.pose = 'rail';
    ae?.release(fast);
    phase = ''; v = ev = ae = null;
  }

  // ------------------------------------------------------------------ caméra du joueur
  // deux plans choisis une fois : le large (camion, échelle et feu), le proche (pompier, jet et feu)
  const wide = { x: 0, y: 0, z: 0, lx: 0, ly: 0, lz: 0, fov: 60, ok: false }, close = { x: 0, y: 0, z: 0, fov: 56, ok: false }, cam = { on: false, shot: null, x: 0, y: 0, z: 0, lx: 0, ly: 0, lz: 0, ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0, t: 0, yaw: 0, pitch: 0, fov: 60, fov0: 60, wait: 0 };
  const L = { x: 0, y: 0, z: 0 };
  /** Rien (mur, tronc, feuillage) entre a et b, sauf sur les `end` derniers mètres ? */
  function clear(a, bx, by, bz, end) {
    const dx = bx - a.x, dy = by - a.y, dz = bz - a.z, d = Math.hypot(dx, dy, dz), n = Math.ceil((d - end) / 0.9);
    for (let i = 1; i <= n; i++) { const u = Math.min(1, i * 0.9 / d); if (hit(a.x + dx * u, a.y + dy * u, a.z + dz * u, 0.22)) return false; }
    return !leafy(a.x, a.y, a.z, bx, by, bz);
  }
  /** Réverbères, poteaux, troncs plantés entre la caméra et (x, z) : leur pied suffit à les trouver ; plus ils sont près, plus ils gênent. */
  function poles(a, x, z) {
    const dx = x - a.x, dz = z - a.z, d = Math.hypot(dx, dz); let s = 0;
    for (let i = 1; i < d - 3; i += 0.8) if (hit(a.x + dx * i / d, v.pos.y + 1, a.z + dz * i / d, 0.55)) s += i < 9 ? 1.6 : 0.6;
    return Math.min(4, s);
  }
  const inLeaf = (c) => leafy(c.x - 1.6, c.y, c.z, c.x + 1.6, c.y, c.z) || leafy(c.x, c.y, c.z - 1.6, c.x, c.y, c.z + 1.6);
  /** Écart angulaire à plat et en hauteur de (x, y, z) vu de c qui regarde L -> le plus grand des deux, 1 = bord de l'image. */
  function edge(c, x, y, z, hx, hy) {
    const a = Math.abs(wrap(Math.atan2(x - c.x, z - c.z) - Math.atan2(L.x - c.x, L.z - c.z))), h = Math.hypot(x - c.x, z - c.z), hl = Math.hypot(L.x - c.x, L.z - c.z);
    return Math.max(a / hx, Math.abs(Math.atan2(y - c.y, h) - Math.atan2(L.y - c.y, hl)) / hy);
  }
  const half = (fov) => { const y = fov * Math.PI / 360, asp = ctx.camera?.aspect || 1.6; return { x: Math.atan(Math.tan(y) * asp), y }; };
  function pickClose() {
    const f = ev.fx, H = half(close.fov), base = Math.atan2(P.x - f.x, P.z - f.z), tall = ctx.camera.aspect < 1;
    let best = -1e9; close.ok = false;
    L.x = P.x + (f.x - P.x) * 0.55; L.z = P.z + (f.z - P.z) * 0.55; L.y = P.y + 1.3 + (f.y + 0.9 - P.y - 1.3) * 0.6;
    for (const R of tall ? [7, 9, 12] : [4.6, 6, 7.6]) for (const off of [0.75, -0.75, 0.5, -0.5, 1.05, -1.05, 1.35, -1.35, 0.25, -0.25]) for (const h of [2.6, 1.7, 3.8, 5.2]) {
      const a = base + off; C.x = P.x + Math.sin(a) * R; C.z = P.z + Math.cos(a) * R; C.y = P.y + h;
      const e1 = edge(C, P.x, P.y + 0.9, P.z, H.x, H.y), e2 = edge(C, f.x, f.y + 0.9, f.z, H.x, H.y), e3 = edge(C, f.x, f.y + 3, f.z, H.x, H.y);
      if (e1 > 0.86 || e2 > 0.7) continue;
      let s = -Math.abs(Math.abs(off) - 0.75) * 3 - Math.abs(R - (tall ? 9 : 6)) * 0.35 - Math.abs(h - 2.6) * 0.5 - Math.max(0, e1 - 0.6) * 5 - Math.max(0, e3 - 0.95) * 3 + 3.5 * Math.min(0.6, ((C.x - f.x) * to.nx + (C.z - f.z) * to.nz) / Math.hypot(C.x - f.x, C.z - f.z));
      // (l'échelle, sous la nacelle, ne doit pas couper le cadre au ras de la caméra)
      const ux = tur.x - P.x, uz = tur.z - P.z, l = Math.hypot(ux, uz) || 1, al = ((C.x - P.x) * ux + (C.z - P.z) * uz) / l, side = Math.abs((C.x - P.x) * uz - (C.z - P.z) * ux) / l;
      if (al > 0 && side < 1.2 && C.y < P.y + 1.2) s -= 4;
      if (s <= best || hit(C.x, C.y, C.z, 0.7) || inLeaf(C) || !clear(C, P.x, P.y + 1.2, P.z, 0) || !clear(C, f.x + to.nx * 0.6, f.y + 0.4, f.z + to.nz * 0.6, 0.4)) continue;
      best = s; close.ok = true; close.x = C.x; close.y = C.y; close.z = C.z;
    }
  }
  function pickWide() {
    const f = ev.fx, H = half(wide.fov), g = v.pos.y, tall = ctx.camera.aspect < 1, cur = ctx.camera.position;
    let best = -1e9; wide.ok = false;
    const mx = (tur.x + f.x) / 2, mz = (tur.z + f.z) / 2, back = Math.atan2(cur.x - mx, cur.z - mz);
    for (const R of tall ? [17, 22, 27] : [11, 14, 18, 23]) for (let i = 0; i < 20; i++) for (const h of [4.2, 7, 10.5]) {
      const a = i * Math.PI / 10; C.x = mx + Math.sin(a) * R; C.z = mz + Math.cos(a) * R; C.y = g + h;
      // visée : à mi-chemin, en angle, entre le haut des flammes et le pied du camion
      const hf = Math.hypot(f.x - C.x, f.z - C.z), hv = Math.hypot(v.pos.x - C.x, v.pos.z - C.z), up = Math.atan2(f.y + 3 - C.y, hf), dn = Math.atan2(g - C.y, hv);
      if (hf < 6 || (up - dn) * 0.5 > H.y * 0.97) continue;
      const af = Math.atan2(f.x - C.x, f.z - C.z), am = af + (Math.min(0, wrap(Math.atan2(v.pos.x - C.x, v.pos.z - C.z) - af), wrap(Math.atan2(tur.x - C.x, tur.z - C.z) - af)) + Math.max(0, wrap(Math.atan2(v.pos.x - C.x, v.pos.z - C.z) - af), wrap(Math.atan2(tur.x - C.x, tur.z - C.z) - af))) / 2;
      L.x = C.x + Math.sin(am) * hf; L.z = C.z + Math.cos(am) * hf; L.y = C.y + Math.tan((up + dn) / 2) * hf;
      const e1 = edge(C, v.pos.x, g + 1.2, v.pos.z, H.x, 9), e2 = edge(C, f.x, f.y + 1.5, f.z, H.x, H.y), e3 = edge(C, tur.x, g + 1, tur.z, H.x, H.y);
      if (e2 > 0.95 || e3 > 1) continue;
      const face = ((C.x - f.x) * to.nx + (C.z - f.z) * to.nz) / Math.hypot(C.x - f.x, C.z - f.z);
      let s = -Math.max(0, e1 - 0.68) * 9 - R * 0.05 - Math.abs(h - 5.5) * 0.12 + 0.5 * Math.cos(a - back) + 3.2 * Math.min(0.75, face); // (camion entier ; façade vue de face plutôt que de biais)
      if (s <= best || hit(C.x, C.y, C.z, 0.8) || inLeaf(C)) continue;
      if (!clear(C, f.x + to.nx * 0.6, f.y + 0.6, f.z + to.nz * 0.6, 0.4)) s -= 5;
      if (!clear(C, P.x, P.y + 1, P.z, 0)) s -= 4;
      if (!clear(C, tur.x, g + 3.4, tur.z, 0)) s -= 3;
      s -= poles(C, tur.x, tur.z) + poles(C, v.pos.x, v.pos.z);
      if (s <= best) continue;
      best = s; wide.ok = best > -7; wide.x = C.x; wide.y = C.y; wide.z = C.z; wide.lx = L.x; wide.ly = L.y; wide.lz = L.z;
    }
  }
  function startCine() {
    cam.on = false; cam.shot = null; cam.wait = 2; wide.ok = close.ok = false;
    if (!ctx.camera || !ctx.player?.camera) cam.wait = -1;
  }
  function stopCine() {
    if (!cam.on) return;
    cam.on = false; cam.shot = null; cam.wait = -1;
    const rig = ctx.player?.camera, d = v ? Math.hypot(cam.x - v.pos.x, cam.y - v.pos.y, cam.z - v.pos.z) : 0;
    if (d > 13 && rig?.snap) { rig.snap(); return; } // (de là-haut, coupe franche : un fondu plongerait au travers des arbres)
    ctx.camera.position.set(cam.x, cam.y, cam.z); // (le rig repart d'ici, en fondu)
    rig?.transition?.();
  }
  /** Passe au plan s : glissé si la voie est libre, coupe franche sinon. */
  function go(s) {
    const c = ctx.camera.position;
    if (!cam.on) { // depuis la caméra de conduite
      cam.x = c.x; cam.y = c.y; cam.z = c.z; const e = ctx.camera.matrixWorld.elements; cam.lx = c.x - e[8] * 12; cam.ly = c.y - e[9] * 12; cam.lz = c.z - e[10] * 12; cam.fov = ctx.camera.fov; cam.yaw = cam.pitch = 0; cam.on = true;
    }
    cam.shot = s; cam.ax = cam.x; cam.ay = cam.y; cam.az = cam.z; cam.bx = cam.lx; cam.by = cam.ly; cam.bz = cam.lz; cam.fov0 = cam.fov;
    C.x = cam.x; C.y = cam.y; C.z = cam.z; cam.t = clear(C, s.x, s.y, s.z, 0) ? 0 : GLIDE;
  }
  function lookAtShot() {
    const f = ev.fx;
    if (cam.shot === close) { L.x = P.x + (f.x - P.x) * 0.55; L.z = P.z + (f.z - P.z) * 0.55; L.y = P.y + 1.3 + (f.y + 0.9 - P.y - 1.3) * 0.6; return; }
    L.x = wide.lx; L.y = wide.ly; L.z = wide.lz;
  }
  function stepCine(dt) {
    if (cam.wait > 0) { // (un choix par image : jamais deux recherches ensemble)
      cam.wait--; if (cam.wait === 1) pickWide(); else { pickClose(); if (wide.ok) go(wide); }
      if (cam.wait > 0) return;
    }
    if (!cam.on && !(close.ok && phase === 'up' && k > 0.7)) return;
    const pl = ctx.player, st = pl?.input?.state;
    if (pl?.vehicle !== v || (st && (st.throttle > 0.05 || st.brake > 0.05)) || Math.abs(v.speed || 0) > 0.8) { stopCine(); cam.wait = -1; close.ok = false; return; }
    if (pl.photo?.on) return;
    if (close.ok && cam.shot !== close && k > 0.8) go(close);
    if (!cam.on) return;
    lookAtShot();
    cam.t += dt;
    const u = smooth(cam.t / GLIDE), S = cam.shot, w = cam.t * 0.32, sw = Math.min(1, cam.t / 3); // (respiration du plan : quelques centimètres)
    const rx = -Math.cos(Math.atan2(L.x - S.x, L.z - S.z)), rz = Math.sin(Math.atan2(L.x - S.x, L.z - S.z)), m = Math.sin(w) * 0.28 * sw;
    cam.x = cam.ax + (S.x + rx * m - cam.ax) * u; cam.y = cam.ay + (S.y + Math.sin(w * 1.3) * 0.12 * sw - cam.ay) * u; cam.z = cam.az + (S.z + rz * m - cam.az) * u;
    const j = flow ? (ae.recoil || 0) * 0.012 : 0; // (tremblement du canon, à peine)
    cam.lx = cam.bx + (L.x - cam.bx) * u + j * Math.sin(cam.t * 41); cam.ly = cam.by + (L.y - cam.by) * u + j * Math.sin(cam.t * 53); cam.lz = cam.bz + (L.z - cam.bz) * u;
    // la souris et le manche droit tournent la tête ; sans eux, le cadre revient
    if (st) {
      cam.yaw = clamp(cam.yaw - st.lookDX * 0.0022, -1.2, 1.2); cam.pitch = clamp(cam.pitch - st.lookDY * 0.0022, -0.7, 0.6);
      if (pl.input.idleLook > 1.4) { const b = Math.exp(-2.4 * dt); cam.yaw *= b; cam.pitch *= b; }
    }
    const dx = cam.lx - cam.x, dy = cam.ly - cam.y, dz = cam.lz - cam.z, h = Math.hypot(dx, dz), ya = Math.atan2(dx, dz) + cam.yaw, el = clamp(Math.atan2(dy, h) + cam.pitch, -1.4, 1.4), c = ctx.camera;
    c.position.set(cam.x, cam.y, cam.z);
    c.lookAt(cam.x + Math.sin(ya) * Math.cos(el), cam.y + Math.sin(el), cam.z + Math.cos(ya) * Math.cos(el));
    cam.fov = cam.fov0 + (S.fov - cam.fov0) * u;
    if (Math.abs(c.fov - cam.fov) > 0.02) { c.fov = cam.fov; c.updateProjectionMatrix(); }
    c.updateMatrixWorld(true);
  }

  return {
    begin, advise, step, finish, cancel,
    get active() { return phase === 'up'; },
    get ending() { return phase === 'end'; },
    get flowing() { return flow; },
    /** Avancement du déploiement, 0..1. */
    get k() { return k; },
    get cine() { return cam.on; },
    update(dt) {
      if (!phase) return;
      if (phase === 'end') {
        t += dt;
        if ((endT -= dt) <= 0 || Math.abs(v.speed || 0) > 0.8) { const a = ae; if (a?.crew) a.crew.pose = 'rail'; a?.aimCannon(null); a?.release(false); stopCine(); phase = ''; v = ev = ae = null; return; }
      }
      if (opts.cine) stepCine(dt);
    },
    dispose() { cancel(true); },
    _debug: { P, cam, wide, close },
  };
}
