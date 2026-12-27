// Lecteur de paroles : fausse API speechSynthesis, horloge simulée (aucun son, aucun navigateur).
import test from 'node:test';
import assert from 'node:assert/strict';
import { VOICES } from '../../../shared/voices-script.js';
import { createSpeechPlayer, pickVoices, castVoices, cleanText, splitText, timeline, readCharacter, insertDuck, speechDeps, DEFAULT_CAST } from './speechplayer.js';

const V = (name, lang = 'fr-FR', localService = true) => ({ name, lang, localService, voiceURI: name, default: false });
const MAC = [V('Thomas'), V('Amélie', 'fr-CA'), V('Jacques'), V('Daniel', 'en-GB'), V('Zarvox', 'en-US'), V('Google français', 'fr-FR', false),
  ...['Eddy', 'Flo', 'Grandma', 'Grandpa', 'Rocko', 'Sandy', 'Shelley'].flatMap((n) => [V(`${n} (français (Canada))`, 'fr-CA'), V(`${n} (français (France))`)]), V('Reed (français (Canada))', 'fr-CA')];
const ROLES = [['a', 'f', 2, 1.05], ['b', 'm', 2, 1], ['c', 'f', 3, 0.95], ['d', 'm', 3, 0.85], ['e', 'f', 0, 1.35], ['f', 'm', 1, 1.1], ['g', 'f', 1, 1.15], ['h', 'm', 2, 0.85], ['i', 'f', 2, 1], ['j', 'm', 1, 1.05], ['k', 'm', 0, 1.35], ['l', 'f', 3, 1]]
  .map(([id, g, age, pitch]) => ({ id, g, age, pitch, rate: 1 }));

/** Banc : horloge, faux moteur (mode 'ok' | 'noend' | 'nostart' | 'denied' | 'broken'), fenêtre et document. */
function bench(o = {}) {
  let t = 1000, seq = 0; const timers = new Map();
  const setT = (f, ms) => { timers.set(++seq, { at: t + ms, f }); return seq; }, clearT = (h) => timers.delete(h);
  const run = (ms) => { const end = t + ms; for (;;) { let k = null, b = null; for (const [i, x] of timers) if (x.at <= end && (!b || x.at < b.at)) { k = i; b = x; } if (!b) break; timers.delete(k); t = Math.max(t, b.at); b.f(); } t = end; };
  const target = () => { const m = {}; return { m, addEventListener(n, f) { (m[n] ||= new Set()).add(f); }, removeEventListener(n, f) { m[n]?.delete(f); }, fire(n, e) { for (const f of [...(m[n] || [])]) f(e || {}); } }; };
  const synth = Object.assign(target(), { list: o.list ?? MAC, mode: o.mode || 'ok', spoken: [], cancels: 0, overlap: 0, active: null, paused: false,
    getVoices() { return this.list; },
    speak(u) {
      if (this.active) this.overlap++;
      this.spoken.push(u); this.active = u;
      const alive = () => this.active === u, stop = () => { this.active = null; };
      if (this.mode === 'denied') { setT(() => { if (alive()) { stop(); u.onerror?.({ error: 'not-allowed' }); } }, 3); return; }
      if (this.mode === 'broken') { setT(() => { if (alive()) { stop(); u.onerror?.({ error: 'synthesis-failed' }); } }, 3); return; }
      if (this.mode === 'nostart') return;
      setT(() => { if (alive()) u.onstart?.({}); }, 10);
      const line = timeline(u.text);
      for (const w of line.words) setT(() => { if (alive()) u.onboundary?.({ name: 'word', charIndex: w.at }); }, 10 + w.t0 / u.rate);
      if (this.mode !== 'noend') setT(() => { if (alive()) { stop(); u.onend?.({}); } }, 10 + line.ms / u.rate);
    },
    cancel() { this.cancels++; const u = this.active; this.active = null; if (u) setT(() => u.onerror?.({ error: 'interrupted' }), 1); }, resume() {} });
  const doc = Object.assign(target(), { hidden: false }), win = Object.assign(target(), { document: doc, navigator: { userAgent: o.ua || '', userActivation: { hasBeenActive: false } } });
  const env = { listener: { x: 0, y: 1.7, z: 0 }, prefs: { voices: true, quiet: false }, volume: 1, muted: false, cabin: 1 }, ducks = [];
  const pl = createSpeechPlayer({ synth, win, doc, Utterance: class { constructor(s) { this.text = s; } }, now: () => t, setTimeout: setT, clearTimeout: clearT, voices: ROLES,
    listener: env.listener, prefs: env.prefs, volume: () => env.volume, muted: () => env.muted, cabin: () => env.cabin, duck: (k) => ducks.push(k), unlocked: o.unlocked ?? true });
  const ev = [], say = (s, p = {}) => pl.say(s, { x: 3, y: 0, z: 0, voice: 'a', ...p, onstart: () => ev.push('+' + s), onend: (r) => ev.push(`-${s}:${r}`) });
  return { pl, synth, run, env, ducks, doc, win, ev, say, timers, now: () => t };
}

