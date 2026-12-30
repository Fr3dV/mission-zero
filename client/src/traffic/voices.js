// Trafic — la rue vous répond (contrat v7, chantier V5) : choix du témoin et de la réplique, débit, silences,
// mémoire de quartier. Les bulles sont dessinées par speech.js ; l'audio dit la phrase sur `witness:say` (audio/street.js).
//
// Règle d'attribution commune (v6) : seul le véhicule du joueur local fait parler la rue.
// Débit : une réplique par 2,2 s, 8 s par piéton, aucune répétition parmi les 20 dernières ; muet si un panneau est
// ouvert, en mode photo, si prefs.voices === false ou prefs.quiet, ou si la capacité `voices` manque (relue à chaque
// net:feat) ; après un piéton renversé : 6 s et 30 m où seules les répliques inquiètes et gentilles (`worried`) sortent.
//
// Mémoire de quartier : grille de 128 m, niveau 0..1 par case (+ 0,34 par objet fauché, + 0,5 par piéton renversé,
// + 0,25 par choc contre une voiture), décroissance linéaire en 120 s. Une case qui atteint 1 est « en pagaille »
// jusqu'à ce que son niveau retombe à 0 : les piétons y esquivent 1,5 fois plus tôt (T.dodgeK, lu par pedestrians.js).
//
// Fonctions pures exportées (testées sous Node) : pickLine, pagaille, pagailleAdd, pagailleHot.
import * as L from '../../../shared/lines.js';
import * as CORE from '../../../shared/content-core.js';
import { createSpeech } from './speech.js';

// Table de secours (tant que shared/lines.js est vide, ou pour une clé qui y manquerait).
const nb = (list) => list.map((s) => s.replace(/ ([!?])/g, ' $1'));
const SECOURS = {
  dodge: nb(['Hé ! Le trottoir !', 'Attention, voyons !', 'On regarde devant soi !']),
  near: nb(['C\'était moins une !', 'Ouh là, tout près !']),
  drift: nb(['Oh la glissade !', 'Quel dérapage !']),
  bank: nb(['Bravo l\'artiste !', 'Encore, encore !']),
  air: nb(['Ça décolle !', 'Elle a des ailes ?']),
  prop: nb(['Hé, le mobilier !', 'Ça va coûter cher !']),
  prop_terrasse: nb(['Mon café !', 'Ma table !']),
  prop_lamp: nb(['Qui a éteint ?', 'Le lampadaire !']),
  jack: nb(['Ma voiture !', 'Rendez-la-moi !']),
  wanted: nb(['C\'est lui, là !', 'Les képis arrivent !']),
  escape: nb(['Filé comme le vent !', 'Ni vu ni connu !']),
  bust: nb(['Fin de la balade !', 'Attrapé !']),
  horn: nb(['Oui, oui, on a entendu !', 'Pas si fort !']),
  luxury: nb(['La vache, une {voiture} !', 'Jolie, la {voiture} !']),
  wreck: nb(['Elle a bien vécu…', 'Un garage, vite !']),
  hello_day: nb(['Bonjour !', 'Belle journée, non ?']),
  hello_night: nb(['Bonsoir !', 'Belle nuit, non ?']),
  legend: nb(['Mais c\'est {pseudo} !', 'Une légende, ici !']),
  rain: nb(['Mon parapluie !', 'Ça mouille !']),
  glide: nb(['Il vole !', 'Regardez, là-haut !']),
  birds: nb(['Pauvres pigeons !', 'Quelle envolée !']),
  worried: nb(['Ça va, monsieur ?', 'Rien de cassé ?', 'Vous allez bien ?']),
  pagaille: nb(['Encore lui !', 'Tous aux abris !']),
};
const LINES = L.LINES && Object.keys(L.LINES).length ? L.LINES : SECOURS;
const MOOD = {
  dodge: 'angry', near: 'angry', drift: 'surprised', bank: 'happy', air: 'surprised', prop: 'angry', prop_terrasse: 'angry',
  prop_lamp: 'surprised', jack: 'angry', wanted: 'surprised', escape: 'happy', bust: 'surprised', horn: 'angry', luxury: 'happy',
  wreck: 'surprised', hello_day: 'happy', hello_night: 'happy', legend: 'happy', rain: 'surprised', glide: 'surprised',
  birds: 'surprised', worried: 'worried', pagaille: 'angry',
};
const GAP = 2.2, PED_GAP = 8, RECENT = 20, HUSH_SEC = 6, HUSH_R = 30, WITNESS_R = 25;

