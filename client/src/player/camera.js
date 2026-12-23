// Caméra 3e personne : orbite à pied, poursuite à ressort en voiture (recul + FOV avec la vitesse,
// tremblement, regard arrière, 3 vues), anti-traversée des murs, jamais sous le sol.
// Niveaux superposés : ctx.heightAt reçoit la hauteur de la caméra ; elle reste SOUS un tablier ou une dalle
// quand le joueur est dessous (jamais « posée » dessus), et sur le tablier quand il est dessus.
// Effets « fun » (contrat v6) : kick(deg) = coup de champ bref, sway = décalage latéral en dérive (lecture de
// vehicle.driftAngle), orbit({x, z, y, dur}) = tour de présentation interrompu par toute entrée. Les préférences
// (ctx.ui.prefs.fx, prefers-reduced-motion) sont lues au moment de chaque effet, jamais à la création.
import { STEP_UP } from '@shared/terrain.js';
const TAU = Math.PI * 2;
const wrap = (a) => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
const dampAngle = (cur, target, rate, dt) => cur + wrap(target - cur) * (1 - Math.exp(-rate * dt));

export const CAMERA_VIEWS = ['proche', 'loin', 'capot'];
const BASE_FOV = 60;
// poursuite repoussée par un mur : marge (m) autour de la caisse et hauteur (m) au-dessus du toit où la caméra monte
const CAM_BODY_MARGIN = 0.5, CAM_ROOF_CLEAR = 0.9;
const KICK_MAX = 8;                        // degrés de champ ajoutés au plus par les coups cumulés
const SWAY_MAX = 0.6, SWAY_MIN = 0.08, SWAY_FULL = 0.55; // m ; angle de dérive (rad) où le décalage commence / est complet
const ORBIT_MAX = 3.4, ORBIT_SWEEP = 2.6;  // s (le contrat dit 3,5 au plus, image de fin comprise) ; rad parcourus par une orbite de durée maximale
// visée (missions de secours) : recul, site et champ de la caméra ; hauteur voulue du point visé dans l'image (0 = milieu,
// 1 = bord haut), plus basse en portrait où l'encart de mission et les messages couvrent le tiers haut
const AIM_DIST = 8.5, AIM_PITCH = 0.12, AIM_HIGH = 0.5, AIM_FOV = 68, AIM_NDC = 0.3, AIM_NDC_TALL = 0.08, AIM_SIDE = 0.2, AIM_MAX_EL = 1.25;
const AIM_OFFS = [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.2, -1.2]; // rad : azimuts essayés autour de l'opposé du point visé
const ORBIT_MIN = 3.4;                     // m : distance minimale de la caméra au centre de la voiture pendant l'orbite (jamais dans la carrosserie)

