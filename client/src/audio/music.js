// Bonus : courte boucle générative façon jazz manouche / accordéon (100 % synthétique, aucune œuvre existante).
// Jouée dans les menus (avant la connexion), puis fondue en douceur à l'entrée en ville. Planification par anticipation depuis update().
const A2 = 110;
const st = (n) => A2 * 2 ** (n / 12);
// grille en la mineur : Am6 | Am6 | Dm6 | Dm6 | E7 | E7 | Am6 | E7
const CHORDS = {
  Am6: { root: 0, notes: [12, 15, 19, 21] }, Dm6: { root: 5, notes: [12 + 5, 15 + 5, 19 + 5 - 12, 21 + 5 - 12] }, E7: { root: 7, notes: [11, 14, 16, 20] },
};
const GRID = ['Am6', 'Am6', 'Dm6', 'Dm6', 'E7', 'E7', 'Am6', 'E7'];
const SCALE = [0, 2, 3, 5, 7, 8, 11]; // la mineur harmonique

export function createMusic(ac, out) {
  const bus = ac.createGain(); bus.gain.value = 0; bus.connect(out);
  const BEAT = 60 / 188;
  let playing = false, stopAt = 0, nextT = 0, beat = 0, deg = 7, rest = 0;

  function pluck(t, f, vol, dur) {
    const o = ac.createOscillator(), g = ac.createGain(), lp = ac.createBiquadFilter();
    o.type = 'sawtooth'; o.frequency.value = f; lp.type = 'lowpass'; lp.Q.value = 1;
    lp.frequency.setValueAtTime(Math.min(6000, f * 6), t); lp.frequency.exponentialRampToValueAtTime(Math.max(200, f * 1.2), t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(lp).connect(g).connect(bus); o.start(t); o.stop(t + dur + 0.02);
  }
  function accordion(t, f, vol, dur) {
    const g = ac.createGain(), lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.03); g.gain.setValueAtTime(vol, t + dur - 0.04); g.gain.linearRampToValueAtTime(0, t + dur);
    for (const [type, det, k] of [['sawtooth', -7, 0.5], ['sawtooth', 8, 0.5], ['square', 0, 0.22]]) {
      const o = ac.createOscillator(), og = ac.createGain(); o.type = type; o.frequency.value = f; o.detune.value = det; og.gain.value = k;
      o.connect(og).connect(lp); o.start(t); o.stop(t + dur + 0.02);
    }
    lp.connect(g).connect(bus);
  }
  function scheduleBeat(t, b) {
    const bar = Math.floor(b / 4) % GRID.length, inBar = b % 4, ch = CHORDS[GRID[bar]];
    // la pompe : basse sur 1 et 3, accord sec sur 2 et 4 (plus doux sur 1 et 3)
    if (inBar === 0) pluck(t, st(ch.root - 12), 0.5, 0.5);
    if (inBar === 2) pluck(t, st(ch.root - 12 + 7 - (ch.root + 7 > 12 ? 12 : 0)), 0.42, 0.45);
    const strong = inBar % 2 === 1;
    ch.notes.forEach((n, i) => pluck(t + i * 0.006, st(n), strong ? 0.13 : 0.06, strong ? 0.11 : 0.2));
    // mélodie d'accordéon : marche aléatoire en croches swinguées, attirée par les notes de l'accord
    for (let k = 0; k < 2; k++) {
      const tt = t + (k ? BEAT * 0.62 : 0);
      if (rest > 0) { rest--; continue; }
      if (Math.random() < 0.14) { rest = 1 + Math.floor(Math.random() * 3); continue; }
      deg += [-2, -1, -1, 1, 1, 2, 3, -3][Math.floor(Math.random() * 8)];
      deg = Math.max(3, Math.min(17, deg));
      let semi = SCALE[deg % 7] + 12 * Math.floor(deg / 7);
      if (k === 0 && inBar === 0) { // temps fort : note de l'accord la plus proche
        let best = semi, bd = 99;
        for (const n of ch.notes) for (const o of [0, 12, 24]) { const d = Math.abs(n + o - semi); if (d < bd) { bd = d; best = n + o; } }
        semi = best;
      }
      const long = Math.random() < 0.2;
      accordion(tt, st(semi + 12), 0.11, BEAT * (long ? 0.95 : 0.36));
      if (long) rest = 1;
    }
  }
  return {
    get playing() { return playing; },
    get fading() { return stopAt > 0; },
    get gain() { return bus; },
    start() {
      if (playing && !stopAt) return;
      if (!playing) { nextT = ac.currentTime + 0.1; beat = 0; }
      playing = true; stopAt = 0;
      bus.gain.cancelScheduledValues(ac.currentTime); bus.gain.setTargetAtTime(0.5, ac.currentTime, 0.3);
    },
    // Fondu de sortie linéaire sur `fade` secondes : la pompe continue de jouer pendant le fondu, puis s'arrête.
    stop(fade = 0.5) {
      if (!playing || stopAt) return;
      const t = ac.currentTime, v = bus.gain.value;
      stopAt = t + Math.max(0.05, fade);
      bus.gain.cancelScheduledValues(t); bus.gain.setValueAtTime(v, t); bus.gain.linearRampToValueAtTime(0, stopAt);
    },
    update() {
      if (!playing) return;
      if (stopAt && ac.currentTime >= stopAt) { playing = false; stopAt = 0; return; }
      if (nextT < ac.currentTime - 0.5) nextT = ac.currentTime + 0.05; // onglet resté en arrière-plan
      while (nextT < ac.currentTime + 0.25) { scheduleBeat(nextT, beat++); nextT += BEAT; }
    },
  };
}

