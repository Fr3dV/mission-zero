// Physique arcade des véhicules : modèle « bicyclette » à deux essieux avec pneus saturants,
// transfert de masse, boîte de vitesses, frein à main, collisions décor (chapelet de cercles + coins) et voiture↔voiture.
// Conventions : yaw = 0 regarde −Z ; avant = (−sin yaw, −cos yaw) ; droite = (cos yaw, −sin yaw).
import { STEP_UP } from '@shared/terrain.js';

const G = 9.81, MU0 = 1.05;
// Appui « arcade » : l'adhérence augmente avec la vitesse, sinon le rayon de virage explose comme v² et la voiture
// devient raide dès 80 km/h. Gain additif, identique pour tous les modèles (une citadine en profite autant qu'une supercar).
const AERO_GRIP = 0.9;        // adhérence ajoutée à vitesse infinie
const AERO_V0 = 30;           // vitesse (m/s) où la moitié du gain est acquise (≈ 108 km/h)
const aeroGrip = (sp) => (AERO_GRIP * sp * sp) / (sp * sp + AERO_V0 * AERO_V0);
// Direction : marge du débattement au-delà de l'angle géométrique limite, et vitesse (m/s) où le volant devient 2× plus lent.
const STEER_MARGIN = 2.0, STEER_SLOW_V = 120;
const LAUNCH = 0.7;           // part de la vitesse ascensionnelle conservée au décollage
const DROOP = 0.09;          // débattement en détente : sous cet écart au sol, les roues touchent encore
export const SAFE_DROP_V = 5.4;   // vitesse verticale d'une chute de 1,5 m : en dessous, réception sans dégât
const DRIFT_MIN_V = 3;        // vitesse (m/s) sous laquelle l'angle de dérive publié (vehicle.driftAngle) est nul
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
// Contour de collision : un chapelet de cercles (rayon = demi-largeur) le long de la caisse, assez serrés pour que le
// flanc n'entre pas de plus de HULL_SAG dans un mur entre deux cercles (3 suffisent pour une citadine, 9 pour la grande
// échelle de 10 m), plus quatre petits cercles aux coins (sinon un coin avant dépasse de 0,41 × demi-largeur).
const HULL_SAG = 0.1;         // enfoncement maximal (m) du flanc entre deux cercles
const CORNER_R = 0.4;         // rayon (m) des cercles de coin (plafonné à 45 % de la demi-largeur)
/** Chapelet de collision d'une caisse : offsets le long de l'axe (+ = avant) et cercles de coin [avant, latéral, rayon]. */
export function hullCircles(length, width) {
  const cr = width * 0.5, off = Math.max(0, length * 0.5 - cr);
  const gap = 2 * Math.sqrt(Math.max(1e-4, 2 * cr * HULL_SAG - HULL_SAG * HULL_SAG));
  const n = Math.max(3, 1 + Math.ceil((2 * off) / gap));
  const circ = [];
  for (let i = 0; i < n; i++) circ.push(off - (2 * off * i) / (n - 1));
  const rc = Math.min(CORNER_R, cr * 0.45), ca = length * 0.5 - rc, cl = cr - rc;
  const corners = [ca, cl, rc, ca, -cl, rc, -ca, cl, rc, -ca, -cl, rc];
  return { circ, cr, corners };
}

// Transmission et répartition des masses par modèle (cg = position du centre de gravité, 0 = nez, 1 = poupe).
const SETUP = {
  citadine: { rear: 0, cg: 0.47, gears: 5 },
  taxi: { rear: 0, cg: 0.47, gears: 6 },
  tesla_model3: { rear: 0.6, cg: 0.5 },
  tesla_models: { rear: 0.6, cg: 0.5 },
  tesla_cybertruck: { rear: 0.55, cg: 0.5 },
  porsche_911: { rear: 0.7, cg: 0.535, gears: 7 },
  porsche_taycan: { rear: 0.6, cg: 0.5 },
  porsche_cayenne: { rear: 0.55, cg: 0.49, gears: 7 },
  lambo_huracan: { rear: 0.7, cg: 0.545, gears: 7 },
  lambo_aventador: { rear: 0.7, cg: 0.54, gears: 7 },
  lambo_urus: { rear: 0.6, cg: 0.49, gears: 7 },
  // véhicules de service (trafic)
  police_patrouille: { rear: 0, cg: 0.47, gears: 6 },
  police_break: { rear: 0.5, cg: 0.48, gears: 6 },
  police_fourgon: { rear: 0, cg: 0.48, gears: 6 },
  police_camion: { rear: 1, cg: 0.55, gears: 6 },
  pompier_vsav: { rear: 0, cg: 0.52, gears: 6 },
  pompier_fpt: { rear: 1, cg: 0.55, gears: 6 },
  pompier_echelle: { rear: 1, cg: 0.55, gears: 6 },
  pompier_ccf: { rear: 0.5, cg: 0.52, gears: 6 },
};
// Masses en ordre de marche (kg).
const MASS = { citadine: 1000, taxi: 1500, tesla_model3: 1800, tesla_models: 2160, tesla_cybertruck: 3000, porsche_911: 1650, porsche_taycan: 2300, porsche_cayenne: 2200, lambo_huracan: 1500, lambo_aventador: 1600, lambo_urus: 2200,
  police_patrouille: 1400, police_break: 1900, police_fourgon: 3200, police_camion: 15000, pompier_vsav: 4200, pompier_fpt: 14000, pompier_echelle: 16000, pompier_ccf: 13000 };
