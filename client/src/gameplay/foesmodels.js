// Allure des adversaires du Bureau des Bruits perdus : accessoires des voleurs, Cornet volant, Métronomes, boules, caisses.
//
// Tout ce qui se répète est instancié : createFoeVisuals(ctx, max) -> { put(couche, matrice, r, g, b), flush(), robot(grand), dispose() }.
// Une image : put() autant de fois qu'il faut, puis flush() une fois. Une couche vide ne coûte aucun appel de rendu.
// Les accessoires des personnages sont modelés dans le REPÈRE DE REPOS du squelette de référence (1,78 m, pieds à y = 0, face
// vers −Z) : matrice d'instance = os.matrixWorld × inverse de repos (voir foes.js, boneMat).
// Code des couleurs, le même pour tous : VERT CITRON lumineux = bocal à bruits, là où il faut viser ; ORANGE vif = danger.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BONE } from '../player/body.js';

export const JAR = { x: 0, y: 1.27, z: 0.25, r: 0.2 }; // bocal du dos, repère de repos (centre et rayon du point faible)
export const ROBOT = { height: 1.86, bodyR: 0.42, core: { y: 0.98, z: -0.36, r: 0.27 }, back: { y: 1.0, z: 0.36, r: 0.2 }, hinge: { y: 0.6, z: -0.33 }, horn: { x: 0.46, y: 1.2, z: -0.34 }, head: { y: 1.7, z: -0.17 } };
/** Loups de carnaval : une couleur vive et claire, un liseré qui la détache. Jamais de noir : lisible et drôle sur toutes les peaux. */
export const MASKS = { sourdine: { fill: 0xb98cff, trim: 0xfff2d6 }, pantoufle: { fill: 0xffd23f, trim: 0xe8383d } };
const PAL = {
  violet: 0xa45cff, violetD: 0x6a35c9, cream: 0xfff2d6, white: 0xffffff, ink: 0x15131c, brass: 0xf2b134, brassD: 0xb9791c, red: 0xe8383d, pink: 0xff7fb4, pinkD: 0xe0559a,
  mint: 0x38c9b0, wood: 0xa8512a, woodD: 0x6b2d17, leather: 0x5b3420, steel: 0xc9ced8, sky: 0x9fd4ff, coral: 0xff6b52,
};
const _c = new THREE.Color(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _d = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);

/** Pose et peint une géométrie : color = hex ou fn(x, y, z) -> hex (après pose) ; k multiplie la couleur (lumière propre). */
function part(geo, color, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, k = 1 } = {}) {
  _e.set(rx, ry, rz); geo.applyMatrix4(_m.compose(_p.set(x, y, z), _q.setFromEuler(_e), _s.set(sx, sy, sz)));
  const pos = geo.attributes.position, a = new Float32Array(pos.count * 3), fn = typeof color === 'function' ? color : null;
  if (!fn) _c.set(color);
  for (let i = 0; i < pos.count; i++) { if (fn) _c.set(fn(pos.getX(i), pos.getY(i), pos.getZ(i))); a[i * 3] = _c.r * k; a[i * 3 + 1] = _c.g * k; a[i * 3 + 2] = _c.b * k; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  if (geo.attributes.uv) geo.deleteAttribute('uv');
  return geo.index ? geo.toNonIndexed() : geo;
}
const merge = (list) => { const g = mergeGeometries(list); for (const x of list) x.dispose(); g.computeBoundingSphere(); return g; };
const ball = (r, color, o, n = 12) => part(new THREE.SphereGeometry(r, n, Math.max(6, Math.round(n * 0.7))), color, o);
const box = (w, h, d, color, o) => part(new THREE.BoxGeometry(w, h, d), color, o);
/** Révolution autour de Z : profil [[rayon, z]…], z croissant = vers l'arrière. */
const turnZ = (prof, color, o, n = 18) => { const g = new THREE.LatheGeometry(prof.map(([r, z]) => new THREE.Vector2(Math.max(r, 1e-4), -z)), n); g.rotateX(-Math.PI / 2); return part(g, color, o); };
const turnY = (prof, color, o, n = 18) => part(new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(Math.max(r, 1e-4), y)), n), color, o);
function rod(ax, ay, az, bx, by, bz, r, color, n = 8, k = 1) {
  _d.set(bx - ax, by - ay, bz - az); const l = _d.length(), g = new THREE.CapsuleGeometry(r, l, 2, n);
  g.applyMatrix4(_m.compose(_p.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q.setFromUnitVectors(UP, _d.divideScalar(l)), _s.set(1, 1, 1)));
  return part(g, color, { k });
}

