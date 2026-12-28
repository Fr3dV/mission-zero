// Allures : marche, course, arrêt et regard. Fonctions pures de (temps, phase, vitesse, tempérament) appelées par anim.js,
// plus le regard et les clignements (character.js). Aucune allocation par image.
// Conventions de anim.js : rotation X > 0 = le membre part vers l'avant (−Z) ; gauche = −X ; phase 0 = pose du talon gauche.
// Les pieds sont résolus par cinématique inverse 3D dans le repère du personnage : le bassin peut rouler, pivoter et se
// déporter librement, le pied d'appui reste planté (il recule exactement à la vitesse de marche) et déroule du talon à la pointe.
import { BONE, NB, HIP_Y, KNEE_Y, ANKLE_Y, SHOULDER_Y, ELBOW_Y, WRIST_Y, HIPX, morph } from './rig.js';
import { pocketHand, strapGrip } from './cloth.js';

const { H, SP, CH, NK, HD, AL, FL, HL, AR, FR, HR, TL, SL, FTL, TR, SR, FTR, GL, GR } = BONE;
const DX = NB * 3, DY = NB * 3 + 1, DZ = NB * 3 + 2, TAU = Math.PI * 2, PELVIS_Y = 0.94;
const L1 = HIP_Y - KNEE_Y, E2 = 0.01, L2 = Math.hypot(KNEE_Y - ANKLE_Y, E2), D2 = Math.atan2(E2, KNEE_Y - ANKLE_Y), REACH = (L1 + L2) * 0.9985;
const A1 = SHOULDER_Y - ELBOW_Y, A2 = ELBOW_Y - WRIST_Y, ARM_Y = SHOULDER_Y - 1.22;
const set = (P, b, x, y = 0, z = 0) => { P[b * 3] = x; P[b * 3 + 1] = y; P[b * 3 + 2] = z; };
const pos = (v) => (v > 0 ? v : 0), fr = (v) => v - Math.floor(v), mixv = (a, b, k) => a + (b - a) * k;
const sm = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
/** Hasard reproductible 0..1 pour un créneau n et une graine s. */
const hash = (n, s) => { let h = Math.imul(n | 0, 374761393) ^ Math.imul((s * 8191) | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

// ------------------------------------------------------------------------------------------------ tempérament
/** Complète look.gait : âge, corpulence et humeur donnent à chacun sa démarche. Appelé une fois par personnage. */
export function tuneGait(look, scale = 1) {
  const g = look.gait, f = look.g, kid = look.kid || 0, c = look.build || 0, old = clamp((look.age - 58) / 20, 0, 1), u = fr(g.phase * 7.31 + g.hurry);
  g.skirt = look.top === 'robe' && f === 1 || look.top === 'manteau' || look.top === 'trench' || look.bottom === 'jupe'; // assis, les jambes ne se croisent pas dans un tissu long
  g.pocket = look.gait.att === 'pockets' ? pocketHand(look) : null; if (g.att === 'pockets' && !g.pocket) g.att = 'relax'; // sans poche, bras relâchés
  const mood = old > 0.2 || kid > 0.3 ? 'simple' : g.hurry > 0.8 ? 'presse' : u < 0.26 ? 'joyeux' : u < 0.5 ? 'flaneur' : u < 0.74 ? 'assure' : u < 0.84 ? 'reveur' : 'simple';
  Object.assign(g, {
    mood, scale, seed: g.phase + 1, shx: morph(look).shx,
    width: 0.072 - 0.022 * f + 0.028 * old + 0.012 * pos(c) + 0.006 * kid,  // écart des pieds (m, demi-largeur)
    list: 0.05 + 0.034 * f - 0.02 * kid - 0.015 * old,                     // bascule du bassin (rad)
    twist: 0.085 + 0.03 * f + 0.02 * kid - 0.035 * old, shift: 0.02 + 0.006 * f + 0.012 * pos(c) + 0.008 * old,
    chest: 0, lean: 0, head: 0, armOut: 0.075 + 0.05 * pos(c) + 0.02 * (1 - f), elbow: 0.2, off: 0.82 - 0.26 * old, hs: 0.36 - 0.14 * old, soft: 0.018 * old,
    bagL: look.bag === 'bandouliere' ? 0.13 : 0, bagR: look.bag === 'tote' ? 0.13 : 0, // bras écarté du sac
    skirt: look.top === 'robe' || look.top === 'manteau' || look.top === 'trench' || look.bottom === 'jupe' ? 1 : 0, // foulée retenue par le tissu
    wide: look.top === 'doudoune' ? 0.045 : look.top === 'manteau' || look.top === 'trench' ? 0.09 : look.top === 'robe' ? 0.075 : look.bottom === 'jupe' ? 0.06 : look.top === 'hoodie' ? 0.02 : 0, // vêtement épais : bras un peu plus écartés
    old, kid, hold: look.bag === 'dos' && fr(u * 5.7) < (kid > 0.3 ? 0.5 : 0.18) ? 1 : 0, // tient les bretelles de son sac
  });
  g.grip = g.hold ? strapGrip(look) : null;
  if (old) { g.cadence *= 1 + 0.12 * old; g.stoop += 0.035 * old; g.arm *= 1 - 0.3 * old; g.elbow += 0.14 * old; g.bounce *= 1 - 0.3 * old; }
  if (kid) { g.cadence *= 1 + 0.07 * kid; g.bounce *= 1 + 0.55 * kid; g.arm *= 1 + 0.1 * kid; g.stoop = 0; g.head = 0.04; }
  if (g.skirt) g.cadence *= 1.05;
  if (mood === 'presse') { g.cadence *= 1.05; g.lean = 0.05; g.arm *= 1.2; g.elbow = 0.5; }
  else if (mood === 'joyeux') { g.bounce *= 1.4; g.head = 0.06; g.chest = 0.03; g.arm *= 1.2; g.list *= 1.15; }
  else if (mood === 'flaneur') { g.cadence *= 0.95; g.lean = -0.03; g.arm *= 0.85; g.toeOut += 0.07; g.list *= 1.15; }
  else if (mood === 'assure') { g.chest = 0.06; g.head = 0.03; g.armOut += 0.05; g.shift += 0.007; }
  else if (mood === 'reveur') { g.stoop += 0.02; g.head = -0.1; g.arm *= 0.7; }
}

// ------------------------------------------------------------------------------------------------ foulée
/** Longueur du cycle (m, deux pas) : marche et course. */
const strideWalk = (v, cad) => (0.68 + 0.5 * v - 0.045 * v * v) / cad, strideRun = (v, cad) => (1.3 + 0.32 * v) / cad;
/** Vitesse de phase (rad/s) pour une vitesse v (m/s, à l'échelle du squelette de référence). */
export function phaseRate(v, runW, cadence) { const w = Math.min(v, 4), sw = strideWalk(w, cadence); return (TAU * v) / (sw + (strideRun(v, cadence) - sw) * runW); }

// ------------------------------------------------------------------------------------------------ cinématique inverse
const R = new Float64Array(9), Q = new Float64Array(9), T9 = new Float64Array(9);
/** m = Rx·Ry·Rz (ordre 'XYZ' de three). */
function eul(m, x, y, z) {
  const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z);
  m[0] = c * e; m[1] = -c * f; m[2] = d; m[3] = a * f + b * e * d; m[4] = a * e - b * f * d; m[5] = -b * c; m[6] = b * f - a * e * d; m[7] = b * e + a * f * d; m[8] = a * c;
}
function mul(o, a, b) { for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]; }
/** Écrit dans P[b] les angles de la rotation (colonnes x, y, z). */
function toEuler(P, b, m0, m1, m2, m5, m8) { P[b * 3 + 1] = Math.asin(clamp(m2, -1, 1)); P[b * 3] = Math.atan2(-m5, m8); P[b * 3 + 2] = Math.atan2(-m1, m0); }