const PROP_TAGS = { tree: 1, lamp: 1, feu: 1, banc: 1, morris: 1, kiosque: 1, metro: 1 };
const RATIOS = {
  5: [0.24, 0.42, 0.61, 0.8, 1],
  6: [0.2, 0.34, 0.5, 0.66, 0.83, 1],
  7: [0.17, 0.28, 0.4, 0.53, 0.67, 0.83, 1],
};
const torque = (rpm) => 1 - 1.02 * (rpm - 0.7) * (rpm - 0.7);
// Effort à la roue d'un rapport, en part de spec.accel. gearTorque = couple réellement transmis (démultiplication
// comprise : jusqu'à 2 en première) ; gearForce = ce même effort plafonné à 1, limite de motricité au démarrage sur le
// plat (embrayage qui patine, antipatinage) : c'est elle qui fixe le 0-100 et la vitesse de pointe du catalogue. Le
// surplus de couple des petits rapports ne sert qu'en côte (voir substep : réserve de couple).
const gearTorque = (R, i, rpm) => 2 * Math.pow(R[0] / R[i], 0.85) * torque(rpm);
const gearForce = (R, i, rpm) => Math.min(1, gearTorque(R, i, rpm));
const pacF = (a) => Math.sin(1.5 * Math.atan(11 * a));   // avant : pic vers 9°, retombe à 0,71
const pacR = (a) => Math.sin(1.38 * Math.atan(11 * a));  // arrière : retombée plus douce (dérive contrôlable)

export const MAX_REVERSE = 12;
/** Effort relatif de la marche arrière (part de spec.accel) à la vitesse av (m/s). */
const reverseForce = (av) => clamp(1 - av / MAX_REVERSE, 0, 1) * 0.6;
/** Couple démultiplié de la marche arrière (rapport voisin de la première : jusqu'à 2 × accel), réserve en côte comprise. */
const reverseTorque = (av) => clamp(1 - av / MAX_REVERSE, 0, 1) * 2;
/**
 * Pente la plus raide d'une chaussée (pente moyenne sur la longueur de la caisse). Les rues les plus raides de Paris font
 * 30 % (rue Drevet, relief IGN au pas de 30 m) ; au-delà, c'est un talus ou un mur : la réserve de couple en côte s'efface
 * (entre MAX_GRADE et MAX_GRADE + 0,1) et le test de marche bloque une dénivelée plus forte que MAX_GRADE sur la longueur
 * de la caisse (en plus des cassures de STEP_UP). Un véhicule ne gravit donc pas de talus qu'il ne gravissait pas avant le relief.
 */
export const MAX_GRADE = 0.4;
/**
 * Vitesse de pointe en marche arrière sur le plat (m/s) : équilibre entre reverseForce et la résistance au roulement
 * plus la traînée. En descente, la marche arrière est plafonnée à cette vitesse (le conducteur retient la voiture).
 */
export function reverseTop(accel, cd) {
  let lo = 0, hi = MAX_REVERSE;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (accel * reverseForce(m) > 0.22 + cd * m * m) lo = m; else hi = m; }
  return lo;
}

/** Marge (m) maximale au-delà de BOUNDS où s'arrête le monde praticable (tools/osm/build.mjs coupe les routes de Paris à BOUNDS + 100). */
export const WORLD_EDGE = 100;
/**
 * Emprise praticable d'après les données : BOUNDS étendu, côté par côté, jusqu'au bout des chaussées (Paris : BOUNDS + 100,
 * Toulouse : BOUNDS, ses routes s'y arrêtent), sans dépasser BOUNDS + WORLD_EDGE. roads = [{ points: [[x, z], …] }].
 */