// ------------------------------------------------------------------------------------------------ voleurs
/** Loup de carnaval, plaqué sur le visage : le liseré dépasse tout autour, deux pointes relevées sur les tempes. */
function mask({ fill, trim }, lo) {
  const P = [], n = lo ? 12 : 22, band = (h, k, c) => part(new THREE.SphereGeometry(1, n, 5, Math.PI * 1.02, Math.PI * 0.96, Math.PI * (0.51 - h), Math.PI * 2 * h), c, { y: 1.672, z: -0.004, sx: 0.0815 * k, sy: 0.115, sz: 0.112 * k });
  P.push(band(0.118, 1, trim), band(0.09, 1.022, fill));
  for (const s of [-1, 1]) { P.push(ball(1, trim, { x: s * 0.074, y: 1.712, z: -0.052, sx: 0.011, sy: 0.034, sz: 0.026, rz: -s * 0.35, rx: 0.5 }, 8)); P.push(ball(1, fill, { x: s * 0.076, y: 1.709, z: -0.054, sx: 0.012, sy: 0.024, sz: 0.018, rz: -s * 0.35, rx: 0.5 }, 8)); }
  return merge(P);
}
/** Sourdine : cache-oreilles énormes en moumoute, arceau, pompon au sommet. */
function headSourdine(lo) {
  const n = lo ? 10 : 18, P = [mask(MASKS.sourdine, lo)];
  for (const s of [-1, 1]) {
    P.push(part(new THREE.TorusGeometry(0.068, 0.043, lo ? 6 : 10, n), PAL.violet, { x: s * 0.118, y: 1.668, z: 0.008, ry: Math.PI / 2 }));
    P.push(ball(0.062, PAL.cream, { x: s * 0.142, y: 1.668, z: 0.008, sx: 0.5 }, n));
  }
  P.push(part(new THREE.TorusGeometry(0.128, 0.015, 6, lo ? 10 : 20, Math.PI), PAL.violetD, { y: 1.69, z: 0.012 }));
  P.push(ball(0.046, PAL.cream, { y: 1.842, z: 0.012 }, n));
  return merge(P);
}
/** Pantoufle : long bonnet de nuit à rayures qui retombe sur le côté, avec son pompon. */
function headPantoufle(lo) {
  const P = [mask(MASKS.pantoufle, lo)], n = lo ? 10 : 18, rings = lo ? 8 : 24;
  // le bonnet suit une courbe : du crâne vers le haut, puis il bascule à droite et derrière
  const at = (t, o) => { o.x = 0.36 * t * t; o.y = 1.715 + 0.31 * Math.sin(Math.PI * 0.62 * t) - 0.16 * t * t * t; o.z = 0.012 + 0.09 * t * t; return o; };
  const A = {}, B = {};
  // un seul tube : deux rayures voisines partagent leur bord, rien ne s'ouvre dans la courbe
  const pos = new Float32Array(rings * n * 18), nor = new Float32Array(pos.length), col = new Float32Array(pos.length), R = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings, r = 0.108 * Math.pow(1 - t, 0.75) + 0.014; at(Math.max(0, t - 0.02), A); at(Math.min(1, t + 0.02), B); _q.setFromUnitVectors(UP, _d.set(B.x - A.x, B.y - A.y, B.z - A.z).normalize()); at(t, A);
    for (let j = 0; j <= n; j++) { const a = (j / n) * Math.PI * 2; _p.set(Math.sin(a), 0, Math.cos(a)).applyQuaternion(_q); R.push([A.x + _p.x * r, A.y + _p.y * r, A.z + _p.z * r, _p.x, _p.y, _p.z]); }
  }
  let k = 0; const w = n + 1;
  for (let i = 0; i < rings; i++) { _c.set(Math.floor(i / (rings / 8)) % 2 ? PAL.cream : PAL.red);
    for (let j = 0; j < n; j++) for (const v of [i * w + j, i * w + j + 1, (i + 1) * w + j, i * w + j + 1, (i + 1) * w + j + 1, (i + 1) * w + j]) { const q = R[v]; for (let c = 0; c < 3; c++) { pos[k + c] = q[c]; nor[k + c] = q[c + 3]; } col[k] = _c.r; col[k + 1] = _c.g; col[k + 2] = _c.b; k += 3; } }
  const cap = new THREE.BufferGeometry(); cap.setAttribute('position', new THREE.BufferAttribute(pos, 3)); cap.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); cap.setAttribute('color', new THREE.BufferAttribute(col, 3)); P.push(cap);
  P.push(part(new THREE.TorusGeometry(0.099, 0.037, lo ? 6 : 10, lo ? 12 : 26), PAL.cream, { y: 1.732, z: 0.012, rx: Math.PI / 2 })); // gros bourrelet de fourrure
  at(1, A); P.push(ball(0.058, PAL.cream, { x: A.x, y: A.y - 0.03, z: A.z }, n));
  return merge(P);
}
/** Deux grands yeux de dessin animé, centrés sur l'origine, regard vers −Z : l'échelle en Y les ouvre ou les ferme. */
function eyes(lo) {
  const P = [], n = lo ? 8 : 14;
  for (const s of [-1, 1]) { P.push(ball(1, PAL.white, { x: s * 0.036, sx: 0.027, sy: 0.027, sz: 0.013 }, n)); P.push(ball(1, PAL.ink, { x: s * 0.0325, y: 0, z: -0.0082, sx: 0.0148, sy: 0.0172, sz: 0.0075 }, n)); }
  return merge(P);
}
const STRAP = [[0.085, 1.4, 0.15], [0.096, 1.478, 0.085], [0.1, 1.496, 0.015], [0.104, 1.462, -0.058], [0.11, 1.4, -0.099], [0.116, 1.3, -0.107], [0.13, 1.2, -0.098], [0.158, 1.14, -0.055], [0.166, 1.125, 0.02], [0.135, 1.125, 0.09], [0.09, 1.13, 0.14]]; // relevé sur le corps du personnage (hoodie et pull)
/** Bocal à bruits porté sur le dos : socle, couvercle, arceaux, bretelles (la partie lumineuse est à part). */
function pack(lo) {
  const { y, z } = JAR, P = [], n = lo ? 10 : 20;
  P.push(turnY([[0, -0.03], [0.118, -0.03], [0.126, -0.012], [0.122, 0.016], [0, 0.018]], PAL.brassD, { y: y - 0.155, z }, n));
  P.push(turnY([[0, -0.018], [0.122, -0.016], [0.126, 0.012], [0.112, 0.032], [0.05, 0.04], [0.04, 0.065], [0, 0.07]], PAL.brass, { y: y + 0.15, z }, n));
  for (let i = 0; i < 4; i++) { const a = Math.PI / 4 + (i * Math.PI) / 2; P.push(rod(Math.cos(a) * 0.114, y - 0.14, z + Math.sin(a) * 0.114, Math.cos(a) * 0.114, y + 0.14, z + Math.sin(a) * 0.114, 0.0085, PAL.brassD, 5)); }
  P.push(box(0.2, 0.27, 0.05, PAL.leather, { y, z: z - 0.115 }));
  // bretelles posées sur le buste : par-dessus l'épaule, le long de la poitrine, sous le bras, jusqu'au socle
  for (const s of [-1, 1]) P.push(part(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(STRAP.map(([x, h, d]) => new THREE.Vector3(x * s, h, d))), lo ? 12 : 28, 0.0145, lo ? 4 : 7), PAL.leather));
  return merge(P);
}
/** Klaxon à poire qui tire des bouchons d'oreille : pavillon devant (−Z), poire rouge derrière, prise à l'origine. */
function horn(lo) {
  const n = lo ? 10 : 22, P = [];
  P.push(turnZ([[0.14, -0.44], [0.142, -0.43], [0.106, -0.37], [0.066, -0.29], [0.042, -0.19], [0.032, -0.06], [0.03, 0.08], [0.036, 0.1], [0, 0.1]], (x, y, z) => (z > 0.02 ? PAL.brassD : PAL.brass), {}, n));
  P.push(turnZ([[0.132, -0.436], [0.094, -0.37], [0.05, -0.28], [0, -0.24]], PAL.violetD, {}, n)); // intérieur
  P.push(part(new THREE.TorusGeometry(0.14, 0.011, 6, n), PAL.brass, { z: -0.436 }));
  P.push(ball(0.075, PAL.red, { z: 0.165, sz: 1.2 }, n));
  P.push(part(new THREE.TorusGeometry(0.036, 0.013, 6, lo ? 8 : 14), PAL.brass, { z: 0.09 }));
  P.push(box(0.03, 0.09, 0.05, PAL.leather, { y: -0.045 }));
  return merge(P);
}
/** Oreiller (coup de coussin) : tenu par un bout, il part vers −Z. */
function pillow(lo) {
  const g = new THREE.BoxGeometry(0.36, 0.15, 0.56, lo ? 4 : 8, lo ? 2 : 3, lo ? 5 : 10), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) / 0.18, z = p.getZ(i) / 0.28, e = Math.max(0.1, (1 - x * x) * (1 - z * z)), k = Math.pow(e, 0.42), pin = 1 - 0.09 * (1 - Math.abs(x * z)); // ventre rond, coins pointus
    p.setXYZ(i, p.getX(i) * pin, p.getY(i) * k * 1.35, p.getZ(i) * pin);
  }
  g.deleteAttribute('normal'); g.computeVertexNormals();
  return part(g, (x) => (Math.abs(((x + 0.5) * 12) % 1 - 0.5) > 0.32 ? PAL.sky : PAL.white), { z: -0.3 });
}
/** Chausse un personnage de chaussons-lapins ; rend la fonction qui les retire. */
export function wearSlippers(ch) {
  const geo = slipper(false), mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), m = ch.mesh, L = [];
  for (const [b, s] of [[BONE.FTL, -1], [BONE.FTR, 1]]) {
    const o = new THREE.Mesh(geo, mat); o.name = 'agent:chausson'; o.castShadow = true; o.matrixAutoUpdate = false;
    o.matrix.multiplyMatrices(m.skeleton.boneInverses[b], m.bindMatrix).multiply(new THREE.Matrix4().makeTranslation(s * 0.09, 0, 0)).scale(new THREE.Vector3(1.12, 1.08, 1.08));
    ch.bones[b].add(o); L.push(o);
  }
  return () => { for (const o of L) o.removeFromParent(); geo.dispose(); mat.dispose(); };
}
/** Chausson-lapin, pour un pied centré en x = 0. */
function slipper(lo) {
  const n = lo ? 8 : 14, P = [ball(1, PAL.pink, { y: 0.055, z: -0.065, sx: 0.085, sy: 0.07, sz: 0.17 }, n), ball(1, PAL.pinkD, { y: 0.012, z: -0.06, sx: 0.09, sy: 0.02, sz: 0.175 }, n)];
  P.push(part(new THREE.TorusGeometry(0.058, 0.026, 6, n), PAL.cream, { y: 0.1, z: 0.012, rx: Math.PI / 2 }));
  for (const s of [-1, 1]) { P.push(ball(1, PAL.pink, { x: s * 0.036, y: 0.158, z: -0.115, sx: 0.021, sy: 0.062, sz: 0.012, rz: -s * 0.28, rx: -0.2 }, n)); P.push(ball(0.0115, PAL.ink, { x: s * 0.032, y: 0.088, z: -0.198 }, 6)); }
  P.push(ball(0.015, PAL.red, { y: 0.066, z: -0.232 }, 6));
  return merge(P);
}
/** Drapeau blanc du dernier voleur : une chaussette au bout d'un bâton. */
function flag() {
  return merge([rod(0, -0.12, 0, 0, 0.42, 0, 0.011, PAL.leather, 6), box(0.012, 0.2, 0.1, PAL.white, { y: 0.31, z: 0.058 }), box(0.012, 0.085, 0.2, PAL.white, { y: 0.225, z: 0.11 }), box(0.014, 0.03, 0.102, PAL.red, { y: 0.375, z: 0.058 })]);
}
/** Tache de peinture sur le masque. */
function blot(lo) {
  const P = [], n = lo ? 7 : 12;
  for (const [x, y, r] of [[0, 1.668, 0.05], [0.04, 1.69, 0.034], [-0.043, 1.678, 0.036], [0.02, 1.632, 0.032], [-0.028, 1.625, 0.024], [0.005, 1.715, 0.03]]) P.push(ball(r, PAL.white, { x, y, z: -0.1 + Math.abs(x) * 0.45, sz: 0.42 }, n));
  P.push(rod(-0.026, 1.62, -0.108, -0.026, 1.585, -0.108, 0.0085, PAL.white, 6), rod(0.03, 1.625, -0.108, 0.03, 1.555, -0.112, 0.01, PAL.white, 6));
  return merge(P);
}