/**
 * Choisit une réplique de `table[key]` : variables `{nom}` remplacées par vars.nom (une réplique dont la variable
 * manque est écartée), longueur finale <= 40, jamais une des `recent`. Rend null si rien ne convient.
 */
export function pickLine(table, key, vars, recent, rand = Math.random) {
  const list = table && table[key];
  if (!Array.isArray(list) || !list.length) return null;
  const ok = [];
  for (const raw of list) {
    if (typeof raw !== 'string') continue;
    let miss = false;
    const s = raw.replace(/\{(\w+)\}/g, (m, k) => { const v = vars && vars[k]; if (v == null || v === '') { miss = true; return ''; } return String(v); });
    if (miss || !s || s.length > 40 || (recent && recent.includes(s)) || ok.includes(s)) continue;
    ok.push(s);
  }
  if (!ok.length) return null;
  return ok[Math.min(ok.length - 1, Math.max(0, Math.floor(rand() * ok.length)))];
}

export const PAG_CELL = 128, PAG_SEC = 120, PAG_MAX = 64;
const lifeOf = (text) => Math.max(2.2, 1.1 + text.length / 14);     // s : la bulle reste le temps de la phrase dite
const cellKey = (x, z) => Math.floor(x / PAG_CELL) * 65536 + Math.floor(z / PAG_CELL);
/** Niveau (0..1) de la case de (x, z) à l'instant t (s) : décroissance linéaire jusqu'à 0 en 120 s. */
export function pagaille(cells, x, z, t) {
  const c = cells.get(cellKey(x, z));
  return c ? Math.max(0, c.lv - (t - c.t) / PAG_SEC) : 0;
}
/** Ajoute `amount` au niveau de la case (plafond 1) ; table bornée à 64 cases, la plus ancienne sort. Rend le niveau. */
export function pagailleAdd(cells, x, z, amount, t) {
  const k = cellKey(x, z);
  let c = cells.get(k);
  const cur = c ? Math.max(0, c.lv - (t - c.t) / PAG_SEC) : 0;
  if (c) cells.delete(k);
  if (!c || cur <= 0) c = { lv: 0, t, hot: false, said: false, back: false, leftT: undefined }; // nouvel épisode
  c.lv = Math.min(1, cur + amount); c.t = t;
  if (c.lv >= 1) c.hot = true;
  cells.set(k, c);
  while (cells.size > PAG_MAX) cells.delete(cells.keys().next().value);
  return c.lv;
}
/** La case est-elle « en pagaille » (a atteint 1 et n'est pas encore retombée à 0) ? */
export function pagailleHot(cells, x, z, t) {
  const c = cells.get(cellKey(x, z));
  return !!c && c.hot && c.lv - (t - c.t) / PAG_SEC > 0;
}

