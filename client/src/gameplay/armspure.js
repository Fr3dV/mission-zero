// Missions armées : calculs purs (ni DOM, ni three), testés par armspure.test.js. Aucune allocation dans les fonctions
// appelées chaque image : elles écrivent dans les objets de l'appelant.
import { TOOLS, PLAYER } from '@shared/arms.js';

const DEG = Math.PI / 180;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
/** Amortissement exponentiel indépendant de la cadence d'images. */
export const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
export const wrap = (a) => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };

// ------------------------------------------------------------------------------------------------ chargeur et cadence
/** État d'un outil en main : chargeur, cadence, recharge, dispersion accumulée. */
export function createMag(tool) {
  return { id: tool.id, ammo: tool.mag, next: 0, reloadT: -1, reloadK: -1, bloom: 0 };
}
/**
 * Essaie de tirer à l'instant `now` : true si le coup part (une charge en moins, dispersion ajoutée).
 * La cadence est tenue à la moyenne, pas à l'image près : le retard d'un coup (moins de 50 ms) est repris sur le suivant.
 */
export function tryFire(m, tool, now) {
  if (m.ammo <= 0 || now < m.next - 1e-9) return false;
  if (m.reloadT >= 0) { if (!tool.reloadEach) return false; m.reloadT = -1; m.reloadK = -1; } // une recharge coup par coup s'interrompt
  const period = 1 / tool.rate, late = now - m.next;
  m.next = late < Math.min(0.05, period) ? m.next + period : now + period;
  m.ammo--;
  if (tool.bloom) m.bloom = Math.min(tool.bloomMax, m.bloom + tool.bloom);
  return true;
}
export function startReload(m, tool) {
  if (m.reloadT >= 0 || m.ammo >= tool.mag) return false;
  m.reloadT = 0; m.reloadK = 0;
  return true;
}
/** Avance la recharge et la dispersion ; rend 1 si une charge vient d'entrer, 2 si le chargeur vient d'être plein, sinon 0. */
export function stepMag(m, tool, dt) {
  if (m.bloom > 0) m.bloom = Math.max(0, m.bloom - (tool.bloomBack || 4) * dt * (0.25 + 0.75 * Math.min(1, m.bloom)));
  if (m.reloadT < 0) return 0;
  m.reloadT += dt; m.reloadK = Math.min(1, m.reloadT / tool.reload);
  if (m.reloadT < tool.reload - 1e-9) return 0;
  if (tool.reloadEach) {
    m.ammo = Math.min(tool.mag, m.ammo + 1);
    if (m.ammo < tool.mag) { m.reloadT = 0; m.reloadK = 0; return 1; }
  } else m.ammo = tool.mag;
  m.reloadT = -1; m.reloadK = -1;
  return 2;
}

// ------------------------------------------------------------------------------------------------ tir
/** Dispersion (degrés, rayon du cône) : visée ou non, coups enchaînés, déplacement, accroupi. */
export function spreadOf(tool, aimK, bloom, speed, crouch) {
  const base = tool.spreadHip + (tool.spreadAim - tool.spreadHip) * clamp(aimK, 0, 1);
  return (base + bloom) * (1 + 0.35 * clamp(speed / 4, 0, 1)) * (crouch ? 0.75 : 1);
}
/** Dévie la direction unitaire o { x, y, z } dans un cône de `deg` degrés ; u, v dans 0..1 (plus dense au centre). */
export function deviate(o, deg, u, v) {
  if (deg <= 0) return o;
  const r = Math.tan(deg * DEG) * u, a = v * Math.PI * 2, c = Math.cos(a) * r, s = Math.sin(a) * r;
  const h = Math.hypot(o.x, o.z) || 1e-6;
  // droite = (−z, 0, x)/h ; haut = droite × avant
  const rx = -o.z / h, rz = o.x / h, ux = -rz * o.y, uy = rz * o.x - rx * o.z, uz = rx * o.y;
  o.x += rx * c + ux * s; o.y += uy * s; o.z += rz * c + uz * s;
  const l = Math.hypot(o.x, o.y, o.z); o.x /= l; o.y /= l; o.z /= l;
  return o;
}
/** Dégâts d'un tir : pleins jusqu'à `near`, puis ×farK à `far` et au-delà ; point faible ×weak. */
export function damageAt(tool, dist, weak) {
  let k = 1;
  if (tool.near && dist > tool.near) k = 1 + (tool.farK - 1) * clamp((dist - tool.near) / (tool.far - tool.near), 0, 1);
  return tool.dmg * k * (weak ? tool.weak || 1 : 1);
}
/** Recul (degrés) du n-ième coup : vers le haut, et de côté en alternance irrégulière ; atténué accroupi et en visant. */
export function recoilOf(tool, n, aimK, crouch, out) {
  const k = (crouch ? 0.7 : 1) * (1 - 0.15 * clamp(aimK, 0, 1));
  out.up = tool.recoil * k * (0.9 + 0.2 * frac(n * 0.618));
  out.side = tool.recoilSide * k * (frac(n * 0.754 + 0.31) * 2 - 1);
  return out;
}
const frac = (x) => x - Math.floor(x);