/** Jambe s (−1 gauche, 1 droite) : cheville en (x, y, z) du repère du personnage, pied incliné de pitch (> 0 pointe en l'air) et tourné de yaw. */
function legTo(P, s, x, y, z, pitch, yaw) {
  const T = s < 0 ? TL : TR, S = s < 0 ? SL : SR, F = s < 0 ? FTL : FTR;
  eul(R, P[H * 3], P[H * 3 + 1], P[H * 3 + 2]);
  const hx = s * HIPX, hy = HIP_Y - PELVIS_Y;
  const wx = x - P[DX] - R[0] * hx - R[1] * hy, wy = y - PELVIS_Y - P[DY] - R[3] * hx - R[4] * hy, wz = z - P[DZ] - R[6] * hx - R[7] * hy;
  let dx = R[0] * wx + R[3] * wy + R[6] * wz, dy = R[1] * wx + R[4] * wy + R[7] * wz, dz = R[2] * wx + R[5] * wy + R[8] * wz;
  const D = Math.hypot(dx, dy, dz) || 1e-6, d = clamp(D, 0.16, REACH); dx *= d / D; dy *= d / D; dz *= d / D;
  const k = Math.PI - Math.acos(clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1));
  const p = L1 + L2 * Math.cos(k), q = L2 * Math.sin(k), b = yaw - P[H * 3 + 1];
  const c = Math.asin(clamp((dx - q * Math.sin(b)) / (p * Math.cos(b)), -0.9, 0.9)), Z = -p * Math.sin(c) * Math.sin(b) + q * Math.cos(b);
  const a = Math.atan2(dz, dy) - Math.atan2(Z, -p * Math.cos(c));
  P[T * 3] = a > Math.PI ? a - TAU : a < -Math.PI ? a + TAU : a; P[T * 3 + 1] = b; P[T * 3 + 2] = c; set(P, S, D2 - k);
  // pied : orientation voulue dans le repère du personnage, ramenée dans celui du tibia
  eul(Q, P[T * 3], b, c); mul(T9, R, Q); eul(Q, D2 - k, 0, 0); mul(R, T9, Q);
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch); // Ry(yaw)·Rx(pitch)
  const f1 = sy * sp, f2 = sy * cp, f7 = cy * sp, f8 = cy * cp;
  toEuler(P, F, R[0] * cy - R[6] * sy, R[0] * f1 + R[3] * cp + R[6] * f7, R[0] * f2 - R[3] * sp + R[6] * f8, R[1] * f2 - R[4] * sp + R[7] * f8, R[2] * f2 - R[5] * sp + R[8] * f8);
}

/** Hauteur du bassin (P[DY]) pour laquelle la jambe s est tendue, cheville au sol en (x, z). */
function hipFree(P, s, x, z) {
  eul(R, P[H * 3], P[H * 3 + 1], P[H * 3 + 2]);
  const hx = s * HIPX, hy = HIP_Y - PELVIS_Y, dx = x - P[DX] - R[0] * hx - R[1] * hy, dz = z - P[DZ] - R[6] * hx - R[7] * hy;
  return ANKLE_Y - PELVIS_Y - R[3] * hx - R[4] * hy + Math.sqrt(REACH * REACH - dx * dx - dz * dz);
}

