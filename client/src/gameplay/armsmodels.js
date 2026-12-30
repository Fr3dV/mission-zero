// Les trois outils des agents du Bureau des Bruits perdus : des jouets, aucune forme d'arme réelle.
//   Pichenette   : petit cor de poche remonté à la clé, qui envoie une pichenette sonore (0,28 m)
//   Épuisette    : lance-filet à cerceau, moulinet sur le côté (0,55 m)
//   Barbouilleur : gros pinceau à réservoir de peinture (0,50 m)
// Repère : avant = −Z, haut = +Y, creux de la paume droite à l'origine.
//
// createTool(id, { lod = 0 }) -> { id, group, muzzle, grip2, setCharge(k 0..1), setReload(k 0..1 ou −1), pulse(k), update(dt), dispose() }
//   muzzle : bouche de l'outil (départ des effets) ; grip2 : prise de la main gauche.
//   setCharge : jauge lumineuse à l'arrière (Pichenette), témoins (Épuisette), niveau du bocal (Barbouilleur).
//   pulse(k) : éclat bref du témoin et recul de l'outil au moment du tir (update l'éteint) ; facultatif.
// Un maillage fusionné à couleurs de sommets (matière partagée) + une partie lumineuse + une partie mobile.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TOOLS, GRIPS, windOf } from '@shared/arms.js';
import { HOLD } from '../player/character.js';

const PAL = { cream: 0xfff1d0, coral: 0xff5f45, navy: 0x1f2c4d, brass: 0xf3b22b, wood: 0xd98a3d, teal: 0x12a99b, tealD: 0x0b7a74, white: 0xfbfaf4, pink: 0xff4f9a, bristle: 0xf0d9a8, rubber: 0x2b2f3a };
const _c = new THREE.Color(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), _d = new THREE.Vector3();

let bodyMat = null, glassMat = null;
const bodyMaterial = () => (bodyMat ||= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.04, side: THREE.DoubleSide }));
const glassMaterial = () => (glassMat ||= new THREE.MeshStandardMaterial({ color: 0xe8fbff, roughness: 0.08, metalness: 0, transparent: true, opacity: 0.28, depthWrite: false }));

/** Peint une géométrie (couleur unie ou fonction (x, y, z) -> hex) et la place. */
function paint(geo, color, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1 } = {}) {
  _e.set(rx, ry, rz); _m.compose(_p.set(x, y, z), _q.setFromEuler(_e), _s.set(sx, sy, sz)); geo.applyMatrix4(_m);
  return tint(geo, color);
}
function tint(geo, color) {
  const pos = geo.attributes.position, n = pos.count, a = new Float32Array(n * 3), fn = typeof color === 'function' ? color : null;
  if (!fn) _c.set(color);
  for (let i = 0; i < n; i++) { if (fn) _c.set(fn(pos.getX(i), pos.getY(i), pos.getZ(i))); a[i * 3] = _c.r; a[i * 3 + 1] = _c.g; a[i * 3 + 2] = _c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3)); geo.deleteAttribute('uv');
  return geo;
}
/** Solide de révolution autour de l'axe Z : profil [[rayon, z], …] de l'arrière vers l'avant. */
function turn(profile, seg, color, o = {}) {
  const g = new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(Math.max(r, 1e-4), -z)), seg);
  g.rotateX(-Math.PI / 2); // Y → −Z : le profil est donné en z croissant vers l'arrière
  return paint(g, color, o);
}
/** Tige arrondie entre deux points. */
function rod(ax, ay, az, bx, by, bz, r, color, seg = 10, r2 = r) {
  _d.set(bx - ax, by - ay, bz - az); const l = _d.length();
  const g = r2 === r ? new THREE.CapsuleGeometry(r, l, seg > 7 ? 4 : 2, seg) : new THREE.CylinderGeometry(r2, r, l, seg, 1);
  _q.setFromUnitVectors(UP, _d.divideScalar(l)); _m.compose(_p.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q, _s.set(1, 1, 1));
  g.applyMatrix4(_m);
  return tint(g, color);
}
const ball = (r, color, o, seg = 14) => paint(new THREE.SphereGeometry(r, seg, Math.max(6, seg * 0.7 | 0)), color, o);
const ringZ = (R, r, color, o, seg = 28) => paint(new THREE.TorusGeometry(R, r, seg > 16 ? 8 : 5, seg), color, o);
/** Poignée ronde à quatre bosses, légèrement penchée, dont le milieu est au creux de la main. */
function handle(parts, color, seg, tilt = 0.24) {
  const y0 = 0.062, y1 = -0.066, zAt = (y) => 0.004 - y * tilt;
  parts.push(rod(0, y0, zAt(y0), 0, y1, zAt(y1), 0.0185, color, seg));
  if (seg > 7) for (let i = 0; i < 4; i++) { const y = 0.02 - i * 0.022; parts.push(ball(0.0215, color, { y, z: zAt(y) - 0.004, sy: 0.52, sz: 0.92 }, 10)); }
  parts.push(ball(0.0225, PAL.brass, { y: y1 - 0.008, z: zAt(y1 - 0.008), sy: 0.6 }, 10));
}

