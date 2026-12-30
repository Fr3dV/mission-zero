// Missions d'agent : l'arsenal (ctx.arms, g.arms). Sort et range l'outil, tire, tient l'aplomb du joueur, relie les
// adversaires (foes.js) et leur terrain (arena.js) au moteur de missions, aide à viser et donne des conseils en situation.
// PROPRIÉTAIRE : lot B. Contrat : tools/out/armes/contrat.md § 3, corrigé par critique.md.
//
// createArms(g, { createFoes, createArena }) : les deux fabriques sont importées par gameplay/index.js (imports statiques),
// ce qui laisse le stand d'essai (client/debug/arms-stand.html) fournir ses cibles. Inscrit APRÈS les missions.
//
// Précisions du contrat :
//  - hud.hurtAt et hud.hitAt sont des instants de ctx.time (secondes) ; −9 = jamais.
//  - hud.tools ne contient que les outils confiés à l'étape en cours ; un bandeau annonce le nouvel outil.
//  - L'outil est en main dès le départ de la mission (à pied, à moins de REACH m de l'étape en cours) : on joue tout de suite, et
//    les bulles de la gamme (armsnotes.js) apprennent à viser avant le premier voleur. Combat engagé : il se range à rayon + 30 m.
//  - Fin d'un combat : BREATH s pour voir le dernier voleur se rendre ; dernière étape : FINALE s, la note volée remonte au ciel ; après le Grand Métronome : GALA s, avec fusées de fête.
//  - Un autre joueur dans l'axe est traversé sans effet et ne bloque jamais le tir (critique B2) ; un passant, un conducteur
//    ou une scène de secours, si : outil verrouillé, chargeur intact.
//  - p.armed (créé par le lot A) reçoit aussi reload (0..1, −1 aucun) et long (0..1) pour la pose des bras.
//  - tip() rend le conseil du moment { text, sub, chip } pour l'invite à l'écran (gameplay/index.js), ou null.
import { TOOLS, PLAYER, ASSIST, GRIPS, loadoutAt } from '@shared/arms.js';
import * as FOES from '@shared/foes.js';
import { rayVehicles } from '../core/collision.js';
import { nearFade, isThin } from '../core/nearfade.js';
import { createTool, seat } from './armsmodels.js';
import { createArmsFx } from './armsfx.js';
import { createNotes } from './armsnotes.js';
import { wearSlippers } from './foesmodels.js';
import { wrap, clamp, damp, createMag, tryFire, startReload, stepMag, spreadOf, deviate, damageAt, recoilOf, flyStep, lobPitch, rayCylinder, missDistance, grazes, riskLen, mercy, regenStep, medalsOf, mergeBest, complete, accPct, aimError, magnet, remainingText } from './armspure.js';

const DEG = Math.PI / 180, FIRE_MEMO = 0.12, RETICLE_DT = 1 / 15, BONE_HR = 10;
const REACH = 230, BREATH = 1.7, FINALE = 3.6, GALA = 6.6, SLOW_SEC = 0.5, LINGER = 16, CHEER = 10, SLOW_K = 0.28;
const KO_VEIL = 1.3, KO_BACK = 1.65, EVENT_SAFE = 9, EVENT_CORE = 4, BEACON_SAFE = 4.5, NET_MAX = 4, NET_WIDE = 1.9, BALL_MAX = 40;
const FADED_M = 2.7; // un tronc plus près de la caméra est estompé (world/vegetation.js : de 2,3 à 3,1 m)
const WOODY = { tree: 1, banc: 1, kiosque: 1, cover: 1, terrasse: 1 }, METAL = { lamp: 1, feu: 1, metro: 1, morris: 1, vehicle: 1, tram: 1 };

