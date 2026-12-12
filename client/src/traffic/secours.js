// Trafic — interventions d'ambiance : de temps en temps, un véhicule de secours (pompiers ou police) passe près du
// joueur, gyrophare et sirène, puis s'en va.
//
// Toutes les 2 à 4 minutes de jeu (× 1,5 en qualité basse ; jamais pendant une poursuite : le compte s'arrête tant que
// ctx.traffic.police est active, et reprend 20 s après), un véhicule tiré dans fleet.js (SECOURS_TYPES : grande échelle
// et feux de forêt plus rares) apparaît à 150–250 m, hors champ, sur une rue qui mène au joueur : on remonte le graphe
// depuis la demi-arête roulable où il se trouve (dans un sens ou dans l'autre de sa rue, au hasard, en respectant les
// sens de circulation), puis on prolonge l'itinéraire devant lui au fil de la course (plutôt tout droit). Le véhicule
// roule près de l'axe de la chaussée (comme une intervention), passe à côté du joueur et disparaît dès qu'il est loin
// (> 110 m) et hors champ — ou au bout de 75 s hors champ, 120 s au plus. Un seul à la fois.
//
// Comme une unité de police (driver 'police') : cinématique, ni volable ni dynamique, transparent pour les piétons et
// pour les voitures IA (aucun choc). Les voitures qui le précèdent (30 m, même sens) se serrent à droite et lèvent le
// pied (cars.giveWay) ; il se déporte (2,2 m au plus) pour contourner celles qui se rangent, le joueur ou un piéton sur
// la chaussée, et s'il reste quelqu'un dans son couloir (voiture, joueur, piéton, tram), il ralentit derrière. v.siren = 'pompiers' | 'police' (tonalité, voir audio).
//
// API : ctx.traffic.secours = { trigger(typeId?), stop(), active, vehicle, type, next, runs }
//   trigger(typeId?) : intervention tout de suite (type tiré au sort sinon) ; false si aucun départ possible cette fois
//   next             : secondes de jeu avant la prochaine intervention (Infinity si désactivées : ?secours=0)
// Sondes : ?secours=now (première intervention ~3 s après l'entrée en ville), ?secours=<typeId> (idem, type imposé),
//   ?secours=0 (aucune), et window.__mz.secours(typeId?) / window.__mz.police(level) (flotte de police sans képis).
import { baseHeightAt } from '@shared/terrain.js';
import { ALL_VEHICLE_BY_ID } from '@shared/catalog.js';
import { createCharacter } from '../player/index.js';
import { KIND_PEDESTRIAN, F_NOAI, F_UTURN, F_SERVICE } from './graph.js';
import { pickSecoursType, secoursDelay, secoursSpeed, sirenKind, fallbackColor } from './fleet.js';

const AIR_MIN = 150, AIR_MAX = 250;   // distance d'apparition à vol d'oiseau (m)
const BACK_MAX = 340;                 // longueur de remontée au plus (m par la route)
const AHEAD = 160;                    // itinéraire tracé d'avance devant le point de passage (m), prolongé ensuite
const CAP = 512;                      // points d'itinéraire au plus
const FAR_DONE = 110;                 // fin de course : plus loin que ça du joueur, et hors champ
const T_SOFT = 75, T_HARD = 120;      // fin de course de toute façon : hors champ après 75 s, sans condition après 120 s
const AFTER_CHASE = 20;               // s de calme après une poursuite avant de recompter
const ACC = 3, DEC = 8;               // m/s²
const TURN_COS = Math.cos(35 * Math.PI / 180), TURN_V = 7; // virage serré devant : 7 m/s
const LOOK = 32;                      // couloir surveillé devant le capot (m)
const GIVE_RANGE = 30, GIVE_SEC = 2.5, GIVE_DT = 0.25; // voitures sommées de se ranger
const LEVEL = 3;
const STUCK_HONK = 2, STUCK_GHOST = 6; // à l'arrêt derrière quelqu'un : klaxon après 2 s (puis toutes les 4 s) ; ignore les voitures IA après 6 s
const SHIFT_MAX = 2.8, SHIFT_V = 1.4; // déport latéral pour contourner (m, m/s) : voiture qui se range, joueur, piéton
const DRIVER = { police: { color: '#1b2a4a', skin: '#e0ac7e' }, pompiers: { color: '#1d2330', skin: '#c68d5e' } };