const cache = new Map(); // géométries partagées, par outil et niveau de détail
function parts(id, lod) {
  const k = id + lod;
  let c = cache.get(k);
  if (!c) cache.set(k, (c = { pichenette, epuisette, barbouilleur }[id](lod)));
  return c;
}
const merge = (list) => { const g = mergeGeometries(list.map((x) => (x.index ? x.toNonIndexed() : x))); for (const x of list) x.dispose(); g.computeBoundingSphere(); return g; };

function pichenette(lod) {
  const S = lod ? 12 : 26, s = lod ? 7 : 12, Y = 0.076, P = [];
  handle(P, PAL.coral, s);
  // corps en œuf, bagues, pavillon évasé
  P.push(turn([[0, 0.078], [0.017, 0.076], [0.03, 0.067], [0.0385, 0.048], [0.041, 0.022], [0.0395, -0.012], [0.034, -0.044], [0.026, -0.068], [0.0215, -0.078]], S, PAL.cream, { y: Y }));
  P.push(ringZ(0.0405, 0.0052, PAL.coral, { y: Y, z: 0.03 }, S));
  P.push(ringZ(0.0365, 0.0045, PAL.navy, { y: Y, z: -0.031 }, S));
  P.push(ringZ(0.0225, 0.0062, PAL.brass, { y: Y, z: -0.08 }, S));
  P.push(turn([[0.02, -0.078], [0.0185, -0.108], [0.021, -0.136], [0.029, -0.163], [0.043, -0.186], [0.058, -0.2]], S, PAL.coral, { y: Y }));
  P.push(turn([[0.0555, -0.199], [0.041, -0.183], [0.026, -0.158], [0.016, -0.13], [0, -0.126]], S, PAL.navy, { y: Y }));
  P.push(ringZ(0.0575, 0.0048, PAL.brass, { y: Y, z: -0.2 }, S));
  // liaison poignée-corps, bouton rond sous l'index
  P.push(ball(0.024, PAL.navy, { y: 0.05, z: -0.006, sy: 0.7, sz: 1.35 }, s));
  P.push(ball(0.0105, PAL.brass, { y: 0.036, z: -0.034 }, 8));
  // coupelle de l'ampoule
  P.push(turn([[0.013, 0], [0.021, 0.004], [0.023, 0.011]].map(([r, z]) => [r, z]), S, PAL.brass, { y: Y + 0.036, z: 0.006, rx: Math.PI / 2 }));
  // partie lumineuse : jauge en arc à l'arrière (longueur = charge), ampoule, cœur du pavillon
  const arc = new THREE.TorusGeometry(0.024, 0.0048, 6, 48, Math.PI * 2); arc.rotateZ(Math.PI / 2); arc.translate(0, Y, 0.0745);
  { const ix = []; for (let i = 1; i <= 48; i++) for (let j = 1; j <= 6; j++) { const a = 49 * j + i - 1, b = 49 * (j - 1) + i - 1, c = b + 1, d = a + 1; ix.push(a, b, d, b, c, d); } arc.setIndex(ix); } // triangles rangés le long de l'arc : la plage de dessin en fait une jauge
  const bulb = new THREE.SphereGeometry(0.0205, lod ? 8 : 16, lod ? 6 : 12); bulb.translate(0, Y + 0.054, 0.006);
  const core = new THREE.CircleGeometry(0.0145, lod ? 8 : 16); core.rotateY(Math.PI); core.translate(0, Y, -0.1335);
  // clé de jouet mécanique (elle tourne pendant la recharge)
  // à gauche, sous la main libre ; grande : on doit la voir tourner
  const K = [rod(0, 0, 0, -0.036, 0, 0, 0.0062, PAL.brass, 8)];
  for (const sg of [-1, 1]) K.push(paint(new THREE.TorusGeometry(0.0195, 0.0062, 6, lod ? 10 : 18), PAL.brass, { x: -0.045, y: sg * 0.0195 }));
  return { body: merge(P), arc, glow: merge([strip(bulb), strip(core)]), moving: merge(K), pivot: [-0.037, Y, 0.008], muzzle: [0, Y, -0.206], grip2: GRIPS.pichenette.two };
}
const strip = (g) => { g.deleteAttribute('uv'); return g; };