test('voix : françaises, locales, sans fantaisie, une par personne et celle de France d\'abord', () => {
  assert.deepEqual(pickVoices(MAC).map((d) => d.base).sort(), ['amelie', 'thomas'], 'voix naturelles seulement');
  const v = pickVoices(MAC.filter((d) => !/Thomas|Amélie/.test(d.name)));
  assert.equal(v.length, 9, 'aucune voix naturelle : on garde les autres');
  assert.equal(pickVoices(MAC.filter((d) => d.name !== 'Amélie')).filter((d) => d.g === 'f').length, 4, 'pas de femme naturelle : voix de secours');
  assert.ok(v.every((d) => d.v.localService && /^fr/.test(d.lang)));
  assert.equal(v.find((d) => d.base === 'flo').lang, 'fr-FR');
  assert.equal(pickVoices([V('Google français', 'fr-FR', false), V('Bells', 'fr-FR'), V('Anna', 'de-DE')]).length, 0);
  assert.equal(pickVoices([{ ...V('x'), localService: undefined }]).length, 0, 'origine inconnue : écartée');
  assert.equal(pickVoices([V('français France', 'fr_FR')]).length, 1, 'Android écrit fr_FR');
  const w = pickVoices([V('Microsoft Hortense - French (France)'), V('Microsoft Paul - French (France)'), V('Microsoft Denise Online (Natural) - French (France)', 'fr-FR', false)]);
  assert.deepEqual(w.map((d) => d.g).sort(), ['f', 'm']);
});

test('distribution : stable, genres respectés sur Mac, personnages distincts même avec une seule voix', () => {
  const a = castVoices(pickVoices(MAC), ROLES), b = castVoices(pickVoices([...MAC].reverse()), ROLES);
  for (const r of ROLES) {
    assert.deepEqual([a.get(r.id).voice.uri, a.get(r.id).pitch, a.get(r.id).rate], [b.get(r.id).voice.uri, b.get(r.id).pitch, b.get(r.id).rate]);
    assert.equal(a.get(r.id).voice.g, r.g, r.id);
  }
  const s = castVoices(pickVoices(MAC.filter((d) => !/Thomas|Amélie/.test(d.name))), ROLES);
  assert.equal(s.get('c').voice.base, 'grandma'); assert.equal(s.get('d').voice.base, 'grandpa');
  for (const list of [MAC, [V('Thomas')], [V('Thomas'), V('Amélie', 'fr-CA')], [V('Microsoft Hortense'), V('Microsoft Julie'), V('Microsoft Paul')]]) {
    const c = [...castVoices(pickVoices(list), ROLES).values()];
    assert.equal(c.length, 12);
    for (const e of c) assert.ok(e.pitch >= 0.8 && e.pitch <= 1.3 && e.rate >= 0.85 && e.rate <= 1.25);
    const keys = new Set(c.map((e) => `${e.voice.uri}|${e.pitch}|${e.rate}`));
    assert.equal(keys.size, 12, 'aucun doublon exact');
  }
  assert.deepEqual(readCharacter({ id: 'z', genre: 'femme', 'âge': 72, hauteur: 0.9, debit: 0.95 }), { id: 'z', g: 'f', age: 3, pitch: 0.9, rate: 0.95 });
  assert.equal(readCharacter({ genre: 'garçon', age: 'enfant' }).age, 0);
  assert.equal(readCharacter({ id: 'x', gender: 'm', age: 60, group: 'adulte' }).age, 2, 'le groupe prime sur le nombre');
  assert.equal(readCharacter({ id: 'x', gender: 'm', age: 74, group: 'aine' }).age, 3);
});

