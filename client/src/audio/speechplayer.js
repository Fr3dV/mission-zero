// Audio : lecteur de paroles des passants. Les phrases sont dites par les voix françaises DÉJÀ INSTALLÉES sur
// l'appareil (API standard speechSynthesis) : rien à télécharger, rien à payer, aucun texte envoyé en ligne (seules
// les voix localService === true sont employées ; sans voix choisie, rien n'est dit).
//
// createSpeechPlayer({ synth, listener, prefs, volume, duck, + facultatifs }) -> {
//   ready        au moins une voix française locale, et le geste du joueur a été reçu
//   state        'ok' | 'novoice' | 'locked' (geste attendu) | 'sick' (moteur en panne, réessai plus tard) | 'muted' | 'off'
//   voicesCount  nombre de voix distinctes retenues
//   say(text, { voice, mood, priority, x, y, z, follow, gain, onstart, onend }) -> poignée | null
//   stop(poignée, raison?)   stopAll(raison?)   level(poignée) 0..1   busy   playing   castOf(id)   voices   stats   dispose()
// }
// say() rend null quand la phrase ne sera pas dite (pas de voix, trop loin, préférence, photo, onglet caché, file
// pleine…) : l'appelant joue alors le babil. Une phrase acceptée mais jamais commencée finit par onend(raison) sans
// onstart. onend est appelé exactement une fois ; raisons : 'end', et sinon 'stop', 'far', 'lost', 'preempted',
// 'expired', 'muted', 'locked', 'timeout', 'error', 'interrupted', 'dispose'.
//
// Limites de l'API et réponses : une phrase à la fois pour toute la page -> file courte avec priorités ('danger' >
// 'react' > 'line' > 'talk') ; volume fixé au départ -> distance, habitacle et volume général lus au départ de chaque
// phrase, et arrêt au mot suivant quand on s'éloigne ; ni panoramique ni Web Audio -> `duck` baisse le reste ;
// onend parfois perdu -> gardes ; voix livrées en retard -> voiceschanged ; geste requis -> amorce au premier geste.
//
// Valeurs communes : `prefs`, `volume`, `listener`, `cabin`, `muted` acceptent une valeur ou une fonction (relue à
// chaque usage). speechDeps(ctx) les prépare depuis le contexte du jeu ; insertDuck(ac, noeuds, sortie) crée `duck`.

export const RANGE = 32, RANGE_IOS = 18;   // m : portée (iPhone : portée courte, le volume par phrase pourrait y être ignoré — non vérifié)
const NEAR = 12;                           // m : plein volume jusque-là (les conversations se tiennent souvent de 14 à 22 m de la caméra)
const BOOST = 1.45;                        // les voix atteignent leur maximum dès 70 % du volume général (réglage de départ)
const DUCK = 0.3;                          // niveau de la musique et de la rue pendant une phrase proche
const MIN_VOL = 0.07;                      // part (hors volume général) au-dessous de laquelle la phrase n'est pas dite
const FAR_K = 1.15;                        // marge avant l'arrêt d'une phrase en cours
const TICK = 80, GAP = 120, GAP_CUT = 60;  // ms : surveillance, silence entre deux phrases, silence après une coupure
const START_FIRST = 2500, START = 1500;    // ms : attente du début (la toute première est plus lente : le moteur s'éveille)
const CUT_MAX = 320;                       // ms : une coupure propre attend la fin du mot, jamais plus que cela
const SICK_AFTER = 3, SICK_MS = 45000;     // pannes de suite avant de se mettre au repos, durée du repos
const PRIME_MS = 700;                      // ms : durée maximale de l'amorce
const QUEUE_MAX = 3, SEG_MAX = 140;        // phrases en attente ; longueur (signes) au-delà de laquelle on découpe
const PITCH_MIN = 0.8, PITCH_MAX = 1.3, RATE_MIN = 0.85, RATE_MAX = 1.25;
const PRIO = { talk: 0, line: 1, react: 2, danger: 3 };
const WAIT = [6000, 2500, 1500, 1200];     // ms : attente admise dans la file, par priorité (une réaction tardive n'a plus de sens)
const MOOD_PRIO = { angry: 2, surprised: 2, worried: 2 };
const MOOD_VOICE = { angry: [0.96, 1.06], happy: [1.05, 1.03], surprised: [1.09, 1.05], worried: [0.98, 0.95] }; // hauteur, débit

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const val = (v, d) => { const r = typeof v === 'function' ? v() : v; return r === undefined || r === null ? d : r; };