// ------------------------------------------------------------------------------------------------ Cornet
/** Cornet à pistons volant : pavillon vers l'avant, ventre rond, trois pistons, queue en tire-bouchon. */
function cornet(lo) {
  const n = lo ? 12 : 24, P = [];
  P.push(turnZ([[0.29, -0.5], [0.292, -0.485], [0.2, -0.4], [0.115, -0.29], [0.07, -0.16], [0.058, 0]], PAL.brass, {}, n));
  P.push(turnZ([[0.275, -0.492], [0.18, -0.4], [0.09, -0.28], [0, -0.22]], PAL.coral, {}, n));
  P.push(part(new THREE.TorusGeometry(0.29, 0.02, 6, n), PAL.cream, { z: -0.492 }));
  P.push(ball(0.185, PAL.violet, { z: 0.09, sz: 1.2 }, n));
  P.push(ball(0.13, PAL.cream, { y: -0.075, z: 0.07, sz: 1.2 }, n));
  for (let i = 0; i < 3; i++) { P.push(rod(0, 0.14, 0.01 + i * 0.085, 0, 0.225, 0.01 + i * 0.085, 0.024, PAL.brassD, 7)); P.push(ball(0.032, PAL.cream, { y: 0.255, z: 0.01 + i * 0.085, sy: 0.6 }, 8)); }
  let a = null; for (let i = 0; i <= 8; i++) { const t = i / 8, b = [Math.sin(t * 9) * 0.055, 0.02 + Math.cos(t * 9) * 0.055 - 0.05, 0.28 + t * 0.24]; if (a) P.push(rod(...a, ...b, 0.017 * (1 - t * 0.5), PAL.brass, 5)); a = b; }
  return merge(P);
}
/** Aile droite faite d'une page de partition : portée noire, notes. Attache à l'origine, s'étend vers +X. */
function wing() {
  const P = [], W = 0.52, D = 0.3;
  for (let k = 0; k < 3; k++) { // trois plumes de papier
    const g = new THREE.PlaneGeometry(W * (1 - k * 0.16), D * 0.42, 4, 1); g.rotateX(-Math.PI / 2);
    P.push(part(g, PAL.cream, { x: (W * (1 - k * 0.16)) / 2, y: -0.004 * k, z: -0.09 + k * 0.105, ry: -0.12 - k * 0.2 }));
    for (let i = 0; i < 3; i++) P.push(box(W * (0.92 - k * 0.16), 0.004, 0.0055, PAL.ink, { x: (W * (1 - k * 0.16)) / 2, y: 0.0025 - 0.004 * k, z: -0.09 + k * 0.105 + (i - 1) * 0.03, ry: -0.12 - k * 0.2 }));
  }
  P.push(ball(0.02, PAL.ink, { x: 0.2, z: -0.08, sy: 0.3 }, 6), ball(0.02, PAL.ink, { x: 0.33, z: 0.05, sy: 0.3 }, 6));
  return merge(P);
}