test('les personnages du jeu : genre juste sur Mac, aucun doublon avec une à trois voix', () => {
  const m = castVoices(pickVoices(MAC), VOICES);
  for (const v of VOICES) assert.equal(m.get(v.id).voice.g, v.gender, v.id);
  for (const list of [[V('Thomas')], [V('Thomas'), V('Amélie', 'fr-CA')], [V('Microsoft Hortense'), V('Microsoft Julie'), V('Microsoft Paul')]]) {
    const c = [...castVoices(pickVoices(list), VOICES).values()];
    assert.equal(new Set(c.map((e) => `${e.voice.uri}|${e.pitch}|${e.rate}`)).size, VOICES.length);
    const by = castVoices(pickVoices(list), VOICES);
    for (const k of ['zoe', 'tom']) for (const g of ['bruno', 'firmin', 'gaston', 'marc', 'nadia']) assert.ok(by.get(k).pitch > by.get(g).pitch + 0.15, `${k} plus aigu que ${g}`);
  }
});

test('texte : nettoyage, découpe, durée estimée proche des mesures faites sur Mac', () => {
  assert.equal(cleanText('Salut\u00a0! 😀 [[volm 1]] <b>toi</b>'), 'Salut ! volm 1 b toi /b');
  const long = 'Alors moi je lui ai dit que la ville était vraiment très jolie ce matin, avec le soleil sur les toits. '.repeat(4).trim();
  const p = splitText(long);
  assert.ok(p.length > 1 && p.every((s) => s.length <= 141)); assert.equal(p.join(' '), long);
  for (const [s, ms] of [['Vous avez vu cette belle voiture rouge ?', 2091], ['Bonjour, quelle belle journée !', 2045], ['Bonjour !', 1060]]) assert.ok(Math.abs(timeline(s).ms / ms - 1) < 0.25, `${s} ${timeline(s).ms}`);
});

test('une phrase : voix locale imposée, départ, fin, baisse du reste puis retour', () => {
  const b = bench(), h = b.say('Bonjour !');
  assert.ok(h); b.run(50);
  const u = b.synth.spoken[0]; assert.equal(u.voice.localService, true); assert.equal(u.lang, u.voice.lang);
  assert.equal(b.ducks.at(-1), 0.3); assert.equal(b.pl.busy, true);
  b.run(4000); assert.deepEqual(b.ev, ['+Bonjour !', '-Bonjour !:end']);
  assert.equal(b.ducks.at(-1), 1); assert.equal(b.pl.busy, false); assert.equal(b.timers.size, 0, 'aucune minuterie au repos');
});

test('priorités : jamais deux phrases ensemble ; danger coupe, réaction attend la fin du mot, conversation patiente', () => {
  const b = bench(), long = 'Je te raconte ma journée depuis ce matin avec mon voisin';
  b.say(long, { priority: 'talk' }); b.run(900);
  b.say('Hé, le trottoir !', { mood: 'angry' }); assert.equal(b.ev.length, 1, 'pas de coupure au milieu du mot');
  b.run(500); assert.equal(b.ev[1], `-${long}:preempted`); assert.equal(b.ev[2], '+Hé, le trottoir !');
  assert.ok(b.say('On disait donc', { priority: 'talk' })); b.say('Attention !', { priority: 'danger' });
  b.run(10); assert.equal(b.ev[3], '-Hé, le trottoir !:preempted'); b.run(9000);
  assert.deepEqual(b.ev.slice(4), ['+Attention !', '-Attention !:end', '+On disait donc', '-On disait donc:end']);
  assert.equal(b.synth.overlap, 0);
});