// ------------------------------------------------------------------------------------------------ voix de l'appareil
// Prénoms connus : genre, âge (0 enfant, 1 jeune, 2 adulte, 3 âgé), timbre (1 naturel, 0 très synthétique).
const KNOWN = {
  // Mac et iPhone
  thomas: ['m', 2, 1], jacques: ['m', 2, 0], nicolas: ['m', 2, 1], daniel: ['m', 2, 1], amelie: ['f', 2, 1], audrey: ['f', 2, 1], aurelie: ['f', 2, 1],
  marie: ['f', 2, 1], virginie: ['f', 2, 1], chantal: ['f', 2, 1], aude: ['f', 2, 1],
  eddy: ['m', 1, 0], reed: ['m', 2, 0], rocko: ['m', 2, 0], flo: ['f', 1, 0], sandy: ['f', 2, 0], shelley: ['f', 1, 0], grandma: ['f', 3, 0], grandpa: ['m', 3, 0],
  // Windows
  hortense: ['f', 2, 1], julie: ['f', 1, 1], paul: ['m', 2, 1], caroline: ['f', 2, 1], claude: ['m', 2, 1], nathalie: ['f', 2, 1], guillaume: ['m', 2, 1],
  // Android (codes des voix du moteur courant ; genres supposés, non vérifiés sur un appareil)
  vlf: ['f', 2, 1], fra: ['f', 2, 1], frc: ['f', 1, 1], frb: ['m', 2, 1], frd: ['m', 2, 1],
};
const NOVELTY = /\b(albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|good news|hysterical|jester|organ|pipe organ|superstar|trinoids|whisper|wobble|zarvox|junior|ralph|fred|kathy)\b/;
const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Fiche d'une voix : { v, uri, lang, base, g, age, natural, bonus } ou null si elle est écartée (en ligne, autre langue, fantaisie). */
export function describeVoice(v) {
  if (!v || v.localService !== true) return null;
  const lang = String(v.lang || '').replace(/_/g, '-');
  if (!/^fr(-|$)/i.test(lang)) return null;
  const n = plain(v.name);
  if (NOVELTY.test(n)) return null;
  const words = n.split(/[^a-z]+/);
  const key = words.find((w) => Object.hasOwn(KNOWN, w));
  const k = key ? KNOWN[key] : null;
  const g = k ? k[0] : /\b(female|femme|feminin)/.test(n) ? 'f' : /\b(male|homme|masculin)/.test(n) ? 'm' : '';
  return { v, uri: v.voiceURI || v.name, name: v.name, lang, fr: /^fr(-fr)?$/i.test(lang), base: key || n, g, age: k ? k[1] : 2,
    natural: k ? k[2] === 1 : true, bonus: /premium|amelioree|enhanced|natural/.test(n) };
}
/**
 * Voix retenues : françaises, locales, sans fantaisie, une seule fiche par « personne » (la française de France, la
 * meilleure qualité). Les voix de robot ne servent que si l'appareil n'a aucune voix naturelle du même genre.
 */
export function pickVoices(list) {
  const by = new Map();
  for (const v of list || []) {
    const d = describeVoice(v); if (!d) continue;
    const o = by.get(d.base), sc = (x) => (x.fr ? 2 : 0) + (x.bonus ? 1 : 0);
    if (!o || sc(d) > sc(o) || (sc(d) === sc(o) && d.uri < o.uri)) by.set(d.base, d);
  }
  const all = [...by.values()], good = new Set(all.filter((d) => d.natural).map((d) => d.g));
  return all.filter((d) => d.natural || !good.has(d.g)).sort((a, b) => (a.uri < b.uri ? -1 : a.uri > b.uri ? 1 : 0));
}

