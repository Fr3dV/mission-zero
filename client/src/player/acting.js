// Personnages « en situation » : mains posées sur un objet (volant, guitare, table, tasse, épaule d'un autre).
// S'ajoute APRÈS character.update : les os des bras (et des jambes s'il le faut) sont résolus vers des points de contact,
// puis mêlés à la pose courante. Aucune allocation par image ; ne touche ni aux poses de anim.js ni au réseau.
// Repère « squelette » : celui des os avant l'échelle du personnage (face vers −Z, gauche −X, bassin assis à 0,5 m).
import * as THREE from 'three';
import { BONE, BONE_PARENT } from './rig.js';
import { makeLook } from './look.js';

const { H, SP, CH, NK, HD, AL, FL, HL, AR, FR, HR, TL, SL, FTL, TR, SR, FTR } = BONE;
const PALM = 0.085, HALF = 0.015; // creux de la main : distance au poignet, demi-épaisseur

/** Volant d'un véhicule (v.wheelPos : repère du véhicule) dans le repère d'un personnage déjà placé, sans rotation, dans v.group. */
export function wheelFor(v, group) {
  const w = v.wheelPos, p = group.position;
  return w ? { x: w.x - p.x, y: w.y - p.y, z: w.z - p.z, r: w.r } : null;
}

/**
 * Apparence d'un joueur, la même chez lui et chez les autres : seul le pseudo compte (ni le temps qu'il fait, ni la couleur de
 * son étiquette). Jamais de téléphone en main : il courrait et conduirait avec, la tête baissée.
 */
export function playerLook(name) {
  const o = { name, weather: '' };
  if (makeLook(o).attitude === 'phone') o.attitude = 'relax';
  return o;
}

const V = () => new THREE.Vector3(), Q4 = () => new THREE.Quaternion();
const _m = new THREE.Matrix4(), _b = new THREE.Matrix4(), _chest = new THREE.Matrix4(), _inv = new THREE.Matrix4(), _x = V(), _y = V(), _z = V(), _s = V(), _d = V(), _e = V(), _p = V(), _t = V(), _w = V(), _f = V(), _n = V();
const _qa = Q4(), _qf = Q4(), _qh = Q4(), _q = Q4(), _q2 = Q4();
const sm = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Matrice d'un os dans le repère du squelette (l'échelle du personnage exclue). */
function boneMatrix(ch, i, out) {
  out.identity();
  for (let k = i; k >= 0; k = BONE_PARENT[k]) { const b = ch.bones[k]; _b.compose(b.position, b.quaternion, b.scale); out.premultiply(_b); }
  return out;
}
/**
 * Bras side (−1 gauche, 1 droit) : creux de la main sur `at`, doigts vers `f`, paume tournée vers `n`, coude tiré vers `pole`.
 * at, f et n sont dans `space` (matrice vers le repère du squelette ; null = ce repère), pole toujours dans celui du squelette. w = poids.
 */