test('file bornée, attente bornée, onend une seule fois', () => {
  const b = bench(); let ok = 0;
  for (let i = 0; i < 12; i++) if (b.say('Phrase numéro ' + i, { priority: 'talk' })) ok++;
  assert.ok(ok >= 2 && ok <= 4, String(ok)); b.run(30000);
  assert.equal(b.ev.filter((e) => e[0] === '-').length, ok); assert.equal(b.synth.overlap, 0);
  assert.ok(b.say('Je parle encore un petit moment de tout cela', { mood: 'angry' })); assert.equal(b.say('Trop tard', { mood: 'angry' }), null);
});

test('distance : volume décroissant, refus au loin, arrêt propre en s\'éloignant, cible recyclée', () => {
  const b = bench(), vol = (x) => { const h = b.say('Bonjour', { x }); const v = h.volume; b.pl.stop(h); b.run(200); return v; };
  const v = [1, 15, 20, 25].map(vol); assert.equal(v[0], 1); assert.equal(vol(10), 1, 'plein volume tout près'); assert.ok(v[0] > v[1] && v[1] > v[2] && v[2] > v[3] && v[3] > 0.07, v.join());
  assert.equal(b.say('Trop loin', { x: 40 }), null);
  b.env.cabin = 0.5; assert.ok(Math.abs(vol(1) - v[0] / 2) < 1e-9);
  b.env.cabin = 1; b.ev.length = 0;
  b.say('Je parle pendant que vous partez en voiture'); b.run(500); b.env.listener.x = 60; b.run(500);
  assert.equal(b.ev[1], '-Je parle pendant que vous partez en voiture:far');
  b.env.listener.x = 0; const ped = { position: { x: 2, y: 0, z: 0 }, visible: true };
  b.say('Je marche', { follow: ped }); b.run(100); ped.visible = false; b.run(500); assert.equal(b.ev.at(-1), '-Je marche:lost');
});

test('préférences, volume nul, photo ou pause, onglet caché, fermeture', () => {
  const b = bench();
  for (const [k, v, w] of [['voices', false, true], ['quiet', true, false]]) { b.env.prefs[k] = v; assert.equal(b.say('Non'), null); b.env.prefs[k] = w; }
  b.env.volume = 0.03; const low = b.say('Tout bas'); assert.ok(low && low.volume < 0.05, 'volume général bas : on parle bas, on ne se tait pas'); b.pl.stop(low); b.run(200);
  b.env.volume = 0.7; const std = b.say('Normal'); assert.equal(std.volume, 1, 'réglage de départ : voix au maximum'); b.pl.stop(std); b.run(200);
  b.env.volume = 0; assert.equal(b.say('Non'), null); b.env.volume = 1;
  b.say('Une phrase en cours de route'); b.run(300); b.env.muted = true; b.run(100); assert.equal(b.ev.at(-1), '-Une phrase en cours de route:muted'); b.env.muted = false;
  b.run(300); b.say('Encore une phrase'); b.run(100); b.doc.hidden = true; b.doc.fire('visibilitychange');
  assert.equal(b.ev.at(-1), '-Encore une phrase:muted'); assert.equal(b.synth.active, null); assert.equal(b.ducks.at(-1), 1);
  assert.equal(b.say('Caché'), null); b.doc.hidden = false; b.run(300);
  b.say('Dernière phrase'); b.run(50); b.win.fire('pagehide'); assert.equal(b.synth.active, null);
  b.run(300); b.say('Fin'); b.run(50); b.pl.dispose(); assert.equal(b.ev.at(-1), '-Fin:dispose'); assert.equal(b.pl.ready, false);
  b.run(5000); assert.equal(b.timers.size, 0); assert.equal([...Object.values(b.win.m), ...Object.values(b.doc.m), ...Object.values(b.synth.m)].reduce((n, s) => n + s.size, 0), 0);
});

