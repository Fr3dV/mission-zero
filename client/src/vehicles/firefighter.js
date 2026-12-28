// Pompier d'intervention (nacelle de la grande échelle, échelle à coulisse) : un personnage ordinaire (player/character.js)
// en tenue de feu — veste et pantalon sombres, bandes réfléchissantes jaunes, casque argenté à visière et bavolet.
// La tenue (bandes, inscription, casque) est celle des équipages : player/uniform.js ; ici s'ajoute la bouteille d'air.
// createFirefighter(ctx, n) -> { group, ch, pose, update(dt), dispose() } ou null (sans rendu).
//   pose : 'idle' | 'rail' (mains sur la lisse, 1,08 m de haut et 40 cm devant lui) | 'hold' (la main droite sur le dos du chat)
//        | 'cannon' (tient le canon à eau : gripL, gripR poignées dans son repère, lean 0..1 recul encaissé)
//        | 'climb' (monte à l'échelle : climb = mètres de montant parcourus, gap = distance aux barreaux, slope = angle qui reste entre
//          lui et l'échelle, ground 0..1 : 1 = debout par terre, pieds posés, mains sur les barreaux)
//        | 'carry' (l'échelle à l'épaule ; side : 1 à droite, -1 à gauche) | 'push' (il la dresse, mains levées à handY)
//   low : 0 debout .. 1 accroupi. Mains et pieds sont posés par une cinématique inverse à deux os (reach).
import * as THREE from 'three';
import { createCharacter } from '../player/character.js';
import { makeLook } from '../player/look.js';
import { BONE } from '../player/body.js';
import { dressUniform } from '../player/uniform.js';

