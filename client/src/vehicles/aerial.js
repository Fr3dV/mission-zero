// Échelle aérienne articulée des sapeurs-pompiers (pompier_echelle) : UNE seule échelle, celle du camion. Tourelle qui tourne,
// berceau qui se lève (vérins), quatre plans en treillis qui coulissent l'un dans l'autre SANS aucune déformation, nacelle
// toujours horizontale, stabilisateurs posés au sol.
//
// Repère du camion : +x = droite, −z = avant, origine au sol (chassis de createMesh). Repère de la tourelle : son axe, au
// niveau du plateau. Repère de l'échelle (flèche) : l'axe de levage, l'échelle part vers −z.
//
// Cinématique pure (testée : aerial.test.js), aucune allocation :
//   solve(x, y, z, out)          articulation de la nacelle voulue -> { az, el, ext, short, close }, bornée aux vraies longueurs
//   tip(az, el, ext, out)        l'inverse : position de l'articulation
//   minEl(az)                    angle de levage le plus bas sans toucher la cabine ni le plateau
//   planMove(F, G, M) / poseAt   trajet F -> G en temps (stabilisateurs, lever, tourner, allonger ; l'inverse au repli)
//
// Objet : createAerial(chassis, mat, opts) -> group.userData.aerial
//   aim(cible {x, y, z monde : plancher de la nacelle, en son centre}, k 0..1, direct) -> true quand elle y est ; k peut
//                                s'arrêter ou reculer. Une nouvelle cible repart de la pose courante.
//   stow(k)                      repli piloté ; release(fast, delay) : repli tout seul (update, appelé par vehicles/index.js)
//   check(cible) -> { ok, short, close, gap }   à portée ? gap = écart (m) qui resterait
//   plan(cible, depuis, direct) -> { cost, T }  meilleur trajet : ce qu'il toucherait (0 : rien), sa durée (s). guard(x, y, z, lacet)
//                                -> pénalité ajoutée par l'appelant (branche, gens). aim et stow prennent toujours ce trajet-là.
//   basket(out) -> { x, y, z, yaw } plancher monde ; perch(out) -> tablette de la nacelle (le chat) ; nozzle(out) -> sortie du canon à eau
//   aimCannon(dx, dy, dz, poussée 0..1)   canon orientable : direction du jet (monde) ; la poussée le fait reculer
//   active (sortie), out (0..1), setLOD(bool), dispose()
// Repliée, elle est UN seul maillage (géométrie fusionnée, partagée) : les pièces mobiles n'existent qu'une fois sortie.
import * as THREE from 'three';
import { GeoBuilder, mat } from './geo.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
const wrapPi = (a) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;

// ---------------------------------------------------------------------------------------------
// Cotes (m)
export const DECK_Y = 1.72;            // plateau
export const TURRET_Z = 3.65;          // axe de la tourelle
export const PIV_Y = 0.96; const PIV_Z = 0.5;      // axe de levage, au-dessus du plateau et derrière l'axe de la tourelle
const SEC = [                          // plans : largeur, hauteur, bas, talon (z) et bout (−z) dans le repère de la flèche, rentrés
  { w: 1.1, h: 0.58, y: 0.06, back: 0.5, tip: 5.9 },
  { w: 0.94, h: 0.5, y: 0.1, back: -0.15, tip: 6.1 },
  { w: 0.78, h: 0.42, y: 0.14, back: -0.3, tip: 6.3 },
  { w: 0.62, h: 0.34, y: 0.18, back: -0.45, tip: 6.5 },
];
const L0 = SEC[3].tip, JY = 0.3;       // articulation de la nacelle : au bout du 4e plan, JY au-dessus de l'axe de la flèche
export const EXT_MAX = 14.1;           // allongement total : il reste toujours plus d'un mètre de recouvrement entre plans
export const EXT_STOW = 1.53;          // sur la route, les plans sont sortis de 51 cm chacun : la nacelle repose devant la cabine
export const EL_MAX = 1.28, EL_MIN = -0.3; // rad
export const BASKET = { w: 1.66, d: 0.96, fwd: 0.62, floor: -0.28, shelf: 0.78 }; // nacelle : centre du plancher vu de l'articulation ; tablette (garde-corps levé)
export const CANNON_YAW = 1.15;        // rad : le canon tourne d'autant de chaque côté de la nacelle
const RAIL_UP = 0.48;                  // course du garde-corps haut ; la tablette est fixée dessus
const EL_T = 0.26;                     // rad : l'échelle se lève d'au moins cela avant de tourner
const JACKS = [[1, -1.8], [-1, -1.8], [1, 4.5], [-1, 4.5]]; // stabilisateurs : côté, z
const JACK_OUT = 1.0, JACK_REST = 0.34, JACK_DROP = 0.95;   // sortie des poutres, hauteur du patin replié, course du vérin
export const REACH_MAX = L0 + EXT_MAX - PIV_Z + BASKET.fwd, REACH_MIN = L0 - PIV_Z + BASKET.fwd; // m depuis l'axe, à plat

// ---------------------------------------------------------------------------------------------
// Cinématique pure
/** Angle de levage minimal : au-dessus de la cabine vers l'avant, jusqu'à EL_MIN sur les côtés et vers l'arrière. */
export function minEl(az) {
  const a = Math.abs(wrapPi(az));
  if (a <= 0.42) return 0.04;
  if (a >= 1) return EL_MIN;
  return a < 0.6 ? 0.04 - 0.19 * (a - 0.42) / 0.18 : -0.15 - 0.15 * (a - 0.6) / 0.4;
}
/** Articulation voulue (x, z depuis l'axe de la tourelle, y depuis l'axe de levage) -> rotation, levage, allongement bornés. */
export function solve(x, y, z, out) {
  const r = Math.hypot(x, z), dx = r + PIV_Z, rho = Math.hypot(dx, y), L = Math.sqrt(Math.max(0, rho * rho - JY * JY));
  out.az = r > 1e-6 ? Math.atan2(-x, -z) : 0;
  const el = Math.atan2(y, dx) - Math.atan2(JY, Math.max(1e-6, L)), e = L - L0;
  out.short = Math.max(0, e - EXT_MAX); out.close = Math.max(0, -e);
  out.el = clamp(el, minEl(out.az), EL_MAX); out.ext = clamp(e, 0, EXT_MAX);
  return out;
}
/** Position de l'articulation (même repère que solve). */
export function tip(az, el, ext, out) {
  const L = L0 + ext, c = Math.cos(el), s = Math.sin(el), f = L * c - JY * s - PIV_Z;
  out.x = -Math.sin(az) * f; out.z = -Math.cos(az) * f; out.y = L * s + JY * c;
  return out;
}
const V_JACK = 1.5, V_EL = 0.3, V_AZ = 0.75, V_EXT = 3.4; // s (sortie et pose), rad/s, rad/s, m/s : allures nominales
/** Trajet de la pose F à la pose G ({ az, el, ext, jack }) : fenêtres de temps de chaque mouvement, écrites dans M.
 *  direct : déjà dressée, d'un point à un autre sans se replier (moins d'un sixième de tour).
 *  opt { lift : levage minimal pour tourner, long : par l'autre côté, back : recul (m) avant de partir (direct), ext : allongement pendant la rotation }. */