export function edgeBox(B, roads) {
  if (!roads || !roads.length) return { minX: B.minX - WORLD_EDGE, maxX: B.maxX + WORLD_EDGE, minZ: B.minZ - WORLD_EDGE, maxZ: B.maxZ + WORLD_EDGE };
  let x0 = B.minX, x1 = B.maxX, z0 = B.minZ, z1 = B.maxZ;
  for (const r of roads) for (const q of r.points || []) { const x = q[0], z = q[1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; }
  return { minX: Math.max(x0, B.minX - WORLD_EDGE), maxX: Math.min(x1, B.maxX + WORLD_EDGE), minZ: Math.max(z0, B.minZ - WORLD_EDGE), maxZ: Math.min(z1, B.maxZ + WORLD_EDGE) };
}
const edgeCache = new WeakMap();
/** Emprise praticable de la partie en cours (calculée une fois le réseau routier prêt), ou null sans BOUNDS. */
export function worldBox(ctx) {
  const B = ctx.BOUNDS; if (!B) return null;
  const c = edgeCache.get(ctx); if (c && c.B === B) return c.box;
  const roads = ctx.world?._net?.roads;
  const box = edgeBox(B, roads);
  if (roads) edgeCache.set(ctx, { B, box }); // réseau pas encore prêt : borne maximale, recalculée plus tard
  return box;
}
/**
 * Borne pos {x, z} à l'emprise praticable W {minX, maxX, minZ, maxZ} et annule la composante de vel {x, z} qui pousse vers
 * l'extérieur (pas de « mur invisible » contre lequel on reste plaqué à pleine vitesse : on s'arrête net, on peut longer
 * le bord ou repartir). Retourne true s'il y a eu contact. Pur (sans three ni DOM) : partagé par la voiture et le piéton.
 */
export function clampToWorld(pos, vel, W) {
  let hit = false;
  if (pos.x < W.minX) { pos.x = W.minX; hit = true; if (vel && vel.x < 0) vel.x = 0; }
  else if (pos.x > W.maxX) { pos.x = W.maxX; hit = true; if (vel && vel.x > 0) vel.x = 0; }
  if (pos.z < W.minZ) { pos.z = W.minZ; hit = true; if (vel && vel.z < 0) vel.z = 0; }
  else if (pos.z > W.maxZ) { pos.z = W.maxZ; hit = true; if (vel && vel.z > 0) vel.z = 0; }
  return hit;
}

/** Initialise l'état physique d'un véhicule. info = géométrie (empattement, axes) fournie par models.js. */
export function initPhysics(v, info, def) {
  const s = v.spec, set = SETUP[s.id] || SETUP.citadine;
  const L = info.wheelbase;
  const cgZ = (set.cg - 0.5) * s.length;                     // décalage du CG par rapport au centre géométrique (+ = arrière)
  const a = clamp(info.cgToFront + cgZ, L * 0.3, L * 0.7), b = L - a;
  const R = s.electric ? null : RATIOS[set.gears || 6];
  const topF = s.electric ? 0.5 : gearForce(R, R.length - 1, 1);
  const hull = hullCircles(s.length, s.width), cr = hull.cr;
  v.mass = MASS[s.id] || 1500;
  v.vel = { x: 0, z: 0 };
  v.yawRate = 0; v.steerAngle = 0; v.rpm = 0; v.gear = 0; v.slip = 0; v.damage = 0;
  v.phys = {
    a, b, L, hcg: 0.3 + s.height * 0.18, k2: a * b, kc2: (s.length * s.length + s.width * s.width) / 12,
    mass: MASS[s.id] || s.length * s.width * s.height * 130,
    rear: set.rear, R, cd: (topF * s.accel) / (s.maxSpeed * s.maxSpeed), revTop: 0, gfMax: 0,
    circ: hull.circ, corners: hull.corners, cr, reach: s.length * 0.5 + 0.3,
    steer: 0, ax: 0, ay: 0, shiftT: 0, rev: false, sleeping: true, crashT: 0, kinT: -1,
    spin: 0, slipR: 0, slipF: 0, lock: false, gx: 0, gz: 0, brakeOn: false,
    fxm: null, hit: null, scrape: 0, wob: 0, pending: null, brokeShape: null, brokeT: 0,
    // vertical : yb = hauteur balistique de la caisse, vy sa vitesse, gap = écart au sol, air = roues décollées
    yb: v.pos.y, vy: 0, gap: 0, air: false, airT: 0, landV: 0, slopeF: 0, slopeL: 0, sF: 0, sL: 0, ht: s.width * 0.4,
    // télémétrie de saut (contrat v6) : airD = distance parcourue roues décollées ; landT / landD = durée et distance du
    // saut qui vient de se terminer (valables pendant l'image de la réception, 0 sinon)
    airD: 0, landT: 0, landD: 0,
  };
  // télémétrie de style (contrat v6) : driftAngle = angle de dérive lissé (rad, signé), airborne = roues décollées
  v.driftAngle = 0; v.airborne = false;
  v.phys.revTop = reverseTop(s.accel, v.phys.cd);
}

/** Passe un véhicule en mode réveillé (après un choc, une prise en main…). */
export function wake(v) { v.phys.sleeping = false; }

function gearbox(v, vf, throttle, h) {
  const p = v.phys, s = v.spec, av = Math.abs(vf);
  // p.gfMax = effort que le rapport engagé peut fournir (couple démultiplié), au-delà du plafond de motricité renvoyé
  if (p.rev) { v.gear = -1; v.rpm = s.electric ? av / s.maxSpeed : clamp(0.12 + av / (s.maxSpeed * 0.2) * 0.6 + throttle * 0.1, 0, 1); p.gfMax = reverseTorque(av); return reverseForce(av); }
  if (s.electric) { v.gear = 1; v.rpm = clamp(av / s.maxSpeed, 0, 1); p.gfMax = Math.max(0, 1.6 - 1.1 * v.rpm); return clamp(1.6 - 1.1 * v.rpm, 0, 1); }
  const R = p.R, n = R.length;
  let g = clamp(v.gear, 1, n);
  if (p.shiftT > 0) p.shiftT -= h;
  else if (g < n && av / (s.maxSpeed * R[g - 1]) > 0.93) { g++; p.shiftT = 0.16; }
  else if (g > 1 && av / (s.maxSpeed * R[g - 2]) < (throttle > 0.8 ? 0.8 : 0.6)) { g--; p.shiftT = 0.1; }
  v.gear = g;
  let rpm = av / (s.maxSpeed * R[g - 1]);
  if (g === 1) rpm = Math.max(rpm, 0.13 + 0.42 * throttle);    // patinage de l'embrayage au démarrage
  const target = clamp(Math.max(0.12, rpm), 0, 1.02);
  v.rpm += (target - v.rpm) * Math.min(1, h * 22);
  if (p.shiftT > 0) { p.gfMax = 0; return 0; }
  p.gfMax = gearTorque(R, g - 1, Math.min(1, rpm));
  return Math.min(1, p.gfMax);
}

function substep(v, h, c, ctx) {
  const p = v.phys, s = v.spec;
  const sy = Math.sin(v.yaw), cy = Math.cos(v.yaw);
  const fx = -sy, fz = -cy, rx = cy, rz = -sy;
  let vf = v.vel.x * fx + v.vel.z * fz, vl = v.vel.x * rx + v.vel.z * rz;
  const w = -v.yawRate;                                      // > 0 : rotation vers la droite
  const fxm = p.fxm;
  const mu = MU0 * (s.grip + aeroGrip(Math.hypot(vf, vl))) * (fxm ? fxm.grip : 1);   // appui croissant avec la vitesse
  const av = Math.abs(vf);
  const hasDriver = v.driver != null;

  // ---- commandes → efforts longitudinaux
  let throttle = hasDriver ? clamp(+c.throttle || 0, 0, 1) : 0, brake = hasDriver ? clamp(+c.brake || 0, 0, 1) : 0;
  const hand = hasDriver ? !!c.handbrake : true;
  if (p.rev) {
    if (throttle > 0.05 && brake < 0.05 && vf > -0.4) p.rev = false;
    else { const t = throttle; throttle = brake; brake = t; }
  } else if (brake > 0.05 && throttle < 0.05 && vf < 0.4) { p.rev = true; const t = throttle; throttle = brake; brake = t; }
  const dirSign = p.rev ? -1 : 1;
  const air = p.air;                                        // roues décollées : ni motricité, ni freinage, ni guidage
  let gf = gearbox(v, vf, throttle, h);
  // réserve de couple en côte : quand la pente s'oppose au sens de marche demandé (marche avant nez en haut, marche
  // arrière nez en bas), le rapport engagé fournit en plus de l'effort du plat ce que réclame la pente, dans la limite de
  // son couple démultiplié (première et marche arrière : jusqu'à 2 × accel). Sans elle, la pente franchissable
  // plafonnait à (accel − 0,22) / g : 28 % pour un fourgon pompe-tonne (accel 3), moins que les 30 % de la rue Drevet.
  // Elle s'efface au-delà de MAX_GRADE (talus : capacités d'avant le relief). Sur le plat et dans le sens de la descente,
  // rien ne change (0-50, vitesse de pointe et recul du catalogue).
  const climb = dirSign * p.slopeF;
  if (!air && gf > 0 && climb > 0) gf = Math.min(Math.max(gf, p.gfMax), gf + (G * climb * clamp((MAX_GRADE + 0.1 - climb) / 0.1, 0, 1)) / s.accel);
  let thrust = throttle * s.accel * gf * (fxm ? fxm.power : 1);
  if (v.wrecked) thrust = 0;
  if (air) thrust = 0;
  // charges par essieu (par unité de masse) avec transfert longitudinal
  const tr = clamp((p.ax * p.hcg) / p.L, -G * 0.3, G * 0.3);
  const Nf = G * (p.b / p.L) - tr, Nr = G * (p.a / p.L) + tr;
  const tracLimit = mu * (Nr * p.rear + Nf * (1 - p.rear)) * (p.rear > 0 && p.rear < 1 ? 1.6 : 1.15);
  p.spin = thrust > tracLimit && av < 14 ? clamp((thrust - tracLimit) / tracLimit + 0.3, 0, 1) : 0;
  if (thrust > tracLimit * 1.12) thrust = tracLimit * 1.12;
  let brakeDec = air ? 0 : Math.min(brake * s.brake * (fxm ? fxm.brake : 1), mu * G * 1.15);
  // frein moteur gaz coupé ; sur un thermique il s'efface à très basse vitesse (débrayage : la voiture roule dans une pente),
  // un électrique garde son maintien en côte
  const coast = throttle < 0.05 ? (s.electric ? 1.4 : (0.7 + 1.6 * v.rpm) * Math.min(1, av / 2.5)) * (hasDriver ? 1 : 0) : 0;
  const drag = air ? p.cd * vf * vf : p.cd * vf * vf + 0.22 + coast + (fxm ? fxm.drag : 0) + (v.wrecked ? 1.2 : 0);
  let axB = thrust * dirSign;
  p.brakeOn = brake > 0.05 && av > 0.3;

  // ---- efforts latéraux des pneus
  const d = p.steer, sd = Math.sin(d), cd = Math.cos(d);
  const vlf = vl + p.a * w, vlr = vl - p.b * w;
  const vlatW = -vf * sd + vlf * cd, vlongW = vf * cd + vlf * sd;
  const SOFT = 2.5;
  const af = Math.atan2(vlatW, Math.abs(vlongW) + SOFT), ar = Math.atan2(vlr, av + SOFT);
  const kf = 1 - 0.22 * brake;
  let Fyf = -mu * Nf * pacF(af) * kf, Fyr, FxR = 0;
  p.lock = hand && hasDriver;
  if (air) { Fyf = 0; Fyr = 0; }
  else if (hand) {
    // roues arrière bloquées : frottement de glissement opposé à la vitesse du train arrière
    const vr = Math.hypot(vf, vlr), k = (hasDriver ? 0.62 : 0.9) * mu * Nr / Math.max(vr, 1.2);
    FxR = -k * vf; Fyr = -k * vlr;
  } else {
    const kr = Math.sqrt(Math.max(0.2, 1 - Math.pow(Math.min(1, (0.55 * thrust * p.rear) / (mu * Nr + 1e-3)), 2))) * (1 - 0.25 * brake);
    Fyr = -mu * Nr * pacR(ar) * kr;
  }
  p.slipF = Math.abs(af); p.slipR = Math.abs(ar);

  // freinage / traînée : s'opposent au mouvement longitudinal sans l'inverser
  let dec = brakeDec + drag;
  const ayB = Fyf * cd + Fyr;
  axB += -Fyf * sd * 0 + FxR;                                // (la composante longitudinale du braquage est négligée : conduite arcade)
  let nvf = vf + axB * h, nvl = vl + ayB * h;
  if (nvf > 0) nvf = Math.max(0, nvf - dec * h); else if (nvf < 0) nvf = Math.min(0, nvf + dec * h);
  // pente : composante de la gravité le long de la chaussée (montée / descente) et en dévers (seulement en roulant :
  // à l'arrêt l'adhérence statique tient la voiture en travers de la pente)
  if (!air) {
    let gs = G * p.slopeF;                                   // > 0 : la pente retient la marche avant
    if (throttle < 0.05 && av < 0.6 && Math.abs(vl) < 0.6) {
      // maintien à l'arrêt (frein, frein à main, voiture garée ou conducteur qui ne touche à rien : maintien en côte
      // des boîtes modernes) : les freins tiennent la pente dans la limite de leur adhérence (frein à main : essieu
      // arrière seul). Avant, seuls le frein, le frein à main ou une voiture vide tenaient, et encore : le frein à
      // main, visqueux à basse vitesse, laissait glisser à 2 km/h dans les rues de Montmartre.
      const cap = hand ? mu * Nr : brake > 0.05 ? Math.min(brake * s.brake, mu * G) : mu * G;
      gs = Math.sign(gs) * Math.max(0, Math.abs(gs) - cap);
    } else if (p.rev && gs > 0) {
      // marche arrière dans la descente : le conducteur retient la voiture, qui recule comme sur le plat
      const cap = Math.min(s.brake, mu * G);
      gs = Math.max(0, gs - cap);
    }
    nvf -= gs * h;
    if (av > 0.5) nvl -= G * p.slopeL * h;
  }
  // marche arrière demandée (S) alors que la voiture avance (pente qui l'entraîne nez en bas, reste d'élan) : S freine ce
  // mouvement, comme juste avant le passage en marche arrière. Sans cela, une voiture arrêtée par S dans une descente
  // passait en marche arrière, perdait ses freins et dévalait nez en avant, compteur sur R (fourgon pompe-tonne rue
  // Drevet : 17 km/h en 4 s depuis l'arrêt, 44 km/h en 8 s en freinant depuis 20 km/h).
  if (p.rev && !air && nvf > 0) { nvf = Math.max(0, nvf - throttle * Math.min(s.brake, mu * G * 1.15) * h); if (throttle > 0.05 && nvf > 0.3) p.brakeOn = true; }
  // marche arrière : jamais plus vite que sur le plat (descente comprise)
  if (p.rev && !air && nvf < -p.revTop && nvf < vf) nvf = Math.min(vf, -p.revTop);
  let wx = fx * nvf + rx * nvl, wz = fz * nvf + rz * nvl;
  let nw = w + ((p.a * Fyf * cd - p.b * Fyr) / p.k2) * h;
  nw *= Math.exp(-0.5 * h);

  // maintien à l'arrêt (frein, frein à main, voiture vide, conducteur sans commande : voir la pente ci-dessus)
  const sp = Math.hypot(wx, wz);
  if (!air && sp < 0.35 && throttle < 0.05) { wx *= 0.5; wz *= 0.5; nw *= 0.5; if (sp < 0.05) { wx = 0; wz = 0; nw = 0; } }
  // garde-fous
  const vmax = s.maxSpeed * 1.08;
  if (sp > vmax) { wx *= vmax / sp; wz *= vmax / sp; }
  nw = clamp(nw, -4.5, 4.5);
  if (!Number.isFinite(wx + wz + nw)) { wx = 0; wz = 0; nw = 0; }

  p.ax += ((nvf - vf) / h - p.ax) * Math.min(1, h * 12);
  p.ay += (ayB - p.ay) * Math.min(1, h * 12);
  v.vel.x = wx; v.vel.z = wz; v.yawRate = -nw;
  v.pos.x += wx * h; v.pos.z += wz * h; v.yaw += v.yawRate * h;
  return collideStatic(v, ctx);
}

/**
 * Collision contre le décor : chapelet de cercles le long de la caisse, puis petits cercles aux quatre coins.
 * Obstacle fixe : choc inélastique (restitution ~0,15) avec frottement et lacet induit.
 * Obstacle cassable (ctx.world.onImpact → broke) : la voiture traverse en perdant la fraction `absorb` de sa vitesse.
 * Le choc le plus fort de la frame est mémorisé dans p.hit (pour les dégâts et l'événement vehicle:crash).
 */
function collideStatic(v, ctx) {
  const p = v.phys, col = ctx.collision;
  let impact = 0;
  const y = v.pos.y + 0.6;                                  // hauteur réelle (roues + 0,6 m) : parapets, piles et murs propres à un niveau
  const nc = p.circ.length, nAll = nc + (p.corners ? p.corners.length / 3 : 0);
  for (let i = 0; i < nAll; i++) {
    const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw), rx = -fz, rz = fx;
    let o, l = 0, rad = p.cr;
    if (i < nc) o = p.circ[i];
    else { const k = (i - nc) * 3; o = p.corners[k]; l = p.corners[k + 1]; rad = p.corners[k + 2]; }
    const ox = fx * o + rx * l, oz = fz * o + rz * l;          // centre du cercle relatif au centre de la caisse
    const cx = v.pos.x + ox, cz = v.pos.z + oz;
    const r = col.resolveCircle(cx, cz, rad, y);
    if (!r.hit) continue;
    // objet qui vient de céder : on ne se ré-accroche jamais à lui (même si sa collision tarde à disparaître)
    if (p.brokeT > 0 && r.shape && r.shape === p.brokeShape) continue;
    const dx = r.x - cx, dz = r.z - cz, dl = Math.hypot(dx, dz);
    let nx, nz;
    if (dl > 1e-5) { nx = dx / dl; nz = dz / dl; } else { nx = r.nx; nz = r.nz; }
    const px = ox - nx * rad, pz = oz - nz * rad;              // point de contact relatif au centre
    const wy = v.yawRate;
    const vpx = v.vel.x + wy * pz, vpz = v.vel.z - wy * px;
    const vn = vpx * nx + vpz * nz;
    const speed = Math.hypot(v.vel.x, v.vel.z);
    const tag = r.tag || r.shape?.tag || '';
    // décor cassable : on demande au module ville si l'obstacle cède
    let res = null;
    if (vn < -1 && r.shape && ctx.world?.onImpact) {
      try { res = ctx.world.onImpact({ shape: r.shape, tag, x: v.pos.x + px, z: v.pos.z + pz, dirX: speed > 0.1 ? v.vel.x / speed : -nx, dirZ: speed > 0.1 ? v.vel.z / speed : -nz, speed: -vn, mass: v.mass, vehicle: v }); } catch (e) { res = null; }
    }
    if (res && res.broke) {
      // l'obstacle cède (arbre, lampadaire fauché…) : ni rebond ni embardée, on perd seulement la fraction `absorb`
      // de la vitesse ; les dégâts suivent l'énergie réellement absorbée (vitesse équivalente contre un mur, atténuée).
      const ab = clamp(+res.absorb || 0, 0, 0.95);
      v.vel.x *= 1 - ab; v.vel.z *= 1 - ab;
      p.brokeShape = r.shape; p.brokeT = 0.4;
      // plafonné : faucher un arbre à grande vitesse cabosse l'avant mais ne fait pas une épave en un coup
      const eff = Math.min(5.5, -vn * 0.5 * Math.sqrt(ab * (2 - ab)));
      if (eff > impact) { impact = eff; p.hit = { impact: eff, kind: 'prop', tag, x: v.pos.x + px, z: v.pos.z + pz, nx, nz, broke: true, px, pz, other: null }; }
      continue;
    }
    v.pos.x += dx; v.pos.z += dz;
    const tx = -nz, tz = nx, vt = vpx * tx + vpz * tz;
    if (vn >= 0) continue;
    const rn = pz * nx - px * nz;
    const j = (-(1 + 0.15) * vn) / (1 + (rn * rn) / p.kc2);
    v.vel.x += j * nx; v.vel.z += j * nz; v.yawRate += (rn * j) / p.kc2;
    const rt = pz * tx - px * tz;
    const jt = clamp(-vt / (1 + (rt * rt) / p.kc2), -0.4 * j, 0.4 * j);
    v.vel.x += jt * tx; v.vel.z += jt * tz; v.yawRate += (rt * jt) / p.kc2;
    // raclement : glissement le long de l'obstacle
    if (Math.abs(vt) > 2.5) { p.scrape = Math.max(p.scrape, Math.min(1, Math.abs(vt) / 16)); p.scrapeX = v.pos.x + px; p.scrapeZ = v.pos.z + pz; }
    if (-vn > impact) { impact = -vn; p.hit = { impact: -vn, kind: PROP_TAGS[tag] ? 'prop' : 'static', tag, x: v.pos.x + px, z: v.pos.z + pz, nx, nz, broke: false, px, pz, other: null }; }
  }
  v.yawRate = clamp(v.yawRate, -4.5, 4.5);
  return impact;
}

