// L'Aile (contrat v7, V3) : plané depuis les hauteurs. Branche SÉPARÉE du contrôleur à pied : player/index.js n'y
// branche qu'une ligne d'aiguillage. La physique est une fonction pure (stepGlide), testée sous Node.
// Conventions du joueur : avant = (−sin yaw, −cos yaw) ; moveX > 0 = droite = yaw qui diminue.
// Aucun import : le fichier se charge tel quel sous Node (tests purs) ; STEP_UP vient de access.stepUp, THREE de l'appelant.

// ------------------------------------------------------------------ constantes du vol
export const GLIDE_SPEED = 13, GLIDE_SINK = 2.4;      // m/s : vol sans commande (47 km/h)
export const DIVE_SPEED = 22, DIVE_SINK = 7;          // piqué maintenu (input.state.dive)
export const BRAKE_SPEED = 9, BRAKE_SINK = 1.8;       // manche en arrière (moveY < −0,3)
export const SPEED_RATE = 1.5, SINK_RATE = 3;         // convergence exponentielle (1/s)
export const TURN_RATE = 0.9;                         // rad/s, manche à fond
export const BANK_MAX = 25 * Math.PI / 180;           // inclinaison visuelle
export const OPEN_MIN_ALT = 6;                        // m au-dessus de la surface pour ouvrir
export const REOPEN_SEC = 0.6;                        // délai après une fermeture
export const AIR_MIN_SEC = 0.15;                      // pas d'ouverture dans l'image du saut
export const EDGE_MARGIN = 200;                       // m : bande où le vent ramène vers la ville
export const LAND_MAX_SINK = 4, LAND_MAX_SPEED = 16;  // au-delà : on titube à la pose
const RADIUS = 0.5, AIR_CATCH = 0.3;                  // même requête de sol que le contrôleur à pied
const TAU = Math.PI * 2;
const wrap = (a) => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/**
 * Un pas de vol (PUR). state = { x, y, z, yaw, speed (horizontale), sink (>= 0, vers le bas), bank } ;
 * input = { turn (−1..1, > 0 = droite), dive (bool), brake (bool), wind (rad/s imposé par le bord de ville, 0 sinon) }.
 * Rend un NOUVEL état. La hauteur ne remonte jamais (sink >= 0).
 */
export function stepGlide(s, input, dt) {
  const turn = clamp(+input?.turn || 0, -1, 1);
  const vT = input?.dive ? DIVE_SPEED : input?.brake ? BRAKE_SPEED : GLIDE_SPEED;
  const sT = input?.dive ? DIVE_SINK : input?.brake ? BRAKE_SINK : GLIDE_SINK;
  const speed = s.speed + (vT - s.speed) * (1 - Math.exp(-SPEED_RATE * dt));
  const sink = Math.max(0, s.sink + (sT - s.sink) * (1 - Math.exp(-SINK_RATE * dt)));
  const wind = +input?.wind || 0;
  const rate = wind !== 0 ? wind : -turn * TURN_RATE;
  const yaw = wrap(s.yaw + rate * dt);
  const bankT = clamp(rate / TURN_RATE, -1, 1) * BANK_MAX; // droite (rate < 0) : rotation z négative
  const bank = (s.bank || 0) + (bankT - (s.bank || 0)) * (1 - Math.exp(-5 * dt));
  return {
    x: s.x - Math.sin(yaw) * speed * dt, y: s.y - sink * dt, z: s.z - Math.cos(yaw) * speed * dt,
    yaw, speed, sink, bank,
  };
}

/**
 * Vent de bord de ville (PUR) : taux de virage (rad/s) qui ramène le cap vers l'intérieur, 0 loin du bord ou si le cap
 * rentre déjà. bounds = { minX, maxX, minZ, maxZ }.
 */
export function edgeWind(x, z, yaw, bounds, margin = EDGE_MARGIN) {
  if (!bounds) return 0;
  const nx = (x < bounds.minX + margin ? 1 : 0) - (x > bounds.maxX - margin ? 1 : 0);
  const nz = (z < bounds.minZ + margin ? 1 : 0) - (z > bounds.maxZ - margin ? 1 : 0);
  if (!nx && !nz) return 0;
  const l = Math.hypot(nx, nz), ix = nx / l, iz = nz / l;
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  if (fx * ix + fz * iz > 0.5) return 0;            // le cap rentre déjà franchement
  const d = wrap(Math.atan2(-ix, -iz) - yaw);
  return (d >= 0 ? 1 : -1) * TURN_RATE;
}

