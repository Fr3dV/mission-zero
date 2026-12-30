// Sauvetage d'un chat perché, MÊME scène pour le joueur (gameplay/duty.js) et les secours IA (traffic/secours.js).
// (Incendie depuis la nacelle : firelift.js.) Deux façons de faire :
//   'nacelle'  la grande échelle du camion (aerial.js) vient à côté de la branche, le chat saute dedans, elle redescend ;
//   'coulisse' un pompier court avec une échelle à coulisse à deux plans, la dresse contre la branche, monte, prend le chat
//              sur l'épaule et redescend (camions sans grande échelle ; arbre trop loin, trop près ou derrière un mur).
//
// createCatRescue(ctx, { cine }) -> { begin(v, ev, gens à éviter ?) -> 'nacelle' | 'coulisse', step(k, dt) -> phase, finish(), cancel(fast),
//   update(dt), mode, active, pace (durée × 1 à 1,45, après begin), look {x, y, z} (ce que la caméra doit montrer), dispose(),
//   fits(v, ev) -> la nacelle a-t-elle la place ici ? ; advise(v, ev, début) -> { x, z, d } | null | false : où avancer (un essai par image),
//   filming, hushed (retenir le bandeau de fin) ; cine : la scène est filmée pour le joueur (catcine.js) }
//   step : k 0..1 (il peut s'arrêter : tout reste en place), à appeler à chaque image. Phases, dans l'ordre :
//     'jacks' | 'raise' | 'turn' | 'reach' (nacelle) ou 'run' | 'plant' | 'slide' | 'climb' (coulisse), puis 'jump' (le chat
//     saute ; ne pas dépasser holdK tant que ça dure), 'down' (on redescend avec lui), 'ground' (k = 1 : résoudre l'événement).
//   finish : le chat est au sol, tout se range tout seul (update). cancel : abandon, le chat retourne à sa branche.
// Contrat avec le chat : ctx.cityEvents.holdCat(id, pose | null), facultatif.
import * as THREE from 'three';
import { GeoBuilder, mat } from './geo.js';
import { getMisc } from './materials.js';
import { BASKET } from './aerial.js';
import { createFirefighter, RUNG } from './firefighter.js';
import { createCatCine, carOnSegment } from './catcine.js';
import { PERCH } from '../gameplay/cat.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v), smooth = (u) => { u = clamp01(u); return u * u * (3 - 2 * u); };
const wrap = (a) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;
const fin = Number.isFinite;

// ---- nacelle : parts de l'action
export const K_AT = 0.6, K_HELD = 0.72;       // nacelle contre la branche ; chat à bord, on redescend
// ---- coulisse
const H_RUN = 0.26, H_PLANT = 0.38, H_SLIDE = 0.47, H_CLIMB = 0.63, H_HELD = 0.74, H_DOWN = 0.95; // (H_DOWN : les deux pieds par terre)
const SEC_L = 4.3, SEC_OVER = 0.9, LEAN = 0.29;  // m : longueur d'un plan, recouvrement ; pied reculé de 29 % de la hauteur
const RUN_MAX = 13;                              // m courus au plus avec l'échelle (sinon il part déjà en chemin)