const COLOR = '#2c3752', OUTFIT = { top: 'blouson', bottom: 'pantalon', shoes: 'bottines', hair: 'rase', hat: 'none', bag: 'none', scarf: false, glasses: 0, headphones: false };
const COLORS = { bottom: '#1c1e22', shoes: '#17181b', hat: '#1b2333', inner: '#1b2333' }; // comme les équipages (traffic/secours.js)
let names = null, geo = null, matTank = null, matBlack = null;
/** Graines dont la tenue tirée convient (cheveux qui tiennent sous le casque). */
function seeds() {
  if (names) return names;
  names = [];
  for (let i = 0; i < 600 && names.length < 4; i++) {
    const name = 'nacelle:' + i, l = makeLook({ name, color: COLOR, outfit: OUTFIT, weather: '' });
    if (!['afro', 'chignon', 'long'].includes(l.hair)) names.push(name);
  }
  if (!names.length) names.push('nacelle');
  return names;
}
function shared() {
  if (geo) return;
  // appareil respiratoire : bouteille jaune, dosseret, robinet
  const tank = new THREE.CapsuleGeometry(0.068, 0.3, 4, 12), back = new THREE.BoxGeometry(0.2, 0.4, 0.03), valve = new THREE.CylinderGeometry(0.02, 0.02, 0.07, 8);
  geo = { tank, back, valve };
  matTank = new THREE.MeshStandardMaterial({ color: '#e7b416', roughness: 0.4, metalness: 0.1 });
  matBlack = new THREE.MeshStandardMaterial({ color: '#16181b', roughness: 0.8, metalness: 0 });
}
/** Bouteille d'air dans le dos, par-dessus la tenue commune (player/uniform.js). */
function addTank(ch) {
  shared();
  const chest = ch.bones[BONE.CH], put = (g, m, y, z) => { const o = new THREE.Mesh(g, m); o.position.set(0, y, z); o.castShadow = o.receiveShadow = false; chest.add(o); };
  put(geo.back, matBlack, 0.02, 0.135); put(geo.tank, matTank, 0.0, 0.205); put(geo.valve, matBlack, -0.25, 0.205);
}
export function createFirefighter(ctx, n = 0) {
  if (!ctx?.scene) return null;
  const S = seeds(), ch = createCharacter(ctx, { color: COLOR, outfit: OUTFIT, colors: COLORS, weather: '', name: S[n % S.length], shadow: ctx.quality !== 'low' });
  if (!ch?.group) return null;
  const B = ch.bones;
  try { dressUniform(ch, 'pompiers', S[n % S.length]); } catch (e) { console.warn('[pompier] tenue', e); }
  addTank(ch);
  const st = { group: ch.group, ch, pose: 'idle', climb: 0, gap: 0.34, slope: 0, ground: 0, side: 1, handY: 1.9, low: 0, lean: 0, gripL: null, gripR: null, update, dispose() { ch.dispose(); } };
  const k = 1 / (ch.scale || 1);
  ch.setState({ anim: 'idle', speed: 0 }); ch.snap?.();
  const hipY = B[BONE.H].position.y;
  let holdK = 0, petT = 0, was = '', mix = 1;
  // mains : d'une pose à l'autre, elles glissent (0,3 s) au lieu de sauter
  const H0 = [new THREE.Vector3(), new THREE.Vector3()], H1 = [new THREE.Vector3(), new THREE.Vector3()];
  /** Un membre jusqu'au point (x, y, z) du repère du personnage (m) : a, b les deux os, l1 et l2 leurs longueurs, pole le sens du pli. */
  function reach(chain, a, b, l1, l2, x, y, z, px, py, pz) {
    // repère du parent (hanches, ou hanches -> buste -> poitrine)
    _pp.set(0, 0, 0); _qp.identity();
    for (const i of chain) { _pp.add(_v.copy(B[i].position).applyQuaternion(_qp)); _qp.multiply(B[i].quaternion); }
    _S.copy(B[a].position).applyQuaternion(_qp).add(_pp);
    _d.set(x * k, y * k, z * k).sub(_S);
    const D = Math.min(l1 + l2 - 0.004, Math.max(0.12, _d.length())); _d.normalize();
    const m = (l1 * l1 - l2 * l2 + D * D) / (2 * D), h = Math.sqrt(Math.max(0, l1 * l1 - m * m));
    _pole.set(px, py, pz); _pole.addScaledVector(_d, -_pole.dot(_d)).normalize();
    _u.copy(_d).multiplyScalar(m).addScaledVector(_pole, h);          // épaule -> coude (hanche -> genou)
    _w.copy(_d).multiplyScalar(D).sub(_u).normalize(); _u.normalize();
    _qi.copy(_qp).invert(); _u.applyQuaternion(_qi); _w.applyQuaternion(_qi);
    B[a].quaternion.setFromUnitVectors(DOWN, _u);
    B[b].quaternion.setFromUnitVectors(DOWN, _w.applyQuaternion(_qi.copy(B[a].quaternion).invert()));
  }
  function arm(s, x, y, z, px = 0.5, py = -1, pz = 0.3) {
    const i = s < 0 ? 0 : 1, a = H0[i], m = mix * mix * (3 - 2 * mix);
    if (mix < 1) { x = a.x + (x - a.x) * m; y = a.y + (y - a.y) * m; z = a.z + (z - a.z) * m; }
    H1[i].set(x, y, z); bend(s, x, y, z, px, py, pz);
  }
  const bend = (s, x, y, z, px, py, pz) => reach(TRUNK, s < 0 ? BONE.AL : BONE.AR, s < 0 ? BONE.FL : BONE.FR, L_ARM, L_FORE, x, y, z, s * px, py, pz);
  const leg = (s, x, y, z, px = 0.25) => reach(HIPS, s < 0 ? BONE.TL : BONE.TR, s < 0 ? BONE.SL : BONE.SR, L_THIGH, L_SHIN, x, y, z, s * px, 0.1, -1);
  /** Main ou pied qui monte de deux barreaux en deux barreaux : hauteur du sien au-dessus des pieds (base .. base + 31 cm), recul au passage. */
  function rung(ph, base) { const c = st.climb / (2 * RUNG) + ph, n = Math.floor(c), f = c - n, g = f < 0.45 ? f / 0.45 : 1; _r.y = (n + g * g * (3 - 2 * g) - c) * 2 * RUNG + base; _r.off = Math.sin(Math.PI * g) * 0.07; return _r; }
  function update(dt) {
    ch.update(dt);
    const p = st.pose;
    if (p !== was) { mix = ARMS.includes(was) && ARMS.includes(p) ? 0 : 1; H0[0].copy(H1[0]); H0[1].copy(H1[1]); was = p; }
    mix = Math.min(1, mix + dt / 0.3);
    if (p === 'idle' && st.low < 0.01) return;
    if (p === 'carry') { const s = st.side; arm(s, s * 0.3, 1.2, -0.34, 0.8, -1, 0.2); B[s < 0 ? BONE.HL : BONE.HR].rotation.set(-0.3, 0, 0); return; }
    if (p === 'push') { // (les jambes gardent la marche)
      B[BONE.HD].rotation.set(0.2, 0, 0);
      for (const s of [-1, 1]) { arm(s, s * 0.24, st.handY - 0.08, -0.1, 0.9, -0.4, -0.5); B[s < 0 ? BONE.HL : BONE.HR].rotation.set(-1.2, 0, 0); }
      return;
    }
    // (par-dessus la pose de base, réécrite à chaque image par le personnage)
    if (p === 'climb') {
      const G = st.ground, sl = Math.tan(st.slope), z = -st.gap; // (au sol : jambes droites, pieds à plat ; l'échelle s'éloigne en montant)
      B[BONE.H].position.y = hipY; B[BONE.SP].rotation.set(-0.06, 0, 0); B[BONE.CH].rotation.set(0.02, 0, 0); B[BONE.HD].rotation.set(0.28, 0, 0);
      for (const s of [-1, 1]) {
        const ph = s < 0 ? 0 : 0.5;
        let q = rung(ph, 0); leg(s, s * 0.11, q.y * (1 - G) + 0.1 - 0.01 * G, (z + 0.085 + q.off) * (1 - G) + (s < 0 ? 0.02 : -0.02) * G, 0.5 - 0.3 * G);
        B[s < 0 ? BONE.FTL : BONE.FTR].rotation.set(0.12 * (1 - G), 0, 0);
        q = rung(ph + 0.5, 4 * RUNG); arm(s, s * 0.2, q.y - 0.03, z - q.y * sl + 0.055 + q.off, 0.7, -0.8, 0.4);
        B[s < 0 ? BONE.HL : BONE.HR].rotation.set(0.25, 0, 0);
      }
      return;
    }
    const low = st.low, t = holdK += ((p === 'hold' ? 1 : 0) - holdK) * Math.min(1, dt * 5);
    // accroupi derrière les panneaux : les hanches descendent, les pieds restent posés
    B[BONE.H].position.y = hipY - 0.56 * low;
    B[BONE.SP].rotation.set(-0.12 - 0.5 * low, 0, 0); B[BONE.CH].rotation.set(-0.04 - 0.35 * low, 0, 0);
    B[BONE.HD].rotation.set(0.1 + 0.35 * low - 0.38 * t, -0.62 * t, 0);
    if (low > 0.01) for (const s of [-1, 1]) { leg(s, s * 0.12, 0.09, 0.02 + 0.08 * low, 0.35); B[s < 0 ? BONE.FTL : BONE.FTR].rotation.set(0.1 * low, 0, 0); }
    if (p === 'idle') return;
    if (p === 'cannon' && st.gripL && low < 0.3) { // mains sur les poignées du canon, un pied en arrière, penché contre le recul
      const r = st.lean;
      B[BONE.H].position.y = hipY - 0.05; B[BONE.SP].rotation.set(-0.16 - 0.1 * r, 0, 0); B[BONE.CH].rotation.set(-0.04, 0, 0); B[BONE.HD].rotation.set(0.26, 0, 0);
      leg(-1, -0.13, 0.09, -0.13, 0.3); leg(1, 0.14, 0.09, 0.24, 0.3);
      arm(-1, st.gripL.x, st.gripL.y + 0.03, st.gripL.z + 0.07, 0.9, -0.7, 0.3); arm(1, st.gripR.x, st.gripR.y + 0.03, st.gripR.z + 0.07, 0.9, -0.7, 0.3);
      B[BONE.HL].rotation.set(-0.9, 0, 0); B[BONE.HR].rotation.set(-0.9, 0, 0);
      return;
    }
    const y = RAIL.y - 0.45 * low;
    arm(-1, -0.21, y + 0.05, -RAIL.z + 0.085); B[BONE.HL].rotation.set(-0.95, 0, 0);
    // la droite : de la lisse au dos du chat, assis sur la tablette à sa droite ; elle le caresse doucement, coude levé
    petT += dt; const pet = Math.sin(petT * 1.9) * 0.035 * t;
    arm(1, 0.2 + (CAT.x - 0.2) * t, y + 0.05 + (CAT.y - y - 0.05 + pet) * t, -RAIL.z + 0.085 + (CAT.z + RAIL.z - 0.085 + pet * 0.4) * t, 0.5 + 0.5 * t, -1 + 0.75 * t, 0.3 + 0.5 * t);
    B[BONE.HR].rotation.set(-0.95 + CAT.rx * t + 0.95 * t, CAT.ry * t, CAT.rz * t);
  }
  return st;
}
const ARMS = ['rail', 'climb', 'push', 'hold'];
const CAT = { x: 0.53, y: 1.12, z: -0.02, rx: -0.2, ry: 0, rz: -0.15 }; // poignet posé sur le dos du chat (repère du pompier ; aerial.js perch), pli de la main
const RAIL = { y: 1.08, z: 0.4 }, L_ARM = 0.295, L_FORE = 0.265, L_THIGH = 0.4, L_SHIN = 0.42, DOWN = new THREE.Vector3(0, -1, 0);
export const RUNG = 0.28; // m entre deux barreaux de l'échelle à coulisse (rescue.js)
const HIPS = [BONE.H], TRUNK = [BONE.H, BONE.SP, BONE.CH], _r = { y: 0, off: 0 };
const _pp = new THREE.Vector3(), _S = new THREE.Vector3(), _d = new THREE.Vector3(), _u = new THREE.Vector3(), _w = new THREE.Vector3(), _v = new THREE.Vector3(), _pole = new THREE.Vector3(), _qp = new THREE.Quaternion(), _qi = new THREE.Quaternion();