const PLAIN = { lift: EL_T, long: false, back: 0 };
export function planMove(F, G, M, direct = false, opt = PLAIN) {
  M.az = F.az; M.el = F.el; M.ext = F.ext; M.jack = F.jack;
  M.da = wrapPi(G.az - F.az); if (opt.long) M.da -= Math.PI * 2 * (M.da >= 0 ? 1 : -1);
  const da = Math.abs(M.da), turn = da > (direct ? 1.1 : 0.25), down = G.jack < F.jack;
  M.down = down;
  // (tourner beaucoup : l'échelle d'abord levée et rentrée ; sinon droit au but)
  M.elT = direct && !turn ? Math.min(EL_MAX, F.el + (opt.back ? opt.lift : 0)) : turn ? Math.max(F.el, opt.lift) : down ? Math.max(F.el, 0) : F.jack < 1 ? Math.max(F.el, Math.min(EL_T, Math.max(0.12, G.el))) : F.el;
  M.extT = turn || down ? Math.min(F.ext, opt.ext ?? EXT_STOW) : Math.max(0, F.ext - (opt.back || 0));
  let t = 0;
  M.j0 = 0; M.j1 = down ? 0 : V_JACK * (1 - F.jack); t = M.j1;
  const d1 = Math.max(Math.abs(M.elT - F.el) / V_EL, Math.abs(M.extT - F.ext) / V_EXT);
  M.r0 = t; M.r1 = t + d1 * 1.2;
  M.a0 = M.r0 + (M.r1 - M.r0) * (F.ext > EXT_STOW + 0.5 ? 0.85 : opt.lift < 0.2 ? 0.9 : 0.6); M.a1 = M.a0 + da / V_AZ * 1.15;
  M.x0 = Math.max(M.r1, turn ? M.a0 + (M.a1 - M.a0) * 0.6 : M.a0);
  M.x1 = M.x0 + Math.abs(G.ext - M.extT) / V_EXT * 1.2;
  M.e0 = down || (G.el < M.elT && !direct) ? Math.max(M.x0, M.a1) : M.x0; // redescendre : une fois tournée seulement
  M.e1 = M.e0 + Math.abs(G.el - M.elT) / V_EL * 1.2;
  t = Math.max(M.a1, M.x1, M.e1);
  if (down) { M.j0 = t; M.j1 = t + V_JACK * F.jack; t = M.j1; }
  M.T = Math.max(0.01, t);
  return M;
}
const win = (t, a, b) => (b - a < 1e-6 ? (t >= b ? 1 : 0) : smooth((t - a) / (b - a)));
/** Pose à la fraction u (0..1) du trajet M vers G (G peut bouger un peu : le camion se tasse sur ses suspensions). */
export function poseAt(M, G, u, out) {
  const t = clamp(u, 0, 1) * M.T;
  out.jack = M.jack + (G.jack - M.jack) * win(t, M.j0, M.j1);
  const r = win(t, M.r0, M.r1), e = win(t, M.e0, M.e1), x = win(t, M.x0, M.x1), a = win(t, M.a0, M.a1);
  let el = M.el + (M.elT - M.el) * r; el += (G.el - el) * e;
  let ext = M.ext + (M.extT - M.ext) * r; ext += (G.ext - ext) * x;
  out.el = el; out.ext = ext; out.az = M.az + (M.da + wrapPi(G.az - M.az - M.da)) * a; // (M.da : le côté choisi au départ)
  return out;
}

// ---------------------------------------------------------------------------------------------
// Géométrie. Chaque pièce s'ajoute à un GeoBuilder derrière une matrice de base : les mêmes fonctions donnent les pièces
// mobiles et l'échelle repliée fusionnée.
const ALU = { color: 0xd2d6da, rough: 0.42, metal: 0.55 }, ALU2 = { color: 0xb9bfc6, rough: 0.4, metal: 0.65 };
const RED = { color: 0xc8102e, rough: 0.32, metal: 0.05 }, WHITE = { color: 0xf2f3f1, rough: 0.4, metal: 0.05 };
const DARK = { color: 0x15171a, rough: 0.75, metal: 0.1 }, STEEL = { color: 0x3a3e44, rough: 0.5, metal: 0.6 };
const CHROME = { color: 0xdde1e4, rough: 0.14, metal: 1 }, YEL = { color: 0xf2b90c, rough: 0.5, metal: 0.05 }, SEAT = { color: 0x1d2024, rough: 0.85, metal: 0 };
const TEXT = { color: 0xffffff, rough: 0.4, metal: 0 };
const _y = new THREE.Vector3(0, 1, 0), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion(), _s1 = new THREE.Vector3(1, 1, 1);