// Musique des missions d'agent : marche sur la pointe des pieds en ré mineur, air original de huit mesures, trois couches qui
// s'ajoutent. 1 : contrebasse pincée et balais ; 2 : accords de clarinette en contretemps et claquements de doigts ;
// 3 : xylophone, caisse claire légère. set(0..3) ; 0 : fondu d'arrêt en 1,5 s. Même planification par anticipation.
const D2 = 73.42, dn = (n) => D2 * 2 ** (n / 12);
const FIGHT_FADE = 1.5;
const C_CH = { Dm: [12, 15, 19], Gm: [12, 17, 20], A7: [11, 17, 19], Bb: [12, 15, 20] }; // demi-tons au-dessus de ré
const C_BARS = [ // [accord des temps 1-2, accord des temps 3-4, basse par temps, air en croches (null = silence)]
  ['Dm', 'Dm', [0, 7, 3, 7], [0, null, 3, null, 7, 6, 7, null]], ['Dm', 'Dm', [12, 10, 9, 7], [12, null, 10, 7, null, 3, 0, null]],
  ['Gm', 'Gm', [5, 12, 8, 6], [5, null, 8, null, 12, 11, 12, null]], ['A7', 'A7', [7, 11, 14, 11], [14, null, 11, 7, null, 5, 2, null]],
  ['Dm', 'Dm', [0, 7, 3, 7], [0, null, 3, null, 7, 6, 7, null]], ['Bb', 'Bb', [8, 12, 8, 7], [8, null, 12, null, 15, null, 12, 8]],
  ['Gm', 'A7', [5, 8, 7, 11], [10, 8, 5, null, 11, 7, 5, 2]], ['Dm', 'Dm', [0, 7, 0, 1], [0, null, null, 7, 0, null, null, null]],
];
export function createCombatMusic(ac, out) {
  const bus = ac.createGain(); bus.gain.value = 0; bus.connect(out);
  const layers = [0, 0, 0].map(() => { const g = ac.createGain(); g.gain.value = 0; g.connect(bus); return g; });
  const BEAT = 60 / 138, SWING = 0.6, offAt = [0, 0, 0];
  let level = 0, playing = false, stopAt = 0, nextT = 0, beat = 0, noise = null;

  const env = (t, vol, dur, attack = 0.004) => { const g = ac.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.0008, t + dur); return g; };
  function note(dest, t, f, vol, dur, type, cut, attack) {
    const o = ac.createOscillator(), g = env(t, vol, dur, attack), lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = cut;
    o.type = type; o.frequency.value = f; o.connect(lp).connect(g).connect(dest); o.start(t); o.stop(t + dur + 0.02);
  }
  function brush(dest, t, vol, dur, f, q) {
    if (!noise) { noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate); const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
    const s = ac.createBufferSource(), b = ac.createBiquadFilter(), g = env(t, vol, dur, 0.003); s.buffer = noise; b.type = 'bandpass'; b.frequency.value = f; b.Q.value = q;
    s.connect(b).connect(g).connect(dest); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
  }
  const heard = (i, t) => level > i || offAt[i] > t; // une couche qui s'éteint joue encore pendant son fondu
  function scheduleBeat(t, b) {
    const bar = C_BARS[Math.floor(b / 4) % C_BARS.length], n = b % 4, chord = C_CH[bar[n < 2 ? 0 : 1]], off = t + BEAT * SWING;
    const f = dn(bar[2][n]); note(layers[0], t, f, 0.5, 0.42, 'triangle', 700); note(layers[0], t, f * 2, 0.1, 0.14, 'sawtooth', 1100);
    brush(layers[0], t, n % 2 ? 0.16 : 0.08, 0.09, 5200, 0.7); brush(layers[0], off, 0.06, 0.05, 7000, 0.8);
    if (heard(1, t)) {
      if (n % 2) brush(layers[1], t, 0.42, 0.045, 1900, 2.5);
      for (const c of chord) note(layers[1], off, dn(c + 12), 0.075, n === 3 ? 0.3 : 0.13, 'square', 1500, 0.012);
    }
    if (heard(2, t)) {
      for (let k = 0; k < 2; k++) { const m = bar[3][n * 2 + k]; if (m == null) continue; const tt = k ? off : t, x = dn(m + 36); note(layers[2], tt, x, 0.24, 0.2, 'sine', 9000, 0.002); note(layers[2], tt, x * 3.9, 0.05, 0.06, 'sine', 12000, 0.001); note(layers[2], tt, x / 2, 0.06, 0.16, 'square', 1700, 0.006); }
      brush(layers[2], t, n % 2 ? 0.3 : 0.1, 0.08, 2600, 0.6); if (n === 3) { brush(layers[2], off, 0.16, 0.05, 2600, 0.6); brush(layers[2], off + BEAT * 0.2, 0.2, 0.05, 2600, 0.6); }
    }
  }
  return {
    get playing() { return playing; },
    get level() { return level; },
    get gain() { return bus; },
    set(n) {
      if (n === level) return;
      const t = ac.currentTime, was = level; level = n;
      if (n > 0) {
        if (!playing) { playing = true; beat = 0; nextT = t + 0.12; }
        if (!was) { stopAt = 0; bus.gain.cancelScheduledValues(t); bus.gain.setTargetAtTime(0.48, t, 0.25); }
        for (let i = 0; i < 3; i++) { layers[i].gain.cancelScheduledValues(t); layers[i].gain.setTargetAtTime(n > i ? 1 : 0, t, n > i ? 0.35 : 0.5); if (n <= i && was > i) offAt[i] = t + 2; }
      } else { stopAt = t + FIGHT_FADE; const v = bus.gain.value; bus.gain.cancelScheduledValues(t); bus.gain.setValueAtTime(v, t); bus.gain.linearRampToValueAtTime(0, stopAt); for (let i = 0; i < 3; i++) if (was > i) offAt[i] = stopAt; }
    },
    update() {
      if (!playing) return;
      if (stopAt && ac.currentTime >= stopAt) { playing = false; stopAt = 0; return; }
      if (nextT < ac.currentTime - 0.5) nextT = ac.currentTime + 0.05; // onglet resté en arrière-plan
      while (nextT < ac.currentTime + 0.25) { scheduleBeat(nextT, beat++); nextT += BEAT; }
    },
  };
}
