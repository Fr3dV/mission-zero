// Trafic — la rue discute : des passants s'arrêtent face à face, marchent côte à côte, téléphonent, bavardent en
// terrasse. Les textes viennent de shared/voices-script.js, les voix de audio/street.js (ctx.audio.street), les corps du
// module piétons (T.peds) et des terrasses (ctx.world._terraces.seated) : aucun personnage ajouté, sauf un serveur.
//
// Deux étages, volontairement séparés :
//   - la FIGURATION : quelques groupes en permanence autour du joueur, formés de préférence hors champ devant lui ; ils se
//     regardent, font des gestes, babillent très bas ;
//   - la PAROLE : une seule conversation distincte à la fois, donnée au groupe le plus proche quand le silence prévu est
//     écoulé (nextGap). Une réaction au joueur (voices.js) lui coupe la parole ; elle reprend ensuite la même phrase.
//
// Conduite des corps, sans toucher à pedestrians.js : un membre arrêté est en mode 4 (« badaud », tourné vers p.wx, p.wz) et
// c'est ce module qui rafraîchit p.watchT. Dès que p.mode n'est plus 4 (esquive, choc, fuite) ou que le module piétons a
// lui-même écrit p.watchT (accident à regarder), le groupe se disperse. Libération : resnap() par un mode 3 de durée nulle.
//
// Interface : T.chatter = { update(dt), after(dt), api } ; ctx.traffic.chatter = api { say(qui, texte, options), hush(sec),
//   stats, groups, talking }. T.look(piéton, secondes, pose) : le passant s'arrête et regarde le joueur (voices.js).
// Fonctions pures exportées (testées) : roleFits, castRoles, nextGap, sceneList.
import * as S from '../../../shared/voices-script.js';
import { createSpeech } from './speech.js';
import { createCharacter } from '../player/index.js';

// os du squelette (BONE de player/body.js) pilotés par-dessus l'animation : cou, tête, bras et avant-bras
const BONES = [3, 4, 5, 6, 8, 9], NB = BONES.length, HAND = 10;
const TALK_R = 17, KEEP_R = 34, NEAR_BUBBLE = 7.5, GROUP_R = 78, OVER_R = 38; // m
const NOREPEAT = 600, NOREPEAT_TEL = 1800;             // s sans redite ; les appels, moins nombreux, reviennent plus tard
const holdOf = (id) => (S.TALK_BY_ID[id]?.scene === 'telephone' ? NOREPEAT_TEL : NOREPEAT) * 1000;
const SPEED = 1.15;                                    // m/s : on marche plus lentement en parlant
const BYES = { jour: ['Allez, à plus tard !', 'Bonne journée !', 'À bientôt !', 'Bon, je file !', 'On s\'appelle !', 'Bises à tout le monde !', 'À la prochaine !', 'Allez, je me sauve !'],
  nuit: ['Bonne nuit !', 'Allez, au lit !', 'Bonne soirée !', 'À demain !', 'Rentre bien !'] };

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap = (a) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;

// ------------------------------------------------------------------------------------------------ règles pures
const NEXT = { enfant: ['enfant'], jeune: ['jeune', 'adulte'], adulte: ['adulte', 'jeune'], aine: ['aine'] };
/** Une personne { gender, age } peut-elle tenir ce rôle ? Même genre ; même tranche d'âge, ou voisine entre jeune et adulte. */
export function roleFits(voice, who) {
  const v = S.VOICE_BY_ID[voice];
  if (!v || v.gender !== who.gender) return false;
  const g = S.groupOf(who.age);
  if (v.group === 'adulte' && v.age >= 55 && who.age < 40) return false;     // les deux touristes ont la soixantaine
  return NEXT[v.group].includes(g) || (v.group === 'aine' && who.age >= 54) || (v.group === 'adulte' && g === 'aine' && who.age <= 66);
}
/** Distribue les rôles d'une conversation : { role: indice dans people } ou null. Rôle `staff` réservé à qui a staff: true. */
export function castRoles(talk, people) {
  const roles = Object.keys(talk.cast), out = {}, used = new Set();
  const fit = (i) => {
    if (i >= roles.length) return true;
    const r = roles[i];
    for (let k = 0; k < people.length; k++) {
      if (used.has(k) || !!people[k].staff !== (talk.staff === r) || !roleFits(talk.cast[r], people[k])) continue;
      used.add(k); out[r] = k;
      if (fit(i + 1)) return true;
      used.delete(k); delete out[r];
    }
    return false;
  };
  return roles.length <= people.length && fit(0) ? out : null;
}
/** Silence (s) entre deux conversations distinctes : court dans une rue de jour, long la nuit et sous la pluie. */
export function nextGap({ night, rain, still } = {}, rand = Math.random) {
  const base = 3.5 + rand() * 5;                       // une conversation dure 9 s en moyenne : un départ toutes les 13 à 18 s
  return base * (night ? 3.5 : 1) * (rain ? 2.2 : 1) * (still ? 1.6 : 1) + (night || rain ? 8 : 0);
}
/** Scènes où puiser pour un type de groupe, de la préférée à la plus générale. */
export function sceneList(kind) { return kind === 'phone' ? ['telephone'] : kind === 'seat' ? ['terrasse', 'trottoir'] : ['trottoir']; }

