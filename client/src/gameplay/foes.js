// Adversaires des missions d'agent : comportements, tirs, réactions. Locaux au joueur, rien sur le réseau.
//
// createFoes(g, { fx, hurt, target }) -> {
//   list (tous, endormis compris : filtrer sur foe.up), remaining, total, done,
//   boss { on, name, k, open, phase ('coming' | 'salute' | 'attack' | 'open' | 'shut' | 'call' | 'down'), beat, rings (bits), left (0..1 de l'ouverture) },
//   begin(scene, arena), update(dt), clear(),
//   raycast(ox, oy, oz, dx, dy, dz, max, out) -> bool    out { t, foe, part: 'body' | 'weak' | 'shield' }
//   hit(foe, { dmg, part, dirX, dirZ, tool }) -> 'hit' | 'weak' | 'down' | 'blocked'
//   net(foe) -> secondes ; paint(foe, color) -> aveuglé ? ; hush(sec) ; clearWave() ; prepare(scene) }
// foe = { role, name, state, pos, yaw, aplomb, max, up, seen, warn (= warnK, 0..1 : attaque annoncée), chest { x, y, z }, weak { x, y, z, r, on }, ch }
//
// Précisions du contrat (lot C) :
//  - hit().dmg est le montant FINAL calculé par l'appelant : multiplicateur « weak » de l'outil et baisse avec la distance déjà
//    appliqués. Ici s'ajoutent seulement la façade des Métronomes (`front`) et le plafond du Grand Métronome.
//  - part 'shield' = façade fermée d'un Métronome : hit() rend 'blocked' (étincelle, « cling »), presque sans effet.
//  - foe.chest est le point à viser (aide à la visée) ; foe.weak.on dit si le bocal est atteignable en ce moment.
//  - prepare(scene), facultatif : crée les personnages d'avance, un par appel d'update. begin() marche sans.
//  - Un adversaire battu ne passe jamais par la chute molle (critique A4, option a) : il titube, s'assied et s'endort.
//  - Aucun chemin ni tir ne traverse un véhicule (collision.rayVehicles, lot B).
import * as THREE from 'three';
import { createCharacter, CHARACTER_ANIMS, HOLD as PALM } from '../player/character.js';
import { BONE } from '../player/body.js';
import { createSpeech } from '../traffic/speech.js';
import { ROLES, LIVE, FAIR, LINES } from '@shared/foes.js';
import { TOOLS } from '@shared/arms.js';
import { createWaves, createTokens, mayAttack, DIVA_SCORE, warnTime, behindCover, pickCover, aimAt, skew, missAngle, segToPole, raySphere, rayPole, waveTouch, createBossClock, between, createPicker } from './foespure.js';
import { createFoeVisuals, createRing, JAR, ROBOT } from './foesmodels.js';

const HAS = new Set(CHARACTER_ANIMS);
const FALL = { aim: 'point', aimwalk: 'walk', crouch: 'cower', crouchwalk: 'walk', snore: 'cower', surrender: 'cower', wipe: 'stumble' }; // poses du lot A absentes
const pose = (a) => (HAS.has(a) ? a : FALL[a] || 'idle');
const HOLD = TOOLS.epuisette.hold, BLIND = TOOLS.barbouilleur;
const TAU = Math.PI * 2;
const wrap = (a) => { a = (a + Math.PI) % TAU; return a < 0 ? a + Math.PI : a - Math.PI; };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sm = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const rnd = Math.random;
const pick = createPicker(() => rnd());
const PILLOW = LINES.warn.filter((l) => !/bouchon|oreille/i.test(l)); // celui qui charge avec un oreiller n'annonce pas un bouchon
const HUMAN = { sourdine: true, pantoufle: true };
const INTRO_BEAT = 0.72, INTRO = INTRO_BEAT * 3.6; // entrée du patron : trois « tic », puis la chute
const SLEEP_SEC = 20; // un endormi reste là, puis disparaît dans un « pop »
const STAIN = new THREE.Matrix4().makeScale(1.7, 1.6, 1.7).setPosition(0.03, -1.4, 0.02); // la tache du masque, en grand, sur la poitrine
const BRAVE = { sourdine: [0.74, 0.4, -1], pantoufle: [0.6, -1] }; // premier combat : parts d'aplomb où un voleur file se cacher dans une caisse
const POP_CRATE = 0.95, HOP = 0.5; // la caisse tremble, puis il en jaillit ; durée d'un bond d'entrée

const LOOKS = {
  sourdine: { color: '#ffcf1a', build: 0.1, height: [1.74, 1.88], outfit: { top: 'hoodie', bottom: 'pantalon', shoes: 'baskets', hair: 'rase', hat: 'bonnet' }, paint: { bottom: '#3a2b6b', hat: '#ffb400', shoes: '#ff6a3d', sole: '#fff6e2' } },
  pantoufle: { color: '#2fb8a2', build: 0.75, height: [1.6, 1.7], outfit: { top: 'pull', bottom: 'pantalon', shoes: 'baskets', hair: 'rase', hat: 'none' }, paint: { bottom: '#2fb8a2', shoes: '#ff7fb4', sole: '#e0559a' } },
};
const _c = new THREE.Color();
const rgb = (hex) => { _c.set(hex); return [_c.r, _c.g, _c.b]; };
/** Repeint des morceaux de la tenue : les couleurs par sommet recopient la palette, on les retrouve à l'identique. */
function repaint(ch, map) {
  const attr = ch.mesh.geometry.getAttribute('color'); if (!attr) return;
  const a = attr.array, jobs = [];
  for (const k in map) if (ch.look.colors[k]) jobs.push([rgb(ch.look.colors[k]), rgb(map[k])]);
  for (let i = 0; i < a.length; i += 3) for (const [f, t] of jobs) if (Math.abs(a[i] - f[0]) < 1e-4 && Math.abs(a[i + 1] - f[1]) < 1e-4 && Math.abs(a[i + 2] - f[2]) < 1e-4) { a[i] = t[0]; a[i + 1] = t[1]; a[i + 2] = t[2]; break; }
  attr.needsUpdate = true;
}

