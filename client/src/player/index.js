// Module « joueur » : entrées, personnage animé, contrôleur à pied, montée/descente de véhicule, caméra 3e personne.
// Contrat : voir docs/ARCHITECTURE.md (ctx.player + export createCharacter).
//
// Missions d'agent (lot A). Sans outil sorti (p.armed.on faux), rien ne change par rapport aux commandes ordinaires.
//   p.armed   { on, aim, fireAt, two, tool, reload } : écrit par gameplay/arms.js, lu ici. tool = id ou objet { id } ; reload 0..1
//             pendant la recharge, −1 sinon (facultatif : à défaut ctx.arms.hud.reload). Changer fireAt fait reculer les bras.
//   p.crouch, p.rolling, p.rollSafe, p.eyeY (lissée : 1,55 debout, 1,05 accroupi, 1,45 accroupi en visant, 0,7 en roulade)
//   p.stun({ dirX, dirZ, speed }) -> bool : tombe sans véhicule (vitesse relevée à 3 m/s au moins) et RESTE au sol jusqu'à
//             p.revive (garde-fou 8 s) ; ignoré si un K.-O. est en cours, au volant. player:knocked { by: null, speed }.
//   p.revive(x, z, yaw, y) : debout en une image, au point donné (sur place sans argument) ; player:recovered si un K.-O. courait.
//   p.roll() -> bool : roulade (aussi sur l'action 'roll') ; attente de 0,9 s d'un départ à l'autre, appui mémorisé 0,2 s.
//   L'action 'shoulder' (C, LB) change d'épaule ICI (rig.swapShoulder) : arms.js n'a pas à l'écouter.
//   Bus : player:character { character } après chaque recréation du personnage (l'outil en main est à raccrocher).
import { STARTER_VEHICLE } from '@shared/catalog.js';
import { STEP_UP } from '@shared/terrain.js';
import { createCharacter, SIT_ROOT_Y, KNOCK_SPEED, ROLL_SEC } from './character.js';
import { createInput } from './input.js';
import { createCameraRig, CAMERA_VIEWS } from './camera.js';
import { createBubble, createSpriteRoot } from './bubbles.js';
import { createWing } from './wing.js';
import { createPhotoCam } from './photocam.js';
import { createSafety } from './safety.js';
import { wheelFor, playerLook } from './acting.js';
import { clampToWorld, worldBox } from '../vehicles/physics.js';
import { vehicleLabel } from '../gameplay/depotpure.js';

export { createCharacter, playerLook };

const TAU = Math.PI * 2;
const wrap = (a) => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const WALK_SPEED = 2.5, RUN_SPEED = 6.4, RADIUS = 0.32;
const JUMP_SPEED = 4.9, GRAVITY = 14;
const STEAL_MAX_SPEED = 4.2; // m/s (~15 km/h)
const ENTER_DIST = 4, EXIT_MAX_SPEED = 15 / 3.6;
const LEVEL_GAP = 2.5;   // écart vertical au-delà duquel un véhicule est sur un autre niveau (pont, trémie) : ignoré
const FALL_START = 0.4;  // le sol se dérobe de plus que ça : chute par gravité
const STUMBLE_DROP = 3;  // hauteur de chute (m) au-delà de laquelle la réception fait tituber
const AIR_CATCH = 0.3;   // en l'air, une surface jusqu'à 30 cm au-dessus des pieds (marche, bordure) rattrape encore le joueur
// missions d'agent
const AIM_SPEED = 2.4, HIP_SPEED = 3, CROUCH_SPEED = 1.7; // m/s : en visant, en tirant à la hanche, accroupi
const FACE_AFTER_FIRE = 0.5;                              // s : le corps reste face au réticule après un tir
const ROLL_DIST = 4.05, ROLL_WAIT = 0.9, ROLL_SAFE0 = 0.08, ROLL_SAFE1 = 0.38, ROLL_BUFFER = 0.2, ROLL_DROP = 1;
const STUN_MIN_SPEED = 3, STUN_HOLD = 8;
const LONG_TOOLS = { epuisette: 1, barbouilleur: 1 };     // outils longs : tenus contre l'épaule
const HORN_PER_SEC = 2;  // klaxons émis au plus par seconde glissante (contrat v6)
const EXIT_HINT_SEC = 5; // l'invite « F — Descendre » s'efface après ce temps d'arrêt
// accords des invites : « le Taxi Parisien », « le Fulgur Monolithe », « le Falkner Piment », « le Muggini Bisonte » ;
// le reste du catalogue s'accorde au féminin (même liste que MASCULINE_CARS côté serveur)
const MASCULINE = new Set(['taxi', 'tesla_cybertruck', 'porsche_cayenne', 'lambo_urus']);
const VIEW_LABEL = { proche: 'Caméra proche', loin: 'Caméra éloignée', capot: 'Caméra capot' };