// ------------------------------------------------------------------------------------------------ module
export function createChatter(T, voices) {
  const { ctx, G } = T, { bus, store } = ctx, low = ctx.quality === 'low', mid = ctx.quality === 'medium';
  const MAXG = low ? 3 : mid ? 4 : 6, city = ctx.city?.id;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const stats = { groups: 0, talks: 0, lines: 0, solos: 0, cut: 0, resumed: 0, summoned: 0, dropped: {}, cuts: {}, last: '', gap: 0, ms: 0 };

  // --- mémoire : ordre des conversations (les gags se suivent) et date, gardés sur l'appareil d'une partie à l'autre
  let memory = S.createMemory(), heard = {};
  try { const m = JSON.parse(localStorage.getItem('mz.talks') || 'null'); if (m && Array.isArray(m.t)) { memory.talks = m.t.filter((id) => S.TALK_BY_ID[id]); memory.clips = (m.c || []).filter((id) => S.CLIP_BY_ID[id]); heard = m.h || {}; } } catch { /* stockage absent */ }
  function save() {
    const now = Date.now(); for (const k in heard) if (now - heard[k] > holdOf(k)) delete heard[k];
    try { localStorage.setItem('mz.talks', JSON.stringify({ t: memory.talks, c: memory.clips, h: heard })); } catch { /* idem */ }
  }
  const recent = (id) => heard[id] !== undefined && Date.now() - heard[id] < holdOf(id);
  const learn = (item) => { S.remember(memory, item); heard[item.id] = Date.now(); };

  // --- membres : places fixes, aucune création en cours de jeu
  const member = () => ({ who: null, p: null, seat: null, at: null, ch: null, gender: 'm', age: 30, staff: false, x: 0, z: 0, tx: 0, tz: 0, there: false, moved: false,
    base: new Float64Array(NB * 3), out: new Float64Array(NB * 3).fill(NaN), want: new Float64Array(NB * 3), arms: 0, armsTo: 0, head: 0, pose: '', beat: 0, phase: 0, nod: 0, yaw: 0 });
  const groups = [];
  for (let i = 0; i < MAXG + 2; i++) groups.push({ on: false, kind: '', state: '', n: 0, m: [member(), member(), member()], x: 0, z: 0, y: 0, life: 0, t: 0, spk: 0, turnT: 0, talked: 0, side: 1, sideT: 0, lx: 0, lz: 0, terr: null });
  const own = new WeakMap();                                                // piéton ou client -> groupe
  let scr = null, gapT = 4, scanT = 0.6, formT = 0, jumpT = 0, lastFx = NaN, lastFz = NaN, hx = 0, hz = -1, soloT = 6, saidAt = -99, hushT = 0, ambientT = 8, saveT = 0, dirty = false;
  let bubble = null, waiter = null, phone = null;                           // waiter : le serveur en service (un par genre au plus)
  const waiters = { m: null, f: null };
  const cool = { passe: 0, court: 0, bouscule: 0, ecoute: 0, pompiers: 0, plane: 0 };

  const street = () => ctx.audio?.street || null;
  const env = () => { const h = store?.timeOfDay, r = ctx.env?.rain ?? 0; return { hour: typeof h === 'number' ? h : 12, rain: r > 0.25 }; };
  const nowTags = () => S.whenTags(env());
  const camD = (x, y, z) => { const c = ctx.camera.position; return Math.hypot(x - c.x, y + 1.6 - c.y, z - c.z); };
  const near2 = (p) => (p.x - T.fx) ** 2 + (p.z - T.fz) ** 2;
  const free = (p) => p.active && p.mode === 0 && !p.jog && p.dodgeT <= 0 && !p.onRoad && !p.needSnap && p.stage !== 3 && p.stage !== 2 && p.stage !== 6 && !own.get(p);

  function anim(p, a, sp) { if (p.anim === a && Math.abs(p.animSpeed - sp) < 0.05) return; p.anim = a; p.animSpeed = sp; p.ch.setState({ anim: a, speed: sp }); }
  /** Prend un piéton en main : arrêté, tourné vers (wx, wz) ; watchT est rafraîchi à chaque image par hold(). */
  function hold(p, wx, wz) { p.mode = 4; p.watchT = 0.9; p.wx = wx; p.wz = wz; p.dodgeT = 0; }
  const held = (p) => p.active && p.mode === 4 && p.watchT <= 0.95;
  /** Rend un piéton à sa promenade ; s'il a été déplacé, il rejoint le trottoir ou la promenade la plus proche (resnap). */
  function release(p, moved) {
    if (!p.active || p.mode !== 4) return;
    if (moved) { p.mode = 3; p.fleeT = 0; p.cur = 0.01; p.fdx = -Math.sin(p.yaw); p.fdz = -Math.cos(p.yaw); p.idle = false; } else p.watchT = 0;
  }

  // ------------------------------------------------------------------ groupes
  function put(g, k, who, p, seat) {
    const m = g.m[k], ch = p ? p.ch : seat ? seat.ch : who.ch, L = ch.look || {};
    m.who = who; m.p = p || null; m.seat = seat || null; m.at = seat ? seat.seat : null; if (m.at) m.at.talk = true; m.ch = ch; m.gender = L.g ? 'f' : 'm'; m.age = L.age ?? 35; m.staff = !!who.staff;
    m.there = false; m.moved = false; m.arms = m.armsTo = m.head = 0; m.pose = ''; m.nod = 0; m.phase = Math.random() * 6; m.out.fill(NaN);
    own.set(who, g);
  }
  function drop(g, why) {
    if (!g.on) return;
    if (scr && scr.g === g) endTalk(why);
    for (let i = 0; i < g.n; i++) { const m = g.m[i]; if (m.p) { if (own.get(m.p) === g) own.delete(m.p); if (m.p.mode === 4) release(m.p, m.moved || g.kind === 'walk'); else if (g.kind === 'walk' && m.p.active) m.p.cur = m.p.speed; } else { own.delete(m.who); if (m.at) m.at.talk = false; } unbend(m); m.who = m.p = m.seat = m.ch = null; }
    if (phone && phone.userData.g === g) { phone.removeFromParent(); phone.userData.g = null; }
    if (waiter && waiter.g === g) { waiter.g = null; waiter.ch.group.visible = false; }
    stats.dropped[why] = (stats.dropped[why] || 0) + 1;
    g.on = false; g.n = 0; g.terr = null;
  }
  // conversations encore inédites, ici et maintenant (liste gardée 3 s) ; possible() compte celles que ces gens peuvent tenir
  const pools = { stand: { t: -9, list: [] }, phone: { t: -9, list: [] }, seat: { t: -9, list: [] } };
  function possible(kind, people) {
    const q = pools[kind]; let n = 0;
    if (T.now - q.t > 3) { q.t = T.now; q.list = S.talksFor({ city, now: nowTags(), scene: sceneList(kind) }).filter((t) => !recent(t.id) && (!t.after || memory.talks.includes(t.after))); }
    for (const t of q.list) if (Object.keys(t.cast).length <= people.length && castRoles(t, people) && ++n >= 12) break;
    return n;
  }
  const standable = (x, z, y) => !(ctx.collision && ctx.collision.test(x, z, 0.32, y + 1)) && !G.onCarriageway(x, z, 0, -1);
  const newborn = () => T.now - jumpT < 4;                                  // arrivée en ville : on peut poser les gens à l'image
  const hidden = (x, z, y) => newborn() || !T.inView(x, z, y + 1) || (x - T.fx) ** 2 + (z - T.fz) ** 2 > 62 * 62;

  const personOf = (p) => ({ gender: p.ch.look.g ? 'f' : 'm', age: p.ch.look.age });
  /** Forme un groupe autour d'un passant : ses voisins le rejoignent à pied ; à défaut, un passant hors champ est déplacé près de lui. */
  function form() {
    const slot = groups.find((g) => !g.on), peds = T.peds;
    if (!slot || !peds) return false;
    // le premier : entre 9 et 75 m, de préférence devant un joueur qui avance
    let a = null, best = -1;
    for (let i = 0; i < peds.length; i++) {
      const p = peds[i];
      if (!free(p) || !p.ch.look) continue;
      const dx = p.x - T.fx, dz = p.z - T.fz, d = Math.hypot(dx, dz);
      if (d < 7 || d > 72 || Math.abs(p.y - T.fy) > 3) continue;
      let tooNear = false;                                                  // pas deux groupes collés
      for (const g of groups) if (g.on && (g.x - p.x) ** 2 + (g.z - p.z) ** 2 < 12 * 12) { tooNear = true; break; }
      if (tooNear) continue;
      // en marche : sur le chemin du joueur (même rue), assez loin devant pour être en pleine discussion quand il arrive
      const ahead = T.vF > 0.8 ? (dx * hx + dz * hz) / d : 0.3, line = ahead > 0 ? Math.abs(dx * hz - dz * hx) : d;
      if (T.vF > 0.8 && (ahead < 0 ? d > 12 : line > 20 && d > 30)) continue;
      const s = Math.random() * 0.6 + ahead + (T.vF > 0.8 ? (line < 12 ? 1.2 : 0) : d < 30 ? 0.6 : 0.2) + (hidden(p.x, p.z, p.y) ? 0.25 : 0);
      if (s > best) { best = s; a = p; }
    }
    return a ? gather(slot, a, Math.random()) : false;
  }
  /** Le joueur avance et sa rue est déserte devant lui : deux passants invisibles y sont posés, au loin, déjà en discussion. */
  const line = (x, z) => { const dx = x - T.fx, dz = z - T.fz, n = Math.hypot(dx, dz) / 1.5; for (let i = 3; i < n; i++) if (ctx.collision && ctx.collision.test(T.fx + (dx * i) / n, T.fz + (dz * i) / n, 0.15, T.fy + 1.3)) return false; return true; };
  function summon() {
    const slot = groups.find((g) => !g.on), peds = T.peds; if (!slot) return false;
    let x = 0, z = 0, y = 0, ok = false;
    for (let i = 0; i < 6 && !ok; i++) { // même rue que le joueur (vue dégagée), à 63–70 m : la distance où naissent déjà les passants
      const d = rnd(63, 70), l = rnd(-9, 9); x = T.fx + hx * d - hz * l; z = T.fz + hz * d + hx * l; y = ctx.heightAt ? ctx.heightAt(x, z, T.fy + 2) : T.fy;
      ok = Math.abs(y - T.fy) < 6 && !ctx.world?.isWater?.(x, z) && !ctx.world?.inBuilding?.(x, z, 1) && standable(x, z, y) && standable(x + 0.8, z, y) && standable(x - 0.8, z, y) && line(x, z);
    }
    if (!ok) return false;
    for (const g of groups) if (g.on && (g.x - x) ** 2 + (g.z - z) ** 2 < 144) return false;
    let a = null, guide = null, gd = 50 * 50;
    for (const p of peds) {
      if (!p.active) continue;
      const d2 = (p.x - x) ** 2 + (p.z - z) ** 2; if (p.free === 1 && p.mode === 0 && d2 < gd) { gd = d2; guide = p; }
      if (free(p) && p.ch.look && near2(p) > 30 * 30 && hidden(p.x, p.z, p.y) && (!a || Math.random() < 0.3)) a = p;
    }
    if (!a) return false;
    // une fois libéré, il suivra la promenade du passant le plus proche de là, sinon le trottoir le plus proche
    if (guide) { a.free = 1; a.fi = guide.fi; a.fk = guide.fk; a.fdir = guide.fdir; a.fo = guide.fo; } else a.free = 0;
    a.x = x; a.z = z; a.y = a.gy = y; a.idle = false; a.stage = 0; stats.summoned++;
    const roll = Math.random(); hold(a, x + 1, z);
    a.mode = 0; // gather() le reprend aussitôt
    if (gather(slot, a, roll < 0.42 && roll >= 0.2 ? 0.6 : roll)) { slot.m[0].moved = true; return true; }
    a.mode = 3; a.fleeT = 0; a.cur = 0.01; a.fdx = hx; a.fdz = hz;            // personne à qui parler : il reprend sa promenade
    return false;
  }
  function gather(slot, a, roll) {
    const peds = T.peds, la = personOf(a);
    if (roll < 0.2 && possible('phone', [la])) { alone(slot, a); return true; }
    // les autres : voisins à moins de 10 m, ou passants invisibles du joueur
    const far = hidden(a.x, a.z, a.y); let b = null, bs = -1, c = null;
    for (let i = 0, tries = 0; i < peds.length && tries < 14; i++) {
      const p = peds[(i + a.idx * 7) % peds.length];
      if (p === a || !free(p) || !p.ch.look) continue;
      const d = Math.hypot(p.x - a.x, p.z - a.z), join = d < 10 && Math.abs(p.y - a.y) < 1, move = !join && far && near2(p) > 40 * 40 && hidden(p.x, p.z, p.y);
      if (!join && !move) continue;
      tries++;
      const n = possible('stand', [la, personOf(p)]); if (!n) continue;
      const s = n + (join ? 6 : 0) + Math.random() * 5;
      if (s > bs) { c = b; bs = s; b = p; } else if (!c) c = p;
    }
    if (roll < 0.84 || !c) c = null;                                        // petits groupes de trois : plus rares
    if (!b) { if (possible('phone', [la])) { alone(slot, a); return true; } return false; }
    const walk = roll < 0.42 && !a.idle && a.stage !== 5 && !c;
    slot.on = true; slot.kind = walk ? 'walk' : 'stand'; slot.n = c ? 3 : 2; slot.x = a.x; slot.z = a.z; slot.y = a.y;
    slot.life = rnd(45, 90); slot.t = 0; slot.state = 'join'; slot.spk = 0; slot.turnT = rnd(0.5, 2); slot.talked = 0; slot.lx = a.x; slot.lz = a.z; slot.side = Math.random() < 0.5 ? 1 : -1;
    put(slot, 0, a, a); put(slot, 1, b, b); if (c) put(slot, 2, c, c);
    if (walk) { slot.m[0].there = true; hold(b, a.x, a.z); const y = a.yaw, sx = Math.cos(y) * slot.side * 0.75, sz = -Math.sin(y) * slot.side * 0.75; bring(slot, 1, a.x + sx, a.z + sz, a); pace(a); return true; }
    // face à face (ou en triangle) : le premier ne bouge pas, le centre est à la distance r de lui dans la direction q
    const ang = Math.random() * 6.28, r = c ? 0.72 : 0.56; let ok = false;
    for (let t = 0; t < 8 && !ok; t++) {
      const q = ang + t * 0.785;
      slot.x = a.x + Math.cos(q) * r; slot.z = a.z + Math.sin(q) * r; ok = true;
      for (let k = 0; k < slot.n; k++) {
        const u = q + Math.PI + (k * Math.PI * 2) / slot.n, m = slot.m[k]; m.tx = slot.x + Math.cos(u) * r; m.tz = slot.z + Math.sin(u) * r;
        if (k && !standable(m.tx, m.tz, a.y)) ok = false;
      }
    }
    if (!ok) { drop(slot, 'place'); return false; }
    for (let k = 0; k < slot.n; k++) { const m = slot.m[k]; hold(m.p, slot.x, slot.z); if (k) bring(slot, k, m.tx, m.tz, a); else { m.there = true; anim(m.p, 'idle', 0); } }
    return true;
  }
  /** Fait venir le membre k en (x, z) : à pied s'il est proche ou visible, sinon il y est posé d'un coup (hors champ). */
  function bring(g, k, x, z, a) {
    const m = g.m[k], p = m.p; m.tx = x; m.tz = z;
    if (Math.hypot(p.x - x, p.z - z) > 10) {
      p.x = x; p.z = z; p.y = p.gy = a.gy; m.moved = true; m.there = g.kind !== 'walk'; p.idle = false; p.yOff = a.yOff;
      p.free = a.free; p.fi = a.fi; p.fdir = -a.fdir; p.fk = a.free === 1 ? Math.max(0, a.fk - a.fdir) : 0; p.h = a.h; p.side = a.side;
      p.yaw = Math.atan2(-(g.x - x), -(g.z - z)); anim(p, 'idle', 0);
    } else { m.moved = true; m.there = false; }
  }
  const pace = (p) => { p.cur = SPEED; if (p.anim === 'walk') { p.animSpeed = SPEED; p.ch.setState({ anim: 'walk', speed: SPEED }); } };
  function alone(g, p) {
    g.on = true; g.kind = 'phone'; g.n = 1; g.x = p.x; g.z = p.z; g.y = p.y; g.life = rnd(35, 60); g.t = 0; g.state = 'chat'; g.spk = 0; g.turnT = 1; g.talked = 0;
    put(g, 0, p, p); g.m[0].there = true;
    const a = p.yaw; hold(p, p.x - Math.sin(a) * 5, p.z - Math.cos(a) * 5); anim(p, 'idle', 0);
  }

  // ------------------------------------------------------------------ terrasses
  const seats = [];
  function seatGroups() {
    const list = ctx.world?._terraces?.seated;
    if (!list || low) return;
    let one = null, bd = 30 * 30, count = 0, cx = 0, cz = 0, nd = 24 * 24;
    for (const g of groups) if (g.on && g.kind === 'seat') { one = g; break; }
    seats.length = 0;
    for (let i = 0; i < list.length; i++) {
      const c = list[i]; if (!c.seat) continue;
      const d = (c.seat.x - T.fx) ** 2 + (c.seat.z - T.fz) ** 2;
      if (d < nd) { count++; cx += c.seat.x; cz += c.seat.z; }
      if (d < bd) seats.push(c);
    }
    const e = env(), k = count < 2 ? 0 : Math.min(1, 0.35 + count * 0.1) * (e.rain ? 0.4 : 1) * (T.night ? 0.6 : 1);
    street()?.murmur(count ? cx / count : 0, count ? cz / count : 0, k);
    if (one || seats.length < 2) return;
    // deux clients de la même table, sinon voisins à moins de 2,6 m ; avec un serveur une fois sur deux
    let a = null, b = null, best = 0;
    const g = groups.find((q) => !q.on); if (!g) return;
    const staffG = Math.random() < 0.5 ? 'f' : 'm';
    for (let i = 0; i < seats.length; i++) for (let j = 0; j < i; j++) {
      const p = seats[i], q = seats[j], d = Math.hypot(p.seat.x - q.seat.x, p.seat.z - q.seat.z);
      if (d > 2.6 || p.seat.t !== q.seat.t) continue;
      const n = possible('seat', [lookOf(p), lookOf(q)]), s = n ? Math.min(n, 10) + (d < 1 ? 8 : 0) + Math.random() * 3 : 0;
      if (s > best) { best = s; a = p; b = q; }
    }
    if (!a) return;
    g.on = true; g.kind = 'seat'; g.n = 2; g.state = 'chat'; g.life = rnd(60, 120); g.t = 0; g.spk = 0; g.turnT = 1; g.talked = 0; g.terr = a.seat.t;
    g.x = (a.seat.x + b.seat.x) / 2; g.z = (a.seat.z + b.seat.z) / 2; g.y = a.seat.y;
    put(g, 0, a, null, a); put(g, 1, b, null, b); g.m[0].there = g.m[1].there = true;
    serve(g, staffG, a.seat);
  }
  const lookOf = (c) => ({ gender: c.ch.look.g ? 'f' : 'm', age: c.ch.look.age });
  /** Un serveur (unique) vient se placer devant la table, seulement hors champ ou de loin. */
  function serve(g, gender, s) {
    const t = g.terr, x = g.x - t.nx * 1.25, z = g.z - t.nz * 1.25;
    if (!hidden(x, z, s.y) && near2({ x, z }) < 22 * 22) return;
    if (ctx.collision && ctx.collision.test(x, z, 0.25, s.y + 1.2)) return;
    if (waiter && waiter.g) return;
    waiter = waiters[gender];
    if (!waiter) {
      const ch = createCharacter(ctx, { name: 'serveur-' + gender, gender, age: 44, color: '#f4f2ec', shadow: false, weather: '', outfit: { top: 'shirt', bottom: 'pantalon', bag: 'none', hat: 'none', scarf: false, headphones: false }, attitude: 'relax' });
      ctx.scene.add(ch.group); waiter = waiters[gender] = { ch, g: null, staff: true };
    }
    waiter.g = g; waiter.ch.group.visible = true;
    waiter.ch.group.position.set(x, ctx.heightAt(x, z, s.y + 0.3) + t.off, z); waiter.ch.group.rotation.y = Math.atan2(-(g.x - x), -(g.z - z));
    waiter.ch.setState({ anim: 'idle', speed: 0 });
    put(g, 2, waiter, null, null); g.m[2].there = true; g.n = 3;
  }

  // ------------------------------------------------------------------ vie des groupes (à chaque image)
  const posOf = (m) => m.ch.group.position;
  function stepGroup(g, dt) {
    g.t += dt; g.life -= dt;
    const talking = scr && scr.g === g;
    // le groupe tient-il encore ?
    for (let i = 0; i < g.n; i++) {
      const m = g.m[i], p = m.p;
      if (m.seat) { if (m.seat.seat !== m.at || (g.terr && g.terr.gone)) { drop(g, 'chaise'); return; } continue; }
      if (!p) continue;
      const lead = g.kind === 'walk' && i === 0;
      if (!p.active || (lead ? p.mode !== 0 || p.dodgeT > 0 : !held(p))) { drop(g, !p.active ? 'parti' : p.mode === 1 ? 'chute' : p.dodgeT > 0 || p.mode === 0 ? 'voiture' : 'alerte'); return; }
    }
    const m0 = g.m[0];
    if (g.kind !== 'seat') { if (g.kind === 'walk' || g.kind === 'phone') { g.x = m0.p.x; g.z = m0.p.z; } g.y = m0.p.y; }
    const d2 = (g.x - T.fx) ** 2 + (g.z - T.fz) ** 2;
    if (d2 > GROUP_R * GROUP_R + 900) { drop(g, 'loin'); return; }
    if (g.kind === 'seat' && T.vF > 6 && d2 < 49 && ctx.player?.mode === 'vehicle') { drop(g, 'voiture'); return; } // on ne bavarde pas quand une voiture frôle la table
    if (g.kind === 'walk') walkStep(g, dt);
    else if (g.kind === 'stand' || g.kind === 'phone') for (let i = 0; i < g.n; i++) {
      const m = g.m[i], p = m.p;
      if (!m.there) {
        const dx = m.tx - p.x, dz = m.tz - p.z, d = Math.hypot(dx, dz), st = 1.5 * dt;
        if (d <= st + 0.05) { m.there = true; p.x = m.tx; p.z = m.tz; anim(p, 'idle', 0); }
        else { p.x += (dx / d) * st; p.z += (dz / d) * st; hold(p, m.tx + dx / d, m.tz + dz / d); anim(p, 'walk', 1.5); if (g.t > 12) { drop(g, 'bloqué'); return; } continue; }
      }
      // tourné vers celui qui parle, sinon vers le milieu du groupe
      const s = g.m[g.spk % g.n], o = g.n === 1 ? null : s === m ? g.m[(g.spk + 1) % g.n] : s;
      if (o && o.p) hold(p, g.n === 2 ? o.p.x : (g.x + o.p.x) / 2, g.n === 2 ? o.p.z : (g.z + o.p.z) / 2); else hold(p, p.wx, p.wz);
    }
    if (g.state === 'join') { let all = true; for (let i = 0; i < g.n; i++) all = all && g.m[i].there; if (all) { g.state = 'chat'; g.t = 0; } return; }
    if (g.state === 'bye') { if (g.t > 1.7) drop(g, 'au revoir'); return; }
    if (talking) return;
    if (g.life <= 0) { bye(g); return; }
    // figuration : tours de parole muets ou babillés
    if ((g.turnT -= dt) <= 0) {
      if (g.n > 1) g.spk = (g.spk + 1 + (g.n === 3 && Math.random() < 0.4 ? 1 : 0)) % g.n;
      const sec = rnd(1.2, 3), m = g.m[g.spk];
      g.turnT = sec + rnd(0.2, g.kind === 'phone' ? 2.6 : 0.9);
      gesture(m, Math.random() < 0.6 ? 'happy' : 'surprised', sec);
      const st = street(), pos = posOf(m);
      if (!low && st && d2 < 24 * 24 && !scr && gapT > 1.2 && Math.random() < 0.55 && voices.canSpeak() && T.vF < 6) st.babble({ x: pos.x, z: pos.z, sec, voice: st.voiceOf(m.who), gain: T.night ? 0.12 : 0.2 });
    }
  }
  function walkStep(g, dt) {
    const a = g.m[0].p, m = g.m[1], b = m.p;
    if (Math.abs(a.cur - SPEED) > 0.02 && a.stage !== 3) pace(a);
    let fx = -Math.sin(a.yaw), fz = -Math.cos(a.yaw);
    if ((g.sideT -= dt) <= 0) { // place libre à côté du premier ? sinon de l'autre côté, sinon un pas derrière
      g.sideT = 0.3; const at = (s) => standable(a.x - fz * s * 0.75, a.z + fx * s * 0.75, a.y);
      g.back = 0; if (!at(g.side)) { if (at(-g.side)) g.side = -g.side; else g.back = 0.85; }
    }
    const k = g.back ? 0.2 : 0.75, tx = a.x - fz * g.side * k - fx * g.back, tz = a.z + fx * g.side * k - fz * g.back;
    const dx = tx - b.x, dz = tz - b.z, d = Math.hypot(dx, dz), v = Math.min(m.there ? 2.1 : 1.9, d * 3), st = Math.min(d, v * dt);
    if (d > 1e-3) { b.x += (dx / d) * st; b.z += (dz / d) * st; }
    if (!m.there && d < 0.35) m.there = true;
    if (d > 6 || (!m.there && g.t > 12)) { drop(g, 'distancé'); return; }
    const moving = Math.hypot(a.x - g.lx, a.z - g.lz) / Math.max(dt, 1e-3) > 0.2 || !m.there; g.lx = a.x; g.lz = a.z;
    if (!m.there && d > 0.6) { fx = dx / d; fz = dz / d; }
    b.onRoad = a.onRoad; hold(b, b.x + fx * 4, b.z + fz * 4);
    if (moving) { g.stopT = 0; anim(b, 'walk', m.there ? SPEED : 1.8); } else if ((g.stopT = (g.stopT || 0) + dt) > 0.25) anim(b, 'idle', 0);
  }
  function bye(g) {
    if (g.kind === 'seat' || g.kind === 'phone' || g.kind === 'walk') { drop(g, 'fini'); return; }
    g.state = 'bye'; g.t = 0;
    for (let i = 0; i < g.n; i++) { g.m[i].pose = 'wave'; g.m[i].armsTo = 1; g.m[i].beat = 1.5; }
    if (g.talked && !scr && Math.random() < 0.6 && near2(g) < 14 * 14 && voices.canSpeak()) {
      const e = env(), list = BYES[S.whenTags(e)[0]], m = g.m[g.spk], text = list[(Math.random() * list.length) | 0];
      if (!recent('bye:' + text) && street()?.speak(m.who, text, { priority: 'talk', mood: 'happy', fallback: false })) heard['bye:' + text] = Date.now();
    }
  }

  // ------------------------------------------------------------------ la parole
  function peopleOf(g) { const l = []; for (let i = 0; i < g.n; i++) l.push(g.m[i]); return l; }
  /** Conversation à donner à ce groupe, ou null ; `scenes` impose le sujet (pompiers, course, plané, on nous écoute…). */
  function choose(g, scenes) {
    // en courant, on ne garde que ce qu'on aura le temps d'entendre : environ 58 m à portée de voix
    const people = peopleOf(g), max = T.vF > 3 ? 58 / T.vF : 99, accept = (t) => !recent(t.id) && S.talkSeconds(t) <= max && !!castRoles(t, people);
    for (const scene of scenes ? [scenes] : g.kind === 'seat' && Math.random() < 0.75 ? ['terrasse', 'trottoir'] : g.kind === 'seat' ? [['terrasse', 'trottoir']] : [sceneList(g.kind)]) {
      const t = S.pickTalk({ city, now: nowTags(), scene, accept }, memory);
      if (t) return t;
    }
    return null;
  }
  function startTalk(g, scenes) {
    const t = choose(g, scenes); if (!t) return false;
    const roles = castRoles(t, peopleOf(g)), st = street();
    // qui n'a encore jamais parlé prend la voix du rôle ; les autres gardent la leur
    for (const r in roles) { const m = g.m[roles[r]]; if (st && S.groupOf(m.age) === S.VOICE_BY_ID[t.cast[r]].group) st.adopt(m.who, t.cast[r]); }
    // deux personnes de même voix : la seconde en prend une autre, du même genre et d'âge voisin, le temps de l'échange
    const as = {}, taken = new Set();
    for (const r in roles) {
      const m = g.m[roles[r]]; let id = st ? st.voiceOf(m.who) : t.cast[r];
      if (taken.has(id)) { const o = S.VOICES.filter((v) => v.gender === m.gender && !taken.has(v.id)).sort((p, q) => Math.abs(p.age - m.age) - Math.abs(q.age - m.age))[0]; if (o) id = o.id; }
      taken.add(id); as[r] = id;
    }
    scr = { g, talk: t, as, turns: S.talkTurns(t), roles, i: 0, phase: 'gap', t: 0.05, h: null, tries: 0, began: false, voiced: 0, token: {} };
    g.life = Math.max(g.life, 25);
    return true;
  }
  function endTalk(why) {
    const s = scr; if (!s) return;
    scr = null; s.token = null;
    if (s.h) street()?.player.stop(s.h);
    for (let i = 0; i < s.g.n; i++) { s.g.m[i].armsTo = 0; s.g.m[i].pose = ''; }
    const e = env();
    if (why === 'fini') {
      s.g.talked++; dirty = true;
      if (s.g.kind !== 'seat' && s.g.talked >= 1 && Math.random() < 0.5) s.g.life = Math.min(s.g.life, rnd(1.5, 7));
      gapT = nextGap({ night: T.night, rain: e.rain, still: T.vF < 0.4 });
    } else { stats.cut++; stats.cuts[why] = (stats.cuts[why] || 0) + 1; gapT = Math.max(gapT, s.began ? 3 : 1); }
    stats.gap = gapT; s.g.turnT = rnd(0.6, 1.6);
  }
  function sayTurn(s) {
    const u = s.turns[s.i], m = s.g.m[s.roles[u.role]], st = street(), text = u.clip.text, token = s.token, pos = posOf(m);
    if (!voices.canSpeak() || voices.hushed(s.g.x, s.g.z)) { endTalk('silence'); return; }
    s.g.spk = s.roles[u.role];
    const est = S.clipSeconds(u.clip) * 1.12 + 0.25, d = camD(pos.x, pos.y, pos.z);
    const begin = (sec) => {
      if (s.token !== token) return;
      if (!s.began) { s.began = true; learn(s.talk); dirty = true; stats.talks++; stats.last = s.talk.id; bus.emit('street:talk', { id: s.talk.id, x: s.g.x, z: s.g.z, d, kind: s.g.kind }); }
      stats.lines++; gesture(m, u.clip.mood, sec);
    };
    const show = (sec, always) => { if (always || d < NEAR_BUBBLE) { if (!bubble) bubble = createSpeech(ctx, low ? 2 : 3); bubble.say(m.ch.group, text, u.clip.mood, always ? { mute: true, life: sec + 0.5 } : { mute: true, life: sec + 0.4, k: 0.72, alpha: 0.86 }); } };
    // sans voix d'appareil : bulle bien lisible et babil placé, à la même cadence
    const mimic = () => { const sec = Math.max(est, 1.6 + text.length * 0.035); begin(sec); show(sec, true); st?.babble({ x: pos.x, z: pos.z, sec: est, voice: s.as[u.role], mood: u.clip.mood }); s.phase = 'timer'; s.t = sec; };
    const next = () => { s.h = null; s.tries = 0; if (++s.i >= s.turns.length) { endTalk('fini'); return; } s.phase = 'gap'; s.t = s.turns[s.i].wait; };
    s.next = next;
    if (!st) { mimic(); return; }
    const state = st.player.state;
    if (state === 'muted') { endTalk('silence'); return; }
    if (state !== 'ok') { mimic(); return; }
    s.phase = 'say'; s.t = 9;
    let over = false;
    const h = st.speak(m.who, text, { voice: s.as[u.role], mood: u.clip.mood, priority: 'talk', fallback: false, gain: 1,
      onstart: () => { if (s.token === token) { s.voiced++; begin(est); show(est, false); } },
      onend: (why, spoken) => {
        over = true;
        if (s.token !== token) return;
        s.h = null;
        if (why === 'end') next();
        else if (why === 'preempted' || why === 'expired' || why === 'interrupted') { if (s.tries++ < 2) { stats.resumed++; s.phase = 'gap'; s.t = 1.4; } else endTalk('coupée'); }
        else if (!spoken && (why === 'timeout' || why === 'error' || why === 'locked')) mimic();
        else endTalk(why);
      } });
    if (h) { if (!over) s.h = h; } else if (!over && s.token === token) { if (d > st.player.range) endTalk('portée'); else if (s.tries++ > 5) endTalk('refus'); else { s.phase = 'gap'; s.t = 0.7; } }
  }
  function stepTalk(dt) {
    const s = scr; if (!s) return;
    s.t -= dt;
    const far = near2(s.g); if (far > (s.phase === 'say' ? 1.7 : 1) * KEEP_R * KEEP_R) { endTalk('loin'); return; } // on finit sa phrase
    if (s.phase === 'say') { if (s.t <= 0) endTalk('perdue'); return; }
    if (s.t > 0) return;
    if (s.phase === 'timer') s.next();
    else sayTurn(s);
  }

  /** Une réplique isolée dite par un passant (réactions, pluie, nuit). */
  function solo(scene, p, look) {
    if (!p || !p.ch?.look || !voices.canSpeak() || voices.hushed(p.x, p.z)) return false;
    const L = p.ch.look, c = S.pickClip(scene, { city, now: nowTags(), gender: L.g ? 'f' : 'm', age: L.age }, memory);
    if (!c || recent(c.id)) return false;
    const st = street(); if (st) { if (S.groupOf(L.age) === S.VOICE_BY_ID[c.voice].group) st.adopt(p, c.voice); st.speak(p, c.text, { mood: c.mood, priority: 'react' }); }
    if (!bubble) bubble = createSpeech(ctx, low ? 2 : 3);
    bubble.say(p.group, c.text, c.mood, { mute: true, life: S.clipSeconds(c) + 0.9 });
    learn(c); dirty = true; stats.solos++; saidAt = T.now; if (look) T.look(p, 2.2);
    bus.emit('street:solo', { id: c.id, scene, x: p.x, z: p.z });
    return true;
  }
  function nearestPed(r, any) {
    let best = null, bd = r * r;
    const list = T.peds; if (!list) return null;
    for (let i = 0; i < list.length; i++) { const p = list[i]; if (!p.active || (p.mode !== 0 && p.mode !== 4) || p.jog || (!any && !T.inView(p.x, p.z, p.y + 1.6)) || Math.abs(p.y - T.fy) > 2.5) continue; const d = near2(p); if (d < bd) { bd = d; best = p; } }
    return best;
  }

  T.look = (p, sec, pose) => { // s'arrête et regarde le joueur (réactions) ; ni en traversant, ni en groupe
    if (!p || !p.active || own.get(p)) return;
    if (p.mode === 4) { p.wx = T.fx; p.wz = T.fz; }
    else if (p.mode === 0 && !p.onRoad && p.stage !== 3 && !p.jog && p.dodgeT <= 0) { p.mode = 4; p.watchT = sec || 2; p.wx = T.fx; p.wz = T.fz; }
    else return;
    anim(p, pose === 'clap' || pose === 'point' ? pose : 'idle', 0);
  };

  // ------------------------------------------------------------------ décisions (4 fois par seconde)
  function scan(dt) {
    const pl = ctx.player, veh = pl?.mode === 'vehicle' ? pl.vehicle : null, foot = !!pl && !veh && !pl.gliding, speed = T.vF;
    for (const k in cool) if (cool[k] > 0) cool[k] -= dt;
    if (dirty && (saveT -= dt) <= 0) { saveT = 12; dirty = false; save(); }
    // figuration : assez de groupes pour la foule présente, moins la nuit et sous la pluie
    const e = env(); let n = 0, act = 0, road = foot && speed > 0.8 ? 0 : 9;     // road : groupes déjà devant le joueur
    for (const g of groups) {
      if (!g.on || g.kind === 'seat') continue;
      // groupe laissé derrière ou dans une autre rue : il se sépare dès qu'on ne le voit plus, un autre se formera devant
      const dx = g.x - T.fx, dz = g.z - T.fz, d = Math.hypot(dx, dz);
      if (d > 20 && dx * hx + dz * hz > d * 0.95) road++;
      if (speed > 0.8 && d > 34 && dx * hx + dz * hz < d * 0.75) { if (!T.inView(g.x, g.z, g.y + 1) && !(scr && scr.g === g)) drop(g, 'derrière'); } else n++;
    }
    for (const p of T.peds || []) if (p.active) act++;
    const want = Math.min(MAXG, Math.round(act * 0.115 * (e.rain ? 0.5 : 1)));
    if ((formT -= dt) <= 0) { formT = newborn() ? 0.25 : 0.9; if (n < want && !(road < 2 && summon())) form(); seatGroups(); }
    stats.groups = n;
    if (hushT > 0) { hushT -= dt; return; }
    if (scr || !voices.canSpeak() || ctx.audio?.street?.player.busy || T.now - Math.max(voices.lines(), saidAt) < 2.5) return;
    if (veh && speed > 3) return;                                            // en roulant, seules les réactions
    if (reactions(foot, speed, veh)) return;
    if ((ambientT -= dt) <= 0) { // la pluie et la nuit se commentent
      ambientT = rnd(35, 60); const p = nearestPed(12);
      if ((e.rain || T.night) && p && !own.get(p) && solo(e.rain ? 'pluie' : 'nuit', p)) { gapT = Math.max(gapT, 5); return; }
    }
    if ((gapT -= dt) > 0) return;
    // le groupe le plus proche, en favorisant ceux vers qui l'on marche ; il faut avoir le temps de l'entendre
    let best = null, bs = 1e9; const reach = TALK_R + 3 + Math.min(5, Math.max(0, -gapT));
    for (const g of groups) {
      if (!g.on || g.state !== 'chat') continue;
      const dx = g.x - T.fx, dz = g.z - T.fz, d = Math.hypot(dx, dz), to = speed > 0.8 && d > 0.1 ? (dx * hx + dz * hz) / d : 0;
      if (d > (to > 0.5 ? reach : to < -0.3 ? 5 : TALK_R) || Math.abs(g.y - T.fy) > 4) continue;
      const s = d - to * 4 + g.talked * 5 + Math.random() * 2;
      if (s < bs) { bs = s; best = g; }
    }
    if (best && startTalk(best)) return;
    if (best) gapT = 1.5;                                                   // sinon gapT reste négatif : la portée s'allonge avec l'attente
    if (!best && (soloT -= dt) <= 0) { soloT = rnd(2, 4); const p = nearestPed(18); if (p && free(p) && near2(p) > 16 && possible('phone', [personOf(p)])) { const g = groups.find((q) => !q.on); if (g) alone(g, p); } }
  }
  /** Ce que la rue remarque : course, plané, camion de pompiers, frôlement, curieux qui écoute. Rend true si quelqu'un parle. */
  function reactions(foot, speed, veh) {
    const pl = ctx.player, talkNear = (scene, r) => { for (const g of groups) if (g.on && g.state === 'chat' && g.n > 1 && near2(g) < r * r && startTalk(g, scene)) return true; return false; };
    if (pl?.gliding && cool.plane <= 0 && T.now - voices.lines() > 5) { cool.plane = 14; return talkNear('plane', 28) || solo('plane', nearestPed(30, true)); }
    const sv = T.ctx.traffic?.secours?.vehicle, fire = (v) => v && (v.siren === 'pompiers' || /pompier|fpt|epa|echelle/i.test(v.type || v.spec?.id || ''));
    const truck = fire(veh) ? veh : fire(sv) ? sv : null;
    if (truck && cool.pompiers <= 0 && near2(truck.pos) < 40 * 40) { cool.pompiers = 45; if (Math.random() < 0.5 && talkNear('pompiers', 20)) return true; return solo('pompiers', nearestPed(18), true); }
    if (!foot) return false;
    if (cool.bouscule <= 0 && speed > 1) { const p = nearestPed(0.75, true); if (p) { cool.bouscule = 14; return solo('bouscule', p, true); } }
    if (speed > 5 && cool.court <= 0) { const p = nearestPed(5); if (p) { cool.court = 32; if (Math.random() < 0.35 && talkNear('court', 9)) return true; return solo('court', p); } }
    if (speed > 1 && speed < 4 && cool.passe <= 0) { const p = nearestPed(2.6); if (p && !own.get(p)) { cool.passe = 55; return Math.random() < 0.6 && solo('passe', p, true); } }
    if (speed < 0.3 && cool.ecoute <= 0) for (const g of groups) if (g.on && g.kind !== 'phone' && g.talked && near2(g) < 5 * 5) { cool.ecoute = 100; if (startTalk(g, 'ecoute')) return true; const m = g.m[0]; return m.p ? solo('ecoute', m.p) : false; }
    return false;
  }

  // ------------------------------------------------------------------ gestes : posés par-dessus l'animation
  function gesture(m, mood, sec) { m.pose = m.ch && own.get(m.who)?.kind === 'phone' ? 'phone' : mood === 'angry' ? 'chop' : mood === 'worried' ? 'shrug' : mood === 'surprised' ? 'open' : Math.random() < 0.5 ? 'one' : 'open'; m.armsTo = 1; m.beat = sec; }
  function bend(m, g, dt, lvl) { // une fois l'animation calculée : tête vers l'interlocuteur, bras qui ponctuent
    const bones = m.ch.bones; if (!bones) return;
    m.phase += dt;
    if ((m.beat -= dt) <= 0 && m.pose !== 'phone' && m.pose !== 'wave') m.armsTo = 0;
    const k = 1 - Math.exp(-7 * dt), W = m.want, t = m.phase, speaking = g.m[g.spk] === m && m.beat > 0;
    m.arms += (m.armsTo - m.arms) * k;
    if (g.kind === 'phone') m.arms += (1 - m.arms) * k;
    const o = g.n > 1 ? (g.m[g.spk] === m ? g.m[(g.spk + 1) % g.n] : g.m[g.spk]) : null;
    let yaw = 0, hd = 0;
    if (o && o.ch && m.there) { const a = posOf(m), b = posOf(o); yaw = clamp(wrap(Math.atan2(-(b.x - a.x), -(b.z - a.z)) - m.ch.group.rotation.y), -1.25, 1.25); hd = 1; }
    // à deux qui marchent : on regarde devant, avec des coups d'œil à l'autre
    if (g.kind === 'walk') { hd = Math.sin(t * 0.9 + m.phase * 0.01) > (speaking ? -0.2 : 0.35) ? 1 : 0; yaw *= 0.75; }
    m.head += ((g.kind === 'phone' ? 1 : hd) - m.head) * k * 0.7; m.yaw += (yaw - m.yaw) * k;
    if (!speaking && (m.nod -= dt) < -0.5) m.nod = rnd(1, 4);                // hochements de qui écoute
    const beat = speaking ? 0.35 + 0.65 * lvl : 0, nod = speaking ? -0.1 * lvl + 0.03 * Math.sin(t * 3.1) : m.nod < 0 ? -0.13 * Math.sin(-m.nod * 12.5) : 0;
    W[0] = 0.03 + nod * 0.4; W[1] = m.yaw * 0.42; W[2] = 0; W[3] = -0.02 + nod; W[4] = m.yaw * 0.58; W[5] = speaking ? 0.05 * Math.sin(t * 1.7) : 0.06 * Math.sin(t * 0.6);
    const s1 = Math.sin(t * 5.3) * beat, s2 = Math.sin(t * 4.1 + 1) * beat, set = (i, x, y, z) => { W[i * 3] = x; W[i * 3 + 1] = y; W[i * 3 + 2] = z; };
    let L = 1, R = 1;
    switch (m.pose) {
      case 'phone': set(4, 1.38 + 0.03 * s1, 0.2, 0.16); set(5, 2.5, 0, 0); set(2, 0.35 + 0.18 * s1, -0.1, -0.16); set(3, 0.95 + 0.35 * s2, 0, 0.1); L = speaking ? 1 : 0; W[5] = -0.1; break;
      case 'one': set(4, 0.5 + 0.2 * s1, 0.1, 0.16); set(5, 1.25 + 0.35 * s2, 0, -0.1); L = 0; break;
      case 'chop': set(4, 0.75 + 0.3 * s1, 0, 0.1); set(5, 1.15 + 0.45 * s1, 0, -0.1); set(2, 0.3, 0, -0.15); set(3, 1.0 + 0.1 * s2, 0, 0.1); break;
      case 'shrug': set(2, 0.32, -0.45, -0.42 - 0.08 * s1); set(3, 1.45 + 0.1 * s2, 0, -0.3); set(4, 0.32, 0.45, 0.42 + 0.08 * s1); set(5, 1.45 - 0.1 * s2, 0, 0.3); break;
      case 'wave': set(4, 2.25, 0, 0.42); set(5, 0.65, 0, 0.5 * Math.sin(t * 11)); L = 0; break;
      default: set(2, 0.45 + 0.16 * s1, -0.2, -0.24 - 0.12 * s2); set(3, 1.2 + 0.25 * s2, 0, -0.15); set(4, 0.45 - 0.14 * s2, 0.2, 0.24 + 0.12 * s1); set(5, 1.2 + 0.25 * s1, 0, 0.15);
    }
    if (g.kind === 'phone' && m.pose !== 'phone') m.pose = 'phone';
    if (g.kind === 'seat' && m.seat) { W[6] += 0.15; W[12] += 0.15; }         // assis : les mains passent au-dessus de la table
    for (let i = 0; i < NB; i++) mix(m, bones[BONES[i]], i, i < 2 ? m.head : m.arms * (i < 4 ? L : R));
  }
  // La pose de base est relue chaque fois que l'animation l'a réécrite ; sinon on repart de la dernière connue.
  function mix(m, bone, i, w) {
    if (!bone) return;
    const r = bone.rotation, j = i * 3, B = m.base, O = m.out, W = m.want;
    if (r.x !== O[j] || r.y !== O[j + 1] || r.z !== O[j + 2]) { B[j] = r.x; B[j + 1] = r.y; B[j + 2] = r.z; }
    if (w < 0.004) { O[j] = NaN; return; }
    r.set(B[j] + (W[j] - B[j]) * w, B[j + 1] + (W[j + 1] - B[j + 1]) * w, B[j + 2] + (W[j + 2] - B[j + 2]) * w);
    O[j] = r.x; O[j + 1] = r.y; O[j + 2] = r.z;
  }
  function unbend(m) { const b = m.ch?.bones; if (b) for (let i = 0; i < NB; i++) { const j = i * 3, r = b[BONES[i]]?.rotation; if (r && r.x === m.out[j] && r.y === m.out[j + 1]) r.set(m.base[j], m.base[j + 1], m.base[j + 2]); } m.out.fill(NaN); }
  function handset(g) { // un téléphone, un vrai, dans la main du plus proche
    const m = g.m[0], hand = m.ch.bones?.[HAND];
    if (!hand || (m.ch.look && m.ch.look.attitude === 'phone')) return;      // il en a déjà un
    if (!phone) { phone = new ctx.THREE.Mesh(new ctx.THREE.BoxGeometry(0.036, 0.145, 0.009), new ctx.THREE.MeshStandardMaterial({ color: '#14161a', roughness: 0.35 })); phone.position.set(-0.026, -0.085, -0.004); phone.rotation.set(0, 1.45, 0); phone.userData.g = null; }
    if (phone.userData.g !== g) { hand.add(phone); phone.userData.g = g; }
  }
  /** Après les animations : `seated` distingue les clients de terrasse (animés plus tard, par la ville). */
  function pose(dt, seated) {
    const st = street(), h = scr && scr.h, lvl = h && st ? st.player.level(h) : 0;
    let pg = null, pd = 1e9;
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i]; if (!g.on || (g.kind === 'seat') !== seated) continue;
      const d2 = near2(g); if (d2 > OVER_R * OVER_R || (low && !(scr && scr.g === g) && g.kind !== 'phone' && g.state !== 'bye')) { for (let k = 0; k < g.n; k++) unbend(g.m[k]); continue; }
      if (g.kind === 'phone' && d2 < pd) { pd = d2; pg = g; }
      const live = scr && scr.g === g, mute = live && scr.phase !== 'say' && scr.phase !== 'timer';
      for (let k = 0; k < g.n; k++) { const m = g.m[k]; if (mute && k === g.spk) m.beat = Math.min(m.beat, 0.05); bend(m, g, dt, live && h ? lvl : 0.5 + 0.5 * Math.sin(m.phase * 9)); }
    }
    if (!seated && pg) handset(pg);
  }

  // ------------------------------------------------------------------ boucle
  bus.on('pedestrian:hit', (e) => {
    if (e?.severity !== 'knockdown' || !isFinite(e.x)) return;
    hushT = Math.max(hushT, 4);
    for (const g of groups) if (g.on && g.kind !== 'seat' && (g.x - e.x) ** 2 + (g.z - e.z) ** 2 < 30 * 30) drop(g, 'accident');
    if (scr && (scr.g.x - e.x) ** 2 + (scr.g.z - e.z) ** 2 < 30 * 30) endTalk('accident');
  });
  bus.on('pedestrian:dodge', (e) => { // un voisin saute de côté : la table se tait elle aussi
    const p = e?.pedestrian; if (!p || !isFinite(p.x)) return;
    for (const g of groups) if (g.on && g.kind === 'seat' && (g.x - p.x) ** 2 + (g.z - p.z) ** 2 < 64) drop(g, 'voiture');
  });
  const stopNow = () => { if (scr) endTalk('silence'); bubble?.clear(); };
  bus.on('photo:open', stopNow);
  bus.on('ui:prefs', (e) => { if (e && (e.voices === false || e.quiet)) stopNow(); });

  /** Avant les piétons : déplace et tient les membres des groupes. */
  function update(dt) {
    const t0 = performance.now(), jump = Math.abs(T.fx - lastFx) + Math.abs(T.fz - lastFz);
    if (!(jump < 120)) { jumpT = T.now; if (scr) endTalk('loin'); for (const g of groups) if (g.on) drop(g, 'loin'); gapT = 3; }
    else if (jump > 0.3 * dt && dt > 0) { // cap de la promenade, lissé sur une seconde (T.vdx n'est tenu qu'au-delà de 3 m/s)
      const dx = T.fx - lastFx, dz = T.fz - lastFz, l = Math.hypot(dx, dz) || 1, k = Math.min(1, dt * 1.5); hx += (dx / l - hx) * k; hz += (dz / l - hz) * k;
    }
    lastFx = T.fx; lastFz = T.fz;
    for (let i = 0; i < groups.length; i++) if (groups[i].on) stepGroup(groups[i], dt);
    stepTalk(dt);
    if ((scanT -= dt) <= 0) { scan(0.25 - scanT); scanT = 0.25; }
    stats.ms += (performance.now() - t0 - stats.ms) * 0.02;
  }
  /** Après les piétons : gestes, bulles. */
  function after(dt) {
    pose(dt, false);
    if (waiter && waiter.g) waiter.ch.update(dt);
    if (bubble) bubble.update(dt, ctx.camera);
    const ter = ctx.world?._terraces; if (ter && !ter.after && 'after' in ter) ter.after = (d) => pose(d, true);
  }
  const api = {
    /** Fait parler quelqu'un (bulle et voix). Voir audio/street.js pour `qui` et les options ; bubble: false = voix seule. */
    say(who, text, o = {}) {
      if (!voices.canSpeak()) return null;
      const target = who?.group || who?.ch?.group || who;
      if (o.bubble !== false) { if (!bubble) bubble = createSpeech(ctx, low ? 2 : 3); bubble.say(target, text, o.mood, { mute: true, life: Math.max(2.2, 1 + text.length / 14) }); }
      saidAt = T.now;
      return street()?.speak(who, text, o) || null;
    },
    /** Silence des conversations pendant `sec` secondes (dialogue de mission, scène importante). */
    hush(sec) { hushT = Math.max(hushT, +sec || 0); if (scr) endTalk('silence'); },
    stats, groups, memory, get talking() { return scr ? { id: scr.talk.id, i: scr.i, phase: scr.phase, x: scr.g.x, z: scr.g.z, kind: scr.g.kind } : null; },
    get gap() { return gapT; },
    /** Mise au point : donne la parole au groupe le plus proche, tout de suite ; now('phone') : le passant libre le plus proche téléphone. */
    now(kind) { if (kind === 'phone') { let q = null; const s = groups.find((g) => !g.on); for (const p of T.peds) if (free(p) && (!q || near2(p) < near2(q))) q = p; if (s && q) alone(s, q); } let b = null, bd = 1e9; for (const g of groups) if (g.on && g.state === 'chat' && near2(g) < bd) { bd = near2(g); b = g; } if (scr) endTalk('sonde'); return b ? startTalk(b) && scr.talk.id : null; },
  };
  return { update, after, api, dispose() { if (dirty) save(); if (scr) endTalk('fin'); bubble?.dispose(); phone?.removeFromParent(); for (const k in waiters) if (waiters[k]) { waiters[k].ch.group.removeFromParent(); waiters[k].ch.dispose?.(); } } };
}
