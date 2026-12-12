// Tracés côté client (contrat v7, chantier V4) — propriété du lot « vehicles ».
// Une course créée en roulant (brouillon : touche N, carte ou téléphone), ouverte par un code ou un lien, courue contre
// le fantôme du record. Rien n'est décidé ici : drapeaux, départ, passages, temps et classement viennent du serveur.
//
// Phases : 'idle' → (open) 'goto' → 'ready' (au volant, à 28 m au plus du départ) → 'count' → 'run' → 'idle' ;
//          'draft' pour la création.
//   entrées    : player:track {} (touche N) ; track:draft, track:info, track:run, track:cp, track:end, track:list ;
//                net:welcome (lien ?track=), net:feat, photo:open / photo:close ;
//   intentions : intent:trackNew, intent:trackCp, intent:trackDrop, intent:trackGet {code}, intent:trackRun {code} ;
//   sorties    : mission:update (pseudo-mission {id:'track:<code>'|'track:draft', title, kind:'run'|'draft'}),
//                mission:end {type:'track', …, retry:false}, ui:banner, ui:open {panel:'map', data:{view:'trackSave'}},
//                gameplay:arrived {src:'track'}.
// Refus : nos toasts ne couvrent que les refus LOCAUX et les track:draft {ok:false} ; un refus arrivé par S.ERROR est
// affiché par net, une seule fois.
// GPS : source 'start' pour le guidage vers le départ (simple suivi : aucune activité déclarée), 'run' pendant la course.
import * as CAT from '@shared/catalog.js';
import { ICON } from './markers.js';
import { createGhostPlayer } from './ghost.js';

const READY_R = 28;          // m : « Prendre le départ » (le serveur accepte jusqu'à 30 m, annule au-delà de 40 m)
const JUMP_MIN = 300;        // m : en deçà, pas de replacement au départ
const JUMP_RECENT_MS = 300000; // « Rejouer » : seulement pour le tracé couru dans les 5 dernières minutes
const INFO_KEEP_MS = 30000;  // un track:info de moins de 30 s est réutilisé
const REPLAY_MS = 8000;      // durée de l'interaction « Rejouer » après une course
const FINISH_LEG = 80;       // m : au-delà, « terminer » plante d'abord le drapeau d'arrivée
const FINISH_WAIT_MS = 1500;
const DROP_WAIT_MS = 1500;   // abandon d'une course : sans réponse du serveur, fin locale
const LEN_MIN = 600, CP_MIN = 3, CP_MAX = 16, CP_R = 25, START_SPEED = 5;
const DAILY_R = 12;          // m : interaction « Parcours du jour »
const HUD_DT = 0.25;
const KEY_GAP = 600;
const GOLD = '#ffd60a', WHITE = '#ffffff', DAILY_COLOR = '#ff9f1c';
const fin = Number.isFinite;

// ---------------------------------------------------------------- fonctions pures (testées sous Node)
/**
 * Point situé à `d` mètres EN AMONT du premier drapeau (direction premier → deuxième drapeau inversée),
 * avec le cap qui regarde vers le tracé (convention des véhicules : l'avant pointe vers (−sin yaw, −cos yaw)).
 * @returns {{ x, z, yaw } | null}
 */