/** Bras s vers un poignet en (x, y, z) du repère du torse (origine : os de la poitrine), coude tiré vers le pôle (px, py, pz) ; w = poids. */
function armTo(P, g, s, w, x, y, z, px, py, pz) {
  if (w <= 0) return;
  const A = s < 0 ? AL : AR, F = s < 0 ? FL : FR, sx = s * g.shx;
  let dx = x - sx, dy = y - ARM_Y, dz = z;
  const D = Math.hypot(dx, dy, dz) || 1e-6, d = clamp(D, 0.1, A1 + A2 - 0.003); dx /= D; dy /= D; dz /= D;
  const a = (A1 * A1 - A2 * A2 + d * d) / (2 * d), h = Math.sqrt(pos(A1 * A1 - a * a)), m = px * dx + py * dy + pz * dz;
  px -= m * dx; py -= m * dy; pz -= m * dz; const l = Math.hypot(px, py, pz) || 1; px /= l; py /= l; pz /= l;
  // bras le long de −Y local, avant-bras plié vers −Z local : une seule charnière au coude
  const yx = -(dx * a + px * h) / A1, yy = -(dy * a + py * h) / A1, yz = -(dz * a + pz * h) / A1;
  let zx = px * a - dx * h, zy = py * a - dy * h, zz = pz * a - dz * h; const n = Math.hypot(zx, zy, zz) || 1; zx /= n; zy /= n; zz /= n;
  const x0 = yy * zz - yz * zy, f = Math.PI - Math.acos(clamp((A1 * A1 + A2 * A2 - d * d) / (2 * A1 * A2), -1, 1));
  const ey = Math.asin(clamp(zx, -1, 1)), ex = Math.atan2(-zy, zz), ez = Math.atan2(-yx, x0), i = A * 3;
  P[i] += (ex - P[i]) * w; P[i + 1] += (ey - P[i + 1]) * w; P[i + 2] += (ez - P[i + 2]) * w;
  P[F * 3] += (f - P[F * 3]) * w; P[F * 3 + 1] *= 1 - w; P[F * 3 + 2] *= 1 - w;
}
const hand = (P, s, w, x, y = 0, z = 0) => { const i = (s < 0 ? HL : HR) * 3; P[i] += (x - P[i]) * w; P[i + 1] += (s * y - P[i + 1]) * w; P[i + 2] += (s * z - P[i + 2]) * w; };

/** Doigts de la main s repliés vers la paume : 0 au repos, 1,5 poing fermé. */
const curl = (P, s, a) => { P[(s < 0 ? GL : GR) * 3 + 2] = -s * a; };
/** Main s orientée : dos de la main n, doigts d (repère du squelette de repos), ramenés dans celui de l'avant-bras (matrice M). */
function handTo(P, s, M, nx, ny, nz, dx, dy, dz) {
  nx *= s; ny *= s; nz *= s; dx = -dx; dy = -dy; dz = -dz; const zx = ny * dz - nz * dy, zy = nz * dx - nx * dz, zz = nx * dy - ny * dx;
  toEuler(P, s < 0 ? HL : HR, M[0] * nx + M[3] * ny + M[6] * nz, M[0] * dx + M[3] * dy + M[6] * dz, M[0] * zx + M[3] * zy + M[6] * zz, M[1] * zx + M[4] * zy + M[7] * zz, M[2] * zx + M[5] * zy + M[8] * zz);
}

// ------------------------------------------------------------------------------------------------ appui et balancement
const HEEL_Z = 0.068, HEEL_Y = 0.077, TOE_Z = 0.165, TOE_Y = 0.075; // points de contact de la semelle, par rapport à la cheville
/** Pied s à la phase p (0 = pose). beta = part d'appui, Sh = course d'appui, back = appui déporté vers l'arrière, o = réglages. */
function step(P, s, p, beta, Sh, back, yaw, x, off, hs, lift, run, swing = 0.3) {
  let f, y, a; const on = run ? 0.42 : 0.56, rate = (1 - beta) / beta;
  const a1 = off, toeF = TOE_Y * Math.sin(a1) + TOE_Z * (1 - Math.cos(a1)), f0 = -Sh / 2 - back + toeF, y0 = TOE_Y * Math.cos(a1) + TOE_Z * Math.sin(a1);
  const heelB = HEEL_Y * Math.sin(hs) + HEEL_Z * (1 - Math.cos(hs)), f1 = Sh / 2 - back - heelB, y1 = HEEL_Y * Math.cos(hs) + HEEL_Z * Math.sin(hs) + ANKLE_Y - HEEL_Y;
  if (p < beta) {
    const u = p / beta, r = run ? 0.12 : 0.2;
    f = Sh * (0.5 - u) - back; y = ANKLE_Y;
    if (u < r) { a = hs * (1 - sm(u / r)); f -= HEEL_Y * Math.sin(a) + HEEL_Z * (1 - Math.cos(a)); y += HEEL_Y * (Math.cos(a) - 1) + HEEL_Z * Math.sin(a); }
    else if (u > on) { const e = -off * Math.pow((u - on) / (1 - on), 1.9); f += -TOE_Y * Math.sin(e) + TOE_Z * (1 - Math.cos(e)); y = TOE_Y * Math.cos(e) - TOE_Z * Math.sin(e) + ANKLE_Y - TOE_Y; a = e; }
    else a = 0;
  } else {
    const q = (p - beta) / (1 - beta), q2 = q * q, q3 = q2 * q;
    // trajectoire raccordée en position et en vitesse aux deux appuis : le pied recule déjà quand il se pose
    const m0 = (1.9 * off / (1 - on) * (TOE_Y * Math.cos(a1) + TOE_Z * Math.sin(a1)) - Sh) * rate, m1 = -Sh * rate * (run ? swing : 0.7);
    f = f0 * (2 * q3 - 3 * q2 + 1) + m0 * (q3 - 2 * q2 + q) + f1 * (3 * q2 - 2 * q3) + m1 * (q3 - q2);
    y = y0 + ANKLE_Y - TOE_Y + (y1 - y0 - ANKLE_Y + TOE_Y) * sm(q) + lift * Math.pow(Math.sin(Math.PI * Math.pow(q, run ? 0.62 : 0.66)), 1.25);
    a = run ? -off - 0.35 * Math.sin(Math.PI * Math.min(1, q * 2)) * (q < 0.5 ? 1 : 0) + (off + 0.1) * sm(q * 1.45) + (hs - 0.1) * sm((q - 0.6) / 0.4) : -off * (1 - sm(q * 1.75)) + 0.1 * sm(q * 1.75) + (hs - 0.1) * sm((q - 0.55) / 0.4);
    x += 0.012 * Math.sin(Math.PI * q) * s;
  }
  legTo(P, s, x, y, -f, a, -s * yaw);
}