/** Avance un projectile b { x, y, z, vx, vy, vz } de dt : positions précédentes dans b.px, b.py, b.pz. */
export function flyStep(b, gravity, dt) {
  b.px = b.x; b.py = b.y; b.pz = b.z;
  b.x += b.vx * dt; b.y += b.vy * dt - 0.5 * gravity * dt * dt; b.z += b.vz * dt;
  b.vy -= gravity * dt;
}
/**
 * Direction de départ pour toucher (dx, dh) — distance à plat et dénivelé — à la vitesse v sous la gravité g, par la trajectoire
 * tendue : rend la pente (rad), ou NaN si c'est trop loin.
 */
export function lobPitch(dist, dh, v, g) {
  if (dist < 0.01) return dh >= 0 ? Math.PI / 2 : -Math.PI / 2;
  const v2 = v * v, D = v2 * v2 - g * (g * dist * dist + 2 * dh * v2);
  return D < 0 ? NaN : Math.atan((v2 - Math.sqrt(D)) / (g * dist));
}

// ------------------------------------------------------------------------------------------------ innocents
/**
 * Un rayon (origine, direction unitaire) contre un cylindre vertical (x, z, rayon r, de y0 à y1).
 * Rend la distance d'entrée, ou −1 si le rayon passe à côté ou au-delà de max.
 */
export function rayCylinder(ox, oy, oz, dx, dy, dz, x, z, r, y0, y1, max) {
  const px = ox - x, pz = oz - z, A = dx * dx + dz * dz, C = px * px + pz * pz - r * r;
  let t0 = -Infinity, t1 = Infinity;
  if (A < 1e-9) { if (C > 0) return -1; } else {
    const b = px * dx + pz * dz, D = b * b - A * C;
    if (D < 0) return -1;
    const q = Math.sqrt(D); t0 = (-b - q) / A; t1 = (-b + q) / A;
  }
  if (Math.abs(dy) < 1e-9) { if (oy < y0 || oy > y1) return -1; } else {
    const a = (y0 - oy) / dy, c = (y1 - oy) / dy;
    t0 = Math.max(t0, Math.min(a, c)); t1 = Math.min(t1, Math.max(a, c));
  }
  if (t0 > t1 || t1 < 0) return -1;
  t0 = Math.max(0, t0);
  return t0 <= max ? t0 : -1;
}
/** Plus petit écart horizontal entre le trajet d'un tir (longueur len) et un point ; rien si le tir passe à plus de 3 m au-dessus. */
export function missDistance(ox, oy, oz, dx, dy, dz, len, x, y, z) {
  const A = dx * dx + dz * dz;
  let t = A < 1e-9 ? 0 : -((ox - x) * dx + (oz - z) * dz) / A;
  if (A >= 1e-9 && t < 0.25) return Infinity; // derrière le tireur, ou à sa hauteur : il ne risque rien
  t = clamp(t, 0, len);
  const h = oy + dy * t - y;
  if (h > 3 || h < -1.5) return Infinity;
  return Math.hypot(ox + dx * t - x, oz + dz * t - z);
}
/** Portée du risque pour un passant : jusqu'à la cible touchée ; sans cible, seulement près du tireur (jamais l'arrière-plan). */
export const NEAR_REACH = 12;
export const riskLen = (len, hit) => (hit ? len : Math.min(len, NEAR_REACH));
/** Le tir passe-t-il à moins de r d'un passant placé AVANT l'arrivée (len) ? Derrière la cible, il ne risque rien. */
export function grazes(ox, oy, oz, dx, dy, dz, len, x, y, z, r) {
  const A = dx * dx + dz * dz; if (A > 1e-9 && ((x - ox) * dx + (z - oz) * dz) / A > len) return false;
  return missDistance(ox, oy, oz, dx, dy, dz, len, x, y, z) < r;
}

// ------------------------------------------------------------------------------------------------ aplomb
/** Dégâts reçus selon le nombre de fois où le joueur a été sonné dans l'étape : on l'aide, sans le dire. */
export const mercy = (ko) => (ko >= 4 ? 0.55 : ko >= 2 ? 0.75 : 1);
/** Récupération de l'aplomb : rien pendant regenDelay secondes après un choc, puis regen points par seconde. */
export function regenStep(aplomb, sinceHurt, dt, P = PLAYER) {
  if (aplomb >= P.aplomb || sinceHurt < P.regenDelay) return aplomb;
  return Math.min(P.aplomb, aplomb + P.regen * dt);
}