// ------------------------------------------------------------------------------------------------ Métronomes (échelle 1 : 1,86 m)
const BY0 = 0.38, BY1 = 1.52, HW0 = 0.43, HW1 = 0.2, DK = 0.78; // corps : bas, haut, demi-largeurs, profondeur relative
const TILT = Math.atan(((HW0 - HW1) * DK) / (BY1 - BY0)); // pente de la façade
const faceZ = (y) => -DK * (HW0 + ((HW1 - HW0) * (y - BY0)) / (BY1 - BY0));
function prism(hw0, hw1, y0, y1, dk, color, o) {
  const g = new THREE.CylinderGeometry(hw1 * Math.SQRT2, hw0 * Math.SQRT2, y1 - y0, 4, 1).toNonIndexed(); g.rotateY(Math.PI / 4); g.scale(1, 1, dk); g.computeVertexNormals();
  return part(g, color, { y: (y0 + y1) / 2, ...o });
}
function robotBody(grand, diva) {
  const P = [], R = ROBOT, wood = diva ? 0x8a1650 : grand ? 0x5a1f4a : PAL.wood, woodD = diva ? 0x4d0b2e : grand ? 0x34102e : PAL.woodD;
  P.push(prism(HW0, HW1, BY0, BY1, DK, wood), prism(HW0 + 0.05, HW0 + 0.035, BY0 - 0.07, BY0 + 0.05, DK * 0.98, woodD), prism(HW1 + 0.045, HW1 + 0.03, BY1 - 0.03, BY1 + 0.05, DK * 1.02, PAL.brass));
  for (const s of [-1, 1]) for (const q of [-1, 1]) P.push(rod(s * HW0, BY0 + 0.04, q * HW0 * DK, s * HW1, BY1 - 0.03, q * HW1 * DK, 0.02, PAL.brass, 6)); // arêtes de laiton
  // cavité sombre derrière le volet
  { const g = new THREE.PlaneGeometry(1, 1); const pos = g.attributes.position; const y0 = 0.62, y1 = 1.38; for (let i = 0; i < 4; i++) { const y = pos.getY(i) > 0 ? y1 : y0, w = (HW0 + ((HW1 - HW0) * (y - BY0)) / (BY1 - BY0)) * 0.76; pos.setXYZ(i, (pos.getX(i) > 0 ? -1 : 1) * w, y, faceZ(y) - 0.006); } g.computeVertexNormals(); P.push(part(g, 0x180a14)); }
  // tête : cloche de laiton, bouton, sourcils
  P.push(turnY([[0.235, 0], [0.25, 0.02], [0.222, 0.05], [0.205, 0.16], [0.15, 0.25], [0.06, 0.295], [0, 0.3]], PAL.brass, { y: BY1 + 0.04 }, 24));
  if (!grand) P.push(ball(0.04, PAL.red, { y: BY1 + 0.36 }, 12), rod(0, BY1 + 0.32, 0, 0, BY1 + 0.35, 0, 0.014, PAL.brassD, 6));
  else if (diva) { // rouge à lèvres, grands cils, pendants d'oreilles et boa de plumes (sa perruque est à part : elle saute)
    const z = -0.262, y = BY1 + 0.085;
    for (const s of [-1, 1]) P.push(ball(1, 0xe3123f, { x: s * 0.045, y: y + 0.014, z, sx: 0.058, sy: 0.03, sz: 0.03, rz: s * -0.25 }, 12), ball(0.03, PAL.brass, { x: s * 0.245, y: BY1 + 0.05, z: -0.05 }, 10), ball(0.045, 0x35d6c8, { x: s * 0.25, y: BY1 - 0.02, z: -0.05 }, 12));
    P.push(ball(1, 0xc20d34, { y: y - 0.018, z: z + 0.002, sx: 0.078, sy: 0.034, sz: 0.03 }, 14));
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) { const a = s * (0.25 + i * 0.32); P.push(rod(s * 0.083 + Math.sin(a) * 0.05, BY1 + 0.225 + Math.cos(a) * 0.05, -0.215, s * 0.083 + Math.sin(a) * 0.105, BY1 + 0.225 + Math.cos(a) * 0.1, -0.235, 0.008, PAL.ink, 5)); }
    let q = 7; const rnd = () => ((q = (q * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 30; i++) { const a = (i / 30) * Math.PI * 2, r = 0.27 + 0.03 * rnd(); P.push(part(new THREE.IcosahedronGeometry(0.075 + 0.03 * rnd(), 0), i % 3 ? 0xff7ac0 : 0xffc2e2, { x: Math.sin(a) * r, y: BY1 - 0.05 + 0.03 * rnd(), z: Math.cos(a) * r * 0.95, rx: rnd() * 3, ry: rnd() * 3 })); }
    for (const s of [-1, 1]) for (let i = 0; i < 7; i++) P.push(part(new THREE.IcosahedronGeometry(0.066 + 0.025 * rnd(), 0), i % 3 ? 0xff7ac0 : 0xffc2e2, { x: s * (0.27 + 0.022 * i), y: BY1 - 0.1 - i * 0.085, z: faceZ(BY1 - 0.1 - i * 0.085) + 0.02, rx: rnd() * 3, ry: rnd() * 3 })); // les deux pans pendent de chaque côté du cadran
  } else { // moustache et nœud papillon du patron (son gibus est à part : il saute)
    for (const s of [-1, 1]) { let a = null; for (let i = 0; i <= 6; i++) { const t = i / 6, b = [s * (0.015 + t * 0.24), BY1 + 0.075 - 0.05 * Math.sin(t * 3) + 0.09 * t * t * t, -0.245 + 0.1 * t * t]; if (a) P.push(rod(...a, ...b, 0.036 * (1 - t * 0.75) + 0.006, PAL.ink, 7)); a = b; } }
    P.push(ball(0.05, PAL.red, { y: BY1 - 0.045, z: faceZ(BY1) - 0.05, sx: 0.8 }, 10)); for (const s of [-1, 1]) P.push(part(new THREE.ConeGeometry(0.075, 0.17, 8), PAL.red, { x: s * 0.1, y: BY1 - 0.045, z: faceZ(BY1) - 0.045, rz: s * Math.PI / 2, sz: 0.5 }));
  }
  // deux pavillons latéraux : c'est par là qu'il tire
  for (const s of [-1, 1]) P.push(turnZ([[0.125, -0.17], [0.127, -0.16], [0.075, -0.08], [0.042, 0.02], [0.034, 0.16]], PAL.brass, { x: s * R.horn.x, y: R.horn.y, z: -0.16 }, 16), turnZ([[0.115, -0.165], [0.05, -0.07], [0, -0.05]], PAL.coral, { x: s * R.horn.x, y: R.horn.y, z: -0.16 }, 16), rod(s * 0.24, R.horn.y - 0.03, 0.02, s * R.horn.x, R.horn.y, 0, 0.03, PAL.brassD, 7));
  // clé de remontoir dans le dos
  P.push(rod(0, 0.7, -faceZ(0.7), 0, 0.7, -faceZ(0.7) + 0.11, 0.022, PAL.brass, 7)); for (const s of [-1, 1]) P.push(part(new THREE.TorusGeometry(0.062, 0.018, 6, 14), PAL.brass, { x: s * 0.07, y: 0.7, z: -faceZ(0.7) + 0.13 }));
  return merge(P);
}
/** Gibus du patron, posé à l'origine. */
const robotHat = () => merge([turnY([[0.3, 0], [0.3, 0.025], [0.185, 0.03], [0.17, 0.1], [0.19, 0.4], [0, 0.41]], PAL.ink, {}, 24), turnY([[0.188, 0.045], [0.184, 0.105]], PAL.red, {}, 24)]);
/** Perruque de la Diva, posée à l'origine : choucroute rose, anglaises et étoile d'or. */
function robotWig() {
  const P = [], A = 0xff4f9a, B = 0xff86bd;
  P.push(ball(1, A, { y: 0.03, z: 0.03, sx: 0.29, sy: 0.17, sz: 0.27 }, 18));
  for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; P.push(ball(0.085, i % 2 ? B : A, { x: Math.sin(a) * 0.2, y: 0.13, z: 0.03 + Math.cos(a) * 0.18 }, 10)); }
  P.push(ball(1, B, { y: 0.27, z: 0.03, sx: 0.19, sy: 0.17, sz: 0.18 }, 14), ball(0.115, A, { y: 0.46, z: 0.03 }, 12), ball(0.06, B, { y: 0.58, z: 0.03 }, 10));
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) P.push(ball(0.062 - i * 0.007, i % 2 ? B : A, { x: s * (0.285 + 0.01 * i), y: -0.02 - i * 0.085, z: -0.02 + (i % 2) * 0.03 }, 9));
  for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; P.push(part(new THREE.ConeGeometry(0.022, 0.085, 4), 0xffd23f, { x: 0.12 + Math.sin(a) * 0.035, y: 0.25 + Math.cos(a) * 0.035, z: -0.155, rz: -a, sz: 0.5 })); }
  return merge(P);
}
/** Volet de façade (cadran gradué), dans le repère de sa charnière basse. */
function robotHatch() {
  const P = [], H = 0.8, w0 = 0.31, w1 = 0.165;
  const shape = new THREE.Shape([new THREE.Vector2(-w0, 0), new THREE.Vector2(w0, 0), new THREE.Vector2(w1, H), new THREE.Vector2(-w1, H)]);
  P.push(part(new THREE.ExtrudeGeometry(shape, { depth: 0.03, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 1 }), PAL.cream, { z: -0.035 }));
  for (let i = 0; i < 9; i++) { const y = 0.09 + i * 0.078, w = i % 2 ? 0.07 : 0.12; P.push(box(w, 0.011, 0.004, i === 4 ? PAL.red : PAL.ink, { x: -(w0 + ((w1 - w0) * y) / H) + 0.05 + w / 2, y, z: -0.046 }), box(w, 0.011, 0.004, i === 4 ? PAL.red : PAL.ink, { x: (w0 + ((w1 - w0) * y) / H) - 0.05 - w / 2, y, z: -0.046 })); }
  P.push(rod(-w0, 0, -0.02, w0, 0, -0.02, 0.018, PAL.brass, 7));
  return merge(P);
}
/** Balancier, pivot à l'origine. */
const pendulum = () => merge([rod(0, 0, 0, 0, 0.98, 0, 0.013, PAL.steel, 7), ball(0.035, PAL.brass, {}, 10), part(new THREE.CylinderGeometry(0.052, 0.082, 0.13, 4, 1).toNonIndexed(), PAL.red, { y: 0.66, ry: Math.PI / 4, sz: 0.6 }), ball(0.018, PAL.brass, { y: 1.0 }, 8)]);
/** Jambe courte et grosse chaussure, hanche à l'origine. */
const robotLeg = (grand) => merge([rod(0, 0, 0, 0, -0.2, 0, 0.062, PAL.steel, 10), part(new THREE.TorusGeometry(0.066, 0.02, 6, 12), PAL.brass, { y: -0.12, rx: Math.PI / 2 }), ball(1, grand ? PAL.ink : PAL.red, { y: -0.29, z: -0.07, sx: 0.125, sy: 0.085, sz: 0.2 }, 14), ball(1, PAL.cream, { y: -0.35, z: -0.07, sx: 0.13, sy: 0.03, sz: 0.205 }, 12)]);
/** Cœur lumineux (grand bocal de façade). */
const robotCore = () => merge([part(new THREE.CapsuleGeometry(0.115, 0.2, 5, 16), 0xffffff, {})]);

