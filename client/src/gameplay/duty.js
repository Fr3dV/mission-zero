// Missions de secours au volant (lot D) : au volant d'un véhicule de service (ctx.service.isService, repli :
// spec.service), la radio propose l'événement ouvert le plus proche que ce véhicule sait traiter (ctx.cityEvents,
// lot A) ; E accepte, le serveur (ou son repli hors-ligne) tranche et paie. Aucun argent ici.
//
// Contrat (docs/ARCHITECTURE.md, « Lot D — missions de secours ») :
//   intentions : intent:jobStart {kind:'secours', event:{id, kind, x, z, service}} ; intent:jobDone {id, hits} ;
//                intent:jobAbort {} — même canal que le taxi ;
//   réponses   : job:start {id, kind:'secours', ev, service, scene:{x,z,r}, to:{x,z,label,r}, evac, fare, chain, done} ;
//                job:result {ok, id, kind:'secours', total, chain, capped, done, code, reason} ; job:lost {}.
//   ctx.cityEvents (lot A) : nearest(service, x, z, maxD), claim(id, 'player'), douse(id, a), spray('player', from|null, to),
//                resolve(id, 'player'). Sans lui (lot A absent), un petit repli local sert la sonde, sans décor.
// Une proposition à la fois, une nouvelle au plus toutes les 20 s, rien pendant une mission, une course, un Chiche,
// un tracé ou une poursuite. Suivi : pseudo-mission {kind:'job'} dans mission:update (eyebrow 'Secours'), 4 fois par
// seconde ; activité g.activities ('job', abandon = intent:jobAbort) ; pendant une intervention, g.guards refuse
// 'mission', 'dare' et 'job' (et 'job' tant que le joueur conduit un véhicule de service : pas de client de taxi).
// Sur place (< 30 m, < 2 m/s) : feu = maintenir E (lance), chat = maintenir E (échelle), ambulance = 4 s à l'arrêt puis
// hôpital, police = 4 s à l'arrêt (plots) ou poursuite du fuyard (3 s cumulées à < 8 m, ou un choc).
// Sonde : window.__mz.duty(kind?) crée un événement adapté au véhicule du joueur à 80 m devant lui et le propose.
import * as THREE from 'three';
import { ICON } from './markers.js';
import { fmtZ, gainZ } from './text.js';
import { createSpeech } from '../traffic/speech.js';
import { createCatRescue } from '../vehicles/rescue.js';
import { createFireLift } from '../vehicles/firelift.js';
import { stepText } from './firepure.js';
import {
  OFFER_RANGE, OFFER_ROAD, ACT_R, ACT_SPEED, HOSP_R, CATCH_R, KIND_LABEL,
  vehicleService, compatible, actionFor, actionSec, doneTitle, roundDist, eventLabel, offerText, offerShort, nozzle, catText, liftText, moveText,
} from './dutypure.js';

// ---- réglages
const SCAN_DT = 1;            // s entre deux écoutes de la radio
const OFFER_EVERY = 20;       // s : une nouvelle proposition au plus toutes les 20 s
const OFFER_TTL = 25;         // s : sans réponse, la radio passe l'appel à une autre équipe
const OFFER_LOST = 1100;      // m : appel perdu de vue
const ROUTE_KEEP = 20, ROUTE_MOVE = 40; // s, m : distance par la route d'un appel recalculée au plus toutes les 20 s ou 40 m
const ROUTE_TRIES = 3;        // appels examinés par écoute (les plus proches à vol d'oiseau)
const FIRST_WAIT = 4;         // s au volant avant le premier appel
const NEXT_WAIT = 6;          // s après une intervention réussie (série)
const SKIP_WAIT = 12;         // s après un refus ou un abandon
const ASK_TIMEOUT = 5;        // s sans réponse à une acceptation
const PAY_TIMEOUT = 6;        // s sans réponse à une fin
const FOOT_MAX = 90;          // s à pied pendant une intervention : elle est abandonnée
const HOLD_LATCH = 0.35;      // s de lance par appui (tactile, manette : un appui = un peu de lance)
const DROP_HOLD = 0.5;        // s à l'arrêt devant l'hôpital
const HIT_IMPACT = 5, HIT_GAP = 1.2, MAX_HITS = 5; // chocs ressentis par le patient (évacuation)
const HUD_DT = 0.25;
const AIM_WAIT = 0.5, AIM_AFTER = 2.5; // s à l'arrêt avant que la caméra cadre le feu ou le chat ; s de cadrage gardées après la fin
const LIFT_FORCE = 4;                   // s de touche maintenue, mal garé, avant d'arroser quand même depuis la nacelle repliée (ou de sortir l'échelle à main)
const BANNER_FIRE = 2.8;                // s : on voit la façade fumer avant le bandeau de fin
const BANNER_LATE = 3.2;                // s : le chat rejoint l'enfant avant que le bandeau de fin ne les couvre
const CHASE_RENAV = 25;       // m : poursuite, l'itinéraire suit le fuyard par bonds de 25 m
const SCENE_COLOR = '#ff5a3c', HOSP_COLOR = '#3d8bff', OFFER_COLOR = '#ff9f1c';
const CONES = 6;              // plots de balisage (police)
const CONE_KEEP = 25;         // s : les plots restent après le balisage
const GUARD_TEXT = 'Terminez d\'abord votre intervention.';
const ARREST_LINES = ['Arrêté !', 'Bon, d\'accord…', 'Je me rends !'];
const THANKS_LINES = ['Merci !', 'Mon chat ! Merci !', 'Merci les pompiers !'];
const fin = Number.isFinite;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const pick = (l) => l[Math.floor(Math.random() * l.length)];