function reach(ch, side, at, f, n, pole, w, space) {
  if (w <= 0) return;
  const B = ch.bones, A = side < 0 ? AL : AR, F = side < 0 ? FL : FR, M = side < 0 ? HL : HR;
  boneMatrix(ch, CH, _chest); _inv.copy(_chest).invert(); if (space) _inv.multiply(space);
  _t.copy(at).applyMatrix4(_inv); _f.copy(f).transformDirection(_inv); _n.copy(n).transformDirection(_inv); _p.copy(pole).transformDirection(_chest.invert());
  _n.addScaledVector(_f, -_n.dot(_f)).normalize();
  // main : −Y = doigts, paume = vers l'autre main au repos, −Z = pouce
  _y.copy(_f).negate(); _x.copy(_n).multiplyScalar(-side); _z.crossVectors(_x, _y); _qh.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
  _w.copy(_t).addScaledVector(_f, -PALM).addScaledVector(_n, -HALF); // poignet voulu
  const Lu = B[F].position.length(), Lf = B[M].position.length(); _s.copy(B[A].position);
  _e.copy(_w);
  for (let it = 0; it < 2; it++) { // (seconde passe : corrige le petit décalage latéral des os)
    _d.subVectors(_e, _s); const D = Math.min(Lu + Lf - 0.003, Math.max(0.1, _d.length())); _d.normalize();
    const a = (Lu * Lu - Lf * Lf + D * D) / (2 * D), h = Math.sqrt(Math.max(0, Lu * Lu - a * a));
    _z.copy(_p).addScaledVector(_d, -_p.dot(_d)).normalize();
    _y.copy(_d).multiplyScalar(a).addScaledVector(_z, h);            // épaule → coude
    _x.copy(_d).multiplyScalar(D).sub(_y).normalize(); _y.normalize(); // avant-bras, bras
    const c = Math.max(-1, Math.min(1, _x.dot(_y))); _z.copy(_x).addScaledVector(_y, -c).normalize().negate(); _y.negate();
    _x.crossVectors(_y, _z); _qa.setFromRotationMatrix(_m.makeBasis(_x, _y, _z)); _qf.setFromAxisAngle(_x.set(1, 0, 0), Math.acos(c));
    if (it) break;
    _q.multiplyQuaternions(_qa, _qf); // position obtenue du poignet, puis cible décalée de l'erreur
    _x.copy(B[M].position).applyQuaternion(_q); _y.copy(B[F].position).applyQuaternion(_qa).add(_x).add(_s);
    if (_w.distanceTo(_s) < Lu + Lf - 0.01) _e.add(_w).sub(_y);
  }
  // torsion du poignet : la moitié passe dans l'avant-bras, comme le radius autour du cubitus
  _q.multiplyQuaternions(_qa, _qf).invert().multiply(_qh); if (_q.w < 0) _q.set(-_q.x, -_q.y, -_q.z, -_q.w);
  const tw = 2 * Math.atan2(_q.y, _q.w); _y.set(0, 1, 0);
  _q2.setFromAxisAngle(_y, tw * 0.6); _qf.multiply(_q2); _q.premultiply(_q2.invert());
  mixQ(B[A], _qa, w); mixQ(B[F], _qf, w); mixQ(B[M], _q, w);
}
const mixQ = (b, q, w) => { if (w >= 0.999) b.quaternion.copy(q); else b.quaternion.slerp(q, w); };
const turn = (ch, i, w, x, y = 0, z = 0) => { _e2.set(x, y, z); _q.setFromEuler(_e2); mixQ(ch.bones[i], _q, w); };
const _e2 = new THREE.Euler();
const v3 = (x, y, z) => new THREE.Vector3(x, y, z), dir = (x, y, z) => new THREE.Vector3(x, y, z).normalize();

/** Suivi commun : l'attitude ne vaut que tant que l'animation `anim` est demandée, et s'efface en douceur ensuite. */
function acting(ch, anim, pose) {
  let w = ch.anim === anim ? 1 : 0, t = 0;
  return (dt) => {
    t += dt; w = Math.max(0, Math.min(1, w + (ch.anim === anim ? dt : -dt) / 0.45));
    if (w > 0) pose(sm(w), t, dt);
    return w;
  };
}