test('pannes : onend perdu, départ muet, moteur cassé puis repos', () => {
  let b = bench({ mode: 'noend' }); b.say('Bonjour'); b.run(6000); assert.equal(b.ev.at(-1), '-Bonjour:end'); assert.equal(b.pl.busy, false);
  b = bench({ mode: 'nostart' }); b.say('Bonjour'); b.run(3000); assert.deepEqual(b.ev, ['-Bonjour:timeout']);
  b = bench({ mode: 'broken' }); for (let i = 0; i < 3; i++) { assert.ok(b.say('Essai')); b.run(400); }
  assert.equal(b.pl.state, 'sick'); assert.equal(b.say('Essai'), null); b.synth.mode = 'ok'; b.run(46000); assert.equal(b.pl.state, 'ok'); assert.ok(b.say('Essai'));
});

test('geste requis : silence avant, amorce au geste, refus du navigateur', () => {
  const b = bench({ unlocked: false }); assert.equal(b.pl.state, 'locked'); assert.equal(b.say('Bonjour'), null); assert.equal(b.synth.spoken.length, 0);
  b.win.fire('click'); assert.equal(b.synth.spoken[0].volume, 0); assert.equal(b.synth.spoken[0].text, ' '); assert.equal(b.synth.spoken[0].voice.localService, true);
  assert.ok(b.pl.ready); assert.ok(b.say('Bonjour')); b.run(3000); assert.equal(b.ev.at(-1), '-Bonjour:end'); assert.equal(b.synth.overlap, 0);
  b.synth.mode = 'denied'; b.say('Refusé'); b.run(100); assert.equal(b.ev.at(-1), '-Refusé:locked'); assert.equal(b.pl.state, 'locked');
  b.synth.mode = 'ok'; b.win.fire('keydown'); b.run(800); assert.ok(b.say('Merci'));
});

test('sans voix locale : null sans erreur ; voix arrivées plus tard ; moteur absent', () => {
  const b = bench({ list: [V('Google français', 'fr-FR', false)] }); assert.equal(b.pl.voicesCount, 0); assert.equal(b.pl.state, 'novoice'); assert.equal(b.say('Bonjour'), null);
  b.synth.list = MAC; b.synth.fire('voiceschanged'); assert.equal(b.pl.voicesCount, 2); assert.ok(b.say('Bonjour'));
  const p = createSpeechPlayer({ synth: null, win: null, doc: null }); assert.equal(p.ready, false); assert.equal(p.state, 'off'); assert.equal(p.say('x'), null); p.dispose();
});

test('phrase longue enchaînée, niveau de bouche entre 0 et 1 et nul hors parole', () => {
  const b = bench(), h = b.say('Alors moi je lui ai dit que la ville était vraiment très jolie ce matin, avec le soleil sur les toits. '.repeat(3), { voice: 'b' });
  let max = 0, zeros = 0, n = 0; for (; b.pl.busy && n < 2000; n++) { b.run(20); const l = b.pl.level(h); assert.ok(l >= 0 && l <= 1); max = Math.max(max, l); if (!l) zeros++; }
  assert.ok(b.synth.spoken.length > 1); assert.equal(b.ev.length, 2); assert.ok(max > 0.8 && zeros > 5); assert.equal(b.pl.level(h), 0); assert.equal(b.pl.level(null), 0);
});

test('personnage donné en objet ou inconnu, branchements', () => {
  const b = bench(); assert.ok(b.say('Un', { voice: DEFAULT_CAST[3] })); b.run(3000); assert.ok(b.say('Deux', { voice: 'inconnu' })); assert.ok(b.pl.castOf('a').device);
  const d = speechDeps({ camera: { position: { x: 1 } }, player: { mode: 'vehicle', camera: { viewName: 'capot' } }, ui: { isOpen: () => true } });
  assert.equal(d.cabin(), 0.7); assert.equal(d.muted(), true); assert.equal(d.volume(), 0.8);
  const calls = []; const node = () => ({ disconnect: () => calls.push('d'), connect: () => calls.push('c') });
  const g = { ...node(), gain: { setTargetAtTime: (k) => calls.push(k) } }; insertDuck({ createGain: () => g, currentTime: 0 }, [node(), node()], {})(0.6);
  assert.deepEqual(calls, ['d', 'c', 'd', 'c', 'c', 0.6]);
});