/** Outils d'ajout : boîte, tube entre deux points, cylindre d'axe x ou y, plaque extrudée. */
function kit(B, base, lod) {
  const put = (g, m, st) => { B.add(g, base ? m.premultiply(base) : m, st); g.dispose(); };
  return {
    lod,
    box: (w, h, d, x, y, z, st, rx = 0, ry = 0, rz = 0) => put(new THREE.BoxGeometry(w, h, d), mat(x, y, z, rx, ry, rz), st),
    tube(x0, y0, z0, x1, y1, z1, r, st, seg = 6, caps = false) {
      _a.set(x0, y0, z0); _b.set(x1, y1, z1).sub(_a);
      const l = _b.length(); _a.addScaledVector(_b, 0.5);
      _q.setFromUnitVectors(_y, _b.multiplyScalar(1 / l));
      put(new THREE.CylinderGeometry(r, r, l, lod ? 3 : seg, 1, !caps), new THREE.Matrix4().compose(_a, _q, _s1), st);
    },
    cyl: (r0, r1, h, seg, x, y, z, st, rx = 0, rz = 0) => put(new THREE.CylinderGeometry(r0, r1, h, lod ? Math.max(8, seg >> 1) : seg), mat(x, y, z, rx, 0, rz), st),
    /** Plaque de profil [z, y] (m), épaisse de t, centrée en x. */
    plate(pts, t, x, st) {
      const s = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
      const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false }); g.translate(0, 0, -t / 2); g.rotateY(-Math.PI / 2);
      put(g, mat(x, 0, 0), st);
    },
    quad(P, n, st, uvs) {
      const T = P.map((p) => { _a.set(p[0], p[1], p[2]); if (base) _a.applyMatrix4(base); return [_a.x, _a.y, _a.z]; });
      _b.set(n[0], n[1], n[2]); if (base) _b.transformDirection(base);
      const N = [_b.x, _b.y, _b.z], N3 = [...N, ...N, ...N];
      const cr = new THREE.Vector3(T[1][0] - T[0][0], T[1][1] - T[0][1], T[1][2] - T[0][2]).cross(new THREE.Vector3(T[2][0] - T[0][0], T[2][1] - T[0][1], T[2][2] - T[0][2]));
      const o = cr.dot(_b) >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      for (let k = 0; k < 6; k += 3) B.tri([...T[o[k]], ...T[o[k + 1]], ...T[o[k + 2]]], N3, st, uvs ? [0, 1, 2].flatMap((i) => [uvs[o[k + i] * 2], uvs[o[k + i] * 2 + 1]]) : undefined);
    },
  };
}
/** Hachures jaunes et noires (ou rouges et blanches) sur un panneau vertical : parallélogrammes à 45°, sans texture. */
function hazard(K, x0, x1, y0, y1, z, dir, a, b, n) {
  const h = y1 - y0, w = (x1 - x0) / n, sk = Math.min(h * 0.8, w);
  K.quad([[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], [0, 0, dir], a);
  for (let i = 0; i < n; i++) {
    const x = x0 + i * w, e = z + dir * 0.004;
    K.quad([[x, y0, e], [x + w * 0.5, y0, e], [Math.min(x1, x + w * 0.5 + sk), y1, e], [Math.min(x1, x + sk), y1, e]], [0, 0, dir], b);
  }
}
/** Un plan d'échelle : longerons bas, mains courantes, montants et diagonales en treillis, barreaux ronds. */
function section(B, base, i, lod, textUV) {
  const K = kit(B, base, lod), S = SEC[i], hw = S.w / 2, z0 = S.back, z1 = -S.tip, len = z0 - z1, yb = S.y + 0.035, yt = S.y + S.h - 0.022, st = i & 1 ? ALU2 : ALU;
  for (const s of [-1, 1]) {
    const x = s * (hw - 0.03);
    K.box(0.055, 0.075, len, x, yb, (z0 + z1) / 2, st);
    if (lod) K.box(0.045, 0.045, len, x, yt, (z0 + z1) / 2, st); else K.tube(x, yt, z0, x, yt, z1, 0.024, st, 7, true);
    // treillis : un montant tous les 70 cm, une diagonale entre deux, alternée
    const n = Math.max(3, Math.round(len / (lod ? 1.4 : 0.7))), d = len / n;
    for (let k = 0; k <= n; k++) {
      const z = clamp(z0 - k * d, z1 + 0.02, z0 - 0.02);
      K.box(0.03, yt - yb, 0.035, x, (yb + yt) / 2, z, st);
      if (k < n) { const up = k & 1; K.tube(x, up ? yt : yb + 0.03, z, x, up ? yb + 0.03 : yt, z - d, 0.014, st, 5); }
    }
    if (!lod) K.tube(x, (yb + yt) / 2 + 0.03, z0 - 0.02, x, (yb + yt) / 2 + 0.03, z1 + 0.02, 0.011, st, 4);
  }
  // barreaux ronds, tous les 30 cm (60 au loin), et semelles antidérapantes sombres
  const step = lod ? 0.6 : 0.3;
  for (let z = z0 - 0.12; z > z1 + 0.05; z -= step) {
    if (lod) K.box(S.w - 0.08, 0.035, 0.035, 0, yb + 0.02, z, ALU2); else K.tube(-hw + 0.04, yb + 0.02, z, hw - 0.04, yb + 0.02, z, 0.021, ALU2, 7);
  }
  // bout du plan : cadre et repère rouge et blanc
  K.box(S.w - 0.06, 0.05, 0.05, 0, yb - 0.02, z1 + 0.03, st);
  for (const s of [-1, 1]) { K.box(0.03, 0.12, 0.16, s * (hw + 0.004), yb + 0.1, z1 + 0.12, RED); K.box(0.031, 0.12, 0.08, s * (hw + 0.005), yb + 0.1, z1 + 0.24, WHITE); }
  if (i === 0) {
    // berceau : fortes joues sous les premiers mètres, traverses, contre-poids au talon
    for (const s of [-1, 1]) K.plate([[0.52, -0.1], [0.62, 0.16], [0.55, 0.3], [-0.2, 0.26], [-1.55, 0.14], [-1.55, 0.02], [-0.8, -0.1]], 0.05, s * (hw + 0.03), RED);
    for (const z of [0.3, -0.6, -1.4]) K.box(S.w + 0.08, 0.09, 0.12, 0, 0.0, z, STEEL);
    K.box(S.w - 0.1, 0.26, 0.2, 0, 0.16, 0.56, STEEL);
    // panneau POMPIERS de chaque côté
    const za = -4.35, zb = -2.05, y0 = S.y + 0.11, y1 = S.y + 0.44;
    for (const s of [-1, 1]) {
      const x = s * (hw + 0.018);
      K.box(0.02, y1 - y0 + 0.05, zb - za + 0.06, s * (hw + 0.006), (y0 + y1) / 2, (za + zb) / 2, RED);
      const u = (z) => (s > 0 ? (zb - z) / (zb - za) : (z - za) / (zb - za));
      K.quad([[x, y0, za], [x, y0, zb], [x, y1, zb], [x, y1, za]], [s, 0, 0], TEXT, [...textUV('pompiers', u(za), 0), ...textUV('pompiers', u(zb), 0), ...textUV('pompiers', u(zb), 1), ...textUV('pompiers', u(za), 1)]);
    }
  }
  if (i === 3) for (const s of [-1, 1]) K.plate([[-S.tip + 0.3, 0.16], [-S.tip + 0.25, 0.4], [-S.tip - 0.05, 0.36], [-S.tip - 0.05, 0.22]], 0.04, s * (hw - 0.02), RED); // chapes de la nacelle
}
/** Tourelle : couronne, plateau tournant, joues du berceau, pieds de vérins, poste de commande. */
function turret(B, base, lod) {
  const K = kit(B, base, lod);
  K.cyl(0.9, 0.96, 0.1, 32, 0, 0.13, 0, STEEL);
  K.cyl(0.97, 0.97, 0.03, 32, 0, 0.19, 0, { color: 0x8d949b, rough: 0.45, metal: 0.7 });
  if (!lod) for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; K.cyl(0.018, 0.018, 0.03, 6, Math.cos(a) * 0.9, 0.215, Math.sin(a) * 0.9, DARK); }
  for (const s of [-1, 1]) {
    K.plate([[-0.42, 0.2], [0.86, 0.2], [0.72, 0.86], [0.6, 1.08], [0.4, 1.08], [0.24, 0.8]], 0.07, s * 0.67, RED);
    K.cyl(0.13, 0.13, 0.05, 16, s * 0.725, PIV_Y, PIV_Z, STEEL, 0, Math.PI / 2);
    if (!lod) K.cyl(0.06, 0.06, 0.03, 10, s * 0.76, PIV_Y, PIV_Z, CHROME, 0, Math.PI / 2);
    K.box(0.24, 0.16, 0.26, s * 0.34, 0.26, CYL_Z, STEEL); // pied de vérin
  }
  K.box(1.3, 0.34, 0.5, 0, 0.36, 0.5, RED);              // coffre hydraulique entre les joues
  if (!lod) for (let y = 0.27; y < 0.5; y += 0.055) K.box(0.8, 0.02, 0.01, 0, y, 0.755, DARK);
  // poste de commande, à gauche : console, siège, garde-corps
  K.box(0.56, 0.05, 1.12, -0.97, 0.2, 0.06, STEEL);
  K.box(0.44, 0.09, 0.42, -0.96, 0.5, 0.26, SEAT); K.box(0.42, 0.48, 0.09, -0.96, 0.78, 0.5, SEAT, -0.14); K.box(0.12, 0.24, 0.12, -0.96, 0.34, 0.28, STEEL);
  K.box(0.46, 0.42, 0.16, -0.96, 0.44, -0.36, WHITE); K.box(0.48, 0.05, 0.3, -0.96, 0.69, -0.3, DARK, 0.45);
  if (!lod) {
    K.box(0.18, 0.012, 0.13, -0.96, 0.722, -0.31, { color: 0x2c86a8, rough: 0.15, metal: 0.1 }, 0.45);
    for (const x of [-1.13, -0.79]) { K.tube(x, 0.68, -0.25, x, 0.8, -0.22, 0.012, STEEL, 5); K.cyl(0.026, 0.026, 0.04, 8, x, 0.815, -0.217, DARK); }
    K.tube(-1.23, 0.22, 0.58, -1.23, 0.72, 0.58, 0.018, YEL); K.tube(-1.23, 0.72, 0.58, -1.23, 0.72, -0.1, 0.018, YEL); K.tube(-1.23, 0.72, -0.1, -1.23, 0.22, -0.1, 0.018, YEL);
  }
}
// Vérins de levage : pied (tourelle) et tête (flèche)
const CYL_Y = 0.2, CYL_Z = -0.8, CYL_B = 0.74, CYL_BY = -0.02;
const cylBarrel = (B, base, lod) => { const K = kit(B, base, lod); for (const s of [-1, 1]) { K.cyl(0.09, 0.09, 0.78, 14, s * 0.34, 0.39, 0, RED); K.cyl(0.1, 0.1, 0.06, 14, s * 0.34, 0.77, 0, STEEL); } };
const cylRod = (B, base, lod) => { const K = kit(B, base, lod); for (const s of [-1, 1]) { K.cyl(0.05, 0.05, 1.12, 12, s * 0.34, -0.56, 0, CHROME); K.cyl(0.07, 0.07, 0.14, 10, s * 0.34, 0, 0, STEEL, 0, Math.PI / 2); } };
/** Angle (autour de x) et longueur des vérins pour un levage el, dans le repère de la tourelle. */
export function liftCylinder(el, out) {
  const c = Math.cos(el), s = Math.sin(el), y = PIV_Y + CYL_BY * c + CYL_B * s, z = PIV_Z + CYL_BY * s - CYL_B * c;
  const dy = y - CYL_Y, dz = z - CYL_Z;
  out.len = Math.hypot(dy, dz); out.rx = Math.atan2(dz, dy); out.y = y; out.z = z;
  return out;
}
/** Nacelle : plancher, panneaux bas, tablette avant (le chat s'y pose), canon à eau, attaches. Origine : l'articulation. */
function basket(B, base, lod) {
  const K = kit(B, base, lod), { w, d, fwd, floor } = BASKET, hw = w / 2, zf = -fwd - d / 2, zb = -fwd + d / 2, y0 = floor, yA = y0 + 0.44;
  K.box(w, 0.05, d, 0, y0 - 0.025, -fwd, STEEL);
  K.box(w, 0.1, 0.03, 0, y0 + 0.02, zf - 0.005, STEEL); K.box(0.03, 0.1, d, hw, y0 + 0.02, -fwd, STEEL); K.box(0.03, 0.1, d, -hw, y0 + 0.02, -fwd, STEEL);
  // panneaux : rouge et blanc à l'avant, rouges sur les flancs
  for (const dir of [-1, 1]) hazard(K, -hw, hw, y0 + 0.07, yA, zf - 0.012 * (dir < 0 ? 1 : -1), dir, WHITE, RED, lod ? 4 : 7);
  for (const s of [-1, 1]) { K.box(0.025, yA - y0 - 0.06, d, s * (hw + 0.004), (yA + y0) / 2 + 0.03, -fwd, RED); if (!lod) K.box(0.03, 0.05, d - 0.1, s * (hw + 0.006), yA - 0.09, -fwd, WHITE); }
  for (const s of [-1, 1]) K.box(0.5, yA - y0 - 0.06, 0.025, s * (hw - 0.25), (yA + y0) / 2 + 0.03, zb, RED);
  // montants d'angle et lisse basse (la lisse haute, mobile, coulisse dedans : voir rails)
  for (const s of [-1, 1]) for (const z of [zf + 0.02, zb - 0.02]) K.box(0.05, 0.6, 0.05, s * (hw - 0.02), y0 + 0.3, z, ALU);
  for (const s of [-1, 1]) K.tube(s * (hw - 0.02), y0 + 0.58, zf + 0.02, s * (hw - 0.02), y0 + 0.58, zb - 0.02, 0.02, ALU);
  K.tube(-hw + 0.02, y0 + 0.58, zf + 0.02, hw - 0.02, y0 + 0.58, zf + 0.02, 0.02, ALU);
  // tuyau du canon à eau (le canon est au-dessus de la lisse : voir cannon), à gauche
  K.tube(CANNON.x, y0 + 0.03, zf + 0.09, CANNON.x, y0 + 0.56, zf + 0.09, 0.04, DARK, 8, true);
  // attaches vers la chape du 4e plan
  for (const s of [-1, 1]) { K.box(0.05, 0.16, 0.18, s * 0.36, 0, -0.07, STEEL); K.cyl(0.05, 0.05, 0.06, 10, s * 0.36, 0, 0, CHROME, 0, Math.PI / 2); }
  K.box(0.9, 0.12, 0.05, 0, -0.06, zb + 0.03, STEEL);
}
const CANNON = { x: -0.42, y: 0.11, z: -0.05, tip: 0.72, side: -Math.PI / 2 }; // pivot du canon : devant le pompier, au-dessus de la lisse ; longueur ; couché le long de la lisse sur la route (rad)
/** Canon à eau orientable. Origine : son pivot ; il vise vers −z. Fourche, fût rouge, buse chromée, poignées tenues par le pompier. */
function cannon(B, base, lod) {
  const K = kit(B, base, lod);
  for (const s of [-1, 1]) K.box(0.025, 0.13, 0.09, s * 0.085, 0.05, 0, STEEL);
  K.cyl(0.066, 0.066, 0.44, 14, 0, 0.07, -0.14, RED, Math.PI / 2);
  K.cyl(0.076, 0.076, 0.05, 14, 0, 0.07, -0.30, DARK, Math.PI / 2); K.cyl(0.072, 0.072, 0.03, 14, 0, 0.07, 0.07, CHROME, Math.PI / 2);
  K.cyl(0.055, 0.04, 0.26, 14, 0, 0.07, -0.49, CHROME, Math.PI / 2); K.cyl(0.05, 0.05, 0.045, 14, 0, 0.07, -0.66, RED, Math.PI / 2);
  K.tube(0, 0.07, 0.08, 0, 0.07, 0.16, 0.02, STEEL, 7); K.tube(-0.2, 0.07, 0.16, 0.2, 0.07, 0.16, 0.014, STEEL, 7, true);
  for (const s of [-1, 1]) K.tube(s * 0.1, 0.07, 0.16, s * 0.21, 0.07, 0.16, 0.021, DARK, 8, true);
}
const SHELF = { x: 0.3, w: 0.74, d: 0.42 };
/** Garde-corps haut de la nacelle : coulisse de 48 cm hors des montants quand elle travaille. */
function rails(B, base, lod) {
  const K = kit(B, base, lod), { w, d, fwd, floor } = BASKET, hw = w / 2 - 0.02, zf = -fwd - d / 2 + 0.02, zb = -fwd + d / 2 - 0.02, y = floor + 0.6;
  for (const s of [-1, 1]) {
    for (const z of [zf, zb]) K.tube(s * hw, y - 0.5, z, s * hw, y, z, 0.017, ALU2);
    K.tube(s * hw, y, zf, s * hw, y, zb, 0.022, YEL, 7); K.tube(s * hw, y - 0.23, zf, s * hw, y - 0.23, zb, 0.014, ALU2);
    K.tube(s * hw, y, zb, s * 0.32, y, zb, 0.022, YEL, 7);
  }
  K.tube(-hw, y, zf, hw, y, zf, 0.022, YEL, 7); K.tube(-hw, y - 0.23, zf, hw, y - 0.23, zf, 0.014, ALU2);
  // pied du canon sur la lisse, et le haut de son tuyau
  K.box(0.2, 0.05, 0.13, CANNON.x, y + 0.02, zf + CANNON.z / 2, STEEL); K.cyl(0.05, 0.06, 0.08, 10, CANNON.x, y + CANNON.y - 0.05, zf + CANNON.z, STEEL);
  K.tube(CANNON.x, y - 0.54, zf + 0.07, CANNON.x, y - 0.03, zf + 0.05, 0.036, DARK, 8, true);
  // tablette avant, à droite (le chat s'y pose) : elle monte avec le garde-corps ; tapis antidérapant et deux équerres
  const ys = floor + BASKET.shelf - RAIL_UP, x = SHELF.x, zs = zf + 0.03 + SHELF.d / 2;
  K.box(SHELF.w, 0.03, SHELF.d, x, ys - 0.025, zs, ALU2); K.box(SHELF.w - 0.05, 0.012, SHELF.d - 0.05, x, ys - 0.006, zs, DARK);
  for (const s of [-1, 1]) K.tube(x + s * (SHELF.w / 2 - 0.05), ys - 0.03, zs + SHELF.d / 2 - 0.05, x + s * (SHELF.w / 2 - 0.05), ys - 0.24, zf, 0.012, STEEL, 5);
}
/** Stabilisateur côté droit (miroir par rotation d'un demi-tour) : poutre et fourreau ; pied et patin à part. */
function jackBeam(B, base, lod) {
  const K = kit(B, base, lod);
  K.box(1.12, 0.15, 0.17, 0.64, 0.74, 0, STEEL);
  K.box(0.17, 0.56, 0.2, 1.172, 0.72, 0, YEL);
  for (let i = 0; i < 3; i++) K.box(0.176, 0.07, 0.206, 1.172, 0.54 + i * 0.17, 0, DARK);
  if (!lod) K.cyl(0.05, 0.05, 0.04, 10, 1.172, 1.02, 0, STEEL);
}
function jackFoot(B, base, lod) {
  const K = kit(B, base, lod);
  K.cyl(0.05, 0.05, 1.0, 10, 0, 0.54, 0, CHROME);
  K.cyl(0.08, 0.1, 0.05, 10, 0, 0.07, 0, STEEL);
  K.box(0.28, 0.045, 0.3, 0, 0.0225, 0, DARK);
}