// ------------------------------------------------------------------------------------------------ attitudes des bras
/** Attitude propre au personnage : mains dans les poches, bras croisés, téléphone, mains dans le dos, main sur la hanche. */
export function attitude(P, g, w, walking, t, a = g.att) {
  if (!a || a === 'relax' || w <= 0) return;
  const mix = (b, x, y, z, k = w) => { P[b * 3] += (x - P[b * 3]) * k; P[b * 3 + 1] += (y - P[b * 3 + 1]) * k; P[b * 3 + 2] += (z - P[b * 3 + 2]) * k; };
  if (a === 'pockets') {
    P[CH * 3] -= 0.03 * w; P[NK * 3] += 0.03 * w; // les bras : pockets(), une fois le buste et les jambes placés
  } else if (a === 'phone') {
    const sc = Math.sin(t * 0.7 + g.phase) * 0.03;
    mix(AR, 0.5, 0.55, 0.02); mix(FR, 1.95 + sc, 0, 0); mix(HR, -0.2, 0, 0);
    P[NK * 3] += (-0.28 - P[NK * 3]) * w * 0.9; P[HD * 3] += (-0.22 - P[HD * 3]) * w * 0.9; P[HD * 3 + 1] *= 1 - 0.8 * w; P[NK * 3 + 1] *= 1 - 0.8 * w; P[CH * 3] -= 0.05 * w;
  } else if (walking) return;
  else if (a === 'crossed') {
    mix(AL, -0.14, -1.23, -0.46); mix(AR, -0.09, 1.3, 0.42); mix(FL, 1.67, 0, -0.06); mix(FR, 1.81, 0, 0.13); mix(HL, 0.23, 0, 0.6); mix(HR, 0.15, 0, -0.5);
    P[CH * 3] -= 0.03 * w; P[SP * 3] += 0.04 * w;
  } else if (a === 'behind') {
    mix(AL, -1.2, -1.26, -0.79); mix(AR, -1.2, 1.27, 0.84); mix(FL, 1.06, 0, 0.27); mix(FR, 1.04, 0, -0.19); mix(HL, 0.5, 0, -0.27); mix(HR, 0.5, 0, 0.18);
    P[CH * 3] += 0.04 * w; P[SP * 3] += 0.03 * w;
  } else if (a === 'hip') {
    const s = g.side < 0 ? AL : AR, f = g.side < 0 ? FL : FR, k = g.side < 0 ? -1 : 1;
    mix(s, -1.0, 0.5 * k, 0.94 * k); mix(f, 1.62, 0, -0.19 * k); mix(g.side < 0 ? HL : HR, 0.28, 0, 0.44 * k);
  }
}