/** Recale l'état vertical sur la hauteur courante (téléportation, réveil, passage cinématique → dynamique). */
export function resetVertical(v) { const p = v.phys; p.yb = v.pos.y; p.vy = 0; p.gap = 0; p.air = false; p.airT = 0; p.landV = 0; p.airD = 0; p.landT = 0; p.landD = 0; v.airborne = false; }

/** Impulsion (N·s, repère monde) appliquée au véhicule ; point d'application optionnel (monde) → lacet. */
export function applyImpulse(v, ix, iz, px, pz) {
  const p = v.phys;
  if (!Number.isFinite(ix + iz)) return;
  v.vel.x += ix / v.mass; v.vel.z += iz / v.mass;
  if (Number.isFinite(px) && Number.isFinite(pz)) {
    const rx = px - v.pos.x, rz = pz - v.pos.z;
    v.yawRate = clamp(v.yawRate + (rz * ix - rx * iz) / (v.mass * p.kc2), -4.5, 4.5);
  }
  p.sleeping = false; p.pending = null;
}

/**
 * Avance la physique d'un véhicule local sur dt (sous-pas adaptatifs : ≤ 1/120 s et ≤ 0,35 m par sous-pas).
 * @returns impact maximal (m/s) contre le décor pendant la frame.
 */