// ------------------------------------------------------------------------------------------------ projectiles et signes
/** Bouchon d'oreille géant, pointe vers −Z. */
const plug = (n) => turnZ([[0, -0.19], [0.055, -0.175], [0.088, -0.12], [0.1, -0.02], [0.105, 0.05], [0.14, 0.1], [0.145, 0.13], [0.1, 0.145], [0, 0.145]], (x, y, z) => (z > 0.07 ? 0xff9a45 : 0xf4551a), {}, n);
/** Traînée : cône dont la couleur s'éteint vers +Z (mélange additif). */
function trail() {
  const g = new THREE.CylinderGeometry(0.02, 0.12, 1.5, 9, 3, true); g.rotateX(Math.PI / 2); g.translate(0, 0, 0.75);
  const p = g.attributes.position, a = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const k = Math.max(0, 1 - p.getZ(i) / 1.5) ** 2; a[i * 3] = 1.0 * k; a[i * 3 + 1] = 0.32 * k; a[i * 3 + 2] = 0.05 * k; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv');
  return g;
}
/** « ! » en volume, pointe en bas à l'origine, lisible de tous les côtés. */
const bang = () => merge([turnY([[0, 0.17], [0.045, 0.18], [0.085, 0.42], [0.075, 0.47], [0, 0.49]], PAL.white, {}, 12), ball(0.052, PAL.white, { y: 0.07 }, 10)]);

