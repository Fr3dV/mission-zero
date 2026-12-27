// Audio — les paroles de la rue : fait parler un passant à voix haute avec les voix françaises de l'appareil
// (speechplayer.js), et fournit ce que ces voix ne savent pas faire : babil placé dans l'espace (conversations
// d'arrière-plan, repli sans voix) et brouhaha de terrasse. 100 % local : aucun fichier son, aucun texte envoyé.
//
// Interface pour les autres modules (événements, chat, pompiers, missions…) : ctx.audio.speak(qui, texte, options), ou,
// sans dépendre de l'audio, ctx.bus.emit('voice:say', { who, text, …options }).
//   qui      piéton (ctx.traffic.pedestrians[i]), personnage de createCharacter, Object3D, ou point { x, y, z }. Une même
//            personne garde toujours la même voix, choisie d'après son genre et son âge.
//   options  mood 'happy' | 'angry' | 'surprised' | 'worried' ; priority 'talk' | 'line' (défaut) | 'react' | 'danger' ;
//            voice (id de VOICES, imposé), gender, age, seed (si « qui » ne les donne pas), gain ; onstart(h), onend(raison) ;
//            fallback false = pas de babil quand la voix manque ; auto true = débit limité (voir AUTO_*).
//   Rend une poignée (à passer à ctx.audio.speech.stop) ou null si la phrase n'est pas dite (babil joué à la place).
//   La bulle reste l'affaire de l'appelant. createSpeech(...).say(cible, texte, humeur) la dessine ET fait parler.
import { VOICES, VOICE_BY_ID, voiceFor, speakable } from '../../../shared/voices-script.js';
import { createSpeechPlayer, speechDeps } from './speechplayer.js';

const VOWELS = [[730, 1090], [530, 1840], [270, 2290], [570, 840], [300, 870], [660, 1720], [440, 1020]];
const BAB_RANGE = 32;                 // m : portée d'un babil de conversation
const MURMUR_SEC = 9, MURMUR_RATE = 22050, MURMUR_VOL = 0.035;
const AUTO_GAP = 4500, AUTO_SAME = 90000; // ms : phrases automatiques (bulles des autres modules) : écart, même phrase redite
const F0 = { f: 205, m: 118 };
const LOST = { timeout: 1, error: 1, locked: 1 };                          // raisons d'une phrase jamais dite : le babil prend le relais

/** Genre d'un personnage dont on n'a que l'objet 3D : largeur d'épaules du squelette (0,178 m homme, 0,156 m femme, ± 0,006). */
export function genderOf(group) {
  let s = null;
  group?.traverse?.((o) => { if (!s && o.isSkinnedMesh) s = o.skeleton; });
  const x = Math.abs(s?.bones?.[8]?.position?.x || 0);                       // os 8 = bras droit (BONE.AR)
  return x > 0.1 && x < 0.3 ? (x < 0.167 ? 'f' : 'm') : '';
}

/** Planifie `sec` secondes de babil sur `out` (nœuds : 1 oscillateur, 2 formants) ; rend l'oscillateur. Utilisable hors ligne. */
export function babbleInto(ac, out, { t = ac.currentTime + 0.02, sec = 1.5, f0 = 160, vol = 0.1, rand = Math.random, mood = '' } = {}) {
  const osc = ac.createOscillator(), env = ac.createGain(), b1 = ac.createBiquadFilter(), b2 = ac.createBiquadFilter(), g2 = ac.createGain();
  osc.type = 'sawtooth'; b1.type = b2.type = 'bandpass'; b1.Q.value = 5; b2.Q.value = 8; g2.gain.value = 0.55; env.gain.value = 0;
  osc.connect(b1).connect(env); osc.connect(b2).connect(g2).connect(env); env.connect(out);
  const end = t + sec, lift = mood === 'surprised' ? 0.4 : mood === 'worried' ? 0.15 : -0.18;
  let p = t, k = 0, word = 2 + Math.floor(rand() * 3);
  while (p < end - 0.08) {
    const d = Math.min(end - p, 0.13 + rand() * 0.1), x = (p - t) / sec, v = VOWELS[Math.floor(rand() * VOWELS.length)];
    const f = f0 * (1 + 0.1 * Math.sin(x * 9 + k) + (x > 0.7 ? lift * (x - 0.7) / 0.3 : 0)) * (0.95 + rand() * 0.1);
    osc.frequency.setValueAtTime(f, p); osc.frequency.linearRampToValueAtTime(f * (0.94 + rand() * 0.1), p + d * 0.8);
    b1.frequency.setValueAtTime(v[0], p); b2.frequency.setValueAtTime(v[1], p);
    const a = vol * (0.7 + rand() * 0.5);
    env.gain.setValueAtTime(0, p); env.gain.linearRampToValueAtTime(a, p + 0.025); env.gain.setValueAtTime(a * 0.85, p + d * 0.55); env.gain.linearRampToValueAtTime(0, p + d * 0.92);
    p += d; k++;
    if (--word <= 0) { word = 2 + Math.floor(rand() * 4); p += 0.05 + rand() * (rand() < 0.25 ? 0.3 : 0.08); }
  }
  osc.start(t); osc.stop(end + 0.05);
  return osc;
}