export function createPlayer(ctx) {
  const { scene, heightAt, collision, bus, params } = ctx;
  const input = createInput(ctx);

  // --- position de départ (aucune coordonnée propre à une ville) : point fourni par le gameplay s'il existe déjà,
  //     sinon la chaussée la plus proche de l'origine de la ville courante (sa place centrale), à la hauteur renvoyée.
  function spawnPoint() {
    let sp = ctx.gameplay?.spawn ?? ctx.gameplay?.SPAWN ?? ctx.city?.spawn;
    if (typeof sp === 'function') { try { sp = sp(); } catch { sp = null; } }
    return sp && Number.isFinite(sp.x) && Number.isFinite(sp.z) ? { x: sp.x, z: sp.z, yaw: sp.yaw || 0, y: sp.y } : null;
  }
  let start = spawnPoint(), startFromGameplay = !!start;
  if (!start) {
    start = { x: 0, z: 0, yaw: 0, y: undefined };
    try {
      const rp = ctx.world?.nearestRoadPoint?.(0, 0);
      if (rp && Number.isFinite(rp.x) && Number.isFinite(rp.z)) start = { x: rp.x, z: rp.z, yaw: rp.yaw || 0, y: rp.y };
    } catch { /* monde pas prêt : origine de la ville */ }
  }
  /** Hauteur du sol : avec y, la surface du niveau de l'appelant ; sans y, le niveau de la rue. */
  const levelAt = (x, z, y) => { const h = Number.isFinite(y) ? heightAt(x, z, y) : heightAt(x, z); return Number.isFinite(h) ? h : 0; };

  let character = createCharacter(ctx, { ...playerLook(params?.get?.('name') || 'Joueur'), lod: false });
  scene.add(character.group);

  const p = {
    pos: { x: start.x, y: levelAt(start.x, start.z, start.y), z: start.z },
    yaw: start.yaw, speed: 0, mode: 'foot', vehicle: null, character, enabled: true, input,
    anim: 'idle', grounded: true,
    /** true pendant qu'il est renversé (chute, au sol, relevé) : entrées ignorées */
    knocked: false,
    /** true pendant la séquence de vol d'une voiture (entrées ignorées) */
    carjacking: false,
    /** true = affiche la pastille d'indication intégrée (inutile si l'interface écoute `player:prompt`, ce qui est le cas) */
    promptUI: params?.get?.('promptui') === '1',
    /** true = le conducteur local est visible, assis dans la voiture */
    showDriver: true,
    camera: null,
    /** contrat v7 — true pendant le plané de l'Aile (wing.js) */
    gliding: false,
    /** contrat v7 — hauteur (m) au-dessus de la surface sous les pieds, tenue à jour à pied (0 au sol) */
    alt: 0,
    /** contrat v7 — { can() -> bool, open() -> bool, close() } */
    wing: null,
    /** contrat v7 — mode photo : { on, enter() -> bool, exit(), set({ dist, fov, yaw, pitch }), get() } (photocam.js) */
    photo: null,
    /** missions d'agent : voir l'en-tête */
    armed: { on: false, aim: false, fireAt: -9, two: true, tool: null, reload: -1 },
    crouch: false, rolling: false, rollSafe: false, eyeY: 1.55,
    stun, revive, roll,
    teleport, enterVehicle, exitVehicle, getNetState, update, setAppearance,
  };
  const cam = createCameraRig(ctx, p, input);
  p.camera = cam;
  cam.snap(p.yaw);

  let vx = 0, vz = 0, vy = 0, fallTop = 0;
  const edgeV = { x: 0, z: 0 };
  // --- branches séparées (contrat v7) : plané, caméra du mode photo, filets de sécurité. Elles ne voient du contrôleur
  //     à pied que cet accès (vitesse, pose, sol), jamais ses variables.
  const safety = createSafety(ctx, p);
  const wing = createWing(ctx, p, input, {
    getV: () => ({ vx, vz, vy }),
    setV(x, z, y) { vx = x; vz = z; vy = y; },
    land(fromY) { const drop = fromY - p.pos.y; p.grounded = true; vy = 0; fallTop = p.pos.y; safety.landed(drop); },
    airborne(top) { p.grounded = false; fallTop = top; },
    groundAt: (x, z, y) => groundAt(x, z, y), stepUp: STEP_UP,
  });
  p.wing = { can: wing.can, open: wing.open, close: wing.close };
  const photo = createPhotoCam(ctx, p, input, cam);
  p.photo = photo.api;
  /** Actions sur front muettes en mode photo ('photo' exceptée). */
  const live = (fn) => () => { if (!p.photo.on) fn(); };
  let moved = false; // téléporté de l'extérieur ou entré en véhicule : on ne le replace plus au point de départ
  /** Sol sous le joueur, pour son niveau courant (tablier, berge, trémie...). */
  const groundAt = (x, z, y = p.pos.y) => levelAt(x, z, y);
  const sameLevel = (v) => Math.abs((v.pos?.y ?? p.pos.y) - p.pos.y) <= LEVEL_GAP;
  // renversé par une voiture : K = état de la chute (null sinon)
  let J = null; // vol de voiture en cours
  let K = null, immuneUntil = 0, hitBy = null, hitClosing = 0, hitNx = 0, hitNz = 0, hitVx = 0, hitVz = 0, hitSide = 1, hitRx = 1, hitRz = 0;
  // roulade : R.t < 0 = aucune ; facing = le corps suit la caméra ; aimArg : consigne réutilisée (aucune allocation par image)
  const R = { t: -1, x: 0, z: 0, back: false, stop: false, step: 0, px: 0, pz: 0, at: -9, want: -9 };
  let facing = false, shooting = false, lastFireAt = -9;
  const moveArg = { fwd: 0, side: 0 }, aimArg = { w: 0, hold: 0, pitch: 0, two: true, long: 0, reload: -1, tool: null, move: null };
  const footArg = { anim: 'idle', speed: 0, rise: 0 };
  let promptText = null, promptTimer = 0, lastExitToast = -10;
  let stopT = 0, promptV = null, promptSteal = false, promptStr = null;

  // ------------------------------------------------------------------ pastille d'indication (repli si l'UI ne gère pas player:prompt)
  let chip = null;
  function showChip(text) {
    if (!ctx.uiRoot) return;
    if (!p.promptUI || !text) { if (chip) chip.style.opacity = '0'; return; }
    if (!chip) {
      chip = document.createElement('div');
      chip.className = 'mz-player-prompt';
      chip.style.cssText = 'position:absolute;left:50%;bottom:17%;transform:translateX(-50%);padding:9px 16px 9px 10px;border-radius:12px;background:rgba(12,16,24,.72);color:#fff;font:600 15px/1.2 system-ui,sans-serif;letter-spacing:.01em;backdrop-filter:blur(6px);border:1px solid rgba(255,255,255,.14);box-shadow:0 6px 24px rgba(0,0,0,.35);transition:opacity .18s;pointer-events:none;white-space:nowrap;display:flex;align-items:center;gap:10px';
      ctx.uiRoot.appendChild(chip);
    }
    const m = /^(\S+)\s+—\s+(.*)$/.exec(text);
    chip.textContent = '';
    if (m) {
      const key = document.createElement('span');
      key.textContent = m[1];
      key.style.cssText = 'display:inline-flex;min-width:26px;height:26px;padding:0 6px;box-sizing:border-box;align-items:center;justify-content:center;border-radius:7px;background:#fff;color:#10141c;font-weight:800;font-size:14px';
      chip.append(key, document.createTextNode(m[2]));
    } else chip.textContent = text;
    chip.style.opacity = '1';
  }
  function setPrompt(text) {
    if (text === promptText) return;
    promptText = text;
    bus.emit('player:prompt', { text });
    showChip(text);
  }

  // ------------------------------------------------------------------ véhicules
  /** Nom du véhicule avec son article : « la Citadine », « le Taxi Parisien », « l'… » (spec.article prime s'il existe un jour). */
  function vehicleName(v) {
    const name = v.spec?.name;
    if (!name) return 'le véhicule';
    // véhicules de service (camions pilotables) : « le camion de pompiers », « la voiture de police »…
    const svc = vehicleLabel(v.typeId ?? v.spec.id);
    if (svc) return svc;
    if (typeof v.spec.article === 'string') return v.spec.article + (/['’]$/.test(v.spec.article) ? '' : ' ') + name;
    if (/^[aeiouyhàâäéèêëîïôöùûü]/i.test(name)) return "l'" + name;
    return (MASCULINE.has(v.typeId ?? v.spec.id) ? 'le ' : 'la ') + name;
  }
  function nearestFreeVehicle() {
    return ctx.vehicles?.nearest?.(p.pos.x, p.pos.z, ENTER_DIST, (v) => !v.driver && !v.remote && sameLevel(v)) || null;
  }
  const dist2 = (v) => (v.pos.x - p.pos.x) ** 2 + (v.pos.z - p.pos.z) ** 2;
  /** Véhicule visé par F : la voiture personnelle si elle est à portée, sinon une voiture libre, sinon une voiture conduite par l'IA à l'arrêt ou presque (vol). */
  function vehicleTarget() {
    // priorité à SA voiture : garée dans le trafic, elle ne doit jamais céder la touche F à la voiture d'à côté
    const mine = ctx.gameplay?.personalCar;
    if (mine && mine.pos && !mine.driver && !mine.remote && dist2(mine) <= ENTER_DIST * ENTER_DIST && sameLevel(mine)
      && (!ctx.vehicles?.list || ctx.vehicles.list.includes(mine))) { tgt.v = mine; tgt.steal = false; return tgt; }
    const free = nearestFreeVehicle();
    const ai = ctx.vehicles?.nearest?.(p.pos.x, p.pos.z, ENTER_DIST, (v) => v.driver === 'ai' && Math.abs(v.speed || 0) <= STEAL_MAX_SPEED && sameLevel(v)) || null;
    if (ai && (!free || Math.sqrt(dist2(ai)) + 0.5 < Math.sqrt(dist2(free)))) { tgt.v = ai; tgt.steal = true; }
    else { tgt.v = free; tgt.steal = false; }
    return tgt;
  }
  const tgt = { v: null, steal: false };

  // ------------------------------------------------------------------ vol d'une voiture conduite par l'IA
  function doorSpot(v, side) {
    const sgn = side === 'left' ? 1 : -1, off = (v.spec?.width || 1.8) / 2 + 0.5;
    const lx = -Math.cos(v.yaw) * sgn, lz = Math.sin(v.yaw) * sgn, fz = (v.seat?.z ?? 0) - 0.15; // z local du siège (avant = −z)
    door.x = v.pos.x + lx * off + Math.sin(v.yaw) * fz; door.z = v.pos.z + lz * off + Math.cos(v.yaw) * fz;
    return door;
  }
  const door = { x: 0, z: 0 };
  function doorFree(v, side) {
    const d = doorSpot(v, side), vy0 = v.pos.y ?? p.pos.y, y = groundAt(d.x, d.z, vy0);
    if (Math.abs(y - vy0) > STEP_UP) return false; // portière au-dessus du vide ou contre un mur de niveau
    return !collision?.test?.(d.x, d.z, RADIUS, y + 0.9) && !ctx.world?.isWater?.(d.x, d.z) && !hitsVehicle(d.x, d.z, v, y);
  }
  function startCarjack(v) {
    const side = doorFree(v, 'left') || !doorFree(v, 'right') ? 'left' : 'right';
    J = { v, side, t: 0, grab: 0, done: false };
    p.carjacking = true; vx = vz = 0;
    setPrompt(null);
  }
  function cancelCarjack(msg) {
    J = null; p.carjacking = false; cam.focus = null;
    if (character.anim === 'grab') character.setState({ anim: 'idle' });
    if (msg) bus.emit('toast', { text: msg, kind: 'error' });
  }
  function updateCarjack(dt) {
    const v = J.v;
    J.t += dt;
    const gone = (ctx.vehicles?.list && !ctx.vehicles.list.includes(v)) || dist2(v) > 6.5 * 6.5 || Math.abs(v.speed || 0) > STEAL_MAX_SPEED + 2.5 || (v.driver && v.driver !== 'ai') || J.t > 4;
    if (gone) return cancelCarjack(J.t > 0.3 ? 'Trop tard, la voiture est partie' : null);
    // 1) rejoindre la portière, face à la voiture
    const d = doorSpot(v, J.side);
    {
      // on contourne la carrosserie : si le joueur est devant ou derrière la voiture, il se décale d'abord sur le côté
      const rx = p.pos.x - v.pos.x, rz = p.pos.z - v.pos.z, c = Math.cos(v.yaw), sn = Math.sin(v.yaw), lx = rx * c - rz * sn, lz = rx * sn + rz * c;
      const hw = (v.spec?.width || 1.8) / 2 + 0.5, sgn = J.side === 'left' ? -1 : 1;
      if (Math.abs(lx) < hw - 0.12 && Math.abs(lz) > (v.spec?.length || 4.2) / 2 - 0.1) { const tx = sgn * hw; d.x = v.pos.x + tx * c + lz * sn; d.z = v.pos.z - tx * sn + lz * c; J.via = true; } else J.via = false;
    }
    const dx = d.x - p.pos.x, dz = d.z - p.pos.z, dd = Math.hypot(dx, dz);
    const sp = J.grab > 0 ? Math.min(dd / Math.max(dt, 1e-3), 3) : Math.min(5.2, dd / Math.max(dt, 1e-3));
    if (dd > 0.02) { p.pos.x += (dx / dd) * sp * dt; p.pos.z += (dz / dd) * sp * dt; }
    {
      const g = groundAt(p.pos.x, p.pos.z);
      if (p.pos.y - g > FALL_START + 0.2) { cancelCarjack(); p.grounded = false; vy = 0; fallTop = p.pos.y; return; } // plus de sol : on tombe
      p.pos.y = g > p.pos.y ? Math.min(g, p.pos.y + 8 * dt) : Math.max(g, p.pos.y - 8 * dt); p.grounded = true; vy = 0;
    }
    const face = Math.atan2(-(v.pos.x - p.pos.x), -(v.pos.z - p.pos.z)), move = dd > 0.25 ? Math.atan2(-dx, -dz) : face;
    p.yaw = wrap(p.yaw + wrap((J.grab > 0 ? face : move) - p.yaw) * (1 - Math.exp(-14 * dt)));
    cam.focus = d;
    if ((dd > 0.3 || J.via) && J.grab === 0) { p.speed = sp; p.anim = sp > 3.9 ? 'run' : 'walk'; character.setState({ anim: p.anim, speed: sp }); }
    else {
      // 2) empoignade, 3) éjection du conducteur, 4) on s'installe
      if (J.grab === 0) character.setState({ anim: 'grab', speed: 0 });
      J.grab += dt; p.speed = 0; p.anim = 'idle';
      if (!J.done && J.grab > 0.42) {
        J.done = true;
        let ok = false;
        try {
          if (ctx.traffic?.ejectDriver) ok = !!ctx.traffic.ejectDriver(v, { side: J.side });
          else if (v.driver === 'ai') { v.driver = null; v.remote = false; ok = true; } // repli : trafic sans ejectDriver
        } catch (e) { console.warn('[player] ejectDriver', e); }
        if (!ok) return cancelCarjack('Impossible de prendre cette voiture');
        // jamais deux personnages dans le siège
        if (v.occupant) { console.warn('[player] vehicle.occupant encore présent après ejectDriver : masqué'); const og = v.occupant.group || v.occupant; if (og && 'visible' in og) og.visible = false; }
        bus.emit('vehicle:carjack', { vehicle: v, by: 'local' });
      }
      if (J.done && J.grab > 0.85) {
        J = null; p.carjacking = false; cam.focus = null;
        if (v.driver && v.driver !== 'local') { v.driver = null; }
        v.remote = false;
        enterVehicle(v);
        return;
      }
    }
    character.group.position.set(p.pos.x, p.pos.y, p.pos.z);
    character.group.rotation.y = p.yaw;
  }
  /** Installe le personnage dans le siège conducteur (vehicle.seat = {x, y = hauteur du bassin, z} si fourni). */
  function seatCharacter(v) {
    const st = v.seat || v.spec?.seat, spec = v.spec || {};
    const h = spec.height || 1.45, w = spec.width || 1.8, sc = character.scale || 1;
    let hips = st?.y ?? clamp(h * 0.62 - 0.46, 0.2, 0.7);
    // garde au toit : on incline le dossier (et on abaisse un peu le bassin) si la tête dépasserait
    const torso = 0.87 * sc, room = h - 0.05 - hips;
    let recline = 0.3;
    if (room < torso * Math.cos(recline)) recline = Math.min(0.72, Math.acos(clamp(room / torso, 0.3, 1)));
    if (room < torso * Math.cos(recline)) hips -= Math.min(0.12, torso * Math.cos(recline) - room);
    const gy = hips - SIT_ROOT_Y * sc;
    v.group.add(character.group);
    character.group.position.set(st?.x ?? -w * 0.2, gy, st?.z ?? 0.12);
    character.group.rotation.set(0, 0, 0);
    // volant : même convention que le module véhicules (0,36 m devant et au-dessus du bassin)
    const wh = wheelFor(v, character.group) || { x: 0, y: (st?.y ?? hips) + 0.36 - gy, z: -0.36 - 0.02, r: 0.175 };
    character.setState({ anim: 'sit', speed: 0, recline, wheel: wh, steer: 0 });
    character.snap();
    character.setShadow(false);
  }
  function unseatCharacter() {
    scene.add(character.group);
    character.group.rotation.set(0, p.yaw, 0);
    character.group.visible = true;
    character.setShadow(true);
    character.setState({ anim: 'idle', speed: 0, wheel: null });
    character.snap();
  }

  function enterVehicle(v) {
    if (!v || p.vehicle === v) return false;
    if (p.vehicle) exitVehicle(true);
    wing.cancel(); safety.reset(); p.alt = 0; calm();
    p.vehicle = v; v.driver = 'local'; p.mode = 'vehicle'; p.anim = 'sit'; moved = true;
    vx = vz = vy = 0; p.grounded = true;
    if (v.group) seatCharacter(v); else character.group.visible = false;
    cam.transition();
    setPrompt(null);
    bus.emit('player:enterVehicle', { vehicle: v });
    return true;
  }

  /** Cherche un emplacement libre autour du véhicule (côté conducteur d'abord). */
  function findExitSpot(v) {
    const spec = v.spec || {};
    const side = (spec.width || 1.8) / 2 + 0.75, half = (spec.length || 4.2) / 2 + 0.8;
    const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw); // avant
    const lx = -Math.cos(v.yaw), lz = Math.sin(v.yaw);  // gauche (côté conducteur)
    const vy0 = v.pos.y ?? p.pos.y;
    const tries = [[side, 0.1], [side, -1.1], [side, 1.2], [-side, 0.1], [-side, -1.1], [-side, 1.2], [0, -half], [0, half], [side + 0.8, 0], [-side - 0.8, 0]];
    for (const [l, f] of tries) {
      const x = v.pos.x + lx * l + fx * f, z = v.pos.z + lz * l + fz * f;
      const y = groundAt(x, z, vy0);
      if (Math.abs(y - vy0) > STEP_UP) continue; // vide (bord de tablier, quai) ou autre niveau
      if (collision?.test?.(x, z, RADIUS + 0.05, y + 0.9)) continue;
      if (ctx.world?.isWater?.(x, z)) continue;
      if (hitsVehicle(x, z, v, y)) continue;
      return { x, z, y };
    }
    return null;
  }
  function hitsVehicle(x, z, except, y = p.pos.y) {
    const list = ctx.vehicles?.list; if (!list) return false;
    for (const o of list) {
      if (o === except || !o.pos) continue;
      if (Math.abs((o.pos.y ?? y) - y) > LEVEL_GAP) continue;
      const dx = x - o.pos.x, dz = z - o.pos.z;
      if (dx * dx + dz * dz > 36) continue;
      const c = Math.cos(o.yaw), s = Math.sin(o.yaw);
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      if (Math.abs(lx) < (o.spec?.width || 1.8) / 2 + RADIUS && Math.abs(lz) < (o.spec?.length || 4.2) / 2 + RADIUS) return true;
    }
    return false;
  }

  function exitVehicle(force = false) {
    const v = p.vehicle;
    if (!v) return false;
    if (!force && Math.abs(v.speed || 0) > EXIT_MAX_SPEED) {
      if ((ctx.time || 0) - lastExitToast > 2) { lastExitToast = ctx.time || 0; bus.emit('toast', { text: 'Ralentis pour descendre du véhicule', kind: 'info' }); }
      return false;
    }
    const spot = findExitSpot(v);
    if (!spot && !force && !v.wrecked) {
      if ((ctx.time || 0) - lastExitToast > 2) { lastExitToast = ctx.time || 0; bus.emit('toast', { text: 'Pas assez de place pour descendre ici', kind: 'error' }); }
      return false;
    }
    if (v.driver === 'local') v.driver = null;
    v.setControls?.({ throttle: 0, brake: 0, steer: 0, handbrake: false });
    const s = spot || { x: v.pos.x - Math.cos(v.yaw) * 2, z: v.pos.z + Math.sin(v.yaw) * 2 };
    {
      // on sort au niveau du véhicule ; si le sol est plus bas à cet endroit (sortie forcée au bord du vide), on tombe
      const vy0 = v.pos.y ?? p.pos.y, gy = s.y ?? groundAt(s.x, s.z, vy0);
      p.pos.x = s.x; p.pos.z = s.z; p.pos.y = gy < vy0 - FALL_START ? vy0 : gy;
      p.yaw = v.yaw; p.speed = 0; vx = vz = vy = 0; p.grounded = p.pos.y - gy <= FALL_START; fallTop = p.pos.y;
    }
    p.vehicle = null; p.mode = 'foot'; p.anim = 'idle';
    unseatCharacter();
    character.group.position.set(p.pos.x, p.pos.y, p.pos.z);
    cam.transition();
    bus.emit('player:exitVehicle', { vehicle: v });
    // sortie d'une voiture très endommagée : on titube
    if (v.wrecked || (v.damage || 0) > 0.6) character.knock({ dirX: s.x - v.pos.x, dirZ: s.z - v.pos.z, speed: 1.2 });
    return true;
  }

  function toggleVehicle() {
    if (K || p.gliding || p.photo.on || p.rolling) return;
    if (J) return;
    if (p.vehicle) return exitVehicle();
    const t = vehicleTarget();
    if (!t.v) return;
    if (t.steal) startCarjack(t.v); else enterVehicle(t.v);
  }

  // ------------------------------------------------------------------ API
  /** Téléporte le joueur (et son véhicule). y facultatif : niveau visé (tablier, berge, trémie) ; sans y : niveau de la rue. */
  function teleport(x, z, yaw = p.yaw, y) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    if (!Number.isFinite(yaw)) yaw = p.yaw;
    const gy = levelAt(x, z, y);
    moved = true;
    wing.cancel(); safety.reset(); endRoll();
    if (p.vehicle) p.vehicle.setTransform?.(x, z, yaw, 0, gy);
    p.pos.x = x; p.pos.z = z; p.pos.y = gy; p.yaw = yaw; p.speed = 0;
    vx = vz = vy = 0; p.grounded = true; fallTop = gy;
    if (!p.vehicle) { character.group.position.set(x, p.pos.y, z); character.group.rotation.y = yaw; }
    cam.snap(yaw);
  }

  function getNetState() {
    const v = p.vehicle;
    // anim limitée aux valeurs du contrat (les sauts sont transmis comme « run »/« idle »)
    // anim : valeurs du contrat + 'lying' / 'getup' quand le joueur est renversé (les sauts sont transmis comme « run »/« idle »)
    // contrat v7 : 'glide' tant que le joueur plane (p.speed = vitesse horizontale)
    // missions d'agent : 'aim' / 'aimwalk' tant que l'outil est sorti (sauf en courant) ; roulade transmise comme 'walk'
    const anim = v ? 'sit' : p.gliding ? 'glide' : p.anim === 'jump' || p.anim === 'fall' ? (p.speed > 3.6 ? 'run' : 'idle')
      : shooting && p.armed.on && !p.knocked && !p.rolling ? (p.speed < 0.3 ? 'aim' : 'aimwalk')
      // outil sorti sans viser : les amis le voient quand même en main (jamais bras croisés)
      : p.armed.on && (p.anim === 'idle' || p.anim === 'aim' || p.anim === 'crouch') ? 'aim' : p.armed.on && (p.anim === 'aimwalk' || p.anim === 'crouchwalk') ? 'aimwalk'
      : p.anim === 'crouch' || p.anim === 'aim' ? 'idle' : p.anim === 'crouchwalk' || p.anim === 'aimwalk' || p.anim === 'roll' ? 'walk' : p.anim;
    return {
      x: p.pos.x, y: p.pos.y, z: p.pos.z, yaw: p.yaw, speed: p.speed, mode: p.mode, anim,
      vehicleType: v?.typeId || null, vehicleColor: v?.color || null,
      beacon: !!(v && v.beacon && v.spec?.beacon), // camions pilotables : gyrophare allumé (vu par les autres joueurs)
      siren: !!ctx.service?.sirenOn,               // … avec ou sans sirène (camion d'une intervention : lumières seules)
    };
  }

  /** Change l'apparence du personnage local ({ color, skin, name }). */
  function setAppearance(opts = {}) {
    const old = character;
    const parent = old.group.parent || scene;
    character = createCharacter(ctx, opts);
    character.group.position.copy(old.group.position);
    character.group.rotation.copy(old.group.rotation);
    character.group.visible = old.group.visible;
    parent.add(character.group);
    character.setState({ anim: p.anim, speed: p.speed });
    character.snap();
    old.dispose();
    p.character = character;
    if (p.vehicle?.group) seatCharacter(p.vehicle);
    bus.emit('player:character', { character });
  }

  // ------------------------------------------------------------------ événements
  input.on('vehicle', toggleVehicle);
  input.on('interact', live(() => bus.emit('player:interact', {})));
  // contrat v7 : P = mode photo (seule action vivante pendant le mode), N = tracé
  input.on('photo', () => bus.emit('player:photo', {}));
  input.on('track', live(() => bus.emit('player:track', {})));
  input.on('camera', () => {
    if (p.photo.on) return;
    const name = cam.nextView();
    if (p.vehicle) bus.emit('toast', { text: VIEW_LABEL[name] || name, kind: 'info' });
    else cam.footDist = [3.2, 4.6, 6.5][cam.view];
  });
  // missions d'agent : actions émises seulement quand l'outil est sorti (input.js)
  input.on('shoulder', () => { if (!p.photo.on) cam.swapShoulder(); });
  input.on('crouch', () => { if (p.armed.on && !K && !J && !p.photo.on && p.grounded) p.crouch = !p.crouch; });
  input.on('roll', () => { R.want = ctx.time || 0; });
  bus.on('vehicle:crash', (e) => { if (e?.vehicle && e.vehicle === p.vehicle) cam.shake(clamp((e.impact || 5) / 25, 0.15, 0.9)); });
  // klaxon (H), bulles express (1 à 4), « Chiche ! » (G) : contrat v6. Les entrées sont déjà muettes quand un menu est ouvert
  // ou qu'un champ a le focus (input.js) ; le klaxon est en plus borné à 2 par seconde glissante, en voiture comme à pied.
  const hornAt = new Float64Array(HORN_PER_SEC).fill(-1e9);
  let hornI = 0;
  input.on('horn', () => {
    if (p.photo.on) return;
    const now = performance.now();
    if (now - hornAt[hornI] < 1000) return; // hornAt[hornI] = le plus ancien des 2 derniers klaxons
    hornAt[hornI] = now; hornI = (hornI + 1) % HORN_PER_SEC;
    bus.emit('player:horn', { x: p.pos.x, z: p.pos.z, vehicle: p.vehicle || null });
  });
  for (let k = 1; k <= 4; k++) input.on('emote' + k, live(() => bus.emit('player:emote', { k })));
  input.on('dare', live(() => bus.emit('player:dare', {})));
  // retour visuel de ses propres bulles (les amis les voient via net:emote, voir net/remotes.js) ; rien si le serveur ne
  // sait pas les relayer (capacité 'fun1' absente d'un store.feat connu)
  let myBubble = null;
  bus.on('player:emote', (e) => {
    const feat = ctx.store?.feat;
    if (Array.isArray(feat) && !feat.includes('fun1')) return;
    if (!myBubble) myBubble = createBubble(ctx.THREE, createSpriteRoot(ctx.THREE, scene));
    myBubble.show(e?.k);
  });
  function placeAtSpawn() {
    if (startFromGameplay || moved || p.vehicle || K || J) return;
    if (Math.hypot(p.pos.x - start.x, p.pos.z - start.z) > 1.5) return; // le joueur a déjà bougé
    const sp = spawnPoint();
    if (!sp) return;
    startFromGameplay = true; start = sp;
    teleport(sp.x, sp.z, sp.yaw, sp.y); moved = false;
  }
  bus.on('boot:done', placeAtSpawn);
  bus.on('net:welcome', () => {
    placeAtSpawn();
    const me = ctx.store?.me;
    if (me?.name && character.group.name !== 'personnage:' + me.name) setAppearance({ ...playerLook(me.name), lod: false });
  });

  // ------------------------------------------------------------------ missions d'agent : roulade, accroupi, visée
  function endRoll() { R.t = -1; R.want = -9; p.rolling = p.rollSafe = false; }
  /** Véhicule, plané, photo, chute, outil rangé : plus d'accroupi ni de roulade, bras relâchés. */
  function calm() {
    endRoll(); p.crouch = false; facing = shooting = false;
    character.setAim(null);
  }
  /** Roulade dans la direction du manche (en arrière si aucun). */
  function roll() {
    const now = ctx.time || 0;
    if (!p.armed.on || p.vehicle || p.gliding || p.photo.on || K || J || !p.grounded || R.t >= 0 || now - R.at < ROLL_WAIT) return false;
    const st = input.state, fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw), rx = -fz, rz = fx;
    let x = fx * st.moveY + rx * st.moveX, z = fz * st.moveY + rz * st.moveX, l = Math.hypot(x, z);
    if (l < 0.2) { x = -fx; z = -fz; l = 1; }
    R.x = x / l; R.z = z / l; R.t = 0; R.stop = false; R.step = 0; R.at = now; R.want = -9;
    R.back = R.x * fx + R.z * fz < -0.35; // vers l'arrière : on garde les yeux sur la cible
    p.rolling = true; p.rollSafe = false;
    character.setState({ anim: 'roll', speed: 0, back: R.back });
    try { ctx.audio?.play?.('player_roll', { x: p.pos.x, z: p.pos.z }); } catch { /* son absent */ }
    return true;
  }
  /** Vitesse de la roulade à cette image : départ vif, fin plus lente ; arrêt net devant l'eau, un vide ou un obstacle de face. */
  function rollStep(dt) {
    const u = Math.min(1, R.t / ROLL_SEC);
    // arrêtée net par un mur ou un tronc : la roulade finit sur place, sans contourner l'obstacle
    if (R.step > 0.02 && (p.pos.x - R.px) * R.x + (p.pos.z - R.pz) * R.z < 0.35 * R.step) R.stop = true;
    let v = (ROLL_DIST / ROLL_SEC) * (1.35 - 0.7 * u);
    if (!R.stop) {
      const ax = p.pos.x + R.x * (v * dt + 0.35), az = p.pos.z + R.z * (v * dt + 0.35);
      if (ctx.world?.isWater?.(ax, az) || p.pos.y - groundAt(ax, az) > ROLL_DROP) R.stop = true;
    }
    if (R.stop) v = 0;
    vx = R.x * v; vz = R.z * v;
    R.px = p.pos.x; R.pz = p.pos.z; R.step = v * dt;
    R.t += dt;
    p.rollSafe = R.t >= ROLL_SAFE0 && R.t <= ROLL_SAFE1;
    if (R.t >= ROLL_SEC) { vx *= 0.25; vz *= 0.25; endRoll(); }
  }
  /** Couche de visée du personnage et hauteur des yeux ; appelée à la fin de chaque image à pied. */
  function poseArmed(dt) {
    const a = p.armed, on = a.on && !p.vehicle && !p.gliding && !K && !J && !p.photo.on;
    const eye = !on ? 1.55 : p.rolling ? 0.7 : p.crouch ? (shooting ? 1.45 : 1.05) : 1.55;
    p.eyeY += (eye - p.eyeY) * (1 - Math.exp(-(p.rolling ? 22 : 14) * dt)); if (Math.abs(eye - p.eyeY) < 0.004) p.eyeY = eye;
    if (!on) return character.setAim(null);
    const id = typeof a.tool === 'string' ? a.tool : a.tool?.id;
    aimArg.w = shooting && !p.rolling ? 1 : 0; aimArg.hold = p.rolling || a.tool == null && !facing ? 0 : 1;
    aimArg.pitch = -cam.pitch; aimArg.two = a.two !== false; aimArg.long = LONG_TOOLS[id] || 0; aimArg.tool = id;
    const rl = Number.isFinite(a.reload) && a.reload >= 0 ? a.reload : ctx.arms?.hud?.reload;
    aimArg.reload = Number.isFinite(rl) ? rl : -1;
    if (facing && !p.rolling && p.speed > 0.2) {
      const c = Math.cos(p.yaw), s = Math.sin(p.yaw), l = p.speed;
      moveArg.fwd = (-s * vx - c * vz) / l; moveArg.side = (c * vx - s * vz) / l; aimArg.move = moveArg;
    } else aimArg.move = null;
    character.setAim(aimArg);
    if (a.fireAt !== lastFireAt) { lastFireAt = a.fireAt; if ((ctx.time || 0) - a.fireAt < 0.2) character.recoil(aimArg.long ? 0.8 : 0.6); }
  }

  // ------------------------------------------------------------------ boucle
  function updateFoot(dt) {
    const st = input.state;
    // direction voulue, relative à la caméra
    const cy = cam.yaw;
    let mx = -Math.sin(cy) * st.moveY + Math.cos(cy) * st.moveX;
    let mz = -Math.cos(cy) * st.moveY - Math.sin(cy) * st.moveX;
    const mag = Math.min(1, Math.hypot(mx, mz));
    const armed = p.armed.on, now = ctx.time || 0;
    if (!armed && (p.crouch || p.rolling)) calm();
    shooting = armed && (!!p.armed.aim || now - p.armed.fireAt < FACE_AFTER_FIRE);
    // en plein combat, le buste reste tourné vers le réticule même sans viser : le corps ne cache plus la cible (courir le libère)
    facing = armed && !p.photo.on && (shooting || (!!p.armed.fight && !st.sprint));
    if (armed && now - R.want < ROLL_BUFFER) roll();
    // courir relève (au doigt, le manche poussé à fond vaut « courir » : on reste alors à l'abri)
    if (p.crouch && st.sprint && mag > 0.1 && !p.armed.aim && input.device !== 'touch') p.crouch = false;
    const top = (p.crouch ? CROUCH_SPEED : facing ? (p.armed.aim ? AIM_SPEED : HIP_SPEED) : st.sprint ? RUN_SPEED : WALK_SPEED) * mag;
    if (mag > 0.01) { const l = Math.hypot(mx, mz); mx = (mx / l) * top; mz = (mz / l) * top; } else { mx = 0; mz = 0; }
    // accélération / décélération douces (moins de contrôle en l'air)
    const rate = (mag > 0.01 ? (facing ? 13 : 9) : facing ? 15 : 11) * (p.grounded ? 1 : 0.25);
    const k = 1 - Math.exp(-rate * dt);
    if (p.rolling) rollStep(dt); else { vx += (mx - vx) * k; vz += (mz - vz) * k; }
    const sp = Math.hypot(vx, vz), rolling = p.rolling;
    // le corps se tourne vers la direction du mouvement
    if (rolling) { // face à la roulade (de dos quand on recule)
      const want = Math.atan2(R.back ? R.x : -R.x, R.back ? R.z : -R.z);
      p.yaw = wrap(p.yaw + wrap(want - p.yaw) * (1 - Math.exp(-30 * dt)));
    } else if (facing) p.yaw = wrap(p.yaw + wrap(cam.yaw - p.yaw) * (1 - Math.exp(-14 * dt)));
    else if (mag > 0.05 && sp > 0.15) {
      const want = Math.atan2(-vx, -vz);
      p.yaw = wrap(p.yaw + wrap(want - p.yaw) * (1 - Math.exp(-11 * dt)));
    }
    let nx = p.pos.x + vx * dt, nz = p.pos.z + vz * dt;
    // pas dans l'eau
    const isWater = ctx.world?.isWater;
    if (isWater && sp > 0 && isWater.call(ctx.world, nx, nz)) {
      if (!isWater.call(ctx.world, nx, p.pos.z)) { nz = p.pos.z; vz = 0; }
      else if (!isWater.call(ctx.world, p.pos.x, nz)) { nx = p.pos.x; vx = 0; }
      else { nx = p.pos.x; nz = p.pos.z; vx = vz = 0; }
    }
    // véhicules (boîtes orientées) puis obstacles statiques
    const list = ctx.vehicles?.list;
    if (list) for (const o of list) {
      if (!o.pos) continue;
      const dx = nx - o.pos.x, dzz = nz - o.pos.z;
      if (dx * dx + dzz * dzz > 25) continue;
      const oy = o.pos.y ?? p.pos.y;
      if (Math.abs(oy - p.pos.y) > LEVEL_GAP || p.pos.y > oy + (o.spec?.height || 1.4)) continue; // autre niveau (pont, trémie) ou au-dessus du toit
      const c = Math.cos(o.yaw), s = Math.sin(o.yaw);
      const lx = dx * c - dzz * s, lz = dx * s + dzz * c;
      const sp = o.speed || 0, sweep = Math.abs(sp) * dt * 0.5; // balayage : la boîte est allongée du trajet de la frame
      const hw = (o.spec?.width || 1.8) / 2 + RADIUS, hd = (o.spec?.length || 4.2) / 2 + RADIUS + sweep, lzs = lz + sp * dt * 0.5;
      const ex = hw - Math.abs(lx), ez = hd - Math.abs(lzs);
      if (ex <= 0 || ez <= 0) continue;
      let px = 0, pz = 0;
      if (ex < ez) px = Math.sign(lx || 1) * ex; else pz = Math.sign(lzs || 1) * ez;
      const wx = px * c + pz * s, wz = -px * s + pz * c;
      nx += wx; nz += wz;
      // choc : vitesse de fermeture le long de la normale de contact
      if (Math.abs(sp) > 0.8 && (ctx.time || 0) > immuneUntil) {
        const l = Math.hypot(wx, wz) || 1, ux = wx / l, uz = wz / l;
        const vvx = -s * sp, vvz = -c * sp, closing = (vvx - vx) * ux + (vvz - vz) * uz;
        if (closing > 0.8) { hitBy = o; hitClosing = closing; hitNx = ux; hitNz = uz; hitVx = vvx; hitVz = vvz; hitSide = (Math.abs(lx) > 0.08 ? Math.sign(lx) : (ctx.time * 7 % 1 < 0.5 ? 1 : -1)); hitRx = c; hitRz = -s; }
      }
    }
    if (hitBy) {
      const o = hitBy; hitBy = null;
      if (hitClosing < KNOCK_SPEED) { // simple bousculade : on titube, sans perdre la main
        character.knock({ dirX: hitNx, dirZ: hitNz, speed: hitClosing });
        vx += hitNx * hitClosing * 0.8; vz += hitNz * hitClosing * 0.8;
        immuneUntil = (ctx.time || 0) + 0.9;
      } else { p.pos.x = Number.isFinite(nx) ? nx : p.pos.x; p.pos.z = Number.isFinite(nz) ? nz : p.pos.z; return knockDown(o, hitClosing); }
    }
    if (collision?.resolveCircle) {
      // outil sorti : testée à hauteur d'homme même en sautant, sinon on retombe DANS une caisse d'abri (1,15 m)
      const r = collision.resolveCircle(nx, nz, RADIUS, (armed && !p.grounded ? Math.min(p.pos.y, groundAt(nx, nz)) : p.pos.y) + 0.9);
      if (r.hit) {
        if (rolling && -(R.x * r.nx + R.z * r.nz) > 0.8) R.stop = true; // glisse le long du mur : on retire la composante de vitesse vers l'obstacle
        const d = vx * r.nx + vz * r.nz;
        if (d < 0) { vx -= d * r.nx; vz -= d * r.nz; }
      }
      nx = r.x; nz = r.z;
    }
    if (Number.isFinite(nx) && Number.isFinite(nz)) { p.pos.x = nx; p.pos.z = nz; }
    // vertical : saut, gravité, suivi du relief et des niveaux superposés (jamais de téléportation verticale)
    if (p.grounded) {
      const g = groundAt(p.pos.x, p.pos.z); // surface du niveau courant : la plus haute à moins de STEP_UP au-dessus des pieds
      if (input.pressed('jump')) { vy = JUMP_SPEED; p.grounded = false; fallTop = p.pos.y; }
      else if (p.pos.y - g > FALL_START) { p.grounded = false; vy = 0; fallTop = p.pos.y; }          // le sol se dérobe (bord de tablier, quai) : chute
      else if (g > p.pos.y) p.pos.y = Math.min(g, p.pos.y + (3.5 + 1.3 * sp) * dt);                    // marche, rampe : montée lissée
      else p.pos.y = Math.max(g, p.pos.y - (4 + 1.5 * sp) * dt);                                        // petite descente lissée
    }
    if (!p.grounded) {
      const yPrev = p.pos.y;
      vy -= GRAVITY * dt; p.pos.y += vy * dt;
      if (p.pos.y > fallTop) fallTop = p.pos.y;
      // en l'air on ne « monte » sur rien : seule compte la surface située sous les pieds. On interroge avec la hauteur
      // des pieds de l'image PRÉCÉDENTE (la plus haute des deux) : une surface franchie pendant l'image — un tablier sous
      // lequel on vient de passer de quelques centimètres — est encore retenue, on ne la traverse jamais ; un tablier situé
      // plus haut que le sommet du saut (pont au-dessus d'une berge) ne l'est jamais.
      const g = groundAt(p.pos.x, p.pos.z, Math.max(yPrev, p.pos.y) + AIR_CATCH - STEP_UP);
      if (p.pos.y <= g && vy <= 0) {
        const drop = fallTop - g;
        p.pos.y = g; vy = 0; p.grounded = true;
        if (drop > STUMBLE_DROP) { // réception d'une grande hauteur : pas de dégât, on titube
          const l = Math.hypot(vx, vz);
          character.knock({ dirX: l > 0.2 ? vx : -Math.sin(p.yaw), dirZ: l > 0.2 ? vz : -Math.cos(p.yaw), speed: 1.4 });
          vx *= 0.3; vz *= 0.3;
          bus.emit('player:landed', { drop });
        }
      }
    }
    p.speed = Math.hypot(vx, vz);
    p.anim = !p.grounded ? (vy > 0.5 ? 'jump' : 'fall') : p.speed > 3.9 ? 'run' : p.speed > 0.25 ? 'walk' : 'idle';
    if (p.rolling) p.anim = 'roll';
    else if (p.grounded && p.crouch) p.anim = p.speed > 0.25 ? 'crouchwalk' : 'crouch';
    else if (p.grounded && facing) p.anim = p.speed > 0.25 ? 'aimwalk' : 'aim';
    else if (p.cheer && p.anim === 'idle') p.anim = 'clap'; // fin d'une mission d'agent (gameplay/arms.js)
    footArg.anim = p.anim; footArg.speed = p.speed; footArg.rise = p.crouch && shooting ? 1 : 0;
    if (character.anim === 'stumble' && p.grounded) { character.setState({ speed: p.speed }); p.anim = 'stumble'; }
    else character.setState(footArg);
    character.group.position.set(p.pos.x, p.pos.y, p.pos.z);
    character.group.rotation.y = p.yaw;
  }

  // ------------------------------------------------------------------ joueur renversé
  function knockDown(by, closing) {
    // projeté dans le sens de la voiture (un peu écarté selon la normale de contact)
    // (vitesse de la voiture, plus une déviation vers le côté du contact : le corps est rejeté hors de sa trajectoire)
    const k = Math.min(1.08, 0.7 + closing / 30), lat = hitSide * (1.6 + 0.12 * closing);
    K = { by, speed: closing, vx: hitVx * k + hitNx * closing * 0.25 + hitRx * lat, vz: hitVz * k + hitNz * closing * 0.25 + hitRz * lat, vy: 0, falling: false, lie: 0, up: false, t: 0 };
    vx = vz = vy = 0; p.grounded = true; p.knocked = true; p.anim = 'lying';
    character.group.position.set(p.pos.x, p.pos.y, p.pos.z);
    character.knock({ dirX: K.vx, dirZ: K.vz, speed: closing });
    cam.shake(clamp(0.35 + closing / 22, 0.4, 1));
    try { by.applyImpulse?.(-hitNx * 75 * closing * 0.5, -hitNz * 75 * closing * 0.5, p.pos.x, p.pos.z); } catch { /* module véhicules sans applyImpulse */ }
    setPrompt(null);
    bus.emit('player:knocked', { by, speed: closing });
  }
  /** Sonné sans véhicule (missions d'agent) : même chute que knockDown, mais le joueur reste au sol jusqu'à p.revive. */
  function stun({ dirX = 0, dirZ = 0, speed = 4 } = {}) {
    if (K || p.vehicle) return false;
    if (J) cancelCarjack();
    if (p.gliding) wing.cancel();
    calm();
    let l = Math.hypot(dirX, dirZ);
    if (!(l > 1e-4)) { dirX = Math.sin(p.yaw); dirZ = Math.cos(p.yaw); l = 1; } // par défaut : en arrière
    const sp = clamp(Number.isFinite(speed) ? speed : 4, STUN_MIN_SPEED, 9);
    hitSide = 1;
    K = { by: null, speed: sp, vx: (dirX / l) * sp * 0.8, vz: (dirZ / l) * sp * 0.8, vy: 0, falling: false, lie: 0, up: false, t: 0, hold: true };
    vx = vz = vy = 0; p.grounded = true; p.knocked = true; p.anim = 'lying'; fallTop = p.pos.y;
    character.group.position.set(p.pos.x, p.pos.y, p.pos.z); character.group.rotation.y = p.yaw;
    character.knock({ dirX, dirZ, speed: sp });
    cam.shake(0.4);
    setPrompt(null);
    bus.emit('player:knocked', { by: null, speed: sp });
    return true;
  }
  /** Debout en une image, au point donné (sur place si x ou z manque). Sert aussi à relever le joueur en fin de mission. */
  function revive(x = p.pos.x, z = p.pos.z, yaw = p.yaw, y = p.pos.y) {
    const was = !!K;
    K = null; p.knocked = false; p.anim = 'idle'; p.speed = 0; hitBy = null;
    if (!p.vehicle) character.stand();
    teleport(x, z, yaw, y);
    immuneUntil = (ctx.time || 0) + 2;
    if (was) bus.emit('player:recovered', {});
    return true;
  }
  function updateKnocked(dt) {
    const rg = character.ragdoll;
    K.t += dt;
    // trajectoire : balistique en l'air, frottement une fois au sol
    const sp = Math.hypot(K.vx, K.vz);
    if (sp > 0.01) {
      const dec = rg.air || K.falling ? 0.6 * sp : 6.5 + 1.2 * sp, ns = Math.max(0, sp - dec * dt);
      K.vx *= ns / sp; K.vz *= ns / sp;
      let nx = p.pos.x + K.vx * dt, nz = p.pos.z + K.vz * dt;
      if (ctx.world?.isWater?.(nx, nz)) { nx = p.pos.x; nz = p.pos.z; K.vx = K.vz = 0; }
      if (collision?.resolveCircle) {
        const r = collision.resolveCircle(nx, nz, RADIUS + 0.1, p.pos.y + 0.5);
        if (r.hit) { const d = K.vx * r.nx + K.vz * r.nz; if (d < 0) { K.vx -= 1.3 * d * r.nx; K.vz -= 1.3 * d * r.nz; K.vx *= 0.6; K.vz *= 0.6; } }
        nx = r.x; nz = r.z;
      }
      if (Number.isFinite(nx) && Number.isFinite(nz)) { p.pos.x = nx; p.pos.z = nz; }
    }
    // une voiture qui passe encore dessus repousse le corps sur le côté (sans nouveau choc)
    const list = ctx.vehicles?.list;
    if (list) for (const o of list) {
      if (!o.pos) continue;
      const dx = p.pos.x - o.pos.x, dz = p.pos.z - o.pos.z;
      if (dx * dx + dz * dz > 25 || Math.abs((o.pos.y ?? p.pos.y) - p.pos.y) > LEVEL_GAP) continue;
      const c = Math.cos(o.yaw), s = Math.sin(o.yaw), lx = dx * c - dz * s, lz = dx * s + dz * c;
      const ex = (o.spec?.width || 1.8) / 2 + 0.25 - Math.abs(lx), ez = (o.spec?.length || 4.2) / 2 + 0.2 - Math.abs(lz);
      if (ex <= 0 || ez <= 0) continue;
      const push = Math.min(ex, (3 + Math.abs(o.speed || 0) * 0.5) * dt) * Math.sign(lx || hitSide);
      p.pos.x += push * c; p.pos.z += -push * s;
    }
    {
      // hauteur : le corps suit son niveau ; projeté au-delà d'un bord, il tombe par gravité jusqu'à la surface du dessous
      // (en chute : hauteur relevée AVANT l'intégration de l'image, donc jamais de surface traversée)
      const g = K.falling ? groundAt(p.pos.x, p.pos.z, p.pos.y + 0.02 - STEP_UP) : groundAt(p.pos.x, p.pos.z);
      if (!K.falling && p.pos.y - g > FALL_START) { K.falling = true; K.vy = 0; }
      if (K.falling) {
        K.vy -= GRAVITY * dt; p.pos.y += K.vy * dt;
        if (p.pos.y <= g) { p.pos.y = g; K.vy = 0; K.falling = false; }
      } else p.pos.y = g > p.pos.y ? Math.min(g, p.pos.y + 6 * dt) : Math.max(g, p.pos.y - 6 * dt);
    }
    p.speed = Math.hypot(K.vx, K.vz);
    character.group.position.set(p.pos.x, p.pos.y, p.pos.z);
    if (K.hold && K.t > STUN_HOLD) K.hold = false; // garde-fou : jamais bloqué au sol
    if (K.hold) p.anim = 'lying';
    else if (!K.up) {
      p.anim = 'lying';
      // début du relevé : p.anim passe à 'getup' tout de suite (getNetState transmet 'lying' puis 'getup' aux autres joueurs)
      if (rg.settled && p.speed < 0.3 && !K.falling) { K.lie += dt; if (K.lie > 0.9 + Math.min(1.8, K.speed / 9)) { K.up = true; p.anim = 'getup'; character.setState({ anim: 'getup' }); } }
      else if (K.t > 9 + (K.by ? 0 : 3)) { K.up = true; p.anim = 'getup'; character.snap(); character.setState({ anim: 'getup' }); } // garde-fou
    } else {
      p.anim = 'getup';
      if (character.anim !== 'getup' && character.down <= 0) {
        K = null; p.knocked = false; p.anim = 'idle'; p.speed = 0;
        immuneUntil = (ctx.time || 0) + 1.5;
        bus.emit('player:recovered', {});
      }
    }
  }

  function updateVehicle(dt) {
    const v = p.vehicle, st = input.state;
    // véhicule supprimé (garage, réseau...) : on redevient piéton sur place
    if (ctx.vehicles?.list && !ctx.vehicles.list.includes(v)) { exitVehicle(true); return updateFoot(dt); }
    if (v.driver !== 'local') v.driver = 'local';
    v.setControls?.({ throttle: st.throttle, brake: st.brake, steer: st.steer, handbrake: !!st.handbrake });
    p.pos.x = v.pos.x; p.pos.y = v.pos.y ?? groundAt(v.pos.x, v.pos.z); p.pos.z = v.pos.z;
    p.yaw = v.yaw; p.speed = v.speed || 0; p.anim = 'sit';
    character.setState({ steer: v.controls?.steer ?? st.steer });
  }

  function updatePrompt(dt) {
    promptTimer -= dt;
    if (promptTimer > 0) return;
    promptTimer = 0.12;
    if (!p.vehicle) stopT = 0;
    if (!p.enabled || ctx.ui?.isOpen?.() || p.photo.on || p.gliding) return setPrompt(null);
    if (K) return setPrompt(null);
    if (p.vehicle) {
      // à l'arrêt : l'invite s'affiche quelques secondes puis s'efface (arrêt prolongé : feu rouge, pause, attente d'un client)
      const stopped = Math.abs(p.vehicle.speed || 0) < 0.6 && input.state.throttle < 0.05;
      stopT = stopped ? stopT + 0.12 : 0;
      return setPrompt(stopped && stopT < EXIT_HINT_SEC && !input.isTouch ? 'F — Descendre' : null);
    }
    if (J) return setPrompt(null);
    const t = vehicleTarget();
    if (!t.v) return setPrompt(null);
    if (t.v !== promptV || t.steal !== promptSteal) { // texte refait seulement quand la cible change
      promptV = t.v; promptSteal = t.steal;
      // en tactile, aucun libellé de touche : le bouton voiture est à l'écran
      promptStr = (input.isTouch ? '' : 'F — ') + (t.steal ? `Voler ${vehicleName(t.v)}` : `Monter dans ${vehicleName(t.v)}`);
    }
    setPrompt(promptStr);
  }

  /** À pied hors plané : chute très rapide découpée en pas de 0,02 s (au-delà de 40 m/s), puis filets de sécurité. */
  function footStep(dt) {
    const air = !p.grounded;
    if (air && vy < -40 && dt > 0.02) { for (let r = dt; r > 1e-5 && !p.grounded; r -= 0.02) updateFoot(Math.min(0.02, r)); }
    else updateFoot(dt);
    if (K || p.vehicle) return;
    if (air && p.grounded) safety.landed(fallTop - p.pos.y);
    safety.update(dt);
  }

  function update(dt) {
    input.update(dt);
    if (p.photo.on) photo.pre(); // mode photo : regard lu par la caméra libre, commandes de marche et de conduite à zéro
    if (K) { if (J) cancelCarjack(); updateKnocked(dt); } else if (J) updateCarjack(dt); else if (p.vehicle) { p.alt = 0; updateVehicle(dt); }
    else if (wing.poll(dt)) wing.update(dt); // aiguillage du plané (wing.js)
    else footStep(dt);
    if (p.photo.on || p.gliding || p.vehicle || K || J) { if (p.crouch || p.rolling || facing) calm(); }
    poseArmed(dt);
    // bord du monde (même borne que la voiture, vehicles/physics.js) : à pied, à terre ou en plané
    const W = !p.vehicle && worldBox(ctx);
    if (W) {
      edgeV.x = vx; edgeV.z = vz;
      if (clampToWorld(p.pos, edgeV, W)) { vx = edgeV.x; vz = edgeV.z; if (!K && !J) p.speed = Math.hypot(vx, vz); character.group.position.set(p.pos.x, p.pos.y, p.pos.z); }
    }
    if (p.photo.on) photo.update(dt); else cam.update(dt);
    // le conducteur est masqué en vue capot (ou si showDriver est désactivé)
    if (p.photo.on) character.group.visible = !p.vehicle || p.showDriver; // mode photo : le personnage reste visible
    else if (p.vehicle) character.group.visible = p.showDriver && cam.viewName !== 'capot';
    else character.group.visible = !cam.tooClose || !!K;
    character.setFade(p.photo.on || p.vehicle ? 1 : cam.fade);
    character.update(dt);
    if (myBubble?.active) {
      // au-dessus de la tête (ou du toit), taille apparente constante comme les pseudos des autres joueurs
      const c = ctx.camera.position, top = p.vehicle ? (p.vehicle.spec?.height || 1.5) + 0.3 : 1.93 - 1.1 * (character.down || 0);
      const d = Math.hypot(c.x - p.pos.x, c.y - p.pos.y - top, c.z - p.pos.z);
      myBubble.update(dt, p.pos.x, p.pos.y + top, p.pos.z, clamp(d * 0.034, 0.2, 10), cam.viewName !== 'capot' || !p.vehicle);
    }
    updatePrompt(dt);
    input.endFrame();
  }

  // Voiture de test uniquement (?debugcar=1) : en jeu normal c'est le gameplay qui sort la voiture du joueur.
  if (params?.get?.('debugcar') === '1' && ctx.vehicles?.spawn) {
    try {
      const type = params.get('debugcartype') || STARTER_VEHICLE;
      ctx.vehicles.spawn(type, start.x + Math.cos(start.yaw) * 3, start.z - Math.sin(start.yaw) * 3, start.yaw, { y: p.pos.y });
    } catch (e) { console.warn('[player] debugcar', e); }
  }

  character.group.position.set(p.pos.x, p.pos.y, p.pos.z);
  character.group.rotation.y = p.yaw;
  return p;
}

export { CAMERA_VIEWS };