function dotTexture(inner, outer, ring) {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  r.addColorStop(0, `rgba(255,255,255,${inner})`); r.addColorStop(ring ? 0.72 : 0.45, `rgba(255,255,255,${ring ? inner : inner * 0.6})`); if (ring) r.addColorStop(0.9, `rgba(255,255,255,${outer})`); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// ------------------------------------------------------------------------------------------------ couches instanciées
export function createFoeVisuals(ctx, max = 12) {
  const lo = ctx.quality === 'low', hi = ctx.quality === 'high', n = lo ? 10 : 16;
  const lit = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.46, metalness: 0.03, side: THREE.DoubleSide });
  const fluff = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
  const glow = new THREE.MeshBasicMaterial({ vertexColors: true });
  const jarMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const add = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
  const shadowTex = dotTexture(0.62, 0, false);
  const shadow = new THREE.MeshBasicMaterial({ color: 0x0a0c14, map: shadowTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const bubble = new THREE.MeshStandardMaterial({ color: 0xd8f4ff, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.42, depthWrite: false });
  const plane = new THREE.PlaneGeometry(1, 1); plane.rotateX(-Math.PI / 2);
  const mats = [lit, fluff, glow, jarMat, add, shadow, bubble], layers = {}, list = [];
  const root = new THREE.Group(); root.name = 'adversaires'; ctx.scene.add(root);
  /** cap : nombre d'instances ; tint : couleur par instance. */
  const layer = (name, geo, mat, cap, { tint = false, order = 0, cast = false } = {}) => {
    const m = new THREE.InstancedMesh(geo, mat, cap); m.name = 'adversaires:' + name; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false; m.castShadow = cast && hi; m.receiveShadow = false; m.renderOrder = order; m.count = 0; m.visible = false;
    if (tint) { m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3); m.instanceColor.setUsage(THREE.DynamicDrawUsage); }
    root.add(m); layers[name] = m; list.push(m);
    m.userData.n = 0;
  };
  layer('headS', headSourdine(lo), fluff, max, { cast: true }); layer('headP', headPantoufle(lo), fluff, max, { cast: true }); layer('eyes', eyes(lo), lit, max * 2);
  layer('pack', pack(lo), lit, max, { cast: true }); layer('jar', part(new THREE.CapsuleGeometry(0.094, 0.15, 5, n), 0xffffff, {}), jarMat, max, { tint: true });
  layer('horn', horn(lo), lit, max); layer('pillow', pillow(lo), fluff, max); layer('slipper', slipper(lo), fluff, max * 2); layer('flag', flag(), fluff, 2); layer('blot', blot(lo), lit, max * 2, { tint: true });
  layer('cornet', cornet(lo), lit, max, { cast: true }); layer('wing', wing(), fluff, max * 2);
  layer('plug', plug(n), glow, 40, { tint: true }); layer('bang', bang(), jarMat, max, { tint: true }); layer('charge', new THREE.SphereGeometry(1, n, 8), jarMat, max * 2, { tint: true });
  layer('shadow', plane, shadow, max * 2, { order: 1 }); layer('trail', trail(), add, 40, { order: 24 }); layer('bubble', new THREE.SphereGeometry(1, n, 10), bubble, max, { order: 25 });

  const geos = {}; // pièces des Métronomes, créées au premier besoin
  const robots = [];
  return {
    root, layers, lo,
    put(name, m, r, g, b) {
      const L = layers[name], i = L.userData.n;
      if (i >= L.instanceMatrix.count) return;
      m.toArray(L.instanceMatrix.array, i * 16);
      if (L.instanceColor && r !== undefined) { const c = L.instanceColor.array; c[i * 3] = r; c[i * 3 + 1] = g; c[i * 3 + 2] = b; }
      L.userData.n = i + 1;
    },
    flush() {
      for (let i = 0; i < list.length; i++) {
        const L = list[i], k = L.userData.n;
        if (k || L.count) { L.instanceMatrix.needsUpdate = true; if (L.instanceColor) L.instanceColor.needsUpdate = true; }
        L.count = k; L.visible = k > 0; L.userData.n = 0;
      }
    },
    /** Métronome articulé : { group, tilt (bassin), hatch, pend, legs[2], core, hat (patron) }. */
    robot(grand, diva) {
      const k = diva ? 'D' : grand ? 'G' : 'S', cast = ctx.quality !== 'low';
      geos['body' + k] ||= robotBody(grand, diva); geos['leg' + k] ||= robotLeg(grand); geos.hatch ||= robotHatch(); geos.pend ||= pendulum(); geos.core ||= robotCore();
      const mk = (g, m, c = cast) => { const o = new THREE.Mesh(g, m); o.castShadow = c; o.receiveShadow = false; return o; };
      const group = new THREE.Group(), tilt = new THREE.Group(), coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff }); group.name = 'adversaires:metronome';
      tilt.position.y = 0.36; group.add(tilt);
      const inner = new THREE.Group(); inner.position.y = -0.36; tilt.add(inner);
      inner.add(mk(geos['body' + k], lit));
      const hatch = mk(geos.hatch, lit, false); hatch.position.set(0, 0.59, faceZ(0.59) - 0.004); inner.add(hatch);
      const pend = mk(geos.pend, lit, false); pend.position.set(0, 0.62, faceZ(0.62) - 0.075); inner.add(pend);
      const core = mk(geos.core, coreMat, false); core.position.set(0, ROBOT.core.y, faceZ(ROBOT.core.y) - 0.02); inner.add(core);
      const legs = [-1, 1].map((s) => { const l = mk(geos['leg' + k], lit, false); l.position.set(s * 0.19, 0.38, 0); group.add(l); return l; });
      let hat = null; if (grand) { const hk = diva ? 'wig' : 'hat'; geos[hk] ||= diva ? robotWig() : robotHat(); hat = mk(geos[hk], lit); hat.position.set(0.03, BY1 + (diva ? 0.2 : 0.27), 0); hat.rotation.z = -0.1; inner.add(hat); }
      const R = { group, tilt, inner, hatch, pend, legs, core, coreMat, hat, hatY: BY1 + (diva ? 0.2 : 0.27), faceTilt: TILT, dispose() { group.removeFromParent(); coreMat.dispose(); const i = robots.indexOf(R); if (i >= 0) robots.splice(i, 1); } };
      hatch.rotation.x = TILT; pend.rotation.x = TILT;
      robots.push(R); root.add(group);
      return R;
    },
    get triangles() { let t = 0; for (const L of list) t += ((L.geometry.index ? L.geometry.index.count : L.geometry.attributes.position.count) / 3) * L.count; return Math.round(t); },
    dispose() {
      for (const R of robots.slice()) R.dispose();
      for (const L of list) { L.geometry.dispose(); L.dispose(); }
      for (const k in geos) geos[k].dispose();
      for (const m of mats) m.dispose(); shadowTex.dispose(); root.removeFromParent();
    },
  };
}