export function createCameraRig(ctx, player, input) {
  const { camera, collision, heightAt } = ctx;
  const rig = {
    yaw: 0, pitch: 0.22,          // orbite (yaw = direction regardée, même convention que le joueur)
    footDist: 4.6,
    view: 0,                      // index dans CAMERA_VIEWS (en voiture)
    fov: BASE_FOV,
    trauma: 0,                    // secousse (0..1), décroît seule
    /** point d'intérêt temporaire (vol de voiture) : la caméra à pied se recadre dessus */
    focus: null,
    tooClose: false,              // caméra collée au personnage (on le masque)
    get viewName() { return CAMERA_VIEWS[rig.view]; },
    nextView() { rig.view = (rig.view + 1) % CAMERA_VIEWS.length; return rig.viewName; },
    setView(v) { const i = typeof v === 'number' ? v : CAMERA_VIEWS.indexOf(v); if (i >= 0) rig.view = i % CAMERA_VIEWS.length; },
    shake(amount = 0.5) { rig.trauma = Math.min(1, rig.trauma + amount); },
    /** Coup de champ : +deg degrés d'un coup, retombés à moins de 0,2° en 0,6 s. Sans effet si les effets sont coupés. */
    kick(deg = 4) {
      const k = fxScale();
      if (k > 0 && Number.isFinite(deg)) kickAmt = clamp(kickAmt + deg * k, -KICK_MAX, KICK_MAX);
    },
    /** décalage latéral courant (m, signé, <= 0,6) dû à la dérive ; 0 en ligne droite, à pied et effets coupés */
    get sway() { return swayS; },
    /** true pendant un tour de présentation */
    get orbiting() { return O.on; },
    /**
     * Tour de présentation autour d'un point (voiture livrée…) : { x, z, y?, dur <= 3,5 s, r? }.
     * Toute entrée du joueur l'interrompt ; la main est rendue par transition(). Effets coupés : plan fixe, sans rotation.
     */
    orbit(o = {}) {
      if (!Number.isFinite(o.x) || !Number.isFinite(o.z)) return false;
      const y = Number.isFinite(o.y) ? o.y : heightAt ? heightAt(o.x, o.z, player.pos.y) : player.pos.y;
      O.x = o.x; O.z = o.z; O.y = Number.isFinite(y) ? y : player.pos.y;
      O.dur = clamp(Number.isFinite(o.dur) ? o.dur : 3, 0.4, ORBIT_MAX); O.t = 0;
      const dx = camera.position.x - o.x, dz = camera.position.z - o.z, d = Math.hypot(dx, dz);
      O.a0 = d > 0.5 ? Math.atan2(dx, dz) : rig.yaw;
      O.r = clamp(Number.isFinite(o.r) ? o.r : d, 6, 9);
      O.sweep = ORBIT_SWEEP * (O.dur / ORBIT_MAX) * fxScale();
      O.act0 = input.activity; O.lim = 99; O.on = true;
      rig.transition();
      return true;
    },
    /**
     * Visée au volant, à l'arrêt : la caméra tourne autour du véhicule pour montrer à la fois lui et le point (x, y, z) — la
     * fenêtre en feu qu'on arrose, le chat dans l'arbre. À rappeler tant que ça dure (elle rend la main `sec` s après le
     * dernier appel). Accélérer, freiner ou regarder derrière l'annule ; la souris et le manche droit orientent toujours.
     * hides(ax, ay, az, bx, by, bz) -> bool, facultatif : ce que la collision ignore et qui cache b vu de a (feuillage).
     */
    aimAt(x, y, z, sec = 0.3, hides = null) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
      if (Math.abs(x - A.x) + Math.abs(y - A.y) + Math.abs(z - A.z) > 3) A.set = false;
      A.x = x; A.y = y; A.z = z; A.t = Math.max(A.t, sec); A.hides = hides;
    },
    /** 0..1 : part de la visée dans le cadrage (0 : poursuite ordinaire) */
    get aiming() { return aimS; },
    /** Replace instantanément la caméra derrière le joueur. */
    snap(yaw = player.yaw) { rig.yaw = yaw; orbitYaw = 0; orbitPitch = 0; chaseYaw = yaw; limit = 99; blend = 1; hasPos = false; O.on = false; swayS = 0; aimS = 0; A.t = 0; A.set = false; },
    /** Démarre un fondu depuis la position actuelle (changement de mode). */
    transition() { blend = 0; fromPos.copy(camera.position); fromLook.copy(look); },
    update,
    /** Distance libre cible -> caméra (partagée avec la caméra du mode photo, photocam.js). */
    freeDistance: (tx, ty, tz, dx, dy, dz, dist) => freeDistance(tx, ty, tz, dx, dy, dz, dist),
  };
  const V3 = ctx.THREE.Vector3;
  const look = new V3(), fromPos = new V3(), fromLook = new V3(), want = new V3(), target = new V3(), aimLook = new V3();
  let focusS = 0, fx0 = 0, fz0 = 0, downS = 0, orbitYaw = 0, orbitPitch = 0, chaseYaw = 0, limit = 99, blend = 1, hasPos = false;
  let distV = 7, spSmooth = 0, accSmooth = 0, lastSpeed = 0, reverseT = 0, shakeT = 0, backSmooth = 0;
  let kickAmt = 0, swayS = 0, motion = null, glideS = 0, liftS = 0;
  const O = { on: false, x: 0, y: 0, z: 0, t: 0, dur: 3, a0: 0, r: 7, sweep: 0, act0: 0, lim: 99 };
  let aimS = 0;
  const A = { x: 0, y: 0, z: 0, t: 0, yaw: 0, pitch: AIM_PITCH, set: false, vx: 0, vz: 0, hides: null };

  /** Intensité des effets de caméra : 1 = complets, 0,5 = discrets, 0 = coupés (réglage ou prefers-reduced-motion). */
  function fxScale() {
    const fx = ctx.ui?.prefs?.fx;
    if (fx === 'off') return 0;
    if (motion === null) { try { motion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : false; } catch { motion = false; } }
    if (motion && motion.matches) return 0;
    return fx === 'soft' ? 0.5 : 1;
  }
  // figures et réceptions : seules celles de MA voiture comptent (les événements style:* ne concernent que le joueur local)
  ctx.bus?.on?.('style:trick', (e) => { if (e?.kind === 'near') rig.kick(4); });
  ctx.bus?.on?.('style:bank', (e) => { rig.kick(clamp(1 + (e?.pts || 0) / 4000, 1, 2.5)); });
  ctx.bus?.on?.('vehicle:landed', (e) => {
    if (!e?.vehicle || e.vehicle !== player.vehicle) return;
    const k = fxScale();
    if (k > 0) rig.shake(clamp((e.landV || 0) / 14, 0.08, 0.7) * k); // secousse proportionnelle à la vitesse de réception
  });

  /** Distance maximale libre entre la cible et la caméra (obstacles statiques). */
  function freeDistance(tx, ty, tz, dx, dy, dz, dist) {
    const N = 10;
    let sPrev = heightAt ? heightAt(tx, tz, ty) : 0;
    for (let i = 1; i <= N; i++) {
      const d = (dist * i) / N, x = tx + dx * d, y = ty + dy * d, z = tz + dz * d;
      if (collision?.test && collision.test(x, z, 0.28, y)) return Math.max(0.7, (dist * (i - 1)) / N - 0.1);
      if (heightAt) {
        // un niveau supérieur apparaît au-dessus du rayon (tablier de pont, dalle de trémie) : la caméra reste dessous
        const s = heightAt(x, z, y);
        if (s - sPrev > STEP_UP * 0.9 && y < s + 0.35) return Math.max(0.7, (dist * (i - 1)) / N - 0.1);
        sPrev = s;
      }
    }
    return dist;
  }

  /**
   * Azimut et hauteur de visée : à l'opposé du point visé, ou de côté (le long de la rue) quand une façade ne laisse pas de
   * recul, un peu plus haut quand un arbre le cache. Calculé une fois par arrêt (18 positions), jamais par image.
   */
  function pickAim(v, ty, dist) {
    const tx = v.pos.x, tz = v.pos.z, back = Math.atan2(tx - A.x, tz - A.z);
    let best = -1e9;
    A.yaw = back; A.pitch = AIM_PITCH;
    for (let i = 0; i < 2 * AIM_OFFS.length; i++) {
      const o = AIM_OFFS[i >> 1], pitch = i & 1 ? AIM_HIGH : AIM_PITCH, cp = Math.cos(pitch), sp = Math.sin(pitch);
      const a = back + o, dx = Math.sin(a) * cp, dz = Math.cos(a) * cp;
      const d = Math.min(dist, freeDistance(tx, ty, tz, dx, sp, dz, dist));
      const cx = tx + dx * d, cy = ty + sp * d, cz = tz + dz * d;
      // écart horizontal, vu de la caméra, entre le point visé et le véhicule : au-delà d'un demi-champ, l'un des deux sort
      const sep = Math.abs(wrap(Math.atan2(cx - A.x, cz - A.z) - a));
      let score = d - (camera.aspect < 1 ? 14 : 6) * sep - 1.5 * Math.abs(o) - (i & 1 ? 1.5 : 0);
      const ex = A.x - cx, ey = A.y - cy, ez = A.z - cz, l = Math.hypot(ex, ey, ez), far = l - 2.5;
      if (far > 1 && freeDistance(cx, cy, cz, ex / l, ey / l, ez / l, far) < far) score -= 5; // quelque chose masque le point
      else if (A.hides && A.hides(cx, cy, cz, A.x, A.y, A.z)) score -= 5;
      if (score > best) { best = score; A.yaw = a; A.pitch = pitch; }
    }
    A.vx = tx; A.vz = tz; A.set = true;
  }

  function update(dt) {
    const st = input.state;
    const sens = 0.0024;
    const v = player.vehicle;
    let fovTarget = BASE_FOV, dist, hideCharacter = false;
    let shakeAmp = 0;

    // tour de présentation : toute entrée (touche, bouton, manette, doigt, souris) rend la main
    if (O.on) {
      O.t += dt;
      if (O.t >= O.dur || input.activity !== O.act0 || st.moveX !== 0 || st.moveY !== 0 || st.throttle > 0.05 || st.brake > 0.05
        || st.lookDX !== 0 || st.lookDY !== 0 || st.zoom !== 0 || st.jump || st.handbrake) { O.on = false; rig.transition(); }
    }
    if (O.on) {
      rig.tooClose = false;
      const u = O.t / O.dur, a = O.a0 + O.sweep * u * u * (3 - 2 * u), pitch = 0.3;
      const cp = Math.cos(pitch), dx = Math.sin(a) * cp, dy = Math.sin(pitch), dz = Math.cos(a) * cp;
      target.set(O.x, O.y + 0.85, O.z);
      let free = freeDistance(target.x, target.y, target.z, dx, dy, dz, O.r);
      if (free < ORBIT_MIN) {
        // obstacle tout près de la voiture. Fin (réverbère, tronc, poteau : la voie est de nouveau libre 1,6 m plus loin, jusqu'au
        // bout du rayon) : la caméra garde son rayon et le laisse passer devant elle. Épais (façade) : plancher ci-dessous.
        const s = free + 1.6, rest = O.r - s;
        if (rest > 0.5 && freeDistance(target.x + dx * s, target.y + dy * s, target.z + dz * s, dx, dy, dz, rest) >= rest) free = O.r;
      }
      O.lim = free < O.lim ? free : Math.min(free, O.lim + 5 * dt);
      // plancher juste hors carrosserie (demi-diagonale du plus gros véhicule : 3,05 m) : jamais de plan dans l'habitacle ;
      // un mur proche n'est dépassé que de quelques décimètres
      const d = Math.min(O.r, Math.max(O.lim, ORBIT_MIN));
      want.set(target.x + dx * d, target.y + dy * d, target.z + dz * d);
      look.copy(target);
      swayS = 0;
    } else if (!v) {
      // ---------------- à pied : orbite libre
      rig.yaw = wrap(rig.yaw - st.lookDX * sens);
      rig.pitch = clamp(rig.pitch + st.lookDY * sens, -0.5, 1.25);
      rig.footDist = clamp(rig.footDist + st.zoom * 0.5, 2.2, 9);
      // plané (contrat v7) : recul 7 m, cible + 2 m, regard plongeant (0,35), la caméra suit le cap sans commande de regard ;
      // la souris ou le manche droit orientent toujours. glideS fond l'entrée et la sortie.
      const gl = !!player.gliding;
      glideS = damp(glideS, gl ? 1 : 0, 4, dt); if (!gl && glideS < 0.002) glideS = 0;
      if (gl && input.idleLook > 1.2) { rig.yaw = dampAngle(rig.yaw, player.yaw, 2.4, dt); rig.pitch = damp(rig.pitch, 0.35, 1.5, dt); }
      // sans action sur la souris, la caméra revient doucement derrière le personnage en mouvement
      const moving = Math.hypot(st.moveX, st.moveY) > 0.1;
      if (!gl && moving && st.moveY > -0.3 && (!input.locked || input.idleLook > 1.6)) {
        const k = input.locked ? 0.9 : 1.7;
        rig.yaw = dampAngle(rig.yaw, player.yaw, k * Math.min(1, player.speed / 2), dt);
      }
      // la cible descend en douceur quand le personnage est à terre
      downS = damp(downS, player.character?.down || 0, 5, dt);
      target.set(player.pos.x, player.pos.y + 0.855 * (player.character?.look?.height || 1.78) * (1 - 0.6 * downS), player.pos.z);
      focusS = damp(focusS, rig.focus ? 1 : 0, 5, dt);
      if (rig.focus) { fx0 = rig.focus.x; fz0 = rig.focus.z; }
      if (focusS > 0.01) { target.x += (fx0 - target.x) * 0.45 * focusS; target.z += (fz0 - target.z) * 0.45 * focusS; target.y -= 0.2 * focusS; }
      dist = rig.footDist * (1 - 0.18 * focusS);
      if (glideS > 0) { dist += (7 - dist) * glideS; target.y += 2 * glideS; }
      const cp = Math.cos(rig.pitch), sp = Math.sin(rig.pitch);
      const dx = Math.sin(rig.yaw) * cp, dy = sp, dz = Math.cos(rig.yaw) * cp;
      const free = freeDistance(target.x, target.y, target.z, dx, dy, dz, dist);
      limit = free < limit ? free : Math.min(free, limit + 5 * dt); // se rapproche d'un coup, s'éloigne en douceur
      const d = Math.min(dist, limit);
      rig.tooClose = d < 0.95;
      // léger décalage d'épaule quand la caméra est proche
      const sh = 0.28 * clamp(d / 3, 0, 1);
      want.set(target.x + dx * d + Math.cos(rig.yaw) * sh, target.y + dy * d, target.z + dz * d - Math.sin(rig.yaw) * sh);
      look.set(target.x + Math.cos(rig.yaw) * sh, target.y + 0.05, target.z - Math.sin(rig.yaw) * sh);
      fovTarget = BASE_FOV + (gl ? 8 * fxScale() : player.speed > 4.5 ? 4 : 0); // effets coupés : aucun changement de champ en vol
      aimS = 0; A.t = 0; A.set = false;
      chaseYaw = rig.yaw; orbitYaw = 0; orbitPitch = 0; spSmooth = 0; lastSpeed = 0; accSmooth = 0; swayS = 0;
    } else {
      // ---------------- en voiture : poursuite
      rig.tooClose = false;
      const spec = v.spec || {};
      const len = spec.length || 4.2, hgt = spec.height || 1.45;
      const speed = v.speed || 0, abs = Math.abs(speed);
      // 0..1 sans palier : ≈ 0,3 à 50 km/h, 0,6 à 130, 0,77 à 200, 0,84 à 250 (lisible sur rocade)
      const sp = 1 - Math.exp(-abs / 38);
      spSmooth = damp(spSmooth, sp, 3, dt);
      const acc = dt > 0 ? (speed - lastSpeed) / dt : 0; lastSpeed = speed;
      accSmooth = damp(accSmooth, clamp(acc, -25, 25), 4, dt);
      // orbite manuelle temporaire (revient derrière après un moment)
      orbitYaw = wrap(orbitYaw - st.lookDX * sens);
      orbitPitch = clamp(orbitPitch + st.lookDY * sens, -0.25, 0.9);
      if (input.idleLook > 1.8) { const r = 2.2 + abs * 0.08; orbitYaw = dampAngle(orbitYaw, 0, r, dt); orbitPitch = damp(orbitPitch, 0, r, dt); }
      // marche arrière prolongée ou touche de regard arrière : la caméra passe devant
      reverseT = speed < -1.5 && st.brake > 0.1 ? reverseT + dt : 0;
      const back = st.lookBack || reverseT > 0.7;
      backSmooth = st.lookBack ? (back ? 1 : 0) : damp(backSmooth, back ? 1 : 0, 6, dt);
      const yawTarget = v.yaw + backSmooth * Math.PI;
      chaseYaw = dampAngle(chaseYaw, yawTarget, st.lookBack ? 30 : 4.2 + spSmooth * 3, dt);
      const vy = v.pos.y ?? player.pos.y;
      // visée : seulement à l'arrêt, et le joueur reprend la route quand il veut
      if (A.t > 0) A.t -= dt;
      if (st.throttle > 0.05 || st.brake > 0.05 || st.lookBack || abs > 2.5) A.t = 0;
      const aimOn = A.t > 0;
      if (aimOn && (!A.set || Math.hypot(v.pos.x - A.vx, v.pos.z - A.vz) > 1.5)) pickAim(v, vy + hgt * 0.8 + 0.25, Math.max(AIM_DIST, distV));
      aimS = damp(aimS, aimOn ? 1 : 0, aimOn ? 2.6 : 4, dt);
      if (!aimOn && aimS < 2e-3) { aimS = 0; A.set = false; }
      const ae = aimS * aimS * (3 - 2 * aimS);
      const yaw = chaseYaw + orbitYaw + (ae > 0 ? wrap(A.yaw - chaseYaw) * ae : 0);
      rig.yaw = yaw;
      const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
      if (CAMERA_VIEWS[rig.view] === 'capot') {
        // vue capot : caméra fixée à l'avant du toit, regarde la route
        const cy = Math.cos(yaw), sy = Math.sin(yaw);
        const off = backSmooth > 0.5 ? -len * 0.2 : len * 0.16;
        want.set(v.pos.x + fx * off, vy + hgt + 0.1, v.pos.z + fz * off);
        look.set(want.x - sy * 20, want.y - 1.1 + orbitPitch * -14, want.z - cy * 20);
        fovTarget = 70 + 18 * spSmooth;
        shakeAmp = 0.006 * clamp((spSmooth - 0.5) / 0.4, 0, 1);
        limit = 99; hideCharacter = false;
        dist = 0; swayS = 0;
      } else {
        const far = CAMERA_VIEWS[rig.view] === 'loin';
        const k = len / 4.4;
        const base = (far ? 8.4 : 5.3) * k;
        // recul avec la vitesse + inertie à l'accélération / au freinage
        distV = damp(distV, base * (1 + 0.26 * spSmooth) + clamp(accSmooth * 0.045, -0.6, 0.8), 5, dt);
        const pitch0 = (far ? 0.27 : 0.19) + orbitPitch - 0.04 * spSmooth, pitch = pitch0 + (A.pitch + orbitPitch - pitch0) * ae;
        const dw = distV + Math.max(0, AIM_DIST - distV) * ae;
        target.set(v.pos.x, vy + hgt * 0.8 + 0.25, v.pos.z);
        const cp = Math.cos(pitch), sp2 = Math.sin(pitch);
        const dx = Math.sin(yaw) * cp, dy = sp2, dz = Math.cos(yaw) * cp;
        const free = freeDistance(target.x, target.y, target.z, dx, dy, dz, dw);
        limit = free < limit ? Math.max(free, limit - 30 * dt) : Math.min(free, limit + 6 * dt);
        const d = Math.min(dw, Math.max(limit, 1.6));
        want.set(target.x + dx * d, target.y + dy * d, target.z + dz * d);
        // caméra repoussée par un mur au-dessus de l'emprise de la caisse (camion de 8–10 m en rue étroite) : elle
        // monte au-dessus du toit au lieu d'entrer dans la cabine
        const ra = yaw - v.yaw, ext = 0.5 * len * Math.abs(Math.cos(ra)) + 0.5 * (spec.width || 1.8) * Math.abs(Math.sin(ra)) + CAM_BODY_MARGIN;
        const liftT = d * cp < ext ? Math.max(0, vy + hgt + CAM_ROOF_CLEAR - want.y) : 0;
        liftS = damp(liftS, liftT, 8, dt); if (liftT === 0 && liftS < 1e-3) liftS = 0;
        want.y += liftS;
        // dérive : la caméra glisse du côté opposé à la glisse (elle passe derrière la trajectoire), 0,6 m au plus
        const da = v.driftAngle || 0, am = Math.abs(da);
        let sw = 0;
        if (am > SWAY_MIN) { const u = Math.min(1, (am - SWAY_MIN) / (SWAY_FULL - SWAY_MIN)); sw = -Math.sign(da) * SWAY_MAX * u * u * (3 - 2 * u) * fxScale(); }
        swayS = damp(swayS, sw, 4, dt); if (sw === 0 && Math.abs(swayS) < 1e-3) swayS = 0;
        if (swayS !== 0) { want.x += Math.cos(yaw) * swayS; want.z -= Math.sin(yaw) * swayS; }
        // on regarde un peu en avant de la voiture
        const ahead = (1.2 + 3.2 * spSmooth) * (1 - 2 * backSmooth);
        look.set(v.pos.x + fx * ahead, vy + hgt * 0.75, v.pos.z + fz * ahead);
        fovTarget = BASE_FOV + 21 * Math.pow(spSmooth, 0.9);
        shakeAmp = 0.014 * clamp((spSmooth - 0.5) / 0.4, 0, 1);
      }
      if (ae > 0) {
        // regard : le point visé un peu au-dessus du milieu de l'image, décalé vers le bord opposé au véhicule
        const ex = A.x - want.x, ez = A.z - want.z, h = Math.hypot(ex, ez), tall = camera.aspect < 1;
        const ty = Math.tan(rig.fov * Math.PI / 360), side = AIM_SIDE * Math.min(1, camera.aspect);
        const el = clamp(Math.atan2(A.y - want.y, h) - Math.atan((tall ? AIM_NDC_TALL : AIM_NDC) * ty) - orbitPitch, -0.6, AIM_MAX_EL);
        const ya = Math.atan2(-ex, -ez) + clamp(wrap(yaw - Math.atan2(-ex, -ez) - orbitYaw), -side, side) + orbitYaw, ce = Math.cos(el) * 12;
        aimLook.set(want.x - Math.sin(ya) * ce, want.y + Math.sin(el) * 12, want.z - Math.cos(ya) * ce);
        look.lerp(aimLook, ae);
        fovTarget += (AIM_FOV - fovTarget) * ae;
      }
    }

    // secousses (vitesse + chocs)
    rig.trauma = Math.max(0, rig.trauma - dt * 1.6);
    shakeAmp += rig.trauma * rig.trauma * 0.22;
    if (shakeAmp > 0 && fxScale() === 0) shakeAmp = 0; // effets coupés : image stable
    if (shakeAmp > 0) {
      shakeT += dt * 38;
      want.x += (Math.sin(shakeT * 1.31) + Math.sin(shakeT * 2.77 + 1.3)) * 0.5 * shakeAmp;
      want.y += (Math.sin(shakeT * 1.73 + 0.6) + Math.sin(shakeT * 3.19)) * 0.5 * shakeAmp;
      want.z += (Math.sin(shakeT * 1.57 + 2.1) + Math.sin(shakeT * 2.31 + 0.4)) * 0.5 * shakeAmp;
    }

    // fondu lors d'un changement de mode (montée / descente de voiture)
    if (blend < 1 && hasPos) {
      blend = Math.min(1, blend + dt / 0.55);
      const e = blend * blend * (3 - 2 * blend);
      camera.position.lerpVectors(fromPos, want, e);
      fromLook.lerp(look, e * 0.5 + 0.02); // suit la nouvelle cible
      look.lerpVectors(fromLook, look, e);
    } else { camera.position.copy(want); blend = 1; }
    hasPos = true;

    // jamais sous le sol — sol du niveau de la caméra (on passe SA hauteur)
    if (heightAt) {
      const cx = camera.position.x, cz = camera.position.z;
      let cy = camera.position.y, ground = heightAt(cx, cz, cy);
      const feet = v ? (v.pos.y ?? player.pos.y) : player.pos.y;
      if (ground > cy + 0.5 && ground > feet + STEP_UP) {
        // la surface trouvée est AU-DESSUS de la caméra alors que le joueur est à un niveau inférieur : c'est un plafond
        // (dessous de tablier, dalle). On reste dessous au lieu de se poser dessus.
        cy = Math.min(cy, ground - 1.3);
        ground = heightAt(cx, cz, feet);
      }
      const minY = (Number.isFinite(ground) ? ground : 0) + 0.35;
      camera.position.y = cy < minY ? minY : cy;
    }

    camera.lookAt(look);
    rig.fov = damp(rig.fov, fovTarget, 3.5, dt);
    // coup de champ : franc à l'impact, il retombe seul (4° -> moins de 0,1° en 0,6 s) sans toucher au champ de base
    const fov = rig.fov + kickAmt;
    if (kickAmt !== 0) { kickAmt *= Math.exp(-6.5 * dt); if (Math.abs(kickAmt) < 0.02) kickAmt = 0; }
    if (Math.abs(camera.fov - fov) > 0.02) { camera.fov = fov; camera.updateProjectionMatrix(); }
    return hideCharacter;
  }
  return rig;
}