// ---------------------------------------------------------------------------------------------
// Choix de l'emplacement de la nacelle
const _s = { x: 0, y: 0, z: 0 }, _c = { x: 0, y: 0, z: 0 }, _t = { x: 0, y: 0, z: 0 };
function peopleOf(ctx, id) { try { return ctx.cityEvents?._debug?.stages?.get?.(id)?.people || null; } catch { return null; } }
function treeOf(ctx, id) { try { const t = ctx.cityEvents?._debug?.stages?.get?.(id)?.spot?.tree; return t && fin(t.x) ? t : null; } catch { return null; } }
/** Pénalités d'une position : écart restant, décor touché par la nacelle, échelle qui traverse un mur. */
function costOf(ae, ctx, c) {
  const r = ae.check(c), C = ctx.collision;
  let cost = r.gap * 12;
  if (C?.test) {
    if (C.test(c.x, c.z, 1, c.y + 0.4)) cost += 60;
    if (C.test(c.x, c.z, 0.5, ctx.heightAt(c.x, c.z) + 1.2)) cost += 30;            // au-dessus d'un tronc, d'un kiosque
    const n = Math.ceil(Math.hypot(c.x - _t.x, c.z - _t.z) / 0.5);
    for (let i = 4; i < n - 1; i++) { const f = i / n; if (C.test(_t.x + (c.x - _t.x) * f, _t.z + (c.z - _t.z) * f, 0.4, _t.y + (c.y + 0.3 - _t.y) * f)) { cost += 25; break; } }
  }
  return cost;
}
// La branche du chat, du tronc au bout des feuilles : un segment à plat, que la nacelle ne doit pas traverser
const BR = { on: false, x0: 0, z0: 0, x1: 0, z1: 0, y: 0 }, HALF_W = BASKET.w / 2 + 0.03, HALF_D = BASKET.d / 2 + 0.03, TOP = 1.95; // demi-cotes de la nacelle, hauteur du pompier
function branchOf(ctx, id, fx) {
  const t = treeOf(ctx, id);
  BR.on = false;
  if (!t) return;
  const dx = fx.x - t.x, dz = fx.z - t.z, l = Math.hypot(dx, dz) || 1, e = PERCH.end * (t.scale || 1);
  BR.on = true; BR.x0 = t.x; BR.z0 = t.z; BR.x1 = t.x + dx / l * e; BR.z1 = t.z + dz / l * e; BR.y = fx.y - 0.12;
}
/** Distance (m) d'un point au rectangle de la nacelle posée en (x, z), lacet yaw (négative dedans). */
function toBox(x, z, yaw, px, pz) {
  const s = Math.sin(yaw), c = Math.cos(yaw), dx = px - x, dz = pz - z, a = Math.abs(dx * c - dz * s) - HALF_W, b = Math.abs(dx * s + dz * c) - HALF_D;
  return a > 0 && b > 0 ? Math.hypot(a, b) : Math.max(a, b);
}
/** Jeu (m) entre la branche et la nacelle ; Infinity si elle passe dessus ou dessous. */
function branchGap(x, y, z, yaw) {
  if (!BR.on || BR.y < y - 0.45 || BR.y > y + TOP) return Infinity;
  let m = Infinity;
  for (let i = 0; i <= 12; i++) { const f = i / 12; m = Math.min(m, toBox(x, z, yaw, BR.x0 + (BR.x1 - BR.x0) * f, BR.z0 + (BR.z1 - BR.z0) * f) - (i === 0 ? 0.2 : 0)); }
  return m;
}
const guardBranch = (x, y, z, yaw) => { const g = branchGap(x, y, z, yaw); return g < 0.05 ? 4 + 8 * Math.min(0.5, 0.05 - g) : 0; };
// Les gens de la scène (événement, équipage, joueur à pied) : ni sous la nacelle, ni dans l'échelle
const PPL = []; let kid = null; // (kid : l'enfant, s'il est déjà mis en scène)
function gather(ctx, id, others) {
  PPL.length = 0;
  const add = (x, y, z) => { if (fin(x) && fin(z)) PPL.push({ x, z, y: fin(y) ? y : ctx.heightAt(x, z) }); };
  const list = peopleOf(ctx, id) || [];
  for (const p of list) { const g = p.ch?.group?.position; add(g ? g.x : p.x, g?.y, g ? g.z : p.z); }
  kid = list.length ? PPL[0] || null : null;
  for (const m of others || []) add(m.x, m.y, m.z);
  const pl = ctx.player; if (pl && pl.mode !== 'vehicle' && pl.pos) add(pl.pos.x, pl.pos.y, pl.pos.z);
}
const guardKid = (x, y, z, yaw) => guardBranch(x, y, z, yaw) + peopleCost(x, y, z, yaw, _t) * 0.25;
function peopleCost(x, y, z, yaw, T) {
  let c = 0;
  for (const p of PPL) {
    if (y - 0.3 < p.y + 1.9) { const d = toBox(x, z, yaw, p.x, p.z); if (d < 0.55) c += 12 + 30 * Math.min(0.6, 0.55 - d); }
    const dx = x - T.x, dz = z - T.z, L2 = dx * dx + dz * dz || 1, f = clamp01(((p.x - T.x) * dx + (p.z - T.z) * dz) / L2);
    if (f > 0.02 && Math.hypot(T.x + dx * f - p.x, T.z + dz * f - p.z) < 0.95 && T.y + (y - T.y) * f - 0.35 < p.y + 1.95) c += 25;
  }
  return c;
}
/** L'échelle, de la tourelle à la nacelle, passe-t-elle dans un véhicule ? */
function boomInVehicle(list, own, x, y, z) {
  for (let f = 0.3; f < 0.99; f += 0.1) { const X = _t.x + (x - _t.x) * f, Y = _t.y + (y + 0.1 - _t.y) * f, Z = _t.z + (z - _t.z) * f; if (inVehicle(list, X, Y, Z, 0.3, own)) return true; }
  return false;
}
/** Garde les n candidats les moins chers, puis les départage par le trajet de la nacelle (aerial.js plan). */
const LIST = []; let onWay = 0; // (onWay : ce que touche le trajet retenu)
function keep(x, y, z, c) { LIST.push({ x, y, z, c }); }
function pickPath(ae, from, direct, out, n = 6) {
  LIST.sort((a, b) => a.c - b.c);
  let best = Infinity;
  for (let i = 0; i < Math.min(n, LIST.length); i++) {
    const q = LIST[i];
    if (q.c >= best) break;
    const w = ae.plan(q, from, direct).cost, c = q.c + w;
    if (c < best) { best = c; onWay = w; out.x = q.x; out.y = q.y; out.z = q.z; }
  }
  LIST.length = 0;
  return best;
}
/** Nacelle contre la branche, sans la toucher : plancher 1,2 m sous le chat, qui saute par-dessus la lisse. Retourne l'écart (m) à la meilleure place, ou Infinity. loose : faute de mieux, elle peut frôler un mur en chemin. */
function placeAtCat(ae, ctx, fx, out, loose) {
  ae.turretAt(_t);
  ae.guard = guardBranch;
  const y = fx.y - 1.2;
  for (let i = 0; i < 32; i++) for (const d of [1.05, 1.3, 1.6, 1.95]) {
    const a = i / 32 * Math.PI * 2;
    _c.x = fx.x + Math.sin(a) * d; _c.z = fx.z + Math.cos(a) * d; _c.y = y;
    const ux = _c.x - _t.x, uz = _c.z - _t.z, l = Math.hypot(ux, uz) || 1, yaw = Math.atan2(-ux, -uz), g = branchGap(_c.x, y, _c.z, yaw);
    // (la tablette : devant, à droite)
    const sx = _c.x + ux / l * 0.24 - uz / l * 0.22, sz = _c.z + uz / l * 0.24 + ux / l * 0.22;
    keep(_c.x, y, _c.z, (g < 0.18 ? 14 + (0.18 - g) * 60 : 0) + Math.hypot(sx - fx.x, sz - fx.z) * 4 + costOf(ae, ctx, _c));
  }
  const best = pickPath(ae, null, false, out, 8);
  return best > (loose ? 42 : 32) || onWay > (loose ? 16 : 8.5) ? Infinity : ae.check(out).gap;
}
/** Nacelle près du trottoir de l'enfant : presque au sol (le chat n'a qu'à descendre), hors des gens et des voitures, tournée vers lui si possible. */
const KID_D = [2, 2.7, 3.5, 4.5, 5.8, 7.2, 9], KID_FAR = [11, 13.5, 16], KID_H = [0.3, 0.55, 0.85, 1.3];
function placeAtKid(ae, ctx, v, ev, from, out) {
  let best = kidRing(ae, ctx, v, ev, from, out, KID_D);
  if (best > 60) { _far.x = out.x; _far.y = out.y; _far.z = out.z; const f = kidRing(ae, ctx, v, ev, from, out, KID_FAR); if (f < best) best = f; else { out.x = _far.x; out.y = _far.y; out.z = _far.z; } } // (le chat trottera un peu plus)
  if (best > 90) { out.x = from.x; out.y = from.y - 1.2; out.z = from.z; } // nulle part : on redescend un peu, sur place
  return best;
}
const _far = { x: 0, y: 0, z: 0 };
function kidRing(ae, ctx, v, ev, from, out, ring) {
  ae.turretAt(_t);
  const list = ctx.vehicles?.list || [], k = kid || ev, kx = k.x, kz = k.z;
  const G = ctx.traffic?.graph, road = (X, Z) => !!G?.onCarriageway?.(X, Z, 0); // (le chat ne traverse pas la rue)
  for (let i = 0; i < 24; i++) for (const d of ring) {
    const a = i / 24 * Math.PI * 2, x = kx + Math.sin(a) * d, z = kz + Math.cos(a) * d, g = ctx.heightAt(x, z, ev.y ?? undefined);
    if (!fin(g)) continue;
    const top = Math.max(g, ctx.heightAt(x + 0.7, z, g), ctx.heightAt(x - 0.7, z, g), ctx.heightAt(x, z + 0.7, g), ctx.heightAt(x, z - 0.7, g));
    const ux = x - _t.x, uz = z - _t.z, l = Math.hypot(ux, uz) || 1, yaw = Math.atan2(-ux, -uz), turn = (1 - ((kx - x) * ux + (kz - z) * uz) / (l * d)) * 2.5 + (road(x, z) ? 5 : 0) + (road((x + kx) / 2, (z + kz) / 2) ? 3 : 0);
    if (inVehicle(list, x, top + 0.3, z, 0.95)) continue;
    for (const h of KID_H) {
      _c.x = x; _c.z = z; _c.y = top + h;
      let c = Math.abs(d - 2.7) * 1.5 + h * 11 + turn + (branchGap(x, _c.y, z, yaw) < 0.1 ? 15 : 0);
      if (c > 40) continue;
      c += peopleCost(x, _c.y, z, yaw, _t) + (boomInVehicle(list, v, x, _c.y, z) ? 25 : 0);
      if (c < 60) keep(x, _c.y, z, c + costOf(ae, ctx, _c));
    }
  }
  ae.guard = guardKid;
  return pickPath(ae, from, true, out, 10);
}