/**
 * @param access { getV() -> { vx, vz, vy }, setV(vx, vz, vy), land(dropFromY), groundAt(x, z, y), airborne(fallTop), stepUp }
 */
export function createWing(ctx, p, input, access) {
  const { bus } = ctx;
  let F = null;            // vol en cours : état de stepGlide + suivi
  let closedAt = -10, airT = 0, time = 0;
  const STEP_UP = access.stepUp ?? 0.6;

  const hasFeat = () => { const f = ctx.store?.feat; return Array.isArray(f) && f.includes('wing'); };
  const altNow = () => Math.max(0, p.pos.y - access.groundAt(p.pos.x, p.pos.z, p.pos.y));

  function can() {
    return !p.gliding && p.mode === 'foot' && !p.vehicle && !p.grounded && !p.knocked && !p.carjacking && !p.photo?.on
      && hasFeat() && airT >= AIR_MIN_SEC && time - closedAt >= REOPEN_SEC && altNow() >= OPEN_MIN_ALT;
  }

  function open() {
    if (!can()) return false;
    const v = access.getV(), sp = Math.hypot(v.vx, v.vz);
    F = {
      x: p.pos.x, y: p.pos.y, z: p.pos.z, yaw: sp > 0.5 ? Math.atan2(-v.vx, -v.vz) : p.yaw, speed: sp, sink: Math.max(0, -v.vy), bank: 0,
      y0: p.pos.y, dist: 0, sec: 0, armed: false, warned: false, wasWater: false,
    };
    p.gliding = true; p.anim = 'glide'; p.yaw = F.yaw;
    p.alt = altNow();
    p.camera?.transition?.();
    bus.emit('player:glide', { x: p.pos.x, y: p.pos.y, z: p.pos.z, alt: p.alt });
    return true;
  }

  /** Fin de vol. how : 'land' | 'close' | 'wall' | 'water'. */
  function end(how, keep = 1) {
    if (!F) return;
    const f = F; F = null;
    p.gliding = false; closedAt = time; airT = 0;
    const fx = -Math.sin(f.yaw), fz = -Math.cos(f.yaw);
    access.setV(fx * f.speed * keep, fz * f.speed * keep, how === 'land' || how === 'water' ? 0 : -f.sink);
    if (how === 'close' || how === 'wall') { access.airborne(p.pos.y); p.anim = 'fall'; } // chute libre comptée depuis la fermeture
    p.camera?.transition?.();
    bus.emit('player:glideEnd', {
      how, dist: f.dist, sec: f.sec, drop: Math.max(0, f.y0 - p.pos.y), x: p.pos.x, y: p.pos.y, z: p.pos.z, speed: f.speed, sink: f.sink,
    });
  }
  /** Fermeture volontaire (Saut en vol, sondes, tactile). */
  function close() { if (F) end('close'); }
  /** Annulation sans chute (téléportation, montée en voiture) : la voile disparaît, aucun événement de pose. */
  function cancel() { if (F) end('close', 0); }

  function splash() {
    end('water', 0);
    let rp = null;
    try { rp = ctx.world?.nearestRoadPoint?.(p.pos.x, p.pos.z); } catch { rp = null; }
    if (rp && Number.isFinite(rp.x) && Number.isFinite(rp.z)) p.teleport(rp.x, rp.z, Number.isFinite(rp.yaw) ? rp.yaw : p.yaw, rp.y);
    bus.emit('toast', { text: 'Plouf ! Retour sur la berge.', kind: 'info' });
  }

  /**
   * À appeler à chaque image à pied, AVANT le contrôleur : tient p.alt à jour et ouvre la voile sur le front de Saut.
   * Rend true si le vol (déjà ouvert ou ouvert à l'instant) prend l'image.
   */
  function poll(dt) {
    time += dt;
    if (F) return true;
    if (p.grounded) { airT = 0; p.alt = 0; return false; }
    airT += dt;
    p.alt = altNow();
    return input.pressed('jump') ? open() : false;
  }

  function update(dt) {
    const f = F; if (!f) return;
    const st = input.state;
    if (input.pressed('jump') && f.sec > 0) return close();
    // piqué : pris en compte seulement après un relâchement postérieur à l'ouverture (jamais state.sprint)
    if (!st.dive) f.armed = true;
    const wind = edgeWind(f.x, f.z, f.yaw, ctx.BOUNDS);
    if (wind !== 0 && !f.warned) { f.warned = true; bus.emit('toast', { text: 'Le vent vous ramène vers la ville.', kind: 'info' }); }
    const yPrev = f.y;
    const n = stepGlide(f, { turn: st.moveX, dive: f.armed && !!st.dive, brake: st.moveY < -0.3, wind }, dt);
    let nx = n.x, nz = n.z;
    // bord même : la composante sortante est annulée (jamais d'arrêt net ni de fermeture)
    const B = ctx.BOUNDS;
    if (B) { nx = clamp(nx, B.minX, B.maxX); nz = clamp(nz, B.minZ, B.maxZ); }
    // obstacles : choc de face = fermeture, frôlement = glissement
    const col = ctx.collision;
    if (col?.resolveCircle) {
      const r = col.resolveCircle(nx, nz, RADIUS, n.y + 0.9);
      if (r.hit) {
        const vx = -Math.sin(n.yaw) * n.speed, vz = -Math.cos(n.yaw) * n.speed, d = vx * r.nx + vz * r.nz;
        if (d < -0.5 * n.speed) {
          f.yaw = n.yaw; f.speed = n.speed * 0.2; f.sink = n.sink; f.y = n.y; f.sec += dt;
          if (Number.isFinite(r.x) && Number.isFinite(r.z)) { f.x = r.x; f.z = r.z; }
          p.pos.x = f.x; p.pos.y = f.y; p.pos.z = f.z;
          return end('wall');
        }
        if (d < 0) { // glisse : le cap suit la trajectoire tangente
          const tx = vx - d * r.nx, tz = vz - d * r.nz;
          if (Math.hypot(tx, tz) > 0.2) n.yaw = Math.atan2(-tx, -tz);
        }
        if (Number.isFinite(r.x) && Number.isFinite(r.z)) { nx = r.x; nz = r.z; }
      }
    }
    f.dist += Math.hypot(nx - f.x, nz - f.z); f.sec += dt;
    const px = f.x, pz = f.z;
    f.x = nx; f.z = nz; f.y = n.y; f.yaw = n.yaw; f.speed = n.speed; f.sink = n.sink; f.bank = n.bank;
    // eau survolée : la surface rendue par la couche de hauteur (quai) est ignorée
    const w = ctx.world;
    const water = !!w?.isWater?.(nx, nz);
    let done = null;
    if (water) {
      const river = w.isRiver ? !!w.isRiver(nx, nz) : true;
      const level = river ? (ctx.WATER_LEVEL ?? 0) + 0.3 : ctx.heightAt(nx, nz) - 1.2;
      if (f.y <= level) { f.y = Math.max(f.y, level - 0.3); done = 'water'; }
    } else {
      // sol : requête à la hauteur de l'image PRÉCÉDENTE (surface franchie pendant l'image retenue)
      const g = access.groundAt(nx, nz, Math.max(yPrev, f.y) + AIR_CATCH - STEP_UP);
      if (f.y <= g) {
        if (f.wasWater && g - f.y > 0.6) { f.x = px; f.z = pz; done = 'water'; } // mur de quai rencontré sous le niveau du quai
        else { f.y = g; done = 'land'; }
      }
    }
    f.wasWater = water;
    p.pos.x = f.x; p.pos.y = f.y; p.pos.z = f.z; p.yaw = f.yaw; p.speed = f.speed; p.anim = 'glide'; p.grounded = false;
    const ch = p.character;
    if (done === 'water') return splash();
    if (done === 'land') {
      const soft = f.sink <= LAND_MAX_SINK && f.speed <= LAND_MAX_SPEED, y0 = f.y0, yaw = f.yaw;
      end('land', soft ? 0.6 : 0.3);
      p.alt = 0;
      access.land(y0);
      p.anim = soft ? 'run' : 'stumble';
      ch.setState({ anim: 'run', speed: p.speed * (soft ? 0.6 : 0.3) });
      if (!soft) ch.knock({ dirX: -Math.sin(yaw), dirZ: -Math.cos(yaw), speed: 1.4 }); // on titube ; jamais de dégât
    } else {
      p.alt = altNow();
      ch.setState({ anim: 'glide', speed: f.speed, bank: f.bank });
    }
    ch.group.position.set(p.pos.x, p.pos.y, p.pos.z);
    ch.group.rotation.y = p.yaw;
  }

  return { can, open, close, cancel, poll, update, get state() { return F; } };
}