function epuisette(lod) {
  const S = lod ? 12 : 26, s = lod ? 7 : 12, Y = 0.082, P = [];
  handle(P, PAL.navy, s);
  // fût bagué, culot rond, entonnoir
  P.push(turn([[0, 0.168], [0.02, 0.165], [0.034, 0.152], [0.038, 0.13], [0.035, 0.12]], S, PAL.navy, { y: Y }));
  P.push(turn([[0.034, 0.122], [0.036, 0.08], [0.036, -0.12], [0.034, -0.16]], S, PAL.brass, { y: Y }));
  for (const z of [0.1, 0.02, -0.06, -0.14]) P.push(ringZ(0.0362, 0.0044, z === 0.02 || z === -0.14 ? PAL.coral : PAL.cream, { y: Y, z }, S));
  P.push(turn([[0.034, -0.158], [0.036, -0.172], [0.046, -0.19], [0.05, -0.197]], S, PAL.navy, { y: Y }));
  P.push(turn([[0.047, -0.196], [0.03, -0.172], [0, -0.166]], S, PAL.rubber, { y: Y }));
  // seconde prise, à boule
  P.push(rod(0, Y - 0.03, -0.12, 0, Y - 0.136, -0.127, 0.0165, PAL.navy, s));
  P.push(ball(0.022, PAL.coral, { y: Y - 0.146, z: -0.127 }, s + 2));
  P.push(ball(0.026, PAL.coral, { y: 0.052, z: -0.004, sy: 0.6, sz: 1.5 }, s));
  // support du moulinet, coupelle des témoins
  P.push(rod(-0.03, Y, 0.045, -0.05, Y, 0.045, 0.012, PAL.navy, s)); // à gauche, du côté de la main qui mouline
  P.push(paint(new THREE.CapsuleGeometry(0.011, 0.05, 3, 8), PAL.navy, { y: Y + 0.034, z: 0.066, rx: Math.PI / 2 }));
  // cerceau et poche du filet (mobiles : ils poussent pendant la recharge)
  const H = [ringZ(0.096, 0.0062, PAL.cream, { z: -0.13 }, lod ? 16 : 34), ringZ(0.0962, 0.0068, PAL.coral, { z: -0.13 }, 6)];
  const nS = lod ? 6 : 12, rows = lod ? 2 : 4, R = (k) => 0.04 + 0.056 * Math.sin(k * Math.PI / 2), Z = (k) => -0.012 - 0.118 * k;
  for (let i = 0; i < nS; i++) {
    const a = (i / nS) * Math.PI * 2;
    for (let j = 0; j < rows; j++) { const k0 = j / rows, k1 = (j + 1) / rows, t = 0.26; for (const sg of lod ? [1] : [1, -1]) H.push(rod(Math.cos(a + sg * t * k0) * R(k0), Math.sin(a + sg * t * k0) * R(k0), Z(k0), Math.cos(a + sg * t * k1) * R(k1), Math.sin(a + sg * t * k1) * R(k1), Z(k1), 0.0016, PAL.white, 4, 0.00161)); }
  }
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + 0.3; H.push(ball(0.0125, i & 1 ? PAL.coral : PAL.brass, { x: Math.cos(a) * 0.101, y: Math.sin(a) * 0.101, z: -0.132 }, 8)); }
  // témoins : trois perles ambrées sur le dessus, à l'arrière (une par filet)
  const L = []; for (let i = 0; i < 3; i++) { const g = new THREE.SphereGeometry(0.0085, 10, 8); g.translate(0, Y + 0.045, 0.086 - i * 0.021); L.push(strip(g.toNonIndexed())); }
  // moulinet
  const M = [paint(new THREE.CylinderGeometry(0.034, 0.034, 0.018, S), PAL.coral, { rz: Math.PI / 2 }), paint(new THREE.CylinderGeometry(0.02, 0.02, 0.024, S), PAL.cream, { rz: Math.PI / 2 }), rod(-0.013, -0.012, 0, -0.016, 0.05, 0, 0.0055, PAL.brass, 8), rod(-0.016, 0.05, 0, -0.034, 0.05, 0, 0.0045, PAL.brass, 6), ball(0.017, PAL.coral, { x: -0.04, y: 0.05 }, 12)];
  return { body: merge(P), dots: merge(L), moving: merge(H), hoopAt: [0, Y, -0.182], reel: merge(M), pivot: [-0.06, Y, 0.045], muzzle: [0, Y, -0.33], grip2: GRIPS.epuisette.two };
}