// ---------------------------------------------------------------------------------------------
// Échelle à coulisse : deux plans de 4,3 m, montants alu, barreaux ronds, patins et poulie ; une géométrie par plan
let handGeo = null;
function handGeometry() {
  if (handGeo) return handGeo;
  const ALU = { color: 0xd4d8dc, rough: 0.4, metal: 0.55 }, BAR = { color: 0xb7bdc4, rough: 0.38, metal: 0.65 }, BLK = { color: 0x17191c, rough: 0.8, metal: 0 }, RED = { color: 0xc8102e, rough: 0.4, metal: 0.05 };
  const make = (w, up) => {
    const B = new GeoBuilder(), add = (g, m, st) => { B.add(g, m, st); g.dispose(); };
    for (const s of [-1, 1]) {
      add(new THREE.BoxGeometry(0.035, SEC_L, 0.08), mat(s * w / 2, SEC_L / 2, 0), ALU);
      add(new THREE.BoxGeometry(0.037, 0.16, 0.082), mat(s * w / 2, SEC_L - 0.35, 0), RED);
      if (up) { add(new THREE.CylinderGeometry(0.05, 0.05, 0.05, 10), mat(s * w / 2, SEC_L + 0.02, 0, 0, 0, Math.PI / 2), BLK); } else add(new THREE.BoxGeometry(0.07, 0.05, 0.14), mat(s * w / 2, 0.025, 0), BLK);
    }
    for (let y = 0.28; y < SEC_L - 0.05; y += 0.28) add(new THREE.CylinderGeometry(0.017, 0.017, w, 8, 1, true), mat(0, y, 0, 0, 0, Math.PI / 2), BAR);
    if (!up) add(new THREE.CylinderGeometry(0.05, 0.05, 0.05, 12), mat(0, SEC_L - 0.12, 0.04, 0, 0, Math.PI / 2), BLK);
    return B.build(['uv', 'color', 'pbr']);
  };
  return (handGeo = { low: make(0.5, false), high: make(0.41, true) });
}

/** Un véhicule bouche-t-il le point (x, y, z), à la marge m près ? */
function inVehicle(list, x, y, z, m, own = null) {
  for (const w of list) {
    if (w === own || !w.group?.visible || Math.abs(w.pos.x - x) > 9 || Math.abs(w.pos.z - z) > 9 || y > w.pos.y + w.spec.height + m) continue;
    const s = Math.sin(w.yaw), k = Math.cos(w.yaw), dx = x - w.pos.x, dz = z - w.pos.z;
    if (Math.abs(dx * k - dz * s) < w.spec.width * 0.5 + m && Math.abs(dx * s + dz * k) < w.spec.length * 0.5 + m) return true;
  }
  return false;
}

const SHIFTS = [3, -3, 5, -5, 7, -7, 9, -9, 11, -11, 13, -13, 16, -16, 19, -19, 22, -22, 25]; // m : déplacements du camion essayés pour le conseil
/**
 * L'échelle à coulisse, de l'épaule à la branche : fonction pure de sa fraction u (0 : à l'horizontale, au-dessus de la tête du
 * pompier ; 1 : dressée, penchée de tilt vers l'arbre). Elle bascule sur ses mains levées (PUSH m) jusqu'à toucher le sol, puis il
 * avance dessous en la poussant. Rend { th : angle avec le sol côté rue, foot : hauteur du pied, off : recul du pompier derrière le pied }.
 */
const PUSH = 1.9, HALF = SEC_L / 2, NEAR = 0.24;
export function raiseHand(u, tilt, out) {
  const th = out.th = (Math.PI / 2 + tilt) * u, t = th < 1.45 ? Math.tan(th) : Infinity;
  out.off = Math.max(NEAR, Math.min(HALF, PUSH / Math.max(1e-6, t)));
  out.foot = Math.max(0, PUSH - out.off * t);
  if (!(out.foot >= 0)) out.foot = 0;
  return out;
}

/** Petit écran (téléphone) : le bandeau y tient le milieu de l'image, il attend la fin des retrouvailles. */
const smallScreen = () => typeof document !== 'undefined' && (window.innerHeight < 560 || !!document.querySelector('.mz-compact'));