export function createVoices(T) {
  const { ctx } = T, bus = ctx.bus, store = ctx.store || {};
  const low = ctx.quality === 'low';
  const stats = { said: 0, dropped: 0, cells: 0, factor: 1, last: '', lastKey: '' };
  const recent = [], hush = [], cells = new Map(), luxT = new WeakMap();
  let total = 0;
  for (const k in LINES) total += Array.isArray(LINES[k]) ? LINES[k].length : 0;
  const recentMax = Math.min(RECENT, Math.floor(total / 2));
  let speech = null, featOn = false, photo = false, lastSay = -99, scanT = 0.5;
  let driftArmed = true, glideSaid = false, wasWanted = false, jackT = 0, ejected = null, pendW = null;
  let wreckT = -99, helloT = -99, stillT = 0, lastX = NaN, lastZ = NaN, curCell = NaN, crashT = -99;

  T.pagHot = 0;
  T.dodgeK = (x, z) => (pagailleHot(cells, x, z, T.now) ? 1.5 : 1);
  // conducteur éjecté (vol de voiture) : retenu pour la réplique `jack`
  const spawn0 = T.spawnEjected;
  if (spawn0) T.spawnEjected = (...a) => { const p = spawn0(...a); if (p) ejected = { p, t: T.now }; return p; };

  const prefs = () => (ctx.ui && ctx.ui.prefs) || null;
  function refreshFeat(e) { const f = (e && e.feat) || store.feat; featOn = Array.isArray(f) && f.includes('voices'); }
  function canSpeak() {
    if (!featOn || photo) return false;
    const a = ctx.arms; if (a && (a.radio || (a.hud && a.hud.visible))) return false; // mission d'agent : la rue se tait pendant la radio et les combats
    const ui = ctx.ui, p = ui && ui.prefs;
    if (p && (p.voices === false || p.quiet)) return false;
    if (ui && ((ui.isOpen && ui.isOpen()) || (ui.photo && ui.photo.on))) return false;
    return !(ctx.player && ctx.player.photo && ctx.player.photo.on);
  }
  const mine = (v) => { const pl = ctx.player; return !!v && !!pl && pl.mode === 'vehicle' && pl.vehicle === v; };
  function hushed(x, z) {
    for (let i = 0; i < hush.length; i++) { const h = hush[i]; if (T.now < h.until && (x - h.x) * (x - h.x) + (z - h.z) * (z - h.z) < HUSH_R * HUSH_R) return true; }
    return false;
  }
  const speakerOk = (p) => !!p && p.active && T.now - (p.saidT === undefined ? -99 : p.saidT) >= PED_GAP;
  /** Témoin : piéton actif, debout, à maxD au plus de (ex, ez), du même niveau (sauf flat), dans le champ ; le plus proche de (bx, bz). */
  function witness(ex, ez, ey, maxD, flat, exclude, bx, bz) {
    const list = T.peds;
    let best = null, bd = Infinity;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p.active || p === exclude || (p.mode !== 0 && p.mode !== 4) || p.pick === T.now) continue;
      const dx = p.x - ex, dz = p.z - ez;
      if (dx * dx + dz * dz > maxD * maxD) continue;
      if (!flat && (p.y - ey >= 2.5 || ey - p.y >= 2.5)) continue;
      if (!speakerOk(p) || !T.inView(p.x, p.z, p.y + 1.6)) continue;
      const sx = p.x - bx, sz = p.z - bz, s = sx * sx + sz * sz;
      if (s < bd) { bd = s; best = p; }
    }
    return best;
  }
  function vars() {
    const pl = ctx.player, v = pl && pl.mode === 'vehicle' ? pl.vehicle : null, me = store.me;
    return { voiture: v && v.spec && v.spec.name, pseudo: me && me.name ? String(me.name).slice(0, 16) : '' };
  }
  function lineFor(key, rec) {
    let k = key;
    if (!(LINES[k] && LINES[k].length) && !SECOURS[k]) k = key.split('_')[0];
    const v = vars();
    return pickLine(LINES, k, v, rec) || (LINES !== SECOURS ? pickLine(SECOURS, k, v, rec) : null);
  }
  function utter(p, key, mood, o) {
    const text = lineFor(key, recent);
    if (!text) return false;
    if (!speech) speech = createSpeech(ctx, low ? 3 : 6);
    mood = mood || MOOD[key] || MOOD[key.split('_')[0]] || 'surprised';
    speech.say(p.group, text, mood, { mute: true, life: lifeOf(text) });
    if (p.seed === undefined) p.seed = (Math.random() * 0x7fffffff) | 0;
    p.saidT = T.now; lastSay = T.now;
    recent.push(text); while (recent.length > recentMax) recent.shift();
    if (T.look) T.look(p, (o && o.sec) || 2, o && o.pose);
    stats.said++; stats.last = text; stats.lastKey = key;
    bus.emit('witness:say', { text, mood, x: p.x, y: p.y, z: p.z, seed: p.seed, ped: p });
    return true;
  }
  const NONE = {};
  /** Demande une réplique `key` ; o : { x, z, y (lieu), ped (qui parle), exclude, maxD, flat, pose, sec }. Rend le piéton qui a parlé, ou null. */
  function request(key, o) {
    o = o || NONE;
    if (!canSpeak() || T.now - lastSay < GAP) { stats.dropped++; return null; }
    const here = o.x === undefined, ex = here ? T.fx : o.x, ez = here ? T.fz : o.z, ey = o.y === undefined ? T.fy : o.y;
    const calm = key !== 'worried';
    if (calm && hushed(ex, ez)) { stats.dropped++; return null; }
    let p = o.ped && speakerOk(o.ped) ? o.ped : null;
    if (!p) {
      // événement sans lieu propre : on préfère un témoin un peu en avant du joueur (lisible au volant)
      const lead = here ? Math.min(12, T.vF * 0.5) : 0;
      p = witness(ex, ez, ey, o.maxD || WITNESS_R, !!o.flat, o.exclude, ex + T.vdx * lead, ez + T.vdz * lead);
    }
    if (!p || (calm && hushed(p.x, p.z)) || !utter(p, key, o.mood, o)) { stats.dropped++; return null; }
    return p;
  }
  const mess = (x, z, amount) => {
    if (!isFinite(x) || !isFinite(z)) { x = T.fx; z = T.fz; }
    if (pagailleAdd(cells, x, z, amount, T.now) >= 1) { let n = 0; for (const c of cells.values()) if (c.hot) n++; T.pagHot = stats.cells = n; }
  };

  // ---------------------------------------------------------------- déclencheurs
  const on = (name, fn) => bus.on(name, (e) => { try { fn(e || NONE); } catch (err) { console.warn('[traffic] voix', name, err); } });
  on('net:feat', (e) => { refreshFeat(e); if (!featOn && speech) speech.clear(); });
  on('net:welcome', () => refreshFeat());
  on('photo:open', () => { photo = true; if (speech) speech.clear(); });
  on('photo:close', () => { photo = false; });
  on('ui:prefs', (e) => { if (speech && (e.voices === false || e.quiet)) speech.clear(); });
  on('pedestrian:dodge', (e) => {
    if (!mine(e.vehicle)) return;
    const p = e.pedestrian;
    request('dodge', { ped: p && p.active && T.inView(p.x, p.z, p.y + 1.6) ? p : null }); // celui qui a esquivé, s'il est encore à l'image
  });
  on('traffic:nearMiss', (e) => { if (!e.vehicle || mine(e.vehicle)) request('near'); });
  on('style:trick', (e) => {
    if (e.kind !== 'drift' || typeof e.sec !== 'number') return;
    if (e.sec < 1.5) { driftArmed = true; return; }
    if (driftArmed) { driftArmed = false; request('drift'); }
  });
  on('style:bank', (e) => {
    if (!(e.pts >= 5000) || !canSpeak() || hushed(T.fx, T.fz)) return;
    const first = request('bank', { pose: 'clap', sec: 2 });
    let n = 0;
    if (first) { first.pick = T.now; n = 1; }
    while (n < 3) {
      const q = witness(T.fx, T.fz, T.fy, WITNESS_R, false, null, T.fx, T.fz);
      if (!q) break;
      q.pick = T.now; n++;
      if (T.look) T.look(q, 2, 'clap');
    }
    if (n && ctx.audio && ctx.audio.play) ctx.audio.play('applause', { n, x: T.fx, z: T.fz });
  });
  on('vehicle:landed', (e) => { if (mine(e.vehicle) && e.airTime >= 0.6) request('air'); });
  on('world:propBroken', (e) => {
    if (!mine(e.vehicle)) return;
    mess(e.x, e.z, 0.34);
    const key = e.kind === 'terrasse' ? 'prop_terrasse' : e.tag === 'lamp' || e.tag === 'feu' ? 'prop_lamp' : 'prop';
    request(key, isFinite(e.x) && isFinite(e.z) ? { x: e.x, z: e.z } : NONE);
  });
  on('vehicle:carjack', (e) => { if (e.by === 'local') jackT = 0.12; });
  on('heat:change', (e) => { const w = !!e.wanted; if (w && !wasWanted) request('wanted', { pose: 'point', sec: 1.5 }); wasWanted = w; });
  on('heat:escape', () => { wasWanted = false; request('escape'); });
  on('heat:bust', () => { wasWanted = false; request('bust'); });
  on('player:horn', (e) => { if (isFinite(e.x) && isFinite(e.z)) request('horn', { x: e.x, z: e.z, maxD: 12 }); });
  on('env:weather', (e) => { if (e.name === 'rain') request('rain'); });
  on('player:glideEnd', () => { glideSaid = false; });
  on('birds:scatter', (e) => { if ((!e.vehicle || mine(e.vehicle)) && Math.random() < 1 / 3) request('birds', { x: e.x, z: e.z }); });
  on('pedestrian:hit', (e) => {
    if (e.severity !== 'knockdown' || !isFinite(e.x) || !isFinite(e.z)) return;
    // ton : autour d'un piéton tombé, 6 s sans réplique drôle — quel que soit le fautif
    hush.push({ x: e.x, z: e.z, until: T.now + HUSH_SEC });
    if (hush.length > 6) hush.shift();
    if (!mine(e.vehicle)) return;
    mess(e.x, e.z, 0.5);
    const o = { x: e.x, z: e.z, y: e.y, exclude: e.pedestrian };
    if (!request('worried', o)) pendW = { o, until: T.now + 4 }; // débit atteint : un voisin s'inquiétera dans les secondes qui suivent
  });
  const crash = (e, other) => {
    if (!mine(e.vehicle) || !other || !(e.impact > 9) || T.now - crashT < 0.5) return;
    crashT = T.now; mess(e.x, e.z, 0.25);
  };
  on('vehicle:crash', (e) => crash(e, e.other));
  on('vehicle:hit', (e) => crash(e, e.by));

  // ---------------------------------------------------------------- scrutation (1 Hz)
  function scan() {
    refreshFeat();
    const now = T.now, pl = ctx.player;
    let hot = 0;
    for (const [k, c] of cells) { if (c.lv - (now - c.t) / PAG_SEC <= 0) cells.delete(k); else if (c.hot) hot++; }
    T.pagHot = stats.cells = hot;
    stats.factor = hot ? T.dodgeK(T.fx, T.fz) : 1;
    while (hush.length && hush[0].until <= now) hush.shift();
    if (!featOn || !canSpeak()) { if (!featOn && speech && speech.count) speech.clear(); return; }
    if (pendW) { if (now > pendW.until || request('worried', pendW.o)) pendW = null; }
    // retour dans une case en pagaille quittée depuis plus de 10 s : une réplique par case et par épisode
    const ck = cellKey(T.fx, T.fz);
    if (ck !== curCell) {
      const old = cells.get(curCell);
      if (old) { old.leftT = now; old.back = false; }
      curCell = ck;
      const c = cells.get(ck);
      if (c && c.hot && !c.said && c.leftT !== undefined && now - c.leftT > 10) c.back = true;
    }
    const cc = hot ? cells.get(ck) : null;
    if (cc && cc.back && !cc.said && request('pagaille')) cc.said = true;
    if (!pl) return;
    if (pl.gliding) { if (!glideSaid && request('glide', { maxD: 60, flat: true })) glideSaid = true; } else glideSaid = false;
    const moved = Math.hypot(T.fx - lastX, T.fz - lastZ);
    lastX = T.fx; lastZ = T.fz;
    if (pl.mode === 'vehicle' && pl.vehicle) {
      const v = pl.vehicle, sp = Math.abs(v.speed || 0);
      stillT = 0;
      if (sp < 4 && v.spec && v.spec.price >= 150000 && now - (luxT.get(v) || -99) >= 60) { if (request('luxury')) luxT.set(v, now); }
      else if (v.damage > 0.6 && now - wreckT >= 60 && request('wreck')) wreckT = now;
    } else if (!pl.gliding) {
      stillT = moved < 0.3 ? stillT + 1 : 0;
      if (stillT >= 2 && now - helloT >= 20) {
        const h = store.timeOfDay, day = typeof h !== 'number' || (h >= 6.5 && h <= 20.5);
        let stars = 0;
        try { stars = CORE.starsFor ? CORE.starsFor(store.me && store.me.stats && store.me.stats.missionsDone) : 0; } catch (err) { /* sans étoiles */ }
        const key = stars > 0 && Math.random() < 1 / 3 ? 'legend' : day ? 'hello_day' : 'hello_night';
        if (request(key, { maxD: 3 })) helloT = now;
      }
    }
  }

  function update(dt) {
    if (jackT > 0 && (jackT -= dt) <= 0) {
      const p = ejected && T.now - ejected.t < 1.5 && ejected.p.active ? ejected.p : null;
      request('jack', p ? { ped: p, x: p.x, z: p.z } : NONE);
    }
    if ((scanT -= dt) <= 0) { scanT = 1; scan(); }
    if (speech) speech.update(dt, ctx.camera);
  }

  const api = {
    canSpeak, hushed, lines: () => lastSay,                             // pour chatter.js : mêmes silences, dernière réplique (T.now)
    /** Mise au point : force une réplique (clé, humeur facultative) sur le piéton debout le plus proche, sans débit ni silence. */
    say(mood, key) {
      key = key || 'dodge';
      let best = null, bd = 80 * 80;
      for (const p of T.peds) {
        if (!p.active || (p.mode !== 0 && p.mode !== 4)) continue;
        const d = (p.x - T.fx) * (p.x - T.fx) + (p.z - T.fz) * (p.z - T.fz) + (T.inView(p.x, p.z, p.y + 1.6) ? 0 : 3600);
        if (d < bd) { bd = d; best = p; }
      }
      if (!best) return false;
      const text = lineFor(key, null);
      if (!text) return false;
      if (!speech) speech = createSpeech(ctx, low ? 3 : 6);
      mood = mood || MOOD[key] || 'surprised';
      if (best.seed === undefined) best.seed = (Math.random() * 0x7fffffff) | 0;
      speech.say(best.group, text, mood, { mute: true, life: lifeOf(text) });
      if (T.look) T.look(best, 2);
      stats.said++; stats.last = text; stats.lastKey = key;
      bus.emit('witness:say', { text, mood, x: best.x, y: best.y, z: best.z, seed: best.seed, ped: best });
      return text;
    },
    stats,
    get bubbles() { return speech ? speech.count : 0; },
    get sprites() { return speech ? speech.size : 0; },
    level: (x, z) => pagaille(cells, x === undefined ? T.fx : x, z === undefined ? T.fz : z, T.now),
  };
  return { update, api, dispose() { if (speech) speech.dispose(); speech = null; } };
}