const MARK = '#ff6fd0'; // rose vif : se détache des arbres, du ciel et des allées
export function createFoes(g, opts = {}) {
  const { ctx } = g, fx = opts.fx || {}, hurt = opts.hurt || (() => 'safe');
  const lo = ctx.quality === 'low', live = LIVE[ctx.quality] || LIVE.high;
  const list = [], boss = { on: false, name: '', k: 0, open: false, phase: '', beat: -1, rings: 0, left: 0 };
  const pools = { sourdine: [], pantoufle: [], cornet: [], metronome: [], grand: [] };
  const waiting = []; // rôles à créer d'avance
  let vis = null, speech = null, bubbles = null, bubblesRoot = null, arena = null, scene = null, waves = null, on = false;
  let now = 0, spawnT = 0, hushT = 0, sayT = 0, pathBudget = 0, seq = 0, beaten = 0, upCount = 0, total = 0, lastSaid = false, backT = -9, visAttackers = 0, waveNo = 0, bow = 0, show = false;
  const tokens = createTokens(FAIR.shooters);
  const T = { x: 0, y: 0, z: 0, eyeY: 1.55, vx: 0, vz: 0, safe: false, hy: 0 }; // joueur, recopié à chaque image
  const hitOut = { t: 0, shape: null, tag: '', ax: 0 }, vehOut = { t: 0, vehicle: null, nx: 0, ny: 0, nz: 0 };
  const _o = { x: 0, y: 0, z: 0 }, _cv = { x: 0, z: 0 }, _hurt = { dmg: 0, dirX: 0, dirZ: 0, from: null }, _aim = { w: 0, pitch: 0, two: true, hold: 0 }, _st = { anim: 'idle', speed: 0 };
  const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _v = new THREE.Vector3();

  const heightAt = (x, z, y) => { const h = ctx.heightAt(x, z, y); return Number.isFinite(h) ? h : y; };
  const play = (name, f, o) => { try { ctx.audio?.play?.(name, { x: f.pos ? f.pos.x : f.x, z: f.pos ? f.pos.z : f.z, ...o }); } catch { /* son absent */ } };
  const emit = (name, data) => ctx.bus?.emit?.(name, data);
  const left = () => (waves ? waves.remaining(upCount) : 0);
  /** Point d'où parle un robot : toujours le même objet, sa nouvelle réplique remplace donc la précédente. */
  const at = (f, x, y, z) => { const v = (f.voice ||= { x: 0, y: 0, z: 0 }); v.x = x; v.y = y; v.z = z; return v; };
  function say(f, key, mood = 'happy', force = false) {
    if (!speech || (!force && (sayT > 0 || rnd() < 0.45))) return;
    sayT = 2.4;
    if (HUMAN[f.role]) { speech.say(f.ch.group, pick(key === 'warn' && f.role === 'pantoufle' ? PILLOW : LINES[key]), mood); return; }
    if (f.role !== 'grand') { speech.say(at(f, f.pos.x, f.pos.y + 0.2, f.pos.z), pick(LINES[key]), mood); return; }
    // le patron parle à côté de sa moustache : jamais sur son nom, sa jauge ni la consigne du moment
    const e = ctx.camera.matrixWorld.elements, r = Math.hypot(e[0], e[2]) || 1;
    // … et du côté du centre de l'image : à droite, les pastilles cacheraient sa bulle
    const off = ((f.pos.x - e[12]) * e[0] + (f.pos.z - e[14]) * e[2]) / r, d = (3.1 + dist(f) * 0.05) * (off > dist(f) * 0.3 ? -1 : 1);
    speech.say(at(f, f.pos.x + (e[0] / r) * d, f.pos.y + 1.1, f.pos.z + (e[2] / r) * d), pick(LINES[(f.diva ? 'diva' : 'boss') + key]), mood);
  }

  // ---------------------------------------------------------------------------------------------- création
  function human(role) {
    const L = LOOKS[role], n = seq++;
    const ch = createCharacter(ctx, {
      name: role + n, color: L.color, gender: n % 3 === 1 ? 'f' : 'm', age: 28, build: L.build, height: L.height[0] + rnd() * (L.height[1] - L.height[0]), attitude: 'relax', weather: '', ...(opts.skin ? { skin: opts.skin } : {}), // (skin : banc d'essai)
      shadow: ctx.quality === 'high', outfit: { ...L.outfit, glasses: 0, scarf: false, headphones: false, bag: 'none', beard: 0 },
    });
    ch.group.visible = false; ctx.scene.add(ch.group);
    // passage du repère de repos (accessoires) au repère de chaque os
    const m = ch.mesh, K = (b) => new THREE.Matrix4().multiplyMatrices(m.skeleton.boneInverses[b], m.bindMatrix);
    return { ch, painted: null, kHD: K(BONE.HD), kCH: K(BONE.CH), kFTL: K(BONE.FTL), kFTR: K(BONE.FTR) };
  }
  function fresh(role) {
    const def = ROLES[role], f = {
      id: ++seq, role, def, name: def.name, kind: HUMAN[role] ? 'human' : role === 'cornet' ? 'fly' : 'robot', ch: null, body: null, robot: null, scale: def.scale || 1,
      pos: { x: 0, y: 0, z: 0 }, yaw: 0, state: 'enter', t: 0, up: true, seen: false, off: 9, warn: 0, warnFor: 1, aplomb: def.aplomb, max: def.aplomb,
      chest: { x: 0, y: 0, z: 0 }, weak: { x: 0, y: 0, z: 0, r: 0.2, on: false }, path: new Float32Array(24), pathN: 0, pathI: 0, gx: 0, gz: 0, goT: 0, sp: 0, wantSp: 0,
      chkT: 0, chkX: 0, chkZ: 0, stuck: 0, moved: false, cover: -1, pops: 0, maxPops: 2, hide: 0, cool: 0, shots: 0, side: 1, ang: 0, vx: 0, vz: 0, vy: 0, hy: 0, dx: 0, dz: 0, got: false, pitch: 0,
      netT: 0, blindT: 0, paintN: 0, paintT: 0, stain: 0, paintC: [1, 0.4, 0.7], hitT: 9, blink: 1 + rnd() * 3, eye: 1, pop: 0, gone: 0, wait: 0, hop: 0, x0: 0, z0: 0, y0: 0, zT: 0, noteT: -1, losT: 0, los: false, aimW: 0, wave: 0, clock: null, tilt: 0, hatch: 0, pend: 0, step: 0, leg: 0, tick: 0, flap: rnd() * 6, anim: '', shut: 0,
    };
    if (f.kind === 'human') { f.body = human(role); f.ch = f.body.ch; }
    if (f.kind === 'robot') { f.diva = role === 'grand' && scene?.cast === 'diva'; f.robot = vis.robot(role === 'grand', f.diva); }
    return f;
  }
  function ensure() {
    if (!vis) { vis = createFoeVisuals(ctx, 14); vis.root.visible = true; }
    // les bulles sont gardées d'un combat à l'autre ; leur racine n'est dans la scène que pendant un combat
    if (!bubbles) { bubbles = createSpeech(ctx, 3); bubblesRoot = ctx.scene.children[ctx.scene.children.length - 1]; }
    if (!speech) { speech = bubbles; ctx.scene.add(bubblesRoot); }
    if (!rings.length) for (let i = 0; i < 4; i++) rings.push({ on: false, x: 0, y: 0, z: 0, r: 0, foe: null, gfx: createRing(ctx.scene, ROLES.grand.wave.h) });
  }
  const rings = [];
  /** Remet un adversaire à neuf et le pose sur une place d'apparition. */
  function spawn(role) {
    const f = pools[role].pop() || fresh(role), def = f.def;
    f.state = 'enter'; f.t = 0; f.up = true; f.aplomb = f.max = def.aplomb * (scene?.tough || 1); f.warn = 0; f.off = 9; f.seen = false; f.pathN = 0; f.goT = 0; f.sp = 0; f.stuck = 0; f.chkT = 0; f.cover = -1; f.pops = 0; f.maxPops = scene.ease ? 1 : 1 + Math.floor(rnd() * 2.4);
    f.hide = 0; f.cool = 0.6 + rnd() * 1.6; f.shots = 0; f.side = rnd() < 0.5 ? -1 : 1; f.ang = rnd() * TAU; f.vx = f.vz = f.vy = f.hy = 0; f.netT = f.blindT = 0; f.paintN = 0; f.stain = 0; f.hitT = 9; f.pop = 0; f.gone = 0; f.noteT = -1; f.los = false; f.losT = rnd() * 0.2; f.aimW = 0; f.tilt = f.hatch = 0; f.anim = ''; f.eye = 1; f.shut = 0; f.pitch = 0; f.clear = 1; f.scare = 0; f.last = -1; f.flee = false; f.sit = 0; f.roll = 0; f.ox = f.oz = 0; f.brave = 0;
    const how = scene.from?.[waves.started - 1] || '';
    f.wait = 0; f.hop = 0; f.how = how; f.sneak = how === 'back'; if (f.sneak) backT = now;
    const s = entrance(f, role, how);
    f.pos.x = s.x; f.pos.y = s.y; f.pos.z = s.z;
    if (role === 'grand') landingSpot(f);
    if (role === 'cornet') { f.pos.y += 13; f.vy = -4; }
    if (role === 'metronome' || role === 'grand') { f.hy = role === 'grand' ? 24 : 11; f.vy = 0; if (role === 'grand') { f.clock = createBossClock(def, f.diva ? DIVA_SCORE : null); f.intro = INTRO; f.hat = 0; f.hatV = 0; f.hatR = 0; f.party = 0; f.steam = 0; } }
    f.yaw = Math.atan2(-(T.x - f.pos.x), -(T.z - f.pos.z)); f.chkX = f.pos.x; f.chkZ = f.pos.z;
    // posé dès maintenant là où il apparaît : sa bulle et sa voix partent d'ici, pas de l'endroit de sa vie précédente
    if (f.ch) { f.ch.stand?.(); f.ch.setAim?.(null); f.ch.group.visible = true; if (f.hop > 0) f.ch.group.position.set(f.x0, f.y0, f.z0); else f.ch.group.position.set(f.pos.x, f.pos.y, f.pos.z); }
    if (f.robot) f.robot.group.visible = true;
    list.push(f); upCount++;
    if (how === 'back') emit('arms:behind', { x: f.pos.x, z: f.pos.z });
    if (role === 'grand') { boss.on = true; boss.name = f.diva ? 'Le Métronome de la Diva' : def.name; boss.k = 1; boss.open = false; boss.phase = 'coming'; boss.beat = -1; boss.rings = 0; boss.left = 0; emit('arms:boss', { phase: 'coming', x: f.pos.x, y: f.pos.y, z: f.pos.z }); }
    return f;
  }
  /** Le cache dans une caisse à l'image, ni collée au joueur ni au bout de l'arène : elle tremble `wait` s, il en jaillit. Rend sa place, ou null. */
  function intoCrate(f, wait) {
    let b = null, bs = -1e9;
    for (const c of arena.covers) {
      const d = Math.hypot(c.x - T.x, c.z - T.z); if (d < 4.5 || d > 18) continue;
      let v = 10 - Math.abs(d - 9) + (inView(c.x, c.y + 0.9, c.z) ? 14 : 0) + rnd() * 5; for (const o of list) if (o !== f && o.wait > 0 && o.x0 === c.x) v -= 30;
      if (v > bs) { bs = v; b = c; }
    }
    if (!b || bs <= 0) return null;
    const l = Math.hypot(T.x - b.x, T.z - b.z) || 1, s = land0(b.x + ((T.x - b.x) / l) * 1.75, b.z + ((T.z - b.z) / l) * 1.75);
    if (s) { f.wait = wait; f.x0 = b.x; f.z0 = b.z; f.y0 = b.y + 0.35; f.hop = HOP; }
    return s;
  }
  /** Premier combat : touché plusieurs fois, un voleur disparaît dans un nuage et ressort d'une caisse en criant « Coucou ! ». */
  function vanish(f) {
    const s = intoCrate(f, 1.7); if (!s) return;
    f.brave++; endAttack(f); f.cool = 0.9;
    fx.stars?.(f.pos.x, f.pos.y + 1, f.pos.z); fx.puff?.(f.pos.x, f.pos.y + 0.5, f.pos.z, 9); play('foe_bump', f, { pitch: 1.5 });
    f.pos.x = s.x; f.pos.y = s.y; f.pos.z = s.z; f.pathN = 0; f.cover = -1; f.pop = 0; f.sp = 0; f.how = 'crate'; f.ch.group.position.set(f.x0, f.y0, f.z0); setState(f, 'enter');
  }
  /**
   * D'où il arrive : bien en vue et assez près pour être reconnu (9 à 12 m au premier combat, 11 à 15 ensuite), d'une caisse,
   * ou dans le dos du joueur. À défaut de place libre, l'une des places d'apparition de l'arène.
   */
  function entrance(f, role, how) {
    const yaw = ctx.player?.camera?.yaw ?? 0, first = waves.started <= 1, H = HUMAN[role];
    let s = null;
    if (how === 'crate' && H) s = intoCrate(f, scene.ease ? 1.5 : POP_CRATE);
    if (!s && how === 'back') s = around(6.5, 9, yaw + Math.PI, 1.1, false, 7);
    if (!s && H) s = first ? (scene.ease ? around(9, 12, yaw, 0.5, true) : around(10.5, 14.5, yaw, 0.85, true)) : around(11, 15, yaw, Math.PI, false);
    if (!s && role === 'metronome') s = around(13, 17, yaw, 0.7, true);
    if (!s) { let bs = -1e9; for (const q of arena.spots) { const v = -Math.abs(Math.hypot(q.x - T.x, q.z - T.z) - 14) * 1.3 + rnd() * 5; if (v > bs) { bs = v; s = q; } } }
    s = s || { x: arena.x, y: arena.y, z: arena.z };
    if (H && f.wait === 0) { f.hop = HOP; f.x0 = s.x; f.z0 = s.z; f.y0 = s.y; }
    return s;
  }
  const land0 = (x, z) => { const i = arena.grid.free(x, z) ? -2 : arena.grid.near(x, z, 3); if (i === -1) return null; if (i >= 0) { x = arena.grid.wx(i); z = arena.grid.wz(i); } return { x, z, y: heightAt(x, z, T.y + 0.6) }; };
  /** Place libre entre a et b mètres du joueur, à moins de `cone` radians de l'axe yaw ; clear : rien ne doit la cacher. */
  function around(a, b, yaw, cone, clear, over = 4) {
    let s = null, bs = 0;
    for (let i = 0; i < 36; i++) {
      const q = yaw + (rnd() * 2 - 1) * cone, r = a + rnd() * (b - a), x = T.x - Math.sin(q) * r, z = T.z - Math.cos(q) * r;
      if (!arena.grid.free(x, z) || Math.hypot(x - arena.x, z - arena.z) > arena.radius + over) continue;
      const y = heightAt(x, z, T.y + 0.6); if (Math.abs(y - T.y) > 2.2) continue;
      let v = 20 + rnd() * 4;
      for (const o of list) { const e = Math.hypot(o.pos.x - x, o.pos.z - z); if (e < 5) v -= (5 - e) * (o.up ? 3 : 1); }
      if (ctx.collision.ray?.(T.x, T.y + 1.5, T.z, (x - T.x) / r, 0, (z - T.z) / r, r, hitOut)) v -= clear ? 12 : 3;
      v -= Math.max(0, Math.hypot(x - arena.x, z - arena.z) - arena.radius * 0.6) * 0.6; // plutôt côté jardin que devant la rue
      if (v > bs) { bs = v; s = { x, z, y }; }
    }
    return s;
  }
  /** Bond d'entrée : il s'envole de (x0, y0, z0) et retombe à sa place. Vrai tant que ce n'est pas fini. */
  function hopIn(f, dt) {
    if (f.wait > 0) { // la caisse tremble : trois coups sourds, puis…
      const n = Math.ceil(f.wait / 0.3); f.wait -= dt; f.pop = 0; f.t = 0;
      if (Math.ceil(f.wait / 0.3) !== n && f.wait > 0) { fx.puff?.(f.x0, f.y0 + 0.75, f.z0, 3); play('foe_bump', f, { volume: 0.45, pitch: 0.7 + 0.1 * (3 - n) }); }
      if (f.wait <= 0) { f.wait = 0; fx.stars?.(f.x0, f.y0 + 1, f.z0); fx.puff?.(f.x0, f.y0 + 0.8, f.z0, 6); play('boss_fall', f, { pitch: 1.6, volume: 0.35 }); if (sayT <= 1) say(f, 'crate', 'happy', true); }
      return true;
    }
    if (f.hop <= 0) return false;
    if (f.hop === HOP && f.how !== 'crate') { fx.puff?.(f.pos.x, f.pos.y + 0.3, f.pos.z, 6); if (f.how === 'back') { say(f, 'back', 'angry', true); play('foe_warn', f, { pitch: 0.75 }); } }
    f.hop = Math.max(0, f.hop - dt); face(f, dt, 12);
    if (f.hop === 0) { f.squash = 0.35; fx.puff?.(f.pos.x, f.pos.y + 0.1, f.pos.z, 4); }
    return f.hop > 0;
  }
  /** Le patron tombe devant le joueur, à une quinzaine de mètres, là où rien ne le cache ; à défaut, près du centre. */
  function landingSpot(f) {
    let best = -1e9;
    const e = ctx.camera.matrixWorld.elements, fl = Math.hypot(e[8], e[10]) || 1, a0 = Math.atan2(-e[10] / fl, -e[8] / fl), R = arena.radius - 5;
    for (let i = 0; i < 25; i++) for (let j = 0; j < 4; j++) {
      const a = a0 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.26, r = 15 + [0, 2.5, -2.5, 5][j], x = T.x + Math.cos(a) * r, z = T.z + Math.sin(a) * r, rc = Math.hypot(x - arena.x, z - arena.z);
      if (rc > R || !arena.grid.free(x, z)) continue;
      const y = heightAt(x, z, T.y + 0.6), dx = (x - T.x) / r, dz = (z - T.z) / r;
      const v = 40 - Math.abs(Math.ceil(i / 2) * 0.26) * 6 - j * 0.8 - rc * 0.5 - (ctx.collision.test(x, z, 1.9, y + 1) ? 14 : 0) - (ctx.collision.ray?.(T.x, T.y + 1.6, T.z, dx, 0.02, dz, r - 1, hitOut) ? 9 : 0) - Math.abs(y - T.y) * 3;
      if (v > best) { best = v; f.pos.x = x; f.pos.z = z; f.pos.y = y; }
    }
    if (best > 5) return;
    for (let i = 0; i < 40; i++) {
      const a = i * 2.4, r = 1 + i * 0.32, x = arena.x + Math.cos(a) * r, z = arena.z + Math.sin(a) * r, d = Math.hypot(x - T.x, z - T.z);
      if (!arena.grid.free(x, z)) continue;
      const v = Math.min(d, 13) * 1.2 - r * 0.3 - (ctx.collision.test(x, z, 1.1, arena.y + 1) ? 30 : 0);
      if (v > best) { best = v; f.pos.x = x; f.pos.z = z; }
    }
    f.pos.y = heightAt(f.pos.x, f.pos.z, arena.y + 0.6);
  }
  function release(f) {
    if (f.ch) f.ch.group.visible = false;
    if (f.robot) f.robot.group.visible = false;
    tokens.free(f.id); pools[f.role].push(f);
  }

  // ---------------------------------------------------------------------------------------------- vue et lignes de tir
  const pv = new THREE.Matrix4();
  function inView(x, y, z) {
    const e = pv.elements, w = e[3] * x + e[7] * y + e[11] * z + e[15];
    if (w <= 0.1) return false;
    const a = (e[0] * x + e[4] * y + e[8] * z + e[12]) / w, b = (e[1] * x + e[5] * y + e[9] * z + e[13]) / w;
    return a > -1 && a < 1 && b > -1 && b < 1;
  }
  const rayVeh = (x, y, z, dx, dy, dz, max) => { const r = ctx.collision.rayVehicles; return r ? r(ctx.vehicles?.list, x, y, z, dx, dy, dz, max, vehOut) : false; };
  /** Accroupi contre une caisse, du côté opposé à (x, z) : intouchable de ce côté-là, quelle que soit la hauteur du tireur. */
  function covered(x, z) {
    if (T.eyeY > 1.2 || T.hy > 0.3 || !ctx.collision.ray) return false;
    const dx = x - T.x, dz = z - T.z, d = Math.hypot(dx, dz); if (d < 1.2) return false;
    return ctx.collision.ray(T.x, T.y + 0.75, T.z, dx / d, 0, dz / d, Math.min(1.8, d - 0.6), hitOut);
  }
  const chestY = () => T.y + (T.eyeY < 1.2 ? 0.7 : 1.15);
  /** Rien entre (x, y, z) et la poitrine du joueur ? */
  function sees(x, y, z) {
    const dx = T.x - x, dy = chestY() - y, dz = T.z - z, d = Math.hypot(dx, dy, dz); if (d < 0.8) return true;
    if (covered(x, z)) return false;
    const k = 1 / d;
    if (ctx.collision.ray && ctx.collision.ray(x, y, z, dx * k, dy * k, dz * k, d - 0.45, hitOut)) return false;
    return !rayVeh(x, y, z, dx * k, dy * k, dz * k, d - 0.45);
  }
  const muzzleY = (f) => (f.kind === 'fly' ? f.pos.y : f.pos.y + (f.kind === 'robot' ? ROBOT.horn.y * f.scale : 1.36 * (f.ch?.scale || 1)));

  // ---------------------------------------------------------------------------------------------- boules
  const balls = []; for (let i = 0; i < 24; i++) balls.push({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t: 0, dmg: 0, s: 1, foe: null, spin: 0 });
  function shoot(f, miss = 0, off = 0, lead = 0.55, sx = 0) {
    let b = null; for (const q of balls) if (!q.on) { b = q; break; }
    if (!b) return;
    const S = f.def.shot || ROLES.metronome.shot, fwdX = -Math.sin(f.yaw), fwdZ = -Math.cos(f.yaw), rx = Math.cos(f.yaw), rz = -Math.sin(f.yaw);
    const reach = f.kind === 'human' ? 0.75 : f.kind === 'fly' ? 0.55 : 0.42 * f.scale;
    let x = f.pos.x + fwdX * reach + rx * sx, z = f.pos.z + fwdZ * reach + rz * sx; const y = muzzleY(f);
    if (ctx.collision.ray && ctx.collision.ray(f.pos.x, y, f.pos.z, fwdX, 0, fwdZ, reach, hitOut)) { x = f.pos.x + rx * sx; z = f.pos.z + rz * sx; } // caisse collée à la bouche
    const ty = chestY();
    aimAt(x, y, z, T.x, ty, T.z, T.vx, T.vz, S.speed, lead, _o);
    const d = Math.hypot(T.x - x, T.z - z);
    if (miss) skew(_o, missAngle(d, miss));
    if (off) skew(_o, off);
    b.on = true; b.x = x; b.y = y; b.z = z; b.vx = _o.x * S.speed; b.vy = _o.y * S.speed; b.vz = _o.z * S.speed; b.t = 0; b.dmg = S.dmg; b.s = f.kind === 'fly' ? 0.8 : f.kind === 'robot' ? 1.45 : 1; b.foe = f; b.spin = rnd() * 6;
    f.shots++; f.ch?.recoil?.(1);
    play('foe_shot', f, { pitch: f.kind === 'fly' ? 1.35 : f.kind === 'robot' ? 0.75 : 1 });
  }
  function popBall(b, mat, nx, ny, nz) { b.on = false; fx.impact?.(b.x, b.y, b.z, nx, ny, nz, mat); }
  function updateBalls(dt) {
    const top = T.y + Math.min(1.45, T.eyeY - 0.05), low = T.y + 0.3;
    for (const b of balls) {
      if (!b.on) continue;
      b.t += dt; b.spin += dt * 9;
      const x0 = b.x, y0 = b.y, z0 = b.z, sp = Math.hypot(b.vx, b.vy, b.vz) || 1, d = sp * dt, k = 1 / sp;
      let max = d, wall = false, nx = 0, ny = 1, nz = 0;
      if (ctx.collision.ray && ctx.collision.ray(x0, y0, z0, b.vx * k, b.vy * k, b.vz * k, d + 0.1, hitOut)) { max = Math.max(0, hitOut.t - 0.06); wall = true; nx = -b.vx * k; ny = 0; nz = -b.vz * k; }
      if (rayVeh(x0, y0, z0, b.vx * k, b.vy * k, b.vz * k, max + 0.1)) { max = Math.max(0, vehOut.t - 0.06); wall = true; nx = vehOut.nx; ny = vehOut.ny; nz = vehOut.nz; }
      b.x = x0 + b.vx * k * max; b.y = y0 + b.vy * k * max; b.z = z0 + b.vz * k * max;
      if (segToPole(x0, y0, z0, b.x, b.y, b.z, T.x, low, Math.max(low + 0.1, top), T.z) < 0.4) {
        if (covered(T.x - b.vx, T.z - b.vz)) { popBall(b, 'bois', -b.vx * k, 0, -b.vz * k); continue; }
        const l = Math.hypot(b.vx, b.vz) || 1; _hurt.dmg = b.dmg; _hurt.dirX = b.vx / l; _hurt.dirZ = b.vz / l; _hurt.from = b.foe;
        const r = hurt(_hurt);
        if (r !== 'dodge') { popBall(b, 'foe', -b.vx * k, 0, -b.vz * k); continue; }
      }
      if (wall) { popBall(b, 'bois', nx, ny, nz); continue; }
      const gy = heightAt(b.x, b.z, b.y);
      if (b.y < gy + 0.08) { b.y = gy + 0.08; popBall(b, 'sol', 0, 1, 0); continue; }
      if (b.t > 3.2 || Math.hypot(b.x - arena.x, b.z - arena.z) > arena.radius + 40) b.on = false;
    }
  }

  // ---------------------------------------------------------------------------------------------- déplacements
  /** Avance vers (x, z) en contournant ; rend true à l'arrivée (< near m). */
  function go(f, x, z, dt, speed, near = 0.5) {
    const dx0 = x - f.pos.x, dz0 = z - f.pos.z, d0 = Math.hypot(dx0, dz0);
    f.moved = true;
    if (d0 < near) { f.wantSp = 0; f.moved = false; return true; }
    f.goT -= dt;
    if ((Math.hypot(x - f.gx, z - f.gz) > 1.2 && f.goT < 0.6) || f.goT <= 0 || f.pathI >= f.pathN) {
      if (pathBudget > 0) {
        pathBudget--; f.goT = 1.1 + rnd() * 0.5; f.gx = x; f.gz = z; f.pathI = 0;
        f.pathN = arena.grid.path(f.pos.x, f.pos.z, x, z, f.path);
        if (!f.pathN) { f.stuck += 0.5; return false; }
      } else if (f.pathI >= f.pathN) { f.wantSp = 0; return false; }
    }
    let wx = f.path[f.pathI * 2], wz = f.path[f.pathI * 2 + 1], dx = wx - f.pos.x, dz = wz - f.pos.z, d = Math.hypot(dx, dz);
    while (d < 0.45 && f.pathI < f.pathN - 1) { f.pathI++; wx = f.path[f.pathI * 2]; wz = f.path[f.pathI * 2 + 1]; dx = wx - f.pos.x; dz = wz - f.pos.z; d = Math.hypot(dx, dz); }
    if (d < 0.3) { f.pathI = f.pathN; if (d0 < near + 0.7) { f.wantSp = 0; return true; } return false; }
    f.wantSp = Math.min(speed, 1 + d0 * 2.2);
    // touché à découvert : il détale en zigzag
    const zig = f.scare > 0 && d0 > 2 ? 0.6 * Math.sin(now * 7 + f.id) : 0, zc = Math.cos(zig), zs = Math.sin(zig);
    advance(f, (dx * zc - dz * zs) / d, (dx * zs + dz * zc) / d, dt);
    f.yawTo = Math.atan2(-dx, -dz);
    return false;
  }
  /** Un pas dans une direction : écart entre eux, obstacles, véhicules, jamais hors des cases libres. */
  function advance(f, ux, uz, dt) {
    f.sp += (f.wantSp - f.sp) * Math.min(1, dt * 9);
    let sx = 0, sz = 0;
    for (const o of list) if (o !== f && o.kind !== 'fly') { const ex = f.pos.x - o.pos.x, ez = f.pos.z - o.pos.z, e = ex * ex + ez * ez, m = 1.1 * Math.max(f.scale, o.scale); if (e < m * m && e > 1e-4) { const l = Math.sqrt(e); sx += (ex / l) * (m - l); sz += (ez / l) * (m - l); } }
    step(f, f.pos.x + ux * f.sp * dt + sx * dt * 4, f.pos.z + uz * f.sp * dt + sz * dt * 4);
  }
  function step(f, x, z) {
    const r = f.kind === 'robot' ? 0.44 * f.scale : 0.32, G = arena.grid;
    const q = ctx.collision.resolveCircle(x, z, r, f.pos.y + 0.9); x = q.x; z = q.z;
    if (f.up && !T.roll && Math.abs(T.y - f.pos.y) < 1.6) { // jamais dans le joueur (sauf quand il roule : la charge passe au travers)
      const dx = x - T.x, dz = z - T.z, d = Math.hypot(dx, dz), m = 0.4 + r; if (d < m) { const k = d > 0.01 ? m / d : 0; x = T.x + (k ? dx * k : m); z = T.z + dz * k; }
    }
    const vs = ctx.vehicles?.list;
    if (vs) for (const v of vs) {
      if (!v.pos) continue; const dx = x - v.pos.x, dz = z - v.pos.z; if (dx * dx + dz * dz > 30 || Math.abs(v.pos.y - f.pos.y) > 3) continue;
      const c = Math.cos(v.yaw), s = Math.sin(v.yaw), lx = dx * c - dz * s, lz = dx * s + dz * c, ex = (v.spec?.width || 1.8) / 2 + r - Math.abs(lx), ez = (v.spec?.length || 4.2) / 2 + r - Math.abs(lz);
      if (ex <= 0 || ez <= 0) continue;
      const px = ex < ez ? Math.sign(lx || 1) * ex : 0, pz = ex < ez ? 0 : Math.sign(lz || 1) * ez; x += px * c + pz * s; z += -px * s + pz * c;
    }
    if (!G.free(x, z)) { // bord de zone, eau, arbre : on glisse le long
      if (G.free(x, f.pos.z)) z = f.pos.z; else if (G.free(f.pos.x, z)) x = f.pos.x;
      else if (G.free(f.pos.x, f.pos.z)) { x = f.pos.x; z = f.pos.z; } else { const i = G.near(f.pos.x, f.pos.z, 10); if (i >= 0) { x += (G.wx(i) - x) * 0.2; z += (G.wz(i) - z) * 0.2; } }
    }
    f.pos.x = x; f.pos.z = z; f.pos.y += (heightAt(x, z, f.pos.y + 0.6) - f.pos.y) * 0.5;
  }
  /** Bloqué : on refait le chemin après 1 s, on le replace hors champ après FAIR.stuck s. */
  function watchStuck(f, dt) {
    f.chkT += dt; if (f.chkT < 1) return;
    const d = Math.hypot(f.pos.x - f.chkX, f.pos.z - f.chkZ); f.chkT = 0; f.chkX = f.pos.x; f.chkZ = f.pos.z;
    if (!f.moved || d > 0.45) { f.stuck = Math.max(0, f.stuck - 1); return; }
    f.stuck++; f.goT = 0; if (f.role === 'sourdine' && f.state === 'move') chooseCover(f);
    if (f.stuck < FAIR.stuck) return;
    if (api._debug.stuck) api._debug.stuck.push([f.role, f.state, +f.pos.x.toFixed(2), +f.pos.z.toFixed(2), arena.grid.free(f.pos.x, f.pos.z), f.pathN, f.pathI, +f.gx.toFixed(1), +f.gz.toFixed(1), +f.wantSp.toFixed(2), +f.sp.toFixed(2)]);
    let best = null, bs = -1e9;
    for (const s of arena.spots) { const e = Math.hypot(s.x - T.x, s.z - T.z), v = (inView(s.x, s.y + 1, s.z) ? 0 : 20) - Math.abs(e - 15); if (v > bs) { bs = v; best = s; } }
    if (best) { if (f.seen) fx.stars?.(f.pos.x, f.pos.y + 1, f.pos.z); f.pos.x = best.x; f.pos.y = best.y; f.pos.z = best.z; f.stuck = 0; f.pathN = 0; f.pop = 0; if (f.role === 'sourdine') chooseCover(f); f.unstuck = (f.unstuck || 0) + 1; }
  }
  const setState = (f, s) => { f.state = s; f.t = 0; };
  const face = (f, dt, rate = 9, x = T.x, z = T.z) => { f.yawTo = Math.atan2(-(x - f.pos.x), -(z - f.pos.z)); f.turn = rate; };
  const dist = (f) => Math.hypot(T.x - f.pos.x, T.z - f.pos.z);

  // ---------------------------------------------------------------------------------------------- attaques
  /** Demande le droit d'attaquer ; si oui, annonce (lumière + son). */
  function beginWarn(f, base) {
    if (!mayAttack({ off: f.seen ? 0 : f.off, grace: FAIR.offscreenGrace, hushed: hushT > 0, safe: T.safe, visibleAttackers: f.seen ? 0 : visAttackers })) return false;
    f.warnFor = warnTime(base, FAIR.minWarn, f.seen ? 0 : f.off, scene.ease);
    if (!tokens.take(f.id, now, f.warnFor + 3)) return false;
    setState(f, 'aim'); f.warn = 0.001;
    play('foe_warn', f, { pitch: f.role === 'pantoufle' ? 0.8 : f.kind === 'fly' ? 1.3 : 1 });
    if (f.role !== 'cornet') say(f, 'warn', 'angry');
    return true;
  }
  function endAttack(f) { tokens.free(f.id); f.warn = 0; const e = f.def.shot?.every || [2, 3]; f.cool = between(e) * (scene.ease ? 1.1 : 1); }
  /** L'annonce est finie et le tireur est visible (ou hors champ depuis assez longtemps) : s'il vient de sortir de l'image, il attend. */
  const ripe = (f) => f.t >= f.warnFor && (f.seen || f.off >= FAIR.offscreenGrace);
  const lead = () => 0.4 + rnd() * 0.6; // part d'anticipation : courir ne suffit pas toujours, changer de direction si
  /** Premier tir à côté, aveuglé au hasard, sinon droit au but (avec une petite erreur). */
  function missFor(f) {
    if (f.blindT > 0) return (rnd() < 0.5 ? -1 : 1) * (2.4 + rnd() * 2);
    if (FAIR.firstMiss && f.shots === 0) return f.side * 1.5;
    return (rnd() - 0.5) * (scene.ease ? 1.15 : 0.7);
  }

  // ---------------------------------------------------------------------------------------------- Sourdine
  function chooseCover(f) {
    f.cover = pickCover(arena.covers, f.pos, T, f.def.range, (i) => { for (const o of list) if (o !== f && o.up && o.cover === i) return true; return i === f.last; }, (x, z) => arena.grid.free(x, z), _cv, f.pops ? f.side : 0);
    f.last = f.cover; f.pops = 0; f.maxPops = scene.ease ? 1 : 1 + Math.floor(rnd() * 2.4); f.side = -f.side;
    if (f.cover < 0) { // pas d'abri : une place dégagée, à bonne distance, d'où l'on voit
      const G = arena.grid; f.ox = f.pos.x; f.oz = f.pos.z;
      for (let k = 0; k < 12; k++) { const a = Math.atan2(f.pos.z - T.z, f.pos.x - T.x) + (rnd() - 0.5) * 2.2, r = f.def.range[0] + 1.5 + rnd() * 5, x = T.x + Math.cos(a) * r, z = T.z + Math.sin(a) * r; if (G.free(x, z)) { f.ox = x; f.oz = z; break; } }
    }
    setState(f, 'move');
  }
  function sourdine(f, dt) {
    const d = dist(f);
    if (f.cool > 0) f.cool -= dt;
    if (f.scare > 0) f.scare -= dt;
    if (f.state === 'enter') { if (hopIn(f, dt)) { f.t = 0; return; } face(f, dt); if (f.t > 0.35) chooseCover(f); return; }
    if (f.state === 'move') {
      const c = f.cover >= 0 ? arena.covers[f.cover] : null;
      let gx = f.ox, gz = f.oz; if (c) { behindCover(c, T.x, T.z, _cv); gx = _cv.x; gz = _cv.z; }
      if (go(f, gx, gz, dt, f.def.speed + (f.scare > 0 ? 2.4 : d < 7 ? 1.8 : 0), 0.45)) { setState(f, 'cover'); f.hide = 0.35 + rnd() * 0.9; f.moved = false; return; }
      if (f.t > 9 || (c && !arena.grid.free(gx, gz))) { chooseCover(f); return; }
      // en terrain découvert, il ne reste pas les bras croisés
      if (f.cool <= 0 && f.t > 1.2 && d > 5 && d < f.def.range[1] && sees(f.pos.x, muzzleY(f), f.pos.z)) beginWarn(f, f.def.shot.warn);
      return;
    }
    if (f.state === 'cover') {
      face(f, dt, 7); f.moved = false; f.wantSp = 0;
      const c = f.cover >= 0 ? arena.covers[f.cover] : null;
      if (f.t < f.hide) return;
      // débordé (joueur trop près ou passé sur le côté), ou resté assez longtemps : il change d'abri, par l'autre flanc
      let out = d < 5.5 || f.pops >= f.maxPops || d > f.def.range[1] * 1.3;
      if (c && !out) { behindCover(c, T.x, T.z, _cv); out = Math.hypot(_cv.x - f.pos.x, _cv.z - f.pos.z) > 1.7; }
      if (out && f.t > 0.3) { chooseCover(f); return; }
      if (f.cool > 0) return;
      f.losT -= dt; if (f.losT > 0) return; f.losT = 0.2;
      if (!sees(f.pos.x, muzzleY(f), f.pos.z)) { if (f.t > f.hide + 1.4) { f.pops = 9; f.cool = 0; } return; }
      if (beginWarn(f, f.def.shot.warn)) f.pops++;
      return;
    }
    if (f.state === 'aim') {
      face(f, dt, 10); f.moved = false; f.wantSp = 0; f.warn = Math.min(1, f.t / f.warnFor);
      if (ripe(f)) {
        f.burst = 0;
        if (sees(f.pos.x, muzzleY(f), f.pos.z)) { shoot(f, missFor(f), 0, lead()); if (!scene.ease && f.shots > 1 && rnd() < 0.45) f.burst = 1; } // caché entre-temps : il renonce
        setState(f, 'shoot'); f.warn = 0;
      }
      return;
    }
    if (f.state === 'shoot') { face(f, dt, 8); f.moved = false; if (f.burst && f.t > 0.26 && f.seen) { f.burst = 0; f.t = 0; shoot(f, missFor(f), 0, lead()); } if (f.t > 0.38) { endAttack(f); if (f.cover >= 0) { setState(f, 'cover'); f.hide = 0.6 + rnd() * 0.8; } else chooseCover(f); } }
  }

  // ---------------------------------------------------------------------------------------------- Pantoufle
  function pantoufle(f, dt) {
    const d = dist(f), B = f.def.bump, dx = (T.x - f.pos.x) / (d || 1), dz = (T.z - f.pos.z) / (d || 1);
    if (f.cool > 0) f.cool -= dt;
    if (f.state === 'enter') { if (hopIn(f, dt)) { f.t = 0; return; } face(f, dt); if (f.t > 0.35) { setState(f, 'move'); if (f.how === 'back') { f.cool = 0; f.how = ''; } } return; } // (dans le dos : il charge aussitôt)
    if (f.state === 'move') { // il arrive par le côté, puis tourne autour en attendant son tour
      const rush = f.cool <= 0 && hushT <= 0 && !T.safe && tokens.take(f.id, now, 4.5);
      if (rush) { setState(f, 'rush'); return; }
      const r = d > 11 ? 6 : 5.5, a = Math.atan2(f.pos.z - T.z, f.pos.x - T.x) + f.side * (d > 11 ? 0.75 : 0.6); // (angle qui avance : il encercle)
      let gx = T.x + Math.cos(a) * r, gz = T.z + Math.sin(a) * r;
      if (!arena.grid.free(gx, gz)) { const i = arena.grid.near(gx, gz, 5); if (i >= 0) { gx = arena.grid.wx(i); gz = arena.grid.wz(i); } else f.side = -f.side; }
      go(f, gx, gz, dt, d > 9 ? f.def.speed : 2.9, 0.6);
      if (f.t > 3) { f.t = 0; if (rnd() < 0.4) f.side = -f.side; if (rnd() < 0.5) say(f, 'taunt'); }
      return;
    }
    if (f.state === 'rush') {
      if (T.safe || hushT > 0 || f.t > 4.2) { endAttack(f); f.cool = 1; setState(f, 'move'); return; }
      const near = go(f, T.x, T.z, dt, f.def.speed, 1.7);
      if ((near || d < 1.9) && f.t > 0.1) { if (!beginWarn(f, B.warn)) { endAttack(f); f.cool = 0.7; setState(f, 'back'); } }
      return;
    }
    if (f.state === 'aim') { // oreiller levé, un temps d'arrêt : c'est le moment de rouler ou de tirer
      f.moved = false; f.wantSp = 0; f.warn = Math.min(1, f.t / f.warnFor);
      if (f.t < f.warnFor * 0.8) { face(f, dt, 9); f.dx = dx; f.dz = dz; }
      if (ripe(f)) { setState(f, 'bump'); f.got = false; f.warn = 0; play('foe_bump', f); }
      return;
    }
    if (f.state === 'bump') {
      const v = 7.5 * (1 - f.t / 0.42); f.moved = false;
      step(f, f.pos.x + f.dx * v * dt, f.pos.z + f.dz * v * dt);
      if (!f.got && d < B.reach && Math.abs(T.y - f.pos.y) < 1.2 && T.hy < 0.7) {
        _hurt.dmg = B.dmg; _hurt.dirX = f.dx; _hurt.dirZ = f.dz; _hurt.from = f; const r = hurt(_hurt);
        if (r === 'hit') f.got = true; else if (r === 'dodge') f.dodged = true;
      }
      if (f.t > 0.4) { endAttack(f); f.sneak = false; f.cool = B.cool * (0.8 + rnd() * 0.6); setState(f, f.got ? 'back' : 'dizzy'); if (!f.got) f.ch.knock({ dirX: f.dx, dirZ: f.dz, speed: 1.2 }); else say(f, 'taunt'); }
      return;
    }
    if (f.state === 'dizzy') { f.moved = false; f.wantSp = 0; if (f.t > 1.15) setState(f, 'back'); return; } // raté : il perd l'équilibre
    if (f.state === 'back') {
      let x = f.pos.x - dx * 5, z = f.pos.z - dz * 5; if (!arena.grid.free(x, z)) { const i = arena.grid.near(x, z, 5); if (i >= 0) { x = arena.grid.wx(i); z = arena.grid.wz(i); } }
      if (go(f, x, z, dt, f.def.speed * 0.9, 0.7) || f.t > 1.3) setState(f, 'move');
    }
  }

  // ---------------------------------------------------------------------------------------------- Cornet
  function cornet(f, dt) {
    const d = dist(f), S = f.def.shot;
    f.flap += dt * (f.state === 'aim' ? 34 : 21);
    if (f.cool > 0) f.cool -= dt;
    const gy = heightAt(f.pos.x, f.pos.z, T.y + 0.6), wantY = gy + between(f.def.fly, () => 0.5 + 0.5 * Math.sin(now * 0.7 + f.id)) - (f.state === 'aim' ? 0.4 : 0);
    f.ang += dt * f.side * (f.state === 'aim' ? 0 : 0.34);
    const r = f.def.range[0] + 3 + 2.5 * Math.sin(now * 0.4 + f.id * 2);
    let gx = T.x + Math.cos(f.ang) * r, gz = T.z + Math.sin(f.ang) * r;
    const ax = gx - arena.x, az = gz - arena.z, al = Math.hypot(ax, az), lim = arena.radius + 4; if (al > lim) { gx = arena.x + (ax / al) * lim; gz = arena.z + (az / al) * lim; f.side = -f.side; f.ang += f.side * 0.4; }
    const ex = gx - f.pos.x, ez = gz - f.pos.z, el = Math.hypot(ex, ez) || 1, sp = f.state === 'aim' ? 0.6 : Math.min(f.def.speed, el * 1.6), k = Math.min(1, dt * 2.6);
    f.vx += ((ex / el) * sp - f.vx) * k; f.vz += ((ez / el) * sp - f.vz) * k; f.vy += (clamp((wantY - f.pos.y) * 2.4, -7, 4) - f.vy) * Math.min(1, dt * 4);
    const nx = f.pos.x + f.vx * dt, nz = f.pos.z + f.vz * dt, q = ctx.collision.resolveCircle(nx, nz, 0.45, f.pos.y);
    if (q.hit) { f.side = -f.side; f.ang += f.side * dt * 3; }
    f.pos.x = q.x; f.pos.z = q.z; f.pos.y += f.vy * dt;
    face(f, dt, 6);
    if (f.state === 'enter') { if (f.pos.y < gy + 5) setState(f, 'move'); return; }
    if (f.state === 'move') {
      f.losT -= dt; if (f.cool > 0 || f.losT > 0 || d > f.def.range[1] + 3) return; f.losT = 0.2;
      if (sees(f.pos.x, f.pos.y, f.pos.z)) beginWarn(f, S.warn);
      return;
    }
    if (f.state === 'aim') { f.warn = Math.min(1, f.t / f.warnFor); if (ripe(f)) { if (sees(f.pos.x, f.pos.y, f.pos.z)) { shoot(f, missFor(f), 0, lead()); f.vx += Math.sin(f.yaw) * 5; f.vz += Math.cos(f.yaw) * 5; f.vy += 1.5; } endAttack(f); setState(f, 'move'); } }
  }

  // ---------------------------------------------------------------------------------------------- Métronomes
  function land(f, dt) { // entrée : il tombe du ciel
    f.vy -= 26 * dt; f.hy += f.vy * dt;
    if (f.hy > 0) return false;
    f.hy = 0; f.vy = 0; const big = f.role === 'grand';
    ctx.player?.camera?.shake?.(big ? 1 : 0.35); play('metro_wave', f, { pitch: big ? 0.6 : 1 }); fx.ring?.(f.pos.x, f.pos.y + 0.05, f.pos.z, big ? 6 : 3, '#ffb060'); f.squash = 0.4;
    if (big) { // la place entière accuse le coup : poussière en couronne, endormis qui sautent dans leur sommeil
      fx.ring?.(f.pos.x, f.pos.y + 0.05, f.pos.z, 11, '#fff1d0', 1.1); for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; fx.puff?.(f.pos.x + Math.cos(a) * 2.6, f.pos.y + 0.2, f.pos.z + Math.sin(a) * 2.6, 3); }
      jolt(); f.hatV = 3.4; emit('arms:rumble', { ms: 260, strong: 1 });
    }
    return true;
  }
  function tick(f, period) { const n = Math.floor(now / period); if (n !== f.tick) { f.tick = n; play('metro_tick', f, { volume: f.role === 'grand' ? 0.9 : 0.5, pitch: n % 2 ? 1 : 1.2 }); } }
  function metronome(f, dt) {
    const d = dist(f), S = f.def.shot;
    if (f.state === 'enter') { if (land(f, dt)) setState(f, 'move'); return; }
    if (f.cool > 0) f.cool -= dt;
    tick(f, 0.5); f.pend = Math.sin((now / 0.5) * Math.PI) * 0.42;
    f.hatch += ((f.state === 'vent' ? 1 : 0) - f.hatch) * Math.min(1, dt * (f.state === 'vent' ? 12 : 9)); f.tilt += ((f.state === 'vent' ? 0.3 : 0) - f.tilt) * Math.min(1, dt * 8);
    if (f.state === 'move') {
      if (d > f.def.range[0] + 3) go(f, T.x, T.z, dt, f.def.speed, 6); else { f.moved = false; f.wantSp = 0; f.sp *= 0.8; face(f, dt, 2.6); }
      f.losT -= dt; if (f.cool > 0 || f.losT > 0 || d > f.def.range[1]) return; f.losT = 0.2;
      if (sees(f.pos.x, muzzleY(f), f.pos.z)) beginWarn(f, S.warn);
      return;
    }
    if (f.state === 'aim') {
      f.moved = false; f.sp = 0; face(f, dt, 5); f.warn = Math.min(1, f.t / f.warnFor);
      if (ripe(f)) { const m = missFor(f); shoot(f, m, 0, 0.6, ROBOT.horn.x * f.side); f.warn = 0; setState(f, 'shoot'); f.got = false; }
      return;
    }
    if (f.state === 'shoot') { face(f, dt, 5); if (!f.got && f.t > 0.28) { f.got = true; if (f.seen) shoot(f, missFor(f), 0, 0.2, -ROBOT.horn.x * f.side); } if (f.t > 0.55) { endAttack(f); setState(f, 'vent'); play('metro_open', f); } return; }
    if (f.state === 'vent') { f.moved = false; f.sp = 0; if (f.t > f.def.vent + f.shut) { f.shut = 0; setState(f, 'move'); } } // volet ouvert, il souffle, sans tourner
  }
  const jolt = () => { for (const o of list) if (!o.up && o.kind === 'human' && o.t > 1.2) o.squash = 0.35; };
  /** Gibus : un petit ressort le fait sauter quand on ne s'y attend pas. */
  function hatStep(f, dt) { if (f.hat > 0 || f.hatV !== 0) { f.hatV -= 9.5 * dt; f.hat += f.hatV * dt; f.hatR += dt * (f.up ? 9 : 7); if (f.hat <= 0) { f.hat = 0; f.hatV = 0; f.hatR = 0; } } }
  function grand(f, dt) {
    const c = f.clock, d = dist(f), W = f.def.wave;
    hatStep(f, dt);
    if (f.state === 'enter') { // trois « tic » énormes, l'ombre grandit… puis il tombe
      if (f.intro > 0) {
        const a = Math.ceil(f.intro / INTRO_BEAT); f.intro -= dt; const b = Math.ceil(Math.max(0, f.intro) / INTRO_BEAT);
        if (a !== b && b >= 1) { const n = 4 - b; play('metro_tick', f, { volume: 1, pitch: 0.75 - n * 0.06 }); play('metro_wave', f, { volume: 0.25 + n * 0.12, pitch: 0.8 }); ctx.player?.camera?.shake?.(0.12 + n * 0.1); fx.ring?.(f.pos.x, f.pos.y + 0.05, f.pos.z, 2 + n, '#ffb060', 0.6); jolt(); emit('arms:rumble', { ms: 60, strong: 0.3 + n * 0.2 }); }
        if (f.intro <= 0) { f.vy = -13; play('boss_fall', f); }
        return;
      }
      if (land(f, dt)) { setState(f, 'rest'); boss.phase = 'salute'; f.party = 0; emit('arms:boss', { phase: 'land' }); }
      return;
    }
    if (f.state === 'rest') { // il se cambre, salue la salle, puis bat la mesure
      face(f, dt, 4); const k = f.t < 0.55 ? -0.2 : f.t < 1.5 ? 0.42 : 0; f.tilt += (k - f.tilt) * Math.min(1, dt * 8); f.pend *= 0.9;
      if (!f.party && f.t > 0.6) { f.party = 1; say(f, 'In', 'angry', true); play('metro_tick', f, { volume: 1, pitch: 0.7 }); }
      if (f.t > 2.1) { f.party = 0; setState(f, 'move'); } return;
    }
    if (hushT > 0 && c.phase === 'attack' && c.beat < 1) { face(f, dt, 2); f.pend *= 0.95; return; } // joueur sonné : il attend, bon prince
    const e = c.step(dt);
    boss.k = c.k; boss.open = c.open; boss.phase = c.phase; boss.beat = c.phase === 'attack' ? c.beat : -1; boss.rings = 0; for (const r of c.rings) boss.rings |= 1 << r; boss.left = c.open ? clamp(1 - c.t / (f.def.open + c.forced), 0, 1) : 0;
    if (e.beat >= 0) { play('metro_tick', f, { volume: 1, pitch: e.beat === 3 ? 1.5 : 1 }); f.side = -f.side; if (e.beat === 0 && c.windows) say(f, c.stage > 1 ? 'Last' : 'Beat', 'angry'); }
    const u = c.phase === 'attack' ? (c.t % c.beatSec) / c.beatSec : 0; f.pend = c.phase === 'attack' ? Math.cos(u * Math.PI) * 0.5 * f.side : c.open ? 0.62 + 0.05 * Math.sin(now * 40) : f.pend * 0.9;
    // saut annoncé, onde à l'atterrissage
    f.hy = c.hopIn > 0 ? 1.5 * 4 * (c.hopIn / c.hopLead) * (1 - c.hopIn / c.hopLead) : 0; f.warn = c.hopIn > 0 ? 1 - c.hopIn / c.hopLead : 0; f.state = c.hopIn > 0 ? 'aim' : 'move';
    if (e.hop) play('foe_warn', f, { pitch: 0.6 });
    if (e.ring) { wave(f); f.squash = 0.3; f.hatV = 2; jolt(); ctx.player?.camera?.shake?.(clamp(0.6 - d * 0.02, 0.15, 0.5)); play('metro_wave', f); }
    if (e.fan) { shoot(f, 0, 0, 0.3); shoot(f, 0, 0.22, 0.3); shoot(f, 0, -0.22, 0.3); }
    if (e.opened) { play('metro_open', f); if (c.windows === 1 || rnd() < 0.5) say(f, 'Open', 'worried', true); }
    if (c.open) { // essoufflé : la vapeur sort des deux pavillons
      if ((f.steam -= dt) <= 0) { f.steam = lo ? 0.24 : 0.13; f.side = -f.side; const s = f.scale, rx = Math.cos(f.yaw) * f.side, rz = -Math.sin(f.yaw) * f.side; fx.steam?.(f.pos.x + rx * 0.62 * s - Math.sin(f.yaw) * 0.45 * s, f.pos.y + 1.12 * s, f.pos.z + rz * 0.62 * s - Math.cos(f.yaw) * 0.45 * s, rx * 2.2, rz * 2.2); }
    }
    if (e.closed === 'cap') { f.hatV = 4.2; play('metro_open', f, { pitch: 0.7 }); f.squash = 0.4; fx.stars?.(f.pos.x, f.pos.y + 3.4, f.pos.z); fx.note?.(f.weak.x, f.weak.y, f.weak.z, f.weak.x, f.weak.y + 14, f.weak.z); }
    if (e.call) { say(f, 'Call', 'angry', true); const n = scene.help ? waves.add(scene.help) : 0; total = waves.total; if (n) emit('arms:wave', { i: ++waveNo, n, boss: true }); play('metro_wave', f, { pitch: 1.4 }); }
    f.hatch += ((c.open ? 1 : 0) - f.hatch) * Math.min(1, dt * (c.open ? 10 : 16)); f.tilt += ((c.open ? 0.4 : c.phase === 'call' ? -0.18 : 0) - f.tilt) * Math.min(1, dt * 7);
    if (c.phase === 'attack' || c.phase === 'call') { // il se tourne et avance en se dandinant, jamais pendant l'ouverture
      face(f, dt, 2.6);
      if (c.phase === 'attack' && d > 7 && f.hy === 0) {
        f.wantSp = f.def.speed * (1 + c.stage * 0.25); const ux = (T.x - f.pos.x) / d, uz = (T.z - f.pos.z) / d, nx = f.pos.x + ux * 1.5, nz = f.pos.z + uz * 1.5;
        if (Math.hypot(nx - arena.x, nz - arena.z) < arena.radius - 3) advance(f, ux, uz, dt); else f.sp = 0;
      } else f.sp *= 0.85;
    } else { f.sp = 0; if (c.phase === 'open') f.turn = 0; }
    f.moved = false;
  }
  function wave(f) { for (const r of rings) if (!r.on) { r.on = true; r.x = f.pos.x; r.y = f.pos.y; r.z = f.pos.z; r.r = 0.6; r.foe = f; return; } }
  function updateRings(dt) {
    const W = ROLES.grand.wave;
    for (const r of rings) {
      if (!r.on) continue;
      const r0 = r.r; r.r += W.speed * dt;
      const dx = T.x - r.x, dz = T.z - r.z, d = Math.hypot(dx, dz);
      if (Math.abs(T.y - r.y) < 3 + W.h) { const e = waveTouch(r0, r.r, d, T.hy, W.h, T.roll); if (e === 'hit') { _hurt.dmg = W.dmg; _hurt.dirX = dx / (d || 1); _hurt.dirZ = dz / (d || 1); _hurt.from = r.foe; hurt(_hurt); } else if (e) emit('arms:jumped', { how: e }); }
      if (r.r >= W.max) { r.on = false; r.gfx.hide(); continue; }
      r.gfx.set(r.x, r.z, r.r, Math.min(1, (W.max - r.r) / 6), heightAt, r.y + 0.6);
    }
  }

  // ---------------------------------------------------------------------------------------------- touché, pris, endormi
  function down(f, dirX = 0, dirZ = 0, quit = false) {
    if (!f.up) return;
    f.up = false; f.aplomb = quit ? f.aplomb : 0; upCount--; beaten++; tokens.free(f.id); f.warn = 0; f.cover = -1; f.netT = 0; f.blindT = quit ? 0 : f.blindT; f.noteT = quit ? 1.1 : 0.45;
    setState(f, quit ? 'giveup' : 'down');
    const l = Math.hypot(dirX, dirZ) || 1; f.dx = dirX / l; f.dz = dirZ / l;
    if (quit) { play('foe_giveup', f); say(f, 'giveup', 'worried', true); } else {
      play(f.kind === 'robot' ? 'metro_down' : 'foe_down', f, { pitch: f.kind === 'fly' ? 1.4 : 1 }); fx.stars?.(f.pos.x, f.pos.y + (f.kind === 'fly' ? 0.2 : 1.9 * f.scale), f.pos.z);
      if (f.ch) { f.ch.setAim?.(null); f.ch.knock({ dirX: f.dx, dirZ: f.dz, speed: 1.9 }); say(f, 'down', 'happy'); }
      if (f.kind === 'fly') { f.vx = f.dx * 3; f.vz = f.dz * 3; f.vy = 2.5; }
    }
    if (f.role === 'grand') { boss.k = 0; boss.open = false; boss.phase = 'down'; boss.beat = -1; boss.left = 0; f.hatV = 6.4; say(f, 'Down', 'happy', true); f.party = 0; for (const r of rings) { r.on = false; r.gfx.hide(); } total -= waves.drop(); /* les renforts en file ne viendront pas */ for (const o of list) if (o.up && o.role !== 'grand') o.flee = true; emit('arms:boss', { phase: 'down', x: f.pos.x, y: f.pos.y, z: f.pos.z }); }
    arena.setK?.(beaten / Math.max(1, total));
    if (left() === 0) for (const b of balls) if (b.on) popBall(b, 'bois', 0, 1, 0); // plus rien ne vole une fois le dernier couché
    emit('arms:foe', { kind: quit ? 'giveup' : 'down', role: f.role, left: left() });
  }
  function rest(f, dt) { // battu : titube, s'assied, ronfle ; puis « pop »
    f.moved = false; f.sp = 0; f.turn = 0; f.warn = 0;
    if (f.kind === 'human' && f.state === 'down' && f.t < 0.6) { const v = 2.6 * (1 - f.t / 0.6); step(f, f.pos.x + f.dx * v * dt, f.pos.z + f.dz * v * dt); }
    if (f.state === 'down' && f.t - dt < 0.72 && f.t >= 0.72 && f.kind === 'human') { f.squash = 0.35; fx.impact?.(f.pos.x, f.pos.y + 0.08, f.pos.z, 0, 1, 0, 'sol'); }
    if (f.kind === 'fly') { // vrille jusqu'au sol, petit rebond
      const gy = heightAt(f.pos.x, f.pos.z, f.pos.y) + 0.3; if (f.netAt) f.netAt.matrixWorld.setPosition(f.pos.x, f.pos.y - 0.35, f.pos.z);
      if (f.pos.y > gy || f.vy > 0) { f.vy -= 13 * dt; f.pos.y += f.vy * dt; const q = ctx.collision.resolveCircle(f.pos.x + f.vx * dt, f.pos.z + f.vz * dt, 0.35, f.pos.y); if (!ctx.world?.isWater?.(q.x, q.z)) { f.pos.x = q.x; f.pos.z = q.z; } f.yaw += dt * 9; f.roll = (f.roll || 0) + dt * 7; if (f.pos.y <= gy) { f.pos.y = gy; if (f.vy < -3.5) { f.vy *= -0.32; f.vx *= 0.4; f.vz *= 0.4; play('foe_bump', f, { volume: 0.5, pitch: 1.5 }); } else { f.vy = 0; f.vx = f.vz = 0; } } } else { f.pos.y = gy; f.roll = wrap(f.roll || 0) * 0.9; }
    }
    if (f.kind === 'robot') { f.hy = Math.max(0, f.hy - dt * 6); f.hatch *= 1 - Math.min(1, dt * 5); f.pend *= 1 - Math.min(1, dt * 1.1); f.tilt += (0.16 - f.tilt) * Math.min(1, dt * 3); f.sit = Math.min(1, (f.sit || 0) + dt * 1.6); }
    if (f.role === 'grand') { // ressort à bout : il rend tout, en gerbe, son gibus retombe de travers
      hatStep(f, dt); if (f.t > 0.5 && f.t < 3.4 && (f.party -= dt) <= 0) { f.party = lo ? 0.12 : 0.065; fx.fountain?.(f.pos.x, f.pos.y + 1.55 * f.scale - 0.5, f.pos.z); } }
    if (f.noteT > 0 && (f.noteT -= dt) <= 0) giveBack(f);
    if (f.state === 'down' && f.t > 1.5) { f.zT -= dt; if (f.zT <= 0) { f.zT = 1.15 + rnd() * 0.5; const h = f.kind === 'fly' ? 0.45 : f.kind === 'robot' ? 1.75 * f.scale : 1.05; fx.zzz?.(f.pos.x, f.pos.y + h, f.pos.z); if (rnd() < 0.3 && dist(f) < 25) play('foe_snore', f, { pitch: f.kind === 'fly' ? 1.7 : f.kind === 'robot' ? 0.6 : 1 }); } }
    if (f.t > (lo ? 11 : SLEEP_SEC) && f.role !== 'grand' && !f.gone) { f.gone = 0.001; fx.stars?.(f.pos.x, f.pos.y + 0.8, f.pos.z); }
    if (f.role === 'grand' && f.t > 1.6 && boss.on) { let o = false; for (const q of list) if (q.up && q.role === 'grand') o = true; if (!o) boss.on = false; }
    if (f.gone) f.gone += dt * 3.2;
  }
  /** Le bruit volé s'envole du bocal et rentre à la ville. */
  function giveBack(f) {
    const n = f.role === 'grand' ? 7 : f.role === 'metronome' ? 3 : 1;
    for (let i = 0; i < n; i++) fx.note?.(f.pos.x + (rnd() - 0.5) * 0.4 * n * 0.4, f.pos.y + (f.kind === 'robot' ? 1.4 * f.scale : 1), f.pos.z + (rnd() - 0.5) * 0.4 * n * 0.4, f.pos.x + (rnd() - 0.5) * 8, f.pos.y + 15 + rnd() * 5, f.pos.z + (rnd() - 0.5) * 8);
    play('sound_back', f, { pitch: 0.9 + 0.5 * (beaten / Math.max(1, total)) });
    if (left() === 0) { bow = 2.4; arena.burst?.(1); }
  }
  function hit(f, o) {
    if (!f || !f.up) return 'blocked';
    const dmg = +o.dmg || 0, weak = o.part === 'weak';
    if (f.role === 'grand') { const got = f.clock.hurt(dmg, weak); f.aplomb = f.clock.aplomb; boss.k = f.clock.k; f.hitT = 0; if (f.aplomb <= 0) { down(f, o.dirX, o.dirZ); return 'down'; } return o.part === 'shield' ? 'blocked' : weak && got > 0 ? 'weak' : got > dmg * 0.3 ? 'hit' : 'blocked'; }
    const shield = o.part === 'shield';
    f.aplomb -= shield ? dmg * (f.def.front || 0.25) : dmg; f.hitT = shield ? 0.12 : 0;
    if (f.aplomb <= 0) { down(f, o.dirX, o.dirZ); return 'down'; }
    if (f.ch) { // sursaut dans son repère ; à découvert, il file s'abriter
      const c = Math.cos(f.yaw), s = Math.sin(f.yaw); f.ch.flinch?.((o.dirX || 0) * c - (o.dirZ || 0) * s, (o.dirX || 0) * s + (o.dirZ || 0) * c, weak ? 1 : 0.7);
      if (f.role === 'sourdine' && f.netT <= 0 && f.blindT <= 0) {
        f.scare = 1.5;
        if (f.state === 'cover') f.pops = 9; // sa cachette est repérée : il en change
        else if (f.state === 'aim' && f.warn < 0.75) { endAttack(f); f.cool = Math.min(f.cool, 1.2); if (f.cover >= 0) { setState(f, 'cover'); f.hide = 0.5; f.pops = 9; } else chooseCover(f); } // interrompu : la contre-attaque paie
        else if (f.state === 'enter') chooseCover(f);
      }
      if (f.role === 'pantoufle' && f.state === 'rush' && !f.sneak && rnd() < 0.35) { tokens.free(f.id); f.cool = 0.8; setState(f, 'back'); }
    }
    if (scene.ease && f.ch && !f.sneak && f.aplomb <= f.max * BRAVE[f.role][f.brave] && f.netT <= 0 && f.blindT <= 0) vanish(f);
    if (HUMAN[f.role] && left() === 1 && f.aplomb <= f.max * (scene.ease ? 0.2 : FAIR.lastStand)) { down(f, o.dirX, o.dirZ, true); return 'down'; }
    return shield ? 'blocked' : weak ? 'weak' : 'hit';
  }
  function net(f) {
    if (!f || !f.up) return 0;
    const sec = HOLD[f.role] ?? 4;
    play('foe_net', f);
    if (f.role === 'cornet') { f.netAt ||= { matrixWorld: new THREE.Matrix4() }; f.netAt.matrixWorld.setPosition(f.pos.x, f.pos.y - 0.4, f.pos.z); fx.net?.(f.netAt, f.pos.x, f.pos.y - 0.4, f.pos.z, 0.6, 6); down(f, 0, 0); return 0; }
    if (f.role === 'grand') { if (!f.clock.force(ROLES.grand.open + sec * 0.5)) return 0; fx.net?.(null, f.pos.x, f.pos.y, f.pos.z, 3.1, sec + 1); play('metro_open', f); emit('arms:foe', { kind: 'net', role: f.role, left: left() }); return sec; }
    tokens.free(f.id); f.warn = 0; f.netT = sec; f.cover = -1;
    fx.net?.(f.ch ? f.ch.group : null, f.pos.x, f.pos.y, f.pos.z, f.kind === 'robot' ? 1.15 : 0.66, sec, f.kind === 'robot' ? 0 : 2.2 * f.ch.scale); // (à sa taille : il enveloppe le bonnet et tombe jusqu'aux chaussons)
    if (f.role === 'metronome') { f.shut = sec; setState(f, 'vent'); } else setState(f, 'net');
    say(f, 'net', 'surprised', rnd() < 0.6); emit('arms:foe', { kind: 'net', role: f.role, left: left() });
    return sec;
  }
  function paint(f, color) {
    if (!f || !f.up) return false;
    if (now - f.paintT > BLIND.blindWindow) f.paintN = 0;
    f.paintN++; if (f.paintN === 1) f.paintT = now;
    if (color) { _c.set(color); f.paintC[0] = _c.r; f.paintC[1] = _c.g; f.paintC[2] = _c.b; }
    if (f.paintN < BLIND.blindHits || f.blindT > 0) return f.blindT > 0;
    f.paintN = 0; if (f.role === 'grand') return false; f.stain = 1;
    f.blindT = BLIND.blindSec; tokens.free(f.id); f.warn = 0; play('splat', f); say(f, 'blind', 'surprised', true);
    if (f.kind === 'human' && f.netT <= 0) setState(f, 'blind');
    emit('arms:foe', { kind: 'blind', role: f.role, left: left() });
    return true;
  }

  function human2(f, dt) {
    if (f.netT > 0) { f.netT -= dt; f.moved = false; f.sp = 0; if (f.netT <= 0) { fx.stars?.(f.pos.x, f.pos.y + 1.2, f.pos.z); setState(f, 'move'); f.cool = 0.8; if (f.role === 'sourdine') chooseCover(f); } return; }
    if (f.blindT > 0) { // il s'essuie en tournant sur lui-même, et tire au hasard
      f.blindT -= dt; f.moved = false; f.wantSp = 0.8; f.ang += dt * (1.4 + Math.sin(now * 2 + f.id)); advance(f, Math.cos(f.ang), Math.sin(f.ang), dt); f.yawTo = f.ang; f.turn = 3;
      if (f.role === 'sourdine' && f.t > 1.3) { f.t = 0; f.shots++; shoot(f, missFor(f), 0, 0); }
      if (f.blindT <= 0) { setState(f, 'move'); if (f.role === 'sourdine') chooseCover(f); }
      return;
    }
    if (f.flee) { f.flee = false; down(f, 0, 0, true); return; } // le patron dort : ses renforts se rendent
    (f.role === 'sourdine' ? sourdine : pantoufle)(f, dt);
  }

  // ---------------------------------------------------------------------------------------------- image
  /** Pose du personnage selon l'état. */
  function animate(f, dt) {
    const ch = f.ch, st = f.state; let a = 'idle', aim = 0, pitch = 0, hold = 0, sp = f.sp;
    if (f.up && f.netT > 0) sp = 0; /* droit, bras le long du corps : tout tient dans le filet */ else if (st === 'blind') { a = 'wipe'; sp = 0; } else if (st === 'giveup') { a = 'surrender'; sp = 0; } else if (st === 'down') { a = f.t < 0.6 ? 'stumble' : 'snore'; sp = 0; } else if (st === 'dizzy') { a = 'stumble'; sp = 0; } else {
      const still = sp < 0.35;
      if (st === 'aim' || st === 'shoot' || st === 'bump') {
        a = 'aim'; aim = 1; sp = 0;
        if (f.role === 'pantoufle') pitch = st === 'aim' ? 0.2 + 0.95 * sm(f.warn * 2.2) : st === 'bump' ? 1.1 - 2 * sm(f.t / 0.16) : -0.3;
        else pitch = Math.atan2(chestY() - muzzleY(f), Math.max(1, dist(f)));
      } else if (st === 'cover' && f.cover >= 0) a = 'crouch';
      else if (hushT > 0 && still && st !== 'enter') a = 'clap'; // le joueur est sonné : ils se félicitent
      else a = still ? 'idle' : sp > 3.1 ? 'run' : 'walk';
    }
    f.pitch += (pitch - f.pitch) * Math.min(1, dt * 22); f.aimW += (aim - f.aimW) * Math.min(1, dt * 14);
    if (a !== 'stumble' || HAS.has(a) === false) { _st.anim = pose(a); _st.speed = sp; ch.setState(_st); }
    if (ch.setAim) { _aim.w = aim; _aim.pitch = f.pitch; _aim.hold = hold; _aim.two = f.role === 'pantoufle'; ch.setAim(_aim); }
    f.anim = a;
  }
  /** Matrice d'un accessoire modelé dans le repère de repos : os × inverse de repos. */
  const boneMat = (f, b, K) => _m.multiplyMatrices(f.ch.bones[b].matrixWorld, K);
  function eyesOf(f, dt) {
    f.blink -= dt; if (f.blink < -0.12) f.blink = 1.5 + rnd() * 3.5;
    f.hitT += dt;
    const w = !f.up && f.state === 'down' ? 0.09 : f.blindT > 0 ? 0.12 : f.hitT < 0.28 ? 1.45 : f.netT > 0 ? 1.35 : f.state === 'giveup' ? 1.25 : f.blink < 0 ? 0.1 : f.warn > 0 ? 0.72 : 1;
    f.eye += (w - f.eye) * Math.min(1, dt * 26);
    return f.eye;
  }
  /** Scène de victoire : ce voleur est-il entre la caméra et le joueur, ou collé à l'un des deux ? */
  function inShot(f, cp) {
    const dx = T.x - cp.x, dz = T.z - cp.z, L = dx * dx + dz * dz || 1, u = clamp(((f.pos.x - cp.x) * dx + (f.pos.z - cp.z) * dz) / L, 0, 1), ex = f.pos.x - cp.x - dx * u, ez = f.pos.z - cp.z - dz * u;
    return ex * ex + ez * ez < 1.3 * 1.3 * f.scale * f.scale;
  }
  const JAR_ON = [0.62, 1.45, 0.02], ORANGE = [1.7, 0.36, 0.02];
  function draw(f, dt) {
    const V = vis; f.squash = Math.max(0, (f.squash || 0) - dt);
    f.pop = Math.min(1, f.pop + dt * 4.5);
    // entre la caméra et le joueur : il s'efface au lieu de remplir l'image
    const cp = ctx.camera.position, cdx = cp.x - f.pos.x, cdy = cp.y - f.pos.y - f.hy - (f.kind === 'fly' ? 0 : 1.2 * f.scale), cdz = cp.z - f.pos.z, lim = f.kind === 'human' ? 1.35 : 0.9 * f.scale;
    f.clear += (((cdx * cdx + cdz * cdz < lim * lim && Math.abs(cdy) < 1.3 * f.scale) || (show && inShot(f, cp)) ? 0.001 : 1) - f.clear) * Math.min(1, dt * 14);
    const inS = f.pop < 1 ? sm(f.pop) * (1 + 0.25 * Math.sin(f.pop * Math.PI)) : 1, k = f.gone ? Math.max(0, 1 - f.gone) * (1 + 0.4 * Math.sin(Math.min(1, f.gone) * Math.PI)) : inS * f.clear;
    const sq = f.squash > 0 ? Math.sin((f.squash / 0.4) * Math.PI) * 0.16 : 0;
    if (f.turn && Number.isFinite(f.yawTo)) f.yaw += wrap(f.yawTo - f.yaw) * Math.min(1, dt * f.turn);
    else if (f.moved && Number.isFinite(f.yawTo)) f.yaw += wrap(f.yawTo - f.yaw) * Math.min(1, dt * 10);
    const eye = eyesOf(f, dt), pulse = 0.75 + 0.25 * Math.sin(now * 6 + f.id);
    const flash = f.hitT < 0.1 ? 1.6 : 1, jr = JAR_ON[0] * pulse * flash, jg = JAR_ON[1] * pulse * flash, jb = JAR_ON[2] * pulse * flash;
    f.weak.on = false;
    if (f.kind === 'human') {
      const G = f.ch.group, B = f.ch.bones, S = f.role === 'sourdine';
      if (f.state !== 'enter') f.hop = f.wait = 0;
      if (f.hop > 0) { const u = 1 - f.hop / HOP, crate = f.how === 'crate'; G.position.set(f.x0 + (f.pos.x - f.x0) * u, f.y0 + (f.pos.y - f.y0) * u + 4 * (crate ? 1.25 : 0.7) * u * (1 - u), f.z0 + (f.pos.z - f.z0) * u); }
      else G.position.set(f.pos.x, f.pos.y + (f.netT > 0 ? 0.16 * Math.abs(Math.sin(now * 8 + f.id)) : 0), f.pos.z); // pris au filet : il sautille dedans
      G.rotation.y = f.yaw; G.scale.set(k * (1 + sq), Math.max(0.001, k * (1 - sq * 1.3)), k * (1 + sq));
      animate(f, dt); f.ch.update(dt);
      if (f.body.painted !== f.ch.mesh) { f.body.painted = f.ch.mesh; repaint(f.ch, LOOKS[f.role].paint); } // (le maillage simplifié est créé plus tard, au loin)
      G.updateMatrixWorld(true);
      boneMat(f, BONE.HD, f.body.kHD); V.put(S ? 'headS' : 'headP', _m);
      if (f.blindT > 0) V.put('blot', _m, f.paintC[0], f.paintC[1], f.paintC[2]);
      else { _m2.makeScale(1, eye, 1).setPosition(0, 1.667, -0.103); _m2.premultiply(_m); V.put('eyes', _m2); }
      if (f.state === 'down' && f.t > 1.3) { const b = 0.5 + 0.5 * Math.sin(now * 2.5 + f.id), r = 0.035 + 0.075 * b; _p.set(0.03, 1.625, -0.12 - r * 0.8).applyMatrix4(_m); _m2.makeScale(r, r, r).setPosition(_p); V.put('bubble', _m2); }
      boneMat(f, BONE.CH, f.body.kCH); V.put('pack', _m);
      if (f.stain) { _m2.copy(STAIN).premultiply(_m); V.put('blot', _m2, f.paintC[0], f.paintC[1], f.paintC[2]); } // il garde la peinture sur lui, même endormi
      _p.set(JAR.x, JAR.y, JAR.z).applyMatrix4(_m); f.weak.x = _p.x; f.weak.y = _p.y; f.weak.z = _p.z; f.weak.r = JAR.r; f.weak.on = f.up;
      const lv = f.noteT > 0 || f.up ? 1 : 0.1; _m2.makeTranslation(JAR.x, JAR.y, JAR.z).premultiply(_m); V.put('jar', _m2, lv < 1 ? 0.16 : jr, lv < 1 ? 0.2 : jg, lv < 1 ? 0.24 : jb);
      if (!S) for (let i = 0; i < 2; i++) { boneMat(f, i ? BONE.FTR : BONE.FTL, i ? f.body.kFTR : f.body.kFTL); _m2.makeTranslation(i ? 0.09 : -0.09, 0, 0).premultiply(_m); V.put('slipper', _m2); }
      // outil en main : dirigé par la visée, sinon pendu au bras
      const H = B[BONE.HR].matrixWorld; _p.set(PALM[0], PALM[1], PALM[2]).applyMatrix4(H); H.decompose(_v, _q, _s);
      // au repos il pend à côté de la jambe, jamais au travers : écarté, incliné vers l'extérieur, l'oreiller sur sa tranche
      const lax = 1 - f.aimW, cy = Math.cos(f.yaw), sy = Math.sin(f.yaw), away = f.state === 'giveup' ? 0 : 0.03 * k * lax; _p.x += cy * away; _p.z -= sy * away;
      _e.set(-Math.PI / 2, 0, S ? 0 : Math.PI / 2, 'XYZ'); _q.multiply(_q2.setFromEuler(_e)); _e.order = 'YXZ'; _q.premultiply(_q2.setFromAxisAngle(_v.set(sy, 0, cy), S ? 0.3 : 0.24));
      if (f.aimW > 0.01) { _e.set(f.pitch, f.yaw, 0); _q.slerp(_q2.setFromEuler(_e), f.aimW); }
      if (f.state === 'giveup') { _q.set(0, 0, 0, 1); _s.setScalar(k); _m.compose(_p, _q, _s); V.put('flag', _m); } else if ((f.state === 'down' && S) || f.netT > 0 || f.blindT > 0) { /* endormi, pris au filet ou aveuglé : il a lâché son accessoire */ } else {
        _s.setScalar(k * (S ? 1 + 0.25 * f.warn * Math.abs(Math.sin(f.t * 30)) * 0.3 : 1)); _m.compose(_p, _q, _s); V.put(S ? 'horn' : 'pillow', _m);
        if (S && f.warn > 0) { _v.set(0, 0, -0.45).applyMatrix4(_m); const r = 0.03 + 0.12 * f.warn; _m2.makeScale(r, r, r).setPosition(_v); V.put('charge', _m2, ORANGE[0] * (0.6 + f.warn), ORANGE[1] * (0.6 + f.warn), ORANGE[2]); }
      }
      const top = f.state === 'cover' && f.cover >= 0 ? 0.8 : 1.36; f.chest.x = f.pos.x; f.chest.y = f.pos.y + (top - 0.16) * f.ch.scale; f.chest.z = f.pos.z; f.top = top * f.ch.scale;
      const sh = ctx.quality === 'high' && f.up && dist(f) < 24; f.ch.mesh.castShadow = sh; // vraie ombre de près et debout ; sinon une tache, dessinée en une fois pour tous
      if (!sh) blob(f.pos.x, f.pos.y, f.pos.z, 0.95 * k, f.up ? 1 : 1.25);
      if (f.warn > 0) sign(f, f.pos.y + 2.12 * f.ch.scale, 0.85); else if (f.up && f.pop > 0.6 && f.state !== 'giveup') fx.mark?.(f.pos.x, f.pos.y + (top < 1 ? 1.5 : 2.2) * f.ch.scale, f.pos.z, MARK);
    } else if (f.kind === 'fly') {
      const bob = f.up ? Math.sin(now * 5 + f.id) * 0.06 : 0; _e.set(f.up ? clamp(-f.vy * 0.05 + (T.y + 1.1 - f.pos.y) / Math.max(4, dist(f)), -0.6, 0.4) : 0, f.yaw, f.up ? clamp(f.side * 0.12, -0.3, 0.3) : (f.roll || 0) + (f.vy === 0 ? 0.9 : 0)); _q.setFromEuler(_e);
      const p = 1 + 0.12 * f.warn * Math.sin(f.t * 45), z = k * (f.hitT < 0.12 ? 1.2 : 1); _s.set(z * p * (1 + sq), z * p * (1 - sq), z); _p.set(f.pos.x, f.pos.y + bob, f.pos.z); _m.compose(_p, _q, _s); V.put('cornet', _m);
      const w = f.up ? Math.sin(f.flap) * 0.75 : 0.9; for (let i = 0; i < 2; i++) { _m2.makeRotationZ(i ? Math.PI - w : w).setPosition(i ? -0.13 : 0.13, 0.06, 0.08); _m2.premultiply(_m); V.put('wing', _m2); }
      _m2.makeScale(2.3, 2.3 * eye, 2.3).setPosition(0, 0.165, -0.17); _m2.premultiply(_m); V.put('eyes', _m2);
      if (f.warn > 0) { _v.set(0, 0, -0.42).applyMatrix4(_m); const r = 0.05 + 0.2 * f.warn; _m2.makeScale(r, r, r).setPosition(_v); V.put('charge', _m2, ORANGE[0] * (0.6 + f.warn), ORANGE[1] * (0.6 + f.warn), ORANGE[2]); sign(f, f.pos.y + 0.5, 0.7); }
      if (!f.up && f.t > 1.6) { const r = 0.06 + 0.09 * (0.5 + 0.5 * Math.sin(now * 2.8 + f.id)); _m2.makeScale(r, r, r).setPosition(f.pos.x, f.pos.y + 0.3 + r, f.pos.z); V.put('bubble', _m2); }
      f.chest.x = f.pos.x; f.chest.y = f.pos.y; f.chest.z = f.pos.z;
      blob(f.pos.x, heightAt(f.pos.x, f.pos.z, f.pos.y), f.pos.z, 0.8 * k, 1);
    } else {
      const R = f.robot, s = f.scale * k, sit = f.sit || 0, walk = Math.min(1, f.sp / 1.2); f.leg += dt * f.sp * 4.2 / f.scale;
      const wob = f.netT > 0 ? Math.sin(now * 38) * 0.03 : 0;
      R.group.position.set(f.pos.x, f.pos.y + f.hy, f.pos.z); R.group.rotation.set(0, f.yaw, 0); R.group.scale.set(s * (1 + sq), Math.max(0.001, s * (1 - sq * 1.2)), s * (1 + sq));
      R.tilt.position.y = 0.36 - 0.27 * sit; R.tilt.rotation.set(-f.tilt - (f.hitT < 0.12 ? 0.03 : 0), 0, Math.sin(f.leg) * 0.09 * walk + wob); // incliné vers l'avant (−Z) quand il s'ouvre
      if (R.hat) { const h = f.hat, off = f.up ? 0 : clamp((f.t - 0.9) * 2, 0, 1); R.hat.position.y = R.hatY + h - 0.05 * off; R.hat.rotation.set(0, 0, -0.1 - 0.34 * off + (h > 0 ? 0.35 * Math.sin(f.hatR * 1.3) : 0)); }
      R.hatch.rotation.x = R.faceTilt - f.hatch * 2.0; R.pend.rotation.set(R.faceTilt, 0, f.pend);
      for (let i = 0; i < 2; i++) R.legs[i].rotation.x = 1.45 * sit + Math.sin(f.leg + i * Math.PI) * 0.55 * walk + (f.hy > 0.05 ? (i ? 0.5 : -0.35) : 0);
      R.legs[0].position.y = R.legs[1].position.y = 0.38 - 0.27 * sit;
      R.core.visible = f.hatch > 0.12; const o = 0.7 + 0.6 * Math.abs(Math.sin(now * 9)), fl = f.hitT < 0.1 ? 2.2 : 1; R.coreMat.color.setRGB(0.62 * o * fl, 1.5 * o * fl, 0.02 * fl); R.core.scale.setScalar((0.9 + 0.12 * Math.sin(now * 9)) * (f.hitT < 0.1 ? 1.25 : 1));
      R.group.updateMatrixWorld(true);
      _m2.makeScale(2.9, 2.9 * eye, 2.9).setPosition(0, ROBOT.head.y, ROBOT.head.z - 0.055); _m2.premultiply(R.inner.matrixWorld); V.put('eyes', _m2);
      const open = f.up && f.hatch > 0.45; f.open = open;
      if (open) { const e = R.core.matrixWorld.elements; f.weak.x = e[12]; f.weak.y = e[13]; f.weak.z = e[14]; f.weak.r = ROBOT.core.r * f.scale * 1.1; f.weak.on = true; const cx = cp.x - e[12], cy = cp.y - e[13], cz = cp.z - e[14], cl = Math.hypot(cx, cy, cz) || 1, q = 0.3 * f.scale / cl; fx.target?.(e[12] + cx * q, e[13] + cy * q, e[14] + cz * q, 0.95 * f.scale, f.role === 'grand' ? boss.left : 1); } else if (f.role === 'metronome' && f.up) { _p.set(0, ROBOT.back.y, ROBOT.back.z).applyMatrix4(R.inner.matrixWorld); f.weak.x = _p.x; f.weak.y = _p.y; f.weak.z = _p.z; f.weak.r = ROBOT.back.r; f.weak.on = true; _m2.makeTranslation(0, ROBOT.back.y, ROBOT.back.z - 0.02).premultiply(R.inner.matrixWorld); V.put('jar', _m2, jr, jg, jb); }
      if (f.warn > 0) { const horns = f.role === 'metronome'; if (horns) for (let i = -1; i <= 1; i += 2) { _v.set(ROBOT.horn.x * i, ROBOT.horn.y, ROBOT.horn.z).applyMatrix4(R.inner.matrixWorld); const r = (0.03 + 0.11 * f.warn) * f.scale; _m2.makeScale(r, r, r).setPosition(_v); V.put('charge', _m2, ORANGE[0] * (0.6 + f.warn), ORANGE[1] * (0.6 + f.warn), ORANGE[2]); } sign(f, f.pos.y + f.hy + (horns ? 2.05 : 2.42) * f.scale, horns ? 1 : 2); }
      if (!f.up && f.t > 1.4) { const r = (0.07 + 0.08 * (0.5 + 0.5 * Math.sin(now * 2.2))) * f.scale; _p.set(0.05, ROBOT.head.y - 0.1, ROBOT.head.z - 0.12).applyMatrix4(R.inner.matrixWorld); _m2.makeScale(r, r, r).setPosition(_p); V.put('bubble', _m2); }
      f.chest.x = f.pos.x; f.chest.y = f.pos.y + f.hy + 1.0 * f.scale; f.chest.z = f.pos.z;
      blob(f.pos.x, f.pos.y, f.pos.z, 1.35 * f.scale * k * (f.state === 'enter' ? (f.intro > 0 ? 0.2 + 0.45 * (1 - f.intro / INTRO) : clamp(1 - f.hy / 24, 0.65, 1)) : 1), 1);
    }
  }
  const blob = (x, y, z, s, a) => { _m2.makeScale(s, 1, s * a).setPosition(x, y + 0.035, z); vis.put('shadow', _m2); };
  function sign(f, y, s) { // « ! » qui bondit : l'attaque arrive
    const u = f.warn, b = s * (0.55 + 0.45 * Math.min(1, u * 5)) * (1 + 0.16 * Math.sin(now * 26)); _m2.makeScale(b, b, b).setPosition(f.pos.x, y + 0.06 * Math.sin(now * 26), f.pos.z); vis.put('bang', _m2, 1.7, 0.26 + 0.2 * (1 - u), 0.02);
  }
  function drawBalls() {
    for (const b of balls) {
      if (!b.on) continue;
      _v.set(b.vx, b.vy, b.vz).normalize(); _q.setFromUnitVectors(_p.set(0, 0, -1), _v); _e.set(0, 0, b.spin); _q2.setFromEuler(_e);
      const s = b.s * Math.min(1, 0.5 + b.t * 6); _s.set(s, s, s * Math.min(1, b.t * 5 + 0.1)); _p.set(b.x, b.y, b.z); _m.compose(_p, _q, _s); vis.put('trail', _m);
      _s.setScalar(s); _q.multiply(_q2); _m.compose(_p, _q, _s); vis.put('plug', _m, 1.35, 1.1, 0.8);
      blob(b.x, heightAt(b.x, b.z, b.y), b.z, 0.42 * s, 1);
    }
  }

  ctx.bus?.on?.('arms:finale', () => { show = on; });

  // ---------------------------------------------------------------------------------------------- façade
  const api = {
    list, boss,
    get remaining() { return left(); }, get total() { return total; }, get done() { return on && waves !== null && left() === 0; },
    prepare(sc) { ensure(); waiting.length = 0; const need = {}; for (const w of sc.w) for (const r in w) if (r !== 'at') need[r] = Math.min(live, Math.max(need[r] || 0, w[r])); for (const r in need) for (let i = pools[r].length; i < need[r]; i++) waiting.push(r); },
    begin(sc, ar) {
      api.clear(); ensure();
      scene = sc; arena = ar; waves = createWaves(sc.w, live); total = waves.total; beaten = 0; upCount = 0; on = true; spawnT = 0.15; hushT = 0; sayT = 1; waveNo = 0; lastSaid = false; backT = -9; bow = 0; show = false;
      tokens.max = sc.ease ? 1 : FAIR.shooters; arena.setK?.(0);
      api.prepare(sc);
    },
    update(dt) {
      if (waiting.length && !(dt <= 0)) { const r = waiting.pop(), f = fresh(r); if (f.ch) f.ch.group.visible = false; if (f.robot) f.robot.group.visible = false; pools[r].push(f); }
      if (!on || !arena) return;
      now += dt; pathBudget = 2; hushT = Math.max(0, hushT - dt); sayT -= dt;
      const p = opts.target ? opts.target() : null, pl = ctx.player;
      if (p) { T.x = p.x; T.y = p.y; T.z = p.z; T.eyeY = p.eyeY ?? 1.55; T.vx = p.vx || 0; T.vz = p.vz || 0; T.safe = !!p.safe; T.roll = !!(p.roll ?? pl?.rollSafe); } else if (pl?.pos) { T.x = pl.pos.x; T.y = pl.pos.y; T.z = pl.pos.z; T.eyeY = pl.eyeY ?? 1.55; T.safe = false; T.roll = !!pl.rollSafe; }
      const gy = heightAt(T.x, T.z, T.y + 0.3); T.hy = Math.max(0, T.y - gy);
      ctx.camera.updateMatrixWorld(); pv.multiplyMatrices(ctx.camera.projectionMatrix, ctx.camera.matrixWorldInverse);
      // vagues : une entrée tous les tiers de seconde
      if (spawnT > 0) spawnT -= dt;
      if (waves.advance(upCount) >= 0) { const w = waveInfo(); emit('arms:wave', { i: waveNo++, n: w.n, boss: w.boss }); spawnT = Math.max(spawnT, waveNo > 1 ? 0.9 : 0.15); }
      if (spawnT <= 0) { const r = waves.pull(upCount); if (r) { spawn(r); spawnT = 0.33; } }
      visAttackers = 0; for (const f of list) if (f.up && f.warn > 0 && f.seen) visAttackers++;
      if (!lastSaid && left() === 1 && total > 2 && now - backT > 4) for (const f of list) if (f.up && HUMAN[f.role] && f.state !== 'enter') { lastSaid = true; say(f, 'last', 'worried', true); }
      for (let i = list.length - 1; i >= 0; i--) {
        const f = list[i]; f.t += dt; f.turn = 0; f.moved = false; f.yawTo = NaN;
        f.seen = inView(f.chest.x, f.chest.y, f.chest.z); f.off = f.seen ? 0 : f.off + dt;
        if (!f.up) rest(f, dt);
        else {
          if (f.kind === 'human') human2(f, dt);
          else {
            if (f.netT > 0) f.netT -= dt; if (f.blindT > 0) f.blindT -= dt;
            if (f.flee) { f.flee = false; down(f, 0, 0); } else (f.role === 'cornet' ? cornet : f.role === 'grand' ? grand : metronome)(f, dt);
          }
          if (f.up && f.role !== 'grand') watchStuck(f, dt);
          if (!f.moved && f.sp > 0) f.sp *= Math.max(0, 1 - dt * 10);
          if (f.kind === 'fly' ? f.pos.y < arena.y - 20 : !Number.isFinite(f.pos.x)) { f.pos.x = arena.x; f.pos.z = arena.z; f.pos.y = arena.y; }
        }
        if (f.gone >= 1) { list.splice(i, 1); release(f); continue; }
        draw(f, dt); f.midY = f.chest.y; f.warnK = f.warn;
      }
      updateBalls(dt); updateRings(dt); drawBalls();
      if (bow > 0 && arena.horn) { const b0 = bow; bow -= dt; if (Math.floor(b0 * 6) !== Math.floor(bow * 6)) { const h = arena.horn; fx.note?.(h.x, h.y + 1.6, h.z, h.x + (rnd() - 0.5) * 14, h.y + 12 + rnd() * 8, h.z + (rnd() - 0.5) * 14); } }
      vis.flush(); speech.update(dt, ctx.camera);
    },
    raycast(ox, oy, oz, dx, dy, dz, max, out) {
      let best = max; out.foe = null; out.part = 'body';
      for (const f of list) {
        if (!f.up || f.pop < 0.5) continue;
        const ex = f.pos.x - ox, ez = f.pos.z - oz, al = ex * dx + ez * dz; if (al < -3 || ex * ex + ez * ez > (best + 4) * (best + 4)) continue;
        let t = -1, part = 'body';
        if (f.kind === 'fly') t = raySphere(ox, oy, oz, dx, dy, dz, f.pos.x, f.pos.y, f.pos.z, 0.42);
        else if (f.kind === 'human') t = rayPole(ox, oy, oz, dx, dy, dz, f.pos.x, f.pos.z, f.pos.y + 0.3, f.pos.y + f.top, 0.36);
        else {
          const s = f.scale, y = f.pos.y + f.hy; t = rayPole(ox, oy, oz, dx, dy, dz, f.pos.x, f.pos.z, y + 0.45 * s, y + 1.62 * s, 0.38 * s);
          if (t >= 0 && !f.open && dx * -Math.sin(f.yaw) + dz * -Math.cos(f.yaw) < 0.15) part = 'shield';
        }
        if (f.weak.on) { const w = raySphere(ox, oy, oz, dx, dy, dz, f.weak.x, f.weak.y, f.weak.z, f.weak.r); if (w >= 0 && (t < 0 || w < t + (f.open ? 0.5 * f.scale : 0.02))) { t = w; part = 'weak'; } }
        if (t >= 0 && t < best) { best = t; out.foe = f; out.part = part; }
      }
      out.t = best; return out.foe !== null;
    },
    hit, net, paint,
    /** Tireurs muets pendant `sec` (joueur sonné ou relevé) ; les boules en vol disparaissent. */
    hush(sec) { hushT = Math.max(hushT, sec); for (const b of balls) b.on = false; for (const r of rings) { r.on = false; r.gfx.hide(); } tokens.clear(); for (const f of list) if (f.up && f.warn > 0 && f.role !== 'grand') { f.warn = 0; f.cool = 1; setState(f, f.kind === 'human' && f.cover >= 0 ? 'cover' : 'move'); if (f.role === 'sourdine' && f.cover < 0) chooseCover(f); } },
    /** Sonde : endort tout le monde, vagues à venir comprises. */
    clearWave() { if (!waves) return; const n = waves.remaining(upCount) - upCount; waves.drop(); total -= n; for (const f of list) if (f.up) down(f, 0, 0); },
    clear() {
      for (const f of list) release(f); list.length = 0; waiting.length = 0; on = false; scene = null; waves = null; arena = null; upCount = beaten = total = 0; boss.on = boss.open = false; boss.k = 0; tokens.clear();
      for (const b of balls) b.on = false; for (const r of rings) { r.on = false; r.gfx.hide(); }
      speech?.clear();
      // tout est rendu : personnages, maillages instanciés, ondes et bulles (rien ne reste dans la scène en balade)
      for (const r in pools) { for (const f of pools[r]) { f.ch?.dispose(); f.robot?.dispose(); } pools[r].length = 0; }
      for (const r of rings) r.gfx.dispose(); rings.length = 0;
      vis?.dispose(); vis = null; bubblesRoot?.removeFromParent(); speech = null;
    },
    _debug: { balls, rings, tokens, T, get hush() { return hushT; }, get vis() { return vis; }, get waves() { return waves; }, spawn, down, get arena() { return arena; } },
  };
  const waveInfo = () => { const w = scene.w[Math.min(scene.w.length, waves.started) - 1] || {}; let n = 0; for (const r in w) if (r !== 'at') n += w[r]; return { n, boss: !!w.grand }; };
  return api;
}
