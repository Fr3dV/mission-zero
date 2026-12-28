// Sons de l'incendie : le souffle du jet d'eau et le ronflement crépitant du feu, le plus proche de chaque sorte. Deux boucles
// de bruit fabriquées une fois, branchées sur la voie des effets de audio/ (ctx.audio.context, ctx.audio.buses.sfx) ; seuls
// les volumes et la position gauche-droite bougent, huit fois par seconde. Sans son disponible : ne fait rien.
//
// createFireSound(ctx) -> { hear(kind 'water' | 'fire', x, y, z, force 0..1), update(dt), dispose() }  hear à rappeler à chaque image
const RATE = 22050, SECS = 2.7, FAR = 70, TICK = 0.125;

/** Deux secondes et demie de bruit bouclables sans clic ; crépitements posés au hasard pour le feu. Pur (testé). */
export function noiseLoop(out, fire, rnd = Math.random) {
  const n = out.length, fade = Math.min(n >> 2, 2048);
  let slow = 0, pop = 0;
  for (let i = 0; i < n; i++) {
    const w = rnd() * 2 - 1;
    if (!fire) { out[i] = w * 0.5; continue; }
    slow += (w - slow) * 0.035;
    if (rnd() < 14 / RATE) pop = 0.35 + rnd() * 0.55;
    pop *= 0.985;
    out[i] = slow * 2.2 + w * pop;
  }
  // raccord : la fin se fond dans le début
  for (let i = 0; i < fade; i++) { const u = i / fade; out[n - fade + i] = out[n - fade + i] * (1 - u) + out[i] * u; }
  return fade / RATE; // (la boucle repart après le fondu)
}
/** Volume à d mètres : plein au pied du feu, nul au-delà de FAR. */
export const loud = (force, d) => (d >= FAR ? 0 : force * (1 - d / FAR) / (1 + (d / 14) ** 2));

export function createFireSound(ctx) {
  const mk = () => ({ v: 0, x: 0, z: 0, out: null, pan: null, src: null });
  const ch = { water: mk(), fire: mk() };
  let t = 0, dead = false;
  function build(c, kind) {
    const A = ctx.audio, ac = A?.context, bus = A?.buses?.sfx;
    if (!A?.ready || !ac || !bus) return false;
    const buf = ac.createBuffer(1, Math.round(RATE * SECS), RATE), from = noiseLoop(buf.getChannelData(0), kind === 'fire');
    c.src = ac.createBufferSource(); c.src.buffer = buf; c.src.loop = true; c.src.loopStart = from; c.src.loopEnd = SECS;
    const f = ac.createBiquadFilter(), g = c.out = ac.createGain();
    if (kind === 'water') { f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = 0.45; } else { f.type = 'lowpass'; f.frequency.value = 3200; }
    g.gain.value = 0; c.pan = ac.createStereoPanner?.() || null;
    c.src.connect(f); f.connect(g); if (c.pan) { g.connect(c.pan); c.pan.connect(bus); } else g.connect(bus);
    c.src.start();
    return true;
  }
  function apply(c, kind, gain) {
    if (!c.src && !(c.v > 0.004 && build(c, kind))) { c.v = 0; return; }
    const now = ctx.audio.context.currentTime, g = c.out.gain;
    // (sans nouvelle consigne, jeu en pause par exemple, le son s'éteint de lui-même)
    g.cancelScheduledValues(now); g.setTargetAtTime(c.v * gain, now, 0.12); g.setTargetAtTime(0, now + 0.5, 0.15);
    if (c.pan && c.v > 0) { const e = ctx.camera.matrixWorld.elements, dx = c.x - e[12], dz = c.z - e[14], d = Math.hypot(dx, dz) || 1; c.pan.pan.setTargetAtTime((dx * e[0] + dz * e[2]) / d * 0.6, now, 0.12); }
    c.v = 0;
  }
  return {
    hear(kind, x, y, z, force) {
      const p = ctx.camera?.position, c = ch[kind];
      if (!p || dead) return;
      const v = loud(force, Math.hypot(x - p.x, y - p.y, z - p.z));
      if (v > c.v) { c.v = v; c.x = x; c.z = z; }
    },
    update(dt) {
      if (dead || (t += dt) < TICK) return;
      t = 0;
      try { apply(ch.water, 'water', 1.3); apply(ch.fire, 'fire', 0.9); } catch (e) { dead = true; console.warn('[événements] son du feu', e); }
    },
    dispose() { dead = true; for (const k in ch) { const c = ch[k]; try { c.src?.stop(); c.src?.disconnect(); c.out?.disconnect(); c.pan?.disconnect(); } catch { /* déjà arrêté */ } } },
  };
}