// ------------------------------------------------------------------------------------------------ marche
export function poseWalk(P, t, g, phi, v) {
  const stride = strideWalk(Math.min(v, 4), g.cadence), brisk = clamp((v - 1.2) / 1.4, 0, 1), old = g.old || 0;
  const beta = Math.min(0.62 - 0.07 * brisk + 0.03 * old, 0.8 / stride), Sh = beta * stride, k = Math.min(1.15, Sh / 0.76);
  const pL = fr(phi / TAU), pR = fr(pL + 0.5), mid = beta / 2;
  const lat = Math.cos(TAU * (pL - mid)), c = Math.cos(TAU * (pL - 0.02)), two = Math.cos(TAU * 2 * (pL - mid)); // lat : +1 appui gauche ; two : +1 au milieu de l'appui
  // bassin : pendule inversé, haut au milieu de l'appui, bas quand les deux pieds touchent
  const back = 0.035, reach = Sh / 2 - back - 0.045, low = ANKLE_Y + 0.02 + Math.sqrt(REACH * REACH - reach * reach) + 0.004 - (g.soft || 0);
  const amp = 0.034 * k * clamp(0.8 + 0.2 * g.bounce, 0.7, 1.2) * (1 - 0.35 * old), hipY = Math.min(HIP_Y - 0.013 - (g.soft || 0) - amp * (0.5 - 0.5 * two), low + amp * (0.5 + 0.5 * two));
  const pitch = -0.03 - g.stoop * 0.3 - 0.014 * v - g.lean * 0.5, roll = -g.list * g.sway * (0.75 + 0.25 * k) * Math.cos(TAU * (pL - mid + 0.045)), yaw = -g.twist * k * c;
  set(P, H, pitch, yaw, roll);
  P[DX] = -(g.shift + 0.012) * g.sway * lat; P[DY] = hipY - HIP_Y; P[DZ] = 0.006 * two;
  // buste : contre-rotation des épaules ; la tête reste stable, le regard droit
  const cs = 0.1 * k * (0.7 + 0.3 * g.arm) * c, br = Math.sin(t * 2 + g.phase);
  set(P, SP, -0.01 - g.stoop * 0.5 - g.lean * 0.3 + 0.012 * two, -yaw * 0.6, -roll * 0.75);
  set(P, CH, 0.01 - g.stoop * 0.6 + g.chest + 0.01 * br, -yaw * 0.4 + cs, -roll * 0.45 + 0.018 * g.sway * lat);
  const px = pitch + P[SP * 3] + P[CH * 3], pz = roll + P[SP * 3 + 2] + P[CH * 3 + 2];
  set(P, NK, -px * 0.45 + 0.02, -cs * 0.45, -pz * 0.45); set(P, HD, -px * 0.4 + g.head - 0.014 * two, -cs * 0.45, -pz * 0.4 + 0.012 * lat);
  // bras : pendules, l'avant-bras et la main suivent avec retard ; la main avant revient devant le corps
  const a = Math.min(0.52, (0.24 + 0.09 * v) * g.arm * (0.75 + 0.25 * k)), w = TAU * pL - 0.2, sw = Math.cos(w), s2 = Math.cos(w - 0.6), s3 = Math.cos(w - 1.05), e = g.elbow + 0.26 * brisk;
  for (let s = -1; s <= 1; s += 2) {
    const hold = s > 0 && g.bagR ? 0.45 : 1, q = s * sw * hold, q2 = s * s2 * hold, A = s < 0 ? AL : AR, F = s < 0 ? FL : FR, W = s < 0 ? HL : HR; // q > 0 : ce bras est devant ; le bras qui tient un cabas balance peu
    set(P, A, a * q * (q > 0 ? 0.92 : 1.08) + 0.02 - px * 0.5, s * (0.12 + 0.1 * pos(q) * a), s * (g.armOut + (s < 0 ? g.bagL : g.bagR) - 0.035 * pos(q)));
    set(P, F, e + (0.2 + 0.5 * a + 0.3 * brisk) * pos(q2) * Math.min(1.1, g.arm) + 0.04 * q2, 0, -s * (0.06 + 0.1 * pos(q2) * a)); set(P, W, 0.08 + 0.12 * s * s3, 0, -s * 0.05);
  }
  if (g.hold) straps(P, g, t); else attitude(P, g, 0.88, true, t);
  const lift = 0.055 * clamp(0.85 + 0.2 * g.bounce, 0.6, 1.3) * (1 - 0.4 * old) + 0.03 * brisk;
  step(P, -1, pL, beta, Sh, back, g.toeOut, -g.width, g.off * (0.8 + 0.2 * k), g.hs * Math.min(1, 0.4 + 0.6 * k), lift, false);
  step(P, 1, pR, beta, Sh, back, g.toeOut, g.width, g.off * (0.8 + 0.2 * k), g.hs * Math.min(1, 0.4 + 0.6 * k), lift, false);
  pockets(P, g);
}
const RS = new Float64Array(9), RC = new Float64Array(9), RA = new Float64Array(9);
/** Mains dans les poches : le poignet et la main suivent le tissu de la poche (bassin, lombaires, cuisse), quels que soient le buste et le pas. */
function pockets(P, g) {
  const K = g.pocket; if (!K || g.att !== 'pockets' || g.hold) return;
  eul(RS, P[SP * 3], P[SP * 3 + 1], P[SP * 3 + 2]); eul(RC, P[CH * 3], P[CH * 3 + 1], P[CH * 3 + 2]);
  for (let s = -1; s <= 1; s += 2) {
    if (!K.hands[s < 0 ? 0 : 1]) continue;
    const { W, D, N, w } = K, A = s < 0 ? AL : AR, F = s < 0 ? FL : FR;
    let x = s * W[0], y = W[1] - PELVIS_Y, z = W[2], dx = s * D[0], dy = D[1], dz = D[2], nx = s * N[0], ny = N[1], nz = N[2];
    if (K.pant) { // la cuisse entraîne une partie du tissu (mêmes parts que la peau du pantalon) : poignet t1, doigts t2
      const T = (s < 0 ? TL : TR) * 3, hx = s * HIPX, hy = HIP_Y - PELVIS_Y, a = K.t1, b = K.t2, v = x - hx, u = y - hy; eul(Q, P[T], P[T + 1], P[T + 2]);
      const rx = Q[0] * v + Q[1] * u + Q[2] * z - v, ry = Q[3] * v + Q[4] * u + Q[5] * z - u, rz = Q[6] * v + Q[7] * u + Q[8] * z - z; x += rx * a; y += ry * a; z += rz * a;
      const ex = Q[0] * dx + Q[1] * dy + Q[2] * dz, ey = Q[3] * dx + Q[4] * dy + Q[5] * dz, ez = Q[6] * dx + Q[7] * dy + Q[8] * dz; dx += (ex - dx) * b; dy += (ey - dy) * b; dz += (ez - dz) * b;
      const fx = Q[0] * nx + Q[1] * ny + Q[2] * nz, fy = Q[3] * nx + Q[4] * ny + Q[5] * nz, fz = Q[6] * nx + Q[7] * ny + Q[8] * nz; nx += (fx - nx) * b; ny += (fy - ny) * b; nz += (fz - nz) * b;
      let l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l; const m = nx * dx + ny * dy + nz * dz; nx -= m * dx; ny -= m * dy; nz -= m * dz; l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    }
    // bassin → lombaires (part w) → poitrine
    let y1 = y - 0.12; const px = RS[0] * x + RS[1] * y1 + RS[2] * z, py = RS[3] * x + RS[4] * y1 + RS[5] * z + 0.12, pz = RS[6] * x + RS[7] * y1 + RS[8] * z;
    x += (px - x) * w; y += (py - y) * w; z += (pz - z) * w; y1 = y - 0.12;
    const qx = RS[0] * x + RS[3] * y1 + RS[6] * z, qy = RS[1] * x + RS[4] * y1 + RS[7] * z - 0.16, qz = RS[2] * x + RS[5] * y1 + RS[8] * z;
    const tx = RC[0] * qx + RC[3] * qy + RC[6] * qz, ty = RC[1] * qx + RC[4] * qy + RC[7] * qz, tz = RC[2] * qx + RC[5] * qy + RC[8] * qz; let ox = 0, oy = 0, oz = 0;
    for (let k = 0; k < 3; k++) { // les os du bras sont décalés de quelques millimètres vers l'extérieur : la cible est corrigée de l'écart obtenu
      armTo(P, g, s, 1, tx + ox, ty + oy, tz + oz, s * 0.55, 0, 1);
      eul(RA, P[A * 3], P[A * 3 + 1], P[A * 3 + 2]); const f = P[F * 3], vx = s * 0.015, vy = -A1 - Math.cos(f) * A2, vz = -Math.sin(f) * A2;
      ox += tx - (s * g.shx + RA[0] * vx + RA[1] * vy + RA[2] * vz); oy += ty - (ARM_Y + RA[3] * vx + RA[4] * vy + RA[5] * vz); oz += tz - (RA[6] * vx + RA[7] * vy + RA[8] * vz);
    }
    // main : orientation voulue (dos N, doigts D) ramenée dans le repère de l'avant-bras
    eul(RA, P[A * 3], P[A * 3 + 1], P[A * 3 + 2]); mul(R, RC, RA); eul(Q, P[F * 3], 0, 0); mul(T9, R, Q); if (w < 0.5) mul(R, RS, T9); else for (let i = 0; i < 9; i++) R[i] = T9[i];
    handTo(P, s, R, nx, ny, nz, dx, dy, dz);
  }
}
/** Les deux poings fermés sur les bretelles du sac à dos (strapGrip, cloth.js), avant-bras relevés, coudes près du corps. */
function straps(P, g, t) {
  const { W, D, N } = g.grip, b = 0.004 * Math.sin(t * 1.6 + g.phase);
  for (let s = -1; s <= 1; s += 2) {
    armTo(P, g, s, 1, s * W[0], W[1] - 1.22 + b, W[2], s * 0.5, -1, 0.35);
    const A = (s < 0 ? AL : AR) * 3; eul(R, P[A], P[A + 1], P[A + 2]); eul(Q, P[(s < 0 ? FL : FR) * 3], 0, 0); mul(T9, R, Q);
    handTo(P, s, T9, s * N[0], N[1], N[2], s * D[0], D[1], D[2]); curl(P, s, 1.35);
  }
}