// ------------------------------------------------------------------------------------------------ onde du Grand Métronome
/** Onde qui s'élargit au sol : petit mur lumineux de hauteur h, posé sur le relief. set(x, z, r, k, yAt) puis hide(). */
export function createRing(scene, h) {
  const N = 72, geo = new THREE.BufferGeometry(), pos = new Float32Array((N + 1) * 4 * 3), col = new Float32Array((N + 1) * 4 * 4), idx = [];
  for (let i = 0; i <= N; i++) for (let j = 0; j < 4; j++) { const o = (i * 4 + j) * 4; col[o] = [1.1, 1.2, 1.9, 1.5][j]; col[o + 1] = [0.2, 0.22, 0.85, 0.3][j]; col[o + 2] = [0.01, 0.01, 0.22, 0.02][j]; col[o + 3] = [0, 0.62, 0.95, 0.1][j]; }
  for (let i = 0; i < N; i++) for (let j = 0; j < 3; j++) { const a = i * 4 + j, b = a + 4; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)); geo.setAttribute('color', new THREE.BufferAttribute(col, 4)); geo.setIndex(idx); // couleur et opacité par sommet
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const mesh = new THREE.Mesh(geo, mat); mesh.name = 'adversaires:onde'; mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = 24; scene.add(mesh);
  return {
    mesh,
    set(x, z, r, k, yAt, y0) {
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), o = i * 12, y = yAt(x + c * r, z + s * r, y0) + 0.04;
        // de l'intérieur vers l'extérieur : traîne au sol, pied, crête, retombée
        const put = (j, rr, yy) => { pos[o + j * 3] = x + c * rr; pos[o + j * 3 + 1] = y + yy; pos[o + j * 3 + 2] = z + s * rr; };
        put(0, Math.max(0, r - 1.5), 0); put(1, Math.max(0, r - 0.2), h * 0.45); put(2, r, h); put(3, r + 0.16, 0);
      }
      geo.attributes.position.needsUpdate = true; mat.opacity = k; mesh.visible = true;
    },
    hide() { mesh.visible = false; },
    dispose() { mesh.removeFromParent(); geo.dispose(); mat.dispose(); },
  };
}

// ------------------------------------------------------------------------------------------------ caisses de tournée et pavillon
export const CRATE_H = 1.15;
const CASES = [[0x2c5f7a, 0x173a4e], [0x15615f, 0x0c3a3c], [0x8e2f3c, 0x541a26], [0x5b4636, 0x35271d]]; // jamais jaune ni violet : ce sont les couleurs des voleurs
let crateTex = null;
/** Étiquettes des caisses : 4 cases (note, CHUT !, BRUITS, FRAGILE) + un coin blanc pour tout le reste. */
function crateTexture() {
  if (crateTex) return crateTex;
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 512, 512);
  const cell = (i, bg, fg, fn) => { const x = (i % 2) * 256, y = (i >> 1) * 256; g.save(); g.translate(x, y); g.fillStyle = bg; g.fillRect(0, 0, 256, 224); g.strokeStyle = fg; g.lineWidth = 9; g.strokeRect(13, 13, 230, 198); g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle'; fn(); g.restore(); };
  const F = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif', T = (t, px, y) => { g.font = `900 ${px}px ${F}`; g.fillText(t, 128, y); };
  cell(0, '#ffcf4a', '#1b1430', () => { g.beginPath(); g.ellipse(92, 158, 27, 20, -0.35, 0, 7); g.ellipse(170, 142, 27, 20, -0.35, 0, 7); g.fill(); g.fillRect(110, 58, 9, 98); g.fillRect(188, 42, 9, 98); g.beginPath(); g.moveTo(110, 52); g.lineTo(197, 34); g.lineTo(197, 62); g.lineTo(110, 80); g.fill(); });
  cell(1, '#fff6e2', '#c3222f', () => { T('CHUT !', 62, 88); T('BRUITS VOLÉS', 27, 152); });
  cell(2, '#ff7f3f', '#1b1430', () => { T('BRUITS', 58, 82); T('NE PAS SECOUER', 25, 146); });
  cell(3, '#d9f7ff', '#173a6b', () => { T('FRAGILE', 50, 82); T('ÇA CHANTE', 31, 146); });
  crateTex = new THREE.CanvasTexture(c); crateTex.colorSpace = THREE.SRGBColorSpace; crateTex.anisotropy = 4;
  return crateTex;
}
let crateMat = null;
/** Distance (m) sous laquelle une caisse s'efface devant la caméra : courte en jeu, plus longue à la victoire (arena.js). */
export const crateFade = { value: 1.9 };
function crateMaterial() {
  if (crateMat) return crateMat;
  crateMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: crateTexture(), roughness: 0.5, metalness: 0.08 });
  crateMat.customProgramCacheKey = () => 'mz-caisse';
  crateMat.onBeforeCompile = (s) => { s.uniforms.uCrate = crateFade; s.fragmentShader = s.fragmentShader.replace('void main() {', 'uniform float uCrate;\nvoid main() {\n  if (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) > smoothstep(uCrate * 0.55, uCrate, length(vViewPosition)) + 0.02) discard;'); };
  return crateMat;
}
/** Une caisse de tournée (hw × hd, de y0 à y1), dans son repère ; pièces poussées dans P. */
function caseParts(P, hw, hd, y0, y1, pal, tag, rnd, lo, ox = 0, oz = 0, ry = 0) {
  const start = P.length, H = y1 - y0, ym = (y0 + y1) / 2, a = 0.026, alu = 0xc3c8d2;
  const uvWhite = (g) => { const n = g.attributes.position.count, u = new Float32Array(n * 2); for (let i = 0; i < n; i++) { u[i * 2] = 0.25; u[i * 2 + 1] = 1 - 250 / 512; } g.setAttribute('uv', new THREE.BufferAttribute(u, 2)); return g; };
  P.push(uvWhite(box(hw * 2 - 0.02, H - 0.02, hd * 2 - 0.02, (x, y) => (y > y0 + H * 0.62 ? pal[0] : pal[1]), { y: ym })));
  P.push(uvWhite(box(hw * 2, 0.034, hd * 2, alu, { y: y0 + H * 0.62 })));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) P.push(uvWhite(box(a * 2, H, a * 2, alu, { x: sx * (hw - a + 0.006), y: ym, z: sz * (hd - a + 0.006) })));
  for (const sy of [0, 1]) { const y = sy ? y1 - a + 0.004 : y0 + a - 0.004; for (const s of [-1, 1]) { P.push(uvWhite(box(hw * 2, a * 2, a * 2, alu, { y, z: s * (hd - a + 0.006) }))); P.push(uvWhite(box(a * 2, a * 2, hd * 2, alu, { y, x: s * (hw - a + 0.006) }))); } }
  if (!lo) for (const sx of [-1, 1]) for (const sy of [0, 1]) for (const sz of [-1, 1]) P.push(uvWhite(ball(0.052, 0xe6e9ef, { x: sx * (hw - 0.012), y: sy ? y1 - 0.02 : y0 + 0.02, z: sz * (hd - 0.012) }, 8)));
  for (const s of [-1, 1]) for (const x of hw > 0.75 ? [-0.5, 0.5] : [0]) P.push(uvWhite(box(0.12, 0.13, 0.022, 0xe6e9ef, { x: x * hw, y: y0 + H * 0.62, z: s * (hd + 0.004) })), uvWhite(box(0.07, 0.05, 0.034, 0x565c6b, { x: x * hw, y: y0 + H * 0.62, z: s * (hd + 0.006) })));
  // étiquettes sur les deux grandes faces
  const lh = Math.min(0.36, H * 0.44), lw = lh * (256 / 224);
  for (const s of [-1, 1]) {
    const g = new THREE.PlaneGeometry(lw, lh), k = (tag + (s > 0 ? 1 : 0)) % 4, u0 = (k % 2) * 0.5, v1 = 1 - (k >> 1) * 0.5, uv = g.attributes.uv.clone();
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * 0.5, v1 - (1 - uv.getY(i)) * (224 / 512));
    if (s < 0) g.rotateY(Math.PI);
    const p = part(g, 0xffffff, { x: (rnd() - 0.5) * Math.max(0, hw - lw / 2) * 0.8, y: y0 + H * 0.31, z: s * (hd + 0.004) }); // (part retire les uv : on les remet, triangles dépliés dans l'ordre de l'index)
    const ix = [0, 2, 1, 2, 3, 1], u = new Float32Array(12); for (let i = 0; i < 6; i++) { u[i * 2] = uv.getX(ix[i]); u[i * 2 + 1] = uv.getY(ix[i]); }
    p.setAttribute('uv', new THREE.BufferAttribute(u, 2)); P.push(p);
  }
  if (ox || oz || ry) { _m.makeRotationY(ry).setPosition(ox, 0, oz); for (let i = start; i < P.length; i++) P[i].applyMatrix4(_m); }
}
/**
 * Toutes les caisses d'une arène en un seul maillage. covers : [{ x, z, y, rot, hw, hd }], origin { x, y, z } = position du groupe.
 * Une partie des caisses est faite de deux malles empilées.
 */