export function createDuty(g) {
  const { ctx, bus, store, markers } = g;

  // phase : 'idle' | 'offer' (la radio appelle) | 'asking' (acceptation envoyée) | 'job' (intervention) | 'paying' (fin envoyée)
  let phase = 'idle';
  let wait = FIRST_WAIT, scanT = 0, askT = 0, payT = 0, doneCool = 0, hudT = 0, footT = 0, latch = 0, hitT = -1e9, coneT = 0;
  let offer = null;   // { ev, t }
  let job = null;     // intervention : voir begin()
  let lateT = 0, late = null;   // bandeau de fin retenu le temps de voir le chat rejoindre l'enfant
  let selfGuard = false, sprayOn = false, scene = false, low = false, speech = null, gauge = null, gaugeFill = null, gaugeTxt = null, gaugeV = -1;
  const skipped = new Map(); // id d'événement -> instant (ctx.time) où la radio l'a laissé passer
  const pseudo = { id: null, title: '', kind: 'job' };
  const stepEv = { label: '', kind: 'dropoff', x: 0, z: 0, radius: 0 };
  const from = { x: 0, y: 0, z: 0 }, to = { x: 0, y: 0, z: 0 }; // lance : réutilisés (rien d'alloué par image)

  // ---------------------------------------------------------------- utilitaires
  const myCar = () => { const p = ctx.player; return p && p.mode === 'vehicle' ? p.vehicle || null : null; };
  const serviceOf = (v) => { if (!v) return null; let s = null; try { s = ctx.service?.isService?.(v) ?? null; } catch { s = null; } return s || vehicleService(v); };
  const active = () => phase === 'job' || phase === 'paying';
  const enabled = () => !Array.isArray(store.feat) || !store.feat.length || store.feat.includes('taxi'); // même canal que le taxi
  /** Événements de la ville : ceux du lot A ; à défaut, le repli local (créé par la sonde seulement). */
  let shim = null;
  const EV = () => ctx.cityEvents || shim;
  /** La radio peut-elle appeler maintenant ? (jamais en mission, course, Chiche, tracé ni poursuite) */
  function free() {
    if (!enabled() || g.missions?.active || store.mission || store.heat?.wanted || g.taxi?.riding || store.job) return false;
    if (store.dare?.mine) return false;
    selfGuard = true;
    try { return !g.guard('job'); } finally { selfGuard = false; }
  }
  function targetOf(j) {
    if (j.step === 'evac') return j.to;
    const gw = j.action === 'chase' ? j.ev.getaway : null;
    if (gw?.pos && fin(gw.pos.x)) { j.tgt.x = gw.pos.x; j.tgt.z = gw.pos.z; } else { j.tgt.x = j.ev.x; j.tgt.z = j.ev.z; }
    return j.tgt;
  }

  // ---------------------------------------------------------------- décor : sauvetage du chat, nacelle (feu), plots (police)
  // l'échelle est celle du camion (vehicles/aerial.js) ; la scène est partagée avec les secours IA (vehicles/rescue.js)
  const rescue = createCatRescue(ctx, { cine: true }), lift = createFireLift(ctx, { cine: true });
  let cones = null;
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(1, 1, 1), _p = new THREE.Vector3();
  /** Tout est rendu : le chat (abandon), l'échelle, la nacelle se rangent d'eux-mêmes. */
  function putAway(j, fast) {
    if (rescue.active) rescue.cancel(fast);
    if (lift.active) lift.cancel(fast);
    if (j) { j.bad = null; j.badX = NaN; j.force = 0; j.creep = false; }
  }
  function placeCones(x, z, yaw, n) {
    if (!cones) {
      const geo = new THREE.ConeGeometry(0.22, 0.7, 10);
      geo.translate(0, 0.35, 0);
      cones = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.6 }), CONES);
      cones.name = 'secours:plots';
      cones.frustumCulled = false;
    }
    // arc de plots en travers de la voie, côté circulation
    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    for (let i = 0; i < CONES; i++) {
      const lat = (i - (CONES - 1) / 2) * 1.4, back = 7 + Math.abs(i - (CONES - 1) / 2) * 0.8;
      const px = x + sy * back + cy * lat, pz = z + cy * back - sy * lat;
      _p.set(px, g.groundY(px, pz), pz);
      _s.setScalar(i < n ? 1 : 0.0001);
      _m.compose(_p, _q.identity(), _s);
      cones.setMatrixAt(i, _m);
    }
    cones.instanceMatrix.needsUpdate = true;
    if (!cones.parent) ctx.scene.add(cones);
  }
  const hideCones = () => { if (cones?.parent) cones.removeFromParent(); };
  function say(x, y, z, text, mood) {
    try {
      if (!speech) speech = createSpeech(ctx, 2);
      speech.say({ x, y, z }, text, mood);
    } catch (e) { console.warn('[gameplay] secours', e); }
  }

  // ---------------------------------------------------------------- jauge de progression (au-dessus de l'invite)
  // Au tactile, elle ne passe ni sous les boutons ni sous un message : téléphone debout, juste sous l'encart de mission
  // (qui dit quoi faire) et au-dessus des messages (292 px) ; téléphone couché, entre le bandeau central et l'invite, dans la
  // même colonne qu'elle. Debout, le bouton gyrophare (48 px, à 27 px du bord, visible au volant d'un véhicule de secours)
  // rétrécit d'autant la colonne de l'invite.
  let styled = false;
  function style() {
    if (styled || !ctx.uiRoot) return;
    styled = true;
    const css = document.createElement('style');
    css.textContent = '.gp-duty{position:absolute;left:50%;bottom:calc(max(25%,180px) + 76px);transform:translateX(-50%);width:min(320px,70vw);pointer-events:none;z-index:4;opacity:0;transition:opacity .2s;'
      + 'font:700 13px/1.2 system-ui,sans-serif;color:#fff;text-align:center;text-shadow:0 1px 4px rgba(0,0,0,.6)}'
      + '.gp-duty b{display:block;height:10px;box-sizing:border-box;margin-top:4px;border-radius:6px;background:rgba(12,15,22,.7);border:1px solid rgba(255,255,255,.25);overflow:hidden}'
      + '.gp-duty i{display:block;height:100%;width:0;background:linear-gradient(90deg,#ff5a3c,#ffd60a);transition:width .12s linear}'
      + '.gp-photo .gp-duty{display:none}.gp-duty.is-low:not(.is-touch){bottom:92px}'
      + '@media (max-width:559px){.gp-duty.is-touch{top:215px;bottom:auto}'
      + ':has(>.mzp-touch .mzp-siren.vis)>.gp-hint.is-touch.is-drive{right:calc(68px + max(14px,env(safe-area-inset-right)))}}'
      + '@media (max-height:500px) and (min-width:560px){.gp-duty.is-touch{left:calc(266px + max(18px,env(safe-area-inset-left)));right:calc(228px + max(16px,env(safe-area-inset-right)));'
      + 'bottom:calc(98px + env(safe-area-inset-bottom));width:auto;max-width:320px;margin:0 auto;transform:none}}';
    ctx.uiRoot.appendChild(css);
  }
  style();
  function setGauge(v, text) {
    if (!ctx.uiRoot) return;
    if (!gauge) {
      style();
      gauge = document.createElement('div'); gauge.className = 'gp-duty';
      gaugeTxt = document.createElement('span'); gauge.appendChild(gaugeTxt);
      const bar = document.createElement('b'); gaugeFill = document.createElement('i'); bar.appendChild(gaugeFill); gauge.appendChild(bar);
      ctx.uiRoot.appendChild(gauge);
    }
    const q = v < 0 ? -1 : Math.round(clamp01(v) * 50) / 50;
    if (q === gaugeV && (q < 0 || gaugeTxt.textContent === text)) return;
    gaugeV = q;
    gauge.style.opacity = q < 0 ? '0' : '1';
    gauge.classList.toggle('is-touch', !!g.touch());
    if (q >= 0) { gaugeFill.style.width = `${q * 100}%`; if (gaugeTxt.textContent !== text) gaugeTxt.textContent = text; }
  }

  // ---------------------------------------------------------------- entrée « maintenir E »
  let actBtn = null;
  function held() {
    if (latch > 0) return true;
    const inp = ctx.player?.input;
    try { if (inp?.isDown?.('KeyE')) return true; } catch { /* entrée indisponible */ }
    if (g.touch()) { // bouton tactile « Interagir » tenu (classe 'on' posée par le module joueur)
      if (!actBtn) actBtn = ctx.uiRoot?.querySelector?.('.mzp-act') || null;
      if (actBtn && actBtn.classList.contains('on')) return true;
    }
    if (inp?.device === 'pad' && typeof navigator !== 'undefined' && navigator.getGamepads) {
      for (const p of navigator.getGamepads()) if (p && p.connected && p.buttons[2]?.pressed) return true;
    }
    return false;
  }
  const keyName = () => (g.touch() ? '« Interagir »' : 'E');

  // ---------------------------------------------------------------- marqueurs, GPS, suivi
  function refreshMarkers() {
    if (job && job.step === 'act') { markers.clear('duty'); g.nav.clear('duty'); } // sur place : la colonne et le bout du ruban GPS masqueraient la scène
    else if (job) {
      const t = job.step === 'evac' ? job.to : targetOf(job);
      const color = job.step === 'evac' ? HOSP_COLOR : SCENE_COLOR;
      markers.set('duty', [{ x: t.x, z: t.z, y: g.groundY(t.x, t.z), color, icon: job.step === 'evac' ? ICON.flag : ICON.mission, radius: job.step === 'evac' ? 10 : 6, beamH: 120, beamR: 1.4, range: 1e5, iconSize: 2.6, iconY: 6 }]);
    } else if (offer) {
      const e = offer.ev;
      markers.set('duty', [{ x: e.x, z: e.z, y: g.groundY(e.x, e.z), color: OFFER_COLOR, icon: ICON.mission, radius: 4, beamH: 90, beamR: 1, range: 1e5, iconSize: 2.2, iconY: 5 }]);
    } else markers.clear('duty');
  }
  /** Poursuite : secondes avant que le voleur s'échappe (events.js timeLeft), null sinon ou quand il est à portée. */
  function chaseLeft() {
    if (job.action !== 'chase' || phase !== 'job') return null;
    let s = null;
    try { s = EV()?.timeLeft?.(job.ev.id); } catch { s = null; }
    return fin(s) && s > 0 ? s : null;
  }
  function emitUpdate(text, dist) {
    bus.emit('mission:update', {
      mission: pseudo, step: stepEv, stepIndex: job.stepIndex, stepCount: job.evac ? 3 : 2, text, timeLeft: chaseLeft(), distance: dist, damage: null, maxDamage: null,
      eyebrow: job.chain > 1 ? `Secours · série ×${(1 + 0.1 * Math.min(job.chain - 1, 5)).toLocaleString('fr-FR', { maximumFractionDigits: 1 })}` : 'Secours',
      elapsed: job.elapsed, reward: job.fare, rival: null, mine: null,
    });
  }
  function navTo(t, label) { g.nav.set(t.x, t.z, label, 'duty'); }

  // ---------------------------------------------------------------- offre de la radio
  // distance PAR LA ROUTE (sens uniques compris : celle que le GPS affichera), mise en cache par événement
  const roadCache = new Map(); // id -> { d, x, z, t }
  function roadDist(ev, v) {
    const now = ctx.time || 0, c = roadCache.get(ev.id);
    if (c && now - c.t < ROUTE_KEEP && Math.hypot(c.x - v.pos.x, c.z - v.pos.z) < ROUTE_MOVE) return c.d;
    const air = Math.hypot(ev.x - v.pos.x, ev.z - v.pos.z);
    let d = air;
    try {
      const r = g.router?.route?.(v.pos.x, v.pos.z, ev.x, ev.z, { metric: 'distance', budgetMs: 4 });
      if (r && fin(r.length)) d = r.routed && !r.partial ? Math.max(air, r.length) : Math.max(air * 2, r.length);
    } catch (e) { d = air; }
    if (roadCache.size > 40) roadCache.clear();
    roadCache.set(ev.id, { d, x: v.pos.x, z: v.pos.z, t: now });
    return d;
  }
  const cands = []; // (réutilisé) événements ouverts compatibles, à vol d'oiseau
  function scan() {
    const v = myCar(), service = serviceOf(v);
    if (!service || !free()) return;
    const E = EV(), list = E?.list;
    cands.length = 0;
    if (Array.isArray(list)) {
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (!e || e.state !== 'open' || e.service !== service || !compatible(e.kind, service)) continue;
        const seen = skipped.get(e.id);
        if (seen != null && (ctx.time || 0) - seen < 120) continue; // laissé passer il y a moins de 2 minutes
        const a = Math.hypot(e.x - v.pos.x, e.z - v.pos.z);
        if (a < OFFER_RANGE) cands.push(e);
      }
      cands.sort((a, b) => Math.hypot(a.x - v.pos.x, a.z - v.pos.z) - Math.hypot(b.x - v.pos.x, b.z - v.pos.z));
    } else { const e = E?.nearest?.(service, v.pos.x, v.pos.z, OFFER_RANGE); if (e && e.state === 'open' && compatible(e.kind, service)) cands.push(e); }
    // le plus proche PAR LA ROUTE parmi les trois plus proches à vol d'oiseau, s'il est à moins de OFFER_ROAD m
    let best = null, bd = OFFER_ROAD;
    for (let i = 0; i < cands.length && i < ROUTE_TRIES; i++) { const d = roadDist(cands[i], v); if (d < bd) { bd = d; best = cands[i]; } }
    cands.length = 0;
    if (best) propose(best, v, bd);
  }
  function propose(ev, v, road) {
    const d = fin(road) ? road : roadDist(ev, v);
    offer = { ev, t: 0, d };
    if (ev.kind === 'feu' || ev.kind === 'chat') try { v.group?.userData?.aerial?.prepare?.(ctx); } catch (e) { console.warn('[gameplay] secours', e); } // (avant l'action : aucune saccade au déploiement)
    phase = 'offer';
    wait = OFFER_EVERY;
    refreshMarkers();
    g.toast(`${offerText(ev, d)} — ${g.touch() ? 'touchez « Interagir »' : 'E'} pour accepter`, 'info');
    bus.emit('duty:radio', { event: ev, dist: d }); // l'audio peut y jouer un grésillement
  }
  function dropOffer(skip) {
    if (!offer) return;
    if (skip) skipped.set(offer.ev.id, ctx.time || 0);
    offer = null;
    if (phase === 'offer' || phase === 'asking') phase = 'idle';
    refreshMarkers();
  }
  function updateOffer(dt) {
    const o = offer, v = myCar(), service = serviceOf(v);
    o.t += dt;
    if (phase === 'asking') {
      askT += dt;
      if (askT > ASK_TIMEOUT) { phase = 'offer'; o.t = Math.min(o.t, OFFER_TTL - 5); }
      return;
    }
    if (!service || !free() || o.ev.state !== 'open' || o.t > OFFER_TTL || !compatible(o.ev.kind, service)
      || Math.hypot(o.ev.x - v.pos.x, o.ev.z - v.pos.z) > OFFER_LOST) {
      dropOffer(true); wait = Math.max(wait, 6);
      return;
    }
    o.d = roadDist(o.ev, v); // (invite : distance par la route, recalculée en cache toutes les 20 s ou 40 m)
  }
  function accept() {
    if (phase !== 'offer' || !offer) return;
    const e = offer.ev, service = serviceOf(myCar());
    if (!service) return;
    phase = 'asking'; askT = 0;
    bus.emit('intent:jobStart', { kind: 'secours', event: { id: e.id, kind: e.kind, x: e.x, z: e.z, service } });
  }

  // ---------------------------------------------------------------- intervention
  function begin(e) {
    const ev = offer?.ev;
    if (!ev || !e?.id) return;
    const v = myCar(), service = e.service || serviceOf(v);
    dropOffer(false);
    const action = actionFor(ev.kind, service);
    if (!action) { bus.emit('intent:jobAbort', {}); return; }
    let ok = true;
    try { ok = EV()?.claim?.(ev.id, 'player') !== false; } catch (err) { console.warn('[gameplay] secours', err); }
    if (!ok) { bus.emit('intent:jobAbort', {}); g.toast('Une autre équipe est déjà sur place.', 'info'); wait = SKIP_WAIT; return; }
    const evTo = e.to && fin(e.to.x) ? e.to : { x: ev.x, z: ev.z, label: '', r: 45 };
    job = {
      id: e.id, ev, kind: ev.kind, service, action, typeId: v?.typeId || '', evac: !!e.evac, to: evTo, fare: +e.fare || 0, chain: e.chain || 1,
      done: doneTitle(ev.kind, service, e.done), label: eventLabel(ev), step: action === 'chase' ? 'chase' : 'go', stepIndex: 0, prog: 0, need: actionSec(action, v?.typeId),
      hits: 0, catchT: 0, bumped: false, hold: 0, elapsed: 0, startAt: performance.now(), tgt: { x: ev.x, z: ev.z }, navX: ev.x, navZ: ev.z,
    };
    phase = 'job'; footT = 0; payT = 0; doneCool = 0; hudT = HUD_DT; latch = 0;
    pseudo.id = job.id; pseudo.title = job.label;
    stepEv.label = job.label; stepEv.x = ev.x; stepEv.z = ev.z; stepEv.radius = ACT_R;
    try { g.missions?.untrack?.(); g.advisor?.untrack?.(); } catch (err) { console.warn('[gameplay] secours', err); }
    navTo(targetOf(job), `Secours : ${job.label}`);
    refreshMarkers();
    const how = action === 'chase' ? 'rattrapez-le' : job.evac ? 'prenez la personne en charge' : 'rendez-vous sur place';
    g.toast(`Radio : bien reçu ! ${job.label} — ${how}.`, 'info');
    g.advisor?.poke?.();
  }
  function stopSpray() {
    if (!sprayOn) return;
    sprayOn = false;
    try { EV()?.spray?.('player', null, to); } catch { /* repli sans jet */ }
  }
  /** Fin d'intervention (état seulement) : GPS, marqueur, suivi, jauge, lance. */
  function endJob() {
    stopSpray(); putAway(job, false); setGauge(-1, '');
    // abandon (ou refus) avant la fin : l'événement est rendu, les secours IA pourront s'en charger (events.js release)
    if (job && !job.resolved && job.ev.state === 'claimed' && job.ev.claimedBy === 'player') { try { EV()?.release?.(job.ev.id); } catch { /* repli sans release */ } }
    if (job?.action === 'cones') coneT = CONE_KEEP; else hideCones();
    job = null; phase = 'idle';
    markers.clear('duty');
    g.nav.clear('duty');
    bus.emit('mission:update', { mission: null, step: null, stepIndex: 0, stepCount: 0, text: '', timeLeft: null, distance: 0 });
    g.advisor?.poke?.();
  }
  function resolveEvent() {
    if (!job || job.resolved) return;
    job.resolved = true;
    try { if (job.ev.state !== 'done') EV()?.resolve?.(job.ev.id, 'player'); } catch (e) { console.warn('[gameplay] secours', e); }
  }
  /** Action terminée sur place (ou à l'hôpital) : l'événement est résolu, la fin part au serveur. */
  function finish() {
    if (!job || phase !== 'job') return;
    stopSpray();
    if ((job.action === 'hose' || job.action === 'ladder') && myCar()) aim(job.ev, AIM_AFTER); // on voit le feu mourir, le chat descendre
    resolveEvent();
    if (rescue.active) { rescue.finish(); lateT = BANNER_LATE; } // le chat saute au sol : l'échelle se range toute seule
    if (lift.active) { lift.finish(); lateT = BANNER_FIRE; } // on reste devant la façade noircie, puis la nacelle redescend
    setGauge(-1, '');
    phase = 'paying'; payT = 0;
    bus.emit('intent:jobDone', { id: job.id, hits: job.hits });
  }
  function abandon(quiet, why) {
    if (!active()) return;
    endJob();
    wait = SKIP_WAIT;
    if (!quiet) g.toast(why || 'Intervention abandonnée : une autre équipe prend le relais.', 'info');
  }
  /**
   * Fin décidée ici (voleur enfui, autre équipe, trop longtemps à pied) : le joueur est prévenu, PUIS le serveur. Dans
   * l'autre sens, notre propre écoute de 'intent:jobAbort' fermait l'intervention en silence et le message était perdu.
   */
  function giveUp(why) { abandon(false, why); bus.emit('intent:jobAbort', {}); }

  /** Une image d'intervention. Retourne le texte de suivi. */
  function updateJob(dt) {
    const j = job, v = myCar(), p = g.playerPos();
    j.elapsed = Math.max(0, (performance.now() - j.startAt) / 1000);
    if (doneCool > 0) doneCool -= dt;
    if (latch > 0) latch -= dt;
    // l'événement a disparu sans nous (délai dépassé, autre équipe) avant la fin de l'action
    if (j.step !== 'evac' && !j.resolved && (j.ev.state === 'done' || j.gone) && phase === 'job') {
      if (j.action === 'hose' && j.ev.state === 'done' && j.prog > 0.5) { finish(); return 'Feu éteint'; } // éteint par notre lance
      giveUp(j.gone ? (j.action === 'chase' ? 'Le voleur vous a semé… Ce sera pour la prochaine fois !' : 'Trop tard : l\'intervention est close.') : 'Une autre équipe a terminé l\'intervention.');
      return '';
    }
    const t = targetOf(j), d = Math.hypot(t.x - p.x, t.z - p.z), speed = Math.abs(v?.speed || 0);
    if (phase === 'paying') {
      payT += dt;
      if (payT > PAY_TIMEOUT) { phase = 'job'; doneCool = 2; j.hold = 0; if (j.step === 'act') j.prog = Math.min(j.prog, 0.99); }
      return 'Compte rendu à la radio…';
    }
    if (!v) {
      footT += dt; stopSpray();
      if (rescue.active || lift.active) { putAway(j, false); setGauge(-1, ''); if (j.action === 'ladder') j.prog = 0; }
      if (footT > FOOT_MAX) { giveUp(); return ''; }
      return 'Remontez dans votre véhicule';
    }
    footT = 0;
    const here = d < ACT_R, still = speed < ACT_SPEED;
    switch (j.step) {
      case 'go':
        if (here && still) { j.step = 'act'; j.stepIndex = 1; refreshMarkers(); }
        else return here ? 'Arrêtez-vous sur place' : `Rendez-vous sur place : ${j.label}`;
      // falls through
      case 'act': return act(dt, j, v, here, still);
      case 'evac': {
        if (d < HOSP_R) {
          if (!still) { j.hold = 0; return 'Vous y êtes : arrêtez-vous'; }
          j.hold += dt;
          if (j.hold >= DROP_HOLD && doneCool <= 0) finish();
          return 'Le patient est confié à l\'hôpital…';
        }
        j.hold = 0;
        return `Conduisez le patient à ${j.to.label || 'l\'hôpital'}`;
      }
      case 'chase': {
        const gw = j.ev.getaway;
        if (d < CATCH_R || j.bumped) j.catchT += dt;
        j.prog = clamp01(j.catchT / j.need);
        if (d < CATCH_R * 2.5) setGauge(j.prog, 'Collez-le pour l\'arrêter');
        else setGauge(-1, '');
        if (j.catchT >= j.need || j.bumped) {
          if (gw) {
            try { gw.setControls?.({ throttle: 0, brake: 1, steer: 0, handbrake: true }); if (gw.vis) gw.vis.hazardT = 10; } catch { /* véhicule retiré */ }
            say(gw.pos.x, (gw.pos.y || 0) + 1.2, gw.pos.z, pick(ARREST_LINES), 'worried');
          } else say(j.ev.x, g.groundY(j.ev.x, j.ev.z) + 0.2, j.ev.z, pick(ARREST_LINES), 'worried');
          finish();
          return 'Arrêté !';
        }
        return d < CATCH_R * 2.5 ? 'Restez collé au fuyard !' : `Rattrapez le fuyard (${roundDist(d)} m)`;
      }
      default: return '';
    }
  }
  /** La caméra montre le camion ET ce qu'il vise (fenêtre en feu à 9–17 m de haut, chat dans l'arbre) : player/camera.js. */
  function aim(ev, sec) {
    const f = rescue.active && job?.action === 'ladder' ? rescue.look : ev.fx; // (le chat, puis la nacelle qui redescend avec lui)
    if (f && fin(f.x)) ctx.player?.camera?.aimAt?.(f.x, f.y, f.z, sec, EV()?.leafy);
  }
  /**
   * Incendie avec la grande échelle : dès l'arrêt, la nacelle se dresse vers la fenêtre (vehicles/firelift.js) ; E tenu, le
   * pompier arrose. Mal garé (mur, arbres, trop loin) : on dit au joueur où aller, repère au sol compris. Rend le texte de
   * suivi, ou null : aucune place alentour, ou le joueur insiste — la lance de la nacelle repliée fait l'affaire.
   */
  function actLift(dt, j, v, parked) {
    const ev = j.ev, k = keyName(), g0 = fin(ev.fire) ? 1 - clamp01(ev.fire) : j.prog;
    if (!parked) { if (lift.active) putAway(j, true); stopSpray(); setGauge(-1, ''); return j.bad ? 'Allez jusqu\'au repère' : 'Arrêtez-vous sur place'; }
    if (!lift.active) {
      if ((j.aimT || 0) < AIM_WAIT) { stopSpray(); return 'Vous y êtes…'; }
      if (!(Math.hypot(v.pos.x - j.badX, v.pos.z - j.badZ) < 1)) { // (nouvel arrêt : nouvel essai)
        j.badX = v.pos.x; j.badZ = v.pos.z; j.force = 0; j.bad = j.goto = null; markers.clear('duty');
        if (!lift.begin(v, ev)) {
          const a = lift.advise(v, ev);
          j.bad = a ? moveText(a.d) : '';
          if (a) { j.goto = { x: a.x, z: a.z }; badMark(a, j.bad, ` Ou maintenez ${k} : le camion se place.`); }
        }
      }
      if (!lift.active) {
        if (j.bad && j.force > LIFT_FORCE) { j.bad = ''; markers.clear('duty'); } // (d'ici quand même : la vue va au feu, plus de repère)
        if (!j.bad) return null;
        stopSpray(); nudge(dt, j);
        setGauge(g0, j.bad);
        return j.bad;
      }
    }
    const down = held(), ph = lift.step(dt, down, 'player');
    if (!lift.flowing) {
      const s = ph === 'there' ? (down ? 'À l\'eau !' : 'La nacelle est en place') : liftText(ph);
      setGauge(g0, s);
      return ph === 'there' ? `Maintenez ${k} : canon à eau` : s;
    }
    try { EV()?.douse?.(ev.id, dt / j.need); } catch (e) { console.warn('[gameplay] secours', e); }
    j.prog = fin(ev.fire) ? clamp01(1 - ev.fire) : clamp01(j.prog + dt / j.need);
    const s = fin(ev.fire) ? stepText(ev.fire) : 'Extinction';
    setGauge(j.prog, s);
    if ((fin(ev.fire) && ev.fire <= 0) || ev.state === 'done' || j.prog >= 1) { finish(); return 'Feu éteint !'; }
    return s;
  }
  /**
   * Chat et grande échelle : la nacelle a-t-elle la place ici ? Sinon, où avancer (repère au sol et message). Rend le texte de
   * suivi, ou null : elle a la place ; ou il n'y a nulle part de mieux, ou le joueur insiste — l'échelle à main, en dernier recours.
   */
  function seekBasket(dt, j, v) {
    if ((j.aimT || 0) < AIM_WAIT) return 'Vous y êtes…';
    if (!(Math.hypot(v.pos.x - j.badX, v.pos.z - j.badZ) < 1)) { // (nouvel arrêt : nouvel essai)
      j.badX = v.pos.x; j.badZ = v.pos.z; j.force = 0; markers.clear('duty');
      j.bad = null; j.goto = null; j.seek = rescue.fits(v, j.ev) ? 0 : 1;
      if (j.seek) return 'Vous y êtes…';
    }
    if (j.seek) { // (un essai par image)
      const a = rescue.advise(v, j.ev, j.seek === 1);
      j.seek = 2;
      if (a === null) return 'Vous y êtes…';
      j.seek = 0;
      if (a) { j.bad = moveText(a.d); j.goto = { x: a.x, z: a.z }; badMark(a, j.bad, ` Ou maintenez ${keyName()} : le camion se place.`); }
    }
    if (!j.bad || j.force > LIFT_FORCE) return null;
    nudge(dt, j);
    setGauge(0, j.bad);
    return j.bad;
  }
  /** Mal garé, E tenu : le camion part se placer tout seul (trois essais) ; à défaut, on compte l'insistance (LIFT_FORCE). */
  function nudge(dt, j) {
    if (held() && (j.force += dt) > 0.3 && j.goto && (j.crept || 0) < 3) { j.creep = true; j.crept = (j.crept || 0) + 1; j.stuck = 0; j.pace = 0; j.rem = Infinity; }
  }
  /**
   * E tenu, mal garé : le camion va au repère tout seul, au pas, et attend si quelqu'un est devant. Relâcher l'arrête ; conduire
   * reprend la main. Bloqué pour de bon : on fait d'ici (échelle à main, ou lance de la nacelle repliée).
   */
  function creep(dt, j, v) {
    const st = ctx.player?.input?.state, fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw), rem = (j.goto.x - v.pos.x) * fx + (j.goto.z - v.pos.z) * fz, dir = Math.sign(rem);
    const mine = st && (st.throttle > 0.05 || st.brake > 0.05 || st.handbrake);
    let sp = 0;
    if (Math.abs(rem) < j.rem - 0.02) { j.rem = Math.abs(rem); j.stuck = 0; } else j.stuck += dt;
    if (mine || !held()) j.creep = false;
    else if (Math.abs(rem) < 0.1) { j.creep = false; j.badX = NaN; } // (arrivé : nouvel essai)
    else if (j.stuck > 6) { j.creep = false; j.force = LIFT_FORCE + 1; }
    else if (rescue.roomAhead(v, dir)) sp = Math.min(1.9, j.pace + 1.2 * dt, 0.25 + Math.sqrt(1.4 * Math.abs(rem)));
    j.pace = sp;
    if (!mine) { v.vel.x = fx * dir * sp; v.vel.z = fz * dir * sp; v.yawRate = 0; if (v.phys) v.phys.sleeping = false; }
    setGauge(j.action === 'hose' && fin(j.ev.fire) ? 1 - clamp01(j.ev.fire) : 0, 'Le camion se place…');
    return 'Le camion se place…';
  }
  /** Repère au sol et message : pas la place pour l'échelle ici, aller là. */
  function badMark(a, text, more = '') {
    markers.set('duty', [{ x: a.x, z: a.z, y: g.groundY(a.x, a.z), color: SCENE_COLOR, icon: ICON.pin, radius: 2.6, beamH: 14, beamR: 0.5, range: 1e5, iconSize: 2.2, iconY: 4 }]);
    g.toast(`Pas la place pour l'échelle ici. ${text}.${more}`, 'info');
  }
  /** Action sur place selon le type. */
  function act(dt, j, v, here, still) {
    if (!here) { j.step = 'go'; j.stepIndex = 0; j.boarding = false; j.aimT = 0; stopSpray(); putAway(j, true); if (j.action === 'ladder') j.prog = 0; setGauge(-1, ''); refreshMarkers(); return `Rendez-vous sur place : ${j.label}`; }
    const ev = j.ev, k = keyName(), parked = Math.abs(v.speed || 0) < 0.6; // (les stabilisateurs ne se posent qu'à l'arrêt complet)
    if ((j.action === 'hose' || j.action === 'ladder') && still && (j.aimT = (j.aimT || 0) + dt) > AIM_WAIT && !j.bad) aim(ev, 0.3); // (mal garé : la vue reste sur la route et le repère)
    if (j.action === 'hose') {
      if (j.creep) { stopSpray(); return creep(dt, j, v); }
      if (v.group?.userData?.aerial) { const r = actLift(dt, j, v, parked); if (r !== null) return r; }
      if (!held()) { stopSpray(); setGauge(fin(ev.fire) ? 1 - clamp01(ev.fire) : j.prog, 'Extinction'); return `Maintenez ${k} : lance à incendie`; }
      const lad = v.group?.userData?.aerial;
      if (lad) lad.nozzle(from); else nozzle(v, from);
      const fx = ev.fx && fin(ev.fx.x) ? ev.fx : null;
      to.x = fx ? fx.x : ev.x; to.y = fx ? fx.y : g.groundY(ev.x, ev.z) + 6; to.z = fx ? fx.z : ev.z;
      sprayOn = true;
      try { EV()?.spray?.('player', from, to); EV()?.douse?.(ev.id, dt / j.need); } catch (e) { console.warn('[gameplay] secours', e); }
      j.prog = fin(ev.fire) ? clamp01(1 - ev.fire) : clamp01(j.prog + dt / j.need);
      setGauge(j.prog, fin(ev.fire) ? stepText(ev.fire) : 'Extinction');
      if ((fin(ev.fire) && ev.fire <= 0) || ev.state === 'done' || j.prog >= 1) { finish(); return 'Feu éteint !'; }
      return 'Arrosez les flammes !';
    }
    if (j.action === 'ladder') {
      if (j.resolved) { if (doneCool <= 0) finish(); return 'Chat sauvé !'; } // (fin à renvoyer au serveur)
      if (j.creep) return creep(dt, j, v);
      if (!parked) { if (rescue.active) { putAway(j, true); j.prog = 0; } setGauge(-1, ''); return j.bad ? 'Allez jusqu\'au repère' : 'Arrêtez-vous sur place'; }
      if (!rescue.active && v.group?.userData?.aerial) { const r = seekBasket(dt, j, v); if (r !== null) return r; }
      const down = held();
      if (down && !rescue.active) { j.prog = 0; j.leap = false; j.need = actionSec('ladder', rescue.begin(v, ev) === 'nacelle' ? v.typeId : '') * rescue.pace; markers.clear('duty'); }
      if (!rescue.active) { setGauge(0, 'Sauvetage du chat'); return `Maintenez ${k} : échelle`; }
      // (le chat en plein saut : on ne redescend pas sans lui)
      if (down) { const q = clamp01(j.prog + dt / j.need); j.prog = j.leap && q > rescue.holdK ? Math.max(j.prog, rescue.holdK) : q; }
      const ph = rescue.step(j.prog, dt);
      j.leap = ph === 'jump' && j.prog >= rescue.holdK;
      const step = catText(ph, (1 - j.prog) * j.need); // même texte pour la jauge et le suivi
      setGauge(j.prog, step);
      // le merci tombe pendant la descente : le bandeau de fin (« Chat sauvé ! ») le masquerait
      if (ph === 'down' && !j.thanks) { j.thanks = pick(THANKS_LINES); const c = rescue.child?.position; say(c ? c.x : ev.x, (c ? c.y - 0.35 : g.groundY(ev.x, ev.z)) + 0.1, c ? c.z : ev.z, j.thanks, 'happy'); }
      if (j.prog >= 1) { finish(); return 'Chat sauvé !'; }
      return held() ? step : `Maintenez ${k} : échelle`;
    }
    // prise en charge (ambulance) ou balisage (police) : à l'arrêt, sans touche
    if (!still) return 'Arrêtez-vous sur place';
    if (j.action === 'care' && !j.boarding) {
      // la personne se lève et monte à l'arrière de l'ambulance pendant la prise en charge (events.js board) : elle ne
      // reste pas sur le trottoir, guérie, pendant qu'on la « conduit » à l'hôpital
      j.boarding = true;
      const sy = Math.sin(v.yaw || 0), cy = Math.cos(v.yaw || 0), back = (v.spec?.length || 6) * 0.5 + 0.7;
      try { EV()?.board?.(ev.id, { x: v.pos.x + sy * back, z: v.pos.z + cy * back }, j.need * 0.85); } catch (e) { console.warn('[gameplay] secours', e); }
    }
    j.prog = clamp01(j.prog + dt / j.need);
    if (j.action === 'cones') {
      placeCones(ev.x, ev.z, v.yaw || 0, Math.ceil(j.prog * CONES));
      setGauge(j.prog, 'Balisage');
      if (j.prog >= 1) { finish(); return 'Zone balisée !'; }
      return 'Balisage en cours…';
    }
    setGauge(j.prog, 'Prise en charge');
    if (j.prog >= 1) {
      // la personne monte à l'arrière : l'événement est réglé sur place, cap sur l'hôpital
      resolveEvent();
      setGauge(-1, '');
      j.step = 'evac'; j.stepIndex = 2; j.hold = 0;
      stepEv.label = `Hôpital : ${j.to.label || ''}`; stepEv.x = j.to.x; stepEv.z = j.to.z; stepEv.radius = HOSP_R;
      navTo(j.to, `Secours : ${j.to.label || 'hôpital'}`);
      refreshMarkers();
      g.toast(`Patient à bord : direction ${j.to.label || 'l\'hôpital'}. Doucement dans les virages !`, 'info');
      return `Conduisez le patient à ${j.to.label || 'l\'hôpital'}`;
    }
    return 'Prise en charge en cours…';
  }

  function paid(e) {
    const j = job;
    const total = fin(e.total) ? Math.max(0, e.total) : +e.fare || 0;
    const title = doneTitle(j?.kind, j?.service, e.done || j?.done);
    let sub = j ? `${j.label} · ${fmtZ(j.fare)}` : '';
    if ((e.chain || 1) > 1) sub += ` · série ×${(1 + 0.1 * Math.min((e.chain || 1) - 1, 5)).toLocaleString('fr-FR', { maximumFractionDigits: 1 })}`;
    if (j?.evac && j.hits) sub += ` · ${j.hits} secousse${j.hits > 1 ? 's' : ''}`;
    if (j?.thanks) sub = `« ${j.thanks} » · ${sub}`;
    if (e.capped) sub += ' · plafond de l\'heure atteint';
    endJob();
    wait = NEXT_WAIT;
    const msg = total <= 0 && e.capped ? { kind: 'info', eyebrow: 'Secours', title, sub: 'Plafond de l\'heure atteint : vos interventions ne rapportent plus rien pour l\'instant.', ms: 3800 }
      : { kind: 'ok', eyebrow: 'Secours', title: `${title} ${gainZ(total)}`, sub, ms: 3400 };
    if (lateT > 0 || rescue.hushed) late = msg; else bus.emit('ui:banner', msg);
  }

  // ---------------------------------------------------------------- réponses du serveur (ou du repli hors-ligne)
  bus.on('job:start', (e) => { if (e?.kind === 'secours' && phase === 'asking') begin(e); });
  bus.on('job:result', (e) => {
    if (!e) return;
    if (active() && job && (e.id === job.id || (e.id == null && phase === 'paying'))) {
      if (e.ok) { paid(e); return; }
      if (e.code === 'too_far') { phase = 'job'; doneCool = 2; if (job) job.hold = 0; g.toast(e.reason || 'Encore quelques mètres.', 'info'); return; }
      g.toast(e.reason || 'L\'intervention n\'a pas pu être validée.', 'info');
      endJob(); wait = SKIP_WAIT;
      return;
    }
    if (phase === 'asking' && !e.ok && e.id == null) {
      g.toast(e.reason || 'La radio ne répond pas.', 'error');
      dropOffer(true); wait = SKIP_WAIT;
    }
  });
  bus.on('job:lost', () => {
    if (phase === 'asking') { dropOffer(false); wait = SKIP_WAIT; return; }
    if (!active()) return;
    g.toast('Intervention interrompue par une coupure.', 'info');
    endJob(); wait = SKIP_WAIT;
  });
  bus.on('intent:jobAbort', () => { if (active()) abandon(true); });
  // événement disparu sans être traité (délai dépassé, voleur enfui) : il sort de la liste sans changer d'état
  bus.on('city:event', (e) => {
    // intégration : événement rendu (camion des secours IA pris par le joueur sur la scène) -> appel radio sans attendre
    if (e?.ev === 'release' && e.event) { skipped.delete(e.event.id); if (!active() && !offer && myCar()) { wait = Math.min(wait, 1.5); scanT = 0; } return; }
    if (e?.ev !== 'end' || !e.event) return;
    if (job && e.event === job.ev) job.gone = true;
    if (offer && e.event === offer.ev && phase === 'offer') { dropOffer(false); wait = Math.max(wait, 6); }
  });
  // chocs : patient secoué (évacuation) ; fuyard percuté (arrestation)
  bus.on('vehicle:crash', (e) => {
    if (!job || phase !== 'job' || !e || e.broke) return;
    const v = myCar();
    if (!v) return;
    if (job.action === 'chase') {
      const gw = job.ev.getaway;
      if (gw && ((e.vehicle === v && e.other === gw) || (e.vehicle === gw && e.other === v))) job.bumped = true;
      return;
    }
    if (job.step !== 'evac' || e.vehicle !== v || Math.abs(+e.impact || 0) <= HIT_IMPACT) return;
    const now = ctx.time || 0;
    if (now - hitT < HIT_GAP) return;
    hitT = now;
    if (job.hits < MAX_HITS) job.hits++;
  });

  // ---------------------------------------------------------------- activité, interdits, invite
  g.activities.push({
    kind: 'job',
    on: active,
    get: () => (active() && job ? { id: job.id, title: `Secours — ${job.label}`, canAbort: true } : null),
    abort: () => { if (!active()) return false; bus.emit('intent:jobAbort', {}); if (active()) abandon(true); g.toast('Intervention abandonnée.', 'info'); return true; },
  });
  g.guards.push((what) => {
    if (selfGuard) return null;
    if ((what === 'mission' || what === 'dare' || what === 'job') && (active() || phase === 'asking')) return GUARD_TEXT;
    // au volant d'un véhicule de service, pas de client de taxi (le serveur le refuserait)
    if (what === 'job' && serviceOf(myCar())) return 'Un véhicule de secours ne prend pas de client.';
    return null;
  });
  /** Nacelle qui monte, ou jet en cours : pas d'invite au milieu de la scène (au tactile, elle reste : c'est elle qu'on touche). */
  const quiet = () => (lift.active && (lift.k < 1 || (lift.flowing && !g.touch()))) || (rescue.active && !g.touch() && held());
  const parkedOnce = () => Math.abs(ctx.player.vehicle.speed || 0) < 0.6 && Math.hypot(ctx.player.vehicle.pos.x - job.badX, ctx.player.vehicle.pos.z - job.badZ) < 1;
  function collect(px, pz, out) {
    if (phase === 'offer' && offer) {
      const d = fin(offer.d) ? offer.d : Math.hypot(offer.ev.x - px, offer.ev.z - pz);
      out.push({ d: 0, key: true, text: g.touch() ? offerShort(offer.ev, d) : offerText(offer.ev, d), sub: `${g.touch() ? 'Touchez « Interagir »' : 'E'} pour accepter`, action: accept });
      return;
    }
    if (phase !== 'job' || !job || job.step !== 'act' || (job.action !== 'hose' && job.action !== 'ladder')) return;
    if (quiet() || !ctx.player?.vehicle) return;
    if (job.action === 'hose' && !lift.active && ctx.player.vehicle.group?.userData?.aerial) { // (l'échelle se déploie d'elle-même à l'arrêt)
      if (job.bad === null || job.creep || !parkedOnce()) return;
      if (job.bad) { out.push({ d: 0, key: true, text: job.goto && (job.crept || 0) < 3 ? 'Placer le camion' : 'Arroser d\'ici quand même', sub: g.touch() ? 'Maintenez « Interagir »' : 'Maintenez E', action: () => { latch = HOLD_LATCH; } }); return; }
    }
    if (job.action === 'ladder' && !rescue.active && ctx.player.vehicle.group?.userData?.aerial) {
      if (job.seek || job.creep || !parkedOnce()) return;
      if (job.bad && !(job.force > LIFT_FORCE)) { out.push({ d: 0, key: true, text: job.goto && (job.crept || 0) < 3 ? 'Placer le camion' : 'Sortir l\'échelle d\'ici quand même', sub: g.touch() ? 'Maintenez « Interagir »' : 'Maintenez E', action: () => { latch = HOLD_LATCH; } }); return; }
    }
    out.push({ d: 0, key: true, text: job.action === 'hose' ? (lift.active ? 'Canon à eau' : 'Lance à incendie') : 'Échelle', sub: g.touch() ? 'Maintenez « Interagir » (ou touchez-le plusieurs fois)' : 'Maintenez E', action: () => { latch = HOLD_LATCH; } });
  }

  // ---------------------------------------------------------------- boucle
  function update(dt) {
    if (speech) speech.update(dt, ctx.camera);
    rescue.update(dt); lift.update(dt);
    if ((lift.cine || rescue.filming) !== scene) { scene = !scene; markers.group.visible = !scene; } // (ni colonnes ni pastilles dans le plan)
    if (gauge && low !== quiet()) { low = !low; gauge.classList.toggle('is-low', low); }
    if (lateT > 0) lateT -= dt;
    if (lateT <= 0 && late && !rescue.hushed) { bus.emit('ui:banner', late); late = null; } // (jamais sur l'enfant ni sur le chat)
    if (coneT > 0 && (coneT -= dt) <= 0) hideCones();
    if (active()) {
      const text = updateJob(dt);
      if (!job) return;
      hudT += dt;
      if (hudT >= HUD_DT) {
        hudT = 0;
        const p = g.playerPos(), t = targetOf(job);
        if (job.step === 'go') navTo(t, `Secours : ${job.label}`);
        else if (job.step === 'chase') {
          // le fuyard bouge : itinéraire recalculé seulement quand il s'est éloigné de 25 m du point visé
          if (Math.hypot(t.x - job.navX, t.z - job.navZ) > CHASE_RENAV) { job.navX = t.x; job.navZ = t.z; navTo(t, `Secours : ${job.label}`); }
          refreshMarkers();
        }
        emitUpdate(text, Math.hypot(t.x - p.x, t.z - p.z));
      }
      return;
    }
    if (offer) { updateOffer(dt); return; }
    if (wait > 0) { if (myCar()) wait -= dt; return; }
    if ((scanT -= dt) > 0) return;
    scanT = SCAN_DT;
    scan();
  }

  // ---------------------------------------------------------------- repli local des événements (sonde, lot A absent)
  const SHIM_SERVICE = { feu: 'pompiers', chat: 'pompiers', malaise: 'vsav', accident: 'vsav', fuyard: 'police' };
  function makeShim() {
    const list = [];
    let n = 0;
    const byId = (id) => list.find((e) => e.id === id) || null;
    const end = (e, ev, who) => { const i = list.indexOf(e); if (i >= 0) list.splice(i, 1); bus.emit('city:event', { ev, event: e, who }); };
    return {
      list, fallback: true,
      spawn(kind = 'feu', near = null) {
        const p = near || g.playerPos();
        const r = g.roads.nearest(p.x, p.z, 200, g.isStreet, 0) || { x: p.x, z: p.z };
        const y = g.groundY(r.x, r.z);
        const e = { id: `ev${++n}`, kind, label: KIND_LABEL[kind] || 'Intervention', x: r.x, y, z: r.z, fx: { x: r.x, y: y + 8, z: r.z }, service: SHIM_SERVICE[kind] || null,
          state: 'open', claimedBy: null, t0: ctx.time || 0, fire: kind === 'feu' ? 1 : 0, getaway: null };
        list.push(e);
        bus.emit('city:event', { ev: 'start', event: e });
        return e;
      },
      nearest(service, x, z, maxD = Infinity) {
        let best = null, bd = maxD;
        for (const e of list) { if (e.state !== 'open' || e.service !== service) continue; const d = Math.hypot(e.x - x, e.z - z); if (d < bd) { bd = d; best = e; } }
        return best;
      },
      claim(id, who) { const e = byId(id); if (!e || e.state !== 'open') return false; e.state = 'claimed'; e.claimedBy = who; bus.emit('city:event', { ev: 'claim', event: e }); return true; },
      resolve(id, who) { const e = byId(id); if (!e) return; e.state = 'done'; end(e, 'done', who); },
      douse(id, a) { const e = byId(id); if (!e) return; e.fire = Math.max(0, e.fire - a); if (e.fire <= 0) this.resolve(id, 'player'); },
      spray() { /* pas de jet sans le lot A */ },
    };
  }

  // ---------------------------------------------------------------- sonde
  function probe(kind) {
    const v = myCar(), service = serviceOf(v);
    if (!v || !service) { g.toast('Sonde secours : montez d\'abord dans un véhicule de secours.', 'error'); return null; }
    const k = kind && compatible(kind, service) ? kind : service === 'pompiers' ? 'feu' : service === 'vsav' ? 'malaise' : 'fuyard';
    if (active()) { bus.emit('intent:jobAbort', {}); abandon(true); }
    dropOffer(false);
    const yaw = v.yaw || 0, near = { x: v.pos.x - Math.sin(yaw) * 80, z: v.pos.z - Math.cos(yaw) * 80 };
    if (!ctx.cityEvents && !shim) shim = makeShim();
    let ev = null;
    try { ev = EV().spawn(k, near); } catch (e) { console.warn('[gameplay] sonde secours', e); }
    if (!ev) return null;
    skipped.delete(ev.id);
    if (ev.state === 'open' && compatible(ev.kind, service)) propose(ev, v);
    return ev;
  }
  if (typeof window !== 'undefined') { const mz = window.__mz || (window.__mz = {}); mz.duty = probe; mz.sauvetage = rescue._debug; }

  return {
    update, collect,
    /** Intervention en cours, en lecture : { phase, offer: {id, kind, x, z} | null, job: {id, kind, action, step, prog, label, to} | null } ou null. */
    get state() {
      if (phase === 'idle') return null;
      const o = offer?.ev;
      return { phase, offer: o ? { id: o.id, kind: o.kind, x: o.x, z: o.z } : null, job: job ? { id: job.id, kind: job.kind, action: job.action, step: job.step, prog: job.prog, label: job.label, to: job.to, hits: job.hits } : null };
    },
    get active() { return active(); },
    /** Sur place, ou une scène est filmée : les invites des missions d'à côté se taisent (missionRunner.js). */
    get busy() { return (phase === 'job' && job?.step === 'act') || rescue.filming; },
    probe,
  };
}