// Distribution de secours, si l'appelant ne donne pas VOICES (shared/voices-script.js).
export const DEFAULT_CAST = [
  { id: 'v1', g: 'm', age: 2, pitch: 1, rate: 1 }, { id: 'v2', g: 'f', age: 2, pitch: 1.05, rate: 1.02 }, { id: 'v3', g: 'f', age: 1, pitch: 1.15, rate: 1.08 },
  { id: 'v4', g: 'm', age: 3, pitch: 0.88, rate: 0.92 }, { id: 'v5', g: 'f', age: 3, pitch: 0.95, rate: 0.93 }, { id: 'v6', g: 'm', age: 1, pitch: 1.1, rate: 1.08 },
  { id: 'v7', g: 'f', age: 0, pitch: 1.32, rate: 1.06 }, { id: 'v8', g: 'm', age: 2, pitch: 0.86, rate: 1.03 },
];
/** Lit un personnage de VOICES, champs français ou anglais : genre 'f' | 'femme' | 'm'…, âge en années ou en mot, hauteur, débit. */
export function readCharacter(c, i = 0) {
  if (typeof c === 'string') c = { id: c };
  const pick = (...ks) => { for (const k of ks) if (c[k] !== undefined && c[k] !== null) return c[k]; return undefined; };
  const gs = plain(pick('g', 'gender', 'genre', 'sexe', 'sex'));
  const g = /^(f|w|fille)/.test(gs) ? 'f' : /^(m|h|garcon)/.test(gs) ? 'm' : '';
  const a = pick('group', 'groupe', 'age', 'âge');
  let age = 2;
  if (typeof a === 'number') age = a <= 3 && c.g !== undefined ? a : a < 13 ? 0 : a < 30 ? 1 : a < 60 ? 2 : 3;
  else if (a) { const s = plain(a); age = /enfant|gamin|child|kid|petit/.test(s) ? 0 : /ado|jeune|teen|young|etudiant/.test(s) ? 1 : /^(age|aine)|vieux|vieille|senior|papi|mami|retraite|old|elder/.test(s) ? 3 : 2; }
  const num = (v, d) => (Number.isFinite(+v) && +v > 0 ? +v : d);
  return { id: String(c.id ?? 'v' + (i + 1)), g, age, pitch: num(pick('pitch', 'hauteur'), 1), rate: num(pick('rate', 'debit', 'débit'), 1) };
}

/**
 * Distribue les voix de l'appareil entre les personnages. Résultat stable : il ne dépend que des deux listes, pas de
 * leur ordre d'arrivée. Peu de voix : chacune sert à plusieurs personnages, séparés par la hauteur ou le débit, dans
 * des bornes qui restent crédibles. Rend Map id -> { voice (fiche), pitch, rate }.
 */
export function castVoices(voices, characters) {
  const out = new Map(), used = new Map();
  if (!voices.length) return out;
  characters.forEach((raw, i) => {
    const c = readCharacter(raw, i);
    let best = null, bc = Infinity;
    for (const v of voices) {
      const cost = (c.g && v.g !== c.g ? (v.g ? 3 : 0.8) : 0) + Math.abs(v.age - c.age) * 0.5 + (v.age === 3 && c.age < 3 ? 0.4 : 0) + (v.fr ? 0 : 0.35)
        + (v.natural ? 0 : 0.5) - (v.bonus ? 0.3 : 0) + (used.get(v.uri)?.length || 0) * 0.9;
      if (cost < bc - 1e-9) { bc = cost; best = v; }
    }
    let p = c.pitch;
    const r0 = clamp(c.rate, RATE_MIN, RATE_MAX);
    if (c.g && best.g && c.g !== best.g) p = (c.g === 'f' ? 1.14 : 0.86) + (p - 1) * 0.8; // autre genre : on décale, sans caricature
    else if (c.age === 3 && best.age === 3) p = 1 + (p - 1) * 0.4;                 // voix déjà âgée : ne pas forcer deux fois
    if (c.age === 0) p = Math.max(p, best.g === 'm' ? 1.3 : 1.22);
    p = clamp(p, PITCH_MIN, PITCH_MAX);
    // deux personnages sur la même voix : on vise 0,09 de hauteur ou 0,07 de débit d'écart
    const mates = used.get(best.uri) || [];
    let r = r0, bestGap = -9, fp = p, fr = r;
    for (const dr of [0, 0.08, -0.08]) for (const dp of [0, 0.1, -0.1, 0.2, -0.2, 0.3, -0.3]) {
      if (c.age === 0 && dp < 0) continue;                                      // un enfant garde sa voix aiguë : seul le débit change
      const q = clamp(p + dp, PITCH_MIN, PITCH_MAX), s = clamp(r0 + dr, RATE_MIN, RATE_MAX);
      let gap = 9;
      for (const m of mates) gap = Math.min(gap, Math.max(Math.abs(m.pitch - q) / 0.09, Math.abs(m.rate - s) / 0.07));
      gap = Math.min(gap, 1) - Math.abs(q - p) * 2 - Math.abs(s - r0);          // s'écarter, mais rester près du caractère voulu
      if (gap > bestGap + 1e-6) { bestGap = gap; fp = q; fr = s; }
    }
    p = fp; r = fr;
    const e = { voice: best, pitch: Math.round(p * 100) / 100, rate: Math.round(r * 100) / 100 };
    mates.push(e); used.set(best.uri, mates); out.set(c.id, e);
  });
  return out;
}