export function buildCrates(covers, origin, rnd, lo) {
  const all = [];
  covers.forEach((c, i) => {
    const P = [], pal = CASES[Math.floor(rnd() * CASES.length)], two = rnd() < 0.55, base = -0.45; // descend sous le sol : pas de jour sur une pente
    if (two) { const h = 0.62 + rnd() * 0.1; caseParts(P, c.hw, c.hd, base, h, pal, i, rnd, lo); caseParts(P, c.hw - 0.05, c.hd - 0.05, h + 0.004, CRATE_H, CASES[Math.floor(rnd() * CASES.length)], i + 2, rnd, lo, 0, 0, (rnd() - 0.5) * 0.1); }
    else caseParts(P, c.hw, c.hd, base, CRATE_H, pal, i, rnd, lo);
    _m.makeRotationY(c.rot).setPosition(c.x - origin.x, c.y - origin.y, c.z - origin.z);
    for (const g of P) { g.applyMatrix4(_m); all.push(g); }
  });
  const mesh = new THREE.Mesh(merge(all), crateMaterial());
  mesh.name = 'arène:caisses'; mesh.position.set(origin.x, origin.y, origin.z); mesh.castShadow = true; mesh.receiveShadow = true;
  return mesh;
}
/** Aspirateur à bruits : pavillon géant sur une malle, au cœur de l'arène. { group, bell, core, dispose }. Hauteur 2,3 m. */
export function buildHorn(rnd, lo) {
  const n = lo ? 18 : 36, group = new THREE.Group(), P = []; group.name = 'arène:pavillon';
  caseParts(P, 0.62, 0.62, -0.45, 0.62, CASES[0], 2, rnd, lo);
  const base = new THREE.Mesh(merge(P), crateMaterial()), lit = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.12, side: THREE.DoubleSide }), glow = new THREE.MeshBasicMaterial({ color: 0xb6ff2e });
  const petals = (x, y) => (Math.floor(((Math.atan2(y, x) + Math.PI) / (Math.PI * 2)) * 12) % 2 ? PAL.brass : 0xffd277);
  const bell = new THREE.Mesh(merge([
    turnZ([[0.78, -1.02], [0.765, -0.99], [0.56, -0.86], [0.34, -0.66], [0.19, -0.42], [0.1, -0.14], [0.075, 0.06]], petals, {}, n), part(new THREE.TorusGeometry(0.775, 0.032, 8, n), PAL.cream, { z: -1.0 }),
  ]), lit);
  bell.position.set(0, 1.02, 0.1); bell.rotation.x = 0.62;
  const neck = new THREE.Mesh(merge([rod(0, 0.55, 0.12, 0, 0.98, 0.13, 0.075, PAL.brassD, 12), turnY([[0.3, 0], [0.31, 0.03], [0.24, 0.08], [0, 0.09]], PAL.brass, { y: 0.61 }, n)]), lit);
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 10), glow); core.position.set(0, 1.22, -0.2);
  // (trop près de la caméra, il s'efface en trame fine : jamais un pavillon doré devant le réticule)
  const fade = { value: 1 };
  for (const m of [lit, glow]) { m.customProgramCacheKey = () => 'mz-horn'; m.onBeforeCompile = (s) => { s.uniforms.uNear = fade; s.fragmentShader = s.fragmentShader.replace('void main() {', 'uniform float uNear;\nvoid main() {\n  if (uNear < 0.999 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) > uNear) discard;'); }; }
  for (const m of [base, bell, neck]) { m.castShadow = m !== neck; m.receiveShadow = true; }
  group.add(base, bell, neck, core);
  return { group, bell, core, glow, fade, dispose() { group.removeFromParent(); base.geometry.dispose(); bell.geometry.dispose(); neck.geometry.dispose(); core.geometry.dispose(); lit.dispose(); glow.dispose(); } };
}