// ------------------------------------------------------------------------------------------------ guitare
let gtr = null;
/** Guitare folk (repère : manche vers +Y, table d'harmonie vers −Z, origine au milieu de la caisse), un seul maillage. */
function guitarMesh() {
  if (!gtr) {
    const parts = [], add = (g, c, m) => { const n = g.index ? g.toNonIndexed() : g; if (m) n.applyMatrix4(m); parts.push([n, new THREE.Color(c)]); };
    const at = (x, y, z, rx = 0) => new THREE.Matrix4().makeRotationX(rx).setPosition(x, y, z);
    const half = [[0, -0.235], [0.09, -0.225], [0.162, -0.175], [0.186, -0.1], [0.16, -0.022], [0.122, 0.045], [0.12, 0.105], [0.134, 0.16], [0.108, 0.214], [0.055, 0.235], [0, 0.238]];
    const outline = (k) => { const c = new THREE.CatmullRomCurve3([...half, ...half.slice(1, -1).reverse().map(([x, y]) => [-x, y])].map(([x, y]) => new THREE.Vector3(x * k, y * k, 0)), true); return new THREE.Shape(c.getPoints(72).map((p) => new THREE.Vector2(p.x, p.y))); };
    const box = (w, h, d, c, x, y, z) => add(new THREE.BoxGeometry(w, h, d), c, at(x, y, z));
    add(new THREE.ExtrudeGeometry(outline(1), { depth: 0.085, bevelEnabled: false, curveSegments: 4 }), '#7a3f1c', at(0, 0, -0.0425));   // éclisses et fond
    add(new THREE.ShapeGeometry(outline(1.0)), '#2a160c', new THREE.Matrix4().makeRotationY(Math.PI).setPosition(0, 0, -0.0435)); // filet sombre
    add(new THREE.ShapeGeometry(outline(0.965)), '#d99a4e', new THREE.Matrix4().makeRotationY(Math.PI).setPosition(0, 0, -0.0445)); // table en épicéa
    const disc = (r0, r1, c, z) => add(r0 ? new THREE.RingGeometry(r0, r1, 26) : new THREE.CircleGeometry(r1, 26), c, new THREE.Matrix4().makeRotationY(Math.PI).setPosition(0, 0.062, z));
    disc(0.05, 0.057, '#f0dcb0', -0.0452); disc(0, 0.049, '#1a0f0a', -0.0454);                                                 // rosace, ouïe
    box(0.125, 0.026, 0.01, '#2a160c', 0, -0.105, -0.049); box(0.09, 0.005, 0.006, '#f4ead4', 0, -0.1, -0.056);                  // chevalet, sillet
    box(0.046, 0.36, 0.022, '#8a4a22', 0, 0.4, -0.036); box(0.05, 0.46, 0.008, '#22130c', 0, 0.355, -0.051);                    // manche, touche
    for (let i = 0; i < 10; i++) box(0.05, 0.003, 0.003, '#cfcfcf', 0, 0.56 - 0.34 * (1 - Math.pow(0.9, i + 1)), -0.056);     // frettes
    add(new THREE.BoxGeometry(0.058, 0.125, 0.014), '#4a2412', at(0, 0.638, -0.036, 0.2));                                       // tête
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) { box(0.014, 0.012, 0.008, '#d8d2c0', s * 0.035, 0.605 + i * 0.034, -0.03 + i * 0.007); }
    for (let i = 0; i < 6; i++) box(0.0016, 0.7, 0.0016, '#efe6d0', (i - 2.5) * 0.0074, 0.245, -0.0585);                        // cordes
    // une bandoulière de cuir passe sur l'épaule gauche et revient dans le dos (repère de l'os du buste, voir playGuitar)
    let n = 0; for (const [g] of parts) n += g.attributes.position.count;
    const P = new Float32Array(n * 3), N = new Float32Array(n * 3), C = new Float32Array(n * 3); let o = 0;
    for (const [g, c] of parts) { P.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3); for (let i = 0; i < g.attributes.position.count; i++, o++) { C[o * 3] = c.r; C[o * 3 + 1] = c.g; C[o * 3 + 2] = c.b; } g.dispose(); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(N, 3)); geo.setAttribute('color', new THREE.BufferAttribute(C, 3));
    gtr = { geo, mat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.02, side: THREE.DoubleSide }), strap: strapGeo(), leather: new THREE.MeshStandardMaterial({ color: '#4a2412', roughness: 0.75, side: THREE.DoubleSide }) };
  }
  const m = new THREE.Mesh(gtr.geo, gtr.mat); m.name = 'evenement:guitare'; m.castShadow = true;
  return m;
}
const GPOS = v3(0.075, -0.13, -0.215), GQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -0.2, 0)).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.08, 0, 1.12)));
function strapGeo() { // ruban le long du corps, repère de l'os du buste
  const M = new THREE.Matrix4().compose(GPOS, GQ, v3(1, 1, 1)), a = v3(0.05, 0.24, 0.03).applyMatrix4(M), b = v3(0, -0.24, 0.02).applyMatrix4(M);
  const c = new THREE.CatmullRomCurve3([a, v3(-0.15, 0.13, -0.135), v3(-0.128, 0.235, -0.05), v3(-0.112, 0.24, 0.06), v3(-0.082, 0.19, 0.122), v3(-0.03, 0.1, 0.147), v3(0.1, -0.06, 0.14), v3(0.19, -0.17, 0.05), b]);
  const n = 40, P = [], I = [], p = V(), t = V(), o = V(), u = V();
  for (let i = 0; i <= n; i++) {
    c.getPoint(i / n, p); c.getTangent(i / n, t); o.set(p.x * 0.7, i < n / 2 ? Math.max(0, p.y - 0.12) * 2 : 0, p.z).normalize(); u.crossVectors(t, o).normalize().multiplyScalar(0.021);
    P.push(p.x + u.x, p.y + u.y, p.z + u.z, p.x - u.x, p.y - u.y, p.z - u.z); if (i < n) I.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals(); return g;
}
/** Tenue du musicien : gabarit fixe, la bandoulière et la guitare sont ajustées dessus. */
export const MUSICIAN = { name: 'musicien', color: '#2a6f97', gender: 'm', age: 27, height: 1.8, build: 0, attitude: 'relax', weather: '', colors: { bottom: '#3d5a86' }, outfit: { top: 'shirt', bottom: 'jean', shoes: 'bottines', bag: 'none', scarf: false, hat: 'none', headphones: false, fit: 1, motif: 0 } };
/** Joue de la guitare (animation 'idle') : main gauche sur le manche, qui change d'accord ; main droite qui gratte les cordes. */
export function playGuitar(ch) {
  const m = guitarMesh(), s = new THREE.Mesh(gtr.strap, gtr.leather), M = new THREE.Matrix4(); m.position.copy(GPOS); m.quaternion.copy(GQ); s.name = 'evenement:bandouliere'; ch.bones[CH].add(m, s);
  const local = new THREE.Matrix4().compose(GPOS, GQ, v3(1, 1, 1)), at = V(), f = V(), n = V(), pl = dir(-0.45, -1, 0.35), pr = dir(0.8, -0.35, 0.7);
  let chord = 0.44;
  return acting(ch, 'idle', (w, t, dt) => {
    const beat = t * Math.PI * 2 * 1.05, st = Math.sin(beat), bar = Math.floor(t / 2.3);
    turn(ch, NK, w, -0.1 + 0.02 * Math.sin(beat), 0.1 * Math.sin(t * 0.4), 0); turn(ch, HD, w, -0.1 + 0.035 * Math.sin(beat), 0.16 + 0.35 * Math.sin(t * 0.4), 0.05 * Math.sin(beat * 0.5));
    M.multiplyMatrices(boneMatrix(ch, CH, M), local);
    chord += ([0.44, 0.39, 0.47, 0.42][bar & 3] - chord) * Math.min(1, dt * 9);
    reach(ch, -1, at.set(-0.03, chord, -0.046), f.set(0.75, 0.1, -0.66), n.set(0.66, 0, 0.75), pl, w, M);
    reach(ch, 1, at.set(0.052 - 0.028 * st, -0.012, -0.098), f.set(-0.84, 0.46, 0.2 + 0.05 * st), n.set(0.2, 0, 1), pr, w, M);
  });
}

// ------------------------------------------------------------------------------------------------ malaise : la personne et son aidant
/** Assis par terre, adossé, une main au front (animation 'sit'). */
export function sitGround(ch) {
  const rest = ch.bones[H].position.clone(), at = V(), f = dir(0.45, 0.88, 0.2), n = dir(0.3, -0.25, 1), pr = dir(0.7, -1, -0.4), a2 = v3(-0.3, 0.035, 0.05), f2 = dir(-0.35, 0, -0.95), n2 = dir(0, -1, 0), p2 = dir(-0.8, 0.1, 0.9), HM = new THREE.Matrix4();
  return acting(ch, 'sit', (w, t) => {
    const br = 0.02 * Math.sin(t * 2.3), P = ch.bones[H].position;
    P.x += (rest.x - P.x) * w; P.y += (0.145 - P.y) * w; P.z += (0 - P.z) * w;
    turn(ch, H, w, 0.2); turn(ch, SP, w, -0.12); turn(ch, CH, w, -0.16 + br); turn(ch, NK, w, -0.12, 0.05, 0.05); turn(ch, HD, w, -0.14 + br, 0.08 * Math.sin(t * 0.5), 0.08);
    turn(ch, TL, w, 1.72, 0.05, -0.12); turn(ch, SL, w, -0.86); turn(ch, FTL, w, -0.75); turn(ch, TR, w, 2.24, -0.05, 0.12); turn(ch, SR, w, -1.82); turn(ch, FTR, w, -0.6);
    boneMatrix(ch, HD, HM);
    reach(ch, 1, at.set(0.03, 0.155, -0.104), f, n, pr, w, HM); reach(ch, -1, a2, f2, n2, p2, w, null);
  });
}
/** Un genou à terre près de quelqu'un, une main sur son épaule et l'autre vers son bras (animation 'cower'). target : { x, z } monde. */
export function kneelBy(ch, other) {
  const B = ch.bones, at = V(), f = V(), n = V(), M = new THREE.Matrix4(), I = new THREE.Matrix4(), p1 = dir(0.6, -1, 0.1), p2 = dir(-0.6, -1, 0.1);
  return acting(ch, 'cower', (w, t) => {
    const br = 0.015 * Math.sin(t * 1.7), P = B[H].position;
    P.x += (0 - P.x) * w; P.y += (0.515 - P.y) * w; P.z += (0.02 - P.z) * w;
    turn(ch, H, w, -0.12); turn(ch, SP, w, -0.16); turn(ch, CH, w, -0.14 + br); turn(ch, NK, w, 0.02); turn(ch, HD, w, -0.02, 0.06 * Math.sin(t * 0.7), 0.06);
    turn(ch, TL, w, 1.72, 0, -0.1); turn(ch, SL, w, -1.75); turn(ch, FTL, w, 0.1); turn(ch, TR, w, 0.12, 0, 0.08); turn(ch, SR, w, -1.52); turn(ch, FTR, w, -0.35);
    // repère de l'autre personne → repère de ce squelette
    ch.group.updateMatrixWorld(); other.group.updateMatrixWorld();
    I.copy(B[H].parent.matrixWorld).invert().multiply(other.bones[H].parent.matrixWorld);
    M.multiplyMatrices(I, boneMatrix(other, CH, M));
    const s = other.group.worldToLocal(at.copy(ch.group.position)).x < 0 ? -1 : 1; // de quel côté de l'autre se trouve-t-on
    reach(ch, s, at.set(s * 0.19, 0.225, 0), f.set(-s * 0.55, -0.1, 0.8), n.set(0, -1, 0), s > 0 ? p1 : p2, w, M);
    reach(ch, -s, at.set(s * 0.205, 0.08, -0.05), f.set(-s * 0.3, 0.1, 0.9), n.set(-s, 0, 0.1), s > 0 ? p2 : p1, w, M);
  });
}

// ------------------------------------------------------------------------------------------------ terrasse de café
let cup = null;
function cupMesh() {
  if (!cup) {
    const L = (pts, c) => { const g = new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), 14).toNonIndexed(); g.computeVertexNormals(); const k = new THREE.Color(c), a = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < a.length; i += 3) { a[i] = k.r; a[i + 1] = k.g; a[i + 2] = k.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv'); return g; };
    const A = L([[0.0001, 0], [0.022, 0], [0.03, 0.02], [0.034, 0.055], [0.036, 0.075], [0.032, 0.075], [0.03, 0.06]], '#f4f1ea'), B = L([[0.0001, 0.064], [0.031, 0.064]], '#4a2612');
    const n = A.attributes.position.count, k = B.attributes.position.count, g = new THREE.BufferGeometry();
    for (const a of ['position', 'normal', 'color']) { const d = new Float32Array((n + k) * 3); d.set(A.attributes[a].array); d.set(B.attributes[a].array, n * 3); g.setAttribute(a, new THREE.BufferAttribute(d, 3)); }
    cup = { g, m: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, side: THREE.DoubleSide }) };
  }
  const m = new THREE.Mesh(cup.g, cup.m); m.name = 'terrasse-tasse'; return m;
}
/**
 * Attablé (animation 'sit_chair') : la main du côté de la table tient une tasse et boit de temps en temps, ou reste posée à plat
 * près d'elle ; l'autre main repose sur la cuisse. place(x, y, z) : milieu du plateau dans le repère du personnage (m).
 */