// ---------------------------------------------------------------------------------------------
// Cache des géométries (une fois par niveau de détail)
const CANNON_Z = -BASKET.fwd - BASKET.d / 2 + 0.02 + CANNON.z;
const ATTR = ['uv', 'color', 'pbr'], noText = () => [0.03, 0.97];
const cache = { stow: [null, null], parts: [null, null] };
const _cy = { len: 0, rx: 0, y: 0, z: 0 };
/** Échelle repliée, en une seule géométrie, dans le repère du camion. */
export function stowedGeometry(lod, textUV = noText) {
  const k = lod ? 1 : 0;
  if (cache.stow[k]) return cache.stow[k];
  const B = new GeoBuilder(), T = mat(0, DECK_Y, TURRET_Z), Bm = T.clone().multiply(mat(0, PIV_Y, PIV_Z));
  turret(B, T, lod);
  for (let i = 0; i < 4; i++) section(B, Bm.clone().multiply(mat(0, 0, -EXT_STOW * i / 3)), i, lod, textUV);
  const J = Bm.clone().multiply(mat(0, JY, -(L0 + EXT_STOW)));
  basket(B, J, lod); rails(B, J, lod); cannon(B, J.clone().multiply(mat(CANNON.x, BASKET.floor + 0.6 + CANNON.y, CANNON_Z, 0, CANNON.side)), lod);
  liftCylinder(0, _cy);
  cylBarrel(B, T.clone().multiply(mat(0, CYL_Y, CYL_Z, _cy.rx)), lod); cylRod(B, T.clone().multiply(mat(0, _cy.y, _cy.z, _cy.rx)), lod);
  for (const [s, z] of JACKS) { const M = mat(0, 0, z, 0, s > 0 ? 0 : Math.PI); jackBeam(B, M, lod); jackFoot(B, M.clone().multiply(mat(1.172, JACK_REST, 0)), lod); }
  return (cache.stow[k] = B.build(ATTR));
}
function partGeometries(lod, textUV) {
  const k = lod ? 1 : 0;
  if (cache.parts[k]) return cache.parts[k];
  const mk = (fn, ...a) => { const B = new GeoBuilder(); fn(B, null, ...a); return B.build(ATTR); };
  return (cache.parts[k] = {
    turret: mk(turret, lod), sec: [0, 1, 2, 3].map((i) => mk(section, i, lod, textUV)), basket: mk(basket, lod), rails: mk(rails, lod), cannon: mk(cannon, lod),
    barrel: mk(cylBarrel, lod), rod: mk(cylRod, lod), beam: mk(jackBeam, lod), foot: mk(jackFoot, lod),
  });
}