function barbouilleur(lod) {
  const S = lod ? 12 : 26, s = lod ? 7 : 12, Y = 0.086, P = [];
  handle(P, PAL.navy, s);
  // manche dodu, virole de laiton, touffe de poils trempée de rose
  P.push(turn([[0, 0.15], [0.024, 0.147], [0.042, 0.132], [0.05, 0.1], [0.05, 0.02], [0.046, -0.06], [0.038, -0.13], [0.035, -0.15]], S, (x, y, z) => (z > 0.1 ? PAL.tealD : PAL.teal), { y: Y }));
  P.push(ringZ(0.0508, 0.0052, PAL.cream, { y: Y, z: 0.092 }, S)); P.push(ringZ(0.0465, 0.005, PAL.cream, { y: Y, z: -0.055 }, S));
  P.push(turn([[0.036, -0.146], [0.041, -0.156], [0.041, -0.205], [0.044, -0.215]], S, PAL.brass, { y: Y }));
  P.push(ringZ(0.0415, 0.0036, PAL.coral, { y: Y, z: -0.17 }, S)); P.push(ringZ(0.0415, 0.0036, PAL.coral, { y: Y, z: -0.19 }, S));
  const nB = lod ? 9 : 18, tuft = (r0, r1, z1, n, off, w) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + off, g = new THREE.ConeGeometry(w, z1, lod ? 4 : 6, 4), L = z1;
      g.translate(0, L / 2, 0);
      _d.set(Math.cos(a) * (r1 - r0), Math.sin(a) * (r1 - r0), -L).normalize(); _q.setFromUnitVectors(UP, _d); _m.compose(_p.set(Math.cos(a) * r0, Y + Math.sin(a) * r0, -0.205), _q, _s.set(1, 1, 1));
      g.applyMatrix4(_m); P.push(tint(g, (x, y, z) => (z < -0.262 ? PAL.pink : PAL.bristle)));
    }
  };
  tuft(0.034, 0.05, 0.135, nB, 0, 0.0115); if (!lod) tuft(0.022, 0.026, 0.12, 9, 0.2, 0.011);
  P.push(ball(0.028, PAL.pink, { y: Y, z: -0.262, sz: 0.8 }, s));
  // coulures sur le manche
  if (!lod) for (const [a, z, l] of [[1.1, -0.115, 0.05], [2.2, -0.12, 0.036], [0.3, -0.118, 0.03]]) P.push(rod(Math.cos(a) * 0.039, Y + Math.sin(a) * 0.039, z - 0.02, Math.cos(a) * 0.0445, Y + Math.sin(a) * 0.0445, z + l, 0.0062, PAL.pink, 8));
  // seconde prise ; collier et couvercle du bocal
  P.push(rod(0, Y - 0.04, -0.09, 0, Y - 0.142, -0.099, 0.0165, PAL.navy, s)); P.push(ball(0.022, PAL.coral, { y: Y - 0.152, z: -0.1 }, s));
  P.push(ball(0.027, PAL.coral, { y: 0.052, z: -0.004, sy: 0.6, sz: 1.5 }, s));
  P.push(paint(new THREE.CylinderGeometry(0.034, 0.04, 0.02, S), PAL.brass, { y: Y + 0.055, z: 0.03 }));
  P.push(paint(new THREE.CylinderGeometry(0.05, 0.052, 0.018, S), PAL.navy, { y: Y + 0.168, z: 0.03 })); P.push(ball(0.013, PAL.brass, { y: Y + 0.181, z: 0.03 }, 8));
  const jar = new THREE.CylinderGeometry(0.053, 0.045, 0.1, S, 1, true); jar.translate(0, Y + 0.112, 0.03);
  const fill = new THREE.CylinderGeometry(0.049, 0.0415, 0.092, S); fill.translate(0, 0.046, 0); strip(fill);
  return { body: merge(P), jar, fill, fillAt: [0, Y + 0.0655, 0.03], muzzle: [0, Y, -0.345], grip2: GRIPS.barbouilleur.two };
}

/** Pose l'outil au creux du poing droit (bones[HR]), après avoir réglé son orientation et son échelle : la poignée reste dans la main. */
export function seat(tool) { const g = tool.group; g.position.fromArray(HOLD).sub(_p.fromArray(GRIPS[tool.id].main).multiplyScalar(g.scale.x).applyQuaternion(g.quaternion)); }