export function atTable(ch, sips) {
  const k = 1 / ch.scale, mug = cupMesh(), T = V(), rest = V(), at = V(), f = V(), n = V(), pole = V(), TM = new THREE.Matrix4(), HM = new THREE.Matrix4(), mouth = V(); mug.scale.setScalar(k);
  const rig = ch.bones[H].parent; rig.add(mug); let side = 1, off = ch.look.gait.phase * 3;
  const step = acting(ch, 'sit_chair', (w, t) => {
    const u = (t + off) % 11, sip = sips ? sm((u - 0.4) / 1.1) * (1 - sm((u - 3) / 1.1)) : 0;
    // tasse : posée sur la table, ou portée à la bouche
    boneMatrix(ch, HD, HM); mouth.set(side * 0.012, 0.028, -0.128).applyMatrix4(HM);
    rest.set(T.x - side * 0.13, T.y, T.z + 0.02);
    mug.position.lerpVectors(rest, mouth, sip); mug.position.y += 0.05 * Math.sin(Math.PI * sip); mug.rotation.set(0.75 * sm((sip - 0.75) * 4), 0, 0);
    if (sips) reach(ch, side, at.set(side * 0.036 * k, 0.034 * k, 0.012).applyEuler(mug.rotation).add(mug.position), f.set(-side * (0.1 + 0.75 * sip), 0.02 + 0.35 * sip, -0.95 + 0.55 * sip), n.set(-side * (1 - 0.35 * sip), 0, -0.1 - 0.5 * sip), pole.set(side * 0.9, -0.55 - 0.4 * sip, 0.35), w, null);
    else { rest.x = T.x - side * 0.19; reach(ch, side, at.set(rest.x, T.y, T.z + 0.03), f.set(-side * 0.35, 0.0, -0.93), n.set(0, -1, 0), pole.set(side * 0.9, -0.5, 0.35), w, null); mug.position.set(T.x - side * 0.05, T.y, T.z - 0.09); }
    boneMatrix(ch, side > 0 ? TL : TR, TM);
    reach(ch, -side, at.set(0, -0.23, -0.082), f.set(side * 0.35, -0.94, 0.05), n.set(0, 0, 1), pole.set(-side * 0.8, -0.5, 0.6), w, TM);
  });
  step.place = (x, y, z) => { T.set(x * k, y * k, z * k); side = x < 0 ? -1 : 1; };
  step.show = (on) => { mug.visible = on; };
  return step;
}