/** Boucle de brouhaha (6 voix sans mots, étouffées), calculée une fois hors ligne ; rend une promesse d'AudioBuffer. */
export async function renderMurmur(OAC, sec = MURMUR_SEC, rate = MURMUR_RATE) {
  const oc = new OAC(1, Math.round(sec * rate), rate), lp = oc.createBiquadFilter();
  lp.type = 'lowpass'; lp.frequency.value = 1100; lp.connect(oc.destination);
  const f = [112, 128, 145, 190, 214, 236];
  for (let v = 0; v < f.length; v++) {
    let t = 0.05 + v * 0.35;
    while (t < sec - 1.1) { const d = Math.min(sec - 0.25 - t, 0.9 + Math.random() * 1.7); babbleInto(oc, lp, { t, sec: d, f0: f[v], vol: 0.12 }); t += d + 0.4 + Math.random() * 1.5; }
  }
  const buf = await oc.startRendering(), x = buf.getChannelData(0);
  let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  const k = 0.2 / Math.max(1e-4, Math.sqrt(s / x.length));                   // niveau moyen connu : le volume se règle ailleurs
  for (let i = 0; i < x.length; i++) x[i] *= k;
  return buf;
}

/** graph() rend { ac, G } une fois le son démarré, sinon null ; play(nom, options) : sons existants ; log : journal ?audiolog=1 ou null. */
export function createStreetVoices(ctx, { graph, play, log }) {
  const { camera, bus } = ctx, low = ctx.quality === 'low';
  let duckK = 1, baseMusic = 0, baseEngine = 0;
  const note = log ? (e) => { log.push(e); if (log.length > 4000) log.splice(0, 1000); } : null;
  const player = createSpeechPlayer({ ...speechDeps(ctx), voices: VOICES, log: note, duck: setDuck });

  // Musique et circulation baissent un peu pendant une phrase proche. Aucun recâblage : seuls des gains fixes bougent ici ;
  // le gain de l'ambiance est réécrit à chaque image par audio/index.js, qui le multiplie par street.duck.
  function setDuck(k) {
    duckK = k;
    const g = graph(); if (!g) return;
    const { ac, G } = g, t = ac.currentTime, tau = k < 1 ? 0.08 : 0.3;
    if (!baseMusic) { baseMusic = G.musicBus.gain.value || 0.55; baseEngine = G.engineBus.gain.value || 0.6; }
    G.musicBus.gain.setTargetAtTime(baseMusic * k, t, tau);
    G.engineBus.gain.setTargetAtTime(baseEngine * (0.4 + 0.6 * k), t, tau);
  }

  // ------------------------------------------------------------------ qui parle, avec quelle voix
  const ids = new WeakMap();
  let anon = 1, lastPt = null;                                               // lastPt : dernier point anonyme qui a parlé
  const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
  const groupOf = (who) => (who?.isObject3D ? who : who?.group || who?.ch?.group || null);
  /** Voix STABLE d'une personne ; `o` : { voice, gender, age, seed } facultatifs. */
  function voiceOf(who, o = {}) {
    if (o.voice && VOICE_BY_ID[o.voice]) return o.voice;
    const key = groupOf(who) || (who && typeof who === 'object' ? who : null), known = key && ids.get(key);
    if (known) return known;
    const look = o.look || who?.look || who?.ch?.look;
    const gender = o.gender || (look ? (look.g ? 'f' : 'm') : genderOf(groupOf(who))) || undefined, age = o.age ?? look?.age;
    const seed = o.seed ?? (groupOf(who) ? (hash(look?.name || '') ^ (groupOf(who).id * 2654435761)) >>> 0 : who && Number.isFinite(who.x) ? hash(`${Math.round(who.x)},${Math.round(who.z)}`) : anon++);
    let id = voiceFor({ gender, age, seed });
    // un point qui se déplace (fuyard en voiture) reste la même personne : même voix tant qu'il est à portée du précédent
    if (!groupOf(who) && !gender && age === undefined && o.seed === undefined && Number.isFinite(who?.x)) {
      const t = performance.now(), q = lastPt;
      if (q && t - q.t < 60000 && Math.hypot(who.x - q.x, who.z - q.z) < 20 + (t - q.t) * 0.03) id = q.id;
      lastPt = { x: who.x, z: who.z, t, id };
    }
    if (key && groupOf(who)) ids.set(key, id);                               // un point { x, y, z } est jetable : rien à retenir
    return id;
  }
  /** Attribue une voix à quelqu'un qui n'a encore jamais parlé (rôle d'une conversation) ; rend sa voix définitive. */
  function adopt(who, voice) { const k = groupOf(who); if (k && VOICE_BY_ID[voice] && !ids.get(k)) ids.set(k, voice); return voiceOf(who); }

  function babble(o) {                                                      // babil placé : { x, z, sec, voice, mood, gain }
    const g = graph(), p = ctx.ui?.prefs;
    if (!g || g.ac.state !== 'running' || ctx.audio?.photoMode || (p && (p.voices === false || p.quiet))) return false;
    const { ac, G } = g, c = camera.position, dx = o.x - c.x, dz = o.z - c.z, d = Math.hypot(dx, dz);
    if (!(d < BAB_RANGE)) return false;
    const m = camera.matrixWorld.elements, rl = Math.hypot(m[0], m[2]) || 1, V = VOICE_BY_ID[o.voice] || VOICES[0];
    const out = ac.createGain(); out.gain.value = (1 - d / BAB_RANGE) ** 1.5 * (o.gain ?? 1);
    let last = out;
    if (ac.createStereoPanner) { last = ac.createStereoPanner(); last.pan.value = Math.max(-0.9, Math.min(0.9, (dx * m[0] + dz * m[2]) / rl / Math.max(d, 4))); out.connect(last); }
    last.connect(G.sfx);
    const sec = Math.min(4, Math.max(0.5, o.sec || 1.5));
    babbleInto(ac, out, { sec, f0: F0[V.gender] * (0.45 + 0.55 * V.pitch), vol: 0.42, mood: o.mood }).onended = () => last.disconnect();
    if (note) note({ name: 'babil', t: performance.now(), sec, d, gain: o.gain ?? 1, voice: V.id });
    return true;
  }

  function speak(who, text, o = {}) {
    if (!who || !text) return null;
    const g = groupOf(who), pos = g ? g.position : who, voice = voiceOf(who, o), said = speakable(text, o.vars);
    if (!said) return null;
    let began = false;
    const plain = () => { if (o.fallback !== false) play('babble', { mood: o.mood, seed: o.seed ?? hash(voice + text), x: pos.x, z: pos.z }); };
    const h = player.say(said, {
      voice, mood: o.mood, priority: o.priority, gain: o.gain, follow: g || o.follow || null, x: pos.x, y: pos.y, z: pos.z,
      onstart: (q) => { began = true; o.onstart?.(q); },
      onend: (why) => { if (!began && LOST[why]) plain(); o.onend?.(why, began); },
    });
    if (!h) plain();
    return h;
  }

  // ------------------------------------------------------------------ branchements sur le bus
  /** Réaction d'un passant (voices.js) : { text, mood, x, z, seed, ped }. */
  function witness(e) {
    if (!e?.text) { play('babble', { mood: e?.mood, seed: e?.seed, x: e?.x, z: e?.z }); return; }
    const me = ctx.store?.me?.name, name = me ? String(me).slice(0, 16) : '';
    const text = name && e.text.includes(name) ? e.text.replace(name, '{pseudo}') : e.text;   // pseudo rendu prononçable
    speak(e.ped || { x: e.x, y: e.y, z: e.z }, text, { mood: e.mood, seed: e.seed, vars: { pseudo: name } });
  }
  const autoAt = new Map(); let autoT = -1e9;
  function onSay(e) {
    if (!e?.who || !e.text || /^\s*mia/i.test(e.text)) return;               // le chat a sa propre voix
    if (e.auto) {                                                            // bulles des autres modules : jamais la même en boucle
      const now = performance.now();
      if (now - autoT < AUTO_GAP || now - (autoAt.get(e.text) ?? -1e9) < AUTO_SAME) return;
      if (autoAt.size > 80) autoAt.delete(autoAt.keys().next().value);
      if (speak(e.who, e.text, { ...e, fallback: false })) { autoT = now; autoAt.delete(e.text); autoAt.set(e.text, now); }
      return;
    }
    speak(e.who, e.text, e);
  }
  bus.on('voice:say', onSay);

  // ------------------------------------------------------------------ brouhaha de terrasse
  let mBuf = null, mBusy = false, mSrc = null, mGain = null, mPan = null, mWant = 0, mX = 0, mZ = 0, mT = 0, mIdle = 0, mLevel = 0;
  /** Lieu et force (0..1) du brouhaha : appelé par la rue quand la terrasse la plus proche change ; 0 = silence. */
  function murmur(x, z, k) { mX = x; mZ = z; mWant = low ? 0 : k; }
  function stepMurmur(dt) {
    if ((mT -= dt) > 0) return;
    mT = 0.2;
    if (!mWant && !mSrc) return;
    const g = graph(); if (!g || g.ac.state !== 'running') return;
    const { ac, G } = g, p = ctx.ui?.prefs;
    if (!mBuf) {
      const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (!mBusy && OAC) { mBusy = true; renderMurmur(OAC).then((b) => { mBuf = b; }).catch(() => { /* pas de brouhaha */ }); }
      return;
    }
    const c = camera.position, dx = mX - c.x, dz = mZ - c.z, d = Math.hypot(dx, dz);
    const off = ctx.audio?.photoMode || (p && (p.voices === false || p.quiet)) || ctx.ui?.isOpen?.();
    mLevel = off ? 0 : mWant * Math.max(0, 1 - Math.max(0, d - 3) / 27) ** 1.6 * MURMUR_VOL / 0.2 * (ctx.player?.mode === 'vehicle' ? 0.5 : 1) * (0.5 + 0.5 * duckK);
    if (!mSrc) {
      if (mLevel < 0.004) return;
      mSrc = ac.createBufferSource(); mSrc.buffer = mBuf; mSrc.loop = true; mGain = ac.createGain(); mGain.gain.value = 0;
      mPan = ac.createStereoPanner ? ac.createStereoPanner() : null;
      mSrc.connect(mGain); if (mPan) mGain.connect(mPan).connect(G.sfx); else mGain.connect(G.sfx);
      mSrc.start(0, Math.random() * MURMUR_SEC);
    }
    const m = camera.matrixWorld.elements, rl = Math.hypot(m[0], m[2]) || 1, t = ac.currentTime;
    mGain.gain.setTargetAtTime(mLevel, t, 0.4);
    if (mPan) mPan.pan.setTargetAtTime(Math.max(-0.8, Math.min(0.8, (dx * m[0] + dz * m[2]) / rl / Math.max(d, 5))), t, 0.3);
    mIdle = mLevel < 0.002 ? mIdle + 0.2 : 0;
    if (mIdle > 3) { mSrc.stop(); (mPan || mGain).disconnect(); mSrc = mGain = mPan = null; mIdle = 0; }
  }

  return {
    player, speak, voiceOf, adopt, babble, murmur, witness, update: stepMurmur,
    get duck() { return duckK; },
    get murmurLevel() { return mSrc ? mLevel : 0; },
    dispose() { bus.off?.('voice:say', onSay); player.dispose(); if (mSrc) mSrc.stop(); mSrc = null; },
  };
}