/** Plané : les mains tiennent vraiment les deux poignées de la voile (wing.js : ±0,3 ; 2,02 ; −0,14 dans le repère du groupe). */
export function gripRisers(P, g) {
  const a = P[H * 3] + P[SP * 3] + P[CH * 3], c = Math.cos(a), n = Math.sin(a), k = 1 / g.scale, y = 1.965 * k - 1.22 - P[DY], z = -0.13 * k;
  for (let s = -1; s <= 1; s += 2) { armTo(P, g, s, 1, s * 0.295 * k, y * c + z * n, z * c - y * n, s, -0.1, -0.5); hand(P, s, 1, 0.45, 0, 0); curl(P, s, 1.3); }
}

// ------------------------------------------------------------------------------------------------ course
export function poseRun(P, t, g, phi, v) {
  const stride = strideRun(v, g.cadence), fast = clamp((v - 2.8) / 3.6, 0, 1), Sh = Math.min(0.8, 0.5 + 0.048 * v), tight = 1 - 0.22 * g.skirt, beta = Math.min(0.42, Sh * tight / stride);
  const S = beta * stride, pL = fr(phi / TAU), pR = fr(pL + 0.5), mid = beta / 2, back = 0.075 + 0.045 * fast;
  const osc = Math.cos(TAU * 2 * (pL - mid)), lat = Math.cos(TAU * (pL - mid)), c = Math.cos(TAU * (pL - 0.04)), old = g.old || 0;
  const hipY = 0.868 - 0.012 * fast + (0.03 + 0.012 * fast) * (0.85 + 0.15 * g.bounce) * -osc; // bas au milieu de l'appui (la jambe amortit), haut en suspension
  const pitch = -0.1 - 0.1 * fast - g.stoop * 0.2, roll = -0.055 * g.sway * lat, yaw = -(0.15 + 0.06 * fast) * c;
  set(P, H, pitch, yaw, roll);
  P[DX] = -0.018 * lat; P[DY] = hipY - HIP_Y; P[DZ] = 0;
  const cs = (0.17 + 0.08 * fast) * c;
  set(P, SP, -0.05 - 0.05 * fast - 0.02 * osc, -yaw * 0.6, -roll * 0.7); set(P, CH, -0.02 - 0.02 * fast + g.chest * 0.5, -yaw * 0.4 + cs, -roll * 0.5 + 0.02 * lat);
  const px = pitch + P[SP * 3] + P[CH * 3], pz = roll + P[SP * 3 + 2] + P[CH * 3 + 2];
  set(P, NK, -px * 0.42, -cs * 0.45, -pz * 0.45); set(P, HD, -px * 0.4 + 0.012 * osc, -cs * 0.45, -pz * 0.4);
  // bras pliés : coude qui part loin derrière, poing qui remonte devant la poitrine
  const a = (0.6 + 0.26 * fast) * (0.82 + 0.18 * g.arm) * (1 - 0.25 * old), w = TAU * pL - 0.16, sw = Math.cos(w), s2 = Math.cos(w - 0.35);
  for (let s = -1; s <= 1; s += 2) {
    const q = s * sw, q2 = s * s2, A = s < 0 ? AL : AR, F = s < 0 ? FL : FR, W = s < 0 ? HL : HR;
    set(P, A, a * q - 0.1 - px * 0.6, s * (-0.12 + 0.3 * pos(q)), s * (0.15 + 0.06 * pos(-q)));
    set(P, F, 1.42 + 0.42 * q2 + 0.12 * fast, 0, -s * 0.12); set(P, W, 0.1 + 0.1 * q2, 0, -s * 0.12); curl(P, s, 0.75 + 0.25 * fast);
  }
  const lift = (0.12 + 0.15 * fast) * (1 - 0.3 * g.skirt), off = 0.86 + 0.14 * fast, hs = 0.16 - 0.08 * fast, width = g.width * 0.6;
  step(P, -1, pL, beta, S, back, 0.04, -width, off, hs, lift, true, 0.3 * tight); step(P, 1, pR, beta, S, back, 0.04, width, off, hs, lift, true, 0.3 * tight);
}

// ------------------------------------------------------------------------------------------------ arrêt
const LOOK = 2.7; // s : durée d'un regard
/** Direction du regard dans le créneau n : souvent devant soi, parfois franchement de côté. */
const glance = (n, g) => { const h = hash(n, g.seed), a = hash(n, g.seed + 3.1) - 0.5; return h < 0.42 ? a * 0.25 : a * 1.35 * g.look; };