// ---------------------------------------------------------------------------------------------
/**
 * Échelle d'un camion. chassis : groupe du modèle ; material : matériau « divers » partagé ; opts { textUV }.
 * bind({ heightAt, blocked, crew }) (vehicles/index.js) : sol sous les patins, obstacles, pompier de la nacelle.
 */
export function createAerial(chassis, material, opts = {}) {
  const textUV = opts.textUV || noText;
  const stowed = new THREE.Mesh(stowedGeometry(false, textUV), material);
  stowed.name = 'echelle:repliee'; stowed.castShadow = stowed.receiveShadow = true;
  chassis.add(stowed);
  let lod = false, art = null, env = null, active = false, crew = null, crewK = 0, guard = null, mode = '', auto = null, fresh = true, warmed = false, shade = null;
  const cur = { az: 0, el: 0, ext: EXT_STOW, jack: 0 }, goal = { az: 0, el: 0, ext: EXT_STOW, jack: 0 }, move = {}, last = { x: 0, y: 0, z: 0 };
  const sol = { az: 0, el: 0, ext: 0, short: 0, close: 0 }, res = { ok: false, short: 0, close: 0, gap: 0 };
  const jacks = JACKS.map(() => ({ out: JACK_OUT, drop: JACK_REST }));
  const inv = new THREE.Matrix4(), M4 = new THREE.Matrix4(), v = new THREE.Vector3(), o = new THREE.Vector3(), q = new THREE.Quaternion(), qw = new THREE.Quaternion(), q2 = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
  const cy = { len: 0, rx: 0, y: 0, z: 0 }, pt = { x: 0, y: 0, z: 0 };

  // canon : direction voulue (monde), pose courante, recul (ressort amorti : le fût recule, la flèche plie, la nacelle tremble)
  const gun = { fold: false, on: false, thrust: 0, dx: 0, dy: 0, dz: -1, yaw: 0, pitch: 0, r: 0, rv: 0, t: 0 }, gripL = { x: 0, y: 0, z: 0 }, gripR = { x: 0, y: 0, z: 0 };
  function build() {
    if (art) return;
    const G = partGeometries(lod, textUV), mk = (g, parent) => { const m = new THREE.Mesh(g, material); m.castShadow = m.receiveShadow = true; parent.add(m); return m; };
    const root = new THREE.Group(); root.name = 'echelle';
    const tur = new THREE.Group(); tur.position.set(0, DECK_Y, TURRET_Z); root.add(tur);
    const boom = new THREE.Group(); boom.position.set(0, PIV_Y, PIV_Z); tur.add(boom);
    const nac = new THREE.Group(); boom.add(nac);
    art = { root, tur, boom, nac, turret: mk(G.turret, tur), sec: G.sec.map((g) => mk(g, boom)), basket: mk(G.basket, nac), rails: mk(G.rails, nac), cannon: mk(G.cannon, nac), barrel: mk(G.barrel, tur), rod: mk(G.rod, tur) };
    for (const [k, g] of [['beam', G.beam], ['foot', G.foot]]) { const m = art[k] = new THREE.InstancedMesh(g, material, 4); m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; root.add(m); }
    art.cannon.rotation.order = 'YXZ';
  }
  function setGeo() {
    stowed.geometry = stowedGeometry(lod, textUV);
    if (!art) return;
    const G = partGeometries(lod, textUV);
    for (const k of ['turret', 'basket', 'rails', 'cannon', 'barrel', 'rod', 'beam', 'foot']) art[k].geometry = G[k];
    for (let i = 0; i < 4; i++) art.sec[i].geometry = G.sec[i];
  }
  function show(on) {
    if (on === active) return;
    active = on;
    if (shade) { shade.removeFromParent(); shade.dispose(); shade = null; }
    if (on) { build(); chassis.add(art.root); plantJacks(); } else { art.root.removeFromParent(); if (crew) { crew.pose = 'rail'; crew.gripL = crew.gripR = null; } crewK = 0; // (le pompier reste monté dans la nacelle rangée, hors de la scène : rien à refaire à la sortie suivante)
      mode = ''; auto = null; gun.on = gun.fold = false; gun.thrust = gun.r = gun.rv = gun.yaw = 0; }
    stowed.visible = !on;
  }
  /** Sortie possible et sol sous chaque patin (une fois par sortie, camion à l'arrêt). */
  function plantJacks() {
    chassis.updateWorldMatrix(true, false);
    inv.copy(chassis.matrixWorld).invert();
    for (let i = 0; i < 4; i++) {
      const [s, z] = JACKS[i], j = jacks[i];
      j.out = JACK_OUT; j.drop = JACK_REST;
      if (env?.blocked) while (j.out > 0.15 && env.blocked(v.set(s * (1.17 + j.out), 0.3, z).applyMatrix4(chassis.matrixWorld))) j.out -= 0.2;
      j.out = Math.max(0.15, j.out);
      if (env?.heightAt) {
        v.set(s * (1.17 + j.out), 0, z).applyMatrix4(chassis.matrixWorld);
        const h = env.heightAt(v.x, v.z, v.y + 0.4); // (bordure ou chaussée : le patin se pose dessus)
        if (Number.isFinite(h)) { v.y = h; v.applyMatrix4(inv); j.drop = clamp(JACK_REST - v.y, 0.02, JACK_DROP); }
      }
    }
  }
  function mountCrew() {
    if (crew || !env?.crew) return;
    try { crew = env.crew(); } catch (err) { console.warn('[véhicules] pompier de la nacelle', err); }
    if (!crew) { crew = { group: null, update() {}, dispose() {} }; return; }
    crew.group.position.set(-0.42, BASKET.floor, -BASKET.fwd - BASKET.d / 2 + 0.42); // (la lisse à 40 cm devant lui : firefighter.js RAIL)
    crew.low = 1; crew.update(0.001); crew.group.rotation.set(0, 0, 0);
    art.nac.add(crew.group);
  }
  function dropCrew() { if (!crew) return; try { crew.dispose(); } catch { /* déjà retiré */ } crew = null; }

  /** Cible monde (plancher de la nacelle) -> pose voulue : deux passes, la nacelle reste horizontale même camion en pente. */
  function toGoal(t, out) {
    chassis.updateWorldMatrix(true, false);
    inv.copy(chassis.matrixWorld).invert(); qw.setFromRotationMatrix(chassis.matrixWorld); q2.copy(qw).invert();
    v.set(t.x, t.y, t.z).applyMatrix4(inv);
    const cx = v.x, cy0 = v.y - DECK_Y - PIV_Y, cz = v.z - TURRET_Z;
    let az = Math.atan2(-cx, -cz);
    for (let i = 0; i < 3; i++) {
      o.set(0, 0, -1).applyAxisAngle(up, az).applyQuaternion(qw); o.y = 0; o.normalize().multiplyScalar(BASKET.fwd); o.y = BASKET.floor; // écart monde articulation -> plancher
      o.applyQuaternion(q2);
      solve(cx - o.x, cy0 - o.y, cz - o.z, out);
      az = out.az;
    }
    return out;
  }
  /** Pose les pièces selon cur. */
  function apply() {
    const A = art, P = cur;
    const shake = gun.r * (Math.sin(gun.t * 43) + Math.sin(gun.t * 61 + 1)) * 0.0006;
    A.tur.rotation.y = P.az; A.boom.rotation.x = P.el - gun.r * 0.007 + shake;
    for (let i = 1; i < 4; i++) A.sec[i].position.z = -P.ext * i / 3;
    A.nac.position.set(0, JY, -(L0 + P.ext));
    // nacelle : à plat pour le monde ; repliée, elle suit le camion (fondu pendant la sortie des stabilisateurs)
    qw.setFromRotationMatrix(chassis.matrixWorld);
    o.set(0, 0, -1).applyAxisAngle(up, P.az).applyQuaternion(qw);
    q2.setFromAxisAngle(up, Math.atan2(-o.x, -o.z));                                     // orientation monde voulue
    q.copy(qw).multiply(M4Q(P.az, P.el)).invert().multiply(q2);
    e.set(-P.el, 0, 0); q2.setFromEuler(e);
    A.nac.quaternion.copy(q2).slerp(q, smooth(P.jack));
    A.rails.position.y = RAIL_UP * smooth(P.jack * 1.6);
    A.cannon.position.set(CANNON.x, BASKET.floor + 0.6 + CANNON.y + A.rails.position.y, CANNON_Z + gun.r * 0.05);
    const un = smooth(P.jack * 1.6);
    A.cannon.rotation.set(gun.fold ? -0.4 * un : gun.pitch, CANNON.side * (1 - un) + (gun.fold ? 1.2 * un : gun.yaw), 0);
    liftCylinder(P.el, cy);
    A.barrel.position.set(0, CYL_Y, CYL_Z); A.barrel.rotation.x = cy.rx; A.rod.position.set(0, cy.y, cy.z); A.rod.rotation.x = cy.rx;
    // stabilisateurs : la poutre sort (première moitié), le vérin descend (seconde)
    const so = smooth(P.jack / 0.55), sd = smooth((P.jack - 0.5) / 0.5);
    for (let i = 0; i < 4; i++) {
      const [s, z] = JACKS[i], j = jacks[i];
      q.setFromAxisAngle(up, s > 0 ? 0 : Math.PI);
      A.beam.setMatrixAt(i, M4.compose(v.set(s * j.out * so, 0, z), q, one));
      A.foot.setMatrixAt(i, M4.compose(v.set(s * (1.172 + j.out * so), JACK_REST - j.drop * sd, z), q, one));
    }
    A.beam.instanceMatrix.needsUpdate = A.foot.instanceMatrix.needsUpdate = true;
    A.root.updateMatrixWorld(true);
  }
  /** Canon et recul, une image ; le pompier garde les mains sur les poignées. */
  function stepGun(dt) {
    let yaw = 0, pitch = 0.12;
    if (gun.on) { q.setFromRotationMatrix(art.nac.matrixWorld).invert(); o.set(gun.dx, gun.dy, gun.dz).applyQuaternion(q); yaw = clamp(Math.atan2(-o.x, -o.z), -CANNON_YAW, CANNON_YAW); pitch = clamp(Math.atan2(o.y, Math.hypot(o.x, o.z)), -0.7, 1.15); }
    const s = 1 - Math.exp(-dt * 5); gun.yaw += (yaw - gun.yaw) * s; gun.pitch += (pitch - gun.pitch) * s; gun.t += dt;
    gun.rv += ((gun.thrust - gun.r) * 90 - gun.rv * 9) * dt; gun.r += gun.rv * dt;
    if (!crew?.group || crew.pose !== 'cannon') { if (crew?.group) crew.group.rotation.y *= 1 - s; return; }
    const turn = gun.yaw * 0.7, cy1 = Math.cos(turn), sy1 = Math.sin(turn);
    crew.group.rotation.y = turn; crew.lean = gun.r;
    for (const [g, x] of GRIPS) { // poignées, vues du pompier
      const G1 = g ? gripR : gripL;
      v.set(x, 0.07, 0.16).applyEuler(art.cannon.rotation).add(art.cannon.position).sub(crew.group.position);
      G1.x = v.x * cy1 - v.z * sy1; G1.y = v.y; G1.z = v.x * sy1 + v.z * cy1;
    }
    crew.gripL = gripL; crew.gripR = gripR;
  }
  const GRIPS = [[0, -0.16], [1, 0.16]];
  const _qa = new THREE.Quaternion(), _qe = new THREE.Quaternion(), _x = new THREE.Vector3(1, 0, 0);
  const M4Q = (az, el) => _qa.setFromAxisAngle(up, az).multiply(_qe.setFromAxisAngle(_x, el));

  // ---- choix du trajet : le même départ et la même arrivée, plusieurs façons (levage, côté, recul) ; on garde celle qui touche le moins
  const WAYS = [PLAIN, { lift: 0.12, long: false, back: 0 }, { lift: 0.5, long: false, back: 0 }, { lift: 0.8, long: false, back: 0 }, { lift: 0.26, long: true, back: 0 }, { lift: 0.5, long: true, back: 0 }, { lift: 0.8, long: true, back: 0 },
    { lift: 0.8, long: false, back: 0, ext: 0 }, { lift: 1.1, long: false, back: 0, ext: 0 }, { lift: 0.8, long: true, back: 0, ext: 0 }, { lift: 1.1, long: true, back: 0, ext: 0 }]; // (rue étroite : dressée et rentrée à fond)
  const NEAR = [PLAIN, { lift: 0, long: false, back: 1.2 }, { lift: 0.12, long: false, back: 1.2 }, { lift: 0, long: false, back: 2.4 }, { lift: 0.3, long: false, back: 1.2 }];
  const tryM = {}, tryP = {}, fromG = { az: 0, el: 0, ext: 0, jack: 1 }, toG = { az: 0, el: 0, ext: 0, jack: 1 }, w0 = new THREE.Vector3(), w1 = new THREE.Vector3(), w2 = new THREE.Vector3(), w3 = new THREE.Vector3();
  const plan = { cost: 0, T: 0, way: PLAIN };
  /** Nacelle (articulation w1, centre w2, avant w3) d'une pose, en monde ; w0 : axe de levage. */
  function place(P) {
    tip(P.az, P.el, P.ext, pt);
    w1.set(pt.x, pt.y + DECK_Y + PIV_Y, pt.z + TURRET_Z).applyMatrix4(chassis.matrixWorld);
    w3.set(-Math.sin(P.az), 0, -Math.cos(P.az)).transformDirection(chassis.matrixWorld); w3.y = 0; w3.normalize();
    w2.copy(w1).addScaledVector(w3, BASKET.fwd); w2.y += BASKET.floor;
  }
  function wayCost(F, G, M, max, high) {
    w0.set(0, DECK_Y + PIV_Y, TURRET_Z).applyMatrix4(chassis.matrixWorld);
    place(F); let top = w2.y; place(G); top = Math.max(top, w2.y) + 0.6;
    let c = 0;
    const N = 24;
    for (let i = 1; i <= N && c < max; i++) { // (dès qu'il est plus cher que le meilleur, inutile d'aller au bout)
      poseAt(M, G, i / N, tryP);
      if (tryP.jack < 0.99) continue;
      place(tryP);
      c += Math.max(0, w2.y - top) * high;
      if (env?.hit) {
        if (env.hit(w2.x, w2.y + 0.4, w2.z, 1)) c += 9; if (env.hit(w2.x, w2.y + 1.5, w2.z, 0.7)) c += 5;
        for (let f = 0.3; f < 0.97; f += 0.07) if (env.hit(w0.x + (w1.x - w0.x) * f, w0.y + (w1.y - w0.y) * f, w0.z + (w1.z - w0.z) * f, 0.45)) c += 2.5;
      }
      if (guard) c += guard(w2.x, w2.y, w2.z, Math.atan2(-w3.x, -w3.z), w0);
    }
    return c;
  }
  /** Meilleur trajet F -> G (rend plan). */
  function choose(F, G, direct) {
    const turn = Math.abs(wrapPi(G.az - F.az)), L = direct && turn <= 1.1 ? NEAR : WAYS;
    plan.cost = Infinity; plan.way = PLAIN;
    let best = 1e9;
    for (const w of L) {
      if (L === WAYS && turn <= 0.25 && (w.long || w.lift > 0.3)) continue;
      planMove(F, G, tryM, direct, w);
      const c = wayCost(F, G, tryM, best, direct ? 1.6 : 0.5), s = c + (tryM.T) * 0.12;
      if (s < best) { best = s; plan.cost = c; plan.way = w; plan.T = tryM.T; }
      if (c < 0.05 && L === WAYS) break; // (rien touché, du plus simple au plus long)
    }
    return plan;
  }

  const api = {
    /** Pénalité de l'appelant sur une position de nacelle, pendant qu'on choisit un trajet (rescue.js). */
    set guard(f) { guard = f; },
    /** Trajet jusqu'à t, depuis la pose courante ou depuis la cible `from` : { cost, T }. */
    plan(t, from, direct = false) {
      if (from) { toGoal(from, fromG); fromG.jack = 1; } toGoal(t, toG); toG.jack = 1;
      return choose(from ? fromG : cur, toG, direct);
    },
    /** Sortie (tout ou partie) : à avancer par aim, stow ou release. */
    get active() { return active; },
    get pose() { return cur; },
    /** Trajet en cours : durée nominale (s). */
    get seconds() { return move.T || 0; },
    get releasing() { return !!auto; },
    /** Phase du mouvement en cours, pour l'affichage : 'jacks' | 'raise' | 'turn' | 'reach' | 'there'. */
    phase(k) { const t = k * (move.T || 0); return k >= 1 ? 'there' : t < move.j1 && !move.down ? 'jacks' : t < move.a0 ? 'raise' : t < move.x0 ? 'turn' : 'reach'; },
    bind(x) { env = x; },
    /** Prépare la sortie à l'avance (missions, course des secours) : pièces, pompier, et leurs programmes compilés en arrière-plan. */
    prepare(ctx) {
      const r = ctx?.renderer;
      if (warmed || active) return;
      warmed = true; build(); mountCrew();
      if (!r?.compileAsync || !ctx.camera) return;
      // compileAsync ignore les ombres : un patin d'un millimètre, sous la caisse, fait naître leur programme avant l'action
      shade = new THREE.InstancedMesh(art.foot.geometry, material, 1); shade.setMatrixAt(0, new THREE.Matrix4()); shade.scale.setScalar(1e-3); shade.position.y = 0.5; shade.castShadow = true; shade.frustumCulled = false; chassis.add(shade);
      const was = r.getRenderTarget(), post = ctx.env?.post;
      try { r.setRenderTarget(post ? post.composer.renderTarget2 : null); r.compileAsync(art.root, ctx.camera, ctx.scene).catch(() => {}); } finally { r.setRenderTarget(was); }
    },
    /** La cible est-elle à portée ? gap : écart qui resterait entre la nacelle et la cible (m). */
    check(t) {
      toGoal(t, sol);
      const C = tip(sol.az, sol.el, sol.ext, pt);
      v.set(t.x, t.y, t.z).applyMatrix4(inv);
      res.short = sol.short; res.close = sol.close;
      // (o : dernier écart articulation -> plancher calculé par toGoal, repère du camion)
      res.gap = Math.hypot(C.x + o.x - v.x, C.y + o.y + DECK_Y + PIV_Y - v.y, C.z + o.z + TURRET_Z - v.z);
      res.ok = res.gap < 0.12;
      return res;
    },
    /** Point libre pour l'articulation (sonde) : rayon de l'axe de la tourelle à la cible, à plat (m). */
    range(t) { chassis.updateWorldMatrix(true, false); v.set(0, DECK_Y, TURRET_Z).applyMatrix4(chassis.matrixWorld); return Math.hypot(t.x - v.x, t.z - v.z); },
    turretAt(out) { chassis.updateWorldMatrix(true, false); v.set(0, DECK_Y + PIV_Y, TURRET_Z).applyMatrix4(chassis.matrixWorld); out.x = v.x; out.y = v.y; out.z = v.z; return out; },
    aim(t, k, direct = false) {
      show(true); auto = null;
      toGoal(t, sol);
      goal.az = sol.az; goal.el = sol.el; goal.ext = sol.ext; goal.jack = 1;
      if (mode !== 'aim' || Math.abs(t.x - last.x) + Math.abs(t.y - last.y) + Math.abs(t.z - last.z) > 0.05) {
        mode = 'aim'; last.x = t.x; last.y = t.y; last.z = t.z;
        planMove(cur, goal, move, direct, choose(cur, goal, direct).way);
      }
      poseAt(move, goal, k, cur);
      mountCrew();
      apply();
      return k >= 1;
    },
    stow(k) {
      if (!active) return true;
      if (mode !== 'stow') { mode = 'stow'; goal.az = 0; goal.el = 0; goal.ext = EXT_STOW; goal.jack = 0; chassis.updateWorldMatrix(true, false); planMove(cur, goal, move, false, choose(cur, goal, false).way); }
      chassis.updateWorldMatrix(true, false);
      poseAt(move, goal, k, cur);
      if (k >= 1) { cur.az = 0; cur.el = 0; cur.ext = EXT_STOW; cur.jack = 0; show(false); return true; }
      apply();
      return false;
    },
    /** Rangement automatique (update) après `delay` s ; fast : le camion repart. */
    release(fast = false, delay = 0) {
      if (!active) return;
      if (auto) { if (fast && !auto.fast) { auto.fast = true; auto.wait = 0; } return; }
      auto = { fast, wait: delay, k: 0 };
    },
    update(dt) {
      if (!active) return;
      if (auto) {
        if (auto.wait > 0) auto.wait -= dt;
        else { auto.k = Math.min(1, auto.k + dt * (auto.fast ? 3.2 : 1.45) / Math.max(0.5, mode === 'stow' ? move.T : 6)); if (mode !== 'stow') auto.k = 0; if (api.stow(auto.k)) return; }
      }
      // le pompier se relève derrière les panneaux de la nacelle, et s'y accroupit avant le retour sur la route
      if (crew?.group) {
        crewK = clamp(crewK + dt * (cur.jack > 0.45 && !(mode === 'stow' && cur.jack < 0.95) ? 1.3 : -1.6), 0, 1);
        crew.low = 1 - smooth(crewK); // (accroupi pour de vrai : firefighter.js)
        stepGun(dt);
        crew.update(dt);
      } else stepGun(dt);
    },
    /** Pompier de la nacelle (createFirefighter) ou null. */
    get crew() { return crew; },
    basket(out) { return at(0, BASKET.floor, -BASKET.fwd, out); },
    /** Dessus de la tablette avant : place du chat, qui regarde dehors, un peu tourné vers le pompier. */
    perch(out) { at(0.22, BASKET.floor + BASKET.shelf, -BASKET.fwd - BASKET.d / 2 + 0.27, out); out.yaw += 0.5; return out; },
    /** Sortie du canon à eau (monde). */
    nozzle(out) {
      if (!active) return at(CANNON.x + CANNON.tip, BASKET.floor + 0.67 + CANNON.y, CANNON_Z, out);
      art.cannon.updateWorldMatrix(true, false); v.set(0, 0.07, -CANNON.tip).applyMatrix4(art.cannon.matrixWorld); out.x = v.x; out.y = v.y; out.z = v.z;
      return out;
    },
    /** Pointe le canon dans la direction (dx, dy, dz) du monde ; thrust 0..1 : l'eau sort, il recule. aimCannon(null) : au repos. */
    aimCannon(dx, dy = 0, dz = 0, thrust = 0) { gun.on = dx !== null; gun.thrust = gun.on ? thrust : 0; if (gun.on) { gun.dx = dx; gun.dy = dy; gun.dz = dz; } },
    /** Vrai : le canon se tourne vers le bas, à gauche (chat : sur la tablette de droite, il ne doit pas être caché). À dire avant de déployer ; oublié une fois rangée. */
    set foldCannon(on) { gun.fold = on; },
    get recoil() { return gun.r; },
    setLOD(on) { if (on === lod) return; lod = on; setGeo(); },
    mesh: stowed,
    get root() { return art?.root || null; },
    dispose() { dropCrew(); shade?.dispose(); if (art) { art.beam.dispose(); art.foot.dispose(); } },
  };
  function at(x, y, z, out) {
    if (!active) { // repliée : devant la cabine
      chassis.updateWorldMatrix(true, false);
      v.set(x, DECK_Y + PIV_Y + JY + y, TURRET_Z + PIV_Z - L0 - EXT_STOW + z).applyMatrix4(chassis.matrixWorld); o.set(0, 0, -1).transformDirection(chassis.matrixWorld);
    } else { v.set(x, y, z).applyMatrix4(art.nac.matrixWorld); o.set(0, 0, -1).transformDirection(art.nac.matrixWorld); }
    out.x = v.x; out.y = v.y; out.z = v.z; out.yaw = Math.atan2(-o.x, -o.z);
    return out;
  }
  return api;
}