export function upstreamPoint(cps, d = 20) {
  if (!Array.isArray(cps) || !cps.length || !fin(cps[0]?.[0]) || !fin(cps[0]?.[1])) return null;
  const a = cps[0];
  let dx = 0, dz = 0;
  for (let i = 1; i < cps.length && dx * dx + dz * dz < 1; i++) { dx = (cps[i]?.[0] ?? a[0]) - a[0]; dz = (cps[i]?.[1] ?? a[1]) - a[1]; }
  const len = Math.hypot(dx, dz);
  if (!(len >= 1)) return { x: a[0], z: a[1] + d, yaw: 0 };
  dx /= len; dz /= len;
  return { x: a[0] - dx * d, z: a[1] - dz * d, yaw: Math.atan2(-dx, -dz) };
}
/** Dénouement d'un track:end pour la carte de fin : { outcome: 'success' | 'failed' | 'aborted', code }. */
export function outcomeOf(end) {
  const e = end || {};
  if (e.ok && e.valid) return { outcome: 'success', code: null };
  if (e.ok) return { outcome: 'failed', code: 'invalid' };
  const r = e.reason || null;
  return { outcome: r === 'dropped' || r === 'gone' ? 'aborted' : 'failed', code: r };
}
/** « 2,4 km » (une décimale, virgule) ; sous 1 km : « 640 m ». */
export function fmtLen(m) {
  m = Math.max(0, +m || 0);
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`;
}
/** « 1:42 ». */
export function fmtSec(s) { const t = Math.max(0, Math.round(+s || 0)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; }

const REASON_TEXT = {
  invalid: 'temps non classé', early: 'départ anticipé', teleport: 'déplacement instantané', air: 'plané pendant la course',
  timeout: 'temps écoulé', busy: 'autre activité en cours', dropped: 'course abandonnée', gone: 'connexion coupée',
};
const DRAFT_TEXT = {
  too_close: 'Trop près du drapeau précédent.', too_far: 'Trop loin du drapeau précédent.', too_many: `${CP_MAX} drapeaux au plus.`,
  no_vehicle: 'Tracé annulé : il se trace au volant.', no_pos: 'Tracé annulé : position inconnue.', busy: 'Tracé annulé : une autre activité est en cours.',
  no_draft: 'Aucun tracé en cours.', teleport: 'Tracé annulé : déplacement instantané.', air: 'Tracé annulé : un tracé se roule, il ne se plane pas.',
  dropped: 'Tracé interrompu : la connexion a été coupée.',
};

export function createTrack(g) {
  const { ctx, bus, store, markers } = g;
  const ghost = createGhostPlayer(g);
  let phase = 'idle';
  let cur = null;        // tracé ouvert : { code, track, ghost, mine, daily, cps }
  let pending = null;    // code demandé, en attente de son track:info
  let wantJump = false;  // replacement au départ demandé pour le code en attente
  let last = null;       // notre dernier track:info : { req, track, ghost, mine, at }
  let navOk = false;     // la destination 'start' a pu être posée
  let cp = 0, n = 0, startAt = 0;
  let draft = null;      // { n, len, sec, cps }
  let draftAt = 0;       // instant local du premier drapeau
  let finishWait = 0;    // attente du drapeau d'arrivée (performance.now() limite), 0 sinon
  let dropWait = 0;      // abandon de course envoyé : limite d'attente du track:end
  let replay = null;     // { code, until }
  let lastRun = null;    // { code, at }
  let daily = null;      // { x, z, name } départ du Parcours du jour
  let linkUsed = false, photo = false, keyAt = -1e9, hudOn = false, hudT = 0, markSig = '';
  const pseudo = { id: null, title: '', kind: 'run' };
  const stepEv = { label: '', kind: 'goto', x: 0, z: 0, radius: CP_R };

  const now = () => performance.now();
  const touch = () => !!g.touch?.();
  const veh = () => (ctx.player?.mode === 'vehicle' ? ctx.player.vehicle || null : null);
  const photoOn = () => photo || !!ctx.player?.photo?.on;
  // (b) un bandeau dû pendant le mode photo est perdu, pas différé
  const banner = (b) => { if (!photoOn()) bus.emit('ui:banner', { kind: 'info', ms: 4200, ...b }); };
  const carName = (id) => { try { return CAT.VEHICLE_BY_ID?.[id]?.name || ''; } catch { return ''; } };
  const cut = (s, max) => { s = String(s || ''); return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s; };
  const nameOf = (t) => t?.name || 'Tracé';
  const startLabel = () => `Départ : ${nameOf(cur?.track)}`;
  /** Libre : ni mission (active ou conservée), ni course de taxi, ni Chiche, ni poursuite. */
  const free = () => !(g.missions?.active || store.mission || g.busy?.() || store.heat?.wanted);
  const validCps = (c) => Array.isArray(c) && c.every((q) => Array.isArray(q) && fin(q[0]) && fin(q[1]));
  const normCode = (c) => { c = String(c ?? '').trim(); return c.toLowerCase() === 'jour' ? 'jour' : c.toUpperCase(); };

  // ---------------------------------------------------------------- compte à rebours (élément à nous)
  let countEl = null, countK = -1, countHide = 0, goShown = false;
  function showCount(text, go) {
    if (!ctx.uiRoot) return;
    if (!countEl) {
      countEl = document.createElement('div');
      countEl.className = 'gp-count';
      countEl.style.cssText = 'position:absolute;left:50%;top:32%;transform:translate(-50%,-50%);font:900 104px/1 system-ui,sans-serif;letter-spacing:.02em;'
        + 'color:#ffd60a;text-shadow:0 4px 0 rgba(0,0,0,.55),0 0 28px rgba(0,0,0,.45);pointer-events:none;opacity:0;transition:opacity .25s;z-index:4;white-space:nowrap';
      ctx.uiRoot.appendChild(countEl);
    }
    countEl.textContent = text;
    countEl.style.fontSize = go ? '76px' : '104px';
    countEl.style.color = go ? '#ffffff' : '#ffd60a';
    countEl.style.opacity = '1';
    try { countEl.animate?.([{ transform: 'translate(-50%,-50%) scale(1.6)' }, { transform: 'translate(-50%,-50%) scale(1)' }], { duration: 240, easing: 'ease-out' }); } catch { /* sans animation */ }
  }
  function hideCount() { countK = -1; countHide = 0; if (countEl) countEl.style.opacity = '0'; }
  function closeHud() {
    if (!hudOn) return;
    hudOn = false;
    bus.emit('mission:update', { mission: null, step: null, stepIndex: 0, stepCount: 0, text: '', timeLeft: null, distance: 0 });
  }

  // ---------------------------------------------------------------- marqueurs
  const iconFinish = () => ICON.finish ?? ICON.flag;
  function syncMarkers() {
    const sig = `${phase}|${cur?.code || ''}|${cp}|${draft?.n || 0}|${daily ? `${daily.x},${daily.z}` : ''}`;
    if (sig === markSig) return;
    markSig = sig;
    const list = [];
    if (cur && (phase === 'goto' || phase === 'ready')) {
      const c = cur.cps;
      // départ doré à faisceau (le drapeau « suivant » du guidage), passages discrets, arrivée
      list.push({ x: c[0][0], z: c[0][1], color: GOLD, icon: ICON.flag, radius: 8, beamH: 130, beamR: 1.4, range: 1e5, iconSize: 2.8, iconY: 6, star: true });
      for (let i = 1; i < c.length; i++) {
        const end = i === c.length - 1;
        list.push({ x: c[i][0], z: c[i][1], color: WHITE, icon: end ? iconFinish() : ICON.flag, radius: 5, beamH: end ? 60 : 30, beamR: 0.8, range: 900, iconSize: end ? 2.4 : 1.9, iconY: 4.5 });
      }
    } else if (cur && (phase === 'count' || phase === 'run')) {
      const c = cur.cps;
      for (let i = cp + 1; i < c.length; i++) {
        const next = i === cp + 1, end = i === c.length - 1;
        list.push(next
          ? { x: c[i][0], z: c[i][1], color: GOLD, icon: end ? iconFinish() : ICON.flag, radius: CP_R, beamH: 130, beamR: 1.5, range: 1e5, iconSize: 2.8, iconY: 6 }
          : { x: c[i][0], z: c[i][1], color: WHITE, icon: end ? iconFinish() : ICON.flag, radius: 5, beamH: 30, beamR: 0.8, range: 700, iconSize: 1.9, iconY: 4.5 });
      }
    } else if (phase === 'draft' && draft) {
      const c = draft.cps;
      for (let i = 0; i < c.length; i++) {
        const lastOne = i === c.length - 1;
        list.push({ x: c[i][0], z: c[i][1], color: i === 0 ? GOLD : WHITE, icon: ICON.flag, radius: 5, beamH: i === 0 || lastOne ? 70 : 30, beamR: 0.9, range: 1200, iconSize: lastOne ? 2.4 : 1.9, iconY: 4.5 });
      }
    }
    markers.set('track', list);
    // Parcours du jour : visible dans la ville tant qu'aucun tracé n'occupe le joueur
    markers.set('daily', daily && phase === 'idle' ? [{ x: daily.x, z: daily.z, color: DAILY_COLOR, icon: ICON.daily ?? ICON.flag, radius: 6, beamH: 120, beamR: 1.3, range: 3000, iconSize: 2.6, iconY: 6 }] : []);
  }

  // ---------------------------------------------------------------- guidage vers le départ ('goto', 'ready')
  function tryNav() {
    if (!cur) return;
    const s = cur.cps[0];
    g.nav.set(s[0], s[1], startLabel(), 'start');
    navOk = g.nav.dest?.source === 'start';
  }
  /** Sortie LOCALE de 'goto' / 'ready' (rien n'est envoyé) : marqueurs retirés, GPS rendu, code en attente oublié. */
  function leave() {
    pending = null; wantJump = false;
    if (phase !== 'goto' && phase !== 'ready') return false;
    phase = 'idle'; cur = null; navOk = false;
    g.nav.clear('start');
    syncMarkers();
    return true;
  }
  /** Replace le joueur en amont du départ (15-25 m, chaussée carrossable), voiture personnelle à côté. */
  function jumpToStart() {
    const t = cur?.track, c = cur?.cps;
    if (!t || !c || !ctx.player?.teleport) return false;
    let best = null;
    for (const d of [20, 16, 24]) {
      const u = upstreamPoint(c, d);
      if (!u) break;
      let q = null;
      try { q = g.lanePoint(u.x, u.z, 0); } catch { q = null; }
      if (!q || !fin(q.x) || !fin(q.z)) continue;
      const far = Math.hypot(q.x - c[0][0], q.z - c[0][1]);
      // cap de la rue, dans le sens du tracé
      let yaw = fin(q.yaw) ? q.yaw : u.yaw;
      if (Math.cos(yaw - u.yaw) < 0) yaw += Math.PI;
      const cand = { x: q.x, z: q.z, y: q.y, yaw, far };
      if (far >= 12 && far <= 26) { best = cand; break; }
      if (!best || Math.abs(far - 20) < Math.abs(best.far - 20)) best = cand;
    }
    if (!best || best.far > READY_R) {
      // repli : la chaussée du premier drapeau lui-même
      const u = upstreamPoint(c, 0);
      let q = null;
      try { q = g.roadPoint(c[0][0], c[0][1], 60); } catch { q = null; }
      best = { x: q?.x ?? c[0][0], z: q?.z ?? c[0][1], y: q?.y, yaw: u?.yaw ?? 0 };
    }
    try {
      ctx.player.teleport(best.x, best.z, best.yaw, best.y);
      if (!veh()) (g.estate?.bringPersonalCar || g.estate?.ensurePersonalCar)?.();
    } catch (e) { console.warn('[gameplay] tracé : replacement', e); return false; }
    bus.emit('gameplay:arrived', { src: 'track', x: best.x, z: best.z, label: nameOf(t), by: t.by?.name || '' });
    return true;
  }
  function enterGoto(info, req) {
    const t = info.track, c = t?.cps;
    if (!t || !validCps(c) || c.length < 2) return false;
    const isDaily = req === 'jour' || !!t.daily;
    cur = { code: t.code || req, req, track: t, ghost: info.ghost || null, mine: info.mine || null, daily: isDaily, cps: c };
    phase = 'goto'; cp = 0; n = c.length; navOk = false; replay = null;
    markSig = '';
    syncMarkers();
    const p = g.playerPos(), far = Math.hypot(c[0][0] - p.x, c[0][1] - p.z);
    const jumpOk = wantJump && far > JUMP_MIN && free() && !veh()?.mission;
    wantJump = false;
    // (a) en mission gardée : pas de replacement ; les fanions restent et le GPS est posé quand il se libère
    if (jumpOk) jumpToStart();
    tryNav();
    // bandeau : « 2,4 km · record 1:42 en <modèle> »
    const gh = cur.ghost, top = t.top || {};
    const rec = fin(gh?.sec) ? gh.sec : Math.min(fin(top.v?.[0]?.sec) ? top.v[0].sec : Infinity, fin(top.s?.[0]?.sec) ? top.s[0].sec : Infinity);
    let sub = fmtLen(t.len);
    if (fin(rec)) { sub += ` · record ${fmtSec(rec)}`; const car = gh ? carName(gh.car) : ''; if (car) sub += ` en ${car}`; }
    banner({ eyebrow: isDaily ? 'Parcours du jour' : `Tracé de ${t.by?.name || 'la ville'}`, title: cut(nameOf(t), 26), sub });
    return true;
  }
  /** Ouvre un tracé par son code ('jour' = Parcours du jour) : guidage vers le départ dès que sa fiche arrive. */
  function open(code, opts = {}) {
    code = normCode(code);
    if (!code) return false;
    if (phase === 'count' || phase === 'run') { g.toast('Terminez d\'abord votre course.', 'error'); return false; }
    if (phase === 'draft') { g.toast('Terminez d\'abord votre tracé.', 'error'); return false; }
    const t = now();
    pending = code;
    // replacement : le tracé couru dans les 5 dernières minutes, ou le Parcours du jour (pas de voyage rapide général)
    wantJump = !!opts.jump && (code === 'jour' || (!!lastRun && lastRun.code === code && t - lastRun.at < JUMP_RECENT_MS));
    if (opts.link) wantJump = true;
    if (last && (last.req === code || last.track?.code === code) && t - last.at < INFO_KEEP_MS) {
      pending = null;
      return enterGoto(last, code);
    }
    bus.emit('intent:trackGet', { code });
    return true;
  }
  bus.on('track:info', (e) => {
    if (!e) return;
    // seul track:info accepté en phase 'draft' : l'enregistrement, dont le code est neuf
    if (phase === 'draft') { if (e.ok !== false && e.saved) closeDraft(e.track); return; }
    if (phase === 'count' || phase === 'run' || !pending) return;
    if (e.ok === false) { const was = pending; pending = null; if (was) leave(); return; } // le message est celui de net
    const t = e.track;
    if (!t || !(t.code === pending || (pending === 'jour' && (t.daily || t.code === 'jour')))) return; // fiche demandée par la carte
    const req = pending;
    pending = null;
    last = { req, track: t, ghost: e.ghost || null, mine: e.mine || null, at: now() };
    enterGoto(last, req);
  });

  // ---------------------------------------------------------------- départ et course
  /** « Prendre le départ » : au volant, à 28 m au plus du premier drapeau. */
  function start() {
    if (phase !== 'ready' || !cur) return false;
    if (g.missions?.active) { g.toast('Terminez d\'abord votre mission.', 'error'); return false; }
    const why = g.guard('run');
    if (why) { g.toast(why, 'error'); return false; }
    if (g.busy?.()) { g.toast('Terminez d\'abord votre activité en cours.', 'error'); return false; }
    bus.emit('intent:trackRun', { code: cur.code });
    return true;
  }
  bus.on('track:run', (e) => {
    if (!e || !cur || (phase !== 'ready' && phase !== 'goto')) return;
    if (e.code && e.code !== cur.code && !(cur.daily && cur.req === 'jour')) return;
    phase = 'count';
    startAt = fin(e.startAt) ? e.startAt : now() + 3000;
    n = cur.cps.length; cp = 0; goShown = false; countK = -1; dropWait = 0; replay = null;
    g.nav.clear('start'); navOk = false;
    try { g.missions?.untrack?.(); g.advisor?.untrack?.(); } catch (err) { console.warn('[gameplay] tracé', err); }
    if (cur.ghost && ghost.arm(cur.ghost)) ghost.start(startAt);
    syncMarkers();
    hudT = HUD_DT;
  });
  bus.on('track:cp', (e) => {
    if (!e || !cur || (phase !== 'run' && phase !== 'count')) return;
    if (fin(e.i)) cp = Math.max(cp, Math.min(n - 1, e.i));
    syncMarkers();
    hudT = HUD_DT;
  });
  function endRun(e) {
    if (!cur || (phase !== 'count' && phase !== 'run')) return;
    const c = cur, t = c.track, tNow = now();
    phase = 'idle'; cur = null; dropWait = 0;
    ghost.stop(); hideCount(); closeHud();
    g.nav.clear('run');
    syncMarkers();
    lastRun = { code: c.req === 'jour' ? 'jour' : c.code, at: tNow };
    if (e.reason === 'gone') { banner({ title: 'Course interrompue', sub: 'La connexion a été coupée.' }); return; }
    const o = outcomeOf(e), cls = e.cls || null, top = e.top || t.top || {};
    const mine = c.mine && cls ? c.mine[cls] : null;
    const gh = c.ghost ? { name: c.ghost.name || '?', sec: c.ghost.sec } : null;
    if (gh) { const car = carName(c.ghost.car); if (car) gh.car = car; }
    let level = null;
    try { level = g.missions?.levelInfo?.(g.missions.missionsDone?.()) ?? null; } catch { level = null; }
    bus.emit('mission:end', {
      id: 'track:' + c.code, title: nameOf(t), type: 'track', outcome: o.outcome, reason: REASON_TEXT[o.code] || '', code: o.code,
      reward: +e.reward || 0, sec: fin(e.sec) ? e.sec : null, cls, best: e.pb && fin(e.sec) ? e.sec : fin(mine) ? mine : null, pb: !!e.pb, rank: e.rank || 0,
      prev: e.prev || null, roomBest: (cls && top[cls]?.[0]) || top.v?.[0] || top.s?.[0] || null, ghost: gh,
      track: { code: c.code, top, plays: e.plays ?? t.plays ?? 0, valid: !!e.valid, place: e.place ?? null, total: e.total ?? null, daily: !!c.daily },
      next: null, retry: false, level,
    });
    if (e.ok && e.valid) ctx.audio?.play?.('missionSuccess');
    else if (e.ok || (e.reason !== 'dropped' && e.reason !== 'gone')) ctx.audio?.play?.('missionFail');
    replay = { code: lastRun.code, until: tNow + REPLAY_MS };
    // le temps du joueur fait partie de la fiche : la prochaine ouverture la redemande
    if (last && (last.track?.code === c.code)) last.at = -1e9;
  }
  bus.on('track:end', (e) => { if (e) endRun(e); });

  // ---------------------------------------------------------------- création (brouillon)
  /** Commence un tracé : au volant, à l'arrêt. Le premier drapeau est planté par le serveur là où l'on se trouve. */
  function create() {
    if (phase === 'count' || phase === 'run') { g.toast('Terminez d\'abord votre course.', 'error'); return false; }
    if (phase === 'draft') return false;
    const v = veh();
    if (!v) { g.toast('Montez en voiture pour tracer une course.', 'info'); return false; }
    if (Math.abs(v.speed || 0) > START_SPEED) { g.toast('Arrêtez-vous pour planter le départ.', 'info'); return false; }
    if (g.missions?.active) { g.toast('Terminez d\'abord votre mission.', 'error'); return false; }
    const why = g.guard('draft');
    if (why) { g.toast(why, 'error'); return false; }
    if (g.busy?.()) { g.toast('Terminez d\'abord votre activité en cours.', 'error'); return false; }
    bus.emit('intent:trackNew', {});
    return true;
  }
  /** Plante un drapeau là où l'on se trouve. */
  function plant() {
    if (phase !== 'draft') return false;
    bus.emit('intent:trackCp', {});
    return true;
  }
  function endDraft() {
    draft = null; finishWait = 0;
    if (phase === 'draft') phase = 'idle';
    closeHud();
    syncMarkers();
  }
  function closeDraft(t) {
    endDraft();
    banner({ kind: 'gold', eyebrow: 'Tracé enregistré', title: cut(nameOf(t), 26), sub: t?.code ? `Code ${t.code} · lien dans Carte ▸ Tracés` : 'Lien dans Carte ▸ Tracés' });
  }
  /** Suite de finish() une fois le drapeau d'arrivée planté (ou refusé, ou sans réponse). */
  function finishNow() {
    finishWait = 0;
    const d = draft;
    if (phase !== 'draft' || !d) return;
    if (d.n < CP_MIN) { g.toast('Encore un drapeau : il en faut trois.', 'info'); return; }
    if (d.len < LEN_MIN) { g.toast(`Encore ${Math.max(1, Math.ceil(LEN_MIN - d.len))} m : un tracé fait ${LEN_MIN} m au moins.`, 'info'); return; }
    bus.emit('ui:open', { panel: 'map', data: { view: 'trackSave', n: d.n, len: d.len, sec: d.sec } });
  }
  /** Termine le tracé : plante d'abord l'arrivée si l'on est à 80 m ou plus du dernier drapeau, puis demande le nom. */
  function finish() {
    if (phase !== 'draft' || !draft) return false;
    if (finishWait) return true;
    const lastCp = draft.cps[draft.cps.length - 1], p = g.playerPos();
    if (lastCp && Math.hypot(lastCp[0] - p.x, lastCp[1] - p.z) >= FINISH_LEG && draft.n < CP_MAX) {
      finishWait = now() + FINISH_WAIT_MS;
      bus.emit('intent:trackCp', {});
    } else finishNow();
    return true;
  }
  bus.on('track:draft', (e) => {
    if (!e || phase === 'count' || phase === 'run') return;
    const waiting = !!finishWait;
    if (e.ok === false) {
      const gone = !(e.n > 0);
      if (phase !== 'draft') return; // brouillon déjà clos de notre côté (abandon) : rien à dire
      if (gone) {
        endDraft();
        if (e.code === 'dropped') banner({ title: 'Tracé interrompu', sub: 'La connexion a été coupée.' });
        else g.toast(DRAFT_TEXT[e.code] || 'Tracé annulé.', 'error');
        return;
      }
      if (validCps(e.cps) && e.cps.length) draft = { n: e.n, len: +e.len || 0, sec: +e.sec || 0, cps: e.cps };
      // refus du drapeau d'arrivée automatique : muet, le dernier drapeau reste l'arrivée
      if (waiting) finishNow(); else g.toast(DRAFT_TEXT[e.code] || 'Drapeau refusé.', 'error');
      return;
    }
    if (!validCps(e.cps) || !e.cps.length) return;
    if (phase === 'goto' || phase === 'ready') leave();
    if (phase !== 'idle' && phase !== 'draft') return;
    const first = phase !== 'draft';
    draft = { n: e.n || e.cps.length, len: +e.len || 0, sec: +e.sec || 0, cps: e.cps };
    phase = 'draft'; pending = null; replay = null;
    if (first) {
      draftAt = now() - draft.sec * 1000;
      g.toast(touch() ? 'Départ planté : roulez, puis plantez vos drapeaux.' : 'Départ planté : roulez, E plante un drapeau, N termine.', 'success');
    }
    syncMarkers();
    hudT = HUD_DT;
    if (waiting) finishNow();
  });
  /** Abandonne : guidage (local), brouillon ou course (C.TRACK_DROP). */
  function drop() {
    if (phase === 'goto' || phase === 'ready') return leave();
    if (phase === 'draft') { bus.emit('intent:trackDrop', {}); endDraft(); g.toast('Tracé abandonné.', 'info'); return true; }
    if (phase === 'count' || phase === 'run') { bus.emit('intent:trackDrop', {}); if (!dropWait) dropWait = now() + DROP_WAIT_MS; return true; }
    if (pending) { pending = null; wantJump = false; return true; }
    return false;
  }
  // touche N : commencer un tracé, puis le terminer (jamais menu ouvert ni en mode photo)
  bus.on('player:track', () => {
    const t = now();
    if (t - keyAt < KEY_GAP) return;
    keyAt = t;
    if (photoOn()) return;
    try { if (ctx.ui?.isOpen?.()) return; } catch { /* interface indisponible */ }
    if (phase === 'draft') finish(); else create();
  });

  // ---------------------------------------------------------------- lien, Parcours du jour, mode photo
  bus.on('net:welcome', () => {
    if (linkUsed) return;
    linkUsed = true;
    const code = ctx.link?.track;
    if (code && phase === 'idle') open(code, { link: true });
  });
  function setDaily(d) {
    const s = d?.start;
    daily = Array.isArray(s) && fin(s[0]) && fin(s[1]) ? { x: s[0], z: s[1], name: d.name || '' } : null;
    syncMarkers();
  }
  bus.on('track:list', (e) => setDaily(e?.daily));
  bus.on('net:feat', (e) => { const f = e?.feat; if (Array.isArray(f) && !f.includes('daily') && daily) setDaily(null); });
  bus.on('photo:open', () => { photo = true; });
  bus.on('photo:close', () => { photo = false; });

  // ---------------------------------------------------------------- activité, interdits, interactions
  g.activities.push({
    get kind() { return phase === 'draft' ? 'draft' : 'run'; },
    on: () => phase === 'count' || phase === 'run' || phase === 'draft',
    get: () => (phase === 'draft' ? { id: 'track:draft', title: 'Votre tracé', canAbort: true }
      : (phase === 'count' || phase === 'run') && cur ? { id: 'track:' + cur.code, title: nameOf(cur.track), canAbort: true } : null),
    abort: () => drop(),
  });
  g.guards.push((what) => {
    if (what !== 'mission' && what !== 'job' && what !== 'dare' && what !== 'respawn') return null;
    if (phase === 'count' || phase === 'run') return 'Terminez d\'abord votre course.';
    if (phase === 'draft') return 'Terminez d\'abord votre tracé.';
    return null;
  });
  /** Touche E : prendre le départ, planter un drapeau, rejouer, ouvrir le Parcours du jour. */
  function collect(px, pz, out) {
    if (photoOn()) return;
    if (phase === 'ready' && cur) {
      out.push({ d: 0, key: true, text: 'Prendre le départ', sub: nameOf(cur.track), action: start });
      return;
    }
    if (phase === 'draft' && draft) {
      if (veh()) out.push({ d: 0, key: true, text: `Planter un drapeau (${draft.n}/${CP_MAX})`, sub: draft.len < LEN_MIN ? `${Math.round(draft.len)} / ${LEN_MIN} m` : (touch() ? 'Carte ▸ Terminer le tracé' : 'N : terminer le tracé'), action: plant });
      return;
    }
    if (phase !== 'idle') return;
    if (replay) {
      if (now() < replay.until) { const code = replay.code; out.push({ d: 0, key: true, text: 'Rejouer', sub: '', action: () => { replay = null; open(code, { jump: true }); } }); return; }
      replay = null;
    }
    if (daily && !pending) {
      const far = Math.hypot(daily.x - px, daily.z - pz);
      if (far <= DAILY_R) out.push({ d: far / 20, key: true, text: 'Parcours du jour', sub: daily.name || '', action: () => open('jour') });
    }
  }

  // ---------------------------------------------------------------- boucle
  function hud(dt, t) {
    hudT += dt;
    if (hudT < HUD_DT) return;
    hudT = 0;
    const p = g.playerPos();
    if (phase === 'draft' && draft) {
      const k = draft.n;
      pseudo.id = 'track:draft'; pseudo.kind = 'draft';
      pseudo.title = `${k} drapeau${k > 1 ? 'x' : ''} · ${fmtLen(draft.len)}`;
      const lastCp = draft.cps[draft.cps.length - 1];
      stepEv.label = pseudo.title; stepEv.x = lastCp[0]; stepEv.z = lastCp[1];
      const text = draft.len < LEN_MIN ? `${Math.round(draft.len)} / ${LEN_MIN} m` : k < CP_MIN ? 'Encore un drapeau' : touch() ? 'Carte ▸ Terminer le tracé' : 'N : terminer le tracé';
      hudOn = true;
      bus.emit('mission:update', {
        mission: pseudo, step: stepEv, stepIndex: Math.max(0, k - 1), stepCount: CP_MAX, text, timeLeft: null, distance: 0, damage: null, maxDamage: null,
        eyebrow: 'Tracé', elapsed: Math.max(0, (t - draftAt) / 1000), reward: 0, rival: null, mine: null,
      });
      return;
    }
    if (!cur) return;
    const c = cur.cps, i = Math.min(n - 1, cp + 1), to = c[i];
    const started = phase === 'run';
    const label = i === n - 1 ? 'Arrivée' : `Drapeau ${i}/${n - 1}`;
    const text = started ? label : `Départ dans ${Math.max(1, Math.ceil((startAt - t) / 1000))}…`;
    const gh = cur.ghost;
    let rival = null;
    if (gh) { rival = { name: gh.name || '?', sec: gh.sec }; const car = carName(gh.car); if (car) rival.car = car; }
    const mine = cur.mine ? (fin(cur.mine.v) && fin(cur.mine.s) ? Math.min(cur.mine.v, cur.mine.s) : fin(cur.mine.v) ? cur.mine.v : fin(cur.mine.s) ? cur.mine.s : null) : null;
    pseudo.id = 'track:' + cur.code; pseudo.kind = 'run'; pseudo.title = nameOf(cur.track);
    stepEv.label = label; stepEv.x = to[0]; stepEv.z = to[1];
    hudOn = true;
    bus.emit('mission:update', {
      mission: pseudo, step: stepEv, stepIndex: Math.max(0, i - 1), stepCount: Math.max(1, n - 1), text, timeLeft: null,
      distance: Math.hypot(to[0] - p.x, to[1] - p.z), damage: null, maxDamage: null,
      eyebrow: cur.daily ? 'Parcours du jour' : 'Tracé', elapsed: started ? Math.max(0, (t - startAt) / 1000) : null, reward: 0, rival, mine,
    });
  }
  function update(dt) {
    const t = now();
    if (phase === 'idle') return;
    if (phase === 'goto' || phase === 'ready') {
      if (!cur) { phase = 'idle'; return; }
      const d = g.nav.dest;
      if (navOk) {
        // destination disparue ou remplacée sans nous (téléphone, carte, mission suivie) : retour à 'idle', sans toast
        if (!d || d.source !== 'start' || d.label !== startLabel()) { leave(); return; }
      } else if (!d) tryNav(); // le GPS vient de se libérer
      const p = g.playerPos(), s = cur.cps[0];
      const near = !!veh() && Math.hypot(s[0] - p.x, s[1] - p.z) <= READY_R;
      if (near !== (phase === 'ready')) phase = near ? 'ready' : 'goto';
      return;
    }
    if (phase === 'draft') {
      if (finishWait && t > finishWait) finishNow();
      hud(dt, t);
      return;
    }
    // 'count' et 'run'
    if (dropWait && t > dropWait) { endRun({ ok: false, reason: 'dropped' }); return; }
    const left = startAt - t;
    if (left > 0) { const k = Math.ceil(left / 1000); if (k !== countK && k <= 3) { countK = k; showCount(String(k), false); } }
    else {
      if (phase === 'count') phase = 'run';
      if (!goShown) { goShown = true; if (left > -1500) { showCount('Partez !', true); countHide = t + 1300; } }
      else if (countHide && t > countHide) hideCount();
    }
    ghost.update(t);
    const c = cur.cps, i = Math.min(n - 1, cp + 1);
    g.nav.set(c[i][0], c[i][1], i === n - 1 ? 'Arrivée' : `Drapeau ${i}/${n - 1}`, 'run'); // sans effet si le ruban y mène déjà
    hud(dt, t);
  }

  const api = {
    get phase() { return phase; },
    /** Vue du tracé ouvert (guidage, départ, course), sinon null. */
    get track() { return cur ? cur.track : null; },
    /** Dernier drapeau franchi (0 = départ) ; en brouillon : nombre de drapeaux plantés. */
    get cp() { return phase === 'draft' ? draft?.n || 0 : cp; },
    get n() { return phase === 'draft' ? draft?.n || 0 : cur ? n : 0; },
    get len() { return phase === 'draft' ? draft?.len || 0 : cur?.track?.len || 0; },
    get startAt() { return phase === 'count' || phase === 'run' ? startAt : null; },
    create, plant, finish, drop, open, start,
  };
  return { update, collect, api, ghost };
}