/** opts.cine : la caméra du joueur filme la scène (catcine.js). */
export function createCatRescue(ctx, opts = {}) {
  let mode = '', v = null, ev = null, ae = null, k = 0, held = false, wait = 0, crewN = 0, pace = 1, stage = null, after = -1, seated = 0;
  const A = { x: 0, y: 0, z: 0 }, D = { x: 0, y: 0, z: 0 }, pose = { x: 0, y: 0, z: 0, yaw: 0, mode: 'assis' }, look = { x: 0, y: 0, z: 0 }, b = { x: 0, y: 0, z: 0, yaw: 0 };
  const cine = opts.cine ? createCatCine(ctx) : null;
  // coulisse : pied, inclinaison, longueur ; b : direction de la rue vue du pied (l'échelle s'y couche)
  let hand = null;
  const F = { x: 0, y: 0, z: 0, yaw: 0, tilt: 0, len: 0, sx: 0, sz: 0, climb: 0, bx: 0, bz: 1, run: 0, L: 1 }, R = { th: 0, off: 0, foot: 0 };
  const _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), UP = new THREE.Vector3(0, 1, 0);

  function hold(p) { try { return ctx.cityEvents?.holdCat?.(ev.id, p) ?? null; } catch (e) { console.warn('[secours] chat', e); return null; } }

  /** La nacelle a-t-elle la place, camion là où il est ? (A : contre la branche, D : en bas, pace) */
  function basketFits(veh, event, others, loose = false) {
    const a = veh?.group?.userData?.aerial || null;
    if (!a || !event?.fx) return false;
    ae = a; pace = 1;
    branchOf(ctx, event.id, event.fx); gather(ctx, event.id, others);
    if (!(placeAtCat(a, ctx, event.fx, A, loose) < 1.2)) return false;
    pace = Math.max(1, Math.min(1.45, a.plan(A, null).T / 8)); // (un long détour ne se fait pas en accéléré)
    const low = placeAtKid(a, ctx, veh, event, A, D), gap = a.check(D).gap;
    if (loose) return gap <= 1.7;
    const g = ctx.heightAt(D.x, D.z, event.y ?? undefined);
    return low <= 90 && gap + (fin(g) ? D.y - g : 0) <= 1.9; // (il faut pouvoir redescendre : le chat ne saute pas de haut)
  }
  // conseil au joueur mal garé : le même calcul, camion déplacé le long de sa rue (un essai par image)
  const S = { i: -1, loose: false, x: 0, z: 0, d: 0 };
  /** Place déjà prise par une voiture à l'arrêt ? */
  function taken(veh, x, y, z, fx, fz, hw, hl) {
    const L = ctx.vehicles?.list || [];
    for (const w of L) if (w !== veh && Math.abs(w.speed || 0) < 0.5) for (let q = -1; q <= 1; q += 0.25) if (carOnSegment(w, x + fx * hl * q, y + 0.8, z + fz * hl * q, x + fx * hl * q, y + 0.8, z + fz * hl * q, hw - 0.1)) return true;
    return false;
  }
  /** Un essai de plus : { x, z, d } où avancer (d > 0) ou reculer, null s'il faut rappeler, false s'il n'y a pas de meilleure place. */
  function advise(veh, event, restart) {
    if (restart) { S.i = -1; S.loose = false; }
    const g = veh?.group, fx = -Math.sin(veh.yaw), fz = -Math.cos(veh.yaw), hw = (veh.spec?.width || 2.5) * 0.5, hl = (veh.spec?.length || 9) * 0.5, G = ctx.traffic?.graph;
    const hit = (x, y, z, r) => !!ctx.collision?.test?.(x, z, r, y), road = (x, z) => !G?.onCarriageway || G.onCarriageway(x, z, 0);
    if (S.i + 1 >= SHIFTS.length && !S.loose) { S.i = -1; S.loose = true; } // (rien de parfait : on accepte de frôler la branche, plutôt que l'échelle à main)
    while (++S.i < SHIFTS.length) {
      const d = SHIFTS[S.i], x = veh.pos.x + fx * d, z = veh.pos.z + fz * d, y = ctx.heightAt(x, z, veh.pos.y + 0.5);
      if (!fin(y) || !road(x, z) || !road(x + fx * hl, z + fz * hl) || hit(x, y + 1, z, hw) || hit(x + fx * hl * 0.7, y + 1, z + fz * hl * 0.7, hw) || hit(x - fx * hl * 0.7, y + 1, z - fz * hl * 0.7, hw)) continue;
      if (taken(veh, x, y, z, fx, fz, hw, hl)) continue;
      // (déplacé puis remis dans la même image : rien ne se voit)
      const p = veh.pos, x0 = p.x, y0 = p.y, z0 = p.z, gx = g.position.x, gy = g.position.y, gz = g.position.z;
      let ok = false;
      try { p.x = x; p.y = y; p.z = z; g.position.set(gx + x - x0, gy + y - y0, gz + z - z0); ok = basketFits(veh, event, null, S.loose); } finally { p.x = x0; p.y = y0; p.z = z0; g.position.set(gx, gy, gz); g.updateMatrixWorld(true); if (!mode) ae = null; }
      if (ok) { S.x = x; S.z = z; S.d = d; return S; }
      return null;
    }
    return S.loose ? false : null;
  }

  /** Le camion, au pas dans le sens dir (1 avant, -1 arrière), a-t-il 2 m de libres devant lui ? */
  function roomAhead(veh, dir) {
    const fx = -Math.sin(veh.yaw) * dir, fz = -Math.cos(veh.yaw) * dir, hl = (veh.spec?.length || 9) * 0.5, hw = (veh.spec?.width || 2.5) * 0.5, p = veh.pos, y = p.y + 0.8, L = ctx.vehicles?.list || [], M = ctx.traffic?.pedestrians || [];
    for (let i = -1; i <= 1; i++) {
      const x = p.x + fx * hl - fz * hw * i * 0.9, z = p.z + fz * hl + fx * hw * i * 0.9;
      if (ctx.collision?.test?.(x + fx * 0.5, z + fz * 0.5, 0.3, y)) return false;
      for (const w of L) if (w !== veh && Math.abs(w.pos.x - x) < 14 && Math.abs(w.pos.z - z) < 14 && carOnSegment(w, x, y, z, x + fx * 2, y, z + fz * 2, 0.1)) return false;
    }
    const near = (q) => { const dx = q.x - p.x, dz = q.z - p.z, a = dx * fx + dz * fz; return a > hl - 0.5 && a < hl + 2.4 && Math.abs(dx * -fz + dz * fx) < hw + 0.5 && Math.abs((q.y ?? p.y) - p.y) < 3; };
    for (const q of M) if (q.active && near(q)) return false;
    for (const q of PPL) if (near(q)) return false;
    return true;
  }

  /** others : gens à éviter en plus de ceux de l'événement ([{ x, y, z }], l'équipage au sol). */
  function begin(veh, event, others) {
    if (mode) cancel(true);
    clearHand();
    v = veh; ev = event; k = 0; held = false; after = -1; seated = 0;
    try { stage = ctx.cityEvents?._debug?.stages?.get?.(ev.id) || null; } catch { stage = null; }
    const fx = ev.fx;
    look.x = fx.x; look.y = fx.y; look.z = fx.z;
    mode = basketFits(v, ev, others) || basketFits(v, ev, others, true) ? 'nacelle' : 'coulisse';
    if (mode === 'coulisse') { pace = 1; gather(ctx, ev.id, others); beginHand(fx); }
    if (cine) planShots();
    return mode;
  }
  /** Avance la scène à la fraction kk (0..1), dt s se sont écoulées. */
  function step(kk, dt) {
    if (!mode) return '';
    k = clamp01(kk);
    const ph = mode === 'coulisse' ? stepHand(dt) : stepBasket();
    if (cine) direct();
    return ph;
  }
  function stepBasket() {
    ae.foldCannon = true;
    const cr = ae.crew;
    if (k < K_AT) { ae.aim(A, k / K_AT); if (cr) cr.pose = 'rail'; ae.basket(b); track(0.5); return ae.phase(k / K_AT); }
    const jumping = k < K_HELD;
    ae.aim(jumping ? A : D, jumping ? 1 : (k - K_HELD) / (1 - K_HELD), !jumping);
    ae.perch(pose); pose.mode = 'assis'; held = true;
    const ph = hold(pose);
    if (cr) cr.pose = ph === 'jump' ? 'rail' : 'hold';
    ae.basket(b); track(1);
    return ph === 'jump' || jumping ? 'jump' : k >= 1 ? 'ground' : 'down';
  }
  /** Point à montrer : entre le chat et la nacelle, puis la nacelle. */
  function track(w) { const s = k < K_AT ? smooth((k / K_AT - 0.5) * 2) * 0.3 * w : 0.3 + 0.7 * smooth((k - K_HELD) / 0.1); look.x = ev.fx.x + (b.x - ev.fx.x) * s; look.y = ev.fx.y + (b.y + 0.9 - ev.fx.y) * s; look.z = ev.fx.z + (b.z - ev.fx.z) * s; }

  /** Le chat est au sol (événement résolu) : rangement. */
  function finish() {
    if (!mode) return;
    held = false; after = 0;
    if (mode === 'nacelle') { if (ae?.crew) ae.crew.pose = 'rail'; ae.release(false, 2.4); } else wait = 1.6;
    mode = '';
  }
  function cancel(fast = true) {
    if (!mode) return;
    if (cine) { cine.stop(); cine.clear(); }
    if (held) { held = false; hold(null); }
    if (mode === 'nacelle') ae?.release(fast); else wait = 0;
    mode = ''; after = -1;
  }

  // ------------------------------------------------------------------ plans du joueur (catcine.js)
  const pt = (x, y, z, w = 1, o = null) => ({ x, y, z, w, ...o });
  const catNow = () => stage?.cat?.group?.position || null, kidNow = () => stage?.people?.[0]?.ch?.group?.position || null;
  function planShots() {
    const fx = ev.fx, P = cine.people, kp = kidNow(), K = { x: kp ? kp.x : ev.x, z: kp ? kp.z : ev.z }, gk = ctx.heightAt(K.x, K.z, ev.y ?? undefined), ky = fin(gk) ? gk : ev.y || 0;
    cine.clear(); cine.truck = v;
    for (const p of PPL) P.push(p);
    const kidP = kid && P.includes(kid) ? kid : null, sy = Math.sin(v.yaw), cy = Math.cos(v.yaw), T = (x, y, z, w) => pt(v.pos.x + cy * x + sy * z, v.pos.y + y, v.pos.z - sy * x + cy * z, w, { own: true, end: 1.2 });
    const cat = pt(fx.x, fx.y + 0.25, fx.z, 1, { end: 0.45 });
    if (mode === 'nacelle') {
      ae.turretAt(_t);
      const out = Math.atan2(A.x - _t.x, A.z - _t.z), dn = Math.atan2(D.x - _t.x, D.z - _t.z), side = Math.atan2(fx.x - v.pos.x, fx.z - v.pos.z);
      // le camion entier, patins compris, et l'arbre ; à défaut, le camion d'abord, l'arbre ensuite
      const jacks = [T(-2.3, 0.1, -1.8, 0.25), T(2.3, 0.1, -1.8, 0.25), T(-2.3, 0.1, 4.6, 0.25), T(2.3, 0.1, 4.6, 0.25)], tur = T(0, 3.4, 3.65, 0.5), head = pt(A.x, A.y + 1.9, A.z, 0.3), wide = { R: [12, 15, 19, 24], H: [2.6, 4.6, 0.8, 7], pref: [side + Math.PI / 2, side - Math.PI / 2], prefW: 1.2, box: { x: 0.8, y0: -0.66, y1: 0.54 }, fov: [36, 64] };
      cine.plan('large', { ...wide, fit: [...jacks, T(0, 3, -4.6, 0.2), tur, cat, head], alt: 'camion', min: -5 });
      cine.plan('camion', { ...wide, fit: [...jacks, tur], R: [9, 12, 15], alt: 'arbre', min: -30 });
      cine.plan('arbre', { ...wide, fit: [tur, cat, head], alt: 'saut', min: -30 });
      // le pompier est à gauche de la nacelle, le chat s'assied à droite : on filme du côté du chat
      const seat = (P0, a) => { const f = [Math.sin(a), Math.cos(a)], r = [-f[1], f[0]], at = (x, y, z) => ({ x: P0.x + r[0] * x + f[0] * z, y: P0.y + y, z: P0.z + r[1] * x + f[1] * z }); return { man: at(-0.42, 0, -0.42), cat: at(0.22, 1.15, -0.27) }; };
      const sA = seat(A, out), sD = seat(D, dn), perch = (s, w) => pt(s.cat.x, s.cat.y, s.cat.z, w, { end: 0.4 });
      cine.plan('saut', { man: sA.man, fit: [pt(fx.x, fx.y + 0.25, fx.z, 1.5, { end: 0.45 }), perch(sA, 1), pt(fx.x, fx.y + 0.75, fx.z, 0.5), pt(A.x, A.y + 1.9, A.z, 1, { man: false }), pt(A.x, A.y + 0.1, A.z, 0.4, { man: false })], R: [4.6, 6, 7.6], H: [0.3, -0.9, 1.5, 2.6, -2], pref: [out - 0.8, out - 1.8], prefW: 2.4, box: { x: 0.6, y0: -0.5, y1: 0.66 }, from: { x: fx.x + (A.x - fx.x) * 0.3, y: fx.y + (A.y + 0.9 - fx.y) * 0.3, z: fx.z + (A.z - fx.z) * 0.3 }, min: -40 });
      // la descente entière, du milieu de l'arc au trottoir de l'enfant ; à défaut, l'arrivée
      const mx = A.x + (D.x - A.x) * 0.5, my = A.y + (D.y - A.y) * 0.5, mz = A.z + (D.z - A.z) * 0.5, trail = [0.33, 0.66].map((u) => pt(D.x + (K.x - D.x) * u, ky + 0.25, D.z + (K.z - D.z) * u, 0.5));
      const down = { cut: true, man: sD.man, R: [6, 8, 10, 13], H: [0.6, 1.6, 0, 2.6], pref: [dn + 1.1, dn - 1.1], prefW: 1.2, box: { x: 0.66, y0: -0.6, y1: 0.55 }, fov: [34, 62], road: true };
      cine.plan('descente', { ...down, fit: [pt(mx, my + 2, mz, 0.8), pt(D.x, D.y + 2.1, D.z, 1, { man: false }), pt(D.x, D.y, D.z, 0.6, { man: false }), perch(sD, 0.5), pt(K.x, ky + 1.4, K.z, 1, { who: kidP }), pt(K.x, ky, K.z, 0.4, { who: kidP }), ...trail], min: -7, alt: 'retour' });
      cine.plan('retour', { cut: true, man: sD.man, fit: [...trail, pt(D.x, D.y + 2.1, D.z, 1, { man: false }), pt(D.x, D.y, D.z, 0.6, { man: false }), perch(sD, 0.5), pt(K.x, ky + 1.4, K.z, 1, { who: kidP }), pt(K.x, ky, K.z, 0.4, { who: kidP })], R: [5.4, 7, 9], H: [0.6, 1.6, 0], pref: [dn + 0.9, dn - 0.9], prefW: 1.2, box: { x: 0.68, y0: -0.6, y1: 0.55 }, road: true, min: -40 });
    } else {
      const top = pt(fx.x, fx.y + 0.9, fx.z, 0.6), foot = pt(F.x, F.y + 0.1, F.z, 0.7), prof = [F.yaw + Math.PI / 2, F.yaw - Math.PI / 2], ex = F.x + F.bx * HALF, ez = F.z + F.bz * HALF, gs = ctx.heightAt(F.sx, F.sz, F.y + 0.6);
      cine.plan('course', { fit: [pt(F.sx + (ex - F.sx) * 0.3, (fin(gs) ? gs : F.y) + 1.2, F.sz + (ez - F.sz) * 0.3, 0.8), pt((F.sx + ex) / 2, F.y + 1.2, (F.sz + ez) / 2, 0.8), pt(ex, F.y + 0.1, ez, 0.8), cat], R: [8, 10, 12, 15], H: [0.4, 1.6, 3.4], pref: prof, prefW: 1, box: { x: 0.8, y0: -0.6, y1: 0.72 }, fov: [36, 62], alt: 'saut', min: -40 });
      cine.plan('saut', { fit: [cat, top, foot, pt(F.x + F.bx * 0.8, F.y + 1.7, F.z + F.bz * 0.8, 0.8)], R: [7, 8.6, 10.5], H: [-0.4, 0.8, -1.4, 2.2], pref: [F.yaw + 1.25 + Math.PI, F.yaw - 1.25 + Math.PI], prefW: 2, box: { x: 0.6, y0: -0.62, y1: 0.7 }, road: true, min: -40 });
      cine.plan('retour', { fit: [pt(F.x + F.bx * 0.3, F.y + 2.1, F.z + F.bz * 0.3), foot, pt(K.x, ky + 1.4, K.z, 1, { who: kidP }), pt(K.x, ky, K.z, 0.4, { who: kidP })], R: [5.4, 7, 9], H: [0.6, 1.6, 0], pref: prof, prefW: 0.8, box: { x: 0.68, y0: -0.6, y1: 0.55 }, road: true, min: -40 });
    }
    // les retrouvailles : l'enfant et le chat à ses pieds, sous le bandeau de réussite
    const ring = [0, 1, 2, 3].map((i) => pt(K.x + Math.cos(i * Math.PI / 2) * 0.62, ky + 0.12, K.z + Math.sin(i * Math.PI / 2) * 0.62, 0.35, { who: kidP, end: 0.3 }));
    cine.plan('enfant', { man: mode === 'nacelle' ? D : { x: F.x + F.bx * 0.3, y: F.y, z: F.z + F.bz * 0.3 }, fit: [pt(K.x, ky + 1.42, K.z, 1.2, { who: kidP }), pt(K.x, ky + 0.5, K.z, 1.2, { who: kidP }), ...ring], R: [3.3, 4.2, 5.2], H: [0.5, 0.15, 1, 1.6], pref: [Math.atan2((mode === 'nacelle' ? D.x : F.x) - K.x, (mode === 'nacelle' ? D.z : F.z) - K.z) + 1.1, Math.atan2((mode === 'nacelle' ? D.x : F.x) - K.x, (mode === 'nacelle' ? D.z : F.z) - K.z) - 1.1], prefW: 0.8, box: { x: 0.55, y0: -0.68, y1: 0.1 }, fov: [32, 56], road: true, min: -60 });
    cine.go(mode === 'nacelle' ? 'large' : 'course');
  }
  /** Quel plan, et ce qu'il doit garder visible, selon l'avancement. */
  function direct() {
    const c = catNow();
    if (mode === 'nacelle') {
      boom();
      // dès que la nacelle s'éloigne pour de bon de la branche, on passe à la descente (l'ancien plan la verrait par-dessous)
      if (k >= K_HELD + 0.07 || (k > K_HELD && Math.hypot(b.x - A.x, b.y - A.y, b.z - A.z) > 0.7)) { cine.unwatch(); cine.watch(0, b.x, b.y + 1.5, b.z); kidWatch(); if (cine.shot !== 'retour') cine.go('descente'); return; }
      if (k >= K_AT - 0.1) { if (k < K_HELD) cine.watch(0, c ? c.x : ev.fx.x, (c ? c.y : ev.fx.y) + 0.25, c ? c.z : ev.fx.z); else cine.watch(0, pose.x, pose.y + 0.3, pose.z); if (k > K_AT) cine.watch(1, b.x, b.y + 1.5, b.z); cine.follow(look.x, look.y, look.z); cine.go('saut'); return; }
      if (cine.shot === 'camion' && k > 0.2) cine.go('arbre');
      return;
    }
    const m = hand?.man?.group.position;
    if (k >= 0.9) { cine.unwatch(); if (m) cine.watch(0, m.x, m.y + 1.4, m.z); kidWatch(); cine.go('retour'); return; }
    if (m) cine.watch(0, m.x, m.y + 1.3, m.z);
    if (k >= H_RUN) { if (c) cine.watch(1, c.x, c.y + 0.25, c.z); cine.go('saut'); }
  }
  function boom() { ae.turretAt(_t); ae.basket(b); cine.boom(_t.x, _t.y, _t.z, b.x, b.y + 0.8, b.z); }
  function kidWatch() { const p = kidNow(); if (p) cine.watch(1, p.x, p.y + 1, p.z, cine.people[0] || null); }
  /** Après le sauvetage : le chat touche terre, trotte jusqu'à l'enfant ; on s'approche, puis on rend la main. */
  function epilogue(dt) {
    after += dt;
    const c = catNow(), p = kidNow();
    if (ae?.active) boom();
    if (!stage || !cine.on || !c || !p || (!stage.catP && after > 1)) { if (after > 2.5 || !cine.on) end(); return; }
    cine.watch(0, c.x, c.y + 0.2, c.z); kidWatch(); cine.watch(2, p.x, p.y + 0.45, p.z, cine.people[0] || null);
    if (!stage.leap && Math.hypot(c.x - p.x, c.z - p.z) < 1.9 || after > 5) cine.go('enfant');
    if (stage.catEnd) seated += dt;
    if (seated > 2.6 || after > 14) end();
  }
  function end() { after = -1; cine.stop(); cine.clear(); stage = null; }

  // ------------------------------------------------------------------ échelle à coulisse
  /** Où poser le pied : autour de la branche, là où l'échelle couchée, dressée et portée ne rencontre ni mur, ni voiture, ni personne. */
  function placeHand(fx, t, ux, uz) {
    const list = ctx.vehicles?.list || [], hit = (x, y, z, r) => !!ctx.collision?.test?.(x, z, r, y), road = (x, z) => !!ctx.traffic?.graph?.onCarriageway?.(x, z, 0), side = (v.pos.x - fx.x) * -uz + (v.pos.z - fx.z) * ux >= 0 ? 1 : -1;
    let best = Infinity;
    for (const a of [1.57, 1.2, 0.85, 0.5, 0.2, 1.9]) for (const s of [side, -side]) {
      const c = Math.cos(a), n = Math.sin(a) * s, bx = ux * c - uz * n, bz = uz * c + ux * n; // direction de la rue vue du pied
      // appui : sur la branche, entre le chat et le tronc ; ou en bout, à côté du chat
      const w = Math.min(1, Math.max(0, (a - 0.4) / 0.5)), tx = fx.x - ux * 0.62 * w - uz * s * 0.42 * (1 - w), tz = fx.z - uz * 0.62 * w + ux * s * 0.42 * (1 - w);
      const gy = ctx.heightAt(tx + bx, tz + bz, ev.y ?? undefined); if (!fin(gy)) continue;
      const H = Math.max(2.2, fx.y - gy), x = tx + bx * H * LEAN, z = tz + bz * H * LEAN, y = ctx.heightAt(x, z, gy);
      let q = Math.abs(a - 1.2) * 1.5 + (s === side ? 0 : 1.5) + Math.hypot(v.pos.x - x, v.pos.z - z) * 0.15;
      if (road(x, z)) q += 3;
      for (const u of [0, 0.6, 1.2, 2.2, 3.2, 4.3]) { const X = x + bx * u, Z = z + bz * u; if (hit(X, y + 1.2, Z, u < 2.6 ? 0.45 : 0.25)) q += u < 2.6 ? 12 : 5; if (inVehicle(list, X, y + 0.8, Z, 0.45)) q += 9; for (const p of PPL) { const d = Math.hypot(p.x - X, p.z - Z); if (d < 1.1) q += 5 + (1.1 - d) * 8; } }
      // trajet, du flanc du camion au pied
      startAt(x + bx * HALF, z + bz * HALF, _s);
      for (let i = 0; i <= 10; i++) { const u = i / 10, X = _s.x + (x + bx * HALF - _s.x) * u, Z = _s.z + (z + bz * HALF - _s.z) * u; if (hit(X, y + 1, Z, 0.4)) q += 4; if (inVehicle(list, X, y + 0.8, Z, 0.4, v)) q += 4; for (const p of PPL) { const d = Math.hypot(p.x - X, p.z - Z); if (d < 1.3) q += 2 + (1.3 - d) * 4; } }
      if (q < best) { best = q; F.x = x; F.z = z; F.y = y; F.bx = bx; F.bz = bz; F.tx = tx; F.tz = tz; F.H = H; F.sx = _s.x; F.sz = _s.z; }
    }
  }
  /** Départ : le flanc du camion côté arbre, à RUN_MAX m au plus. */
  function startAt(x, z, o) {
    const sy = Math.sin(v.yaw), cy = Math.cos(v.yaw), la = (x - v.pos.x) * cy - (z - v.pos.z) * sy, s = la >= 0 ? 1 : -1, hw = (v.spec?.width || 2.5) * 0.5 + 0.7;
    o.x = v.pos.x + cy * s * hw; o.z = v.pos.z - sy * s * hw;
    const d = Math.hypot(o.x - x, o.z - z);
    if (d > RUN_MAX) { o.x = x + (o.x - x) * RUN_MAX / d; o.z = z + (o.z - z) * RUN_MAX / d; }
  }
  function beginHand(fx) {
    const G = handGeometry(), m = getMisc();
    const g = new THREE.Group(); g.name = 'secours:coulisse';
    const low = new THREE.Mesh(G.low, m), high = new THREE.Mesh(G.high, m);
    low.castShadow = high.castShadow = true; low.receiveShadow = high.receiveShadow = true;
    g.add(low, high);
    const man = createFirefighter(ctx, ++crewN);
    hand = { g, low, high, man };
    ctx.scene.add(g); if (man) ctx.scene.add(man.group);
    // l'arbre : de l'autre côté du chat
    const t = treeOf(ctx, ev.id);
    let dx = t ? fx.x - t.x : v.pos.x - fx.x, dz = t ? fx.z - t.z : v.pos.z - fx.z;
    const l = Math.hypot(dx, dz) || 1;
    placeHand(fx, t, dx / l, dz / l);
    F.yaw = Math.atan2(F.bx, F.bz);                               // face à l'arbre
    const rise = fx.y - 0.1 - F.y, h = F.H * LEAN;
    F.tilt = Math.atan2(h, rise);                                 // écart à la verticale
    F.len = SEC_L + RUNG * Math.min(Math.floor((SEC_L - SEC_OVER) / RUNG), Math.max(0, Math.ceil((Math.hypot(h, rise) + 0.45 - SEC_L) / RUNG))); // (barreaux des deux plans alignés)
    F.climb = Math.max(0.6, Math.hypot(h, rise) - 1.35);
    F.L = Math.hypot(F.x + F.bx * HALF - F.sx, F.z + F.bz * HALF - F.sz) || 1;
    F.back = 0;
    poseHand(0, 0);
  }
  function stepHand(dt) {
    // les promeneurs laissent passer le pompier et son échelle, puis restent à distance du pied
    if ((F.tick = ((F.tick || 0) + 1) % 8) === 0) { ctx.traffic?.holdPeds?.(F.sx, F.sz, F.x + F.bx * HALF, F.z + F.bz * HALF, k < H_RUN ? 2.7 : 1, F.y); ctx.traffic?.holdPeds?.(F.x + F.bx * 2, F.z + F.bz * 2, F.x, F.z, 2.7, F.y); }
    poseHand(k, dt);
    const M = hand.man, fx = ev.fx;
    let ph = k < H_RUN ? 'run' : k < H_PLANT ? 'plant' : k < H_SLIDE ? 'slide' : k < H_CLIMB ? 'climb' : 'jump';
    if (k >= H_CLIMB) {
      // le chat couché en travers des épaules du pompier, derrière sa nuque
      const g = M ? M.group.position : F, c = Math.cos(F.yaw), s = Math.sin(F.yaw), sc = M?.ch.scale || 1, ln = F.lean || 0;
      const h = 1.44 * sc, back = h * -Math.sin(ln) + 0.12 * Math.cos(ln), side = 0.06;
      pose.x = g.x + c * side + s * back; pose.z = g.z - s * side + c * back; pose.y = g.y + h * Math.cos(ln) + 0.12 * Math.sin(ln); pose.yaw = F.yaw + 1.45; pose.mode = 'tapi';
      held = true;
      const r = hold(pose);
      ph = r === 'jump' || k < H_HELD ? 'jump' : k >= 1 ? 'ground' : 'down';
    }
    const w = smooth((k - H_HELD) / 0.1), g = M ? M.group.position : F;
    look.x = fx.x + (g.x - fx.x) * w; look.y = fx.y + (g.y + 1.2 - fx.y) * w; look.z = fx.z + (g.z - fx.z) * w;
    return ph;
  }
  /** Pompier et échelle à la fraction q : course, dressage, coulisse, montée, descente jusqu'au sol. */
  function poseHand(q, dt) {
    const { g, high, man } = hand, u0 = q / H_RUN, u1 = smooth((q - H_RUN) / (H_PLANT - H_RUN)), u2 = smooth((q - H_PLANT) / (H_SLIDE - H_PLANT));
    high.position.set(0, (F.len - SEC_L) * u2, -0.085); // (plan mobile devant le plan fixe, côté arbre)
    const P = man, moving = dt > 0 ? 1 : 0;
    if (P) P.side = F.back ? -1 : 1;
    if (q < H_RUN) {
      // course : l'échelle à l'épaule, sur chant ; en arrivant elle passe au-dessus de sa tête, tournée dans le sens où elle se dressera
      const e = smooth((u0 - 0.72) / 0.28), mx = F.sx + (F.x + F.bx * HALF - F.sx) * u0, mz = F.sz + (F.z + F.bz * HALF - F.sz) * u0;
      const run = F.L > 0.3 ? Math.atan2(F.sx - F.x - F.bx * HALF, F.sz - F.z - F.bz * HALF) : F.yaw, ry = run + wrap(F.yaw - run) * smooth((u0 - 0.55) / 0.45), y = ctx.heightAt(mx, mz, F.y + 0.6), h = 1.3 + (PUSH - 1.3) * e, x = 0.3 * (1 - e), c = Math.cos(ry), s = Math.sin(ry);
      _e.set(Math.PI / 2, ry, 0); g.quaternion.setFromEuler(_e).multiply(_q.setFromAxisAngle(UP, (1 - e) * Math.PI / 2));
      g.position.set(mx - s * HALF + c * x, y + h, mz - c * HALF - s * x);
      if (!P) return;
      F.turn = (F.turn || 0) + ((F.back ? Math.PI * (1 - e) : 0) - (F.turn || 0)) * Math.min(1, dt * 7);
      P.group.position.set(mx, y, mz); P.group.rotation.set(0, ry + F.turn, 0);
      const sp = moving * F.L / H_RUN * (F.back ? F.rate || 0.11 : 1 / 13); // (allure vraie : les pieds ne patinent pas)
      P.ch.setState({ anim: sp > 2.4 ? 'run' : 'walk', speed: Math.min(5.5, sp) });
      P.pose = e > 0.5 ? 'push' : 'carry'; P.handY = PUSH;
      F.off = HALF; F.lean = 0; F.up = 0;
      P.update(dt || 0.001);
      return;
    }
    // dressée : elle bascule sur les mains du pompier, son pied touche le sol, puis il avance dessous
    raiseHand(u1, F.tilt, R);
    _e.set(Math.PI / 2 - R.th, F.yaw, 0); g.quaternion.setFromEuler(_e);
    g.position.set(F.x, F.y + R.foot, F.z);
    let cl = 0;
    if (q > H_SLIDE) cl = q < H_HELD ? smooth((q - H_SLIDE) / (H_CLIMB - H_SLIDE)) : 1 - smooth((q - H_HELD) / (H_DOWN - H_HELD));
    const up = F.climb * cl, on = smooth(up / 0.45), off = u1 < 1 ? R.off : NEAR + 0.11 * on, st = Math.sin(F.tilt), ct = Math.cos(F.tilt), lean = u1 < 1 ? 0.1 * smooth((0.7 - R.off) / 0.4) : 0.1 + (F.tilt - 0.1) * on;
    F.lean = lean; F.up = up;
    if (!P) return;
    const d = off - up * st, X = F.x + F.bx * d, Z = F.z + F.bz * d, gy = u1 < 1 ? ctx.heightAt(X, Z, F.y + 0.6) : F.y;
    P.group.position.set(X, gy + up * ct, Z); P.group.rotation.set(-lean, F.yaw, 0, 'YXZ');
    P.climb = up; P.gap = off * ct; P.slope = Math.max(0, F.tilt - lean); P.ground = 1 - on; P.handY = PUSH;
    const sp = u1 < 1 && moving ? Math.abs(R.off - (F.off ?? R.off)) / Math.max(1e-3, dt) : 0; F.off = R.off;
    P.ch.setState(sp > 0.15 ? { anim: 'walk', speed: Math.min(2, sp) } : { anim: 'idle', speed: 0 });
    P.pose = R.off > 0.55 && u1 < 1 ? 'push' : 'climb';
    P.update(dt || 0.001);
  }
  function clearHand() { if (!hand) return; hand.g.removeFromParent(); try { hand.man?.dispose(); } catch { /* déjà retiré */ } hand = null; F.up = 0; F.turn = 0; F.back = 0; }

  return {
    begin, step, finish, cancel, look, advise, roomAhead,
    /** La nacelle a-t-elle la place ici ? (camion à grande échelle à l'arrêt ; sans rien déplier) */
    fits(veh, event) { if (mode) return mode === 'nacelle'; const r = basketFits(veh, event); ae = null; return r; },
    get mode() { return mode; },
    /** L'enfant de la scène (son groupe), pour ses bulles ; null s'il n'est pas là. */
    get child() { return stage?.people?.[0]?.ch?.group || null; },
    get active() { return !!mode; },
    /** La caméra filme la scène (retrouvailles comprises) ; hushed : pas encore de bandeau, le chat n'a pas rejoint l'enfant. */
    get filming() { return !!cine?.on; },
    get hushed() { return !!cine?.on && after >= 0 && (smallScreen() || !(cine.shot === 'enfant' && cine.age > 1.2)); },
    /** Facteur de durée (1 à 1,45) : le trajet choisi peut faire un détour. */
    get pace() { return pace; },
    /** Au-delà, attendre que le chat soit à bord (phase 'jump'). */
    get holdK() { return mode === 'nacelle' ? K_HELD : H_HELD; },
    /** Caméra, retrouvailles, rangement de l'échelle à coulisse (la nacelle se range par vehicles/index.js). */
    update(dt) {
      if (cine) { if (after >= 0) epilogue(dt); cine.update(dt); }
      if (mode || !hand) return;
      if (wait > 0) { if (after < 0 || !cine?.on) wait -= dt; poseHand(k >= 1 ? 1 : k, dt); if (wait <= 0) k = Math.min(k, H_SLIDE); return; }
      F.back = 1; F.rate = Math.min(0.11, 2.8 / F.L * H_RUN);
      k = Math.min(k, H_SLIDE) - dt * (k > H_RUN ? 0.1 : F.rate);
      if (k <= 0.004) { clearHand(); return; }
      poseHand(k, dt);
    },
    dispose() { cancel(true); clearHand(); if (cine) { cine.stop(); cine.clear(); } },
    _debug: { A, D, F, cine, get hand() { return hand; } },
  };
}