export function createTool(id, { lod = 0 } = {}) {
  const T = TOOLS[id] || TOOLS.pichenette; id = T.id;
  const G = parts(id, lod ? 1 : 0);
  const group = new THREE.Group(); group.name = 'outil:' + id;
  const kick = new THREE.Group(); group.add(kick); // recul visuel de l'outil dans la main
  const own = []; // matières et géométries propres à cet exemplaire
  const add = (geo, mat, shadow) => { const m = new THREE.Mesh(geo, mat); m.castShadow = !!shadow && !lod; m.receiveShadow = false; kick.add(m); return m; };
  add(G.body, bodyMaterial(), true);
  const base = new THREE.Color(T.color), glow = new THREE.MeshBasicMaterial({ color: base.clone() }); own.push(glow);
  let arc = null, key = null, hoop = null, reel = null, dots = null, fill = null, hoopK = 1;
  if (id === 'pichenette') {
    add(G.glow, glow);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', G.arc.attributes.position); g.setAttribute('normal', G.arc.attributes.normal); g.setIndex(G.arc.index); own.push(g); // plage de dessin propre
    arc = add(g, glow);
    key = add(G.moving, bodyMaterial()); key.position.fromArray(G.pivot);
  } else if (id === 'epuisette') {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', G.dots.attributes.position); g.setAttribute('normal', G.dots.attributes.normal); own.push(g);
    dots = add(g, glow); dots.userData.n = G.dots.attributes.position.count;
    hoop = add(G.moving, bodyMaterial(), true); hoop.position.fromArray(G.hoopAt);
    reel = add(G.reel, bodyMaterial()); reel.position.fromArray(G.pivot);
  } else {
    const pm = new THREE.MeshStandardMaterial({ color: base, roughness: 0.25, emissive: base, emissiveIntensity: 0.28 }); own.push(pm);
    fill = add(G.fill, pm); fill.position.fromArray(G.fillAt);
    const j = add(G.jar, glassMaterial()); j.renderOrder = 3;
  }
  const muzzle = new THREE.Object3D(); muzzle.position.fromArray(G.muzzle); kick.add(muzzle);
  const grip2 = new THREE.Object3D(); grip2.position.fromArray(G.grip2); group.add(grip2);
  let charge = 1, rel = -1, flash = 0, slosh = 0, t = 0;
  const api = {
    id, group, muzzle, grip2,
    setCharge(k) {
      charge = k < 0 ? 0 : k > 1 ? 1 : k;
      if (arc) arc.geometry.setDrawRange(0, Math.round(48 * charge) * 36);
      if (dots) dots.geometry.setDrawRange(0, (dots.userData.n / 3) * Math.round(charge * 3));
      if (hoop && rel < 0) hoopK = charge > 0 ? 1 : 0;
      if (fill) { fill.scale.y = Math.max(0.02, charge); fill.visible = charge > 0.01; }
    },
    setReload(k) {
      rel = k;
      if (k < 0) { if (hoop) hoopK = charge > 0 ? 1 : 0; return; }
      if (key) key.rotation.x = -windOf(k) * Math.PI * 2; // trois tours, un par cliquet (même calcul que la main gauche, player/character.js)
      if (hoop) { hoopK = Math.max(charge > 0 ? 1 : 0, k < 0.35 ? 0 : (k - 0.35) / 0.65); reel.rotation.x = -windOf(k, GRIPS.epuisette.turns) * Math.PI * 2; }
      if (fill) { slosh = Math.sin(k * Math.PI * 6) * (1 - k); fill.scale.y = Math.max(0.02, k); fill.visible = true; }
    },
    pulse(k = 1) { flash = Math.max(flash, k); if (hoop) hoopK = charge > 0 ? 0.25 : 0; },
    update(dt) {
      t += dt;
      flash *= Math.exp(-14 * dt); if (flash < 0.01) flash = 0;
      glow.color.copy(base).multiplyScalar(1.15 + 0.15 * Math.sin(t * 3.1) + 3.2 * flash);
      kick.position.z = flash * (hoop ? 0.05 : fill ? 0.012 : 0.03); kick.rotation.x = flash * (hoop ? 0.16 : fill ? 0.02 : 0.12);
      if (fill) kick.rotation.z = slosh * 0.12;
      if (hoop) { const s = hoop.scale.x + (Math.max(0.001, hoopK) - hoop.scale.x) * (1 - Math.exp(-13 * dt)); hoop.scale.setScalar(s); hoop.visible = s > 0.03; if (rel < 0) reel.rotation.x = 0; }
    },
    dispose() { group.removeFromParent(); for (const o of own) o.dispose(); },
  };
  api.setCharge(1);
  return api;
}
/** Longueur hors tout de chaque outil (m), pour les tests et le stand. */
export const TOOL_LENGTH = { pichenette: 0.28, epuisette: 0.5, barbouilleur: 0.49 };