export function stepVehicle(v, dt, ctx) {
  const p = v.phys, s = v.spec, c = v.controls;
  const hasDriver = v.driver != null;
  const sp0 = Math.hypot(v.vel.x, v.vel.z);
  if (!hasDriver && sp0 < 0.05 && Math.abs(v.yawRate) < 0.05 && !p.air && p.gap < 0.01) { resetVertical(v); p.sleeping = true; v.speed = 0; v.vel.x = v.vel.z = 0; v.yawRate = 0; v.slip = 0; p.ax = p.ay = 0; v.rpm = 0; v.gear = 0; p.brakeOn = false; v.driftAngle = 0; return 0; }
  p.sleeping = false;

  // direction : débattement limité par la vitesse (reste proche de la limite d'adhérence), lissage, contre-braquage assisté
  const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
  const vf = v.vel.x * fx + v.vel.z * fz, vl = v.vel.x * Math.cos(v.yaw) - v.vel.z * Math.sin(v.yaw);
  const mu = MU0 * (s.grip + aeroGrip(sp0));
  const dLim = Math.atan((p.L * mu * G) / Math.max(sp0 * sp0, 1)) * STEER_MARGIN;
  const dMax = Math.min(0.6, dLim);
  const target = hasDriver ? clamp(+c.steer || 0, -1, 1) : 0;
  // volant à peine plus progressif à grande vitesse : il doit rester vif (un appui bref au clavier corrige franchement le cap)
  // (le clavier est déjà lissé par le module joueur : ce second lissage reste rapide pour ne pas ajouter de retard)
  const rate = (Math.abs(target) < Math.abs(p.steerN || 0) || target * (p.steerN || 0) < 0 ? 10 : 8) * dt / (1 + (sp0 / STEER_SLOW_V) * (sp0 / STEER_SLOW_V));
  p.steerN = (p.steerN || 0) + clamp(target - (p.steerN || 0), -rate, rate);
  let d = p.steerN * dMax;
  if (vf > 4) {
    // contre-braquage assisté : seulement au-delà de la dérive normale de virage (train arrière qui décroche)
    const beta = Math.atan2(vl - p.b * -v.yawRate, Math.max(vf, 3));
    const ex = Math.abs(beta) - 0.1;
    if (ex > 0) d += clamp(0.75 * ex * Math.sign(beta), -0.4, 0.4) * smooth(4, 10, vf);
  }
  if (p.fxm && sp0 > 1) {
    // train avant faussé : la voiture tire d'un côté ; roue voilée : flottement à la fréquence de roue
    p.wob += (sp0 / 0.34) * dt;
    d += (p.fxm.steerBias + p.fxm.wobble * 0.012 * Math.sin(p.wob)) * Math.min(1, sp0 / 6) * Math.min(1, dMax / 0.12 + 0.35);
  }
  p.steer = clamp(d, -0.62, 0.62);
  v.steerAngle = p.steer;

  // pente locale au niveau courant : hauteurs sous les essieux et sous les flancs (échantillons d'un autre niveau écartés)
  const hAt = ctx.heightAt, x0 = v.pos.x, z0 = v.pos.z, y0 = v.pos.y;
  {
    const hl = p.L * 0.5, ht = p.ht, rx = -fz, rz = fx, lim = 0.3 + hl * 0.45;
    let hF = hAt(x0 + fx * hl, z0 + fz * hl, y0), hR = hAt(x0 - fx * hl, z0 - fz * hl, y0);
    let hD = hAt(x0 + rx * ht, z0 + rz * ht, y0), hG = hAt(x0 - rx * ht, z0 - rz * ht, y0);
    if (Math.abs(hF - y0) > lim) hF = y0; if (Math.abs(hR - y0) > lim) hR = y0;
    if (Math.abs(hD - y0) > lim) hD = y0; if (Math.abs(hG - y0) > lim) hG = y0;
    const sF = clamp((hF - hR) / (2 * hl), -0.6, 0.6), sL = clamp((hD - hG) / (2 * ht), -0.6, 0.6);
    p.sF = sF; p.sL = sL;
    p.slopeF += (sF - p.slopeF) * Math.min(1, dt * 20); p.slopeL += (sL - p.slopeL) * Math.min(1, dt * 20);
  }

  const n = clamp(Math.ceil(Math.max(dt * 120, (sp0 * dt) / 0.35)), 1, 16);
  const h = dt / n;
  let impact = 0;
  p.hit = null; p.scrape *= Math.exp(-8 * dt);
  if (p.brokeT > 0) { p.brokeT -= dt; if (p.brokeT <= 0) p.brokeShape = null; }
  for (let i = 0; i < n; i++) { const im = substep(v, h, c, ctx); if (im > impact) impact = im; }
  // bord du monde : fin des chaussées (worldBox) ; la composante de vitesse qui pousse dehors est annulée. Avant la
  // lecture du sol : la hauteur est prise au point borné.
  const W = worldBox(ctx);
  if (W) clampToWorld(v.pos, v.vel, W);

  // ---- vertical : la caisse suit une trajectoire balistique tant que le sol se dérobe plus vite que la pesanteur
  //      (sommet de dos-d'âne à grande vitesse, fin de tablier sans parapet) ; sinon elle est posée sur le sol de SON niveau.
  let g = hAt(v.pos.x, v.pos.z, y0);
  if (!Number.isFinite(g)) g = y0;                           // couche de relief défaillante : on reste à la hauteur courante
  {
    // marche plus haute que STEP_UP sans rampe (quai, mur de soutènement, flanc de remblai) : infranchissable, jamais
    // de téléportation verticale. On teste le centre et le point de la caisse le plus avancé dans le sens du mouvement,
    // en deux tronçons (centre -> mi-chemin -> bout) : une CASSURE de plus de STEP_UP sur l'un d'eux bloque. Sur toute la
    // longueur, la dénivelée tolérée est STEP_UP ou, pour une caisse longue, la pente MAX_GRADE : une échelle de 10 m à
    // 30 % (1,46 m entre le centre et le pare-chocs, pente lisse) passe, un talus à 60 % ou plus reste infranchissable.
    const sp = Math.hypot(v.vel.x, v.vel.z);
    let blocked = g > y0 + STEP_UP + 0.02;
    if (!blocked && sp > 0.3) {
      const ux = v.vel.x / sp, uz = v.vel.z / sp, reach = Math.abs(ux * fx + uz * fz) * (s.length * 0.5 - 0.15) + Math.abs(ux * fz - uz * fx) * (s.width * 0.5 - 0.1);
      const hM = hAt(v.pos.x + ux * reach * 0.5, v.pos.z + uz * reach * 0.5, y0);
      const hE = hAt(v.pos.x + ux * reach, v.pos.z + uz * reach, hM);
      blocked = hM > y0 + STEP_UP + 0.02 || hE > hM + STEP_UP + 0.02 || hE > y0 + Math.max(STEP_UP, MAX_GRADE * reach) + 0.02;
    }
    if (blocked) {
      const nx = sp > 0.1 ? -v.vel.x / sp : 0, nz = sp > 0.1 ? -v.vel.z / sp : 0;
      if (sp > impact) { impact = sp; p.hit = { impact: sp, kind: 'static', tag: 'marche', x: v.pos.x - nx * s.length * 0.5, z: v.pos.z - nz * s.length * 0.5, nx, nz, broke: false, px: 0, pz: 0, other: null }; }
      v.pos.x = x0; v.pos.z = z0; v.vel.x *= -0.15; v.vel.z *= -0.15; v.yawRate *= 0.5;
      g = hAt(x0, z0, y0);
      if (!(g <= y0 + STEP_UP)) g = y0;
    }
  }
  // vitesse verticale imposée par la chaussée : pente moyenne sous l'empattement × vitesse (une bordure ou une
  // marche ne catapulte donc pas la voiture, une rampe ou un dos-d'âne si)
  let sFn = p.sF;
  if (sp0 > 3) {
    // pente relevée à la position d'arrivée (sans retard d'une image : pas de faux décollage aux cassures de rampe)
    const hl = p.L * 0.5, lim = 0.3 + hl * 0.45;
    let hF = hAt(v.pos.x + fx * hl, v.pos.z + fz * hl, y0), hR = hAt(v.pos.x - fx * hl, v.pos.z - fz * hl, y0);
    if (Math.abs(hF - g) > lim) hF = g; if (Math.abs(hR - g) > lim) hR = g;
    sFn = clamp((hF - hR) / (2 * hl), -0.6, 0.6);
  }
  const vfN = v.vel.x * fx + v.vel.z * fz, vlN = v.vel.x * -fz + v.vel.z * fx;
  const vyG = clamp(sFn * vfN + p.sL * vlN, -40, 40);
  p.vy -= G * dt;
  let yb = p.yb + p.vy * dt;
  p.landV = 0; p.landT = 0; p.landD = 0;
  if (yb <= g) {
    // au sol : la caisse épouse la chaussée ; à la réception d'un saut, la vitesse relative est absorbée
    // (durée et distance du vol relevées AVANT leur remise à zéro : événement vehicle:landed)
    if (p.air) { p.landV = Math.max(0, vyG - p.vy); p.air = false; p.landT = p.airT; p.landD = p.airD; }
    // la suspension absorbe une partie de l'élan vertical en montée : sauts « légers », plafonnés
    yb = g; p.vy = vyG > 0 ? Math.min(vyG * LAUNCH, 6) : vyG; p.gap = 0; p.airT = 0; p.airD = 0;
  } else {
    p.gap = yb - g;
    // en deçà de DROOP, la suspension en détente garde les roues au sol
    if (p.gap > DROOP) { p.air = true; p.airT += dt; p.airD += Math.hypot(v.pos.x - x0, v.pos.z - z0); }
  }
  v.airborne = p.air;
  p.yb = yb;
  v.pos.y = yb - Math.min(p.gap, DROOP);                     // hauteur des roues

  const f2x = -Math.sin(v.yaw), f2z = -Math.cos(v.yaw);
  v.speed = v.vel.x * f2x + v.vel.z * f2z;
  // glissement (0..1) pour l'audio et les effets
  const slide = Math.abs(v.vel.x * Math.cos(v.yaw) - v.vel.z * Math.sin(v.yaw));
  let slip = Math.max(smooth(0.11, 0.3, p.slipR), smooth(0.14, 0.34, p.slipF) * 0.7) * smooth(3, 9, sp0);
  if (p.lock && sp0 > 2) slip = Math.max(slip, smooth(2, 10, sp0));
  if (p.spin > 0) slip = Math.max(slip, p.spin);
  if (p.brakeOn && +c.brake > 0.95 && sp0 > 22) slip = Math.max(slip, 0.25);
  v.slip += (slip - v.slip) * Math.min(1, dt * 10);
  if (v.wrecked) { v.rpm = 0; v.gear = 0; }
  p.slide = slide;
  // angle de dérive (télémétrie de style, sans effet sur la conduite) : atan2(vitesse latérale, |vitesse longitudinale|),
  // > 0 = la caisse glisse vers sa droite (nez pointé à gauche de la trajectoire : dérive en virage à gauche), < 0 = vers sa
  // gauche (virage à droite). Nul sous 3 m/s (voiture calée contre un obstacle, manœuvre), fondu jusqu'à 5 m/s, lissé.
  const spN = Math.hypot(v.vel.x, v.vel.z);
  if (spN < DRIFT_MIN_V) v.driftAngle = 0;
  else {
    const vlD = v.vel.x * Math.cos(v.yaw) - v.vel.z * Math.sin(v.yaw);
    v.driftAngle += (Math.atan2(vlD, Math.abs(v.speed)) * smooth(DRIFT_MIN_V, DRIFT_MIN_V + 2, spN) - v.driftAngle) * Math.min(1, dt * 10);
  }
  return impact;
}