// ------------------------------------------------------------------ maillage de la voile
// 1 maillage, 70 triangles (54 sans suspentes) : aile en arc de 9 caissons, 5,5 m d'envergure, sommet 2,4 m au-dessus de
// la tête ; suspentes = 8 quads fins (absentes en qualité basse). Texture 64x64 PARTAGÉE (bandes), teinte par instance.
export const SAIL_SPAN = 5.5, SAIL_TOP = 4.2, SAIL_CELLS = 9;
let sailTex = null;
function sailTexture(THREE) {
  if (sailTex) return sailTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 64, 64);
  const w = 64 / SAIL_CELLS;
  for (let i = 0; i < SAIL_CELLS; i++) { // bandes le long de l'envergure : bouts sombres, caissons alternés
    const k = Math.abs(i - 4);
    g.fillStyle = k === 4 ? '#5a5a5a' : k === 2 ? '#b4b4b4' : k === 0 ? '#e9e9e9' : '#ffffff';
    g.fillRect(Math.round(i * w), 0, Math.ceil(w), 64);
    g.fillStyle = 'rgba(0,0,0,.22)'; g.fillRect(Math.round(i * w), 0, 1, 64); // couture
  }
  g.fillStyle = '#3c3c3c'; g.fillRect(0, 0, 64, 6);   // bord d'attaque
  g.fillStyle = '#2a2a2a'; g.fillRect(0, 60, 64, 4);  // ligne du bas : suspentes
  sailTex = new THREE.CanvasTexture(c);
  sailTex.colorSpace = THREE.SRGBColorSpace;
  sailTex.name = 'voile';
  return sailTex;
}
/** Crée la voile d'un personnage : { mesh, tris, dispose() }. opts = { color, lines (bool), shadow (bool) }. */
export function createSail(THREE, opts = {}) {
  const pos = [], uv = [], idx = [];
  const N = SAIL_CELLS, A = 0.75, R = SAIL_SPAN / 2 / Math.sin(A);
  const V = (x, y, z, u, v) => { pos.push(x, y, z); uv.push(u, 1 - v); return pos.length / 3 - 1; };
  const ribs = [];
  for (let i = 0; i <= N; i++) {
    const a = (i / N - 0.5) * 2 * A, k = (a / A) * (a / A), sa = Math.sin(a), ca = Math.cos(a);
    const x = R * sa, y = SAIL_TOP - R * (1 - ca), chord = 1.7 - 0.7 * k, le = -0.8 + 0.3 * k, u = i / N;
    const mz = le + chord * 0.35, bump = 0.13 * chord;
    ribs.push({
      t0: V(x, y, le, u, 0.02), t1: V(x + sa * bump, y + ca * bump, mz, u, 0.4), t2: V(x, y, le + chord, u, 0.9),
      b0: V(x, y, le, u, 0.12), b2: V(x, y, le + chord, u, 0.9), x, y, z: le + chord * 0.3,
    });
  }
  const quad = (a, b, c, d) => idx.push(a, b, c, a, c, d);
  for (let i = 0; i < N; i++) {
    const p = ribs[i], q = ribs[i + 1];
    quad(p.t0, p.t1, q.t1, q.t0); quad(p.t1, p.t2, q.t2, q.t1); // extrados
    quad(p.b0, q.b0, q.b2, p.b2);                               // intrados
  }
  if (opts.lines !== false) {
    const W = 0.022, hand = (s) => [s * 0.3, 2.02, -0.14];
    for (const [side, list] of [[-1, [0, 1, 2, 4]], [1, [9, 8, 7, 5]]]) for (const i of list) {
      const h = hand(side), r = ribs[i];
      quad(V(h[0] - W, h[1], h[2], 0.5, 0.97), V(h[0] + W, h[1], h[2], 0.5, 0.97), V(r.x + W, r.y, r.z, 0.5, 0.97), V(r.x - W, r.y, r.z, 0.5, 0.97));
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals(); geo.computeBoundingSphere(); geo.computeBoundingBox();
  const mat = new THREE.MeshLambertMaterial({ map: sailTexture(THREE), color: opts.color ?? '#e8483c', side: THREE.DoubleSide });
  mat.name = 'voile';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'voile'; mesh.renderOrder = 0;
  mesh.castShadow = !!opts.shadow; mesh.receiveShadow = false;
  return { mesh, tris: idx.length / 3, dispose() { mesh.removeFromParent(); geo.dispose(); mat.dispose(); } };
}