// ------------------------------------------------------------------------------------------------ médailles
/** Précision (0..1) à la Pichenette ; sans aucun tir, elle vaut 1 (tout au filet et au pinceau : bien joué aussi). */
export const accuracy = (r) => (r.shots > 0 ? Math.min(1, r.hits / r.shots) : 1);
/** Précision affichée, en % arrondi par défaut : jamais « 60 % » sous une médaille à 6 sur 10 manquée de peu. */
export const accPct = (r) => Math.floor(accuracy(r) * 100 + 1e-6);
export const EYE_GOAL = 0.6;
/** La troisième médaille est un tour de force, propre à chaque mission : `stat` = compteur du compte rendu, `goal` = à atteindre. */
export const STUNTS = {
  bbp_la: { stat: 'nets', goal: 4, label: 'Belle pêche', ask: '4 voleurs au filet' },
  tls_bbp_voix: { stat: 'combo', goal: 2, label: 'Coup double', ask: '2 voleurs, un seul filet' },
  bbp_tour: { stat: 'jumps', goal: 7, label: 'Corde à sauter', ask: '7 ondes sautées' },
  tls_bbp_diva: { stat: 'blinds', goal: 3, label: 'Chef-d’œuvre', ask: '3 voleurs barbouillés' },
};
/** Les trois médailles d'un compte rendu { near, shots, hits, foes, nets, combo, jumps, blinds } de la mission `id` : { id, label, ask (à faire), mine (fait), got }. */
export function medalsOf(r, id = 'bbp_la') {
  const S = STUNTS[id] || STUNTS.bbp_la, n = +r[S.stat] || 0, acc = accPct(r);
  return [
    { id: 'calm', label: 'Sang-froid', ask: 'Aucun passant frôlé', mine: r.near ? `${r.near} frôlé${r.near > 1 ? 's' : ''}` : 'aucun', got: !r.near },
    { id: 'eye', label: 'Œil vif', ask: `${EYE_GOAL * 10} tirs sur 10 au but`, mine: `vous : ${acc} %`, got: r.foes > 0 && accuracy(r) >= EYE_GOAL },
    { id: 'stunt', label: S.label, ask: S.ask, mine: `vous : ${n}`, got: n >= S.goal },
  ];
}
/** Fusionne un résultat avec le meilleur déjà gardé : une médaille gagnée le reste ; `acc` = meilleure précision (%), `sec` = meilleur temps. */
export function mergeBest(old, medals, run = null) {
  const o = old && typeof old === 'object' ? old : {}, r = { calm: +!!o.calm, eye: +!!o.eye, stunt: +!!o.stunt, n: (+o.n || 0) + 1 };
  for (const m of medals) if (m.got) r[m.id] = 1;
  if (run) { r.acc = Math.max(+o.acc || 0, accPct(run)); r.sec = Math.min(+o.sec || Infinity, +run.sec || Infinity); }
  return r;
}
/** Les trois médailles d'une même mission sont-elles gagnées ? */
export const complete = (b) => !!b && !!b.calm && !!b.eye && !!b.stunt;

// ------------------------------------------------------------------------------------------------ aide à la visée
/** Écart angulaire (rad) entre la direction (yaw, pitch de la caméra, pitch > 0 = vers le bas) et un point ; écrit out { yaw, pitch, a }. */
export function aimError(cx, cy, cz, yaw, pitch, x, y, z, out) {
  const dx = x - cx, dy = y - cy, dz = z - cz, h = Math.hypot(dx, dz);
  out.yaw = wrap(Math.atan2(-dx, -dz) - yaw);
  out.pitch = -Math.atan2(dy, h) - pitch;
  out.a = Math.hypot(out.yaw * Math.cos(pitch), out.pitch);
  return out;
}
/** Force de l'aimant selon l'écart (0 hors du cône, 1 au centre). */
export const magnet = (a, coneDeg) => { const k = 1 - a / (coneDeg * DEG * 0.5); return k <= 0 ? 0 : k * k * (3 - 2 * k); };

/** Texte du suivi : combien d'adversaires encore, tout ce qui attend son tour compris. */
export function remainingText(n) {
  return n <= 0 ? 'Écoutez… les bruits reviennent' : n === 1 ? 'Plus qu\'un voleur de bruits' : `Encore ${n} voleurs de bruits`;
}
export { TOOLS };