export function createArms(g, { createFoes, createArena } = {}) {
  const { ctx, bus, store } = g, { THREE, collision } = ctx;
  const V3 = THREE.Vector3;
  const now = () => ctx.time || 0;
  const snd = (name, o) => { try { ctx.audio?.play?.(name, o); } catch { /* sons indisponibles */ } };
  const rumble = (ms, strong) => bus.emit('arms:rumble', { ms, strong });
  const player = () => ctx.player;

  // ------------------------------------------------------------------------------------------------ état
  const hud = {
    visible: false, tool: null, tools: [], ammo: 0, mag: 0, reload: -1, spread: 0, cross: 'none', aplomb: 1, hurtAt: -9, hitAt: -9, hitKind: 'body',
    boss: { on: false, name: '', k: 0, phase: '', beat: -1, rings: 0, left: 0 }, threats: Array.from({ length: 8 }, () => ({ on: false, ang: 0, k: 0 })),
  };
  let M = null;       // mission armée en cours : { def, id, a (mission active), rep }
  let S = null;       // étape de combat : { i, step, scene, prepared, begun, cleared, clearedAt, ko, near, hints }
  let mags = {};      // chargeurs, par outil
  let tool = null, model = null, heldBy = null; // outil en main, son objet 3D, personnage qui le porte
  let out = false, outT = 0, firedAt = -9, wantFire = -9, prevFire = false, shotN = 0, lastAlarm = -9, dryAt = -9, refusedAt = -9; // refusedAt : dernier tir refusé à cause d'un passant
  let aplomb = PLAYER.aplomb, hurtAt = -9, safeUntil = -9, ko = null;
  let retT = 0, thrT = 0, sndT = 0, muffled = -1, level = -1, lastDist = 20, aimK = 0, side = 1;
  let fx = null, foes = null, arena = null, notes = null, slowT = 0;
  const stats = { ms: 0, msMax: 0, shots: 0 };

  function kit() { // créé à la première mission armée, jamais en balade
    if (fx) return true;
    try {
      fx = createArmsFx(g);
      foes = createFoes(g, { fx, hurt, target });
      arena = createArena(g);
      notes = createNotes(g, { fx });
      return true;
    } catch (e) { console.error('[armes] préparation', e); fx?.dispose?.(); fx = foes = arena = notes = null; return false; }
  }

  // ------------------------------------------------------------------------------------------------ rayon : tout ce qu'un tir peut toucher
  const O = new V3(), D = { x: 0, y: 0, z: -1 }, P2 = new V3(), _v = new V3(), _w = new V3();
  const cOut = { t: 0, shape: null, tag: '', ax: 0 }, vOut = { t: 0, vehicle: null, nx: 0, ny: 0, nz: 0 }, fOut = { t: 0, foe: null, part: 'body' };
  const R = { t: 0, kind: 'none', foe: null, part: 'body', nx: 0, ny: 1, nz: 0, tag: '' }, R2 = { t: 0, kind: 'none', foe: null, part: 'body', nx: 0, ny: 1, nz: 0, tag: '' };

  /** Distance au sol le long d'un rayon (pas de 1 m, puis 5 dichotomies), ou max. */
  function groundRay(ox, oy, oz, dx, dy, dz, max) {
    if (dy > 0.35) return max;
    let prev = 0;
    for (let d = 1; ; d += 1) {
      const t = d < max ? d : max, y = oy + dy * t;
      if (y < ctx.heightAt(ox + dx * t, oz + dz * t, y)) {
        let a = prev, b = t;
        for (let i = 0; i < 5; i++) { const m = (a + b) / 2, ym = oy + dy * m; if (ym < ctx.heightAt(ox + dx * m, oz + dz * m, ym)) b = m; else a = m; }
        return b;
      }
      if (t >= max) return max;
      prev = t;
    }
  }
  /** Décor touché (cOut), sans les troncs estompés devant la caméra d'épaule : ce qui se voit au travers se touche au travers. */
  function solidRay(ox, oy, oz, dx, dy, dz, max) {
    let from = 0;
    for (let i = 0; i < 4; i++) {
      if (!collision.ray(ox + dx * from, oy + dy * from, oz + dz * from, dx, dy, dz, max - from, cOut)) return false;
      const s = cOut.shape, c = ctx.camera.position; cOut.t += from;
      if (nearFade.value < 0.5 || cOut.tag !== 'tree' || !isThin(s) || Math.hypot(s.x - c.x, s.z - c.z) > FADED_M) return true;
      from = cOut.t + 0.02; if (from >= max) return false; // (un départ à l'intérieur d'une forme l'ignore)
    }
    return false;
  }
  /** Premier obstacle (décor, sol, véhicule, adversaire) ; écrit r. */
  function cast(ox, oy, oz, dx, dy, dz, max, r, noFoe) {
    r.t = max; r.kind = 'none'; r.foe = null; r.part = 'body'; r.nx = -dx; r.ny = -dy; r.nz = -dz; r.tag = '';
    if (solidRay(ox, oy, oz, dx, dy, dz, r.t)) {
      const s = cOut.shape; r.t = cOut.t; r.kind = 'wall'; r.tag = cOut.tag;
      if (cOut.ax === 2) { r.nx = r.nz = 0; r.ny = dy > 0 ? -1 : 1; } else if (s.kind === 'circle') { const x = ox + dx * r.t - s.x, z = oz + dz * r.t - s.z, l = Math.hypot(x, z) || 1; r.nx = x / l; r.nz = z / l; r.ny = 0; } else {
        let x = cOut.ax ? s.sin : s.cos, z = cOut.ax ? s.cos : -s.sin; if (x * dx + z * dz > 0) { x = -x; z = -z; } r.nx = x; r.nz = z; r.ny = 0;
      }
    }
    if (rayVehicles(ctx.vehicles?.list, ox, oy, oz, dx, dy, dz, r.t, vOut)) { r.t = vOut.t; r.kind = 'vehicle'; r.tag = 'vehicle'; r.nx = vOut.nx; r.ny = vOut.ny; r.nz = vOut.nz; }
    const gd = groundRay(ox, oy, oz, dx, dy, dz, r.t);
    if (gd < r.t) {
      const x = ox + dx * gd, z = oz + dz * gd, y = oy + dy * gd;
      r.t = gd; r.kind = 'ground'; r.tag = 'sol'; const e = 0.4, hx = ctx.heightAt(x + e, z, y) - ctx.heightAt(x - e, z, y), hz = ctx.heightAt(x, z + e, y) - ctx.heightAt(x, z - e, y);
      const nx = Math.abs(hx) < 1 ? -hx / (2 * e) : 0, nz = Math.abs(hz) < 1 ? -hz / (2 * e) : 0, l = Math.hypot(nx, 1, nz); r.nx = nx / l; r.ny = 1 / l; r.nz = nz / l;
      if (ctx.world?.isWater?.(x, z)) { r.kind = 'water'; r.tag = 'eau'; r.nx = r.nz = 0; r.ny = 1; }
    }
    if (!noFoe && foes?.raycast?.(ox, oy, oz, dx, dy, dz, r.t, fOut)) { r.t = fOut.t; r.kind = 'foe'; r.foe = fOut.foe; r.part = fOut.part || 'body'; r.nx = -dx; r.ny = -dy; r.nz = -dz; }
    return r;
  }

  // ------------------------------------------------------------------------------------------------ innocents
  /** Un passant, une scène de secours ou un équipage dans l'axe, avant la distance t ? */
  function innocentOnRay(ox, oy, oz, dx, dy, dz, t) {
    const L = ctx.traffic?.pedestrians, r = PLAYER.innocentR;
    if (L) for (let i = 0; i < L.length; i++) { const q = L[i]; if (q.active === false) continue; if (rayCylinder(ox, oy, oz, dx, dy, dz, q.x, q.z, r, q.y, q.y + 1.85, t) >= 0) return true; }
    const E = ctx.cityEvents?.list;
    if (E) for (let i = 0; i < E.length; i++) { const q = E[i]; if (!Number.isFinite(q.x)) continue; const y = Number.isFinite(q.y) ? q.y : oy - 1.5, ex = q.x - ox, ez = q.z - oz;
      // joueur DANS la zone d'une scène : seuls les tirs qui partent vers elle sont retenus, les autres directions restent libres
      const inside = ex * ex + ez * ez < EVENT_SAFE * EVENT_SAFE; if (inside && (ex * dx + ez * dz <= 0 || Math.abs(ex * dz - ez * dx) > EVENT_CORE)) continue;
      if (rayCylinder(ox, oy, oz, dx, dy, dz, q.x, q.z, inside ? EVENT_CORE : EVENT_SAFE, y - 1, y + 2.4, t) >= 0) return true; }
    const V = ctx.vehicles?.list;
    if (V) for (let i = 0; i < V.length; i++) { const q = V[i]; if (!q.beacon || !q.pos || q === player()?.vehicle) continue; if (rayCylinder(ox, oy, oz, dx, dy, dz, q.pos.x, q.pos.z, BEACON_SAFE, q.pos.y - 0.5, q.pos.y + 2.4, t) > 0) return true; }
    return false;
  }
  /** Un tir qui frôle un passant : un avertissement, puis la médaille Sang-froid s'en va. Un autre joueur : seulement à moins de 1 m, une fois. */
  function checkNear(ox, oy, oz, dx, dy, dz, len, onFoe) {
    if (!M || M.rep.near) return;
    const L = ctx.traffic?.pedestrians, risk = riskLen(len, onFoe); let hit = false;
    if (L) for (let i = 0; i < L.length && !hit; i++) { const q = L[i]; if (q.active !== false && grazes(ox, oy, oz, dx, dy, dz, risk, q.x, q.y, q.z, PLAYER.nearMiss)) hit = true; }
    let friend = false;
    const N = ctx.net?.players;
    if (N && !hit && !M.friend) for (const q of N.values()) { if (q.seen === false || q.shown === false || !Number.isFinite(q.x) || (!q.x && !q.z)) continue; if (missDistance(ox, oy, oz, dx, dy, dz, len, q.x, q.y || 0, q.z) < 1) { friend = true; break; } }
    if (friend) { M.friend = true; M.rep.near = 1; g.toast('On ne vise pas un ami : médaille Sang-froid perdue.', 'info'); return; }
    if (!hit || now() - (M.nearAt ?? -9) < 1.5) return;
    M.nearAt = now();
    if (!M.warned) { M.warned = true; g.toast('Doucement : un passant est tout près !', 'info'); } else { M.rep.near = 1; g.toast('Trop près d\'un passant : médaille Sang-froid perdue.', 'info'); }
  }

  // ------------------------------------------------------------------------------------------------ outil en main
  function setTool(id, quiet) {
    if (!TOOLS[id] || !mags[id]) return;
    if (tool && tool.id === id && model) return;
    const had = tool; tool = TOOLS[id];
    if (had && mags[had.id]) { mags[had.id].reloadT = -1; mags[had.id].reloadK = -1; }
    model?.dispose(); model = null; heldBy = null;
    if (out) { model = createTool(id, { lod: 0 }); model.setCharge(mags[id].ammo / tool.mag); popT = 0; }
    hud.tool = id; hud.mag = tool.mag; retT = 0;
    if (!quiet && had) { snd('arms_switch'); rumble(20, 0.2); }
  }
  const cycle = (d) => {
    if (!out || !tool || ko || hud.tools.length < 2) return;
    const i = hud.tools.indexOf(tool.id); setTool(hud.tools[(i + d + hud.tools.length) % hud.tools.length]);
  };
  const reload = (auto) => {
    if (!out || !tool || ko) return false;
    const m = mags[tool.id];
    if (!startReload(m, tool)) return false;
    did('reload');
    if (!tool.reloadEach || m.ammo === 0 || !auto) snd('arms_reload', { kind: tool.id });
    return true;
  };
  let bound = false;
  function bind() { // les commandes du joueur n'existent qu'après la création du gameplay
    const input = player()?.input;
    if (bound || !input?.on) return;
    bound = true;
    input.on('reload', () => reload(false)); input.on('toolNext', () => cycle(1)); input.on('toolPrev', () => cycle(-1));
    bus.on('player:character', () => { heldBy = null; if (bunny) { bunny = null; slippers(true); } });
  }

  let popT = 1;
  const qAim = new THREE.Quaternion(), qRest = new THREE.Quaternion(), qHand = new THREE.Quaternion(), qx = new THREE.Quaternion(), XA = new V3(1, 0, 0), YA = new V3(0, 1, 0), mL = new THREE.Matrix4(), ZERO = new V3();
  /** Pose l'outil dans la main droite, bouche tournée vers le point visé (ou devant soi, à la taille). */
  function holdTool(dt) {
    const p = player(), ch = p?.character;
    if (!model || !ch?.bones) return;
    const hand = ch.bones[BONE_HR];
    if (heldBy !== ch || model.group.parent !== hand) { hand.add(model.group); heldBy = ch; }
    popT = Math.min(1, popT + dt / 0.2); model.group.visible = !(p.camera?.fade < 0.6); // corps estompé : l'outil ne flotte pas seul devant la caméra
    const s = GRIPS[tool.id].size / (ch.scale || 1) * (popT < 1 ? 0.35 + 0.65 * popT + 0.35 * Math.sin(popT * Math.PI) * popT : 1); model.group.scale.setScalar(s);
    hand.updateWorldMatrix(true, false);
    hand.getWorldQuaternion(qHand); _v.setFromMatrixPosition(hand.matrixWorld);
    // direction de l'outil : vers le point sous le réticule (à 6 m au moins, pour ne pas loucher)
    const d = Math.max(6, lastDist); _w.copy(ctx.camera.position); ctx.camera.getWorldDirection(P2); _w.addScaledVector(P2, d).sub(_v);
    if (tool.kind !== 'ray') { const h = Math.hypot(_w.x, _w.z), a = lobPitch(h, _w.y, tool.speed, tool.gravity); if (Number.isFinite(a)) _w.y = Math.tan(a) * h; }
    _w.normalize(); mL.lookAt(ZERO, _w, YA); qAim.setFromRotationMatrix(mL);
    qRest.setFromAxisAngle(YA, p.yaw + 0.12).multiply(qx.setFromAxisAngle(XA, tool.id === 'pichenette' ? -0.28 : -0.14));
    const k = Number.isFinite(ch.aimWeight) ? ch.aimWeight : aimK;
    qRest.slerp(qAim, k * k * (3 - 2 * k)); if (ch.toolTurn) qRest.multiply(ch.toolTurn); model.group.quaternion.copy(qHand.invert().multiply(qRest)); seat(model);
    const m = mags[tool.id]; model.setReload(m.reloadK); if (m.reloadK < 0) model.setCharge(m.ammo / tool.mag);
    model.update(dt);
  }
  /** Bouche de l'outil dans le monde. */
  function muzzleAt(o) {
    if (model && heldBy) { model.muzzle.getWorldPosition(o); const p = player().pos; if (Math.hypot(o.x - p.x, o.z - p.z) < 2.5) return o; }
    const p = player(); return o.set(p.pos.x - Math.sin(p.camera.yaw) * 0.5, p.pos.y + 1.35, p.pos.z - Math.cos(p.camera.yaw) * 0.5);
  }

  function setOut(on, quiet) {
    if (on === out) return;
    out = on; outT = 0;
    const p = player(), ar = p?.armed;
    p?.input?.setArmed?.(on);
    if (ar) { ar.on = on; if (!on) { ar.aim = ar.fight = false; ar.reload = -1; } ar.tool = on ? tool?.id ?? null : null; }
    hud.visible = on;
    if (on) {
      if (!model) { const id = tool?.id || hud.tools[0]; tool = null; setTool(id, true); }
      if (ar) ar.tool = tool.id;
      prevFire = !!p?.input?.state?.fire; wantFire = -9; retT = 0;
      if (!quiet) { snd('arms_draw'); rumble(30, 0.3); }
      bus.emit('arms:equip', { tools: hud.tools.slice(), missionId: M?.id ?? null });
    } else {
      if (tool && mags[tool.id]) { mags[tool.id].reloadT = -1; mags[tool.id].reloadK = -1; }
      model?.dispose(); model = null; heldBy = null;
      p?.camera?.shoulder?.(0); if (p?.camera?.assist) p.camera.assist.slow = 1;
      p?.character?.setAim?.(null);
      hud.cross = 'none'; for (const t of hud.threats) t.on = false;
      if (!quiet) snd('arms_stow');
    }
  }

  // ------------------------------------------------------------------------------------------------ tir
  const rec = { up: 0, side: 0 };
  const matOf = (r) => (r.kind === 'water' ? 'eau' : r.kind === 'ground' ? 'sol' : r.kind === 'vehicle' || METAL[r.tag] ? 'metal' : WOODY[r.tag] ? 'bois' : 'pierre');
  /** Origine et direction du regard : le rayon part du plan du joueur, jamais de derrière lui. */
  function eyeRay() {
    const p = player(); ctx.camera.getWorldDirection(P2); D.x = P2.x; D.y = P2.y; D.z = P2.z; O.copy(ctx.camera.position);
    const t0 = Math.max(0, (p.pos.x - O.x) * D.x + (p.pos.y + (p.eyeY || 1.55) - O.y) * D.y + (p.pos.z - O.z) * D.z);
    O.addScaledVector(P2, t0);
  }
  /** Épaule d'où part vraiment le tir. */
  function shoulderPoint(o) { const p = player(), y = p.camera.yaw, s = 0.2 * side; return o.set(p.pos.x + Math.cos(y) * s, p.pos.y + (p.eyeY || 1.55) - 0.08, p.pos.z - Math.sin(y) * s); }
  /**
   * Le point (x, y, z) est-il joignable depuis l'épaule ? Rend true, ou écrit R2 (l'obstacle) et rend false.
   */
  function clearFrom(o, x, y, z) {
    let dx = x - o.x, dy = y - o.y, dz = z - o.z; const l = Math.hypot(dx, dy, dz); if (l < 0.6) return true;
    dx /= l; dy /= l; dz /= l;
    cast(o.x, o.y, o.z, dx, dy, dz, l - 0.5, R2, true);
    return R2.kind === 'none';
  }
  const _sh = new V3(), _mz = new V3(), aErr = { yaw: 0, pitch: 0, a: 0 };

  function shoot() {
    const p = player(), m = mags[tool.id], T = now();
    eyeRay();
    // passant dans l'axe, avant la cible : l'outil refuse, sans rien dépenser
    if (tool.kind === 'ray') {
      cast(O.x, O.y, O.z, D.x, D.y, D.z, tool.max, R);
      if (innocentOnRay(O.x, O.y, O.z, D.x, D.y, D.z, R.t)) { hud.cross = 'blocked'; if (T - refusedAt > 0.35) snd('arms_block'); refusedAt = T; return; }
    }
    if (m.ammo <= 0) { if (T - dryAt > 0.35) { dryAt = T; snd('arms_dry'); } reload(true); return; }
    if (!tryFire(m, tool, T)) return;
    shotN++; stats.shots++; firedAt = T; wantFire = -9;
    // fireAt déclenche le recul des bras (lot A) : au pinceau, 9 coups par seconde, un sur trois suffit
    if (p.armed && (tool.id !== 'barbouilleur' || T - p.armed.fireAt > 0.3)) p.armed.fireAt = T;
    const sp = spreadOf(tool, aimK, m.bloom, p.speed || 0, !!p.crouch);
    correct(); deviate(D, sp, Math.random(), Math.random());
    shoulderPoint(_sh); muzzleAt(_mz);
    if (tool.kind === 'ray') fireRay(); else launch();
    // sensation : son, éclat, recul, secousse de l'outil et vibration dans l'image même du tir
    snd(tool.id); fx.muzzle(model?.muzzle, tool.color, tool.id === 'barbouilleur' ? 0.35 : 1); model?.pulse(1); model?.setCharge(m.ammo / tool.mag);
    recoilOf(tool, shotN, aimK, !!p.crouch, rec); p.camera?.recoil?.(rec.up, rec.side);
    rumble(tool.id === 'epuisette' ? 45 : tool.id === 'barbouilleur' ? 10 : 18, tool.id === 'epuisette' ? 0.5 : 0.25);
    bus.emit('arms:fire', { tool: tool.id, x: _mz.x, y: _mz.y, z: _mz.z });
    if (T - lastAlarm > 2) { lastAlarm = T; try { ctx.traffic?.alarm?.(p.pos.x, p.pos.z, 1, true, p.pos.y); } catch { /* sans piétons */ } }
    if (aimK > 0.5) did('aim');
    if (tool.id === 'epuisette') did('epuisette'); // (le Barbouilleur est appris quand un voleur est aveuglé, pas au premier tir)
    if (m.ammo <= 0) reload(true);
  }
  function fireRay() {
    const rep = M?.rep; if (rep) rep.shots++;
    cast(O.x, O.y, O.z, D.x, D.y, D.z, tool.max, R);
    const nt = notes.raycast(O.x, O.y, O.z, D.x, D.y, D.z, R.t);
    if (nt >= 0) { // une bulle de musique : elle éclate, le tir ne compte pas
      if (rep) rep.shots--; hud.hitAt = now(); hud.hitKind = 'body'; did('fire'); fx.tracer(_mz.x, _mz.y, _mz.z, O.x + D.x * nt, O.y + D.y * nt, O.z + D.z * nt, tool.color); notes.pop(); rumble(35, 0.4); return;
    }
    let r = R, x = O.x + D.x * R.t, y = O.y + D.y * R.t, z = O.z + D.z * R.t;
    if (!clearFrom(_sh, x, y, z)) { // un obstacle entre l'épaule et le point visé : c'est lui qui reçoit
      const l = Math.hypot(x - _sh.x, y - _sh.y, z - _sh.z), k = R2.t / l; x = _sh.x + (x - _sh.x) * k; y = _sh.y + (y - _sh.y) * k; z = _sh.z + (z - _sh.z) * k; r = R2;
    }
    fx.tracer(_mz.x, _mz.y, _mz.z, x, y, z, tool.color);
    checkNear(_sh.x, _sh.y, _sh.z, D.x, D.y, D.z, R.t, R.kind === 'foe');
    if (r.kind === 'foe') { if (rep) rep.hits++; strike(r.foe, r.part, damageAt(tool, R.t, r.part === 'weak'), x, y, z, D.x, D.z); } else if (r.kind !== 'none') { fx.impact(x, y, z, r.nx, r.ny, r.nz, matOf(r)); snd('arms_wall', { x, z, volume: 0.5, kind: matOf(r) }); }
  }
  /** Un adversaire est touché : dégâts, marque, son, compte rendu. */
  function strike(foe, part, dmg, x, y, z, dx, dz) {
    if (foe.up === false) { fx.impact(x, y, z, -D.x, -D.y, -D.z, 'foe'); return 'body'; }
    const res = foes.hit(foe, { dmg, part, dirX: dx, dirZ: dz, tool: tool.id }) || 'hit';
    const kind = res === 'down' ? 'down' : res === 'weak' ? 'weak' : res === 'blocked' ? 'blocked' : 'body';
    if (kind === 'blocked') { fx.impact(x, y, z, -D.x, -D.y, -D.z, 'metal'); snd('arms_block', { x, z }); shieldAt = now(); } else {
      fx.impact(x, y, z, -D.x, -D.y, -D.z, 'foe');
      hud.hitAt = now(); hud.hitKind = kind; if (M && part === 'weak') M.rep.weak++; if (foe.netT > 0) did('netted');
      snd(part === 'weak' ? 'arms_weak' : 'arms_hit'); if (part === 'weak') { did('weak'); if (foe.role === 'metronome' || foe.role === 'grand') { did('shield'); did('boss'); } } else bodyHits++;
      if (kind === 'down') { rumble(60, 0.7); p_kick(1.6); if ((foes.remaining ?? 1) === 0 || foe.role === 'grand') slowT = foe.role === 'grand' ? 0.9 : SLOW_SEC; }
    }
    bus.emit('arms:hit', { tool: tool.id, kind, role: foe.role });
    return kind;
  }
  const p_kick = (d) => { try { player()?.camera?.kick?.(-d); } catch { /* sans caméra */ } };
  let bodyHits = 0, shieldAt = -9;

  // ---- projectiles : filets et boules de peinture (réserves fixes)
  const mkShot = () => ({ on: false, kind: '', x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, d: 0, spin: 0, tool: null });
  const shots = Array.from({ length: NET_MAX + BALL_MAX }, mkShot);
  function launch() {
    const net = tool.kind === 'net', a = net ? 0 : NET_MAX, b = net ? NET_MAX : NET_MAX + BALL_MAX;
    let s = shots[a]; for (let i = a; i < b; i++) if (!shots[i].on) { s = shots[i]; break; }
    // le projectile vise le point sous le réticule par la trajectoire tendue ; au-delà de sa portée, il part droit
    cast(O.x, O.y, O.z, D.x, D.y, D.z, tool.max + 6, R);
    let x = O.x + D.x * R.t - _mz.x, y = O.y + D.y * R.t - _mz.y, z = O.z + D.z * R.t - _mz.z; const h = Math.hypot(x, z), pit = lobPitch(h, y, tool.speed, tool.gravity);
    if (Number.isFinite(pit) && h > 0.5 && x * D.x + z * D.z > 0) { x /= h; z /= h; y = Math.sin(pit); const cp = Math.cos(pit); x *= cp; z *= cp; } else { x = D.x; y = D.y; z = D.z; }
    // bouche derrière un mur : le coup part de l'épaule
    const o = clearFrom(_sh, _mz.x, _mz.y, _mz.z) ? _mz : _sh;
    const v = tool.speed * (net ? 1 : 0.92 + 0.16 * Math.random());
    s.on = true; s.kind = tool.kind; s.tool = tool; s.x = o.x; s.y = o.y; s.z = o.z; s.vx = x * v; s.vy = y * v; s.vz = z * v; s.d = 0; s.spin = Math.random() * 6;
  }
  function stepShots(dt) {
    for (let i = 0; i < shots.length; i++) {
      const s = shots[i]; if (!s.on) continue;
      const T = s.tool; flyStep(s, T.gravity, dt); s.spin += dt * 9;
      let dx = s.x - s.px, dy = s.y - s.py, dz = s.z - s.pz; const l = Math.hypot(dx, dy, dz) || 1e-6; dx /= l; dy /= l; dz /= l; s.d += l;
      const net = s.kind === 'net', r = net ? T.r0 + (T.r1 - T.r0) * clamp(s.d / 12, 0, 1) : 0.09;
      if (net) { // le filet ouvert attrape large : l'adversaire le plus proche de sa toile
        const f = foeWithin(s, r); if (f) { catchFoe(f, s); s.on = false; continue; }
      }
      cast(s.px, s.py, s.pz, dx, dy, dz, l, R);
      if (notes.left > 0 && notes.raycast(s.px, s.py, s.pz, dx, dy, dz, R.kind === 'none' ? l : R.t) >= 0) { notes.pop(); hud.hitAt = now(); hud.hitKind = 'body'; if (!net) { s.on = false; continue; } } // les bulles éclatent avec tous les outils
      if (R.kind === 'none') {
        if (s.d > T.max * 1.5) { s.on = false; continue; }
        if (net) fx.flyNet(s.x, s.y, s.z, dx, dy, dz, r, s.spin); else fx.ball(s.x, s.y, s.z, 0.075, T.color);
        continue;
      }
      s.on = false; const x = s.px + dx * R.t, y = s.py + dy * R.t, z = s.pz + dz * R.t;
      if (R.kind === 'foe') { if (net) catchFoe(R.foe, s); else splash(R.foe, R.part, T, x, y, z, dx, dz); continue; }
      if (net) { if (R.kind !== 'water') { const c = ctx.camera.position, near = Math.hypot(c.x - x, c.z - z) < 4.5; fx.net(null, x, R.kind === 'ground' ? y : ctx.heightAt(x, z, y), z, near ? 0.4 : 0.75, near ? 0.3 : 1.6); } // (tombé aux pieds du joueur : il se replie aussitôt, sans boucher la vue)
        else fx.impact(x, y, z, 0, 1, 0, 'eau'); snd('arms_wall', { x, z, volume: 0.6, kind: 'bois' }); } else if (R.kind === 'water') fx.impact(x, y, z, 0, 1, 0, 'eau'); else { if (R.kind !== 'vehicle') fx.splat(x, y, z, R.nx, R.ny, R.nz, T.color); snd('splat', { x, z, volume: 0.7 }); }
    }
  }
  function foeWithin(s, r) {
    const L = foes?.list; if (!L) return null; let best = null, bd = r + 0.42;
    for (let i = 0; i < L.length; i++) { const f = L[i]; if (f.up === false || !f.pos || f.wait > 0) continue; const c = chest(f), d = Math.hypot(c.x - s.x, (c.y - s.y) * 0.62, c.z - s.z) - (f.role === 'grand' ? 1 : 0); if (d < bd) { bd = d; best = f; } }
    return best;
  }
  /** Point à viser d'un adversaire : sa poitrine, telle qu'il se tient en ce moment (assis derrière sa caisse, en vol…). */
  const _ch = { x: 0, y: 0, z: 0 };
  const chest = (f) => { if (f.chest && Number.isFinite(f.chest.y)) return f.chest; _ch.x = f.pos.x; _ch.y = f.pos.y + 1.05; _ch.z = f.pos.z; return _ch; };
  function catchFoe(f, from) {
    if (f.up === false) return;
    fx.netFrom(from.x, from.y, from.z); // la toile en vol se referme sur lui
    const sec = foes.net(f); fx.netFrom(); let caught = 1; if (M) M.rep.nets++;
    if (f.role !== 'grand') { // la toile est large : tous les voleurs serrés contre lui sont pris avec
      const L = foes.list; for (let i = 0; i < L.length; i++) { const o = L[i]; if (o === f || o.up === false || !o.pos || o.wait > 0 || o.netT > 0 || o.role === 'grand' || Math.hypot(o.pos.x - f.pos.x, o.pos.z - f.pos.z) > NET_WIDE || Math.abs(o.pos.y - f.pos.y) > 1.8) continue; foes.net(o); caught++; if (M) M.rep.nets++; }
      if (M) M.rep.combo = Math.max(M.rep.combo, caught);
      if (caught > 1) { g.toast(caught > 2 ? `${caught} voleurs d'un seul filet !` : 'Coup double : deux voleurs, un filet !', 'success'); snd('arms_weak'); }
    }
    hud.hitAt = now(); hud.hitKind = f.up === false ? 'down' : 'body'; rumble(50, 0.5); snd('arms_hit');
    bus.emit('arms:hit', { tool: 'epuisette', kind: f.up === false ? 'down' : 'body', role: f.role }); void sec;
  }
  function splash(f, part, T, x, y, z, dx, dz) {
    const k = 0.5 + Math.random() * 0.9, gx = f.pos.x + dx * k + (Math.random() - 0.5) * 0.7, gz = f.pos.z + dz * k + (Math.random() - 0.5) * 0.7;
    fx.smear(x, y, z, -dx, 0, -dz, T.color, gx, ctx.heightAt(gx, gz, f.pos.y + 0.5), gz); snd('splat', { x, z, volume: 0.7 });
    if (f.up === false) return;
    const keep = tool; tool = T; strike(f, part, T.dmg * (part === 'weak' ? T.weak : 1), x, y, z, dx, dz); tool = keep;
    if (f.up !== false && foes.paint?.(f, T.color) && M) { M.rep.blinds++; did('barbouilleur'); }
  }

  // ------------------------------------------------------------------------------------------------ aide à la visée
  let aimFoe = null, aimT = 0;
  const assistOn = () => ctx.ui?.prefs?.aimAssist !== false;
  /** Meilleure cible sous l'aimant : debout, dans le cône, visible depuis l'épaule. Recalculée 10 fois par seconde. */
  function pickFoe(cone) {
    const L = foes?.list, c = ctx.camera.position, p = player(); if (!L) return null; let best = null, bs = 0;
    for (let i = 0; i < L.length; i++) {
      const f = L[i]; if (f.up === false || !f.pos || f.wait > 0) continue;
      const q = chest(f); if (Math.hypot(f.pos.x - p.pos.x, f.pos.z - p.pos.z) > (tool.max || 60)) continue;
      aimError(c.x, c.y, c.z, p.camera.yaw, p.camera.pitch, q.x, q.y, q.z, aErr); const k = magnet(aErr.a, cone) * (f === aimFoe ? 1.25 : 1);
      if (k <= bs) continue; shoulderPoint(_sh); if (!clearFrom(_sh, q.x, q.y, q.z)) continue; bs = k; best = f;
    }
    return best;
  }
  function assist(dt) {
    const p = player(), rig = p.camera, A = ASSIST[p.input?.device] || ASSIST.kbd, as = rig?.assist;
    if (!as) return; as.slow = 1;
    if (!A.cone || !assistOn() || aimK < 0.3) { aimFoe = null; return; }
    if ((aimT -= dt) <= 0) { aimT = 0.1; aimFoe = pickFoe(A.cone); }
    if (!aimFoe || aimFoe.up === false) return;
    const c = ctx.camera.position, q = chest(aimFoe); aimError(c.x, c.y, c.z, rig.yaw, rig.pitch, q.x, q.y, q.z, aErr);
    const k = magnet(aErr.a, A.cone); if (k <= 0) return;
    as.slow = 1 - (1 - A.slow) * k;
    // la caméra suit la cible sans jamais la viser toute seule : elle s'arrête à 0,6° près
    const step = A.follow * DEG * dt * k, a = aErr.a; if (a > 0.6 * DEG) { const u = Math.min(1, step / a); as.yaw += aErr.yaw * u; as.pitch += aErr.pitch * u; }
  }
  /** Au tir (doigt et manette) : la direction est ramenée d'au plus `corr` degrés vers la cible accrochée. */
  function correct() {
    const A = ASSIST[player().input?.device]; if (!A || !A.corr || !assistOn() || !aimFoe || aimFoe.up === false) return;
    const q = chest(aimFoe); let x = q.x - O.x, y = q.y - O.y, z = q.z - O.z; const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
    const a = Math.acos(clamp(x * D.x + y * D.y + z * D.z, -1, 1)); if (a < 1e-4 || a > A.cone * DEG * 0.5) return;
    const k = Math.min(1, (A.corr * DEG) / a); D.x += (x - D.x) * k; D.y += (y - D.y) * k; D.z += (z - D.z) * k; const n = Math.hypot(D.x, D.y, D.z); D.x /= n; D.y /= n; D.z /= n;
  }

  // ------------------------------------------------------------------------------------------------ aplomb
  const tgt = { x: 0, y: 0, z: 0, eyeY: 1.55, vx: 0, vz: 0, safe: false, yawCam: 0, pitchCam: 0 };
  let lx = 0, lz = 0, lvx = 0, lvz = 0;
  /** Le joueur vu par les adversaires ; safe = on ne l'attaque pas (à terre, au volant, hors de la zone, écran ouvert). */
  function target() {
    const p = player();
    tgt.x = p.pos.x; tgt.y = p.pos.y; tgt.z = p.pos.z; tgt.eyeY = p.eyeY || 1.55; tgt.vx = lvx; tgt.vz = lvz; tgt.yawCam = p.camera?.yaw ?? p.yaw; tgt.pitchCam = p.camera?.pitch ?? 0;
    tgt.safe = !out || !!ko || p.mode === 'vehicle' || now() < safeUntil;
    return tgt;
  }
  function hurt({ dmg = 10, dirX = 0, dirZ = 0, from = null } = {}) {
    const p = player(), T = now();
    if (!M || ko || !p || p.mode === 'vehicle' || p.photo?.on || T < safeUntil) return 'safe';
    if (p.rollSafe) { did('roll'); return 'dodge'; }
    if (T - hurtAt < PLAYER.hurtImmune) return 'safe';
    hurtAt = T; aplomb = Math.max(0, aplomb - dmg * mercy(S?.ko || 0));
    hud.hurtAt = T; hud.aplomb = aplomb / PLAYER.aplomb; hurts++;
    const l = Math.hypot(dirX, dirZ) || 1, c = Math.cos(p.yaw), s = Math.sin(p.yaw), ux = dirX / l, uz = dirZ / l;
    p.character?.flinch?.(ux * c - uz * s, ux * s + uz * c, clamp(dmg / 22, 0.3, 1)); p.camera?.shake?.(clamp(dmg / 60, 0.1, 0.35));
    snd('arms_hurt'); rumble(clamp(dmg * 6, 60, 140), 0.8);
    const fxp = from?.pos ? from.pos : null; const a = fxp ? screenAngle(fxp.x, fxp.z) : screenAngle(p.pos.x - ux * 5, p.pos.z - uz * 5);
    bus.emit('arms:hurt', { dmg, k: hud.aplomb, ang: a });
    if (aplomb <= 0) knockOut(ux, uz);
    return 'hit';
  }
  let hurts = 0;
  const screenAngle = (x, z) => { const p = player(), dx = x - p.pos.x, dz = z - p.pos.z, y = p.camera?.yaw ?? p.yaw, f = -Math.sin(y) * dx - Math.cos(y) * dz, r = Math.cos(y) * dx - Math.sin(y) * dz; return Math.atan2(r, f); };
  function knockOut(ux, uz) {
    const p = player();
    ko = { t: 0, veiled: false }; if (S) S.ko++; if (M) M.rep.ko++;
    setOut(false, true); hud.visible = false;
    p.stun?.({ dirX: ux, dirZ: uz, speed: 3.4 }); // (au-dessus du seuil de chute, sinon le personnage ne ferait que tituber)
    snd('arms_ko'); rumble(180, 1); bus.emit('arms:ko', { n: M?.rep.ko || 1 });
  }
  function stepKO(dt) {
    ko.t += dt;
    if (!ko.veiled && ko.t > KO_VEIL) { ko.veiled = true; g.veil?.('Vous reprenez vos esprits…'); }
    if (ko.t < KO_BACK) return;
    const c = arena?.cp && Number.isFinite(arena.cp.x) ? arena.cp : null, p = player();
    const x = c ? c.x : S?.scene?.cp?.[0] ?? p.pos.x, z = c ? c.z : S?.scene?.cp?.[1] ?? p.pos.z, yaw = c && Number.isFinite(c.yaw) ? c.yaw : S ? Math.atan2(-(S.step.x - x), -(S.step.z - z)) : p.yaw;
    wake(x, z, yaw, c?.y); foes?.hush?.(1.5); safeUntil = now() + PLAYER.reviveImmune;
    if (S?.ko === 1 && S.left < S.total) g.toast('Les voleurs endormis dorment toujours. Reprenez !', 'info');
  }
  /** Fin d'un étourdissement : debout, voile levé, aplomb plein. */
  function wake(x, z, yaw, y) {
    const p = player(); ko = null; aplomb = PLAYER.aplomb; hud.aplomb = 1; hurtAt = -9; lx = x; lz = z;
    try { if (p.revive) p.revive(x, z, yaw, y); else p.teleport?.(x, z, yaw, y); } finally { g.unveil?.(); }
  }

  // ------------------------------------------------------------------------------------------------ conseils en situation
  // Chaque conseil n'apparaît que dans SA situation, s'efface dès que le geste est fait, et n'est jamais redonné ensuite
  // (g.save.data.arms.tips). La première mission s'apprend ainsi sans page d'aide.
  const learned = () => { const d = (g.save.data.arms ||= {}); return (d.tips ||= {}); };
  function did(id) { const L = learned(); if (id in WHAT && !L[id]) { L[id] = 1; g.save.write(); if (hint?.id === id) hintEnd = Math.min(hintEnd, now() + 0.35); } }
  const WHAT = { wave: 1, lock: 1, fire: 1, aim: 1, cover: 1, roll: 1, weak: 1, reload: 1, epuisette: 1, barbouilleur: 1, blocked: 1, shield: 1, boss: 1, netted: 1 };
  const say = (k, p, t) => { const d = player()?.input?.device; return d === 'touch' ? t : d === 'pad' ? p : k; };
  const T_ = (chip, text, sub = '') => ({ chip, text, sub });
  const HINTS = [
    ['lock', () => player().input && !player().input.isTouch && player().input.device === 'kbd' && !player().input.locked && !out_locked, () => T_('Clic', 'Cliquez dans l\'image pour prendre la visée')],
    ['fire', () => !S?.begun && notes.left > 0, () => say(T_('Clic gauche', 'Éclatez les bulles de musique !', 'Clic droit pour mieux viser'), T_('RT', 'Éclatez les bulles de musique !', 'LT pour mieux viser'), T_(null, 'TIRER : éclatez les bulles !', ''))],
    ['aim', () => fighting(), () => say(T_('Clic droit', 'Visez un voleur', 'puis clic gauche : chut, il dort !'), T_('LT', 'Visez un voleur', 'puis RT : chut, il dort !'), T_(null, 'VISER, puis TIRER', 'Glissez le doigt sur TIRER pour suivre la cible'))],
    ['blocked', () => fighting() && now() - refusedAt < 0.6, () => T_(null, 'Un passant est dans l\'axe', 'L\'outil attend : décalez-vous d\'un pas')],
    ['epuisette', () => fighting() && hud.tools.includes('epuisette') && tool.id !== 'epuisette' && foesUp() > 1, () => say(T_('Molette', 'Prenez l\'Épuisette', 'Son filet immobilise un voleur, même malin'), T_('Croix ◄ ►', 'Prenez l\'Épuisette', 'Son filet immobilise un voleur, même malin'), T_(null, 'Bouton OUTIL : l\'Épuisette', 'Son filet immobilise un voleur'))],
    ['barbouilleur', () => fighting() && !foes?.boss?.on && hud.tools.includes('barbouilleur') && tool.id !== 'barbouilleur' && closeFoe(20), () => say(T_('Molette', 'Essayez le Barbouilleur, de près', 'Trois touches de peinture et il ne voit plus rien'), T_('Croix ◄ ►', 'Essayez le Barbouilleur, de près', 'Trois touches de peinture et il ne voit plus rien'), T_(null, 'Bouton OUTIL : le Barbouilleur', 'De près, il ne voit plus rien'))],
    ['netted', () => tool.id === 'epuisette' && netted(), () => say(T_('Molette', 'Pris ! Endormez-le à la Pichenette', 'Il va se libérer : ne traînez pas'), T_('Croix ◄ ►', 'Pris ! Endormez-le à la Pichenette', 'Il va se libérer : ne traînez pas'), T_(null, 'Pris ! OUTIL, puis endormez-le', ''))],
    ['cover', () => fighting() && hurts >= 2 && aplomb < 75 && !foes.boss?.on, () => say(T_('X', 'Baissez-vous derrière une caisse', 'À l\'abri, votre aplomb revient'), T_('Manche droit', 'Baissez-vous derrière une caisse', 'À l\'abri, votre aplomb revient'), T_(null, 'ABRI, derrière une caisse', 'À couvert, votre aplomb revient'))],
    ['reload', () => fighting() && now() - S.begunAt > 12 && mags[tool.id].ammo <= 3 && mags[tool.id].ammo > 0 && mags[tool.id].reloadT < 0 && player().input?.device !== 'touch', () => say(T_('R', 'Rechargez à l\'abri'), T_('Croix ▼', 'Rechargez à l\'abri'), T_(null, ''))],
    ['weak', () => fighting() && bodyHits >= 6 && tool.id === 'pichenette' && backSeen() && !menaced(), () => T_(null, 'Il vous tourne le dos : visez son bocal !', 'Deux fois plus efficace')],
    ['shield', () => now() - shieldAt < 1.5 && shieldSeen() && !(foes.boss?.on && !learned().wave), () => (foes.boss?.on ? T_(null, 'Devant, il est blindé', 'Attendez qu\'il s\'incline, essoufflé : sa batterie s\'ouvre') : T_(null, 'Devant, il est blindé', 'Attendez que son volet s\'ouvre, ou passez derrière'))],
    ['roll', () => fighting() && hurts >= 3 && !foes.boss?.on, () => say(T_('Espace', 'en visant : roulade', 'Rien ne vous touche pendant qu\'elle dure'), T_('A', 'en visant : roulade', 'Rien ne vous touche pendant qu\'elle dure'), T_(null, 'ROULER : rien ne vous touche', ''))],
  ];
  const fighting = () => !!S?.begun && !S.cleared && !ko;
  const netted = () => { const L = foes?.list; if (L) for (let i = 0; i < L.length; i++) if (L[i].up !== false && L[i].netT > 0 && L[i].role !== 'grand') return true; return false; };
  const foesUp = () => { const L = foes?.list; let n = 0; if (L) for (let i = 0; i < L.length; i++) if (L[i].up !== false) n++; return n; };
  const closeFoe = (d) => { const L = foes?.list, p = player().pos; if (L) for (let i = 0; i < L.length; i++) if (L[i].up !== false && L[i].pos && Math.hypot(L[i].pos.x - p.x, L[i].pos.z - p.z) < d) return true; return false; };
  /** Un voleur visible, assez près, qui montre son dos ? (le conseil du bocal n'a de sens qu'à ce moment-là) */
  const backSeen = () => { const L = foes?.list, p = player().pos; if (L) for (let i = 0; i < L.length; i++) { const f = L[i]; if (f.up === false || f.kind !== 'human' || !f.seen) continue; const dx = f.pos.x - p.x, dz = f.pos.z - p.z, d = Math.hypot(dx, dz) || 1; if (d < 20 && (-Math.sin(f.yaw) * dx - Math.cos(f.yaw) * dz) / d > 0.6) return true; } return false; };
  /** Un voleur tout proche annonce son coup : ce n'est pas le moment d'un conseil. */
  const menaced = () => { const L = foes?.list, p = player().pos; if (L) for (let i = 0; i < L.length; i++) if (L[i].up !== false && L[i].warn > 0 && L[i].pos && Math.hypot(L[i].pos.x - p.x, L[i].pos.z - p.z) < 5) return true; return false; };
  /** Celui qui a surgi dans le dos, tant qu'on ne l'a pas vu. */
  const lurking = () => { const L = foes?.list; if (L) for (let i = 0; i < L.length; i++) if (L[i].up !== false && L[i].sneak && !L[i].seen) return true; return false; };
  const shieldSeen = () => { const L = foes?.list; if (L) for (let i = 0; i < L.length; i++) if (L[i].up !== false && (L[i].role === 'metronome' || L[i].role === 'grand') && !L[i].open) return true; return false; };
  let hint = null, hintEnd = 0, hintNext = 0, hintT = 0, crouchT = 0, out_locked = false; const shownAt = {};
  function stepHints(dt) {
    const p = player(), T = now();
    if (p.input?.locked) { out_locked = true; if (hint?.id === 'lock') hint = null; }
    if (p.crouch) { crouchT += dt; if (crouchT > 0.8) did('cover'); } else crouchT = 0;
    if (p.rolling) did('roll');
    if ((hintT -= dt) > 0) return; hintT = 0.15;
    if (hint && (T > hintEnd || !out || (hint.fight && !fighting()) || api.radio || (hint.id === 'epuisette' && tool?.id === 'epuisette' && T - hintEnd > -4) || (hint.id === 'fire' && (S?.begun || !notes.left)) || (hint.id === 'weak' && T > hintEnd - 4.3 && !backSeen()))) { hint = null; hintNext = T + 2; }
    if (hint || !out || T < hintNext || outT < 0.9 || api.radio || S?.cleared) return; // (jamais en même temps que la voix de Colette)
    const L = learned();
    for (const [id, when, make] of HINTS) {
      if (L[id] || (shownAt[id] || 0) >= (id === 'weak' ? 1 : 2) || !when()) continue;
      const t = make(); if (!t.text) continue;
      shownAt[id] = (shownAt[id] || 0) + 1; hint = { id, fight: fighting(), ...t }; hintEnd = T + (id === 'fire' ? 14 : id === 'aim' || id === 'lock' ? 10 : 5.5);
      return;
    }
  }

  // ------------------------------------------------------------------------------------------------ mission
  function canBegin(def) {
    if (!def?.arms) return null;
    if (!createFoes || !createArena || !FOES.SCENES?.[def.arms]) return 'Le matériel d\'agent est en révision : revenez bientôt.';
    if (player()?.mode === 'vehicle') return 'Descendez du véhicule pour recevoir votre matériel d\'agent.';
    if (player()?.gliding || player()?.photo?.on) return 'Posez-vous d\'abord : votre matériel d\'agent vous attend.';
    return null;
  }
  function begin(def, active) {
    if (M) end('aborted');
    endLinger();
    if (!def?.arms || !kit()) return false;
    bind();
    M = { def, id: def.id, key: def.arms, a: active, t0: now(), rep: { foes: 0, ko: 0, shots: 0, hits: 0, weak: 0, nets: 0, blinds: 0, near: 0, combo: 0, jumps: 0 }, warned: false, friend: false, nearAt: -9 };
    mags = {}; for (const id of loadoutAt(M.key, 99)) mags[id] = createMag(TOOLS[id]);
    hud.tools = loadoutAt(M.key, 0); tool = TOOLS[hud.tools[0]]; hud.tool = tool.id; hud.mag = tool.mag; hud.ammo = tool.mag;
    clearStep(); ko = null; aplomb = PLAYER.aplomb; hud.aplomb = 1; slippers(true); hurtAt = safeUntil = -9; hurts = bodyHits = 0; hint = null; hintNext = 0; shotN = 0;
    for (const k in shownAt) delete shownAt[k];
    slowT = 0; outT = 0; notes.clear();
    M.sow = def.steps?.[0]?.scale ? 1.5 : 0; // (la gamme est semée dès que le ruban du guidage est tracé)
    return true;
  }
  /** Prépare l'étape de combat i (idempotent) : terrain, puis adversaires dès que le joueur approche. */
  function startStep(i, step) {
    if (!M || !step || (S && S.i === i)) return;
    clearStep();
    const scene = FOES.SCENES?.[M.key]?.[i]; if (!scene) return;
    S = { i, step, scene, begun: false, cleared: false, clearedAt: 0, ko: 0, total: 0, left: 0 };
    try { arena.prepare(M.key, i, step); } catch (e) { console.error('[armes] terrain', e); }
  }
  /** L'étape préparée est-elle l'étape en cours ? (un terrain se monte d'avance pendant l'étape qui le précède) */
  const now_ = (i) => !Number.isFinite(M.a?.stepIndex) || M.a.stepIndex === i;
  /** L'étape commence : outils confiés, annonce du nouveau, chargeurs pleins. */
  function give() {
    S.given = true;
    const before = hud.tools; hud.tools = loadoutAt(M.key, S.i);
    const fresh = hud.tools.find((t) => !before.includes(t));
    if (fresh) { bus.emit('ui:banner', { kind: 'gold', eyebrow: 'Colette vous confie un outil', title: TOOLS[fresh].name, sub: fresh === 'epuisette' ? 'Un filet, et le voleur ne bouge plus' : 'De la peinture plein les lunettes', ms: 3200, sound: 'arms_draw', tag: 'arms:tool' }); }
    // une même étape repart toujours chargeurs pleins
    for (const id in mags) { mags[id].ammo = TOOLS[id].mag; mags[id].reloadT = mags[id].reloadK = -1; mags[id].bloom = 0; }
  }
  function clearStep() {
    if (!S) return;
    try { foes?.clear?.(); } catch (e) { console.warn('[armes] adversaires', e); }
    try { arena?.clear?.(); } catch (e) { console.warn('[armes] terrain', e); }
    for (const s of shots) s.on = false;
    S = null; hud.boss.on = false;
  }
  function stepState(i) {
    if (!M || !S || S.i !== i) return { done: false, text: '', tip: 0 };
    const left = S.begun ? S.left : S.total, tip = S.cleared ? 1 : S.total ? clamp(1 - left / S.total, 0, 1) : 0;
    return { done: S.cleared && now() - S.clearedAt > (S.last ? (S.gala ? GALA : FINALE) : BREATH), begun: S.begun, text: !S.begun ? '' : ko ? 'Vous voilà sonné…' : foes.boss?.on && !S.cleared ? (foes.boss.phase === 'down' ? 'Bonne nuit, patron !' : foes.boss.phase === 'coming' ? 'Quelque chose approche…' : 'Endormez le grand robot') : S.cleared ? (S.last ? S.step.won || remainingText(0) : remainingText(0)) : now() - (S.behind ?? -9) < 3 && lurking() ? 'Derrière vous !' : remainingText(Math.max(1, left)), tip };
  }
  const stow = () => setOut(false);
  function report() {
    if (!M) return null;
    const r = M.rep, medals = medalsOf(r, M.key);
    return { foes: r.foes, ko: r.ko, acc: accPct(r), shots: r.shots, hits: r.hits, weak: r.weak, nets: r.nets, blinds: r.blinds, calm: !r.near, sec: Math.round((now() - M.t0) * 10) / 10, medals };
  }
  function end(reason = 'aborted') {
    if (!M) return;
    const m = M, won = reason === 'success';
    if (won) {
      const d = (g.save.data.arms ||= {}); d[m.id] = mergeBest(d[m.id], medalsOf(m.rep, m.key), { shots: m.rep.shots, hits: m.rep.hits, sec: Math.round((now() - m.t0) * 10) / 10 });
      if (complete(d[m.id]) && !d.slippers) { d.slippers = 1; slippers(true); bus.emit('ui:banner', { kind: 'gold', eyebrow: 'Trois médailles !', title: 'Les chaussons-lapins sont à vous', sub: 'Vous les porterez à chaque mission d\'agent', ms: 4600, sound: 'record', tag: 'arms:gift' }); }
      g.save.write();
    }
    setOut(false, won);
    if (ko) { const p = player(); wake(p.pos.x, p.pos.z, p.yaw, p.pos.y); }
    cue.on = false; player()?.input?.setLeap?.(false); notes.clear(); M = null; tool = null; hint = null; hud.visible = false; hud.tool = null; hud.tools = []; hud.boss.on = false;
    // réussite : les endormis et le décor restent là, à regarder, jusqu'à ce que le joueur s'éloigne ou que LINGER s'écoule
    if (won && S && foes?.list) { wonAt = now(); linger = { t: LINGER, x: arena.x, z: arena.z }; startCheer(); for (const s of shots) s.on = false; } else { clearStep(); slippers(false); fx?.clear?.(); }
    g.markers?.hush?.(false);
    const p = player(); if (p) { p.input?.setArmed?.(false); if (!cheer) p.camera?.shoulder?.(0); if (p.camera) p.camera.tight = 0; if (p.armed) { p.armed.on = p.armed.aim = p.armed.fight = false; p.armed.tool = null; p.armed.reload = -1; } }
    ambience(0, 0);
    bus.emit('arms:return', { reason });
  }
  let linger = null, wonAt = -99;
  /** Après une victoire : ils ronflent encore un moment, puis tout s'éclipse dans des nuages, loin des yeux ou en douceur. */
  function stepLinger(dt) {
    const p = player().pos, L = linger; L.t -= dt;
    foes.update(dt); arena.update?.(dt);
    if (L.t <= 0 || Math.hypot(p.x - L.x, p.z - L.z) > (arena.radius || 30) + 30) endLinger();
  }
  // ---- photo souvenir : le joueur se retourne vers la caméra et applaudit, les endormis derrière lui ; un geste rend la main
  let cheer = null;
  function startCheer() {
    const p = player(); if (!p || p.mode === 'vehicle' || !p.camera) return;
    let x = 0, z = 0, n = 0;
    for (const f of foes.list) if (f.pos && f.up === false) { const d = Math.hypot(f.pos.x - p.pos.x, f.pos.z - p.pos.z); if (d > 1.5 && d < 28) { const w = 1 / (4 + d); x += (f.pos.x - p.pos.x) * w; z += (f.pos.z - p.pos.z) * w; n++; } }
    if (!n && arena.horn) { x = arena.horn.x - p.pos.x; z = arena.horn.z - p.pos.z; }
    cheer = { t: 0, yaw: Math.hypot(x, z) > 0.05 ? Math.atan2(-x, -z) : p.camera.yaw };
  }
  function stepCheer(dt) {
    const p = player(), rig = p.camera, c = cheer; c.t += dt;
    if (c.t > CHEER || p.mode === 'vehicle' || M || !p.grounded || (c.t > 0.5 && (p.speed > 0.6 || p.input?.idleLook < 0.2))) { cheer = null; p.cheer = false; if (!M) rig.shoulder(0); return; }
    const k = 1 - Math.exp(-3.2 * dt); rig.yaw = wrap(rig.yaw + wrap(c.yaw - rig.yaw) * k); rig.pitch += (0.1 - rig.pitch) * k; rig.shoulder(0.8, 1);
    if (p.speed < 0.3) { p.yaw = wrap(p.yaw + wrap(rig.yaw + Math.PI - 0.35 - p.yaw) * (1 - Math.exp(-7 * dt))); p.cheer = c.t > 0.4; }
  }
  function endLinger() {
    if (!linger) return;
    linger = null;
    if (foes?.list) for (const f of foes.list) if (f.pos) { fx.puff(f.pos.x, f.pos.y + 0.5, f.pos.z, 7); fx.stars(f.pos.x, f.pos.y + 0.8, f.pos.z); }
    if (arena?.covers) for (const c of arena.covers) fx.puff(c.x, c.y + 0.6, c.z, 9);
    if (arena?.horn) fx.puff(arena.horn.x, arena.horn.y + 1, arena.horn.z, 9);
    clearStep(); if (!M) slippers(false);
  }
  // ---- récompense des trois médailles : des chaussons-lapins, aux pieds du joueur pendant les missions d'agent
  let bunny = null;
  function slippers(on) {
    const ch = on && g.save.data.arms?.slippers ? player()?.character : null;
    if (bunny && bunny.ch !== ch) { bunny.off(); bunny = null; }
    if (ch && !bunny && ch.mesh?.skeleton && wearSlippers) { try { bunny = { ch, off: wearSlippers(ch) }; } catch (e) { console.warn('[armes] chaussons', e); } }
  }
  // comptes rendus des adversaires (foes.js)
  bus.on('arms:foe', (e) => { if (M && (e?.kind === 'down' || e?.kind === 'giveup')) M.rep.foes++; });
  bus.on('arms:boss', (e) => { // il arrive, il s'endort : dans les deux cas, on veut le voir
    if (!M || (e?.phase !== 'coming' && e?.phase !== 'down')) return;
    const c = e.phase === 'coming'; if (S) S.gala = true; cue.on = true; cue.t = c ? 3.4 : 3; cue.x = e.x; cue.y = e.y + (c ? 3.4 : 5); cue.z = e.z; hint = null; hintNext = now() + (c ? 4.5 : 9);
  });
  bus.on('arms:jumped', (e) => { if (M) { did('wave'); if (e?.how === 'jump') M.rep.jumps++; } });
  bus.on('arms:behind', () => { if (S) S.behind = now(); if (hint?.id === 'weak') { hint = null; hintNext = now() + 2; } });
  bus.on('net:lost', () => { /* la mission se clôt par mission:result ('lost') : missionRunner → cleanup → end() */ });

  /** Ville étouffée (0..1) et couches de musique (0..3) : envoyées seulement quand elles changent. */
  function ambience(m, l) {
    if (Math.abs(m - muffled) > 0.03 || (m === 0 && muffled !== 0)) { muffled = m; try { ctx.audio?.muffle?.(m); } catch { /* lot D absent */ } }
    if (l !== level) { level = l; try { ctx.audio?.combat?.(l); } catch { /* lot D absent */ } }
  }

  // ------------------------------------------------------------------------------------------------ boucle
  /** Écran ouvert (menu, carte, tchat) ou mode photo : adversaires, projectiles et chronos se figent. */
  const paused = () => { try { return !!ctx.ui?.isOpen?.() || !!player()?.photo?.on; } catch { return false; } };
  function update(dt) {
    if (cheer) stepCheer(dt);
    if (!M) { if (linger && !paused()) stepLinger(dt); if (linger || fx?.busy) fx.update(dt); return; }
    const t0 = performance.now(), p = player(), pause = paused();
    if (dt > 0) { // vitesse lissée du joueur (visée anticipée des adversaires) ; une téléportation ne compte pas
      const vx = (p.pos.x - lx) / dt, vz = (p.pos.z - lz) / dt; if (Math.abs(vx) + Math.abs(vz) < 14) { lvx = damp(lvx, vx, 9, dt); lvz = damp(lvz, vz, 9, dt); } else lvx = lvz = 0; lx = p.pos.x; lz = p.pos.z;
    }
    if (!pause) step(dt, p);
    else if (out) setOut(false, true);
    if (fx) fx.update(pause ? 0 : dt);
    const ms = performance.now() - t0; stats.ms += (ms - stats.ms) * 0.05; if (ms > stats.msMax) stats.msMax = ms;
  }
  function step(dt, p) {
    const phase = M.a?.phase !== 'reporting';
    // --- étape de combat : terrain, vagues, fin
    if (S) {
      arena.update?.(dt);
      const d = Math.hypot(p.pos.x - S.step.x, p.pos.z - S.step.z);
      if (!S.given && now_(S.i)) give();
      if (!S.begun && now_(S.i) && arena.ready !== false && d < S.step.radius - 3 && p.mode !== 'vehicle' && phase) { S.begun = true; try { S.begunAt = now(); S.last = S.i === (M.a?.steps?.length ?? M.def.steps.length) - 1; notes.clear(); foes.begin(S.scene, arena); } catch (e) { console.error('[armes] adversaires', e); } S.total = Math.max(1, foes.total || foes.remaining || 1); S.left = S.total; snd('arms_alert'); }
      if (S.begun) {
        slowT = Math.max(0, slowT - dt); if (!ko) foes.update(slowT > 0 ? dt * SLOW_K : dt); else foes.update(dt * 0.35); // (sonné : la scène continue au ralenti derrière le voile)
        S.total = Math.max(S.total, foes.total || 0); S.left = foes.remaining ?? 0;
        if (foes.done && !S.cleared) { S.cleared = true; S.clearedAt = now(); hint = null; rumble(120, 0.6); }
        if (S.cleared && S.last && !S.finale && now() - S.clearedAt > 0.9) { // la note volée remonte au ciel, avec toute la gamme
          S.finale = true; const h = arena.horn; notes.finale(h ? h.x : p.pos.x, (h ? h.y : p.pos.y) + 1.6, h ? h.z : p.pos.z); if (S.gala) notes.gala(); arena.burst?.(1); bus.emit('arms:finale', { id: M.id, gala: !!S.gala, sec: S.gala ? GALA : FINALE });
        }
      }
      g.markers?.hush?.(S.begun && !S.cleared);
      if (ko) stepKO(dt);
      const near = d < S.step.radius + PLAYER.stow && phase && now_(S.i);
      if ((sndT -= dt) <= 0) { sndT = 0.2; ambience(near && !S.cleared ? 1 - (arena.k ?? stepState(S.i).tip) : 0, near && S.begun && !S.cleared ? (foes.boss?.on ? 3 : S.left <= Math.ceil(S.total / 2) ? 2 : 1) : 0); }
      const B = foes.boss; hud.boss.on = !!B?.on && S.begun; if (B?.on) { const b = hud.boss; b.name = B.name || ''; b.k = clamp(B.k ?? 0, 0, 1); b.phase = B.phase; b.beat = B.beat; b.rings = B.rings; b.left = B.left; }
    } else if (ko) stepKO(dt);
    p.input?.setLeap?.(!!S?.begun && !S.cleared && !!foes?.boss?.on);
    { // l'outil est en main d'un bout à l'autre de la mission, à pied
      const s = M.a?.steps?.[M.a.stepIndex] || S?.step, d = s ? Math.hypot(p.pos.x - s.x, p.pos.z - s.z) : 1e9, cur = S && now_(S.i) ? S : null;
      const lim = cur?.begun ? s.radius + PLAYER.stow : REACH;
      const want = phase && !!s && !ko && p.mode !== 'vehicle' && !p.gliding && !p.knocked && !p.carjacking && d < lim && !(cur?.cleared && cur.last && now() - cur.clearedAt > 1.1);
      if (want !== out) setOut(want);
      // la note volée mène à l'étape suivante, puis le pavillon l'aspire
      if (s?.lure && phase && !notes.luring && p.mode !== 'vehicle') { const h = S?.i === M.a.stepIndex - 1 ? arena.horn : null; notes.lure(h ? h.x : p.pos.x - Math.sin(p.yaw) * 4, (h ? h.y : p.pos.y) + 2, h ? h.z : p.pos.z - Math.cos(p.yaw) * 4, s); }
      else if (notes.luring && !s?.lure) { const h = S?.i === M.a.stepIndex ? arena.horn : null; if (h) notes.endLure(h.x, h.y + 1.4, h.z); else notes.endLure(s ? s.x : p.pos.x, p.pos.y + 6, s ? s.z : p.pos.z); }
    }
    const way = g.nav?.dest?.source === 'mission' ? g.nav.path : null;
    if (M.sow > 0) { const st = M.a?.steps?.[0] || M.def.steps[0]; if (way || (M.sow -= dt) <= 0) { M.sow = 0; if (!S?.begun) notes.scale(p.pos, st, (st.radius || 30) + 2, way); } }
    { // sur les longs trajets, la note sème la gamme ; et l'on entend le Grand Métronome bien avant de le voir
      const i = M.a?.stepIndex, st = M.a?.steps?.[i];
      if (st?.lure && way && M.trail !== i) { M.trail = i; notes.trail(p.pos, st, (st.radius || 12) + 4, way); }
      if (st?.kind === 'combat' && phase && !S?.begun && S?.i === i && (tickT -= dt) <= 0) {
        const d = Math.hypot(p.pos.x - st.x, p.pos.z - st.z); tickT = 1.4;
        if (d < 170 && S.scene.w.some((w) => w.grand)) { snd('metro_tick', { x: p.pos.x + ((st.x - p.pos.x) / d) * 12, z: p.pos.z + ((st.z - p.pos.z) / d) * 12, volume: clamp(1.15 - d / 170, 0.15, 0.8), pitch: 0.7 }); }
      }
    }
    notes.update(dt, p.pos, way);
    stepShots(dt);
    aplomb = regenStep(aplomb, now() - hurtAt, dt); if (!ko) hud.aplomb = aplomb / PLAYER.aplomb;
    if (out) handle(dt, p); else { aimK = 0; if (p.armed) p.armed.aim = p.armed.fight = false; }
    stepHints(dt);
  }
  /** Outil sorti : visée, tir, réticule, menaces. */
  function handle(dt, p) {
    outT += dt;
    const st = p.input?.state || {}, rig = p.camera, m = mags[tool.id], T = now(), roll = !!p.rolling;
    const aiming = !!st.aim && !roll;
    aimK = damp(aimK, aiming ? 1 : 0, 14, dt); if (rig?.side) side = rig.side;
    rig?.shoulder?.(aiming ? 1 : 0.55);
    const ar = p.armed; if (ar) { ar.on = true; ar.aim = aiming; ar.fight = fighting() || m.reloadK >= 0; ar.tool = tool.id; ar.reload = m.reloadK; ar.long = tool.id === 'pichenette' ? 0 : 1; ar.two = true; }
    // --- recharge et cadence
    const ev = stepMag(m, tool, dt); if (ev) { model?.setCharge(m.ammo / tool.mag); if (ev === 2) snd('arms_ready'); }
    if (p.input?.device === 'touch' && T - firedAt > 2 && m.ammo < tool.mag * 0.5) reload(true); // au doigt : recharge d'elle-même
    // --- tir : appui mémorisé 120 ms ; les outils au coup par coup demandent un nouvel appui
    const f = !!st.fire; if (f && !prevFire) wantFire = T; prevFire = f;
    if (!roll && outT > 0.12 && ((f && tool.auto) || T - wantFire < FIRE_MEMO)) shoot();
    assist(dt); turnTo(dt);
    holdTool(dt);
    // --- réticule : un rayon, 15 fois par seconde
    if (rig && now() - tightT > 0.2) { tightT = now(); const q = aiming && tool.kind === 'ray' ? pickFoe(14) : null, dq = q ? Math.hypot(q.pos.x - p.pos.x, q.pos.z - p.pos.z) : 0; rig.tight = q ? clamp((dq - 10) / 4, 0, 1) : aiming ? rig.tight : 0; }
    if ((retT -= dt) <= 0) {
      retT = RETICLE_DT; eyeRay(); cast(O.x, O.y, O.z, D.x, D.y, D.z, tool.max, R); lastDist = damp(lastDist, R.t, 14, RETICLE_DT);
      let c = R.kind === 'foe' && R.foe.up !== false ? (R.part === 'weak' ? 'weak' : R.part === 'shield' ? 'blocked' : 'foe') : 'free';
      if (tool.kind === 'ray' && innocentOnRay(O.x, O.y, O.z, D.x, D.y, D.z, R.t)) c = 'blocked';
      else if (R.kind === 'foe') { shoulderPoint(_sh); if (!clearFrom(_sh, O.x + D.x * R.t, O.y + D.y * R.t, O.z + D.z * R.t)) c = 'blocked'; }
      hud.cross = roll ? 'none' : c;
    }
    hud.ammo = m.ammo; hud.reload = m.reloadK;
    const fov = (ctx.camera.fov || 60) * DEG; hud.spread = (Math.tan(spreadOf(tool, aimK, m.bloom, p.speed || 0, !!p.crouch) * DEG) / Math.tan(fov / 2)) * (innerHeight / 2);
    if ((thrT -= dt) <= 0) { thrT = 0.08; threats(); }
  }
  /** Entrée et chute du patron : le regard glisse vers lui ; le moindre geste de regard rend la main. */
  let tickT = 0, tightT = -9;
  const cue = { on: false, t: 0, x: 0, y: 0, z: 0 };
  function turnTo(dt) {
    if (!cue.on) return;
    const rig = player().camera, st = player().input?.state, as = rig?.assist; cue.t -= dt;
    if (cue.t <= 0 || !as || Math.abs(st?.lookDX || 0) + Math.abs(st?.lookDY || 0) > 2) { cue.on = false; return; }
    const c = ctx.camera.position; aimError(c.x, c.y, c.z, rig.yaw, rig.pitch, cue.x, cue.y, cue.z, aErr);
    const k = 1 - Math.exp(-2.6 * dt); as.yaw += aErr.yaw * k; as.pitch += aErr.pitch * k;
  }
  const ATT = { aim: 1, shoot: 1, bump: 1 };
  /** Flèches au bord de l'image : qui s'apprête à attaquer, et d'où. */
  function threats() {
    const L = foes?.list; let n = 0;
    if (L) for (let i = 0; i < L.length && n < 8; i++) { const f = L[i]; if (f.up === false || !f.pos || !(f.warn > 0 || ATT[f.state])) continue; const h = hud.threats[n++]; h.on = true; h.ang = screenAngle(f.pos.x, f.pos.z); h.k = clamp(f.warn > 0 ? f.warn : 1, 0, 1); }
    if (!n && L && S?.begun && !S.cleared) { // personne à l'image : une flèche creuse vers le plus proche
      let b = null, bd = 1e9; const p = player().pos; for (let i = 0; i < L.length; i++) { const f = L[i]; if (f.up === false || !f.pos) continue; if (f.seen) { b = null; break; } const d = Math.hypot(f.pos.x - p.x, f.pos.z - p.z); if (d < bd) { bd = d; b = f; } }
      if (b) { const h = hud.threats[n++]; h.on = true; h.ang = screenAngle(b.pos.x, b.pos.z); h.k = 0; }
    }
    for (; n < 8; n++) hud.threats[n].on = false;
  }

  // ------------------------------------------------------------------------------------------------ sondes
  if (typeof window !== 'undefined') {
    const mz = window.__mz || (window.__mz = {});
    mz.arms = null; Object.defineProperty(mz, 'arms', { configurable: true, get: () => api });
    mz.armsStats = () => ({ ms: +stats.ms.toFixed(3), msMax: +stats.msMax.toFixed(2), foes: foes?.list?.length || 0, up: foesUp(), shots: stats.shots, fx: fx ? { ...fx.stats } : null, drawCalls: ctx.renderer?.info?.render?.calls ?? null });
    mz.clearWave = () => foes?.clearWave?.();
    mz.hurt = (n = 20) => { hurtAt = -9; return hurt({ dmg: n, dirX: -Math.sin(player().yaw + 2.6), dirZ: -Math.cos(player().yaw + 2.6) }); };
    mz.tool = (id) => setTool(id);
  }

  const api = {
    radio: false, // écrit par l'interface : Colette parle, les conseils attendent
    canBegin, begin, startStep, stepState, hurt, stow, report, end, update, hud,
    get active() { return !!M; },
    get tool() { return out ? tool?.id ?? null : null; },
    get aiming() { return out && aimK > 0.5; },
    get out() { return out; },
    /** Conseil du moment { text, sub, chip } | null, pour l'invite à l'écran. */
    tip: () => (hint && out ? hint : null),
    get ko() { return !!ko; },
    /** Fin de mission en cours (note finale, puis endormis encore en place) : les autres bandeaux attendent. */
    /** Mission réussie, endormis encore en place autour du joueur. */
    get lingering() { return !!linger; },
    get ending() { return !!(M && S?.cleared && S.last) || now() - wonAt < 9; },
    get _debug() { return { notes, M, S, foes, arena, fx, mags, stats, shots, model, nav: g.nav }; },
  };
  ctx.arms = api;
  return api;
}