/** Debout : respiration, poids qui passe d'une jambe à l'autre (pieds plantés), regards, petits gestes. st absent (appel par une autre pose) : sans gestes. */
export function poseIdle(P, t, g, phi, v, st) {
  const ph = g.phase, br = Math.sin(t * (1.5 + 0.35 * (g.kid || 0)) + ph), old = g.old || 0, S0 = g.side || 1;
  // hanché : sh = +1 appui à droite. On y reste plusieurs secondes, puis le poids bascule
  const wave = Math.sin(t * 0.21 + ph * 2) + 0.55 * Math.sin(t * 0.093 + ph) + 0.35 * S0, sh = Math.tanh(3.4 * wave) * (1 - 0.4 * old) + 0.05 * Math.sin(t * 0.8 + ph);
  const n = Math.floor(t / LOOK + ph), u = sm((fr(t / LOOK + ph) * LOOK) / 0.42), ly = mixv(glance(n - 1, g), glance(n, g), u), lx = mixv(hash(n - 1, g.seed + 9) - 0.6, hash(n, g.seed + 9) - 0.6, u) * 0.16;
  const roll = (0.046 + 0.02 * (g.list > 0.07 ? 1 : 0)) * sh, fid = Math.sin(t * 0.9 + ph) * Math.sin(t * 0.37 + ph * 2) * 0.02;
  set(P, H, -g.stoop * 0.3 + 0.015, 0.07 * sh, roll);
  P[DX] = 0.036 * sh + 0.004 * Math.sin(t * 0.7 + ph); P[DZ] = -0.004;
  set(P, SP, 0.008 * br - g.stoop * 0.5, -0.035 * sh, -roll * 0.95);
  set(P, CH, -0.012 + 0.03 * br - g.stoop * 0.6 + g.chest, ly * 0.12 - 0.05 * sh, -roll * 0.5 + fid * 0.3);
  set(P, NK, 0.02 + g.stoop * 0.6 - g.chest * 0.6 + lx * 0.4, ly * 0.36, roll * 0.25); set(P, HD, -0.02 - 0.014 * br + g.head + lx * 0.6, ly * 0.52, roll * 0.2 - ly * 0.05);
  // bras relâchés : ils pendent d'aplomb quelle que soit l'inclinaison du buste, la main à la couture du pantalon, coudes à peine fléchis
  const out = 0.052 + (g.armOut - 0.075) * 0.8 + g.wide, px = P[H * 3] + P[SP * 3] + P[CH * 3];
  for (let s = -1; s <= 1; s += 2) {
    const A = s < 0 ? AL : AR, F = s < 0 ? FL : FR, W = s < 0 ? HL : HR, free = pos(-s * sh);
    set(P, A, -0.075 - px * 0.85 + 0.01 * br + s * fid + 0.02 * free, s * 0.12, s * (out + (s < 0 ? g.bagL : g.bagR) + 0.012 * br) + roll * 0.35); set(P, F, 0.13 + g.elbow * 0.18 + 0.02 * br + 0.05 * free, 0, -s * 0.05); set(P, W, 0.04, 0, -s * 0.04);
  }
  if (g.hold) straps(P, g, t); else attitude(P, g, 1, false, t);
  if (st) gesture(P, t, g);
  // pieds : un devant, l'autre ouvert, immobiles au sol ; bassin aussi haut que la jambe d'appui le permet (genou tendu, l'autre se relâche)
  const w = 0.088 + g.width * 0.22, ff = 0.04 - 0.02 * old, xL = -w - 0.012 * (S0 > 0), xR = w + 0.012 * (S0 < 0), zL = 0.01 - (S0 > 0 ? ff : -0.016), zR = 0.01 - (S0 < 0 ? ff : -0.016);
  P[DY] = Math.min(hipFree(P, -1, xL, zL), hipFree(P, 1, xR, zR)) - 0.0008 - (g.soft || 0) * 0.5 - 0.0015 * (1 - br);
  legTo(P, -1, xL, ANKLE_Y, zL, 0, g.toeOut + 0.07 + 0.1 * (S0 > 0));
  legTo(P, 1, xR, ANKLE_Y, zR, 0, -g.toeOut - 0.07 - 0.1 * (S0 < 0));
  pockets(P, g);
}

/** Petits gestes de l'attente : un créneau d'une dizaine de secondes, à peu près un sur deux est occupé. */
export const GESTURES = ['montre', 'nuque', 'menton', 'manche', 'croise', 'epaules', 'hanche', 'pointe'];
export const GESTURE_SLOT = 9;
function gesture(P, t, g) {
  const busy = g.att === 'phone' || g.att === 'crossed' || g.att === 'behind' || g.att === 'pockets' || g.hold, x = t / GESTURE_SLOT + g.phase * 1.7, n = Math.floor(x), h = g.force ?? (hash(n, g.seed + 5) * 2 * GESTURES.length | 0);
  if (h >= GESTURES.length) return;
  const e = (x - n) * GESTURE_SLOT, name = GESTURES[h], long = name === 'croise' || name === 'hanche', T = long ? 7.5 : name === 'epaules' ? 2.2 : 3.4, w = sm(e / 0.6) * (1 - sm((e - T + 0.7) / 0.7)), s = g.side || 1;
  if (w <= 0 || (busy && h < 5) || (busy && name === 'hanche')) return;
  if (name === 'montre') { // regarde l'heure à son poignet gauche
    armTo(P, g, -1, w, -0.05, 0.02, -0.27, -0.6, -1, 0); hand(P, -1, w, 0.1); P[NK * 3] -= 0.2 * w; P[HD * 3] -= 0.24 * w; P[HD * 3 + 1] = mixv(P[HD * 3 + 1], 0.16, w); P[NK * 3 + 1] = mixv(P[NK * 3 + 1], 0.08, w);
  } else if (name === 'nuque') { // se passe la main derrière la tête
    armTo(P, g, s, w, s * 0.135, 0.41 + 0.012 * Math.sin(e * 9), 0.065, s, 0.35, -0.55); hand(P, s, w, 0.35, 0, -0.5); P[HD * 3] -= 0.12 * w; P[HD * 3 + 2] -= s * 0.1 * w; P[NK * 3] -= 0.06 * w;
  } else if (name === 'menton') { // réfléchit, la main au menton, l'autre bras en soutien
    armTo(P, g, s, w, s * 0.06, 0.242, -0.205, s * 0.6, -1, -0.2); hand(P, s, w, 0.42, 0, -0.25); armTo(P, g, -s, w, s * 0.075, -0.02, -0.2, -s * 0.8, -1, 0.1); hand(P, -s, w, 0.1);
    P[HD * 3] += 0.03 * w; P[HD * 3 + 2] += s * 0.07 * w; P[HD * 3 + 1] = mixv(P[HD * 3 + 1], -s * 0.3, w * 0.7);
  } else if (name === 'manche') { // rajuste sa manche
    armTo(P, g, -s, w, -s * 0.06, -0.02, -0.24, -s * 0.7, -1, 0); armTo(P, g, s, w, s * (0.035 + 0.02 * Math.sin(e * 5)), 0.035, -0.29, s * 0.8, -1, 0); hand(P, s, w, 0.3, 0, -0.3); P[NK * 3] -= 0.16 * w; P[HD * 3] -= 0.18 * w;
  } else if (name === 'croise') attitude(P, g, w, false, t, 'crossed');
  else if (name === 'hanche') attitude(P, g, w, false, t, 'hip');
  else if (name === 'epaules') { // roule les épaules et redresse le dos
    const r = Math.sin(Math.PI * clamp(e / T, 0, 1)); P[SP * 3] += 0.05 * r; P[CH * 3] += 0.09 * r; P[AL * 3] -= 0.16 * r; P[AR * 3] -= 0.16 * r; P[AL * 3 + 2] -= 0.07 * r; P[AR * 3 + 2] += 0.07 * r; P[HD * 3] += 0.05 * r; P[HD * 3 + 2] += 0.09 * Math.sin(TAU * clamp(e / T, 0, 1)) * w;
  } else { // tape du pied, regarde au loin en se haussant
    const r = Math.sin(Math.PI * clamp(e / T, 0, 1)); P[CH * 3] += 0.05 * r; P[HD * 3] += 0.06 * r; P[HD * 3 + 1] += 0.35 * s * r; P[NK * 3 + 1] += 0.2 * s * r;
  }
}