// ------------------------------------------------------------------------------------------------ texte et durée
/** Texte prononçable : sans émoji ni balise ni commande de moteur ([[…]], <…>), espaces réduits. */
export function cleanText(s) {
  return String(s ?? '').replace(/[[\]<>{}|\\^~*_#`]/g, ' ').replace(/[\p{Extended_Pictographic}\u200d\ufe0f\p{Cc}]/gu, ' ')
    .replace(/…/g, '… ').replace(/[\s\u00a0\u202f]+/g, ' ').trim();
}
/** Découpe une longue phrase (certains navigateurs les coupent) aux ponctuations, sinon aux espaces. */
export function splitText(s, max = SEG_MAX) {
  const out = [];
  while (s.length > max) {
    const head = s.slice(0, max + 1);
    let cut = -1;
    for (const re of [/[.!?…](?=\s)/g, /[,;:](?=\s)/g]) { let m; while ((m = re.exec(head))) if (m.index > max * 0.35) cut = m.index + 1; if (cut > 0) break; }
    if (cut < 0) cut = head.lastIndexOf(' ');
    if (cut <= 0) cut = max;
    out.push(s.slice(0, cut).trim()); s = s.slice(cut).trim();
  }
  if (s) out.push(s);
  return out;
}
const VOWEL = /[aeiouyàâäéèêëîïôöùûüœæ]+/gi;
/** Déroulé estimé d'une phrase à débit 1 : { words: [{ at (signe), t0, t1, syl }], ms }. Calé sur les durées mesurées avec les voix du Mac. */
export function timeline(text) {
  const words = [];
  let t = 120;
  for (const m of text.matchAll(/[^\s]+/g)) {
    const w = m[0], core = w.replace(/[^\p{L}\p{N}]/gu, '');
    if (core) {
      let syl = (core.match(VOWEL) || []).length;
      if (syl > 1 && /[^aeiouyéèê]es?$/i.test(core)) syl--;                       // « e » muet final
      syl = Math.max(1, syl + (core.match(/\d/g) || []).length * 2);
      const d = syl * 160;
      words.push({ at: m.index, t0: t, t1: t + d, syl }); t += d;
    }
    if (/[.!?…]$/.test(w)) t += 380; else if (/[,;:]$/.test(w)) t += 240;
  }
  return { words, ms: t + 60 };
}

/**
 * Branche `duck` sur le graphe audio : les nœuds (ambiance, musique…) passent par un gain commun placé avant `out`.
 * Chaque nœud ne doit avoir que `out` pour sortie. Rend la fonction duck(k) : 1 = niveau normal, 0,6 = légère baisse.
 */
export function insertDuck(ac, nodes, out) {
  const g = ac.createGain();
  for (const n of nodes) if (n) { n.disconnect(); n.connect(g); }
  g.connect(out);
  let last = 1;
  const duck = (k) => { k = clamp(+k || 0, 0, 1); g.gain.setTargetAtTime(k, ac.currentTime, k < last ? 0.08 : 0.3); last = k; };
  duck.node = g;
  return duck;
}

/** Options du lecteur tirées du contexte du jeu (tout est relu à l'usage). À fusionner avec { voices: VOICES }. */
export function speechDeps(ctx) {
  return {
    listener: () => ctx.camera?.position,
    prefs: () => ctx.ui?.prefs,
    volume: () => ctx.audio?.getVolume?.() ?? 0.8,
    muted: () => { const ui = ctx.ui, pl = ctx.player; return !!(ui?.isOpen?.() || ui?.photo?.on || ctx.audio?.photoMode || pl?.photo?.on); },
    cabin: () => { const pl = ctx.player; return pl?.mode !== 'vehicle' ? 1 : pl.camera?.viewName === 'capot' ? 0.7 : 0.9; },
    duck: (k) => ctx.audio?.duck?.(k),
  };
}

// ------------------------------------------------------------------------------------------------ lecteur
export function createSpeechPlayer(opts = {}) {
  const win = opts.win !== undefined ? opts.win : typeof window !== 'undefined' ? window : null;
  const doc = opts.doc !== undefined ? opts.doc : win?.document || null;
  const synth = opts.synth !== undefined ? opts.synth : win?.speechSynthesis || null;
  const Utter = opts.Utterance || win?.SpeechSynthesisUtterance || null;
  const now = opts.now || (() => performance.now());
  const later = opts.setTimeout || ((f, ms) => setTimeout(f, ms)), unlater = opts.clearTimeout || ((h) => clearTimeout(h));
  const nav = win?.navigator, ua = nav?.userAgent || '';
  const ios = /iP(hone|ad|od)/.test(ua) || (/Macintosh/.test(ua) && (nav?.maxTouchPoints || 0) > 1);
  const range = opts.range || (ios ? RANGE_IOS : RANGE);
  const log = typeof opts.log === 'function' ? opts.log : null;
  const characters = (opts.voices && opts.voices.length ? opts.voices : DEFAULT_CAST).map(readCharacter);
  const known = new Set(characters.map((c) => c.id));

  let voices = [], cast = new Map(), sig = '', disposed = false;
  let primed = opts.unlocked === true, primeU = null, primeEnd = 0;
  let cur = null, queue = [], nextId = 1, freeAt = 0, timer = null, everStarted = false;
  let refused = false;                          // le navigateur a dit non : attendre un nouveau geste
  let strikes = 0, sickUntil = 0, ducked = 1, unduckAt = 0;
  const banned = new Map(), pace = new Map();   // pannes par voix ; allure mesurée par voix (durée réelle / durée estimée)
  const stats = { said: 0, ended: 0, refused: 0, cut: 0, failed: 0, lastDelay: 0, reasons: {} };

  function loadVoices() {
    if (disposed || !synth) return;
    let list = [];
    try { list = Array.from(synth.getVoices() || []); } catch { /* moteur absent */ }
    const v = pickVoices(list).filter((d) => (banned.get(d.uri) || 0) < 2), s = v.map((d) => d.uri).join('\n');
    voices = v;
    if (s !== sig) { sig = s; cast = castVoices(voices, characters); }
  }
  const fresh = (d) => { try { return Array.from(synth.getVoices()).find((v) => (v.voiceURI || v.name) === d.uri && v.localService === true) || null; } catch { return null; } };

  const unlocked = () => primed || (!ios && nav?.userActivation?.hasBeenActive === true);
  const works = () => !disposed && !!synth && !!Utter && voices.length > 0;
  function muted() {
    if (doc && doc.hidden) return true;
    const p = val(opts.prefs, null);
    return !!(p && (p.voices === false || p.quiet)) || !!val(opts.muted, false) || !(+val(opts.volume, 1) > 0);
  }
  const state = () => (disposed || !synth || !Utter ? 'off' : !voices.length ? 'novoice' : !unlocked() ? 'locked' : now() < sickUntil ? 'sick' : muted() ? 'muted' : 'ok');

  /** Position de la source et distance à l'auditeur ; `lost` si la cible a disparu ou a été recyclée ailleurs. */
  function locate(h) {
    const f = h.follow;
    if (f) {
      const o = typeof f === 'function' ? f() : f, p = o && (o.position || o.pos || o);
      if (!o || o.visible === false || o.active === false || !Number.isFinite(p.x)) { h.lost = true; return h.d; }
      if (Number.isFinite(h.x) && Math.hypot(p.x - h.x, p.z - h.z) > 20) { h.lost = true; return h.d; }
      h.x = p.x; h.y = p.y; h.z = p.z;
    }
    const l = val(opts.listener, null);
    if (!l || !Number.isFinite(h.x) || !Number.isFinite(h.z)) return (h.d = 0);
    const dy = Number.isFinite(h.y) && Number.isFinite(l.y) ? h.y + 1.6 - l.y : 0;
    return (h.d = Math.hypot(h.x - l.x, dy, h.z - l.z));
  }
  const share = (h) => clamp(h.gain * Math.max(0, 1 - Math.max(0, h.d - NEAR) / (range - NEAR)) ** 0.8 * val(opts.cabin, 1), 0, 1);
  const volumeOf = (h) => clamp(val(opts.volume, 1) * BOOST, 0, 1) * share(h);

  function setDuck(k) { if (k === ducked) return; ducked = k; try { opts.duck?.(k); } catch { /* le son du jeu ne bloque pas la parole */ } }
  const call = (f, a) => { if (typeof f === 'function') try { f(a); } catch (e) { console.warn('[paroles]', e); } };

  // -------- fin d'une phrase : une seule fois, état remis au propre avant de prévenir l'appelant
  function finish(h, reason) {
    if (h.state === 'done') return;
    h.state = 'done'; h.reason = reason;
    stats.reasons[reason] = (stats.reasons[reason] || 0) + 1;
    if (reason === 'end') stats.ended++;
    log?.({ name: 'parole:fin', id: h.id, reason, t: now(), voice: h.voice });
    call(h.onend, reason);
  }
  function detach() { const u = cur?.u; if (u) u.onstart = u.onend = u.onerror = u.onboundary = null; }
  function hush() { try { synth.cancel(); } catch { /* rien à arrêter */ } }
  function settle(reason, cancel) {
    const h = cur; if (!h) return;
    detach(); cur = null; h.u = null;
    if (cancel) hush();
    freeAt = now() + (cancel ? GAP_CUT : GAP);
    unduckAt = now() + 350;
    finish(h, reason);
    wake();
  }
  function flush(reason) { const q = queue; queue = []; for (const h of q) finish(h, reason); }
  /** Coupe la phrase en cours : tout de suite, ou à la fin du mot (au plus CUT_MAX ms). */
  function cut(reason, atOnce) {
    if (!cur) return;
    if (atOnce || cur.state !== 'playing') { stats.cut++; settle(reason, true); return; }
    if (!cur.leaving) { stats.cut++; cur.leaving = reason; cur.leaveBy = now() + CUT_MAX; }
  }
  function failure(h, reason) {
    stats.failed++; strikes++;
    const uri = h.cast.voice.uri;
    banned.set(uri, (banned.get(uri) || 0) + 1);
    settle(reason, true);
    if (strikes >= SICK_AFTER) { strikes = 0; banned.clear(); sickUntil = now() + SICK_MS; flush(reason); }
    loadVoices();
  }

  // -------- départ
  function begin(h) {
    cur = h; h.state = 'starting'; h.seg = 0;
    nextSegment(h);
  }
  function nextSegment(h) {
    const v = fresh(h.cast.voice);
    if (!v) { loadVoices(); settle('error', false); return false; }
    const text = h.segs[h.seg], u = new Utter(text), m = MOOD_VOICE[h.mood] || [1, 1];
    u.voice = v; u.lang = v.lang;                                    // jamais de voix par défaut : elle pourrait être en ligne
    u.pitch = clamp(h.cast.pitch * m[0] * h.vary, PITCH_MIN, PITCH_MAX);
    u.rate = clamp(h.cast.rate * m[1], RATE_MIN, RATE_MAX);
    u.volume = h.volume = volumeOf(h);
    h.u = u; h.line = timeline(text); h.k = (pace.get(h.cast.voice.uri) || 1) / u.rate; h.t0 = now(); h.segOn = 0; h.marks = false;
    const mine = () => cur === h && h.u === u;
    const on = () => {
      if (h.segOn) return;
      h.segOn = now(); h.anchorT = h.segOn; h.anchorP = 0; everStarted = true;
      if (h.state === 'playing') return;
      h.state = 'playing'; h.startedAt = h.segOn; stats.said++; stats.lastDelay = h.segOn - h.t0;
      setDuck(DUCK + (1 - DUCK) * clamp((h.d - NEAR) / (range - NEAR), 0, 1)); unduckAt = 0;
      log?.({ name: 'parole', id: h.id, text: h.text, t: h.segOn, delay: h.segOn - h.t0, voice: h.voice, device: v.name, pitch: u.pitch, rate: u.rate, volume: u.volume, d: h.d, prio: h.prio });
      call(h.onstart, h);
    };
    u.onstart = () => { if (mine()) on(); };
    u.onboundary = (e) => {
      if (!mine()) return;
      on();
      if (!mine()) return;
      if (h.leaving && e.charIndex > 0) { settle(h.leaving, true); return; }
      let w = null;
      for (const q of h.line.words) if (q.at <= e.charIndex) w = q; else break;
      if (w) { h.marks = true; h.word = w; h.anchorT = now(); h.anchorP = w.t0; }
    };
    u.onend = () => {
      if (!mine()) return;
      on();                                                          // moteur qui oublie onstart
      if (!mine()) return;
      strikes = 0; banned.delete(h.cast.voice.uri);
      const real = now() - h.segOn, want = h.line.ms / u.rate;
      if (real > want * 0.4 && real < want * 3) { const uri = h.cast.voice.uri, o = pace.get(uri) || 1; pace.set(uri, o + (real / want - o) * 0.4); }
      if (h.leaving) { settle(h.leaving, false); return; }
      if (++h.seg < h.segs.length) nextSegment(h); else settle('end', false);
    };
    u.onerror = (e) => {
      if (!mine()) return;
      const why = e && e.error;
      if (why === 'not-allowed') { primed = false; refused = true; settle('locked', false); flush('locked'); return; }
      if (why === 'interrupted' || why === 'canceled') { settle('interrupted', false); return; }
      failure(h, 'error');
    };
    try { if (synth.paused) synth.resume(); synth.speak(u); } catch { failure(h, 'error'); return false; }
    return true;
  }

  // -------- surveillance : ne tourne que lorsqu'il y a quelque chose à surveiller
  function wake() { if (timer === null && !disposed) timer = later(tick, TICK); }
  function tick() {
    timer = null;
    if (disposed) return;
    const t = now();
    if (primeU && t >= primeEnd) { primeU = null; hush(); freeAt = t + GAP_CUT; }
    if ((cur || queue.length) && muted()) { cut('muted', true); flush('muted'); }
    for (let i = queue.length - 1; i >= 0; i--) if (t > queue[i].until) finish(queue.splice(i, 1)[0], 'expired');
    const h = cur;
    if (h) {
      const d = locate(h);
      if (h.leaving) { if (t >= h.leaveBy) settle(h.leaving, true); }
      else if (h.lost) cut('lost');
      else if (d > range * FAR_K) cut('far');
      else if (!h.segOn) { if (t - h.t0 > (everStarted ? START : START_FIRST)) { if (ios) { primed = false; refused = true; } failure(h, 'timeout'); } }
      else if (t - h.segOn > h.line.ms * h.k * 1.7 + 1500) { stats.failed++; settle(h.seg + 1 < h.segs.length ? 'timeout' : 'end', true); } // onend jamais reçu
    }
    if (!cur && !primeU && queue.length && t >= freeAt) {
      const n = queue.shift(); locate(n);
      if (n.lost) finish(n, 'lost'); else if (share(n) < MIN_VOL) finish(n, 'far'); else begin(n);
    }
    if (!cur && unduckAt && t >= unduckAt) { unduckAt = 0; setDuck(1); }
    if (cur || queue.length || primeU || unduckAt) wake();
  }
  const leftOf = (h) => (h.segOn ? Math.max(0, h.line.ms * h.k - (now() - h.segOn)) : h.est);

  function say(text, o = {}) {
    const no = () => { stats.refused++; return null; };
    if (!works() || !unlocked() || refused || now() < sickUntil || muted()) return no();
    text = cleanText(text);
    if (!/[\p{L}\p{N}]/u.test(text)) return no();
    const id = o.voice && typeof o.voice === 'object' ? String(o.voice.id) : o.voice === undefined ? characters[0].id : String(o.voice);
    if (!known.has(id)) {
      if (o.voice && typeof o.voice === 'object') { known.add(id); characters.push(readCharacter(o.voice)); cast = castVoices(voices, characters); }
      else { let k = 0; for (const c of id) k = (k * 31 + c.charCodeAt(0)) >>> 0; cast.set(id, cast.get(characters[k % characters.length].id)); }
    }
    const prio = o.priority !== undefined ? (PRIO[o.priority] ?? clamp(Math.round(+o.priority) || 0, 0, 3)) : (MOOD_PRIO[o.mood] ?? 1);
    const h = { id: nextId++, text, segs: splitText(text), voice: id, mood: o.mood || '', prio, state: 'queued', reason: '', gain: o.gain ?? 1, follow: o.follow || null,
      x: o.x, y: o.y, z: o.z, d: 0, onstart: o.onstart, onend: o.onend, cast: cast.get(id), vary: 1 + (((nextId * 37) % 7) - 3) * 0.008, until: now() + WAIT[prio], volume: 0, u: null };
    if (!h.cast) return no();
    locate(h);
    if (h.lost || h.d > range || share(h) < MIN_VOL) return no();
    h.est = 0; for (const s of h.segs) h.est += timeline(s).ms;
    h.est *= (pace.get(h.cast.voice.uri) || 1) / h.cast.rate;
    // une phrase moins importante cède la place, sauf si elle s'achève ; sinon on n'attend pas plus que de raison
    const yields = cur && cur.prio < prio && leftOf(cur) > 350;
    let wait = cur && !yields && !cur.leaving ? leftOf(cur) : 0;
    for (const q of queue) if (q.prio >= prio) wait += q.est + GAP;
    if (wait > WAIT[prio]) return no();
    if (queue.length >= QUEUE_MAX) {
      let low = 0; for (let i = 1; i < queue.length; i++) if (queue[i].prio <= queue[low].prio) low = i;
      if (queue[low].prio >= prio) return no();
      finish(queue.splice(low, 1)[0], 'preempted');
    }
    let i = queue.length; while (i > 0 && queue[i - 1].prio < prio) i--;
    queue.splice(i, 0, h);
    if (yields && cur) cut('preempted', prio === 3);
    if (!cur && !primeU && queue[0] === h && now() >= freeAt) { queue.shift(); begin(h); }
    wake();
    return h.state === 'done' ? null : h;
  }

  function stop(h, reason = 'stop') {
    if (!h || h.state === 'done') return false;
    if (h === cur) { settle(reason, true); return true; }
    const i = queue.indexOf(h); if (i < 0) return false;
    queue.splice(i, 1); finish(h, reason); return true;
  }
  function stopAll(reason = 'stop') { const h = cur; flush(reason); if (h && cur === h) settle(reason, true); }

  /** Ouverture estimée de la bouche (0..1) : syllabes du mot en cours, recalées sur chaque onboundary reçu. */
  function level(h) {
    if (!h || h !== cur || h.state !== 'playing' || !h.segOn) return 0;
    let p = h.anchorP + (now() - h.anchorT) / h.k;
    if (h.marks && p > h.word.t1) return 0;                          // mot fini, le suivant n'est pas encore annoncé
    for (const w of h.line.words) {
      if (p < w.t0) return 0;
      if (p < w.t1) { p = (p - w.t0) / (w.t1 - w.t0) * w.syl; const i = Math.floor(p); return (0.3 + 0.7 * Math.sin(Math.PI * (p - i))) * (0.8 + 0.2 * ((w.at + i * 3) % 3) / 2); }
    }
    return 0;
  }

  // -------- geste, onglet, fermeture
  // iPhone : la première phrase doit partir PENDANT un geste ; on y dit une espace, sans volume, avec une voix locale.
  function gesture() {
    if (disposed || !synth || !Utter) return;
    if (!voices.length) loadVoices();
    if (!voices.length) return;                                      // liste encore vide : on réessaiera au prochain geste
    refused = false;
    if (primed || primeU || cur) return;
    primed = true;
    const v = fresh(voices[0]); if (!v) return;
    const u = new Utter(' '); u.voice = v; u.lang = v.lang; u.volume = 0; u.rate = 1.25;
    u.onend = () => { if (primeU === u) primeU = null; };
    u.onerror = (e) => { if (primeU === u) primeU = null; if (e?.error === 'not-allowed') primed = false; };
    primeU = u; primeEnd = now() + PRIME_MS;
    try { synth.speak(u); } catch { primeU = null; }
    wake();
  }
  const GEST = ['pointerup', 'touchend', 'click', 'keydown'], evo = { passive: true, capture: true };
  const onHide = () => { if (!doc || doc.hidden) silence(); };
  const onLeave = () => silence();
  function silence() { if (!cur && !queue.length && !primeU) return; primeU = null; stopAll('muted'); hush(); unduckAt = 0; setDuck(1); }
  if (synth) {
    loadVoices();
    if (synth.addEventListener) synth.addEventListener('voiceschanged', loadVoices); else synth.onvoiceschanged = loadVoices;
    for (const g of GEST) win?.addEventListener?.(g, gesture, evo);
    doc?.addEventListener?.('visibilitychange', onHide);
    win?.addEventListener?.('pagehide', onLeave);
  }

  return {
    get ready() { return works() && unlocked() && !refused && now() >= sickUntil; },
    get state() { return refused && works() ? 'locked' : state(); },
    get voicesCount() { return voices.length; },
    get voices() { return voices.map((d) => ({ name: d.name, lang: d.lang, g: d.g, age: d.age, natural: d.natural, base: d.base })); },
    get characters() { return characters; },
    /** Voix, hauteur et débit donnés à un personnage : { device, lang, pitch, rate } ou null. */
    castOf(id) { const c = cast.get(String(id)); return c ? { device: c.voice.name, lang: c.voice.lang, pitch: c.pitch, rate: c.rate } : null; },
    get busy() { return !!cur || queue.length > 0; },
    get playing() { return cur && cur.state === 'playing' ? cur : null; },
    range, stats, say, stop, stopAll, level,
    dispose() {
      if (disposed) return;
      stopAll('dispose'); if (primeU) hush(); primeU = null;
      disposed = true; setDuck(1);
      if (timer !== null) unlater(timer); timer = null;
      if (synth) { if (synth.removeEventListener) synth.removeEventListener('voiceschanged', loadVoices); else synth.onvoiceschanged = null; }
      for (const g of GEST) win?.removeEventListener?.(g, gesture, evo);
      doc?.removeEventListener?.('visibilitychange', onHide);
      win?.removeEventListener?.('pagehide', onLeave);
    },
  };
}