/**
 * Collisions voiture↔voiture. Les véhicules cinématiques (distants, IA pilotée par setTransform)
 * sont des masses infinies. onCrash(vehicle, impact) est appelé pour chaque véhicule dynamique percuté.
 */
export function collideVehicles(list, isDynamic, onCrash) {
  const n = list.length;
  for (let i = 0; i < n; i++) {
    const A = list[i], pa = A.phys;
    if (!A.group.visible) continue;
    const dynA = isDynamic(A), actA = dynA ? !pa.sleeping : Math.abs(A.speed) > 0.5;
    for (let j = i + 1; j < n; j++) {
      const B = list[j], pb = B.phys;
      const dx = A.pos.x - B.pos.x, dz = A.pos.z - B.pos.z, reach = pa.reach + pb.reach;
      if (dx > reach || dx < -reach || dz > reach || dz < -reach) continue;
      if (!B.group.visible) continue;
      const dynB = isDynamic(B);
      if (!dynA && !dynB) continue;
      if (!actA && !(dynB ? !pb.sleeping : Math.abs(B.speed) > 0.5)) continue;
      if (Math.abs(A.pos.y - B.pos.y) > 2.5) continue;
      // paire de cercles la plus enfoncée
      const afx = -Math.sin(A.yaw), afz = -Math.cos(A.yaw), bfx = -Math.sin(B.yaw), bfz = -Math.cos(B.yaw);
      let best = 0, bax = 0, baz = 0, bbx = 0, bbz = 0;
      const rs = pa.cr + pb.cr;
      for (let ia = 0; ia < pa.circ.length; ia++) {
        const ax = A.pos.x + afx * pa.circ[ia], az = A.pos.z + afz * pa.circ[ia];
        for (let ib = 0; ib < pb.circ.length; ib++) {
          const bx = B.pos.x + bfx * pb.circ[ib], bz = B.pos.z + bfz * pb.circ[ib];
          const pen = rs - Math.hypot(ax - bx, az - bz);
          if (pen > best) { best = pen; bax = ax; baz = az; bbx = bx; bbz = bz; }
        }
      }
      if (best <= 0) continue;
      let nx = bax - bbx, nz = baz - bbz;
      const nl = Math.hypot(nx, nz);
      if (nl > 1e-5) { nx /= nl; nz /= nl; } else { nx = 1; nz = 0; }
      // séparation : un véhicule cinématique (distant / IA) ne recule pas…
      const sA = dynA ? 1 / A.mass : 0, sB = dynB ? 1 / B.mass : 0, ss = sA + sB;
      A.pos.x += nx * best * (sA / ss); A.pos.z += nz * best * (sA / ss);
      B.pos.x -= nx * best * (sB / ss); B.pos.z -= nz * best * (sB / ss);
      // … mais pendant le choc il pèse sa vraie masse (conservation de la quantité de mouvement)
      const imA = 1 / A.mass, imB = 1 / B.mass, ims = imA + imB;
      const cx = bbx + nx * (pb.cr - best / 2), cz = bbz + nz * (pb.cr - best / 2);
      const rax = cx - A.pos.x, raz = cz - A.pos.z, rbx = cx - B.pos.x, rbz = cz - B.pos.z;
      const wA = dynA ? A.yawRate : 0, wB = dynB ? B.yawRate : 0;
      const vax = A.vel.x + wA * raz, vaz = A.vel.z - wA * rax;
      const vbx = B.vel.x + wB * rbz, vbz = B.vel.z - wB * rbx;
      const vn = (vax - vbx) * nx + (vaz - vbz) * nz;
      if (vn >= 0) continue;
      const rnA = raz * nx - rax * nz, rnB = rbz * nx - rbx * nz;
      const iIA = imA / pa.kc2, iIB = imB / pb.kc2;
      const jn = (-(1 + 0.18) * vn) / (ims + rnA * rnA * iIA + rnB * rnB * iIB);
      const tx = -nz, tz = nx, vt = (vax - vbx) * tx + (vaz - vbz) * tz;
      const rtA = raz * tx - rax * tz, rtB = rbz * tx - rbx * tz;
      const jt = clamp(-vt / (ims + rtA * rtA * iIA + rtB * rtB * iIB), -0.4 * jn, 0.4 * jn);
      const ix = jn * nx + jt * tx, iz = jn * nz + jt * tz;       // impulsion reçue par A (N·s)
      if (dynA) { A.vel.x += ix * imA; A.vel.z += iz * imA; A.yawRate = clamp(A.yawRate + (rnA * jn + rtA * jt) * iIA, -4.5, 4.5); pa.sleeping = false; }
      if (dynB) { B.vel.x -= ix * imB; B.vel.z -= iz * imB; B.yawRate = clamp(B.yawRate - (rnB * jn + rtB * jt) * iIB, -4.5, 4.5); pb.sleeping = false; }
      // part de la vitesse de fermeture encaissée par chacun (le plus léger encaisse le plus)
      const c = { x: cx, z: cz, nx, nz, ix, iz, closing: -vn };
      // sévérité ressentie : vitesse de fermeture pondérée par le rapport des masses (le plus léger encaisse le plus)
      onCrash(A, -vn * Math.min(1, 0.45 + imA / ims), B, c, 1, dynA);
      onCrash(B, -vn * Math.min(1, 0.45 + imB / ims), A, c, -1, dynB);
    }
  }
}