// ------------------------------------------------------------------------------------------------ regard et paupières
/** Paupière pendant un clignement : e = secondes depuis le début → 0 ouverte .. 1 fermée. */
export const BLINK_SEC = 0.21;
export const lidCurve = (e) => (e < 0.06 ? sm(e / 0.06) : e < 0.09 ? 1 : 1 - sm((e - 0.09) / 0.12));
/** Délai avant le prochain clignement (parfois double). */
export const nextBlink = (t, g) => { const h = hash(Math.floor(t * 5), g.seed); return h < 0.14 ? 0.09 : 1.4 + h * 4.2; };

const FAR2 = 8.5 * 8.5;
/**
 * Regard d'un personnage proche : un passant remarque le joueur, le suit des yeux un moment, puis s'en désintéresse ;
 * le joueur, lui, regarde là où regarde la caméra (et la regarde quand elle passe devant lui).
 * state = { yaw, pitch, w, want, ty, tp, clock }, créé une fois par personnage.
 */
export const createGaze = () => ({ yaw: 0, pitch: 0, w: 0, want: 0, ty: 0, tp: 0, clock: 0 });
export function gazeUpdate(G, dt, t, g, ctx, self, group, height, free) {
  G.clock -= dt;
  if (G.clock <= 0) {
    G.clock = 0.12; G.want = 0;
    const me = ctx?.player, e = group.matrixWorld.elements;
    if (free > 0.3 && me && me.character === self) {
      const c = ctx.camera?.matrixWorld?.elements;
      if (c && me.mode === 'foot') {
        let d = wrap(Math.atan2(c[8], c[10]) - Math.atan2(e[8], e[10]));
        G.want = 0.85; G.tp = clamp(Math.asin(clamp(-c[9], -1, 1)) + 0.12, -0.3, 0.35);
        if (Math.abs(d) > 2.05) { d = wrap(d + Math.PI); G.tp = 0.03; } // caméra devant : il la regarde
        else if (Math.abs(d) > 1.35) G.want = 0.25;
        G.ty = d;
      }
    } else if (free > 0.3 && me?.pos) {
      const dx = me.pos.x - e[12], dy = me.pos.y + (me.mode === 'foot' ? 1.55 : 1.0) - e[13] - height * 0.92, dz = me.pos.z - e[14], d2 = dx * dx + dz * dz;
      if (d2 < FAR2 && d2 > 0.2 && Math.abs(dy) < 3 && hash(Math.floor(t / 3.6 + g.phase), g.seed + 11) < 0.62) {
        const d = wrap(Math.atan2(-dx, -dz) - Math.atan2(e[8], e[10]));
        if (Math.abs(d) < 1.75) { G.want = 0.9; G.ty = d; G.tp = Math.atan2(dy, Math.sqrt(d2)); }
      }
    }
  }
  const k = 1 - Math.exp(-5.5 * dt), k2 = 1 - Math.exp(-7 * dt);
  G.w += (G.want * free - G.w) * k; if (G.w < 0.002 && !G.want) { G.w = 0; return; }
  G.yaw += (clamp(G.ty, -1.05, 1.05) - G.yaw) * k2; G.pitch += (clamp(G.tp, -0.4, 0.35) - G.pitch) * k2;
}
const wrap = (a) => (a > Math.PI ? a - TAU : a < -Math.PI ? a + TAU : a);
/** Ajoute le regard à la nuque et à la tête, après l'écriture des os. */
export function gazeApply(G, bones, P) {
  if (G.w <= 0) return;
  const w = G.w, y = G.yaw - (P[H * 3 + 1] + P[SP * 3 + 1] + P[CH * 3 + 1]) * 0.8, n = bones[NK].rotation, h = bones[HD].rotation;
  n.y += (y * 0.42 - n.y) * w; h.y += (y * 0.58 - h.y) * w; n.x += G.pitch * 0.35 * w; h.x += G.pitch * 0.55 * w; h.z += -0.08 * y * w;
}