export function createSecours(T, cars, police) {
  const { ctx, G } = T;
  const { hFrom, hTo, hUx, hUz, hLen, hDrive, hKind, hFlag, hOff0, outStart, outList } = G;
  const param = ctx.params && ctx.params.get ? ctx.params.get('secours') : null;
  const disabled = param === '0' || param === 'off';
  const forced = param && param !== '0' && param !== 'off' && param !== 'now' && param !== '1' ? param : null;
  let next = disabled ? Infinity : param ? 3 : secoursDelay(Math.random(), ctx.quality);
  let playing = !!(ctx.params && ctx.params.get && ctx.params.get('autostart')), calm = 0, runs = 0, serial = 0;
  ctx.bus.on('net:welcome', () => { playing = true; });

  // ---------------------------------------------------------------- course en cours
  const pX = new Float32Array(CAP), pY = new Float32Array(CAP), pZ = new Float32Array(CAP), pS = new Float64Array(CAP);
  let pN = 0, lastH = -1, sPass = 0;
  const run = { on: false, v: null, occ: null, type: '', i: 0, s: 0, x: 0, y: 0, z: 0, yaw: 0, dx: 0, dz: -1, speed: 0, cruise: 14, t: 0, near: false, giveT: 0, checkT: 1, hw: 0.85, hl: 1.85, shift: 0, want: 0, holdT: 0, stuckT: 0, honkT: 0 };
  const tmpN = { h: -1, s: 0, d: 0, lat: 0 };
  const chain = [];
  let qx = 0, qy = 0, qz = 0, qdx = 0, qdz = -1, qi = 0;

  const okEdge = (h) => hDrive[h] && hKind[h] !== KIND_PEDESTRIAN && !(hFlag[h] & (F_NOAI | F_UTURN | F_SERVICE));
  /** Décalage latéral : près de l'axe sur une rue à double sens, file de gauche sur un sens unique. */
  const offOf = (h) => (hDrive[h ^ 1] ? hOff0[h] * 0.25 : hOff0[h]);
  /** Tirage pondéré parmi les suites possibles, plutôt dans l'axe de (ux, uz). */
  const cand = [], wts = [];
  function pickWeighted() {
    let tot = 0;
    for (let k = 0; k < wts.length; k++) tot += wts[k];
    let r = Math.random() * tot;
    for (let k = 0; k < cand.length; k++) { r -= wts[k]; if (r <= 0) return cand[k]; }
    return cand.length ? cand[cand.length - 1] : -1;
  }
  /** Demi-arête qui précède h (arrive au nœud hFrom[h]), sans demi-tour, de préférence en s'éloignant de (ax, az) ; -1 si aucune. */
  function prevEdge(h, ax, az) {
    const n = hFrom[h];
    cand.length = 0; wts.length = 0;
    for (let q = outStart[n]; q < outStart[n + 1]; q++) {
      const o = outList[q];
      if (o === h) continue;            // (o ^ 1 serait h à rebours)
      const p = o ^ 1;
      if (!okEdge(p)) continue;
      const dot = hUx[p] * hUx[h] + hUz[p] * hUz[h];
      // (on remonte le trajet : s'éloigner du joueur, c'est que p pointe vers lui)
      const ox = G.nx[n] - ax, oz = G.nz[n] - az, ol = Math.hypot(ox, oz) || 1, toward = -(hUx[p] * ox + hUz[p] * oz) / ol;
      cand.push(p); wts.push(0.1 + 1.5 * Math.max(0, dot) ** 2 + 3 * Math.max(0, toward) ** 2);
    }
    return pickWeighted();
  }
  /**
   * Demi-arête qui suit h (part du nœud hTo[h]), plutôt tout droit, sans demi-tour ; à défaut (impasse, desserte), une
   * voie de desserte ou le demi-tour ; -1 si aucune.
   */
  function nextEdge(h) {
    const n = hTo[h];
    for (let pass = 0; pass < 2; pass++) {
      cand.length = 0; wts.length = 0;
      for (let q = outStart[n]; q < outStart[n + 1]; q++) {
        const o = outList[q];
        if (pass === 0 ? o === (h ^ 1) || !okEdge(o) : !hDrive[o] || hKind[o] === KIND_PEDESTRIAN) continue;
        const dot = hUx[o] * hUx[h] + hUz[o] * hUz[h];
        cand.push(o); wts.push(0.15 + 3 * Math.max(0, dot) ** 2);
      }
      if (cand.length) return pickWeighted();
    }
    return -1;
  }
  function pushPoint(x, y, z) {
    if (pN >= CAP) return;
    let s = 0;
    if (pN > 0) { s = pS[pN - 1] + Math.hypot(x - pX[pN - 1], z - pZ[pN - 1]); if (s - pS[pN - 1] < 0.05) return; }
    pX[pN] = x; pY[pN] = y; pZ[pN] = z; pS[pN] = s; pN++;
  }
  /** Deux points par tronçon, décalés vers la droite : les angles deviennent des pans coupés (comme police.js). */
  function pushEdge(h) {
    const L = hLen[h];
    if (L < 0.5) return;
    const c = Math.min(5, L * 0.35), off = offOf(h), x0 = G.nx[hFrom[h]], z0 = G.nz[hFrom[h]];
    for (let k = 0; k < 2; k++) {
      const s = k ? L - c : c, x = x0 + hUx[h] * s - hUz[h] * off, z = z0 + hUz[h] * s + hUx[h] * off;
      pushPoint(x, baseHeightAt(x, z) + G.eleAt(h, s), z);
    }
    lastH = h;
  }
  function extend(len) {
    const goal = pN ? pS[pN - 1] + len : len;
    while (lastH >= 0 && pN < CAP - 2 && (pN === 0 || pS[pN - 1] < goal)) {
      const h = nextEdge(lastH);
      if (h < 0) { lastH = -1; break; }
      pushEdge(h);
    }
  }
  function locate(s) {
    let i = run.i;
    if (s < pS[0]) s = pS[0];
    while (i < pN - 2 && pS[i + 1] <= s) i++;
    const len = pS[i + 1] - pS[i];
    let t = len > 1e-3 ? (s - pS[i]) / len : 0; if (t > 1) t = 1;
    qx = pX[i] + (pX[i + 1] - pX[i]) * t; qy = pY[i] + (pY[i + 1] - pY[i]) * t; qz = pZ[i] + (pZ[i + 1] - pZ[i]) * t;
    if (len > 1e-3) { qdx = (pX[i + 1] - pX[i]) / len; qdz = (pZ[i + 1] - pZ[i]) / len; }
    qi = i;
  }
  /** Cap de l'itinéraire à l'abscisse s (écrit qdx/qdz via une copie locale). */
  function dirAt(s, out) {
    let i = run.i;
    while (i < pN - 2 && pS[i + 1] <= s) i++;
    const dx = pX[i + 1] - pX[i], dz = pZ[i + 1] - pZ[i], l = Math.hypot(dx, dz);
    if (l < 1e-3) return false;
    out.x = dx / l; out.z = dz / l;
    return true;
  }
  const dTmp = { x: 0, z: 0 };

  /** Position de référence : le joueur (son véhicule s'il conduit). */
  function playerPos() {
    const pl = ctx.player, pv = pl && pl.mode === 'vehicle' ? pl.vehicle : null, p = pv ? pv.pos : pl && pl.pos;
    return p && isFinite(p.x) && isFinite(p.z) ? p : null;
  }

  /** Itinéraire : remontée depuis la rue du joueur jusqu'à 150–250 m hors champ, puis un bout de route devant. */
  function plan() {
    const p = playerPos();
    if (!p) return false;
    const ele = (isFinite(p.y) ? p.y : 0) - baseHeightAt(p.x, p.z);
    if (!G.nearest(p.x, p.z, 45, tmpN, true, 0, 0, ele)) return false;
    const target = AIR_MIN + Math.random() * (AIR_MAX - AIR_MIN);
    for (let attempt = 0; attempt < 8; attempt++) {
      let h0 = tmpN.h, s0 = tmpN.s;
      // dans un sens ou dans l'autre de la rue (s'il est roulable) : il arrive par-derrière ou de face
      if ((attempt & 1) === (Math.random() < 0.5 ? 1 : 0) && okEdge(h0 ^ 1)) { h0 ^= 1; s0 = hLen[h0] - s0; }
      if (!okEdge(h0)) continue;
      chain.length = 0; chain.push(h0);
      let h = h0, back = s0, sx = G.nx[hFrom[h0]], sz = G.nz[hFrom[h0]], air = Math.hypot(sx - p.x, sz - p.z);
      while (back < BACK_MAX && air < target) {
        const q = prevEdge(h, p.x, p.z);
        if (q < 0) break;
        chain.unshift(q); back += hLen[q]; h = q;
        sx = G.nx[hFrom[h]]; sz = G.nz[hFrom[h]]; air = Math.hypot(sx - p.x, sz - p.z);
      }
      if (air < AIR_MIN - 15 || air > AIR_MAX + 40) continue;
      const sy = baseHeightAt(sx, sz) + G.nodeEle[hFrom[h]];
      if (T.inView(sx, sz, sy) && attempt < 6) continue; // de préférence hors champ (au pire, au loin)
      pN = 0; lastH = -1;
      for (let k = 0; k < chain.length; k++) pushEdge(chain[k]);
      // abscisse du point de passage (au droit du joueur) : longueur de l'itinéraire moins le reste de h0
      sPass = pN ? pS[pN - 1] - Math.max(0, hLen[h0] - s0) : 0;
      extend(AHEAD);
      if (pN >= 4 && pS[pN - 1] - sPass > 60) return true; // il faut aussi de quoi repartir après le joueur
    }
    return false;
  }

  function seat(v, kind) {
    if (v.occupant || !v.group) return;
    try {
      const d = DRIVER[kind === 'pompiers' ? 'pompiers' : 'police'];
      const ch = createCharacter(ctx, { lod: true, shadow: false, color: d.color, skin: d.skin, name: 'secours' });
      if (!ch || !ch.group) return;
      const st = v.seat, sc = ch.scale || 1;
      v.group.add(ch.group);
      ch.group.position.set(st ? st.x : -(v.spec.width || 1.7) * 0.2, (st ? st.y : 0.45) - 0.5 * sc, st ? st.z : 0.12);
      ch.group.rotation.set(0, 0, 0); ch.group.visible = true;
      ch.setState({ anim: 'sit', speed: 0, wheel: v.wheelPos || null, steer: 0 });
      if (ch.snap) ch.snap();
      v.occupant = run.occ = ch;
    } catch (e) { run.occ = null; }
  }

  function start(typeId) {
    if (run.on || !ctx.vehicles || !ctx.vehicles.spawn) return false;
    if (!plan()) return false;
    const type = typeId || pickSecoursType(Math.random());
    run.i = 0; run.s = pS[0];
    locate(run.s);
    run.x = qx; run.y = qy; run.z = qz; run.dx = qdx; run.dz = qdz; run.yaw = G.yawOf(qdx, qdz);
    const opts = { remote: true, id: 'secours:' + (++serial), beacon: true, y: run.y };
    if (!ALL_VEHICLE_BY_ID[type]) opts.color = fallbackColor(type);
    let v = null;
    try { v = ctx.vehicles.spawn(type, run.x, run.z, run.yaw, opts); } catch (e) { v = null; }
    if (!v) return false;
    // transparent comme une unité de police : ni choc avec les piétons ni avec le trafic, toujours cinématique
    v.driver = 'police';
    v.siren = sirenKind(type);
    v.secours = true;
    if (v.setBeacon) v.setBeacon(true);
    run.on = true; run.v = v; run.occ = null; run.type = type; run.t = 0; run.near = false; run.giveT = 0; run.checkT = 1;
    run.cruise = secoursSpeed(type); run.speed = run.cruise; run.shift = 0; run.want = 0; run.holdT = 0; run.stuckT = 0; run.honkT = 0;
    run.hw = (v.spec && v.spec.width ? v.spec.width : 1.7) * 0.5; run.hl = (v.spec && v.spec.length ? v.spec.length : 3.7) * 0.5;
    seat(v, v.siren);
    v.setTransform(run.x, run.z, run.yaw, run.speed, run.y);
    v.pos.y = run.y;
    runs++;
    return true;
  }
  function end() {
    const v = run.v;
    if (run.occ) { if (v && v.occupant === run.occ) v.occupant = null; run.occ.group.removeFromParent(); if (run.occ.dispose) run.occ.dispose(); run.occ = null; }
    if (v) { try { ctx.vehicles.remove(v); } catch (e) { /* module véhicules en cours de remplacement */ } }
    run.v = null; run.on = false; pN = 0; lastH = -1;
  }

  /**
   * Écart libre devant le capot (m) et vitesse de ce qui le précède (gapS) : voitures, joueur, piétons sur la chaussée,
   * trams. Mesuré depuis la ligne de l'itinéraire, le véhicule étant déporté de run.shift (> 0 : vers la gauche). Les
   * obstacles contournables (voiture qui se range ou d'en face, joueur, piéton) interdisent chacun un intervalle de déport ;
   * run.want = le plus petit déport (en valeur absolue, au plus SHIFT_MAX) qui les évite tous, 0 s'il n'y en a pas.
   */
  let gapS = 0, nBan = 0;
  const banLo = new Float32Array(16), banHi = new Float32Array(16);
  function corridor() {
    const x = run.x, z = run.z, y = run.y, fx = run.dx, fz = run.dz, rx = -fz, rz = fx, hl = run.hl, hw = run.hw, sh = run.shift;
    let gap = 1e9;
    gapS = 0; nBan = 0;
    const R = LOOK + 12;
    const test = (ox, oy, oz, ohl, ohw, ofx, ofz, sp, margin, avoid) => {
      const dx = ox - x, dz = oz - z;
      if (dx > R || dx < -R || dz > R || dz < -R || oy - y > LEVEL || y - oy > LEVEL) return;
      const f = dx * fx + dz * fz;
      if (f <= 0 || f > LOOK + ohl) return;
      const hd = ofx * fx + ofz * fz, along = hd > 0.7 || hd < -0.7, l = dx * rx + dz * rz, side = hw + (along ? ohw : ohl) + margin;
      if (avoid && f < 26 && Math.abs(l) < side + 0.2) {
        // (déport sh interdit si |l + sh| <= side + 0.1)
        if (nBan < 16) { banLo[nBan] = -l - side - 0.1; banHi[nBan] = -l + side + 0.1; nBan++; }
      }
      if (Math.abs(l + sh) > side) return;
      const g = f - hl - (along ? ohl : ohw);
      if (g < gap) { gap = g; gapS = Math.max(0, sp * hd); }
    };
    const st = cars ? cars.states : null;
    // (voitures : celles qui se rangent et celles d'en face se contournent ; bloqué depuis 6 s, il ne les voit plus —
    // elles le traversent comme elles traversent la police — mais il attend toujours le joueur et les piétons)
    if (st && run.stuckT < STUCK_GHOST) for (let i = 0; i < st.length; i++) { const c = st[i]; if (c.active) { const hd = c.fx * fx + c.fz * fz; test(c.x, c.y, c.z, c.halfLen, c.halfWid, c.fx, c.fz, c.speed, 0.15, c.mode === 0 && (hd < -0.5 || (c.giveT > 0 && hd > 0.5))); } }
    const pl = ctx.player, pv = pl && pl.mode === 'vehicle' ? pl.vehicle : null;
    if (pv && pv.pos) { const sp = pv.spec, v = Math.abs(pv.speed || 0); test(pv.pos.x, pv.pos.y, pv.pos.z, sp ? sp.length * 0.5 : 1.9, sp ? sp.width * 0.5 : 0.9, -Math.sin(pv.yaw), -Math.cos(pv.yaw), v, 0.3, v < 4); }
    else if (pl && pl.pos) test(pl.pos.x, pl.pos.y, pl.pos.z, 0.4, 0.4, fx, fz, 0, 0.7, true);
    const peds = T.peds;
    if (peds) for (let i = 0; i < peds.length; i++) { const q = peds[i]; if (q.active && q.onRoad) test(q.x, q.y, q.z, 0.4, 0.4, fx, fz, 0, 0.8, true); }
    const tr = T.trams;
    if (tr) for (let i = 0; i < tr.length; i++) { const o = tr[i]; if (o.active) test(o.x, o.y, o.z, o.halfLen || 10, o.halfWid || 1.3, o.fx, o.fz, o.speed, 0.3, false); }
    run.want = bestShift();
    return gap;
  }
  /** Plus petit déport (|sh| <= SHIFT_MAX) hors de tous les intervalles interdits ; 0 si aucun obstacle ou aucune issue. */
  function bestShift() {
    if (!nBan) return 0;
    let best = 0, bestA = Infinity;
    for (let k = -1; k < 2 * nBan; k++) {
      const c = k < 0 ? 0 : k & 1 ? banHi[k >> 1] : banLo[k >> 1];
      if (c > SHIFT_MAX || c < -SHIFT_MAX || Math.abs(c) >= bestA) continue;
      let ok = true;
      for (let j = 0; j < nBan; j++) if (c > banLo[j] + 1e-4 && c < banHi[j] - 1e-4) { ok = false; break; }
      if (ok) { best = c; bestA = Math.abs(c); }
    }
    return bestA < Infinity ? best : 0;
  }

  function drive(dt) {
    const v = run.v;
    run.t += dt;
    // véhicule retiré par un autre module (une fois par seconde)
    if ((run.checkT -= dt) <= 0) { run.checkT = 1; const list = ctx.vehicles.list; if (list && list.indexOf(v) < 0) { run.v = null; end(); return; } }
    const p = playerPos();
    const dP = p ? Math.hypot(run.x - p.x, run.z - p.z) : 1e9;
    if (dP < 60 || run.s > sPass + 20) run.near = true;
    // fin de course : loin et hors champ une fois passé, ou trop long
    const seen = T.inView(run.x, run.z, run.y);
    if ((run.near && dP > FAR_DONE && !seen) || (run.t > T_SOFT && !seen) || run.t > T_HARD) { end(); return; }
    // itinéraire prolongé devant lui
    const endS = pS[pN - 1];
    if (endS - run.s < 90 && lastH >= 0) extend(120);
    // vitesse voulue : croisière, virage serré, ce qui le précède dans son couloir
    let vt = run.cruise;
    if (dirAt(run.s + 14, dTmp) && dTmp.x * run.dx + dTmp.z * run.dz < TURN_COS) vt = Math.min(vt, TURN_V);
    const g = corridor();
    if (g < 1e8) { const lim = g <= 2.5 ? 0 : gapS + Math.sqrt(2 * 4 * (g - 2.5)); if (lim < vt) vt = lim; }
    // déport latéral pour contourner, puis retour en douceur sur sa ligne une fois la voie libre
    // (le déport est gardé 1,5 s après la dernière demande : le temps de dépasser ce qu'il contourne)
    if (run.want !== 0) run.holdT = 1.5; else if (run.holdT > 0) run.holdT -= dt;
    const tgt = run.want !== 0 || run.holdT <= 0 ? run.want : run.shift, rate = (run.want !== 0 ? SHIFT_V : SHIFT_V * 0.6) * dt;
    run.shift = run.shift < tgt ? Math.min(tgt, run.shift + rate) : Math.max(tgt, run.shift - rate);
    if (endS - run.s < 25) vt = Math.min(vt, Math.max(0, (endS - run.s) * 0.4)); // cul-de-sac : il s'arrête au bout
    if (vt > run.speed) { run.speed += ACC * dt; if (run.speed > vt) run.speed = vt; }
    else { run.speed -= DEC * dt; if (run.speed < vt) run.speed = vt; }
    // bloqué : klaxon (les piétons s'écartent, le joueur comprend), puis il finit par ignorer les voitures IA
    if (run.speed < 0.5 && g < 8) {
      run.stuckT += dt;
      if (run.stuckT > STUCK_HONK && (run.honkT -= dt) <= 0) { run.honkT = 4; ctx.bus.emit('traffic:honk', { x: run.x, y: run.y, z: run.z, vehicle: v }); }
    } else if (run.speed > 3) { run.stuckT = 0; run.honkT = 0; }
    // les voitures devant se rangent (quelques fois par seconde)
    if (cars && (run.giveT -= dt) <= 0) { run.giveT = GIVE_DT; cars.giveWay(run.x, run.y, run.z, run.dx, run.dz, GIVE_RANGE, GIVE_SEC); }
    // avance
    let ns = run.s + run.speed * dt;
    if (ns > endS) ns = endS;
    locate(ns);
    run.i = qi; run.s = ns; run.x = qx; run.z = qz; run.dx = qdx; run.dz = qdz;
    let y = ctx.heightAt(qx, qz, qy + 0.4);
    if (!(y - qy < 0.6 && qy - y < 0.6)) y = qy;
    run.y += (y - run.y) * Math.min(1, dt * 12);
    if (run.speed > 0.3) {
      let da = Math.atan2(-qdx, -qdz) - run.yaw;
      da -= Math.round(da / (Math.PI * 2)) * Math.PI * 2;
      run.yaw += da * Math.min(1, dt * (2.5 + run.speed * 0.45));
    }
    v.setTransform(run.x + run.dz * run.shift, run.z - run.dx * run.shift, run.yaw, run.speed, run.y);
    v.pos.y = run.y;
    if (run.occ && dP < 45) run.occ.update(dt);
  }

  function update(dt) {
    if (run.on) { drive(dt); return; }
    if (!playing || next === Infinity) return;
    // pas pendant une poursuite (ni dans les 20 s qui suivent)
    if (police && police.active) { calm = AFTER_CHASE; return; }
    if (calm > 0) { calm -= dt; return; }
    if ((next -= dt) > 0) return;
    if (start(forced)) next = secoursDelay(Math.random(), ctx.quality);
    else next = 5; // aucun départ possible ici (pas de rue alentour…) : nouvel essai dans 5 s
  }

  const api = {
    /** Intervention tout de suite (type imposé ou tiré au sort). @returns {boolean} */
    trigger(typeId) { if (run.on) end(); return start(typeId || forced || null); },
    stop() { if (run.on) end(); },
    get active() { return run.on; },
    get vehicle() { return run.on ? run.v : null; },
    get type() { return run.on ? run.type : ''; },
    get next() { return next; },
    get runs() { return runs; },
  };
  return {
    api, update,
    dispose() { if (run.on) end(); },
    _debug: { run, get points() { return pN; }, get sPass() { return sPass; } },
  };
}
